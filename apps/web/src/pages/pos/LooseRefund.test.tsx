import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../../api/client';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PosSettingsValues } from '../../lib/posFloor';
import type { PosApi } from './posApi';
import { WasteDialog, type RefundDraft } from './WasteDialog';

const testRuntime = vi.hoisted(() => ({ refreshDrawer: vi.fn() }));
const { refreshDrawer } = testRuntime;
vi.mock('./offline/OfflineContext', async importOriginal => ({
  ...await importOriginal<typeof import('./offline/OfflineContext')>(),
  useOfflineOptional: () => ({ rt: testRuntime }),
}));

const item = { id: 'p', name: 'Çay', categoryId: null, price: 5000, code: null, barcode: null, taxRateBp: 1000,
  color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], soldOut: true, remaining: 0 };

beforeEach(() => sessionStorage.clear());
const result = { ticketId: 't', number: 42, refundId: 'r', amount: 3050, restock: false, payments: [{ methodId: 'cash', amount: 3050, status: 'SUCCESS' }], duplicate: false };
function setup(currency = 'TRY') {
  const api = {
    menu: vi.fn().mockResolvedValue({ terminal: { currency }, items: [item], optionGroups: [], paymentMethods: [
      { id: 'cash', name: 'Nakit', kind: 'CASH' }, { id: 'card', name: 'Cihaz', kind: 'CARD', terminalType: 'CARD', terminalAvailable: true },
      { id: 'closed', name: 'Kapalı', kind: 'MOBILE' }, { id: 'points', name: 'Puan', kind: 'POINTS' },
    ] }),
    ops: vi.fn().mockResolvedValue({ restrictedPaymentMethodIds: ['closed'], reasons: { REFUND: [{ name: 'Kusurlu', needsNote: false }] } }),
    closeLooseOp: vi.fn(), opStatus: vi.fn(), looseRefund: vi.fn().mockResolvedValue(result), waste: vi.fn(),
  };
  const search = vi.fn();
  const fatal = vi.fn(() => true);
  const view = (scope = 'a', online = true) => <WasteDialog refund onFatal={fatal} api={api as unknown as PosApi}
    settings={{ looseRefund: true } as PosSettingsValues} scope={scope} online={online} onSearch={search} onClose={vi.fn()} />;
  return { api, view, search, fatal };
}
async function submit(unit = 'TL') {
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
  const next = await screen.findByText('Sebep seç (1)');
  expect(next).toBeDisabled();
  fireEvent.click(screen.getByText('Nakit'));
  const amount = screen.getByLabelText('İade tutarı (' + unit + ')');
  fireEvent.change(amount, { target: { value: '0' } });
  expect(next).toBeDisabled();
  fireEvent.change(amount, { target: { value: '30,50' } });
  fireEvent.click(next);
  fireEvent.click(await screen.findByText('Kusurlu'));
  const button = await screen.findByText('İadeyi kaydet');
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
}
it('adisyon arar, bağlı cihazı, kısıtlı yöntemi ve puanı sunmaz', async () => {
  const { view, search } = setup();
  render(view());
  await screen.findByText('Nakit');
  for (const name of ['Cihaz', 'Kapalı', 'Puan']) expect(screen.queryByText(name)).toBeNull();
  fireEvent.click(screen.getByText('Adisyon ara'));
  expect(search).toHaveBeenCalledTimes(1);
});
it('yanıt kaybında aynı iade ile devam eder, ikinci kez para verdirmez', async () => {
  const { api, view } = setup();
  refreshDrawer.mockClear();
  api.looseRefund.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce({ ...result, duplicate: true });
  const ui = render(view());
  await submit();
  await screen.findByText('Aynı iadeyi yeniden gönder');
  expect(api.looseRefund).toHaveBeenCalledTimes(1);
  expect(refreshDrawer).not.toHaveBeenCalled();
  expect(api.waste).not.toHaveBeenCalled();
  const body = api.looseRefund.mock.calls[0][0];
  expect(body).toMatchObject({ amount: 3050, methodId: 'cash', restock: false, items: [{ menuItemId: 'p', quantity: 1 }], reason: 'Kusurlu' });
  ui.rerender(view('b'));
  await screen.findByText('Çay');
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  ui.rerender(view('a', false));
  expect(screen.getByText('Aynı iadeyi yeniden gönder')).toBeDisabled();
  ui.rerender(view());
  fireEvent.click(screen.getByText('Aynı iadeyi yeniden gönder'));
  await screen.findByText(/Tekrar ödeme yapmayın/);
  await waitFor(() => expect(refreshDrawer).toHaveBeenCalledTimes(1));
  expect(api.looseRefund.mock.calls[1][0]).toEqual(body);
  expect(screen.queryByText('Geri al')).toBeNull();
});
it('tutar uyuşmuyorsa başarı göstermez, önceki kayıtla sorgular', async () => {
  const { api, view } = setup();
  api.looseRefund.mockResolvedValueOnce({ ...result, amount: 5000 });
  render(view());
  await submit();
  await screen.findByText(/İade doğrulanamadı/);
  expect(screen.queryByText(/İade kaydedildi/)).toBeNull();
  fireEvent.click(screen.getByText('Aynı iadeyi yeniden gönder'));
  await screen.findByText(/İade kaydedildi/);
  expect(api.looseRefund.mock.calls[1][0]).toEqual(api.looseRefund.mock.calls[0][0]);
});
it('yerel onayı aynı işlemle ister, PIN saklamaz ve stoğa dönüşü doğrular', async () => {
  const { api, view } = setup();
  api.looseRefund.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
    action: 'REFUND', actionLabel: 'İade', amount: 3050, reasons: ['LIMIT'],
    approvers: [{ membershipId: 'm', name: 'Deniz' }, { membershipId: 'n', name: 'Ece' }],
  })).mockResolvedValueOnce({ ...result, restock: true });
  render(view());
  fireEvent.click(await screen.findByText('Stoğa dönmeyecek'));
  await submit();
  fireEvent.click(await screen.findByRole('radio', { name: 'Deniz' }));
  expect(screen.queryByText('Uzaktan onay iste')).toBeNull();
  for (const digit of '1234') fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByText('Onayla'));
  await screen.findByText(/İade kaydedildi/);
  expect(api.looseRefund.mock.calls[0][0].restock).toBe(true);
  expect(api.looseRefund.mock.calls[1]).toEqual([api.looseRefund.mock.calls[0][0], { membershipId: 'm', pin: '1234' }]);
  expect(sessionStorage.getItem('pos:loose-refund:a')).not.toContain('"pin"');
});

