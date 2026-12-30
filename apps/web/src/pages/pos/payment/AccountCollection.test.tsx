import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { createPosApi, type PosApi } from '../posApi';
import { AccountsScreen } from './AccountsScreen';

const testRuntime = vi.hoisted(() => ({ refreshDrawer: vi.fn() }));
const { refreshDrawer } = testRuntime;
vi.mock('../offline/OfflineContext', async importOriginal => ({
  ...await importOriginal<typeof import('../offline/OfflineContext')>(),
  useOfflineOptional: () => ({ rt: testRuntime }),
}));

const account = { id: 'a', name: 'Deneme Cari', balance: -10000, canDiscount: true };
const saved = { recorded: true, kind: 'COLLECTION', partyId: 'a', amount: 10000, discount: 1000, net: 9000, method: 'CASH' };
const setup = () => ({
  accounts: async () => ({ items: [account] }),
  account: vi.fn().mockResolvedValue({ account, entries: [], acceptsRequestId: true, acceptsSessionId: true, drawerSessionId: 'd1' }),
  collect: vi.fn().mockRejectedValueOnce(new ApiError(0, 'Kesildi')),
  collectionResult: vi.fn().mockResolvedValue({ recorded: false }),
});
afterEach(() => localStorage.clear());
async function show(api: ReturnType<typeof setup>) {
  const view = render(<AccountsScreen open api={api as unknown as PosApi} onClose={vi.fn()} />);
  fireEvent.click(await screen.findByText(account.name));
  await screen.findByLabelText('İndirim (TL)');
  return view;
}
const submit = () => {
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('İndirim (TL)'), { target: { value: '10' } });
  fireEvent.click(screen.getByText('Tahsil et'));
};
it('yanıt kesildikten sonra aynı işlemle yeniden dener, sonraki tahsilata yeni kimlik verir', async () => {
  refreshDrawer.mockClear();
  const api = setup();
  await show(api);
  submit();
  await waitFor(() => expect(api.collect).toHaveBeenCalledTimes(1));
  const body = api.collect.mock.calls[0][1];
  expect(body).toEqual({ clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/), sessionId: 'd1', method: 'CASH', amount: 10000, discount: 1000 });
  await screen.findByText(/Kayıt bulunamadı/);
  expect(refreshDrawer).not.toHaveBeenCalled();
  api.collect.mockResolvedValue({ net: 9000 });
  submit();
  await screen.findByText(/tahsil edildi/);
  await waitFor(() => expect(refreshDrawer).toHaveBeenCalledTimes(1));
  expect(api.collect.mock.calls[1][1]).toEqual(body);
  submit();
  await waitFor(() => expect(api.collect).toHaveBeenCalledTimes(3));
  expect(api.collect.mock.calls[2][1].clientRequestId).not.toBe(body.clientRequestId);
});
it('kayıt varsa tutarı doğrular ve ikinci kez yazmaz', async () => {
  refreshDrawer.mockClear();
  const api = setup();
  api.collectionResult.mockResolvedValue(saved);
  await show(api);
  submit();
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  await waitFor(() => expect(refreshDrawer).toHaveBeenCalledTimes(1));
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
});
it('sonuç belirsizse pencere kapatılıp açılsa bile önce kontrol eder', async () => {
  const api = setup();
  api.collectionResult.mockRejectedValueOnce(new ApiError(0, 'Kesildi')).mockResolvedValue(saved);
  const view = await show(api);
  submit();
  await screen.findByText('Sonucu kontrol et');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  view.unmount();
  await show(api);
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collect).toHaveBeenCalledTimes(1);
});
it('geç yanıt kapatılmış ekrandan bekleyen işlemi silmez', async () => {
  let finish!: (value: unknown) => void;
  const api = setup();
  api.collect = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  api.collectionResult.mockResolvedValue(saved);
  const view = await show(api);
  submit();
  await waitFor(() => expect(api.collect).toHaveBeenCalledTimes(1));
  view.unmount();
  finish({ net: 9000 });
  await show(api);
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('başka cariye ait yanıtı başarı saymaz ve tahsilatı kilitler', async () => {
  const api = setup();
  api.collectionResult.mockResolvedValue({ ...saved, partyId: 'b' });
  await show(api);
  submit();
  await screen.findByText('Sonucu kontrol et');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(screen.queryByRole('status')).toBeNull();
});

it('oturum değişince eski tahsilatı başka kasaya kendiliğinden yazmaz', async () => {
  const api = setup();
  api.collect = vi.fn().mockRejectedValue(new ApiError(409, 'Kasa değişti', 'POS_DRAWER_SESSION_CHANGED'));
  await show(api);
  submit();
  await screen.findByText('Kasa değişti');
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(api.collectionResult).not.toHaveBeenCalled();
  expect(localStorage.getItem('pos.collection.pending.a')).toBeNull();
});

it('sonucu aynı personel oturumunda salt okunur cari ucundan denetler', async () => {
  const calls: { path: string; method?: string; staff: string | null; body: unknown }[] = [];
  const api = createPosApi({
    getDeviceToken: () => null, getSessionToken: () => 'görevli',
    fetchImpl: async (url, init) => {
      calls.push({ path: String(url).split('/pos/')[1], method: init?.method,
        staff: new Headers(init?.headers).get('X-Pos-Session'), body: init?.body });
      return Response.json(saved);
    },
  });
  const body = { amount: 10000, method: 'CASH', clientRequestId: 'id-1', sessionId: 'd1' };
  await api.collect('a', body);
  expect(await api.collectionResult('id-1')).toEqual(saved);
  await api.matchAccount('a/b', { tickets: ['one', 'two'] });
  expect(calls).toEqual([
    { path: 'accounts/a/collect', method: 'POST', staff: 'görevli', body: JSON.stringify(body) },
    { path: 'accounts/requests/id-1', method: 'GET', staff: 'görevli', body: undefined },
    { path: 'accounts/a%2Fb/match', method: 'POST', staff: 'görevli', body: JSON.stringify({ tickets: ['one', 'two'] }) },
  ]);
});

it('başka sekme tahsilatı bitirdikten sonra eski form ikinci bir ödeme göndermez', async () => {
  const api = setup();
  api.collect.mockReset().mockResolvedValue({ net: 9000 });
  await show(api);
  const { sendCollection } = await import('./collectionRequest');
  await sendCollection(api as unknown as PosApi, account.id, { acceptsRequestId: true, revision: null },
    { amount: 10000, discount: 1000, method: 'CASH' }, null, () => true);
  submit();
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(2));
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText(/Tahsilat durumu değişti/)).toBeInTheDocument();
  submit();
  await screen.findByText(/tahsil edildi/);
  expect(api.collect).toHaveBeenCalledTimes(2);
});

