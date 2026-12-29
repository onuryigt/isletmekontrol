import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { PosSettingsValues } from '../../lib/posFloor';
import type { PosApi } from './posApi';
import { WasteDialog } from './WasteDialog';

const item = { id: 'p', name: 'Çay', categoryId: null, price: 5000, code: null, barcode: null, taxRateBp: 1000,
  color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], soldOut: true, remaining: 0 };
const receipt = { duplicate: false, ticketId: 't', number: 42, amount: 5000, count: 1, undoUntil: new Date(Date.now() + 1800000).toISOString() };
function setup(onFatal?: (err: unknown) => boolean) {
  const api = {
    menu: vi.fn().mockResolvedValue({ terminal: { currency: 'TRY' }, items: [item], optionGroups: [] }),
    ops: vi.fn().mockResolvedValue({ reasons: { WASTE: [{ name: 'Döküldü', needsNote: false }] } }),
    opStatus: vi.fn(), closeLooseOp: vi.fn(), waste: vi.fn().mockResolvedValue(receipt),
    undoWaste: vi.fn().mockResolvedValue({ ticketId: 't', number: 42, count: 1, duplicate: false }),
  };
  const view = (scope = 'a', online = true) => <WasteDialog key={scope} api={api as unknown as PosApi}
    settings={{} as PosSettingsValues} scope={scope} online={online} onFatal={onFatal} onClose={vi.fn()} />;
  return { api, view };
}
beforeEach(() => sessionStorage.clear());
async function submit() {
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle/ }));
  fireEvent.click(await screen.findByText('Sebep seç (1)'));
  fireEvent.click(await screen.findByText('Döküldü'));
  const button = await screen.findByText('Zayi kaydet');
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
}
it('tükenmiş ürünü bir kez düşer, yanıt kaybında aynı işlemle doğrular ve geri alır', async () => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new TypeError());
  const ui = render(view());
  await submit();
  await screen.findByText('Aynı zayiyi yeniden gönder');
  expect(api.waste).toHaveBeenCalledTimes(1);
  expect(api.waste.mock.calls[0][0]).toMatchObject({ items: [{ menuItemId: 'p', quantity: 1 }], reason: 'Döküldü' });
  ui.rerender(view('b'));
  await screen.findByText('Çay');
  expect(screen.queryByText('Aynı zayiyi yeniden gönder')).toBeNull();
  ui.rerender(view('a', false));
  expect(screen.getByText('Aynı zayiyi yeniden gönder')).toBeDisabled();
  ui.rerender(view());
  fireEvent.click(screen.getByText('Aynı zayiyi yeniden gönder'));
  fireEvent.click(await screen.findByText('Geri al'));
  expect(api.waste.mock.calls[1][0]).toEqual(api.waste.mock.calls[0][0]);
  api.undoWaste.mockRejectedValueOnce(new TypeError());
  fireEvent.click(screen.getByText('Geri almayı onayla'));
  fireEvent.click(await screen.findByText('Geri almayı yeniden dene'));
  await screen.findByText('Zayi geri alındı');
  expect(api.undoWaste.mock.calls[0]).toEqual(api.undoWaste.mock.calls[1]);
  expect(api.undoWaste.mock.calls[0][0]).toBe('t');
  expect(screen.queryByText('Geri al')).toBeNull();
});
it('ürünü Türkçe harf farkıyla ve ek barkoduyla bulur', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [item, { ...item, id: 's', name: 'Simit', barcodes: ['9876'] }], optionGroups: [] });
  render(view());
  const search = await screen.findByLabelText('Ürün ara');
  for (const [value, name, other] of [['cay', 'Çay', 'Simit'], ['simıt', 'Simit', 'Çay'], ['9876', 'Simit', 'Çay']]) {
    fireEvent.change(search, { target: { value } });
    expect(screen.getByText(name)).toBeVisible();
    expect(screen.queryByText(other)).toBeNull();
  }
});

it('zayi listesinde porsiyonu gösterir, mutfak notu istemez', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [{ ...item, groupIds: ['g'] }], optionGroups: [
    { id: 'g', name: 'Boy', kind: 'PORTION', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false,
      options: [{ id: 'o', name: 'Buçuk', priceDelta: 0, isDefault: true }] },
  ] });
  render(view());
  fireEvent.click(await screen.findByText('Çay'));
  expect(await screen.findByLabelText('Kalem notu')).toHaveAttribute('placeholder', 'Not');
  fireEvent.click(screen.getByRole('button', { name: /^Ekle/ }));
  await screen.findByText('Sebep seç (1)');
  expect(screen.getByText(/1 × Çay/)).toHaveTextContent('Buçuk');
});