it('eski oturumun geciken yanıtı sonraki bekleyen iadeyi silemez', async () => {
  const { api, view } = setup();
  let finish!: (receipt: typeof result) => void;
  api.looseRefund.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...result, duplicate: true })
    .mockRejectedValueOnce(new TypeError());
  const ui = render(view());
  await submit();
  ui.rerender(view('b'));
  await screen.findByText('Çay');
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  ui.rerender(view('a'));
  fireEvent.click(await screen.findByText('Aynı iadeyi yeniden gönder'));
  await screen.findByText(/Tekrar ödeme yapmayın/);
  await submit();
  await screen.findByText('Aynı iadeyi yeniden gönder');
  const next = api.looseRefund.mock.calls[2][0];
  expect(next.clientOpId).not.toBe(api.looseRefund.mock.calls[0][0].clientOpId);
  await act(async () => { finish(result); });
  expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!).pending).toEqual(next);
  ui.unmount();
  render(view('a'));
  fireEvent.click(await screen.findByText('Aynı iadeyi yeniden gönder'));
  await screen.findByText(/İade kaydedildi/);
  expect(api.looseRefund.mock.calls[3][0]).toEqual(next);
});

it('önceki kasiyerin geç gelen oturum hatası yeni kasiyeri çıkarmaz', async () => {
  const { api, view, fatal } = setup();
  let expire!: (err: ApiError) => void;
  api.looseRefund.mockImplementationOnce(() => new Promise((_, reject) => { expire = reject; }));
  const ui = render(view());
  await submit();
  ui.rerender(view('b'));
  await screen.findByText('Çay');
  await act(async () => { expire(new ApiError(401, 'Oturum bitti', 'POS_SESSION_REQUIRED')); });
  expect(fatal).not.toHaveBeenCalled();
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  ui.rerender(view('a'));
  expect(await screen.findByText('Aynı iadeyi yeniden gönder')).toBeEnabled();
});