it('diğer sekme işlem yaparken eski tutarı temizler ve kayıtları yeniler', async () => {
  const api = setup();
  await show(api);
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_key: string, _options: unknown, run: (lock: null) => void) => run(null),
  } });
  try {
    submit();
    await screen.findByText(/Bu tahsilat başka sekmede sürüyor/);
    expect(api.collect).not.toHaveBeenCalled();
    expect(api.account).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Tutar')).toHaveValue('');
  } finally {
    if (original) Object.defineProperty(navigator, 'locks', original);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});

it.each([
  { reversed: true },
  { reversed: false, reversal: { entryId: 'iade' } },
])('tekrarda geri alınmış tahsilatı yeni işlem gibi göstermez (%j)', async (status) => {
  const api = setup();
  const entry = { id: 'old', createdAt: '2026-12-12T09:00:00Z', kindLabel: 'Tahsilat', amount: 9000, ...status };
  await show(api);
  submit();
  await screen.findByText(/Kayıt bulunamadı/);
  api.account.mockResolvedValue({ account, entries: [entry], acceptsRequestId: true });
  api.collect.mockResolvedValue({ net: 9000, duplicate: true, entry: { ...entry, id: api.collect.mock.calls[0][1].clientRequestId } });
  submit();
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(3));
  expect(screen.queryByText(/tahsil edildi/)).toBeNull();
  expect(screen.getByText('Önceki tahsilat geri alınmış.')).toBeInTheDocument();
  expect(screen.getByText(/Tahsilat · geri alındı/)).toBeInTheDocument();
  expect(api.collect.mock.calls[1][1]).toEqual(api.collect.mock.calls[0][1]);
});

it('sunucu eski kaydı döndürdüğünde yeni bir tahsilat bildirimi vermez', async () => {
  const api = setup();
  await show(api);
  submit();
  await screen.findByText(/Kayıt bulunamadı/);
  api.collect.mockResolvedValue({ net: 9000, duplicate: true });
  submit();
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(3));
  expect(screen.queryByText(/tahsil edildi/)).toBeNull();
  expect(screen.getByText(/Önceki tahsilat kaydedilmiş/)).toBeInTheDocument();
});

const guarded = () => {
  const api = setup();
  api.account.mockResolvedValue({ account, entries: [], acceptsRequestId: true, acceptsTickets: true });
  api.collect.mockReset().mockResolvedValue({ net: 9000 });
  return { ...api, openAccountTickets: vi.fn().mockResolvedValue({
    totals: { balance: -10000 }, items: [
      { id: 'past', ticketNumber: 11, remaining: 4000, due: 0 },
      { id: 'one', ticketNumber: 12, remaining: 5000, due: 3000 },
      { id: 'two', ticketNumber: 13, remaining: 7000, due: 7000 },
    ],
  }) };
};