it('seti eklemeden önce seçilen içeriği ve zayi notunu doğrular', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [{ ...item, name: 'Menü', kind: 'SET', slots: [
    { id: 'a', name: 'İçecek', prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null,
      components: [{ menuItemId: 'c', name: 'Çay', listPrice: 5000, priceDelta: 0, isDefault: true, taxRateBp: 1000, groupIds: [] }] },
  ] }], optionGroups: [] });
  render(view());
  fireEvent.click(await screen.findByText('Menü'));
  expect(await screen.findByLabelText('Kalem notu')).toHaveAttribute('placeholder', 'Not');
  fireEvent.click(screen.getByRole('button', { name: /^Ekle/ }));
  expect(await screen.findByText(/1 × Menü/)).toHaveTextContent('İçecek: Çay');
});

it('kilogramı ondalık gösterir ve aynı miktarla kaydeder', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [{ ...item, saleUnit: 'KG' }], optionGroups: [] });
  render(view());
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.change(await screen.findByLabelText('Miktar (kg)'), { target: { value: '0,375' } });
  fireEvent.click(screen.getByRole('button', { name: /^Ekle/ }));
  await screen.findByText(/0,375 kg × Çay/);
  fireEvent.click(screen.getByText('Sebep seç (1)'));
  fireEvent.click(await screen.findByText('Döküldü'));
  fireEvent.click(await screen.findByText('Zayi kaydet'));
  await screen.findByText('Geri al');
  expect(api.waste.mock.calls[0][0].items[0].quantity).toBe(0.375);
});

it('bekleyen setin içeriklerini, adetlerini ve alt seçimlerini gösterir', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [{ ...item, kind: 'SET', name: 'Kahvaltı', slots: [
    { id: 'a', name: 'İçecek', components: [{ menuItemId: 'c', name: 'Çay' }] },
  ] }], optionGroups: [{ id: 'g', options: [{ id: 'o', name: 'Açık' }] }] });
  sessionStorage.setItem('pos:waste:a', JSON.stringify({ receipts: [], pending: { clientOpId: 'op', items: [
    { menuItemId: 'p', quantity: 1, components: [{ slotId: 'a', menuItemId: 'c', quantity: 2, options: [{ optionId: 'o' }] }] },
  ] } }));
  render(view());
  expect(await screen.findByText(/1 × Kahvaltı/)).toHaveTextContent('İçecek: 2 × Çay (Açık)');
  expect(api.waste).not.toHaveBeenCalled();
});

it('kesintide menü almaz, işlem göndermez', () => {
  const { api, view } = setup();
  render(view('a', false));
  expect(screen.getByText('İnternet gerekli')).toBeVisible();
  expect(api.menu).not.toHaveBeenCalled();
  expect(api.waste).not.toHaveBeenCalled();
});
it.each([false, true])('PIN onayı yereldir, işlem kimliği korunur, PIN kaydedilmez (kilit: %s)', async locked => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new ApiError(403, 'Onay', 'POS_APPROVAL_REQUIRED', {
    action: 'WASTE', actionLabel: 'Zayi', amount: 5000, reasons: ['LIMIT'], approvers: [{ membershipId: 'm', name: 'Deniz' }, { membershipId: 'n', name: 'Ece' }],
  }));
  if (locked) api.waste.mockRejectedValueOnce(new ApiError(423, 'Kilitli', 'POS_PIN_LOCKED'));
  render(view());
  await submit();
  fireEvent.click(await screen.findByRole('radio', { name: 'Deniz' }));
  expect(screen.queryByText('Uzaktan onay iste')).toBeNull();
  for (const digit of '1234') fireEvent.click(screen.getByRole('button', { name: digit }));
  fireEvent.click(screen.getByText('Onayla'));
  await waitFor(() => expect(api.waste).toHaveBeenCalledTimes(2));
  expect(api.waste.mock.calls[1]).toEqual([api.waste.mock.calls[0][0], {membershipId:'m', pin:'1234'}]);
  expect(sessionStorage.getItem('pos:waste:a')).not.toContain('"pin"');
  if (locked) {
    expect(await screen.findByRole('radio', { name: 'Deniz (PIN kilitli)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Ece' }));
    for (const digit of '5678') fireEvent.click(screen.getByRole('button', { name: digit }));
    fireEvent.click(screen.getByText('Onayla'));
    await screen.findByText('Geri al');
    expect(api.waste.mock.calls[2]).toEqual([api.waste.mock.calls[0][0], { membershipId: 'n', pin: '5678' }]);
  }
});