it.each([{ amount: undefined }, { amount: 0 }, { amount: 3.5 }, { restock: undefined }, { items: [] }])(
  'eksik bekleyen iade kaydını göndermez ve üzerine yazmaz (%#)', async bad => {
    const { api, view } = setup();
    const pending = { clientOpId: '32cb8745-fa0d-459a-a836-005adceb1d7a', amount: 3050, methodId: 'cash',
      restock: false, items: [{ menuItemId: 'p', quantity: 1 }], ...bad };
    const raw = JSON.stringify({ receipts: [], pending });
    sessionStorage.setItem('pos:loose-refund:a', raw);
    render(view());
    const retry = screen.queryByText('Aynı iadeyi yeniden gönder');
    if (retry) fireEvent.click(retry);
    expect(api.looseRefund).not.toHaveBeenCalled();
    expect(await screen.findByText('Çay')).toBeDisabled();
    expect(screen.getByText(/İşlem kaydı korunamıyor/)).toBeVisible();
    expect(sessionStorage.getItem('pos:loose-refund:a')).toBe(raw);
  },
);

it.each([{ action: 'REFUND', amount: 3051 }, { action: 'DISCOUNT', amount: 3050 }])(
  'farklı işlem ya da tutar için yönetici onayı açmaz (%#)', async request => {
    const { api, view } = setup();
    api.looseRefund.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
      ...request, actionLabel: 'İade', reasons: ['LIMIT'], approvers: [{ membershipId: 'm', name: 'Deniz' }],
    }));
    render(view());
    await submit();
    expect(screen.queryByText('Onayla')).toBeNull();
    expect(screen.getByText(/İade doğrulanamadı/)).toBeVisible();
    expect(screen.getByText('Aynı iadeyi yeniden gönder')).toBeEnabled();
    expect(api.looseRefund).toHaveBeenCalledTimes(1);
  },
);

it('avro ile fişsiz iadede ürün, yönetici onayı ve sonuç aynı birimi gösterir', async () => {
  const { api, view } = setup('EUR');
  api.looseRefund.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
    action: 'REFUND', actionLabel: 'İade', amount: 3050, reasons: ['LIMIT'], approvers: [{ membershipId: 'm', name: 'Deniz' }],
  }));
  render(view());
  await submit('EUR');
  expect(await screen.findByLabelText('Onaylanacak işlem')).toHaveTextContent('€30,50');
  for (const digit of '1234') fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByText('Onayla'));
  expect(await screen.findByText(/İade kaydedildi/)).toHaveTextContent('€30,50');
});

it('yanıtı kaybolan avro iadesi dolar menüsüyle yeniden gönderilmez', async () => {
  const { api, view } = setup('EUR');
  api.looseRefund.mockRejectedValueOnce(new TypeError());
  render(view());
  await submit('EUR');
  await screen.findByText('Aynı iadeyi yeniden gönder');
  api.menu.mockResolvedValue({ terminal: { currency: 'USD' }, items: [item], optionGroups: [], paymentMethods: [] });
  fireEvent.click(screen.getByText('Aynı iadeyi yeniden gönder'));
  await screen.findByText(/Para birimi değişti/);
  expect(screen.getByText(/€30,50/)).toBeVisible();
  expect(api.looseRefund).toHaveBeenCalledTimes(1);
  expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!).pending.amount).toBe(3050);
});

