import { DeliveryScreen } from '../delivery/DeliveryScreen';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { formatShare } from './CountSummary';
import { ClosePrompt } from './DayClosing';
import dayClosingSource from './DayClosing.tsx?raw';
import reopenSource from './ReopenDay.tsx?raw';
import { DrawerHistory } from './DrawerHistory';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import { Result } from './Report';
import type { Count, State } from './types';

const today = '2026-01-02', yesterday = '2026-01-01';
const queue = { terminalId: 'k2', name: 'Bahçe tableti', payments: 2, amount: 4500, reportedAt: null };
const offline = (queues = [] as typeof queue[]) => ({ queues, payments: { count: 0, amount: 0 }, unmatched: { count: 0, amount: 0 }, diffs: { count: 0, kept: 0, refunded: 0 } });
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, couriers: 0, issues: 0, manual: 0, offline: offline() };
const checks = { pending: 0, pendingVoid: 0, couriers: 0, offline: { queues: [] as typeof queue[] }, lateOffline: { count: 0, cash: 0 } };
const till = { id: 's', opening: 1000, cashierId: 'u', cashier: 'Ayşe' };
const row = (countedToday: number, open = false) => ({ id: 'd', name: 'Ana kasa', countedToday,
  session: open ? { id: 's', cashier: 'Ayşe', openedAt: '2026-01-02T08:00:00Z', businessDate: today, overdue: false } : null });
/** Kasası açık gün: PR 225 sunucusunun bütün alanlarıyla. */
const opened: State = {
  id: 'd', day: today, from: '2026-01-01T21:00:00Z', to: '2026-01-02T21:00:00Z', timezone: 'Europe/Istanbul', currency: 'TRY',
  session: till, closed: false, suggested: null, canReport: true, canApprove: false, canOpenDrawer: false, people: [], terminals: [],
  expenses: [], categories: [], denominations: [20000], timeline: [], control,
  canCloseTill: true, canFinalizeDay: true, canFinishDay: false, finishBlock: 'TILLS_OPEN', unfinishedDays: [], tills: [row(0, true)], tillControl: checks,
};
/** Kasa sayılmış, gün açık. */
const counted: State = { ...opened, session: null, suggested: 3000, canCloseTill: false, canFinishDay: true, finishBlock: null, tills: [row(1)] };
const zero = { cash: 0, card: 0, mobile: 0 };
const result: Count = { ...zero, totalDiff: 0, diff: zero, banks: [], system: { ...zero, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };
const refuse = (code: string, message: string) => new ApiError(409, message, code);

function show(initial: DrawerView, first: State) {
  const server = { state: first };
  const get = vi.fn(async () => structuredClone(server.state));
  const post = vi.fn().mockResolvedValue(result);
  const lock = vi.fn(), dismiss = vi.fn();
  const onDayEnd = vi.fn(async (request: Promise<Count>, _staffEnded?: boolean) => {
    const data = await request;
    view.rerender(<ClosingResult data={data} dismiss={lock}/>);
  });
  const view = render(<Drawer api={{ drawer: { get, post } } as unknown as PosApi} memberId="u" initial={initial} dismiss={dismiss} lock={lock} onDayEnd={onDayEnd}/>);
  return { server, get, post, lock, onDayEnd, unmount: view.unmount };
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const prompt = async (name: string) => {
  const dialog = within(await screen.findByRole('dialog', { name }));
  if (name !== 'Gün sonu') {
    const confirm = dialog.getByRole('button', { name: /^(Sayımı kaydet|Günü bitir ve Z al)$/ });
    await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
  }
  return dialog;
};
async function endWithCount() {
  fireEvent.click(await button('Sayımı kaydet ve Z al'));
  const confirm = await button('Günü kapat');
  expect(confirm).toBeDisabled();
  await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
  await twice(confirm);
}
const typeCash = (value: string) => {
  fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
  fireEvent.change(screen.getByLabelText('Nakit (₺)'), { target: { value } });
};
/** İkinci dokunuş, ekran yenilenmeden ulaşır. */
const twice = (target: HTMLElement) => act(async () => { target.click(); target.click(); });
const todayButton = /^Günü bitir · 2 Oca 2026$/, pastButton = /^1 Oca 2026 · Günü bitir$/;

afterEach(() => localStorage.clear());

describe('Kasayı kapatmak ile günü bitirmek ayrı', () => {
  it('yalnız kasa kapatılınca sunucuya günü bitirme denir, açık adisyon ve bekleyen onay durdurmaz', async () => {
    const { post, onDayEnd } = show('close', { ...opened, control: { ...control, approvals: 1,
      open: [{ id: 't', name: 'Masa 2', openedAt: opened.from, total: 450, unpaid: 450, stale: false }] } });
    expect(await button('Sayımı kaydet ve Z al')).toBeDisabled();
    typeCash('110');
    fireEvent.click(await button('Yalnız kasayı kapat'));
    const ask = await prompt('Yalnız kasayı kapat');
    expect(ask.getByText(/Gün açık kalır, Z raporu alınmaz/)).toBeVisible();
    expect(ask.getByRole('button', { name: 'Vazgeç' })).toHaveFocus();
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValue({ ...result, dayEnded: false, share: { total: 10000, currencyTotals: [] } });
    const save = ask.getByRole('button', { name: 'Sayımı kaydet' });
    await twice(save);
    expect(await screen.findByText('Kasa kapandı. Gün açık, Z alınmadı.')).toBeVisible();
    expect(screen.getByText('Kasa payı · ₺100,00')).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ sessionId: 's', cash: 11000, endDay: false, print: false }));
    expect(onDayEnd).toHaveBeenCalledOnce();
  });
  it.each([
    { canFinalizeDay: false }, { canCloseTill: false }, { currency: 'EUR' },
    { control: { ...control, offline: offline([queue]) } },
  ])('son onayda kasa bilgileri değiştiğinde Z almaz (%j)', async change => {
    const { server, post } = show('close', opened);
    await button('Sayımı kaydet ve Z al');
    typeCash('110');
    server.state = { ...opened, ...change };
    await endWithCount();
    expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });
  it('son kontrol sırasında ekran kapanırsa bekleyen Z isteğini göndermez', async () => {
    const { get, post, unmount } = show('close', opened);
    await button('Sayımı kaydet ve Z al');
    typeCash('110');
    let reply!: (state: State) => void;
    get.mockImplementationOnce(() => new Promise<State>(resolve => { reply = resolve; }));
    await endWithCount();
    expect(get).toHaveBeenCalledTimes(2);
    unmount();
    await act(async () => { reply(opened); });
    expect(post).not.toHaveBeenCalled();
  });
  it('sayım ve Z tek adımda alınırken endDay gönderilmez', async () => {
    const { post } = show('close', opened);
    await button('Sayımı kaydet ve Z al');
    typeCash('110');
    await endWithCount();
    await waitFor(() => expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ cash: 11000 })));
    expect(post.mock.calls[0][1]).not.toHaveProperty('endDay');
  });
  it('gün dünden kalan kasada da yalnız kasa kapanır, onayda o günün tarihi yazar', async () => {
    const { post } = show('close', { ...opened, day: yesterday, session: { ...till, overdue: true },
      tills: [{ ...row(0, true), session: { ...row(0, true).session!, businessDate: yesterday, overdue: true } }] });
    await button('Yalnız kasayı kapat');
    typeCash('110');
    fireEvent.click(await button('Yalnız kasayı kapat'));
    const ask = await prompt('Yalnız kasayı kapat');
    expect(ask.getByText('1 Oca 2026')).toBeVisible();
    fireEvent.click(ask.getByRole('button', { name: 'Sayımı kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ sessionId: 's', endDay: false }));
  });
  it('yeni alanları tanımayan sunucuda yalnız eski tek adım görünür, endDay gönderilmez', async () => {
    const { canCloseTill: _a, canFinalizeDay: _b, canFinishDay: _c, finishBlock: _d, unfinishedDays: _e, tills: _f, tillControl: _g, ...old } = opened;
    const { post } = show('close', old);
    expect(await button('Sayımı kaydet ve Z al')).toBeEnabled();
    expect(screen.queryByText('Yalnız kasayı kapat')).toBeNull();
    expect(screen.queryByText(/Günü bitir/)).toBeNull();
    typeCash('110');
    await endWithCount();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][0]).toBe('/day-end');
    expect(post.mock.calls[0][1]).not.toHaveProperty('endDay');
  });
  it.each(['canCloseTill', 'canFinalizeDay', 'canFinishDay', 'finishBlock', 'unfinishedDays', 'tills', 'tillControl'] as const)('yanıtta yalnız %s eksikse hiçbir kapanış açılmaz', async field => {
    show('close', { ...opened, [field]: undefined });
    expect(await screen.findByRole('tab', { name: 'Gün sonu' })).toHaveAttribute('disabled');
    expect(screen.queryByText('Yalnız kasayı kapat')).toBeNull();
    expect(screen.queryByText('Sayımı kaydet ve Z al')).toBeNull();
  });
  it('başkasının kasasındaki kasiyere kapanış açılmaz, yöneticiye açılır', async () => {
    const other = { ...opened, session: { ...till, cashierId: 'x', cashier: 'Mehmet' } };
    const view = show('close', { ...other, canCloseTill: false });
    expect(await screen.findByRole('tab', { name: 'Gün sonu' })).toHaveAttribute('disabled');
    view.server.state = other;
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Gün sonu' })).not.toHaveAttribute('disabled'));
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    expect(await button('Yalnız kasayı kapat')).toBeEnabled();
  });
  it('gün sonu yetkisi yoksa kasa kapatılır ama Z ve kapanmamış gün görünmez', async () => {
    show('close', { ...opened, canFinalizeDay: false, unfinishedDays: [yesterday] });
    expect(await button('Yalnız kasayı kapat')).toBeEnabled();
    expect(screen.queryByText('Sayımı kaydet ve Z al')).toBeNull();
    expect(screen.queryByText('Kapanmamış iş günleri')).toBeNull();
    expect(screen.queryByLabelText('Kapanış fişini yazdır')).toBeNull();
  });
  it.each([
    ['bekleyen ödeme', { pending: 1 }], ['cihaz iptali', { pendingVoid: 1 }], ['kurye nakdi', { couriers: 1 }], ['cihaz kuyruğu', { offline: { queues: [queue] } }],
  ])('%s varken yalnız kasa da kapatılamaz', async (_name, block) => {
    show('close', { ...opened, tillControl: { ...checks, ...block } });
    expect(await button('Yalnız kasayı kapat')).toBeDisabled();
  });
  it('onay açıkken kasa devredilirse sayım gönderilmez ve tutarlar silinir', async () => {
    const { server, post } = show('close', opened);
    await button('Yalnız kasayı kapat');
    typeCash('110');
    fireEvent.click(await button('Yalnız kasayı kapat'));
    server.state = { ...opened, session: { ...till, cashierId: 'x', cashier: 'Mehmet' } };
    fireEvent.click((await prompt('Yalnız kasayı kapat')).getByRole('button', { name: 'Sayımı kaydet' }));
    expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    await button('Yalnız kasayı kapat');
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    expect(screen.getByLabelText('Nakit (₺)')).toHaveValue('');
  });
  it('yeniden açılan kasada bırakılan para ve açılış farkı görünür', async () => {
    show('cash', { ...opened, session: { ...till, opening: 2500, previousCarryOver: 3000, openingDifference: -500 } });
    expect(await screen.findByText(/Önceki kasadan kalan ₺30,00 · Açılış farkı -₺5,00/)).toBeVisible();
  });
});