it('açık fiyatlı üründe birim fiyatı kuruş olarak gönderir', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'TRY' }, items: [{ ...item, openPrice: true, price: 0 }], optionGroups: [] });
  render(view());
  fireEvent.click(await screen.findByText('Çay'));
  const next = screen.getByText('Devam');
  expect(next).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Birim fiyat (TL)'), { target: { value: '47,25' } });
  fireEvent.click(next);
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle.*47,25/ }));
  fireEvent.click(screen.getByText('Sebep seç (1)'));
  fireEvent.click(screen.getByText('Döküldü'));
  fireEvent.click(screen.getByText('Zayi kaydet'));
  await screen.findByText('Geri al');
  expect(api.waste.mock.calls[0][0].items[0].unitPrice).toBe(4725);
});

it('cihaz işlem numarasını saklayamıyorsa zayi göndermez', async () => {
  const { api, view } = setup();
  render(view());
  const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage'); });
  try {
    await submit();
    await screen.findByText(/İşlem kaydı korunamıyor/);
    expect(api.waste).not.toHaveBeenCalled();
  } finally { save.mockRestore(); }
});

it('kesin ret sonrası ürünü düzeltmek için listeye döner', async () => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new ApiError(409, 'Ürün değişti', 'POS_MENU_CHANGED'));
  render(view());
  await submit();
  expect(screen.queryByText('Aynı zayiyi yeniden gönder')).toBeNull();
  expect(await screen.findByText('Sebep seç (1)')).toBeEnabled();
});

it.each([401, 403, 408, 429, 503])('yanıt kaybından sonra %i gelince kaydı ve geri almayı aynı numarayla sürdürür', async status => {
  const expired = status === 401 || status === 403;
  const onFatal = vi.fn(() => expired);
  const { api, view } = setup(onFatal);
  const interrupted = new ApiError(status, 'Kesildi', expired ? 'POS_SESSION_REQUIRED' : 'TEMPORARY');
  api.waste.mockRejectedValueOnce(new TypeError()).mockRejectedValueOnce(interrupted);
  const ui = render(view());
  await submit();
  await act(async () => { fireEvent.click(screen.getByText('Aynı zayiyi yeniden gönder')); });
  ui.unmount();
  const again = render(view());
  expect(screen.getByText('Aynı zayiyi yeniden gönder')).toBeVisible();
  fireEvent.click(screen.getByText('Aynı zayiyi yeniden gönder'));
  fireEvent.click(await screen.findByText('Geri al'));
  expect(api.waste.mock.calls[2][0]).toEqual(api.waste.mock.calls[0][0]);
  api.undoWaste.mockRejectedValueOnce(new TypeError()).mockRejectedValueOnce(interrupted);
  await act(async () => { fireEvent.click(screen.getByText('Geri almayı onayla')); });
  await act(async () => { fireEvent.click(screen.getByText('Geri almayı yeniden dene')); });
  expect(onFatal).toHaveBeenCalledWith(interrupted);
  again.unmount();
  render(view());
  fireEvent.click(screen.getByText('Geri almayı yeniden dene'));
  await screen.findByText('Zayi geri alındı');
  expect(api.undoWaste.mock.calls[2]).toEqual(api.undoWaste.mock.calls[0]);
});

it('önceki pencereden geç dönen zayi geri alma, yeni kaydın numarasını silmez', async () => {
  const { api, view } = setup();
  let finish!: (value: { ticketId: string }) => void;
  api.undoWaste.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const ui = render(view());
  await submit();
  fireEvent.click(await screen.findByText('Geri al'));
  fireEvent.click(await screen.findByText('Geri almayı onayla'));
  await waitFor(() => expect(api.undoWaste).toHaveBeenCalledTimes(1));
  ui.rerender(view('b'));
  expect(screen.queryByText('Geri almayı yeniden dene')).toBeNull();
  ui.rerender(view('a'));
  fireEvent.click(await screen.findByText('Geri almayı yeniden dene'));
  await screen.findByText('Zayi geri alındı');
  expect(api.undoWaste.mock.calls[1]).toEqual(api.undoWaste.mock.calls[0]);
  api.waste.mockRejectedValueOnce(new TypeError());
  await submit();
  await screen.findByText('Aynı zayiyi yeniden gönder');
  await act(async () => { finish({ ticketId: 't' }); });
  ui.unmount();
  render(view());
  fireEvent.click(await screen.findByText('Aynı zayiyi yeniden gönder'));
  await screen.findByText('Geri al');
  expect(api.waste.mock.calls[2][0]).toEqual(api.waste.mock.calls[1][0]);
});

