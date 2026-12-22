/**
 * Stok maliyetini göremeyen kişi: sunucunun boş döndürdüğü tutar tire olarak
 * görünür, gerçek sıfır ₺0,00 kalır, eksik fiyatlı toplam tam tutar gibi
 * yazılmaz. Fiyatı görmeden düzeltilen transferde kayıtlı fiyat ezilmez.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { TransferDetail } from '../../../lib/stock2';
import { BRANCH_ID, BUSINESS_ID, reply, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { amountTotal, stockAmount } from './common';
import { baseRoutes, levels, lookup, product, signedIn, stockAccess, WH_BAR, WH_MAIN } from './fixtures';

const ZERO = /₺\s?0,00/;
const hiddenLookup = { ...lookup, items: lookup.items.map((p) => ({ ...p, lastCost: null })) };

/** Depocu: giriş ve transfer yapar, stok değerini görmez. */
function moverAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Depocu' }, permissions: { ...a.permissions, STOCK_ENTRY: 'BRANCH', STOCK_TRANSFER: 'BRANCH' }, modules: { STOCK: true } } as MyAccess;
}

const tile = (name: string) => screen.getByRole('region', { name, hidden: true }); // pencere açıkken arka plan gizlidir

describe('tutar yardımcıları', () => {
  it('bilinmeyen tutar tire, gerçek sıfır ₺0,00 olur', () => {
    expect(stockAmount(null)).toBe('–');
    expect(stockAmount(undefined)).toBe('–');
    expect(stockAmount(0)).toMatch(ZERO);
    expect(stockAmount(12_500)).toMatch(/125,00/);
  });

  it('bir satır bile bilinmiyorsa toplam verilmez; sıfır satır toplamı bozmaz', () => {
    expect(amountTotal([12_500, 0])).toBe(12_500);
    expect(amountTotal([0, 0])).toBe(0);
    expect(amountTotal([12_500, null])).toBeNull();
    expect(amountTotal([undefined, 12_500])).toBeNull();
    expect(amountTotal([])).toBe(0);
  });
});