it('bağlantı dönüşünde birim değişirse yazılmış tutarı ve eski seçimi temizler', async () => {
  const { api, view } = setup('EUR');
  const ui = render(view());
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle.*€50,00/ }));
  fireEvent.click(screen.getByText('Nakit'));
  fireEvent.change(screen.getByLabelText('İade tutarı (EUR)'), { target: { value: '30,50' } });
  ui.rerender(view('a', false));
  api.menu.mockResolvedValue({ terminal: { currency: 'USD' }, items: [item], optionGroups: [], paymentMethods: [{ id: 'cash', name: 'Nakit', kind: 'CASH' }] });
  ui.rerender(view());
  expect(await screen.findByLabelText('İade tutarı (USD)')).toHaveValue('');
  expect(screen.getByText('Sebep seç (0)')).toBeDisabled();
  expect(api.looseRefund).not.toHaveBeenCalled();
});

it('onay sırasında para birimi değişirse PIN ve eski tutarı göndermez', async () => {
  const { api, view } = setup('EUR');
  api.looseRefund.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
    action: 'REFUND', actionLabel: 'İade', amount: 3050, reasons: ['LIMIT'], approvers: [{ membershipId: 'm', name: 'Deniz' }],
  }));
  render(view());
  await submit('EUR');
  await screen.findByLabelText('Onaylanacak işlem');
  api.menu.mockResolvedValue({ terminal: { currency: 'USD' }, items: [item], optionGroups: [], paymentMethods: [] });
  for (const digit of '1234') fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByText('Onayla'));
  await screen.findByText(/Para birimi değişti/);
  expect(api.looseRefund).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  expect(await screen.findByLabelText('İade tutarı (USD)')).toHaveValue('');
  expect(sessionStorage.getItem('pos:loose-refund:a')).not.toContain('"pin"');
});

it('eski bekleyen iadeye yeni para birimi atamaz ve aynı tutarı yeniden göndermez', async () => {
  const { api, view } = setup('EUR');
  const pending = { clientOpId: 'op', items: [{ menuItemId: 'p', quantity: 1 }], amount: 3050, methodId: 'cash', restock: false };
  const raw = JSON.stringify({ receipts: [], pending });
  sessionStorage.setItem('pos:loose-refund:a', raw);
  render(view());
  await screen.findByText(/Eski kaydın para birimi bilinmiyor/);
  expect(screen.getByText(/30[.,]50/)).not.toHaveTextContent(/[€₺]/);
  expect(screen.getByText('Aynı iadeyi yeniden gönder')).toBeDisabled();
  expect(sessionStorage.getItem('pos:loose-refund:a')).toBe(raw);
  expect(api.looseRefund).not.toHaveBeenCalled();
});

it.each(['USD', null, undefined])('yanıtın birimi farklı veya doğrulanamazsa ödeme yaptırmaz (%s)', async currency => {
  const { api, view } = setup('EUR');
  api.looseRefund.mockImplementationOnce(async () => {
    api.menu.mockResolvedValue({ terminal: { currency: 'USD' }, items: [item], optionGroups: [], paymentMethods: [] });
    return { ...result, currency };
  });
  render(view());
  await submit('EUR');
  expect(await screen.findByText(/İade doğrulanamadı/)).toBeVisible();
  expect(screen.queryByText(/İade kaydedildi/)).toBeNull();
  const saved = JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!);
  expect(saved.pending.clientOpId).toBe(api.looseRefund.mock.calls[0][0].clientOpId);
  expect(saved.pendingCurrency).toBe('EUR');
});

it('yanıt kaydı doğru birimi içeriyorsa işletme değişse de iade birimi korunur', async () => {
  const { api, view } = setup('EUR');
  api.looseRefund.mockImplementationOnce(async () => {
    api.menu.mockResolvedValue({ terminal: { currency: 'USD' }, items: [item], optionGroups: [], paymentMethods: [] });
    return { ...result, currency: 'EUR' };
  });
  render(view());
  await submit('EUR');
  expect(await screen.findByText(/İade kaydedildi/)).toHaveTextContent('€30,50');
  expect(api.menu).toHaveBeenCalledTimes(2);
});

