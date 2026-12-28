import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { ClosingResult, Drawer, type DrawerView } from './Drawer';
import type { Count, State } from './types';

const from = '2026-01-02T02:00:00Z';
const control = { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 };
const state: State = {
  from, to: '2026-01-03T02:00:00Z', timezone: 'Europe/Istanbul', day: '2026-01-02', id: 'd',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' },
  closed: false, suggested: 200, canReport: true, canApprove: false, canOpenDrawer: true, control,
  people: [{ id: 'u', name: 'Ayşe' }, { id: 'm', name: 'Müdür', approve: true }], terminals: [],
  expenses: [], categories: [{ id: 'cat', name: 'Sarf' }], denominations: [10000, 50], timeline: [],
};
const queues = [{ terminalId: 'k2', name: 'Kasa 2', payments: 2, amount: 4500, reportedAt: from }];
const offline = { queues, payments: { count: 0, amount: 0 }, unmatched: { count: 0, amount: 0 }, diffs: { count: 0, kept: 0, refunded: 0 } };
const zero = { cash: 0, card: 0, mobile: 0 };
const result: Count = { ...zero, banks: [], totalDiff: 0, diff: zero,
  system: { ...zero, courier: 0, cashPayout: 0, collections: 0, expenses: 0, flow: 0, refund: 0 } };

/** `next`: sunucunun bundan sonra vereceği kasa durumu. */
async function show(initial: DrawerView = 'close', changes: Partial<State> = {}) {
  let current: State = { ...state, ...changes };
  const get = vi.fn((path: string): Promise<unknown> => Promise.resolve(path === '/day-end' ? current : {}));
  const post = vi.fn((_path: string, _body: unknown): Promise<unknown> => Promise.resolve(result));
  const api = { drawer: { get, post } } as unknown as PosApi;
  const onDayEnd = async (request: Promise<Count>) => { const data = await request; view.rerender(<ClosingResult data={data} dismiss={vi.fn()}/>); };
  const drawer = (memberId: string) => <Drawer api={api} memberId={memberId} initial={initial} dismiss={vi.fn()} lock={vi.fn()} onDayEnd={onDayEnd}/>;
  const view = render(drawer('u'));
  await screen.findByRole('tab', { name: 'Kasa' });
  return {
    get, post, next: (more: Partial<State>) => { current = { ...current, ...more }; },
    member: (id: string) => view.rerender(drawer(id)),
  };
}
const field = (label: string | RegExp, i = 0) => screen.getAllByLabelText(label)[i];
const type = (label: string | RegExp, value: string, i = 0) => fireEvent.change(field(label, i), { target: { value } });
const key = (name: string) => fireEvent.click(within(screen.getByLabelText('Tuş takımı')).getByText(name));
const save = () => screen.getByText('Sayımı kaydet ve Z al');
async function confirmation() {
  fireEvent.click(save());
  const confirm = screen.getByText('Günü kapat');
  expect(confirm).toBeDisabled();
  await waitFor(() => expect(confirm).toBeEnabled(), { timeout: 2500 });
  return confirm;
}
async function refresh(get: { mock: { calls: unknown[] } }) {
  const before = get.mock.calls.length;
  fireEvent.click(screen.getByText('Yenile'));
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(before));
  await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
}

afterEach(() => localStorage.clear());

