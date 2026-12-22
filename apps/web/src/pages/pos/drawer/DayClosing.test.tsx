import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { translate } from '../terminalWords';
import { formatShare } from './DayClosing';
import dayClosingSource from './DayClosing.tsx?raw';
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
  expenses: [], categories: [], denominations: [], timeline: [], control,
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
  return { server, get, post, onDayEnd };
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const prompt = async (name: string) => within(await screen.findByRole('dialog', { name }));
const typeCash = (value: string) => {
  fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
  fireEvent.change(screen.getByLabelText('Nakit (₺)'), { target: { value } });
};
/** İkinci dokunuş, ekran yenilenmeden ulaşır. */
const twice = (target: HTMLElement) => act(() => { target.click(); target.click(); });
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
    twice(save);
    expect(await screen.findByText('Kasa kapandı. Gün açık, Z alınmadı.')).toBeVisible();
    expect(screen.getByText('Kasa payı · ₺100,00')).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/day-end', expect.objectContaining({ sessionId: 's', cash: 11000, endDay: false, print: false }));
    expect(onDayEnd).toHaveBeenCalledOnce();
  });
  it('sayım ve Z tek adımda alınırken endDay gönderilmez', async () => {
    const { post } = show('close', opened);
    await button('Sayımı kaydet ve Z al');
    typeCash('110');
    fireEvent.click(await button('Sayımı kaydet ve Z al'));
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
    fireEvent.click(await button('Sayımı kaydet ve Z al'));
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
    twice(accept);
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
  it('yanıt kaybolur ve gün bitmişse ikinci deneme yeni istek göndermez', async () => {
    const { server, post } = show('close', { ...opened, unfinishedDays: [yesterday] });
    fireEvent.click(await button(pastButton));
    post.mockImplementation(async () => { server.state = opened; throw new TypeError('Failed to fetch'); });
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText(/bağlantı/i)).toBeVisible();
    fireEvent.click(await button(pastButton));
    fireEvent.click((await prompt('Günü bitir')).getByRole('button', { name: 'Günü bitir ve Z al' }));
    expect(await screen.findByText('Kapanış bilgileri değişti. Yeniden kontrol edin.')).toBeVisible();
    expect(screen.queryByText('Kapanmamış iş günleri')).toBeNull();
    expect(post).toHaveBeenCalledOnce();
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
    const pairs = [...dayClosingSource.matchAll(/\bt\(\s*'([^']+)',\s*'([^']+)'/g)].map(m => [m[1], m[2]]);
    pairs.push(['Yalnız kasayı kapat', 'Close register only'], ['Gün sonu bekliyor', 'Day end pending'],
      ['Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'],
      ['Vardiya bitiyorsa yalnız kasayı kapatın. Gün açık kalır.', 'For a shift change, close only the register. The day stays open.']);
    expect(pairs.length).toBeGreaterThan(25);
    const missing = pairs.flatMap(([tr, en]) => (['nl', 'ru', 'uz', 'pl', 'ro', 'sr'] as const).filter(lang => [tr, ''].includes(translate(lang, tr, en))).map(lang => lang + ': ' + tr));
    expect(missing).toEqual([]);
  });
});