function lostRefund(savedCurrency?: string) {
  const { api, view } = setup('USD');
  const pending = { clientOpId: 'op', items: [{ menuItemId: 'p', quantity: 1 }], amount: 3050, methodId: 'cash', restock: false };
  const raw = JSON.stringify({ receipts: [], pending, pendingCurrency: savedCurrency });
  sessionStorage.setItem('pos:loose-refund:a', raw);
  const refund = { id: 'r', kind: 'LOOSE', amount: 3050, restock: false, payments: result.payments };
  const ticket = { id: 't', number: 42, status: 'CANCELLED', refundedTotal: 3050, refunds: [refund] };
  const status = { clientOpId: 'op', applied: true, type: 'REFUND', ticketId: 't', ticket };
  render(view());
  return { api, raw, status, refund, ticket };
}

it.each([undefined, 'EUR'])('birim eksik veya farklı olsa da kaydedilmiş iadeyi yazmadan doğrular (%s)', async code => {
  const { api, status } = lostRefund(code);
  api.opStatus.mockResolvedValue(status);
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  expect(await screen.findByText(/Tekrar ödeme yapmayın.*#42/)).not.toHaveTextContent(/[₺$€]/);
  expect(api.opStatus).toHaveBeenCalledWith('op');
  expect(api.looseRefund).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!)).not.toHaveProperty('pending');
  expect(await screen.findByText('Çay')).toBeVisible();
});

it.each([{ applied: false }, { hidden: true }, { type: 'PAY' }, { clientOpId: 'other' }, { ticketId: 'other' },
  { ticket: null }, { refund: { amount: 3200 } }, { refund: { kind: 'ITEM' } }, { refund: { restock: true } },
  { refund: { payments: [{ methodId: 'card', amount: 3050, status: 'SUCCESS' }] } },
])('sorgu eşleşmezse bekleyen işlem saklanır (%#)', async ({ refund: patch, ...change }) => {
  const { api, status, refund, raw, ticket } = lostRefund();
  api.opStatus.mockResolvedValue({ ...status, ticket: { ...ticket, refunds: [{ ...refund, ...patch }] }, ...change });
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  await screen.findByText(/İade doğrulanamadı/);
  expect(sessionStorage.getItem('pos:loose-refund:a')).toBe(raw);
  expect(api.looseRefund).not.toHaveBeenCalled();
});

const approvalRequired = () => new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
  action: 'REFUND', actionLabel: 'İade', amount: 3050, reasons: ['LIMIT'], approvers: [{ membershipId: 'm', name: 'Deniz' }],
});

it('ilk onay beklenirken yenileme, reddedilmiş isteği belirsiz iade olarak kilitlemez', async () => {
  const { api, view } = setup();
  api.looseRefund.mockRejectedValueOnce(approvalRequired());
  const ui = render(view());
  await submit();
  await screen.findByLabelText('Onaylanacak işlem');
  ui.unmount();
  render(view());
  await screen.findByText('Adisyon ara');
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  expect(await screen.findByText('Çay')).toBeVisible();
  expect(api.looseRefund).toHaveBeenCalledTimes(1);
});

it('PIN sonrası yanıt kaybolursa yeni onaydan vazgeçmek önceki belirsiz iadeyi silmez', async () => {
  const { api, view } = setup();
  api.looseRefund.mockRejectedValueOnce(approvalRequired()).mockRejectedValueOnce(new TypeError()).mockRejectedValueOnce(approvalRequired());
  render(view());
  await submit();
  await screen.findByLabelText('Onaylanacak işlem');
  for (const digit of '1234') fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByText('Onayla'));
  fireEvent.click(await screen.findByText('Aynı iadeyi yeniden gönder'));
  await screen.findByLabelText('Onaylanacak işlem');
  const original = api.looseRefund.mock.calls[0][0];
  fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
  const stored = sessionStorage.getItem('pos:loose-refund:a')!;
  expect(JSON.parse(stored).pending).toEqual(original);
  expect(stored).not.toContain('"pin"');
  expect(await screen.findByText('İade kaydını sorgula')).toBeEnabled();
});