describe('stok girişinde gizli maliyet', () => {
  const entryLine = (id: string, name: string, price: number | null) => ({
    id, entryId: 'e-1', entryDate: '2026-12-12', status: 'ACTIVE', productId: `p-${id}`, productName: name, productCode: `STK-${id}`, brand: null, quantity: 1, unit: 'kg', baseQuantity: 1, baseUnit: 'kg',
    unitPrice: price, lineTotal: price, baseCost: price, previousCost: null, warehouseId: WH_MAIN, warehouseName: 'Ana depo', branchId: BRANCH_ID, branchName: 'Kadıköy', supplierName: null, invoiceNo: null, note: null, createdByName: 'Ali Kaya',
  });
  const list = (items: object[], amount: number | null) => ({
    from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: items.length, items, total: { lineCount: items.length, entryCount: 1, amount }, suppliers: [], canCreate: true,
  });
  const detail = (lines: object[], totalAmount: number | null) => ({
    id: 'e-1', entryDate: '2026-12-12', status: 'ACTIVE', branchId: BRANCH_ID, branchName: 'Kadıköy', warehouseId: WH_MAIN, warehouseName: 'Ana depo', supplierName: null, invoiceNo: null, note: null,
    totalAmount, createdByName: 'Ali Kaya', createdAt: '2026-12-12T09:00:00Z', cancelledAt: null, cancelledByName: null, cancelReason: null, canCancel: false, lines,
  });

  it('yetkisi olmayan listede ve ayrıntıda tire görür, ₺0,00 görmez', async () => {
    const user = userEvent.setup({ delay: null });
    const lines = [entryLine('un', 'Un', null)];
    renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(moverAccess()), 'GET /stock/entries': list(lines, null), 'GET /stock/entries/e-1': detail(lines, null) },
    });
    await user.click(await screen.findByText('Un'));
    expect(within(tile('Giriş tutarı')).getByText('–')).toBeInTheDocument();
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi ayrıntısı' });
    expect(await within(dialog).findByRole('row', { name: /^Toplam –$/ })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(ZERO);
  });

  it('gerçek sıfır fiyatlı giriş ₺0,00 olarak kalır', async () => {
    const user = userEvent.setup({ delay: null });
    const lines = [entryLine('su', 'Su', 0)];
    renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/entries': list(lines, 0), 'GET /stock/entries/e-1': detail(lines, 0) },
    });
    await user.click(await screen.findByText('Su'));
    expect(tile('Giriş tutarı')).toHaveTextContent(ZERO);
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi ayrıntısı' });
    expect(await within(dialog).findByRole('row', { name: /^Toplam ₺\s?0,00$/ })).toBeInTheDocument();
  });

  it('fiyatsız satır varken toplam verilmez; fiyat boş gider; sapma uyarısı son alışı uydurmaz', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(moverAccess()),
        'GET /stock/entries': list([], null),
        'GET /stock/products/lookup': hiddenLookup,
        'POST /stock/entries': () => reply(409, { statusCode: 409, code: 'PRICE_DEVIATION', message: '1 satırda fiyat sapıyor.', deviations: [{ line: 0, productId: 'p-sut', name: 'Süt', unit: 'adet', lastCost: null, newCost: 20_000, pct: null }] }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Stok girişi yap' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi' });
    for (const [i, code, name] of [[1, 'STK-0002', 'Süt'], [2, 'STK-0001', 'Un']] as const) {
      const picker = await within(dialog).findByLabelText(`${i}. ürün`);
      await user.click(picker);
      await user.paste(code);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(picker).toHaveValue(name));
      await user.type(within(dialog).getByLabelText(`${i}. satır miktar`), '2');
    }
    const total = () => within(dialog).getByText(/2 ürün · Toplam/);
    expect(total()).toHaveTextContent('Toplam –');
    await user.type(within(dialog).getByLabelText('1. satır birim fiyat'), '200');
    // Bir satır fiyatlı, öteki değil: 400 TL tam tutar gibi yazılmaz.
    expect(total()).toHaveTextContent('Toplam –');
    await user.type(within(dialog).getByLabelText('2. satır birim fiyat'), '0');
    expect(total()).toHaveTextContent(/400,00/);
    await user.clear(within(dialog).getByLabelText('2. satır birim fiyat'));

    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    const rows = await screen.findByRole('list', { name: 'Sapan satırlar' });
    expect(rows).toHaveTextContent(/^Süt · .*200,00 \/ adet$/);
    expect(rows).not.toHaveTextContent(/son alış|%|–/);
    expect(api.find('POST', '/stock/entries')[0].body).toMatchObject({ lines: [{ productId: 'p-sut', unitPrice: 20_000 }, { productId: 'p-un', unitPrice: null }] });
  });
});