describe('Sayılmış günü bitirmek', () => {
  it('bugünü bitirince istek bir kez gider, sonuç yeni istek atmadan gösterilir', async () => {
    const { get, post, onDayEnd } = show('close', counted);
    fireEvent.click(await button(todayButton));
    const ask = await prompt('Günü bitir');
    expect(ask.getByText('2 Oca 2026')).toBeVisible();
    fireEvent.click(ask.getByLabelText('Kapanış fişini yazdır'));
    post.mockResolvedValue({ ...result, dayEnded: true, cash: 21000, tills: [{ name: 'Ana kasa', cashier: 'Ayşe', sessionId: 's', share: { total: 12000, currencyTotals: [] } }] });
    const accept = ask.getByRole('button', { name: 'Günü bitir ve Z al' });
    await twice(accept);
    expect(await screen.findByText('Ana kasa · Ayşe · ₺120,00')).toBeVisible();
    expect(post.mock.calls).toEqual([['/day-end/finish', { businessDate: today, print: true, offlineQueueAck: false }]]);
    expect(onDayEnd.mock.calls[0][1]).toBe(true);
    // Açılış ve onaydan önceki okuma; Z sonrasında oturum bittiği için üçüncüsü olmaz.
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('unutulan gün bitince bugünün kasası ve oturum sürer, girilen sayım durur', async () => {
    const { server, post, onDayEnd } = show('close', { ...opened, unfinishedDays: [yesterday] });
    await button('Yalnız kasayı kapat');
    typeCash('55');
    fireEvent.click(await button(pastButton));
    post.mockImplementation(async () => { server.state = opened; return { ...result, dayEnded: true, cash: 11000 }; });
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    const done = await prompt('Gün sonu');
    expect(done.getByText('1 Oca 2026')).toBeVisible();
    expect(post).toHaveBeenCalledWith('/day-end/finish', { businessDate: yesterday, print: false, offlineQueueAck: false });
    expect(onDayEnd).not.toHaveBeenCalled();
    fireEvent.click(done.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Gün sonu' })).toBeNull());
    expect(screen.queryByText('Kapanmamış iş günleri')).toBeNull();
    expect(screen.queryByLabelText('Kapanış fişini yazdır')).toBeNull();
    expect(screen.getByLabelText('Nakit (₺)')).toHaveValue('55');
    expect(screen.getByRole('button', { name: 'Yalnız kasayı kapat' })).toBeEnabled();
  });
  it.each([
    ['UNCOUNTED_PAYMENTS', /yeniden açıp sayın/], ['OPEN_TICKETS', /açık adisyon/i], ['PENDING_APPROVALS', /onay/i],
    ['PENDING_PAYMENTS', /bekleyen ödeme/i], ['COURIER_CASH_PENDING', /kurye/i], ['TILLS_OPEN', /açık kasa/i], ['YENI_BIR_ENGEL', /yenileyin/],
  ])('%s engeli kod gösterilmeden anlatılır ve gün bitirilemez', async (finishBlock, text) => {
    show('close', { ...counted, finishBlock });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(finishBlock);
    expect(await button(todayButton)).toBeDisabled();
  });
  it('çok kasada kapanış yalnız bu kasanın çevrimdışı ödemesini söyler', async () => {
    const branch = { ...control, offline: { ...offline(), payments: { count: 1, amount: 11000 } } };
    show('close', { ...opened, control: branch, tillControl: { ...checks, offline: { ...offline(), diffs: { count: 1, kept: 700, refunded: 0 } } } });
    expect(await screen.findByText(/kasada fazla ₺7,00/)).toBeVisible();
    expect(screen.queryByText(/Çevrimdışı alınan ödemeler/)).toBeNull();
  });
  it('tek kasada ve eski sunucuda şubenin çevrimdışı ödemesi görünür', async () => {
    show('close', { ...opened, control: { ...control, offline: { ...offline(), payments: { count: 1, amount: 11000 } } } });
    expect(await screen.findByText(/Çevrimdışı alınan ödemeler: 1 · ₺110,00/)).toBeVisible();
  });
  it('gönderilmemiş ödemesi olan cihazın adı görünür ve gün bitirilemez', async () => {
    show('close', { ...counted, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    expect(await screen.findByText(/gönderilmemiş çevrimdışı ödeme var · Bahçe tableti/)).toBeVisible();
    expect(await button(todayButton)).toBeDisabled();
  });
  it.each([
    ['kasa yeniden sayıldıysa', { tills: [row(2)] }], ['kasa yeniden açıldıysa', { session: till, canFinishDay: false, tills: [row(1, true)] }],
    ['adisyon açıldıysa', { finishBlock: 'OPEN_TICKETS' }], ['yetki alındıysa', { canFinalizeDay: false }],
    ['gün değiştiyse', { day: '2026-01-03' }], ['başka biri günü bitirdiyse', { closed: true, canFinishDay: false }],
  ])('onay açıkken %s istek gitmez', async (_name, changes) => {
    const { server, post } = show('close', counted);
    fireEvent.click(await button(todayButton));
    server.state = { ...counted, ...changes };
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });
  it.each(['DAY_CLOSED', 'TILLS_OPEN', 'NO_SESSION', 'POS_OFFLINE_QUEUE'])('sunucu %s ile geri çevirirse açıklaması kalır ve durum yenilenir', async code => {
    const { get, post } = show('close', counted);
    fireEvent.click(await button(todayButton));
    post.mockRejectedValue(refuse(code, 'Sunucunun açıklaması.'));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('Sunucunun açıklaması.')).toBeVisible();
    expect(get).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(new RegExp(code))).toBeNull();
  });
  it('unutulan günün onayı açıkken yetki alındıysa istek gitmez', async () => {
    const { server, post } = show('close', { ...opened, unfinishedDays: [yesterday] });
    fireEvent.click(await button(pastButton));
    server.state = { ...server.state, canFinalizeDay: false };
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });
  it('yanıt kaybolur ve gün bitmişse yenileme ikinci denemeyi engeller', async () => {
    const { server, post } = show('close', { ...opened, unfinishedDays: [yesterday] });
    fireEvent.click(await button(pastButton));
    post.mockImplementation(async () => { server.state = opened; throw new TypeError('Failed to fetch'); });
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('1 Oca 2026 · Gün sonu alındı.')).toBeVisible();
    expect(screen.queryByText('Kapanış kaydedilmiş olabilir. Raporu kontrol edin.')).toBeNull();
    expect(screen.queryByRole('button', { name: pastButton })).toBeNull();
    expect(screen.queryByText('Kapanmamış iş günleri')).toBeNull();
    expect(screen.queryByLabelText('Kapanış fişini yazdır')).toBeNull();
    expect(post).toHaveBeenCalledOnce();
  });
});

describe('Kaybolan yanıt ve gizli sayım', () => {
  it.each([['liste gelmezse', 'offline'], ['gün listede duruyorsa', 'listed'], ['o günün kasası yeniden açıldıysa', 'reopened']])('unutulan günün yanıtı kaybolur ve %s sonuç kesin yazılmaz', async (_, kind) => {
    const { server, get, post } = show('close', { ...opened, unfinishedDays: [yesterday] });
    fireEvent.click(await button(pastButton));
    post.mockImplementation(async () => {
      if (kind === 'offline') get.mockRejectedValue(new TypeError('Failed to fetch'));
      if (kind === 'reopened') server.state = { ...opened, day: yesterday, session: { ...till, id: 's2', overdue: true } };
      throw new TypeError('Failed to fetch');
    });
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('Kapanış kaydedilmiş olabilir. Raporu kontrol edin.')).toBeVisible();
    expect(screen.queryByText(/Gün sonu alındı/)).toBeNull();
  });
  it('kapanışta net sıfır olsa da nakit ve kart farkları uzun listenin önündedir', () => {
    const tills = [{ sessionId: 'a', name: 'Teras', cashier: 'Ayşe', share: { total: 500, currencyTotals: [] } }];
    render(<ClosingResult dismiss={vi.fn()} data={{ ...result, card: 500, system: { ...result.system, cash: 500 },
      diff: { cash: -500, card: 500, mobile: 0 }, tills, dayDifference: 125 }}/>);
    const first = screen.getAllByRole('alert')[0];
    expect(first).toHaveTextContent('Toplam fark ₺0,00');
    expect(first).toHaveTextContent('Nakit -₺5,00 · Kart +₺5,00');
    expect(first).not.toHaveTextContent('Mobil');
    const row = screen.getByText(/Teras · Ayşe/);
    for (const alert of [first, screen.getByText(/Gün farkı/)]) {
      expect(alert.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
  it('gizli sayımda önce izinli fark gelir, genel tutar ve diğer kasa farkı gösterilmez', () => {
    const base = { name: 'Salon', cashier: 'Ali', share: { total: 0, currencyTotals: [] } };
    render(<ClosingResult dismiss={vi.fn()} data={{ ...result, countHidden: true, totalDiff: 98765, diff: { ...zero, mobile: 98765 },
      tills: [{ ...base, sessionId: 'a', cash: 0, totalDiff: 0 }, { ...base, sessionId: 'b', totalDiff: 98765 },
        { ...base, name: 'Teras', sessionId: 'c', cash: 300, totalDiff: -100 }], carriedTickets: 1 }}/>);
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Teras');
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Ali · Nakit ₺3,00 · Toplam fark -₺1,00');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('987,65');
  });
  it('başkasının sayımı gelmeyince kasiyer yalnız kendi sayımını görür, ekran bozulmaz', () => {
    const { cash: _a, card: _b, mobile: _c, banks: _d, totalDiff: _e, diff: _f, system: _g, ...rest } = result;
    const share = { total: 0, currencyTotals: [] };
    render(<Result data={{ ...rest, currency: 'TRY', countHidden: true, tills: [{ name: 'Ana kasa', cashier: 'Mine', sessionId: 'a', share },
      { name: 'Ana kasa', cashier: 'Ayşe', sessionId: 'b', share, cash: 700, totalDiff: -300, opening: 1000, previousCarryOver: 1000, openingDifference: 0 }] } as unknown as Count}/>);
    expect(screen.getByText('Ayşe · Nakit ₺7,00 · Toplam fark -₺3,00')).toBeVisible();
    expect(screen.queryByText(/^Mine · Nakit/)).toBeNull();
    expect(screen.getByText('Diğer kasaların sayımını yalnız rapor yetkisi olanlar görür.')).toBeVisible();
    expect(screen.queryByText(/Beklenen/)).toBeNull();
  });
  it('gün sonunda bırakılandan eksik açılan kasa yazar, tam açılan yazmaz', () => {
    const share = { total: 0, currencyTotals: [] };
    const till = { name: 'Ana kasa', cashier: 'Ayşe', share, cash: 0, totalDiff: 0, previousCarryOver: 10000 };
    render(<Result data={{ ...result, currency: 'TRY', tills: [{ ...till, sessionId: 'a', opening: 7000, openingDifference: -3000 }, { ...till, sessionId: 'b', opening: 10000, openingDifference: 0 }] }}/>);
    expect(screen.getAllByText(/Açılış farkı/)).toHaveLength(1);
    expect(screen.getByText('Önceki kasadan kalan ₺100,00 · Açılış ₺70,00 · Açılış farkı -₺30,00')).toBeVisible();
  });
  it('geçmişte kasa kapanışının ve Z satırının farkı yazar', () => {
    const row = { actor: 'Ayşe', createdAt: '2026-01-02T08:00:00Z', reason: '' };
    render(<DrawerHistory tz="Europe/Istanbul" currency="TRY" rows={[{ ...row, id: 'a', kind: 'TILL_CLOSE', amount: 7000, diff: -3000 }, { ...row, id: 'b', kind: 'Z', amount: 9000, diff: 0 }, { ...row, id: 'c', kind: 'IN', amount: 500 }] as never}/>);
    expect(screen.getByText(/₺70,00 · Fark -₺30,00/)).toBeVisible();
    expect(screen.getByText(/₺90,00 · Fark ₺0,00/)).toBeVisible();
    expect(screen.getAllByText(/Fark/)).toHaveLength(2);
  });
});

describe('Kapanış tutarları ve dili', () => {
  it('farklı birimler toplanmadan yan yana yazılır', () => {
    const mixed = { total: null, currencyTotals: [{ currency: 'EUR', total: 10000 }, { currency: 'TRY', total: 2000 }] };
    render(<Result data={{ ...result, currency: 'TRY', dayDifference: null, tills: [{ name: 'Ana kasa', cashier: 'Ayşe', sessionId: 's', share: mixed }],
      noTill: { count: 1, share: { total: 500, currencyTotals: [] } }, lateRefunds: { count: 2, amount: null, currencyTotals: mixed.currencyTotals } }}/>);
    expect(screen.getByText('Ana kasa · Ayşe · €100,00 · ₺20,00')).toBeVisible();
    expect(screen.getByText('Kasa dışı · ₺5,00')).toBeVisible();
    expect(screen.getByText('Geç gelen iadeler · 2 · €100,00 · ₺20,00')).toBeVisible();
    expect(screen.queryByText(/Gün farkı/)).toBeNull();
    expect(formatShare({ total: null, currencyTotals: [] })).toBe('–');
  });
  it('gün farkı işletmenin birimiyle görünür', () => {
    render(<Result data={{ ...result, currency: 'EUR', dayDifference: -250 }}/>);
    expect(screen.getByText('Gün farkı · -€2,50')).toBeVisible();
  });
  it('kapanış penceresinin bütün metinleri altı dilde vardır', () => {
    const pairs = [...(dayClosingSource + reopenSource).matchAll(/\bt\(\s*'([^']+)',\s*'([^']+)'/g)].map(m => [m[1], m[2]]);
    pairs.push(['Yalnız kasayı kapat', 'Close register only'], ['Gün sonu bekliyor', 'Day end pending'],
      ['Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'],
      ['Vardiya bitiyorsa yalnız kasayı kapatın. Gün açık kalır.', 'For a shift change, close only the register. The day stays open.']);
    expect(pairs.length).toBeGreaterThan(25);
    const missing = pairs.flatMap(([tr, en]) => (['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const).filter(lang => [tr, ''].includes(translate(lang, tr, en))).map(lang => lang + ': ' + tr));
    expect(missing).toEqual([]);
  });
});

describe('Kapanışta cihaz onayı ve sayım sonrası giderler', () => {
  it.each([true, false])('yalnız kasayı kapatırken onay sadece görülen kuyruğa aittir (%s)', async changed => {
    const { post, server } = show('close', { ...opened, control: { ...control, offline: offline([queue]) } });
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    fireEvent.click(await button('Yalnız kasayı kapat'));
    const save = (await prompt('Yalnız kasayı kapat')).getByRole('button', { name: 'Sayımı kaydet' });
    if (changed) server.state = { ...opened, control: { ...control, offline: offline([{ ...queue, amount: 1234 }]) } };
    await twice(save);
    if (changed) {
      expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
      expect(post).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Bekleyemiyorum, bilerek kapat')).not.toBeChecked();
    } else {
      await waitFor(() => expect(post).toHaveBeenCalledOnce());
      expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ endDay: false, offlineQueueAck: true }));
    }
  });
  it('unutulan gün, cihaz kuyruğu bilerek kabul edilince biter', async () => {
    const queued = { ...opened, unfinishedDays: [yesterday], control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } };
    const { post } = show('close', queued);
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    fireEvent.click(await button(pastButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/day-end/finish', expect.objectContaining({ businessDate: yesterday, offlineQueueAck: true })));
  });
  it('kasası sayılmış günde kuyruk bilerek kabul edilebilir', async () => {
    show('close', { ...counted, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(await button(todayButton)).toBeEnabled();
  });
  it('kuyruk bilerek kabul edilince yalnız kasa da kapanabilir', async () => {
    show('close', { ...opened, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    fireEvent.click(await screen.findByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(await button('Sayımı kaydet ve Z al')).toBeEnabled();
    expect(await button('Yalnız kasayı kapat')).toBeEnabled();
  });
  it('sayımdan sonra girilen gider gün sonucunda ayrı satırdır', () => {
    render(<Result data={{ ...result, currency: 'TRY', cash: 10000, totalDiff: 700, diff: { ...zero, cash: 700 }, unassignedExpenses: 700,
      system: { ...result.system, cash: 9300, expenses: 700 }, tills: [{ name: 'Ana kasa', cashier: 'Ayşe', sessionId: 's', share: { total: 10000, currencyTotals: [] } }] } as Count}/>);
    expect(screen.getByText(/(sayımdan sonra|kasaya yazılmayan).*₺7,00/i)).toBeVisible();
  });
  it('günü bitiren düğme altı dilde Türkçe kalmaz', () => {
    for (const lang of ['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const)
      expect(translate(lang, 'Sayımı kaydet ve Z al', 'Save count and close business day'), lang).not.toBe('Sayımı kaydet ve Z al');
  });
});

it.each(['till', 'day'] as const)('erken başlayan veya iptal edilen dokunuş kapanışı onaylamaz (%s)', async kind => {
  vi.useFakeTimers();
  try {
    const accept = vi.fn();
    const choice = kind === 'till' ? { kind, day: today, sessionId: 's' } : { kind, day: today };
    render(<ClosePrompt choice={choice} carry={false} busy={false} cancel={vi.fn()} accept={accept}/>);
    const save = screen.getByRole('button', { name: /^(Sayımı kaydet|Günü bitir ve Z al)$/ });
    act(() => vi.advanceTimersByTime(500));
    fireEvent.pointerDown(save);
    act(() => vi.advanceTimersByTime(500));
    expect(save).toBeDisabled();
    act(() => vi.advanceTimersByTime(300));
    fireEvent.pointerUp(save);
    fireEvent.click(save, { detail: 1 });
    fireEvent.pointerDown(save);
    fireEvent.pointerCancel(save);
    fireEvent.click(save, { detail: 1 });
    expect(accept).not.toHaveBeenCalled();
    fireEvent.pointerDown(save);
    fireEvent.pointerUp(save);
    fireEvent.click(save, { detail: 1 });
    expect(accept).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  } finally { vi.useRealTimers(); }
});

describe('Süre dolduğunda adisyon devri', () => {
  const open = [{ id: 'a', name: 'Masa 7', openedAt: opened.from, total: 600, unpaid: 300, stale: true }];
  const expired = { businessDate: today, acceptsUntil: opened.to, expired: true };
  const pending = { ...counted, control: { ...control, open } };

  it('sayımdan sonra açık adisyon yalnız sunucunun devir izniyle kalır', async () => {
    const { post } = show('close', { ...pending, carriesOpenTickets: true });
    post.mockResolvedValue({ ...result, carriedTickets: 1 });
    fireEvent.click(await button(todayButton));
    const dialog = await prompt('Günü bitir');
    expect(dialog.getByText(/Açık adisyon varsa/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText(/Devredilen açık adisyon/)).toHaveTextContent('1');
    expect(post).toHaveBeenCalledOnce();
  });

  it.each([{}, { carriesOpenTickets: true, finishBlock: 'OPEN_TICKETS' }, { carriesOpenTickets: true, finishBlock: 'UNCOUNTED_PAYMENTS' }])(
    'izin eksikse veya sunucu engel döndürdüyse gün kapanmaz %j', async fields => {
      show('close', { ...pending, ...fields });
      expect(await button(todayButton)).toBeDisabled();
    },
  );

  it('bugünkü devir yetkisini geçmişe taşımaz, önceki günün değişen durumunu yeniden onaylatır', async () => {
    const { server, post } = show('close', { ...counted, carriesOpenTickets: true, unfinishedDays: [yesterday] });
    fireEvent.click(await button(pastButton));
    const dialog = await prompt('Günü bitir');
    expect(dialog.queryByText(/Açık adisyon varsa/)).toBeNull();
    server.state = { ...server.state, carryOpenTicketDays: [yesterday] };
    fireEvent.click(dialog.getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText(/Kapanış bilgileri değişti/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(await button(pastButton));
    const again = await prompt('Günü bitir');
    expect(again.getByText(/Açık adisyon varsa/)).toBeVisible();
    post.mockResolvedValue({ ...result, carriedTickets: 2 });
    fireEvent.click(again.getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText(/Devredilen açık adisyon/)).toHaveTextContent('2');
  });

  it('süresi dolan kasada sayım ve Z birlikte yapılabilir', async () => {
    const { post } = show('expense', { ...opened, till: expired, control: { ...control, open } });
    await button('Sayımı kaydet ve Z al');
    typeCash('45');
    await endWithCount();
    expect(await screen.findByText('PIN ekranına dön')).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][1].endDay).not.toBe(false);
  });

  it('devir onayı sırasında ikinci kasa açılırsa Z göndermez', async () => {
    const { server, post } = show('close', { ...opened, till: expired, control: { ...control, open } });
    await button('Sayımı kaydet ve Z al');
    typeCash('45');
    server.state = { ...server.state, tills: [row(0, true), { ...row(0, true), id: 'ikinci' }] };
    await endWithCount();
    expect(await screen.findByText(/Kapanış bilgileri değişti/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it('süresi dolan kasada sayım yetkisi yoksa nakit hareketi ekranına düşmez', async () => {
    show('cash', { ...opened, till: expired, canCloseTill: false, canFinalizeDay: false });
    expect(await screen.findByText(/Kasanın süresi doldu/)).toBeVisible();
    expect(screen.queryByText('Para girişi')).toBeNull();
    expect(screen.queryByText('Sayımı kaydet ve Z al')).toBeNull();
    expect(screen.queryByText('Yalnız kasayı kapat')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Giderler' })).toBeDisabled();
  });

  it('diğer kasa açıksa Z alınamaz ama yalnız bu kasa sayılabilir', async () => {
    show('close', { ...opened, till: expired, tills: [row(0, true), { ...row(0, true), id: 'ikinci' }] });
    expect(await button('Sayımı kaydet ve Z al')).toBeDisabled();
    expect(await button('Yalnız kasayı kapat')).toBeEnabled();
  });
});

describe('Süresi dolmuş kasada kapanış hazırlığı', () => {
  const expired = { ...opened, till: { businessDate: today, acceptsUntil: opened.to, expired: true } };
  it('sayım yetkisi yokken de yalnız devir açılır, hedef ve gerekçe olmadan gönderilmez', async () => {
    const { post, lock } = show('cash', { ...expired, canCloseTill: false, canFinalizeDay: false,
      people: [{ id: 'u', name: 'Ayşe' }, { id: 'v', name: 'Deniz' }] });
    fireEvent.click(await screen.findByRole('tab', { name: 'Vardiya devri' }));
    expect(screen.queryByText(/Para girişi|Para çıkışı|Ara çekim|Çekmeceyi aç/)).toBeNull();
    const save = await button('Kaydet');
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Neden'), { target: { value: 'Vardiya sonu' } });
    expect(save).toBeDisabled();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    expect(screen.queryByRole('option', { name: 'Ayşe' })).toBeNull();
    fireEvent.click(await screen.findByRole('option', { name: 'Deniz' }));
    post.mockResolvedValueOnce({ ok: true });
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/movements', { kind: 'HANDOVER', cashierId: 'v', reason: 'Vardiya sonu' }));
    expect(post).toHaveBeenCalledOnce();
    expect(lock).toHaveBeenCalledOnce();
  });

  it('eski gideri düzeltmeye izin verir, yeni gider ve silme açılmaz', async () => {
    const { post } = show('close', { ...expired, canApprove: true, expenses: [
      { id: 'x', description: 'Su', categoryId: 'c', createdAt: opened.from, createdByName: 'Ayşe', amount: 500, source: 'POS' },
    ] });
    fireEvent.click(await button('Düzenle'));
    expect(screen.queryByText(/Gider ekle|Silmeyi onayla/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Değişiklik / silme gerekçesi'), { target: { value: 'Fiş düzeltme' } });
    post.mockResolvedValueOnce({ id: 'x' });
    fireEvent.click(await button('Düzeltmeyi onayla'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/drawers/d/expenses', expect.objectContaining({ id: 'x', reason: 'Fiş düzeltme', remove: false })));
    expect(await button('Sayımı kaydet ve Z al')).toBeVisible();
    expect(screen.queryByText('Gider ekle')).toBeNull();
  });

  it('gönderilemeyen nakitte beklemeye yönlendirmez, onaysız kapatmaz', async () => {
    show('close', { ...expired, control: { ...control, offline: offline([queue]) }, tillControl: { ...checks, offline: { queues: [queue] } } });
    expect(await screen.findByText(/Çakışmalar ekranından/)).toBeVisible();
    expect(screen.queryByText(/kuyruğun gitmesini bekleyin/)).toBeNull();
    expect(await button('Sayımı kaydet ve Z al')).toBeDisabled();
  });
});

describe('Son kontrolde nakit ve adisyon devri', () => {
  const ticket = { id: 'a', name: 'Masa 7', openedAt: opened.from, total: 600, unpaid: 300, stale: true };
  const expired = { ...opened, till: { businessDate: today, acceptsUntil: opened.to, expired: true },
    control: { ...control, open: [ticket] } };

  it.each(['couriers', 'pending', 'pendingVoid'] as const)('kasada %s bekliyorsa sayım ile Z birlikte gönderilmez', async key => {
    show('close', { ...opened, tillControl: { ...checks, [key]: 1 } });
    expect(await button('Sayımı kaydet ve Z al')).toBeDisabled();
    expect(await button('Yalnız kasayı kapat')).toBeDisabled();
  });

  it.each(['couriers', 'pending', 'pendingVoid'] as const)('şubede %s bekliyorsa sayım sonrası gün kapanmaz', async key => {
    show('close', { ...counted, control: { ...control, [key]: 1 } });
    expect(await button(todayButton)).toBeDisabled();
    expect(screen.getByText(key === 'couriers' ? 'Kurye nakdi bekliyor' : 'Bekleyen ödeme / iade')).toBeVisible();
  });

  it('son kontrolde kurye nakdi gelirse sayım ile Z birlikte gönderilmez', async () => {
    const { server, post } = show('close', expired);
    await button('Sayımı kaydet ve Z al');
    typeCash('45');
    server.state = { ...expired, tillControl: { ...checks, couriers: 1 } };
    await endWithCount();
    expect(post).not.toHaveBeenCalled();
    expect(await screen.findByText(/Kapanış bilgileri değişti/)).toBeVisible();
    expect(screen.getByText('Kurye nakdi bekliyor · 1')).toBeVisible();
  });

  it('kısmi ödeme devredilecek bakiyeyi değiştirmişse gün sonunu tekrar onaylatır', async () => {
    const { server, post } = show('close', expired);
    await button('Sayımı kaydet ve Z al');
    typeCash('45');
    server.state = { ...expired, control: { ...control, open: [{ ...ticket, unpaid: 100 }] } };
    await endWithCount();
    expect(post).not.toHaveBeenCalled();
    expect(await screen.findByText(/Kapanış bilgileri değişti/)).toBeVisible();
  });

  it('sayım sonrası başka adisyon aynı tutarla devre girmişse gün sonu göndermez', async () => {
    const { server, post } = show('close', { ...counted, carriesOpenTickets: true, control: expired.control });
    fireEvent.click(await button(todayButton));
    const ask = await prompt('Günü bitir');
    server.state = { ...server.state, control: { ...control, open: [{ ...ticket, id: 'b', name: 'Masa 9' }] } };
    fireEvent.click(ask.getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText(/Kapanış bilgileri değişti/)).toBeVisible();
    expect(screen.getByText(/Masa 9 ·/)).toHaveTextContent('Kalan ₺3,00');
    expect(screen.queryByText(/Masa 7 ·/)).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});

it.each([true, false])('kurye devrinin yanıtı kaybolunca Z kararı güncel kasa kaydına bağlıdır (kaydedildi %s)', async saved => {
  const held = { ...opened, till: { businessDate: today, acceptsUntil: opened.to, expired: true },
    control: { ...control, couriers: 1 }, tillControl: { ...checks, couriers: 1 } };
  const before = show('close', held);
  expect(await button('Sayımı kaydet ve Z al')).toBeDisabled();
  expect(before.post).not.toHaveBeenCalled();
  before.unmount();

  const person = { membershipId: 'u', name: 'Deniz' };
  const shift = { ...person, id: 'shift-9', active: 0, daily: 2, cash: 15050, canHandOver: true };
  let handedOver = false;
  const delivery = {
    get: vi.fn(async () => ({ staff: [person], branch: { assign: true }, orders: [], platforms: [],
      counts: { ALL: 0 }, couriers: handedOver ? [] : [shift], urgent: [], canManage: true })),
    post: vi.fn(async () => {
      handedOver = saved;
      throw new ApiError(0, 'Bağlantı kesildi.');
    }),
  };
  const driver = render(<DeliveryScreen courier api={{ delivery } as unknown as PosApi} membershipId="u"
    onFatal={() => false} onLock={vi.fn()} />);
  fireEvent.click(await button('Nakdi devret ve kapat'));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('₺150,50');
  await twice(within(dialog).getByRole('button', { name: 'Devri onayla' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(delivery.post.mock.calls).toEqual([['/shift/close', { membershipId: 'u', shiftId: 'shift-9', expectedCash: 15050 }]]);
  expect(await button(saved ? 'Vardiya aç' : 'Nakdi devret ve kapat')).toBeEnabled();
  driver.unmount();

  const after = show('close', handedOver ? { ...held, control, tillControl: checks } : held);
  const finish = await button('Sayımı kaydet ve Z al');
  if (!saved) {
    expect(finish).toBeDisabled();
    expect(after.post).not.toHaveBeenCalled();
    return;
  }
  typeCash('160,50');
  await endWithCount();
  await waitFor(() => expect(after.post).toHaveBeenCalledTimes(1));
  expect(after.post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ cash: 16050, sessionId: 's' }));
});

describe('Onaylanan çevrimdışı kuyruk', () => {
  const seen = { terminalId: 'k2', payments: 2, amount: 4500 };
  const withQueues = (first: State, queues: typeof queue[], more: Partial<State> = {}): State => ({ ...first, carryOpenTicketDays: [],
    control: { ...first.control, offline: offline(queues) }, tillControl: { ...checks, offline: { queues } }, ...more });
  const ack = () => screen.findByLabelText('Bekleyemiyorum, bilerek kapat');
  const closeTill = async () => {
    fireEvent.click(await button('Yalnız kasayı kapat'));
    const save = (await prompt('Yalnız kasayı kapat')).getByRole('button', { name: 'Sayımı kaydet' });
    await act(async () => { fireEvent.click(save); });
  };
  const changedQueues = (queues: unknown) => new ApiError(409, 'Kuyruk değişti.', 'POS_OFFLINE_QUEUE_CHANGED', { queues });

  it('yalnız kasayı kapatırken görülen liste üç alanla gider', async () => {
    const { post } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    await closeTill();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toMatchObject({ endDay: false, offlineQueueAck: true, offlineQueueSeen: [seen] });
    expect(post.mock.calls[0][1].offlineQueueSeen).toEqual([seen]);
  });
  it('sayım ve Z birlikte alınırken de liste gider', async () => {
    const { post } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    await endWithCount();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1].offlineQueueSeen).toEqual([seen]);
  });
  it('sayılmış ve unutulan gün bitirilirken liste gider', async () => {
    const { post } = show('close', withQueues(counted, [queue], { unfinishedDays: [yesterday] }));
    fireEvent.click(await ack());
    fireEvent.click(await button(pastButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    fireEvent.click((await prompt('Gün sonu')).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Gün sonu' })).toBeNull());
    // Bir gün için verilen onay öteki güne geçmez.
    expect(await ack()).not.toBeChecked();
    fireEvent.click(await ack());
    fireEvent.click(await button(todayButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls.map(call => call[1])).toEqual([yesterday, today].map(businessDate =>
      ({ businessDate, print: false, offlineQueueAck: true, offlineQueueSeen: [seen] })));
  });
  it('kuyruk yokken boş liste gider, sonradan gelen ödeme sessizce geçmez', async () => {
    const { post } = show('close', withQueues(counted, []));
    fireEvent.click(await button(todayButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toEqual({ businessDate: today, print: false, offlineQueueAck: false, offlineQueueSeen: [] });
  });
  it('alanı tanımayan sunucuya liste gönderilmez', async () => {
    const { post } = show('close', withQueues(opened, [queue], { carryOpenTicketDays: undefined }));
    fireEvent.click(await ack());
    await closeTill();
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toHaveProperty('offlineQueueAck', true);
    expect(post.mock.calls[0][1]).not.toHaveProperty('offlineQueueSeen');
  });
  it.each([
    ['bildirim saati değişince', [{ ...queue, reportedAt: '2026-01-02T12:00:00Z' }], true], ['cihaz adı değişince', [{ ...queue, name: 'Teras' }], true],
    ['ödeme sayısı değişince', [{ ...queue, payments: 3 }], false], ['yeni cihaz gelince', [queue, { ...queue, terminalId: 'k3' }], false],
  ])('%s yenilemede onay (%j) doğru kalır', async (_name, queues, kept) => {
    const { server, get } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    server.state = withQueues(opened, queues as typeof queue[]);
    fireEvent.click(screen.getByText('Yenile'));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
    if (kept) expect(await ack()).toBeChecked(); else expect(await ack()).not.toBeChecked();
  });
  it('onay açıkken kuyruk boşalırsa kapanış sürer', async () => {
    const { server, post } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    fireEvent.click(await button('Yalnız kasayı kapat'));
    const ask = await prompt('Yalnız kasayı kapat');
    server.state = withQueues(opened, []);
    fireEvent.click(ask.getByRole('button', { name: 'Sayımı kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(screen.queryByText(/Kapanış bilgileri değişti/)).toBeNull();
  });
  it('boşalıp yeniden dolan kuyruk eski onayı almaz', async () => {
    const { server, get } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    for (const [i, queues] of [[], [queue]].entries()) {
      server.state = withQueues(opened, queues);
      fireEvent.click(screen.getByText('Yenile'));
      await waitFor(() => expect(get).toHaveBeenCalledTimes(i + 2));
      await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
    }
    expect(await ack()).not.toBeChecked();
  });
  it.each(['kasa', 'gün'])('yazma anında tutar değiştiyse güncel liste görünür, yeniden onay istenir (%s)', async kind => {
    const first = kind === 'kasa' ? opened : counted;
    const { server, post } = show('close', withQueues(first, [queue]));
    fireEvent.click(await ack());
    post.mockRejectedValueOnce(changedQueues([{ ...queue, amount: 99900 }]));
    const send = async () => {
      if (kind === 'kasa') return closeTill();
      fireEvent.click(await button(todayButton));
      const save = (await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' });
      await act(async () => { fireEvent.click(save); });
    };
    await send();
    expect(await screen.findByText('Gönderilmemiş çevrimdışı ödemeler değişti. Listeyi inceleyip yeniden onaylayın.')).toBeVisible();
    expect(await screen.findByText(/Bahçe tableti · 2 ödeme · ₺999,00/)).toBeVisible();
    await waitFor(async () => expect(await ack()).toHaveFocus());
    expect(await ack()).not.toBeChecked();
    expect(post).toHaveBeenCalledOnce();
    // Yeni onay, sunucunun döndürdüğü listeyledir.
    server.state = withQueues(first, [{ ...queue, amount: 99900 }]);
    fireEvent.click(await ack());
    await send();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1].offlineQueueSeen).toEqual([{ ...seen, amount: 99900 }]);
  });
  it('bozuk 409 yanıtında liste uydurulmaz, durum yenilenir', async () => {
    const { get, post } = show('close', withQueues(opened, [queue]));
    fireEvent.click(await ack());
    post.mockRejectedValueOnce(changedQueues('yok'));
    await closeTill();
    expect(await screen.findByText(/Listeyi inceleyip yeniden onaylayın/)).toBeVisible();
    expect(get).toHaveBeenCalledTimes(3);
    expect(await ack()).not.toBeChecked();
  });
});

describe('Geçmiş günün açık adisyonları', () => {
  // Dünün iş günü 2 Ocak'ın başladığı anda biter; sonradan açılan masa o günü durdurmaz.
  const old = { id: 'a', name: 'Masa 7', openedAt: '2026-01-01T18:00:00Z', total: 600, unpaid: 300, stale: true };
  const fresh = { ...old, id: 'b', name: 'Masa 9', openedAt: '2026-01-02T09:00:00Z', stale: false };
  const note = /sonraki iş günü bitince devredilebilir/;
  const past = (more: Partial<State>): State => ({ ...opened, unfinishedDays: [yesterday], control: { ...control, open: [old, fresh] }, ...more });

  it('devredilemeyen günün yanında yalnız o günü durduran adisyonlar ve ne zaman devredileceği yazar', async () => {
    show('close', past({ carryOpenTicketDays: [], carriesOpenTickets: true }));
    const box = within(await screen.findByRole('group', { name: '1 Oca 2026' }));
    expect(box.getByText(note)).toBeVisible();
    expect(box.getByText(/Masa 7 .*Kalan ₺3,00/)).toBeVisible();
    expect(box.queryByText(/Masa 9/)).toBeNull();
    expect(box.getByRole('button', { name: pastButton })).toBeEnabled();
  });
  it.each<[string, Partial<State>]>([
    ['süresi dolan günde', { carryOpenTicketDays: [yesterday] }], ['eski sunucuda', { carryOpenTicketDays: undefined }],
    ['o güne ait adisyon yoksa', { carryOpenTicketDays: [], control: { ...control, open: [fresh] } }],
  ])('%s uyarı görünmez', async (_name, fields) => {
    show('close', past(fields));
    expect(await button(pastButton)).toBeEnabled();
    expect(screen.queryByText(note)).toBeNull();
  });
});

describe('Yalnız sayılan kasanın ödeme dökümü', () => {
  const paymentBreakdown = { currency: 'TRY', rows: [{ kind: 'MEAL_CARD', name: 'Yemek kartı', gross: 5000, refunded: 1000 }] };
  it('dökümü gösterir ve günün tamamı olmadığını söyler', () => {
    render(<Result data={{ ...result, currency: 'TRY', dayEnded: false, paymentBreakdown }}/>);
    expect(within(screen.getByRole('table')).getByRole('row', { name: /Yemek kartı ₺50,00 ₺10,00 ₺40,00/ })).toBeVisible();
    expect(screen.getByText('Yalnız sayılan kasanın ödemeleri gösterilir.')).toBeVisible();
    expect(screen.queryByText(/döküm alınamadı/)).toBeNull();
  });
  it('gün sonunda ve dökümü olmayan eski sunucuda kasa notu yazmaz', () => {
    const view = render(<Result data={{ ...result, currency: 'TRY', dayEnded: true, paymentBreakdown }}/>);
    expect(screen.queryByText(/Yalnız sayılan kasanın/)).toBeNull();
    view.rerender(<Result data={{ ...result, currency: 'TRY', dayEnded: false }}/>);
    expect(screen.queryByText(/Yalnız sayılan kasanın/)).toBeNull();
  });
});

it.each([{ units: [] }, { units: [50000] }])('geçerli küpür yoksa elle girilen sıfır tutarı kasa kapanışına aktarır (%j)', async ({ units }) => {
  const { post } = show('close', { ...opened, denominations: units });
  expect(await screen.findByLabelText('Küpür adediyle say')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Nakit (₺)'), { target: { value: '0' } });
  fireEvent.click(await button('Yalnız kasayı kapat'));
  fireEvent.click((await prompt('Yalnız kasayı kapat')).getByRole('button', { name: 'Sayımı kaydet' }));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(post.mock.calls[0][1]).toMatchObject({ endDay: false, cash: 0 });
  expect(post.mock.calls[0][1]).not.toHaveProperty('denominations');
});

describe('Birden çok kasada sayılan çekmece', () => {
  const garden = { ...row(0, true), name: 'Bahçe kasası' };
  const other = { ...row(0), id: 'other' };
  it.each(['Yalnız kasayı kapat', 'Sayımı kaydet ve Z al'])('ilk sıradaki değil oturumu eşleşen kasa başlıkta ve onayda görünür (%s)', async action => {
    const { post } = show('close', { ...opened, tills: [other, garden] });
    await button(action);
    const heading = screen.getByRole('heading', { name: /Kasa ve gün sonu/ });
    expect(heading).toHaveTextContent(garden.name);
    expect(heading).not.toHaveTextContent(other.name);
    typeCash('110');
    fireEvent.click(await button(action));
    const dialog = await screen.findByRole('dialog', { name: action === 'Yalnız kasayı kapat' ? action : 'İş günü kapatılsın mı?' });
    expect(within(dialog).getByText(garden.name)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([[garden], [garden, { ...garden, name: other.name }], [other, { ...garden, session: { ...garden.session!, id: 'old' } }], [other, { ...garden, id: 'wrong' }]])(
    'tek kasada veya eşleşme yoksa ad göstermez (%#)', async (...rows) => {
      show('cash', { ...opened, tills: rows });
      const heading = await screen.findByRole('heading', { name: /Kasa ve gün sonu.*Ayşe/ });
      expect(heading).not.toHaveTextContent(garden.name);
      expect(heading).not.toHaveTextContent(other.name);
    });
});

describe('kapanmış iş gününü yeniden açma', () => {
  const expected = { day: today, part: 2 };
  const spec = { ...expected, needsApproval: false, approvers: [] };
  const closed = { ...counted, closed: true, part: 2, canFinishDay: false, dayReopen: spec };
  const label = 'İş gününü yeniden aç';
  const begin = async () => {
    fireEvent.click(await button(label));
    const confirm = await button('Yeniden açmayı onayla');
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Neden'), { target: { value: '  Son teslimat  ' } });
    return confirm;
  };

  it.each([undefined, { ...spec, day: yesterday }, { ...spec, part: 1 }, { ...spec, needsApproval: true }])(
    'sunucu desteği veya doğru onay olmadan açılmaz (%j)', async dayReopen => {
      const { post } = show('cash', { ...closed, dayReopen });
      await screen.findByText('Bu iş günü kapandı.');
      expect(screen.queryByRole('button', { name: label })).toBeNull();
      expect(post).not.toHaveBeenCalled();
    });

  it('iki dokunuşta tek istek gönderir, kasayı otomatik başlatmaz', async () => {
    const { server, post } = show('cash', closed);
    const confirm = await begin();
    server.state = { ...counted, part: 3 };
    post.mockResolvedValue({ day: today, part: 3, reopenedAt: '2026-01-02T12:00:00Z' });
    act(() => { confirm.click(); confirm.click(); });
    await screen.findByText('Kasayı başlat');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/day-end/reopen', { reason: 'Son teslimat', expected });
    expect(screen.getByText('Yeniden açıldı')).toBeVisible();
  });

  it('yönetici değişince önceki PIN silinir, iptal edilirse yazmaz', async () => {
    const { post } = show('cash', { ...closed, dayReopen: { ...spec, needsApproval: true,
      approvers: [{ membershipId: 'm', name: 'Ada' }, { membershipId: 'n', name: 'Ece' }] } });
    const confirm = await begin();
    expect(confirm).toBeDisabled();
    fireEvent.click(await button('Ada'));
    for (const digit of '1527') fireEvent.click(await button(digit));
    expect(confirm).toBeEnabled();
    fireEvent.click(await button('Ece'));
    expect(confirm).toBeDisabled();
    expect(screen.getByLabelText('Yönetici PIN')).toHaveValue('');
    fireEvent.click(await button('Vazgeç'));
    expect(post).not.toHaveBeenCalled();
  });

  it.each([false, true])('yenileme sonrası önceki yönetici PIN ile gün açılamaz (bağlantı hatası %s)', async offline => {
    const { get, post } = show('cash', { ...closed, dayReopen: { ...spec, needsApproval: true,
      approvers: [{ membershipId: 'm', name: 'Ada' }] } });
    const confirm = await begin();
    fireEvent.click(await button('Ada'));
    fireEvent.change(screen.getByLabelText('Yönetici PIN'), { target: { value: '1527' } });
    expect(confirm).toBeEnabled();
    if (offline) get.mockRejectedValueOnce(new TypeError('offline'));
    const refresh = await button('Yenile');
    fireEvent.click(refresh);
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Yönetici PIN')).toHaveValue('');
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['visibilitychange', 'pagehide'])('kasa arka plana gidince yönetici PIN silinir, gerekçe korunur (%s)', async event => {
    const { post } = show('cash', { ...closed, dayReopen: { ...spec, needsApproval: true,
      approvers: [{ membershipId: 'm', name: 'Ada' }] } });
    const confirm = await begin();
    fireEvent.click(await button('Ada'));
    fireEvent.change(screen.getByLabelText('Yönetici PIN'), { target: { value: '1527' } });
    expect(confirm).toBeEnabled();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try { fireEvent(event === 'pagehide' ? window : document, new Event(event)); } finally { hidden.mockRestore(); }
    expect(screen.getByLabelText('Yönetici PIN')).toHaveValue('');
    expect(screen.getByLabelText('Neden')).toHaveValue('  Son teslimat  ');
    expect(confirm).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('değişen kapanışta yeni bölüme otomatik göndermez', async () => {
    const { server, post } = show('cash', closed);
    const confirm = await begin();
    server.state = { ...closed, part: 3, dayReopen: { ...spec, part: 3 } };
    post.mockRejectedValue(refuse('DAY_CHANGED', 'Kapanış değişti.'));
    fireEvent.click(confirm);
    await button(label);
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue(/Son teslimat/)).toBeNull();
    expect(screen.queryByText('Yeniden açıldı')).toBeNull();
  });
  it('yanıt ve yenileme kaybolursa yalnızca durum sorgusu yapar', async () => {
    const { server, get, post } = show('cash', closed);
    const confirm = await begin();
    post.mockRejectedValue(new TypeError('lost'));
    get.mockRejectedValueOnce(new TypeError('offline'));
    fireEvent.click(confirm);
    await screen.findByText('Sonuç doğrulanamadı. İş gününü kontrol edin.');
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    server.state = { ...counted, part: 3 };
    fireEvent.click(await button('Yenile'));
    await screen.findByText('Kasayı başlat');
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Yeniden açıldı')).toBeNull();
  });

  it('onay yetkisini ve PIN bilgisini yalnız gün açma isteğine ekler', async () => {
    const { post, server } = show('cash', { ...closed, dayReopen: { ...spec, needsApproval: true,
      approvers: [{ membershipId: 'm', name: 'Ada' }] } });
    const confirm = await begin();
    fireEvent.click(await button('Ada'));
    const pin = '162487';
    fireEvent.change(screen.getByLabelText('Yönetici PIN'), { target: { value: pin } });
    server.state = { ...counted, part: 3 };
    post.mockResolvedValue({ day: today, part: 3 });
    fireEvent.click(confirm);
    await screen.findByText('Yeniden açıldı');
    expect(post).toHaveBeenCalledWith('/day-end/reopen', { expected, reason: 'Son teslimat', approval: { membershipId: 'm', pin } });
    expect(screen.queryByLabelText('Yönetici PIN')).toBeNull();
  });

  it('gün bilgisi yanlış yanıta başarı demez', async () => {
    const { post, server } = show('cash', closed);
    const confirm = await begin();
    server.state = { ...counted, part: 3 };
    post.mockResolvedValue({ day: yesterday, part: 3 });
    fireEvent.click(confirm);
    await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.');
    expect(screen.queryByText('Yeniden açıldı')).toBeNull();
  });
});