it('ilk isteğin yanıtı kaybolduktan sonra ikinci denemedeki ret işlem kimliğini silmez', async () => {
  const { api, view, fatal } = setup();
  fatal.mockReturnValue(false);
  api.looseRefund.mockRejectedValueOnce(new TypeError()).mockRejectedValueOnce(new ApiError(409, 'Ürün değişti', 'POS_MENU_CHANGED'));
  render(view());
  await submit();
  fireEvent.click(await screen.findByText('Aynı iadeyi yeniden gönder'));
  expect(await screen.findByText('İade kaydını sorgula')).toBeEnabled();
  expect(api.looseRefund).toHaveBeenCalledTimes(2);
  expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!).pending).toEqual(api.looseRefund.mock.calls[0][0]);
});

it('destekleyen sunucuya onaylanan birimi gönderir ve 409 sonrası başarı göstermez', async () => {
  const { api, view } = setup('EUR');
  const menu = await api.menu();
  api.menu.mockResolvedValue({ ...menu, terminal: { currency: 'EUR', acceptsExpectedCurrency: true } });
  api.looseRefund.mockRejectedValueOnce(new ApiError(409, 'Değişti', 'POS_CURRENCY_CHANGED'));
  render(view());
  await submit('EUR');
  expect(api.looseRefund.mock.calls[0][0]).toHaveProperty('expectedCurrency', 'EUR');
  expect(await screen.findByText(/Para birimi değişti/)).toBeVisible();
  expect(screen.queryByText(/İade kaydedildi/)).toBeNull();
  expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!)).not.toHaveProperty('pending');
});

it.each(['closed', 'late', 'other', 'missing'] as const)('eski iade kimliğini yalnız kesin yanıtla kapatır (%s)', async mode => {
  const { api, status, raw } = lostRefund();
  api.opStatus.mockResolvedValue({ clientOpId: 'op', applied: false, acceptsClose: true });
  api.closeLooseOp.mockResolvedValue(mode === 'late'
    ? { ...status, ticket: undefined, loose: { ...result, duplicate: true, currency: 'TRY' } }
    : { clientOpId: mode === 'other' ? 'other' : 'op', applied: false, closed: mode !== 'missing' });
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  const close = await screen.findByText('Kaydedilmediyse vazgeç');
  expect(api.closeLooseOp).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(close); fireEvent.click(close); });
  expect(api.closeLooseOp).toHaveBeenCalledTimes(1);
  expect(api.closeLooseOp).toHaveBeenCalledWith('op');
  expect(api.looseRefund).not.toHaveBeenCalled();
  if (mode === 'other' || mode === 'missing') {
    expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!)).toEqual({ ...JSON.parse(raw), closingOpId: 'op' });
    expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
    await screen.findByText(/İade doğrulanamadı/);
  } else {
    await screen.findByText(mode === 'late' ? /Tekrar ödeme yapmayın.*#42/ : /İşlem kaydedilmeden kapatıldı/);
    expect(JSON.parse(sessionStorage.getItem('pos:loose-refund:a')!)).not.toHaveProperty('pending');
  }
});