describe('depo transferinde gizli maliyet', () => {
  const line = (id: string, name: string, price: number | null, over: object = {}): TransferDetail['lines'][number] => ({
    id: `l-${id}`, productId: `p-${id}`, productName: name, productCode: 'STK', targetProductId: `p-${id}`, targetProductName: name, quantity: 2, unitId: 'u-adet', unit: 'adet', baseQuantity: 2, baseUnit: 'adet', targetQuantity: 2, targetUnit: 'adet',
    unitPrice: price, discountBp: 0, lineTotal: price === null ? null : price * 2, baseCost: price, receivedQuantity: null, damagedQuantity: null, differenceReason: null, differenceReasonLabel: null, differenceNote: null, lossAmount: price === null ? null : 0, ...over,
  });
  const transfer = (lines: TransferDetail['lines'], over: Partial<TransferDetail> = {}): TransferDetail => ({
    id: 't-1', documentNo: 'TRF-20261212-001', transferDate: '2026-12-12', status: 'IN_TRANSIT', statusLabel: 'Yolda', direction: 'OUT',
    sourceBusinessId: BUSINESS_ID, sourceBranchId: BRANCH_ID, sourceBranchName: 'Kadıköy', sourceBusinessName: 'Yılmaz Kafe', sourceWarehouseId: WH_MAIN, sourceWarehouseName: 'Ana depo',
    targetBusinessId: BUSINESS_ID, targetBranchId: 'b-moda', targetBranchName: 'Moda', targetBusinessName: 'Yılmaz Kafe', targetWarehouseId: WH_BAR, targetWarehouseName: 'Bar deposu',
    crossBusiness: false, invoiced: false, vatRate: 10, totalAmount: amountTotal(lines.map((l) => l.lineTotal)), lineCount: lines.length, note: null, sentByName: 'Ali Kaya', createdAt: '2026-12-12T08:00:00Z',
    receivedAt: null, receivedByName: null, cancelledAt: null, cancelledByName: null, cancelReason: null, hasDifference: false,
    lines, invoices: [], photos: [], requests: [], can: { edit: true, receive: false, cancel: false, invoice: false }, ...over,
  });
  const open = async (t: TransferDetail, access: MyAccess, products: object = hiddenLookup) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(access),
        'GET /stock/transfers': { from: '2026-11-14', to: '2026-12-13', items: [t], groups: null, total: { count: 1, amount: t.totalAmount, inTransit: 1 }, canCreate: true },
        'GET /stock/transfers/t-1': t,
        'GET /stock/products/lookup': products,
        'PUT /stock/transfers/t-1': t,
      },
    });
    await user.click(await screen.findByText(t.documentNo));
    const dialog = await screen.findByRole('dialog', { name: `Transfer ${t.documentNo}` });
    return { user, api, dialog };
  };

  it('liste, ayrıntı, teslim farkı ve belgelerde tire görünür', async () => {
    const bill = { id: 'f-1', kind: 'SALES' as const, status: 'DRAFT', documentNo: 'TRF-20261212-001', branchId: BRANCH_ID, grandTotal: null };
    const { dialog } = await open(
      transfer([line('un', 'Un', null, { receivedQuantity: 1, differenceReason: 'SHORT', differenceReasonLabel: 'Eksik geldi' }), line('sut', 'Süt', null)], {
        status: 'RECEIVED', statusLabel: 'Teslim alındı', hasDifference: true, shortageAction: 'WRITE_OFF', shortageActionLabel: 'Yolda kayıp', invoices: [bill], differenceInvoices: [{ ...bill, id: 'f-2' }],
      }),
      moverAccess(),
    );
    expect(within(tile('Tutar (KDV hariç)')).getByText('–')).toBeInTheDocument();
    expect(within(dialog).getByRole('row', { name: /^Toplam .* –$/ })).toBeInTheDocument();
    expect(within(dialog).getByText('Satış faturası TRF-20261212-001 · –')).toBeInTheDocument();
    expect(within(dialog).getByText(/^Satış iadesi TRF-20261212-001 · – ·/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Un: gönderilen 2, gelen 1/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Kayıp değeri/)).toBeNull();
    expect(document.body).not.toHaveTextContent(ZERO);
  });

  it.each([[2_500, true], [null, false]] as const)('teslim kaybında bir satır %s iken toplam kayıp yalnız eksiksizse yazılır', async (second, shown) => {
    const short = { receivedQuantity: 1, differenceReason: 'SHORT', differenceReasonLabel: 'Eksik geldi' } as const;
    const { dialog } = await open(
      transfer([line('un', 'Un', 12_500, { ...short, lossAmount: 12_500 }), line('sut', 'Süt', second, { ...short, lossAmount: second })], {
        status: 'RECEIVED', statusLabel: 'Teslim alındı', hasDifference: true, shortageAction: 'WRITE_OFF', shortageActionLabel: 'Yolda kayıp',
      }),
      stockAccess(),
    );
    expect(await within(dialog).findByText(/Un: gönderilen 2, gelen 1.*125,00/)).toBeInTheDocument();
    if (shown) expect(within(dialog).getByText(/Kayıp değeri/)).toHaveTextContent(/Kayıp değeri ₺\s?150,00/);
    else expect(within(dialog).queryByText(/Kayıp değeri/)).toBeNull();
  });

  it('fiyatı görmeyen miktarı düzeltince fiyat sıfır değil boş gider', async () => {
    const { user, api, dialog } = await open(transfer([line('un', 'Un', null, { unitId: 'u-g' }), line('sut', 'Süt', null)]), moverAccess());
    await user.click(within(dialog).getByRole('button', { name: 'Düzenle' }));
    const form = await screen.findByRole('dialog', { name: /Transferi düzenle/ });
    const qty = await within(form).findByLabelText('2. satır miktar');
    expect(within(form).getByLabelText('2. satır birim fiyat')).toHaveValue('');
    expect(within(form).getByText(/2 ürün · Tutar/)).toHaveTextContent('Tutar (KDV hariç) –');
    await user.clear(qty);
    await user.type(qty, '5');
    await user.click(within(form).getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/transfers/t-1')).toHaveLength(1));
    expect((api.find('PUT', '/stock/transfers/t-1')[0].body as { lines: object[] }).lines).toEqual([
      { id: 'l-un', productId: 'p-un', quantity: 2, unitId: 'u-g', unitPrice: null, discountBp: 0 },
      { id: 'l-sut', productId: 'p-sut', quantity: 5, unitId: 'u-adet', unitPrice: null, discountBp: 0 },
    ]);
  });

  it('yetkili için gerçek sıfır fiyat ₺0,00 görünür ve düzeltmede sıfır olarak gider', async () => {
    const { user, api, dialog } = await open(transfer([line('un', 'Un', 12_500, { unitId: 'u-g' }), line('sut', 'Süt', 0)]), stockAccess(), lookup);
    expect(within(dialog).getByRole('row', { name: /^Süt/ })).toHaveTextContent(/₺\s?0,00.*₺\s?0,00/);
    expect(within(dialog).getByRole('row', { name: /^Toplam/ })).toHaveTextContent(/250,00/);
    await user.click(within(dialog).getByRole('button', { name: 'Düzenle' }));
    const form = await screen.findByRole('dialog', { name: /Transferi düzenle/ });
    await within(form).findByLabelText('2. satır miktar');
    expect(within(form).getByText(/2 ürün · Tutar/)).toHaveTextContent(/250,00/);
    await user.click(within(form).getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/transfers/t-1')).toHaveLength(1));
    expect(api.find('PUT', '/stock/transfers/t-1')[0].body).toMatchObject({ lines: [{ unitPrice: 12_500 }, { unitPrice: 0 }] });
  });

  it('düzeltmede eski satır kimliğiyle, yeni satır kimliksiz gider', async () => {
    const { user, api, dialog } = await open(transfer([line('un', 'Un', 12_500, { unitId: 'u-g' })]), stockAccess(), lookup);
    await user.click(within(dialog).getByRole('button', { name: 'Düzenle' }));
    const form = await screen.findByRole('dialog', { name: /Transferi düzenle/ });
    await within(form).findByLabelText('1. satır miktar');
    if (!within(form).queryByLabelText('2. ürün')) await user.click(within(form).getByRole('button', { name: /Satır ekle/ }));
    const picker = within(form).getByLabelText('2. ürün');
    await user.click(picker);
    await user.type(picker, 'Süt');
    await user.click(await screen.findByRole('option', { name: /Süt/ }));
    await user.type(within(form).getByLabelText('2. satır miktar'), '3');
    await user.click(within(form).getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/transfers/t-1')).toHaveLength(1));
    const { lines } = api.find('PUT', '/stock/transfers/t-1')[0].body as { lines: object[] };
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ id: 'l-un', productId: 'p-un' });
    expect(lines[1]).toMatchObject({ productId: 'p-sut', quantity: 3 });
    expect(lines[1]).not.toHaveProperty('id');
  });

  it('düzeltme sırasında bir fiyat silinince önizleme toplamı tireye döner', async () => {
    const { user, dialog } = await open(transfer([line('un', 'Un', 12_500, { unitId: 'u-g' }), line('sut', 'Süt', 4_500)]), stockAccess(), lookup);
    await user.click(within(dialog).getByRole('button', { name: 'Düzenle' }));
    const form = await screen.findByRole('dialog', { name: /Transferi düzenle/ });
    const price = await within(form).findByLabelText('2. satır birim fiyat');
    expect(within(form).getByText(/2 ürün · Tutar/)).toHaveTextContent(/340,00/);
    await user.clear(price);
    expect(within(form).getByText(/2 ürün · Tutar/)).toHaveTextContent('Tutar (KDV hariç) –');
  });

  it('teslim farkı raporunda gizli kayıp tire, gerçek sıfır kayıp ₺0,00 olur', async () => {
    const item = (id: string, name: string, lossAmount: number | null) => ({
      transferId: 't-1', lineId: id, documentNo: 'TRF-1', transferDate: '2026-12-12', receivedAt: null, receivedByName: null, source: 'Merkez / Ana depo', target: 'Moda / Ana depo', productId: id, productName: name, productCode: id,
      unit: 'kg', sent: 4, received: 3, damaged: 0, difference: -1, reason: 'SHORT', reasonLabel: 'Eksik geldi', note: null, shortageAction: 'WRITE_OFF', shortageActionLabel: 'Yolda kayıp', lossAmount, photoCount: 0,
    });
    renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}&gorunum=fark`, {
      ...signedIn,
      routes: {
        ...baseRoutes(moverAccess()),
        'GET /stock/transfers': { from: '2026-11-14', to: '2026-12-13', items: [], groups: null, total: { count: 0, amount: null, inTransit: 0 }, canCreate: true },
        'GET /stock/transfer-differences': { from: '2026-11-14', to: '2026-12-13', items: [item('un', 'Un', null), item('su', 'Su', 0), item('et', 'Et', 12_500)], total: { transfers: 1, lines: 3, short: 3, over: 0, damaged: 0, lossAmount: null } },
      },
    });
    const table = await screen.findByRole('table', { name: 'Teslim farkları' });
    const lossOf = (name: RegExp) => within(within(table).getByRole('row', { name })).getAllByRole('cell').at(-1);
    expect(lossOf(/ Un /)).toHaveTextContent(/^–$/);
    expect(lossOf(/ Su /)).toHaveTextContent(ZERO);
    expect(lossOf(/ Et /)).toHaveTextContent(/125,00/);
    expect(within(tile('Kayıp değeri')).getByText('–')).toBeInTheDocument();
  });
});

describe('depo sıfırlama ve ürün girişlerinde gizli maliyet', () => {
  it.each([[null, /stok değeri: –\./], [0, /stok değeri: ₺\s?0,00\./]] as const)('sıfırlanan stok değeri %s doğru yazılır', async (valueBefore, text) => {
    const user = userEvent.setup({ delay: null });
    renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'POST /stock/reset': { productCount: 2, valueBefore, batchId: 'b-1' } } });
    await user.click(await screen.findByRole('button', { name: 'Depoyu sıfırla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Depo stoğunu sıfırla' });
    await user.click(within(dialog).getByLabelText(/Depo/));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    await user.click(within(dialog).getByLabelText(/Gerekçe/));
    await user.paste('Depo boşaldı');
    await user.click(within(dialog).getByLabelText(/Onaylamak için SIFIRLA yazın/));
    await user.paste('SIFIRLA');
    await user.click(within(dialog).getByRole('button', { name: 'Depoyu sıfırla' }));
    expect(await within(dialog).findByText(/2 ürünün bakiyesi sıfırlandı/)).toHaveTextContent(text);
  });

  it.each([[null, /1 satır · –$/], [0, /1 satır · ₺\s?0,00$/]] as const)('ürün ayrıntısının giriş toplamı %s doğru yazılır', async (amount, text) => {
    renderApp('/panel/stok/urunler/p-un?sekme=girisler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/products/p-un': { product: product(), levels: [], byBranch: [], summary: { quantity: 1, stockValue: null, critical: false, movementCount: 1, lastMovementAt: null, entryCount: 1, lastEntry: null, waste30: { count: 0, quantity: 0, cost: 0 } }, canManage: false },
        'GET /stock/entries': { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 1, entryCount: 1, amount }, suppliers: [], canCreate: false },
      },
    });
    expect(await screen.findByText(/1 satır · /)).toHaveTextContent(text);
  });
});