it('seçilen adisyonlardan önceki ödemeyi düşer, kısmi tutarı yalnız seçilenlere dağıtır', async () => {
  const api = guarded();
  api.collect.mockResolvedValue({ net: 8000 });
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  expect(screen.getByRole('checkbox', { name: /#11 / })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /#13 / }));
  const amount = screen.getByLabelText('Tutar');
  expect(amount).toHaveValue('70');
  fireEvent.change(amount, { target: { value: '75' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /#12 / }));
  expect(amount).toHaveValue('100');
  fireEvent.change(amount, { target: { value: '60' } });
  expect(screen.getByRole('checkbox', { name: /#12 .*→ ₺0,00/ })).toBeChecked();
  fireEvent.change(amount, { target: { value: '80' } });
  expect(screen.getByRole('checkbox', { name: /#12 .*→ ₺10,00/ })).toBeChecked();
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls[0][1].tickets).toEqual([
    { id: 'two', amount: 7000, remaining: 7000 }, { id: 'one', amount: 1000, remaining: 5000 },
  ]);
});

it('son seçimi kaldırmak eski borca tahsilat başlatmaz, otomatiğe dönüş tutarı temizler', async () => {
  const api = guarded();
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  const row = screen.getByRole('checkbox', { name: /#12 / });
  fireEvent.click(row);
  expect(screen.getByLabelText('Tutar')).toHaveValue('30');
  fireEvent.click(row);
  submit();
  expect(api.collect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('En eskiden başla'));
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it('seçilen adisyon başka kasada kapanırsa eski tutarı ilk borca taşımaz', async () => {
  const api = guarded();
  api.collect.mockRejectedValueOnce(new ApiError(409, 'Borç değişti.', 'ACCOUNT_TICKET_SETTLED'));
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  fireEvent.click(screen.getByRole('checkbox', { name: /#13 / }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText('Adisyon seç');
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(api.collect.mock.calls[0][1].tickets).toEqual([{ id: 'two', amount: 7000, remaining: 7000 }]);
});

it('seçili borçta yanıt kaybolunca önce kaydı arar ve ikinci tahsilat yapmaz', async () => {
  const api = guarded();
  api.collect.mockRejectedValueOnce(new ApiError(0, 'Kesildi'));
  api.collectionResult.mockResolvedValue({ ...saved, amount: 7000, net: 7000, discount: 0 });
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  fireEvent.click(screen.getByRole('checkbox', { name: /#13 / }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it.each([-10000, 0])('duran avans varsa önce borca bağlanır, yeni tahsilat oluşmaz (%i)', async balance => {
  const api = { ...guarded(), matchAccount: vi.fn().mockResolvedValue({ matched: 2000 }) };
  api.account.mockResolvedValue({ account: { ...account, balance }, acceptsTickets: true, entries: [] });
  api.openAccountTickets.mockResolvedValueOnce({ totals: { balance, advance: 2000, due: 2000 - balance },
    items: [{ id: 'a', remaining: 2000 - balance, due: 2000 - balance }] })
    .mockResolvedValue({ totals: { balance, advance: 0, due: -balance }, items: [] });
  await show(api);
  const match = await screen.findByRole('button', { name: 'En eskiden başlayarak eşleştir' });
  expect(api.matchAccount).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '20' } });
  fireEvent.click(match);
  await screen.findByText(/Borçla eşleştirildi.*20,00/);
  await waitFor(() => expect(api.openAccountTickets).toHaveBeenCalledTimes(2));
  expect(api.matchAccount).toHaveBeenCalledWith('a', {});
  expect(api.collect).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
});

it('eski tahsilatı eşleştirirken yalnız seçilen borçlar gönderilir, bekleyen yanıt ikinci kez yazılmaz', async () => {
  let finish!: (value: { matched: number }) => void;
  const api = { ...guarded(), matchAccount: vi.fn().mockReturnValue(new Promise(resolve => { finish = resolve; })) };
  api.openAccountTickets.mockResolvedValueOnce({ totals: { balance: -10000, unmatched: 6000, due: 10000 },
    items: [{ id: 'a', ticketNumber: 10, remaining: 6000, due: 0 }, { id: 'b', ticketNumber: 20, remaining: 10000, due: 10000 }] });
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  const match = screen.getByText('Seçilen borçlarla eşleştir');
  expect(match).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /#10 / }));
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(match);
  fireEvent.click(match);
  expect(api.matchAccount).toHaveBeenCalledTimes(1);
  expect(api.matchAccount).toHaveBeenCalledWith('a', { tickets: ['a'] });
  finish({ matched: 6000 });
  await screen.findByText(/Borçla eşleştirildi.*60,00/);
  expect(api.collect).not.toHaveBeenCalled();
});

it('eski tahsilatı eşleştirirken yanıt kaybolursa yeni kayıt açmadan tekrar okur', async () => {
  const api = { ...guarded(), matchAccount: vi.fn().mockRejectedValue(new ApiError(0, 'Kesildi')) };
  api.openAccountTickets.mockResolvedValueOnce({ totals: { balance: -10000, unmatched: 6000, due: 10000 },
    items: [{ id: 'a', ticketNumber: 10, remaining: 16000, due: 10000 }] });
  await show(api);
  fireEvent.click(await screen.findByText('En eskiden başlayarak eşleştir'));
  await screen.findByText(/Eşleştirme doğrulanamadı/);
  expect(api.matchAccount).toHaveBeenCalledTimes(1);
  expect(api.openAccountTickets).toHaveBeenCalledTimes(2);
  expect(api.collect).not.toHaveBeenCalled();
});

it('not klavyesinde Tamam yalnız notu taşır, tahsilat ayrıca onaylanır', async () => {
  const api = guarded();
  await show(api);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '90' } });
  fireEvent.click(screen.getByRole('button', { name: 'Not · Ekran klavyesi' }));
  fireEvent.change(await screen.findByLabelText('Not metni'), { target: { value: 'Masa 12' } });
  fireEvent.click(screen.getByText('Tamam'));
  expect(api.collect).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Not')).toHaveValue('Masa 12');
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(api.collect.mock.calls[0][1]).toMatchObject({ note: 'Masa 12', amount: 9000 });
});

it('brüt tahsilatı en eski borçtan başlatır, görülen kalanları gönderir', async () => {
  const api = guarded();
  await show(api);
  submit();
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls[0][1].tickets).toEqual([
    { id: 'one', amount: 3000, remaining: 5000 }, { id: 'two', amount: 7000, remaining: 7000 },
  ]);
});

it.each(['ACCOUNT_TICKET_CHANGED', 'ACCOUNT_TICKET_SETTLED'])('%s sonrası tutar silinir ve otomatik tekrar olmaz', async code => {
  const api = guarded();
  api.collect.mockRejectedValueOnce(new ApiError(409, 'Borç değişti.', code));
  await show(api);
  submit();
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('borcu aşan kısım açıkça onaylanmadan avansa dönüşmez, tutar değişince yeniden onay ister', async () => {
  const api = guarded();
  api.collect.mockResolvedValue({ net: 11500 });
  await show(api);
  const amount = screen.getByLabelText('Tutar');
  fireEvent.change(amount, { target: { value: '110' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /avans/ }));
  fireEvent.change(amount, { target: { value: '115' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /avans/ }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls[0][1].amount).toBe(11500);
  expect(api.collect.mock.calls[0][1].tickets.map((t: { amount: number }) => t.amount)).toEqual([3000, 7000]);
});

it('bakiye ile açık hesap listesi çelişirse korumasız göndermez', async () => {
  const api = guarded();
  api.openAccountTickets.mockResolvedValue({ totals: { balance: 0 }, items: [] });
  await show(api);
  submit();
  expect(api.collect).not.toHaveBeenCalled();
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it('kısmi ödeme yalnız karşılanan satırlara gider ve işlemden sonra tutar temizlenir', async () => {
  const api = guarded();
  api.collect.mockResolvedValue({ net: 4500 });
  await show(api);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '45' } });
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls[0][1].tickets).toEqual([
    { id: 'one', amount: 3000, remaining: 5000 }, { id: 'two', amount: 1500, remaining: 7000 },
  ]);
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it('200 satırı aşan dağıtımda korumayı kaldırmaz, daha küçük tutar seçilebilir', async () => {
  const api = guarded();
  api.openAccountTickets.mockResolvedValue({
    totals: { balance: -10000 },
    items: Array.from({ length: 201 }, (_, i) => ({ id: String(i), remaining: 1, due: 1 })),
    truncated: true,
  });
  await show(api);
  const input = screen.getByLabelText('Tutar');
  fireEvent.change(input, { target: { value: '2,01' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(screen.getByText(/açık adisyonlarla eşleştirilemedi/)).toBeInTheDocument();
  fireEvent.change(input, { target: { value: '2' } });
  expect(screen.getByText('Tahsil et')).toBeEnabled();
  expect(api.collect).not.toHaveBeenCalled();
});

it('tekrar reddedildiğinde kayıt bulunamadı mesajı kasa açma talimatını örtmez', async () => {
  const api = setup();
  api.collect.mockRejectedValueOnce(new ApiError(409, 'Nakit işlem için kasayı başlatın.', 'DRAWER_REQUIRED'));
  await show(api);
  submit();
  await screen.findByText(/Kayıt bulunamadı/);
  submit();
  await waitFor(() => expect(api.collectionResult).toHaveBeenCalledTimes(2));
  expect(screen.getByText(/Nakit işlem için kasayı başlatın/)).toBeInTheDocument();
  expect(screen.queryByText(/Kayıt bulunamadı/)).toBeNull();
  expect(api.collect.mock.calls[1][1]).toEqual(api.collect.mock.calls[0][1]);
});

it.each(['cari', 'sorgu'])('yanıt ve %s okuması kesilirse başarısızlık iddiasında bulunmaz', async source => {
  const api = setup();
  api.collectionResult.mockRejectedValueOnce(new ApiError(0, 'Kesildi'));
  await show(api);
  if (source === 'cari') api.account.mockRejectedValueOnce(new ApiError(0, 'Kesildi'));
  submit();
  await screen.findByText('Sonucu kontrol et');
  expect(screen.getByText(/Tahsilatın sonucu bilinmiyor/)).toBeInTheDocument();
  expect(screen.queryByText(/gönderilemedi/)).toBeNull();
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('şube değişince diğer şubenin bekleyen tahsilatını kullanmaz, dönünce doğrular', async () => {
  const api = setup();
  const detail = { account, entries: [], acceptsRequestId: true };
  api.account.mockResolvedValue({ ...detail, branchId: 'first' });
  const first = await show(api);
  submit();
  await screen.findByText(/Kayıt bulunamadı/);
  first.unmount();
  api.account.mockResolvedValue({ ...detail, branchId: 'second' });
  api.collect.mockResolvedValue({ net: 9000 });
  const second = await show(api);
  submit();
  await screen.findByText(/tahsil edildi/);
  expect(api.collectionResult).toHaveBeenCalledTimes(1);
  expect(api.collect.mock.calls[0][1].clientRequestId).not.toBe(api.collect.mock.calls[1][1].clientRequestId);
  second.unmount();
  api.account.mockResolvedValue({ ...detail, branchId: 'first' });
  api.collectionResult.mockResolvedValue(saved);
  await show(api);
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collectionResult).toHaveBeenLastCalledWith(api.collect.mock.calls[0][1].clientRequestId);
});

it('şube bilgisi yeni gelmeye başlarsa eski kaydı önce denetler', async () => {
  const api = setup();
  localStorage.setItem('pos.collection.pending.a', 'old');
  api.account.mockResolvedValue({ account, entries: [], branchId: 'first', acceptsRequestId: true });
  api.collectionResult.mockResolvedValue(saved);
  await show(api);
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collectionResult).toHaveBeenCalledWith('old');
  expect(localStorage.getItem('pos.collection.pending.a')).toBeNull();
});

it('liste de çevrimdışı kalırsa sonuç denetimi ve işlem uyarısı kaybolmaz', async () => {
  const api = {
    ...setup(),
    accounts: vi.fn().mockResolvedValueOnce({ items: [account] }).mockRejectedValue(new ApiError(0, 'Kesildi')),
  };
  api.account.mockResolvedValue({ account, entries: [], branchId: 'first', acceptsRequestId: true });
  api.collectionResult.mockRejectedValueOnce(new ApiError(0, 'Kesildi')).mockResolvedValue(saved);
  await show(api);
  submit();
  await screen.findByText('Sonucu kontrol et');
  await waitFor(() => expect(api.accounts).toHaveBeenCalledTimes(2));
  expect(screen.getByText(/Tahsilatın sonucu bilinmiyor/)).toBeInTheDocument();
  expect(screen.queryByText(/gönderilemedi/)).toBeNull();
  api.account.mockRejectedValueOnce(new ApiError(0, 'Kesildi'));
  fireEvent.click(screen.getByText('Sonucu kontrol et'));
  await screen.findByText(/Tahsilatın sonucu bilinmiyor/);
  fireEvent.click(screen.getByText('Sonucu kontrol et'));
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('işlem kimliği başka kayıtta ise uyarıyı ve bekleyen kimliği korur', async () => {
  const api = setup();
  api.collect.mockReset().mockRejectedValue(new ApiError(409, 'Kayıtları kontrol edin.', 'REQUEST_ID_REUSED'));
  await show(api);
  submit();
  await waitFor(() => expect(api.collectionResult).toHaveBeenCalledTimes(1));
  expect(screen.getByText('Kayıtları kontrol edin.')).toBeInTheDocument();
  expect(screen.queryByText(/yeniden deneyebilirsiniz/)).toBeNull();
  expect(localStorage.getItem('pos.collection.pending.a')).toBe(api.collect.mock.calls[0][1].clientRequestId);
});

it.each(['second', undefined])('tahsilat sürerken şube değişirse veya kaybolursa eski formu kilitler (%s)', async branchId => {
  const api = setup();
  const detail = { account: { ...account, qrTopUp: true }, entries: [], acceptsRequestId: true };
  api.account.mockResolvedValueOnce({ ...detail, branchId: 'first' }).mockResolvedValue({ ...detail, branchId });
  const view = await show(api);
  submit();
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Tahsil et')).toBeNull();
  expect(screen.queryByLabelText('Tutar')).toBeNull();
  expect(screen.queryByLabelText('Yükleme tutarı')).toBeNull();
  expect(screen.queryByLabelText('Bakiye')).toBeNull();
  expect(screen.getByText(/Şube değişti/)).toBeInTheDocument();
  expect(api.collectionResult).not.toHaveBeenCalled();
  expect(api.collect).toHaveBeenCalledTimes(1);
  view.unmount();
  api.account.mockResolvedValue({ ...detail, branchId: 'first' });
  api.collectionResult.mockResolvedValue(saved);
  await show(api);
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
});

it.each([-10000, 0, 8000])('sunucu desteklediğinde görülen %i kuruş bakiyeyi işaretiyle gönderir', async balance => {
  const api = setup();
  api.account.mockResolvedValue({ account: { ...account, balance }, entries: [], acceptsRequestId: true, acceptsExpectedBalance: true });
  api.collect.mockReset().mockResolvedValue({ net: 3000 });
  await show(api);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '30' } });
  if (balance >= 0) fireEvent.click(screen.getByRole('checkbox', { name: /avans/ }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls[0][1]).toMatchObject({ amount: 3000, expectedBalance: balance });
});

it('başka kasa bakiyeyi değiştirince eski tutarı ve avans onayını siler, yeni bakiye ile yeniden onay ister', async () => {
  const api = setup();
  const detail = { entries: [], acceptsRequestId: true, acceptsExpectedBalance: true };
  api.account.mockResolvedValueOnce({ ...detail, account }).mockResolvedValue({ ...detail, account: { ...account, balance: 0 } });
  api.collect.mockReset().mockRejectedValueOnce(new ApiError(409, 'Bakiye değişti.', 'ACCOUNT_BALANCE_CHANGED')).mockResolvedValue({ net: 11000 });
  await show(api);
  const input = screen.getByLabelText('Tutar');
  fireEvent.change(input, { target: { value: '110' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /avans/ }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText('Bakiye değişti.');
  expect(input).toHaveValue('');
  expect(screen.queryByRole('checkbox', { name: /avans/ })).toBeNull();
  expect(api.collect).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: '110' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /avans/ }));
  fireEvent.click(screen.getByText('Tahsil et'));
  await screen.findByText(/tahsil edildi/);
  expect(api.collect.mock.calls.map(([, b]) => b.expectedBalance)).toEqual([-10000, 0]);
});

it.each(['d2', null])('yanıt kesilip kasa oturumu değiştiğinde (%s) eski tahsilatı tek dokunuşla aktaramaz', async drawerSessionId => {
  const api = setup();
  await show(api);
  api.account.mockResolvedValue({ account, entries: [], acceptsRequestId: true, acceptsSessionId: true, drawerSessionId });
  submit();
  await waitFor(() => expect(api.collectionResult).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByLabelText('İndirim (TL)')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.click(screen.getByText('Tahsil et'));
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('pos.collection.pending.a')).toBe(api.collect.mock.calls[0][1].clientRequestId);
  expect(screen.getByText(/Kasa oturumu değişti/)).toBeInTheDocument();
});

it('geç gelen eski oturum kaydını gösterir, yeni kasada tahsilatı tekrarlatmaz', async () => {
  const api = setup();
  await show(api);
  api.account.mockResolvedValue({ account, entries: [], acceptsRequestId: true, acceptsSessionId: true, drawerSessionId: 'd2' });
  api.collectionResult.mockResolvedValue({ ...saved, sessionId: 'd1' });
  submit();
  await screen.findByText(/Önceki tahsilat kaydedilmiş/);
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('pos.collection.pending.a')).toBeNull();
});

it('pencere kapandıktan sonra reddedilen tahsilatı yeniden açınca sorgular, kendiliğinden yazmaz', async () => {
  const api = setup();
  let reject!: (err: Error) => void;
  api.collect = vi.fn(() => new Promise((_, fail) => { reject = fail; }));
  const view = await show(api);
  submit();
  await waitFor(() => expect(api.collect).toHaveBeenCalledTimes(1));
  const id = api.collect.mock.calls[0][1].clientRequestId;
  view.unmount();
  reject(new ApiError(409, 'Kasa değişti', 'POS_DRAWER_SESSION_CHANGED'));
  await new Promise(resolve => setTimeout(resolve, 0));
  await show(api);
  await waitFor(() => expect(api.collectionResult).toHaveBeenCalledWith(id));
  expect(screen.getByText(/Kayıt bulunamadı/)).toBeVisible();
  expect(screen.getByLabelText('Tutar')).toHaveValue('');
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('yüzdeyi brüt tutardan kuruşa yuvarlar ve yalnız hesaplanan indirimi yollar', async () => {
  const api = setup();
  api.collect.mockReset().mockResolvedValue({ net: 7003 });
  await show(api);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '80,04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Yüzde' }));
  fireEvent.change(screen.getByLabelText('İndirim (%)'), { target: { value: '12,5' } });
  expect(screen.getByText(/Net tahsilat/)).toHaveTextContent('70,03');
  fireEvent.click(screen.getByText('Tahsil et'));
  await waitFor(() => expect(api.collect).toHaveBeenCalledTimes(1));
  expect(api.collect.mock.calls[0][1]).toMatchObject({ amount: 8004, discount: 1001 });
  await screen.findByText(/tahsil edildi/);
  expect(screen.getByLabelText('İndirim (TL)')).toHaveValue('');
});

it('oran geçersizse veya sıfır kuruşa yuvarlanırsa indirim sessizce kaybolmaz', async () => {
  await show(setup());
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('İndirim (TL)'), { target: { value: '0,25' } });
  fireEvent.click(screen.getByRole('button', { name: 'Yüzde' }));
  const field = screen.getByLabelText('İndirim (%)');
  expect(field).toHaveValue('');
  for (const value of ['100', '105', '12,345', '0,01', '-2']) {
    fireEvent.change(field, { target: { value } });
    expect(screen.getByText('Tahsil et')).toBeDisabled();
  }
});

const receipt = { id: 'r1', kind: 'COLLECTION', amount: 2900, method: 'CASH', methodLabel: 'Nakit', createdAt: '2026-12-29T12:00:00Z' };
function reversalApi(enabled = true) {
  const api = { ...setup(), reverseCollection: vi.fn() };
  api.account.mockResolvedValue({ account, entries: [receipt], acceptsSessionId: true, drawerSessionId: 'd1', canReverseCollection: enabled });
  return api;
}
it('geri alma yetkisi yoksa veya hareket geri alınmışsa işlem sunmaz', async () => {
  const api = reversalApi(false);
  const first = await show(api);
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
  first.unmount();
  api.account.mockResolvedValue({ account, acceptsSessionId: true, canReverseCollection: true, drawerSessionId: 'd1',
    entries: [{ ...receipt, reversal: { entryId: 'x' } }, { ...receipt, id: 'r2', reversed: true },
      { ...receipt, id: 'r3', amount: -2900 }, { ...receipt, id: 'r4', kind: 'DISCOUNT' }] });
  await show(api);
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
});

it('gerekçe ve açık kasa ile bir kez geri alır, bakiyeyi yeniden okur', async () => {
  const api = reversalApi();
  await show(api);
  api.account.mockResolvedValue({ account: { ...account, balance: -12900 }, entries: [{ ...receipt, reversed: true }] });
  api.reverseCollection.mockResolvedValue({ account, entry: { ...receipt, reversed: true } });
  fireEvent.click(screen.getByText('Tahsilatı geri al'));
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Tahsilatı geri al');
  const confirm = screen.getByRole('button', { name: 'Geri almayı onayla' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Geri alma nedeni'), { target: { value: ' Yanlış cari ' } });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText('Tahsilat geri alındı.');
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
  expect(api.reverseCollection).toHaveBeenCalledWith('a', 'r1', { reason: 'Yanlış cari', sessionId: 'd1' });
  await screen.findByText(/geri alındı$/);
  expect(api.account).toHaveBeenCalledTimes(2);
});

it('geri alma yanıtı kaybolunca başarı bildirmez ve ikinci istek göndermez', async () => {
  const api = reversalApi();
  api.reverseCollection.mockRejectedValue(new ApiError(0, 'Kesildi'));
  await show(api);
  fireEvent.click(screen.getByText('Tahsilatı geri al'));
  fireEvent.change(screen.getByLabelText('Geri alma nedeni'), { target: { value: 'Düzeltme' } });
  fireEvent.click(screen.getByText('Geri almayı onayla'));
  await screen.findByText(/Geri alma sonucu doğrulanamadı/);
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Tahsilat geri alındı.')).toBeNull();
});

it.each([
  [true, /zaten geri alınmış/],
  [false, /bugüne ters kayıt/],
] as const)('sayılmış tahsilatta önceki sayım ile yeni hareketi ayırır, tekrar %s', async (duplicate, message) => {
  const api = reversalApi();
  await show(api);
  const entry = { ...receipt, reversal: { entryId: 'new' } };
  api.reverseCollection.mockResolvedValue({ account, entry, duplicate });
  api.account.mockResolvedValue({ account, entries: [entry], canReverseCollection: true, acceptsSessionId: true, drawerSessionId: 'd1' });
  fireEvent.click(screen.getByText('Tahsilatı geri al'));
  fireEvent.change(screen.getByLabelText('Geri alma nedeni'), { target: { value: 'Düzeltme' } });
  fireEvent.click(screen.getByText('Geri almayı onayla'));
  await screen.findByText(message);
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
});

it('kasa kapalıysa veya önceki sunucu yetki bildirmiyorsa geri almayı açmaz', async () => {
  const api = reversalApi();
  api.account.mockResolvedValueOnce({ account, entries: [receipt], canReverseCollection: true, acceptsSessionId: true, drawerSessionId: null });
  const first = await show(api);
  expect(screen.getByText('Geri almak için kasa açın.')).toBeVisible();
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
  first.unmount();
  api.account.mockResolvedValueOnce({ account, entries: [receipt], acceptsSessionId: true, drawerSessionId: 'd1' });
  await show(api);
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
});

function reverseWithReason() {
  fireEvent.click(screen.getByText('Tahsilatı geri al'));
  fireEvent.change(screen.getByLabelText('Geri alma nedeni'), { target: { value: 'Düzeltme' } });
  fireEvent.click(screen.getByText('Geri almayı onayla'));
}

it('kayıp geri alma yanıtını aynı hareketten doğrular, ikinci kez para verdirmez', async () => {
  const api = reversalApi();
  await show(api);
  api.reverseCollection.mockRejectedValue(new ApiError(0, 'Kesildi'));
  api.account.mockResolvedValue({ account, entries: [{ ...receipt, reversal: { entryId: 'new' } }] });
  reverseWithReason();
  await screen.findByText(/Geri alma kayıtlarda görünüyor/);
  expect(screen.queryByText(/Geri alma sonucu doğrulanamadı/)).toBeNull();
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
});

it('geri alma ve sonraki okuma kesilince uyarıyı korur, yeniden açınca sadece sorgular', async () => {
  const api = reversalApi();
  const first = await show(api);
  api.reverseCollection.mockRejectedValue(new ApiError(0, 'Kesildi'));
  api.account.mockRejectedValueOnce(new ApiError(0, 'Kesildi'));
  reverseWithReason();
  await screen.findByText('Sonucu kontrol et');
  expect(screen.getByText(/Geri alma sonucu doğrulanamadı/)).toBeVisible();
  first.unmount();
  api.account.mockResolvedValue({ account, entries: [{ ...receipt, reversed: true }] });
  await show(api);
  await screen.findByText(/Geri alma kayıtlarda görünüyor/);
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
});

it('ilk okuma eski kaldığında yeniden yazmadan aynı hareketi elle kontrol eder', async () => {
  const api = reversalApi();
  api.reverseCollection.mockRejectedValue(new ApiError(0, 'Kesildi'));
  await show(api);
  reverseWithReason();
  const check = await screen.findByText('Sonucu kontrol et');
  expect(screen.queryByText('Tahsilatı geri al')).toBeNull();
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);
  await screen.findByText(/Son kontrolde geri alma görünmüyor/);
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Tahsilatı geri al')).toBeVisible();
});

it('listeden çıkan tahsilatı aynı hesaba ait hareket kimliğiyle doğrular', async () => {
  const api = reversalApi();
  await show(api);
  api.reverseCollection.mockRejectedValue(new ApiError(0, 'Kesildi'));
  api.account.mockResolvedValue({ account, entries: [], acceptsRequestId: true });
  api.collectionResult.mockResolvedValue({ ...saved, reversed: true, amount: 3900, net: 2900 });
  reverseWithReason();
  await screen.findByText(/Geri alma kayıtlarda görünüyor/);
  expect(api.collectionResult).toHaveBeenCalledWith('r1');
  expect(api.reverseCollection).toHaveBeenCalledTimes(1);
});

function fullDiscountApi(enabled = true) {
  const api = setup();
  api.account.mockResolvedValue({ account: { ...account, fullDiscount: enabled }, entries: [], acceptsRequestId: true, acceptsExpectedBalance: true });
  return api;
}

async function enterFullDiscount(api: ReturnType<typeof setup>, percent = false) {
  await show(api);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '100' } });
  if (percent) fireEvent.click(screen.getByRole('button', { name: 'Yüzde' }));
  fireEvent.change(screen.getByLabelText(percent ? 'İndirim (%)' : 'İndirim (TL)'), { target: { value: '100' } });
}

it.each([true, false])('tam indirimde gerekçe ister ve nakit tahsil edildi demez (yüzde: %s)', async percent => {
  const api = fullDiscountApi();
  api.collect.mockReset().mockResolvedValue({ net: 0, discount: 10000 });
  await enterFullDiscount(api, percent);
  const save = screen.getByText('İndirimi kaydet');
  expect(save).toBeDisabled();
  expect(screen.queryByRole('combobox', { name: 'Yöntem' })).toBeNull();
  const reason = screen.getByLabelText('İndirim gerekçesi');
  fireEvent.change(reason, { target: { value: '   ' } });
  expect(save).toBeDisabled();
  fireEvent.change(reason, { target: { value: ' İkram ' } });
  fireEvent.click(save);
  await screen.findByText(/indirim kaydedildi/i);
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(api.collect.mock.calls[0][1]).toMatchObject({ amount: 10000, discount: 10000, note: 'İkram', expectedBalance: -10000 });
  expect(screen.queryByText(/tahsil edildi/)).toBeNull();
});

it('tam indirim izni yoksa eşit tutar kabul edilmez', async () => {
  await enterFullDiscount(fullDiscountApi(false));
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it('tam indirim izni yuvarlama veya avans yoluyla borç silmez', async () => {
  await enterFullDiscount(fullDiscountApi(), true);
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '0,01' } });
  fireEvent.change(screen.getByLabelText('İndirim (%)'), { target: { value: '99' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Tutar'), { target: { value: '101' } });
  fireEvent.change(screen.getByLabelText('İndirim (%)'), { target: { value: '100' } });
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it('yanıt kesilirse aynı kimlikle doğrulanan tam indirimi tahsilat gibi göstermez', async () => {
  const api = fullDiscountApi();
  api.collectionResult.mockResolvedValue({ ...saved, discount: 10000, net: 0 });
  await enterFullDiscount(api);
  fireEvent.change(screen.getByLabelText('İndirim gerekçesi'), { target: { value: 'İkram' } });
  fireEvent.click(screen.getByText('İndirimi kaydet'));
  await screen.findByText(/Önceki tam indirim kaydedilmiş/);
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Tahsil et')).toBeDisabled();
});

it.each([0, 9999, undefined])('eksik indirimle gelen sıfır net yeni işlemi açmaz (%s)', async discount => {
  const api = fullDiscountApi();
  localStorage.setItem('pos.collection.pending.a', 'check');
  api.collectionResult.mockResolvedValue({ ...saved, discount, net: 0 });
  await show(api);
  await screen.findByText('Sonucu kontrol et');
  expect(localStorage.getItem('pos.collection.pending.a')).toBe('check');
  expect(screen.queryByText(/tam indirim kaydedilmiş/)).toBeNull();
});

it('yanlış indirim tutarıyla sıfır net dönerse onay yerine işlem kimliğini sorgular', async () => {
  const api = fullDiscountApi();
  api.collect.mockReset().mockResolvedValue({ net: 0, discount: 100 });
  api.collectionResult.mockRejectedValue(new ApiError(0, 'Kesildi'));
  await enterFullDiscount(api);
  fireEvent.change(screen.getByLabelText('İndirim gerekçesi'), { target: { value: 'İkram' } });
  fireEvent.click(screen.getByText('İndirimi kaydet'));
  await screen.findByText('Sonucu kontrol et');
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
  expect(screen.queryByText(/indirim kaydedildi/i)).toBeNull();
});

it('tam indirimi yalnız seçilen adisyonun önceki ödemeden kalan borcuna uygular', async () => {
  const api = guarded();
  api.account.mockResolvedValue({ account: { ...account, fullDiscount: true }, entries: [], acceptsRequestId: true, acceptsTickets: true });
  api.collect.mockResolvedValue({ net: 0, discount: 3000 });
  await show(api);
  fireEvent.click(await screen.findByText('Adisyon seç'));
  fireEvent.click(screen.getByRole('checkbox', { name: /#12 / }));
  expect(screen.getByLabelText('Tutar')).toHaveValue('30');
  fireEvent.change(screen.getByLabelText('İndirim (TL)'), { target: { value: '30' } });
  fireEvent.change(screen.getByLabelText('İndirim gerekçesi'), { target: { value: 'İkram' } });
  fireEvent.click(screen.getByText('İndirimi kaydet'));
  await screen.findByText(/indirim kaydedildi/i);
  expect(api.collect.mock.calls[0][1].tickets).toEqual([{ id: 'one', remaining: 5000, amount: 3000 }]);
});

it.each([true, false])('sıfır hareketin indirim tutarını geri almadan önce doğrular (eşit: %s)', async valid => {
  const api = reversalApi();
  const row = { ...receipt, amount: 0, note: 'İkram' };
  const owner = { ...account, fullDiscount: true };
  api.account.mockResolvedValue({ account: owner, entries: [row], acceptsRequestId: true, acceptsSessionId: true, drawerSessionId: 'd1', canReverseCollection: true });
  api.collectionResult.mockResolvedValue({ ...saved, net: 0, discount: valid ? 10000 : 9999 });
  await show(api);
  fireEvent.click(screen.getByText('İndirimi geri al'));
  expect(api.collectionResult).toHaveBeenCalledWith(row.id);
  if (!valid) {
    await screen.findByText('Tam indirim doğrulanamadı. Cari hareketlerini yenileyin.');
    expect(api.reverseCollection).not.toHaveBeenCalled();
    return;
  }
  const dialog = await screen.findByRole('dialog', { name: 'İndirimi geri al' });
  expect(dialog).toHaveTextContent('₺100,00');
  expect(dialog).toHaveTextContent('Kasadan para çıkmayacak');
  api.reverseCollection.mockResolvedValue({ account, entry: { ...row, reversed: true } });
  api.account.mockResolvedValue({ account: owner, entries: [{ ...row, reversed: true }] });
  fireEvent.change(screen.getByLabelText('Geri alma nedeni'), { target: { value: 'Yanlış müşteri' } });
  fireEvent.click(screen.getByText('Geri almayı onayla'));
  await screen.findByText(/Tam indirim geri alındı/);
  expect(api.reverseCollection).toHaveBeenCalledWith('a', row.id, { reason: 'Yanlış müşteri', sessionId: 'd1' });
  expect(api.collect).not.toHaveBeenCalled();
});

it.each([
  { account: { id: 'b' } },
  { entry: { id: 'farkli' } },
  { entry: { kind: 'ADJUST' } },
  { entry: { amount: 10000 } },
  { entry: { method: 'CARD' } },
  { discount: 1000 },
])('tam indirimde ilk yanıt uyuşmazsa aynı kimliği sorgular (%j)', async patch => {
  const api = fullDiscountApi();
  api.collect.mockReset().mockImplementation(async (_party, body) => ({
    net: 0, discount: 10000, account, ...patch,
    entry: { id: body.clientRequestId, amount: 0, method: 'CASH', kind: 'COLLECTION', ...patch.entry },
  }));
  api.collectionResult.mockRejectedValue(new ApiError(0, 'Kesildi'));
  await enterFullDiscount(api);
  fireEvent.change(screen.getByLabelText('İndirim gerekçesi'), { target: { value: 'İkram' } });
  fireEvent.click(screen.getByText('İndirimi kaydet'));
  await waitFor(() => expect(api.account).toHaveBeenCalledTimes(2));
  expect(api.collectionResult).toHaveBeenCalledWith(api.collect.mock.calls[0][1].clientRequestId);
  expect(screen.queryByText(/tam indirim kaydedildi/i)).toBeNull();
  expect(await screen.findByText('Sonucu kontrol et')).toBeVisible();
  expect(api.collect).toHaveBeenCalledTimes(1);
});

it('çelişen brüt ve net tutarla bekleyen tahsilatı kapatmaz', async () => {
  const api = setup();
  localStorage.setItem('pos.collection.pending.a', 'kontrol');
  api.collectionResult.mockResolvedValue({ ...saved, discount: 10000, net: 9000 });
  await show(api);
  await waitFor(() => expect(api.collectionResult).toHaveBeenCalledWith('kontrol'));
  expect(localStorage.getItem('pos.collection.pending.a')).toBe('kontrol');
  expect(await screen.findByText('Sonucu kontrol et')).toBeVisible();
  expect(screen.queryByText(/Önceki tahsilat kaydedilmiş/)).toBeNull();
});

it.each([true, false])('ayrıntılı geçerli yanıtta aynı tahsilatı sorgulamaz (tam indirim %s)', async full => {
  const api = fullDiscountApi();
  api.collect.mockReset().mockImplementation(async (_party, body) => ({
    account, net: body.amount - body.discount, discount: body.discount,
    entry: { id: body.clientRequestId, amount: body.amount - body.discount, method: body.method, kind: 'COLLECTION' },
  }));
  if (full) {
    await enterFullDiscount(api);
    fireEvent.change(screen.getByLabelText('İndirim gerekçesi'), { target: { value: 'İkram' } });
    fireEvent.click(screen.getByText('İndirimi kaydet'));
  } else {
    await show(api);
    submit();
  }
  await screen.findByText(full ? /tam indirim kaydedildi/i : /tahsil edildi/);
  expect(api.collect).toHaveBeenCalledTimes(1);
  expect(api.collectionResult).not.toHaveBeenCalled();
  expect(localStorage.getItem('pos.collection.pending.a')).toBeNull();
});