it('vazgeçme yanıtı kaybolunca yeniden iade sunmaz, geç gelen kaydı sorgular', async () => {
  const { api, status } = lostRefund('USD');
  api.opStatus.mockResolvedValueOnce({ clientOpId: 'op', applied: false, acceptsClose: true }).mockResolvedValue(status);
  api.closeLooseOp.mockRejectedValue(new TypeError());
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  fireEvent.click(await screen.findByText('Kaydedilmediyse vazgeç'));
  await screen.findByText('İade kaydını sorgula');
  expect(screen.queryByText('Aynı iadeyi yeniden gönder')).toBeNull();
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  await screen.findByText(/Tekrar ödeme yapmayın.*#42/);
  expect(api.looseRefund).not.toHaveBeenCalled();
});

it('sorgu eski iadeyi kayıtlı tutarıyla gösterir, para teslimini varsaymaz', async () => {
  const { api, status } = lostRefund('EUR');
  api.opStatus.mockResolvedValue({ ...status, ticket: undefined, loose: { ...result, duplicate: true, currency: 'EUR' } });
  fireEvent.click(await screen.findByText('İade kaydını sorgula'));
  const message = await screen.findByText(/Tekrar ödeme yapmayın.*#42/);
  expect(message).toHaveTextContent('€30,50');
  expect(message).toHaveTextContent('Müşterinin parayı alıp almadığını kontrol edin');
  expect(message).not.toHaveTextContent('$');
  expect(api.looseRefund).not.toHaveBeenCalled();
});

const ticket = { id: 't9', number: 9, tableName: 'Masa 3', customerLabel: null, total: 9000, amount: 4500, closedAt: '2027-01-02T09:05:00.000Z', paymentNames: ['Nakit'], currency: 'TRY', lines: [{ lineId: 'l1', quantity: 1 }] };
function setupMatch(receiptMatch: ReturnType<typeof vi.fn>, draft?: RefundDraft) {
  const { api } = setup();
  const open = vi.fn();
  const view = <WasteDialog refund api={{ ...api, receiptMatch } as unknown as PosApi} settings={{ looseRefund: true } as PosSettingsValues}
    scope="a" online draft={draft} timeZone="Europe/Istanbul" onSearch={vi.fn()} onTicket={open} onClose={vi.fn()} />;
  return { api, open, view };
}
async function pick() {
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
}
it('seçilen ürünün satıldığı adisyonu gösterir; dokununca o adisyon açılır', async () => {
  const match = vi.fn().mockResolvedValue({ days: 30, rows: [ticket], blocked: [] });
  const { open, view, api } = setupMatch(match);
  render(view);
  await screen.findByText('Nakit');
  expect(match).not.toHaveBeenCalled();
  await pick();
  const row = await screen.findByRole('button', { name: /#9/ });
  expect(match).toHaveBeenCalledWith([{ menuItemId: 'p', quantity: 1 }]);
  expect(row).toHaveTextContent('Masa 3');
  expect(row).toHaveTextContent('12:05');
  expect(row).toHaveTextContent('Nakit');
  expect(row).toHaveTextContent(/45,00/);
  fireEvent.click(row);
  expect(open).toHaveBeenCalledWith({ ticketId: 't9', lines: [{ lineId: 'l1', quantity: 1 }] }, expect.objectContaining({ scope: 'a', rows: [expect.objectContaining({ menuItemId: 'p', quantity: 1 })] }));
  expect(api.looseRefund).not.toHaveBeenCalled();
});
it('adisyon yoksa söyler, okunamazsa fişsiz iadeyi engellemez', async () => {
  const none = setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [], blocked: [] }));
  const ui = render(none.view);
  await pick();
  await screen.findByText(/Son 30 günde, bu ürünlerin hepsini içeren ve iade edilebilir bir adisyon bulunamadı/);
  ui.unmount();
  const bad = setupMatch(vi.fn().mockRejectedValue(new TypeError()));
  render(bad.view);
  await submit();
  await screen.findByText(/İade kaydedildi/);
});
it('satır değişince geç gelen eski sonuç gösterilmez', async () => {
  let late!: (v: unknown) => void;
  const match = vi.fn().mockImplementationOnce(() => new Promise(r => { late = r; })).mockResolvedValue({ days: 30, rows: [{ ...ticket, id: 'yeni', number: 10 }], blocked: [] });
  render(setupMatch(match).view);
  await pick();
  await pick();
  await screen.findByRole('button', { name: /#10/ });
  await act(async () => late({ days: 30, rows: [ticket], blocked: [] }));
  expect(screen.queryByRole('button', { name: /#9/ })).toBeNull();
  fireEvent.click(screen.getAllByText('Çıkar')[0]);
  fireEvent.click(screen.getAllByText('Çıkar')[0]);
  await waitFor(() => expect(screen.queryByRole('button', { name: /#1?[09]/ })).toBeNull());
});

it('iadesi yapılmış ya da süren satışı uyarıyla söyler', async () => {
  const base = { tableName: null, customerLabel: null, closedAt: ticket.closedAt };
  render(setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [], blocked: [
    { ...base, id: 'x', number: 12, reason: 'REFUNDED', at: '2027-01-02T09:20:00.000Z' }, { ...base, id: 'y', number: 13, reason: 'PENDING', at: null }] })).view);
  await pick();
  expect(await screen.findByText(/#12 .*Bu adisyonda iade yapılmış: .*12:20/)).toBeInTheDocument();
  expect(screen.getByText(/#13 .*İadesi sürüyor. Para vermeyin./)).toBeInTheDocument();
});
it('sonuç gelince alan büyümez: yer arama sürerken de ayrılıdır', async () => {
  let done!: (v: unknown) => void;
  render(setupMatch(vi.fn(() => new Promise(r => { done = r; }))).view);
  await pick();
  const area = screen.getByRole('group', { name: 'Bu ürünlerin satıldığı adisyonlar' });
  expect(area).toHaveStyle({ height: '196px' });
  await act(async () => done({ days: 30, rows: [ticket], blocked: [] }));
  expect(screen.getByRole('group', { name: 'Bu ürünlerin satıldığı adisyonlar' })).toBe(area);
  expect(area).toHaveStyle({ height: '196px' });
});
it('adisyona bakıp dönünce ürün, tutar ve yöntem kalır', async () => {
  const draft: RefundDraft = { scope: 'a', currency: 'TRY', rows: [{ menuItemId: 'p', quantity: 2 }], amount: '12,50', methodId: 'cash', restock: true };
  const { view } = setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [], blocked: [] }), draft);
  const ui = render(view);
  expect(await screen.findByText(/2 × Çay/)).toBeInTheDocument();
  expect(screen.getByLabelText('İade tutarı (TL)')).toHaveValue('12,50');
  expect(screen.getByText('Nakit')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Sebep seç (1)')).toBeEnabled();
  ui.unmount();
  render(setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [], blocked: [] }), { ...draft, scope: 'baska' }).view);
  await screen.findByText('Nakit');
  expect(screen.queryByText(/2 × Çay/)).toBeNull();
});
it('adisyona çift dokununca ikincisi arkadaki ekrana geçmez', async () => {
  const { view, open } = setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [ticket], blocked: [] }));
  const behind = vi.fn();
  render(<><button onClick={behind}>Arka</button>{view}</>);
  await pick();
  const at = { clientX: 100, clientY: 200 };
  fireEvent.click(await screen.findByRole('button', { name: /#9/ }), at);
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Arka'), at);
  expect(behind).not.toHaveBeenCalled();
});

it('hangi kalem olduğu belli değilse tutar yazmaz, kalemi kasiyer seçer', async () => {
  const { amount: _, ...unsure } = ticket;
  const { open, view } = setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [{ ...unsure, lines: [] }], blocked: [] }));
  render(view);
  await pick();
  const row = await screen.findByRole('button', { name: /#9/ });
  expect(row).toHaveTextContent('Kalemi siz seçin');
  expect(row).not.toHaveTextContent('₺');
  fireEvent.click(row);
  expect(open.mock.calls[0][0]).toEqual({ ticketId: 't9', lines: [] });
});
it('seçenek, menü bileşeni ve elle yazılan fiyat da aranır', async () => {
  const match = vi.fn().mockResolvedValue({ days: 30, rows: [], blocked: [] });
  render(setupMatch(match, { scope: 'a', currency: 'TRY', amount: '', methodId: '', restock: false, rows: [
    { menuItemId: 'p', quantity: 1, options: [{ optionId: 'buyuk' }] },
    { menuItemId: 'p', quantity: 1, components: [{ slotId: 's', menuItemId: 'ayran', options: [{ optionId: 'soguk' }] }] },
    { menuItemId: 'p', quantity: 1, unitPrice: 7000, options: [] },
  ] }).view);
  await waitFor(() => expect(match).toHaveBeenCalledWith([{ menuItemId: 'p', quantity: 1, picks: ['buyuk'] }, { menuItemId: 'p', quantity: 1, picks: ['ayran', 'soguk'] }, { menuItemId: 'p', quantity: 1, unitPrice: 7000 }]));
});
it('adisyon listesi ürün düğmelerinin altındadır: ikinci dokunuş listeye denk gelmez', async () => {
  render(setupMatch(vi.fn().mockResolvedValue({ days: 30, rows: [ticket], blocked: [] })).view);
  await pick();
  const row = await screen.findByRole('button', { name: /#9/ });
  expect(screen.getByRole('button', { name: 'Çay' }).compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