it('avrolu zayi birim fiyatı, ürün seçimi ve sonuçta aynı birimi gösterir', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'EUR' }, items: [{ ...item, openPrice: true, price: 0 }], optionGroups: [] });
  render(view());
  fireEvent.click(await screen.findByText('Çay'));
  fireEvent.change(screen.getByLabelText('Birim fiyat (EUR)'), { target: { value: '50' } });
  fireEvent.click(screen.getByText('Devam'));
  fireEvent.click(await screen.findByRole('button', { name: /^Ekle.*€50,00/ }));
  fireEvent.click(screen.getByText('Sebep seç (1)'));
  fireEvent.click(screen.getByText('Döküldü'));
  fireEvent.click(screen.getByText('Zayi kaydet'));
  expect(await screen.findByText(/Zayi kaydedildi/)).toHaveTextContent('€50,00');
  expect(screen.getByText(/Son geri alma/)).toHaveTextContent('€50,00');
});

it.each([{ ticketId: '' }, { number: 0 }, { amount: -1 }, { count: 0 }, { duplicate: null }, { undoUntil: 'geçersiz' }])(
  'geçersiz zayi yanıtı başarı göstermez, aynı kimlikle devam eder (%#)', async patch => {
    const { api, view } = setup();
    api.waste.mockResolvedValueOnce({ ...receipt, ...patch });
    render(view());
    await submit();
    expect(screen.queryByText(/Zayi kaydedildi/)).toBeNull();
    fireEvent.click(await screen.findByText('Aynı zayiyi yeniden gönder'));
    await screen.findByText('Geri al');
    expect(api.waste.mock.calls[1][0]).toEqual(api.waste.mock.calls[0][0]);
  },
);

it.each([{ ticketId: 'other' }, { number: 43 }, { count: 2 }, { duplicate: null }])(
  'geri alma yanıtı zayiyle uyuşmazsa belgeyi ve işlem kimliğini korur (%#)', async patch => {
    const { api, view } = setup();
    api.undoWaste.mockResolvedValueOnce({ ticketId: 't', number: 42, count: 1, duplicate: false, ...patch })
      .mockResolvedValueOnce({ ticketId: 't', number: 42, count: 1, duplicate: true });
    const ui = render(view());
    await submit();
    fireEvent.click(await screen.findByText('Geri al'));
    await act(async () => { fireEvent.click(screen.getByText('Geri almayı onayla')); });
    expect(screen.queryByText('Zayi geri alındı')).toBeNull();
    ui.unmount();
    render(view());
    fireEvent.click(await screen.findByText('Geri almayı yeniden dene'));
    await screen.findByText('Zayi geri alındı');
    expect(api.undoWaste.mock.calls[1]).toEqual(api.undoWaste.mock.calls[0]);
  },
);

it('zayi için ekrandaki birimi gönderir, farklı birimli yanıtı başarılı saymaz', async () => {
  const { api, view } = setup();
  api.menu.mockResolvedValue({ terminal: { currency: 'EUR', acceptsExpectedCurrency: true }, items: [item], optionGroups: [] });
  api.waste.mockResolvedValue({ ...receipt, currency: 'TRY' });
  render(view());
  await submit();
  expect(api.waste.mock.calls[0][0]).toHaveProperty('expectedCurrency', 'EUR');
  await screen.findByText(/Zayi kaydı doğrulanamadı/);
  expect(JSON.parse(sessionStorage.getItem('pos:waste:a')!).pendingCurrency).toBe('EUR');
  expect(screen.queryByText(/Zayi kaydedildi/)).toBeNull();
});

it('eski zayiyi yeniden yazmadan kayıtlı para birimiyle getirir', async () => {
  const { api, view } = setup();
  sessionStorage.setItem('pos:waste:a', JSON.stringify({ receipts: [], pending: { clientOpId: 'op', items: [{ menuItemId: 'p', quantity: 1 }] } }));
  api.opStatus.mockResolvedValue({ clientOpId: 'op', applied: true, type: 'WASTE_LINE', ticketId: 't',
    loose: { ...receipt, duplicate: true, currency: 'EUR' } });
  render(view());
  fireEvent.click(await screen.findByText('Zayi kaydını sorgula'));
  expect(await screen.findByText(/Zayi kaydedildi/)).toHaveTextContent('€50,00');
  expect(api.waste).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem('pos:waste:a')!).receipts[0].currency).toBe('EUR');
});