describe('Gün sonu sayımı', () => {
  it('kaldırılan bankanın tutarı silinir, yeniden eklenen banka boş başlar ve ekrandaki tutarların hepsi aynen gönderilir', async () => {
    const { post } = await show();
    type('₺100,00 × adet', '3');
    type('₺0,50 × adet', '7');
    type('Banka adı', 'Birinci');
    type('Kart (₺)', '10,05');
    fireEvent.click(screen.getByText('Banka ekle'));
    type('Banka adı', 'İkinci', 1);
    type('Kart (₺)', '99', 1);
    fireEvent.click(screen.getByText('Son bankayı kaldır'));
    fireEvent.click(screen.getByText('Banka ekle'));
    expect(field('Banka adı', 1)).toHaveValue('');
    expect(field('Kart (₺)', 1)).toHaveValue('');
    type('Banka adı', 'Üçüncü', 1);
    type('Kart (₺)', '4', 1);
    type('Mobil ödeme (₺)', '1,5');
    type('Kasada bırakılan (₺)', '200');
    type('Fark varsa gerekçesi', 'Bozuk para');
    expect(screen.getByText('Sayılan nakit ₺303,50')).toBeVisible();
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    expect(post.mock.calls).toEqual([['/day-end', {
      sessionId: 's', reason: 'Bozuk para', print: false, carryOver: 20000, mobile: 150,
      banks: [{ name: 'Birinci', amount: 1005 }, { name: 'Üçüncü', amount: 400 }],
      denominations: [{ value: 10000, count: 3 }, { value: 50, count: 7 }],
    }]]);
  });

  it('tuş takımı görünen alana yazar: eklenen banka, kaldırılınca önceki banka, toplam nakde geçince nakit', async () => {
    const { post } = await show();
    key('2');
    expect(field('₺100,00 × adet')).toHaveValue('2');
    expect(within(screen.getByLabelText('Tuş takımı')).getByText(',')).toBeDisabled();
    fireEvent.focus(field('Kart (₺)'));
    key('1');
    fireEvent.click(screen.getByText('Banka ekle'));
    key('8');
    expect(field('Kart (₺)', 1)).toHaveValue('8');
    fireEvent.click(screen.getByText('Son bankayı kaldır'));
    key('5');
    expect(field('Kart (₺)')).toHaveValue('15');
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    for (const k of ['3', ',', '4']) key(k);
    expect(field('Nakit (₺)')).toHaveValue('3,4');
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    const body = post.mock.calls[0][1];
    expect(body).toMatchObject({ cash: 340, banks: [{ name: 'Kart', amount: 1500 }] });
    expect(body).not.toHaveProperty('denominations');
  });

  it('kasa sekmesinde tutar istenmeyen işlemde tuş takımı görünmez, geri dönünce görünen tutara yazar', async () => {
    await show('cash');
    fireEvent.click(screen.getByText('Vardiya devri'));
    expect(screen.queryByLabelText('Tuş takımı')).toBeNull();
    fireEvent.click(screen.getByText('Çekmeceyi aç'));
    expect(screen.queryByLabelText('Tuş takımı')).toBeNull();
    fireEvent.click(screen.getByText('Para çıkışı'));
    key('6');
    expect(field('Tutar (₺)')).toHaveValue('6');
  });

  it('aynı oturumda yenileme yazılanları korur; küpür sırası değişse de adet kendi küpüründe kalır', async () => {
    const { get, post, next } = await show();
    type('₺100,00 × adet', '3');
    type('₺0,50 × adet', '7');
    fireEvent.click(screen.getByText('Banka ekle'));
    type('Banka adı', 'Birinci');
    type('Banka adı', 'İkinci', 1);
    type('Kart (₺)', '12', 1);
    type('Kasada bırakılan (₺)', '5');
    type('Fark varsa gerekçesi', 'Bozuk para');
    next({ denominations: [50, 20000, 10000], suggested: 900 });
    await refresh(get);
    expect(field('₺100,00 × adet')).toHaveValue('3');
    expect(field('₺200,00 × adet')).toHaveValue('');
    expect(screen.getByText('Sayılan nakit ₺303,50')).toBeVisible();
    expect(screen.queryByText(/Kasa oturumu değişti/)).toBeNull();
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    expect(post).toHaveBeenCalledExactlyOnceWith('/day-end', expect.objectContaining({
      reason: 'Bozuk para', carryOver: 500, banks: [{ name: 'Birinci', amount: 0 }, { name: 'İkinci', amount: 1200 }],
      denominations: [{ value: 50, count: 7 }, { value: 20000, count: 0 }, { value: 10000, count: 3 }],
    }));
  });

  it.each<[string, Partial<State>]>([
    ['kasa yeniden açılınca', { session: { ...state.session!, id: 's2' } }],
    ['kasa devredilince', { session: { ...state.session!, cashierId: 'v', cashier: 'Veli' } }],
    ['iş günü değişince', { day: '2026-01-03' }],
  ])('%s önceki sayım yeni sayıma taşınmaz', async (_, changes) => {
    const { get, post, next } = await show();
    type('₺100,00 × adet', '3');
    fireEvent.click(screen.getByText('Banka ekle'));
    type('Kart (₺)', '12', 1);
    type('Mobil ödeme (₺)', '4');
    type('Kasada bırakılan (₺)', '5');
    type('Fark varsa gerekçesi', 'Eski gerekçe');
    fireEvent.click(screen.getByLabelText('Kapanış fişini yazdır'));
    next(changes);
    await refresh(get);
    expect(await screen.findByText(/Kasa oturumu değişti/)).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    expect(screen.getByText('Sayılan nakit ₺0,00')).toBeVisible();
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    expect(post).toHaveBeenCalledExactlyOnceWith('/day-end', {
      sessionId: changes.session?.id ?? 's', reason: '', print: false, carryOver: 0, mobile: 0,
      banks: [{ name: 'Kart', amount: 0 }], denominations: [{ value: 10000, count: 0 }, { value: 50, count: 0 }],
    });
  });

  it('aynı kasa farklı para birimine döndüğünde önceki tutarı ve adetleri taşımaz', async () => {
    const { next, get, post } = await show('close', { currency: 'TRY' });
    type('Kart (₺)', '120');
    type('₺100,00 × adet', '2');
    next({ currency: 'EUR' });
    await refresh(get);
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    expect(field('Kart (EUR)')).toHaveValue('');
    expect(field(/100.*× adet/)).toHaveValue('');
    expect(post).not.toHaveBeenCalled();
  });

  it('onay beklerken başka personel girerse önceki gün sonunu onaylayamaz', async () => {
    const { member, post } = await show();
    fireEvent.click(save());
    expect(screen.getByText('Günü kapat')).toBeDisabled();
    member('ikinci');
    await screen.findByRole('tab', { name: 'Kasa' });
    expect(screen.queryByText('Günü kapat')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('ekranı başka personel devralınca önceki kişinin sayımı görünmez', async () => {
    const { member } = await show();
    type('₺100,00 × adet', '3');
    member('v');
    expect(await screen.findByLabelText('₺100,00 × adet')).toHaveValue('');
    expect(screen.getByText('Sayılan nakit ₺0,00')).toBeVisible();
  });

  it('yenilemeden sonra "bilerek kapat" yeniden sorulur, sayım korunur', async () => {
    const { get, next } = await show('close', { control: { ...control, offline } });
    type('₺100,00 × adet', '3');
    fireEvent.click(screen.getByLabelText('Bekleyemiyorum, bilerek kapat'));
    expect(save()).toBeEnabled();
    next({ control: { ...control, offline: { ...offline, queues: [{ ...queues[0], payments: 9 }] } } });
    await refresh(get);
    expect(screen.getByText(/Kasa 2 · 9 ödeme/)).toBeVisible();
    expect(screen.getByLabelText('Bekleyemiyorum, bilerek kapat')).not.toBeChecked();
    expect(save()).toBeDisabled();
    expect(field('₺100,00 × adet')).toHaveValue('3');
  });

  it('gider düzeltmesinde yönetici PIN’i yenilemeden sonra saklanmaz', async () => {
    const { get, post } = await show('expense', { expenses: [{ id: 'g', description: 'Buz', categoryId: 'cat', createdAt: from, createdByName: 'Ayşe', amount: 500, source: 'POS' }] });
    fireEvent.click(screen.getByText('Düzenle'));
    fireEvent.mouseDown(screen.getByLabelText('Onaylayan'));
    fireEvent.click(await screen.findByRole('option', { name: 'Müdür' }));
    type('Yönetici PIN', '1234');
    await refresh(get);
    expect(field('Yönetici PIN')).toHaveValue('');
    fireEvent.click(screen.getByText('Düzeltmeyi onayla'));
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toMatchObject({ id: 'g', amount: 500, approval: undefined });
  });

  it('rapor yetkisi kalkınca açık duran eski hareketler gizlenir', async () => {
    const { get, next } = await show('history', { timeline: [{ id: '1', kind: 'OPEN', actor: 'Eski görevli', createdAt: from, amount: 0 }] });
    expect(screen.getByText(/Eski görevli/)).toBeVisible();
    // Sunucu eski satırları yine de gönderse bile ekran yetkiye uyar.
    next({ canReport: false });
    await refresh(get);
    expect(screen.queryByText(/Eski görevli/)).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Hareketler' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Kasa' })).toHaveAttribute('aria-selected', 'true');
  });

  it('düğme kilitlenmeden gelen ikinci dokunuş ikinci kapanış isteği göndermez', async () => {
    const { post } = await show();
    let finish!: (value: Count) => void;
    post.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const button = await confirmation();
    act(() => { button.click(); button.click(); });
    expect(post).toHaveBeenCalledOnce();
    expect(field('₺100,00 × adet')).toBeDisabled();
    await act(async () => finish(result));
    expect(await screen.findByText(/Toplam fark/)).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
  });

  it.each([
    ['İşlem gerekçesini yazın.', 422, 'REASON_REQUIRED'],
    ['Önce açık adisyonları kapatın.', 409, 'OPEN_TICKETS'],
    ['Bekleyen ödeme, iade veya cihaz iptalini sonuçlandırın.', 409, 'PENDING_PAYMENTS'],
    ['Nakit taşıyan kuryelerin vardiyalarını kapatın.', 409, 'COURIER_CASH_PENDING'],
    ['Bırakılan tutar sayımı aşamaz.', 400, undefined],
    ['Her banka için tek satır ve bir ad gerekli.', 400, undefined],
  ])('sunucu "%s" diyerek reddederse neden görünür, sayım durur ve yeniden gönderilebilir', async (message, status, code) => {
    const { post } = await show();
    type('₺100,00 × adet', '3');
    type('Kart (₺)', '12');
    post.mockRejectedValueOnce(new ApiError(status, message, code));
    fireEvent.click(await confirmation());
    expect(await screen.findByText(message)).toBeVisible();
    expect(field('₺100,00 × adet')).toHaveValue('3');
    type('Fark varsa gerekçesi', 'Eksik para');
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    const [first, second] = post.mock.calls.map(call => call[1] as Record<string, unknown>);
    expect(second).toEqual({ ...first, reason: 'Eksik para' });
  });

  it('kapanış yanıtı kaybolursa istek kendiliğinden yinelenmez; yenileyince gün kapalıysa yeniden sayım açılmaz', async () => {
    const { get, post, next } = await show();
    type('₺100,00 × adet', '3');
    post.mockRejectedValueOnce(new ApiError(0, 'Sunucuya ulaşılamadı.'));
    fireEvent.click(await confirmation());
    expect(await screen.findByText('Sunucuya ulaşılamadı.')).toBeVisible();
    expect(field('₺100,00 × adet')).toHaveValue('3');
    next({ session: null, closed: true });
    await refresh(get);
    expect(await screen.findByText('Bu iş günü kapandı.')).toBeVisible();
    expect(screen.queryByText('Sayımı kaydet ve Z al')).toBeNull();
    expect(screen.queryByText('Kasayı aç')).toBeNull();
    expect(screen.queryByLabelText('Tuş takımı')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Gün sonu' })).toBeDisabled();
    expect(post).toHaveBeenCalledOnce();
  });

  it.each(['1,5', '-1', '12 ', '1000001'])('geçersiz küpür adedi "%s" toplam diye gösterilmez ve gönderilmez', async value => {
    const { post } = await show();
    type('₺0,50 × adet', value);
    expect(screen.getByText(/Küpür adetlerini tam sayı olarak girin/)).toBeVisible();
    expect(screen.queryByText(/Sayılan nakit/)).toBeNull();
    expect(save()).toBeDisabled();
    // Küpürsüz sayımda gizlenen adet kapanışı engellemez ve gönderilmez.
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    type('Nakit (₺)', '20');
    fireEvent.click(await confirmation());
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toMatchObject({ cash: 2000 });
    expect(post.mock.calls[0][1]).not.toHaveProperty('denominations');
  });

  it('kayıt sınırını aşan küpür toplamı gönderilmez, sınırın altı kuruşu kuruşuna gönderilir', async () => {
    const { post } = await show();
    type('₺100,00 × adet', '214749');
    expect(save()).toBeDisabled();
    type('₺100,00 × adet', '214748');
    expect(screen.getByText('Sayılan nakit ₺21.474.800,00')).toBeVisible();
    fireEvent.click(await confirmation());
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0][1]).toMatchObject({ denominations: [{ value: 10000, count: 214748 }, { value: 50, count: 0 }] });
  });

  it('listeden kalkan küpürün adedi geri gelince canlanmaz ve tuş takımı görünen küpüre yazar', async () => {
    const { get, post, next } = await show();
    key('3');
    next({ denominations: [50] });
    await refresh(get);
    expect(screen.queryByLabelText('₺100,00 × adet')).toBeNull();
    key('7');
    expect(field('₺0,50 × adet')).toHaveValue('7');
    next({ denominations: [10000, 50] });
    await refresh(get);
    expect(field('₺100,00 × adet')).toHaveValue('');
    fireEvent.click(await confirmation());
    await screen.findByText(/Toplam fark/);
    expect(post.mock.calls[0][1]).toMatchObject({ denominations: [{ value: 10000, count: 0 }, { value: 50, count: 7 }] });
  });

  it('kasa oturumu değişince yarım kalan kasa hareketi ve gider yeni oturuma yazılmaz', async () => {
    const { get, post, next } = await show('cash');
    fireEvent.click(screen.getByText('Para çıkışı'));
    type('Tutar (₺)', '75');
    type('Neden', 'Eski neden');
    fireEvent.click(screen.getByRole('tab', { name: 'Giderler' }));
    type('Gider tutarı (₺)', '30');
    type(/^Açıklama/, 'Buz');
    next({ session: { ...state.session!, id: 's2' } });
    await refresh(get);
    expect(await screen.findByText(/Kasa oturumu değişti/)).toBeVisible();
    expect(field('Tutar (₺)')).toHaveValue('');
    expect(field('Neden')).toHaveValue('');
    fireEvent.click(screen.getByRole('tab', { name: 'Giderler' }));
    expect(field('Gider tutarı (₺)')).toHaveValue('');
    expect(field(/^Açıklama/)).toHaveValue('');
    // İşlem türü de başa döner: yeni tutar kasadan çıkış diye yazılmaz.
    fireEvent.click(screen.getByRole('tab', { name: 'Kasa' }));
    type('Tutar (₺)', '10');
    type('Neden', 'Bozuk para');
    fireEvent.click(screen.getByText('Kaydet'));
    await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/drawers/d/movements', { kind: 'IN', reason: 'Bozuk para', amount: 1000 }));
  });

  it('sekme değişince "bilerek kapat" yeniden sorulur, sayım durur', async () => {
    await show('close', { control: { ...control, offline } });
    type('₺100,00 × adet', '3');
    fireEvent.click(screen.getByLabelText('Bekleyemiyorum, bilerek kapat'));
    fireEvent.click(screen.getByRole('tab', { name: 'Giderler' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Gün sonu' }));
    expect(screen.getByLabelText('Bekleyemiyorum, bilerek kapat')).not.toBeChecked();
    expect(save()).toBeDisabled();
    expect(field('₺100,00 × adet')).toHaveValue('3');
  });

  it('dil değişince yazılan sayım korunur ve sayım alanları seçilen dilde görünür', async () => {
    await show();
    type('₺100,00 × adet', '3');
    localStorage.setItem('ik.pos.language', 'ru');
    act(() => { window.dispatchEvent(new Event('ik.pos.language')); });
    expect(field('₺100,00 × шт.')).toHaveValue('3');
    expect(screen.getByText('Пересчитанные наличные ₺300,00')).toBeVisible();
    for (const label of ['Название банка', 'Цифровая клавиатура']) expect(screen.getByLabelText(label)).toBeVisible();
    expect(screen.getByText('Добавить банк')).toBeVisible();
    type('₺100,00 × шт.', '1,5');
    expect(screen.getByText('Введите количество купюр целыми числами и проверьте итог.')).toBeVisible();
  });
});

it.each(['adet', 'toplam'])('kör sayımda 500 TL toplam geçerli, tek banknot geçersiz (%s)', async kind => {
  const { post } = await show('close', { canReport: false, denominations: [50000, 20000, 10000] });
  expect(screen.queryByLabelText('₺500,00 × adet')).toBeNull();
  if (kind === 'adet') {
    type('₺200,00 × adet', '2');
    type('₺100,00 × adet', '1');
    expect(screen.getByText('Sayılan nakit ₺500,00')).toBeVisible();
  } else {
    fireEvent.click(screen.getByLabelText('Küpür adediyle say'));
    type('Nakit (₺)', '500');
  }
  fireEvent.click(await confirmation());
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  const body = post.mock.calls[0][1];
  if (kind === 'adet') expect(body).toHaveProperty('denominations', [{ value: 20000, count: 2 }, { value: 10000, count: 1 }]);
  else {
    expect(body).toHaveProperty('cash', 50000);
    expect(body).not.toHaveProperty('denominations');
  }
});