it('belirsiz zayide sonuç sorgusu stok hareketi oluşturmaz, yazma düğmesi yeniden göndereceğini söyler', async () => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new TypeError());
  render(view());
  await submit();
  const body = api.waste.mock.calls[0][0];
  api.opStatus.mockResolvedValue({ clientOpId: body.clientOpId, applied: false, acceptsClose: true });
  fireEvent.click(await screen.findByText('Zayi kaydını sorgula'));
  await screen.findByText('Kaydedilmediyse vazgeç');
  expect(api.waste).toHaveBeenCalledTimes(1);
  expect(api.closeLooseOp).not.toHaveBeenCalled();
  expect(screen.queryByText('Sonucu kontrol et')).toBeNull();
  expect(screen.getByText(/stoktan düşer/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Aynı zayiyi yeniden gönder' }));
  await screen.findByText(/Zayi kaydedildi/);
  expect(api.waste).toHaveBeenCalledTimes(2);
  expect(api.waste.mock.calls[1][0]).toEqual(body);
});

it.each([{ clientOpId: '' }, { items: [] }, { items: [{ menuItemId: 'p', quantity: 0 }] },
  { expectedCurrency: 'USD' }, { methodId: 'cash' }])('tutarsız zayi kaydını korur ve tekrar göndermez (%#)', async patch => {
  const { api, view } = setup();
  const raw = JSON.stringify({ receipts: [], pendingCurrency: 'TRY', pending: {
    clientOpId: 'op', items: [{ menuItemId: 'p', quantity: 1 }], ...patch,
  } });
  sessionStorage.setItem('pos:waste:a', raw);
  render(view());
  expect(screen.getByText(/İşlem kaydı korunamıyor/)).toBeVisible();
  expect(await screen.findByText('Çay')).toBeDisabled();
  expect(screen.queryByText('Aynı zayiyi yeniden gönder')).toBeNull();
  expect(api.waste).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('pos:waste:a')).toBe(raw);
});

it.each([{ clientOpId: '' }, { ticketId: 'başka' }])('bozuk geri alma kaydında stok hareketi başlatmaz (%#)', async patch => {
  const { api, view } = setup();
  const raw = JSON.stringify({ receipts: [receipt], undo: { clientOpId: 'op', ticketId: 't', ...patch } });
  sessionStorage.setItem('pos:waste:a', raw);
  render(view());
  expect(screen.getByText(/İşlem kaydı korunamıyor/)).toBeVisible();
  expect(await screen.findByText('Çay')).toBeDisabled();
  expect(api.undoWaste).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('pos:waste:a')).toBe(raw);
});

it('vazgeçme yanıtı kaybolunca yeniden açılan ekrandan zayi tekrar yazılamaz', async () => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new TypeError());
  const first = render(view());
  await submit();
  const { clientOpId } = api.waste.mock.calls[0][0];
  api.opStatus.mockResolvedValue({ clientOpId, applied: false, acceptsClose: true });
  api.closeLooseOp.mockRejectedValueOnce(new TypeError()).mockResolvedValue({ clientOpId, applied: false, closed: true });
  fireEvent.click(await screen.findByText('Zayi kaydını sorgula'));
  fireEvent.click(await screen.findByText('Kaydedilmediyse vazgeç'));
  await screen.findByText(/Zayi kaydı doğrulanamadı/);
  first.unmount();
  render(view());
  const query = await screen.findByText('Zayi kaydını sorgula');
  expect(screen.queryByText('Aynı zayiyi yeniden gönder')).toBeNull();
  fireEvent.click(query);
  fireEvent.click(await screen.findByText('Kaydedilmediyse vazgeç'));
  await screen.findByText(/İşlem kaydedilmeden kapatıldı/);
  expect(api.closeLooseOp).toHaveBeenCalledTimes(2);
  expect(api.waste).toHaveBeenCalledTimes(1);
});

it('vazgeçme kararı cihazda saklanamazsa kapatma isteği göndermez', async () => {
  const { api, view } = setup();
  api.waste.mockRejectedValueOnce(new TypeError());
  render(view());
  await submit();
  const { clientOpId } = api.waste.mock.calls[0][0];
  api.opStatus.mockResolvedValue({ clientOpId, applied: false, acceptsClose: true });
  fireEvent.click(await screen.findByText('Zayi kaydını sorgula'));
  const cancel = await screen.findByText('Kaydedilmediyse vazgeç');
  const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage'); });
  try {
    fireEvent.click(cancel);
    await screen.findByText(/İşlem kaydı korunamıyor/);
    expect(api.closeLooseOp).not.toHaveBeenCalled();
    expect(api.waste).toHaveBeenCalledTimes(1);
  } finally { save.mockRestore(); }
});
