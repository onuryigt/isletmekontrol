/**
 * Kayıtlı faturayı düzeltirken: kişinin göremediği ama değiştirmediği şube, karşı şube, kategori ve
 * depo kaydı durdurmaz; stok deposu ve kalemlerin stok kartı sessizce silinmez.
 * Örnek yanıtların alanları sunucudaki görünümlerle aynıdır.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { InvoiceDetail } from '../../../lib/ledger';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './InvoiceFormPage';
import './InvoicesPage';

const KADIKOY = BRANCH_ID;
const MODA = '33333333-3333-4333-8333-333333333334';
const BURSA = '33333333-3333-4333-8333-333333333335';
const OTHER_BUSINESS = '22222222-2222-4222-8222-222222222223';
const W_KADIKOY = 'aaaaaaaa-0000-4000-8000-000000000001';
const W_MODA = 'aaaaaaaa-0000-4000-8000-000000000002';
const W_BURSA = 'aaaaaaaa-0000-4000-8000-000000000003';
const NEW = '/panel/finans/faturalar/yeni?tur=alis';
const EDIT = '/panel/finans/faturalar/i1/duzenle';
const DRAFT_KEY = `ik.invoiceDraft.${ACCOUNT_ID}.PURCHASE`;
const START = { timeout: 20_000 };

/** Yanıtı test bırakana kadar bekletir. */
function held<T = unknown>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function access(stock = true): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE', ...(stock ? ['STOCK_VIEW', 'STOCK_ENTRY'] : [])];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: stock } } as MyAccess;
}

const scopeRow = (branchId: string, branchName: string, over: object = {}) => ({
  branchId, branchName, businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true, ...over,
});
const BURSA_ROW = scopeRow(BURSA, 'Nilüfer', { businessId: OTHER_BUSINESS, businessName: 'Bursa Fırın' });
const scopeOf = (items: ReturnType<typeof scopeRow>[]) => ({
  items,
  businesses: [...new Map(items.map((b) => [b.businessId, { id: b.businessId, name: b.businessName, canManageDefinitions: true }])).values()],
});
const ALL = [scopeRow(KADIKOY, 'Kadıköy'), scopeRow(MODA, 'Moda'), BURSA_ROW];

const warehouse = (id: string, name: string, branchId: string, branchName: string, over: object = {}) => ({
  id, name, branchId, businessId: BUSINESS_ID, isSales: true, archived: false, branchName, stockedProducts: 1, canManage: true, ...over,
});
const warehouses = (items: ReturnType<typeof warehouse>[]) => ({
  branches: ALL.map((b) => ({ id: b.branchId, name: b.branchName, businessId: b.businessId, businessName: b.businessName, canManage: true })),
  items,
});
const WAREHOUSES = warehouses([
  warehouse(W_KADIKOY, 'Kadıköy deposu', KADIKOY, 'Kadıköy'),
  warehouse(W_MODA, 'Moda deposu', MODA, 'Moda'),
  warehouse(W_BURSA, 'Nilüfer deposu', BURSA, 'Nilüfer', { businessId: OTHER_BUSINESS }),
]);
const category = (id: string, name: string, businessId = BUSINESS_ID) => ({ id, businessId, name, builtIn: false, sortOrder: 0, archivedAt: null });
const vat = (id: string, name: string, businessId = BUSINESS_ID) => ({ id, businessId, name, rate: 10, sortOrder: 0, system: false, archived: false, usage: 0, canManage: true });
const party = (id: string, name: string, businessId = BUSINESS_ID) => ({
  id, businessId, businessName: businessId === BUSINESS_ID ? 'Yılmaz Kafe' : 'Bursa Fırın', name, isSupplier: true, isCustomer: true, tags: [], payable: 0, receivable: 0, archived: false, canManage: true,
});
const partyList = (items: object[]) => ({ items, truncated: false, partialScope: false, cities: [], totals: { count: items.length, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true });
const byBusiness = (own: unknown, other: unknown) => (r: FakeRequest) => (r.query.get('businessId') === OTHER_BUSINESS ? other : own);
const CATEGORIES = byBusiness({ canManage: true, items: [category('c1', 'Gıda')] }, { canManage: true, items: [category('c2', 'Un ve maya', OTHER_BUSINESS)] });

const line = (over: object = {}) => ({
  key: 1, productName: 'Süt', quantity: '3', unit: 'adet', unitPrice: '45', vat: 'g:v1', vatIncluded: false, discount: '', otv: '', tags: [], open: false, stockProductId: 'p-sut', stockUnitId: 'u-adet', ...over,
});
/** Tarayıcıda kalmış, kaydedilmeye hazır alış faturası taslağı. */
const draft = (over: object = {}) => ({
  kind: 'PURCHASE', isReturn: false, branchId: KADIKOY, partyType: 'SUPPLIER', partyId: 'p1', partyName: 'Toptancı Ahmet', counterBranchId: '', documentNo: 'A-300', documentDate: '2026-12-10', dueDate: '', description: '',
  paymentMethod: 'BANK_TRANSFER', amount: '', expenseCategoryId: '', discount: '', shipping: '', shippingVatRate: '20', rounding: '', tags: [], lines: [line()], stockWarehouseId: W_KADIKOY, allocations: {}, ...over,
});

const detail = (over: object = {}): InvoiceDetail =>
  ({
    id: 'i1', businessId: BUSINESS_ID, branchId: KADIKOY, branchName: 'Kadıköy', kind: 'PURCHASE', kindLabel: 'Gider faturası', status: 'PENDING', statusLabel: 'Onay bekliyor', isReturn: false,
    partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', counterBranchId: null, partyName: 'Toptancı Ahmet', documentNo: 'A-100', documentDate: '2026-12-10', dueDate: null, description: null,
    paymentMethod: null, paymentMethodLabel: null, subtotal: 13500, vatTotal: 2700, grandTotal: 16200, settlementDiscount: 0, closingTotal: 16200, paid: null, open: null, pendingPayments: 0, allocated: null, unallocated: null, dueState: 'NONE', dueStateLabel: '',
    daysLeft: null, lineCount: 1, documentCount: 0, tags: [], createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null,
    can: { edit: true, submit: false, approve: true, reject: true, unapprove: false, cancel: false, delete: true, allocate: false, moveBranch: true },
    lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
    updatedByName: null, updatedAt: '2026-12-10T09:05:00.000Z',
    lines: [{ id: 'l1', productName: 'Süt', quantity: 3, unit: 'adet', unitPrice: 4500, vatIncluded: false, vatRate: 20, vatGroupId: null, vatGroupName: null, gross: 13500, discount: 0, net: 13500, discountShare: 0, otv: 0, base: 13500, vat: 2700, total: 16200, tags: [], stockProductId: 'p-sut', stockUnitId: 'u-adet' }],
    stockWarehouseId: W_KADIKOY, stockTransferId: null, stockEntryId: null, documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: false,
    ...over,
  }) as unknown as InvoiceDetail;

function open(path: string, more: Record<string, Route> = {}, who = access()) {
  return renderApp(path, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(who),
      'GET /finance/ledger/scope': scopeOf(ALL),
      'GET /finance/ledger/meta': { paymentMethods: [{ key: 'CASH', label: 'Nakit (kasa dışı)' }, { key: 'CARD', label: 'Kart' }, { key: 'BANK_TRANSFER', label: 'Havale / EFT' }] },
      'GET /finance/tags': { canManage: true, items: [] },
      'GET /finance/vat-groups': byBusiness({ canManage: true, items: [vat('v1', 'Süt grubu')] }, { canManage: true, items: [vat('v2', 'Ekmek grubu', OTHER_BUSINESS)] }),
      'GET /finance/parties': byBusiness(partyList([party('p1', 'Toptancı Ahmet')]), partyList([party('p2', 'Uncu Veli', OTHER_BUSINESS)])),
      'GET /finance/categories': CATEGORIES,
      'GET /finance/invoice-lines/price-hints': { items: [] },
      'GET /finance/invoice-lines/product-names': { items: [] },
      'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
      'GET /finance/invoices/open': { total: 50000, items: [{ id: 'o1', documentNo: 'A-090', documentDate: '2026-11-01', dueDate: '2026-12-01', branchName: 'Kadıköy', grandTotal: 50000, paid: 0, open: 50000, overdue: true }] },
      'GET /finance/invoice-reader': { enabled: true, driver: 'fake' },
      'GET /stock/warehouses': WAREHOUSES,
      'GET /stock/products/lookup': {
        items: [{ id: 'p-sut', name: 'Süt', code: 'STK-0002', barcodes: [], brand: null, categoryName: 'Süt ürünleri', unitId: 'u-adet', displayUnitId: null, family: 'PIECE', lastCost: 4500, trackLots: false, requestable: true }],
        units: [{ id: 'u-adet', name: 'Adet', abbreviation: 'adet', family: 'PIECE', ratio: 1 }],
      },
      'GET /finance/invoices/i1': detail(),
      'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', ...(r.body as object) })),
      'GET /finance/invoices/i9': detail({ id: 'i9' }),
      'PATCH /finance/invoices/i1': detail(),
      ...more,
    },
  });
}

const box = (name: string | RegExp) => screen.getByRole('combobox', { name });
const depot = () => box(/Stoğa giriş deposu/);
const button = (name: string) => screen.getByRole('button', { name });
const SAVE = ['Taslak kaydet', 'Kaydet ve onaya gönder'];
const unlocked = () => waitFor(() => SAVE.forEach((name) => expect(button(name)).toBeEnabled()));
type User = ReturnType<typeof userEvent.setup>;
async function choose(user: User, field: HTMLElement, name: string) {
  await user.click(field);
  await user.click(await screen.findByRole('option', { name }));
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
}
/** Kayıtlı taslağı geri yükler; form sunucuya gitmeye hazır açılır. */
async function restore(user: User, d: object, more: Record<string, Route> = {}, who = access()) {
  localStorage.setItem(DRAFT_KEY, JSON.stringify({ d, incomingId: null, savedAt: '2026-12-12T09:00:00.000Z' }));
  const app = open(NEW, more, who);
  await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
  return app;
}
const settle = (ms = 100) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));


const FINANCELESS = () => {
  const a = access(false);
  const permissions = { ...a.permissions } as Record<string, unknown>;
  delete permissions.FINANCE_VIEW;
  delete permissions.FINANCE_MANAGE;
  return { ...a, role: { ...a.role, name: 'Fatura girişi', isOwner: false }, permissions } as MyAccess;
};
const forbidden = reply(403, { statusCode: 403, message: 'Bu işlem için yetkiniz yok.', error: 'Forbidden' });
async function savesUntouched(more: Record<string, Route>, who = access(), depotOnFile: string | null = W_KADIKOY) {
  const user = userEvent.setup();
  const { api } = open(EDIT, more, who);
  await screen.findByRole('button', { name: 'Kaydet' }, START);
  await settle(1500);
  fireEvent.change(screen.getByLabelText(/Belge no/), { target: { value: 'A-101' } });
  const save = button('Kaydet');
  if (!(save as HTMLButtonElement).disabled) await user.click(save);
  await settle(500);
  expect(screen.queryByText('Şubeyi seçin.'), 'şube engeli').toBeNull();
  expect(screen.queryByText('Karşı şubeyi seçin.'), 'karşı şube engeli').toBeNull();
  expect(save, 'kayıt düğmesi').toBeEnabled();
  await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
  const body = api.find('PATCH', '/finance/invoices/i1')[0].body as Sent;
  expect(body.documentNo).toBe('A-101');
  // Sunucu gönderilen kalemleri baştan yazar: eksik kart stok bağını siler. Depo gönderilmezse eskisi kalır.
  for (const l of body.lines ?? []) expect([l.stockProductId, l.stockUnitId]).toEqual(['p-sut', 'u-adet']);
  if (depotOnFile !== null) expect([undefined, depotOnFile]).toContain(body.stockWarehouseId);
}
type Sent = { documentNo: string; stockWarehouseId?: string | null; lines?: { productName: string; quantity: number; stockProductId?: string | null; stockUnitId?: string | null }[] };
const MODA_ONLY = { ...warehouses([WAREHOUSES.items[1]]), branches: WAREHOUSES.branches.filter((b) => b.id === MODA) };

describe('kayıtlı faturayı düzeltme ve yetki sınırı', { timeout: 60_000 }, () => {
  it('yalnız fatura giren kişi, kategorisi başkasınca seçilmiş belgenin numarasını düzeltebilir', () =>
    savesUntouched({ 'GET /finance/categories': forbidden, 'GET /finance/invoices/i1': detail({ expenseCategoryId: 'c1', expenseCategoryName: 'Gıda' }) }, FINANCELESS()));
  it('yalnız fatura giren kişi, kategorisiz yeni faturada yetki hatası görmez', async () => {
    open(NEW, { 'GET /finance/categories': forbidden }, FINANCELESS());
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    await settle(1000);
    expect(screen.queryByText('Bu işlem için yetkiniz yok.')).toBeNull();
  });
  it('şubesi arşivlenmiş bekleyen belge düzeltilebilir', () =>
    savesUntouched({ 'GET /finance/ledger/scope': scopeOf([scopeRow(MODA, 'Moda')]), 'GET /stock/warehouses': MODA_ONLY }));
  it('karşı şubesi kişinin kapsamı dışındaki belge düzeltilebilir', () =>
    savesUntouched({ 'GET /finance/ledger/scope': scopeOf([scopeRow(KADIKOY, 'Kadıköy')]), 'GET /finance/invoices/i1': detail({ partyType: 'BRANCH', partyTypeLabel: 'Şube', partyId: null, partyName: 'Moda', counterBranchId: MODA, stockWarehouseId: null }) }, access(), null));
  it('kategorisi sonradan arşivlenen belge aynı kategoriyle düzeltilebilir', () =>
    savesUntouched({ 'GET /finance/invoices/i1': detail({ expenseCategoryId: 'c-arsiv', expenseCategoryName: 'Eski kategori' }) }));
  it('stok izni bu şubeyi kapsamayan kişi, stoğu bozmadan belge numarasını düzeltebilir', () =>
    savesUntouched({ 'GET /stock/warehouses': MODA_ONLY }));
  it('stok izni bu şubeyi kapsamayan kişi miktarı değiştirince stok kartı ve depo korunur', async () => {
    const user = userEvent.setup();
    const { api } = open(EDIT, { 'GET /stock/warehouses': MODA_ONLY });
    await screen.findByRole('button', { name: 'Kaydet' }, START);
    await settle(1500);
    fireEvent.change(screen.getByLabelText('Miktar'), { target: { value: '7' } });
    await user.click(button('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    const body = api.find('PATCH', '/finance/invoices/i1')[0].body as Sent;
    expect(body.lines).toHaveLength(1);
    expect(body.lines![0]).toMatchObject({ quantity: 7, stockProductId: 'p-sut', stockUnitId: 'u-adet' });
    expect([undefined, W_KADIKOY]).toContain(body.stockWarehouseId);
  });
  it('kalemin ürünü değişince eski stok kartı yanlış ürüne bağlı kalmaz ve kişi bunu görür', async () => {
    const user = userEvent.setup();
    const { api } = open(EDIT, { 'GET /stock/warehouses': MODA_ONLY });
    await screen.findByRole('button', { name: 'Kaydet' }, START);
    await settle(1500);
    fireEvent.change(screen.getByDisplayValue('Süt'), { target: { value: 'Peynir' } });
    expect(await screen.findByText('Ürün değiştiği için stok kartı bağlantısı kaldırıldı.')).toBeVisible();
    await user.click(button('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    const l = (api.find('PATCH', '/finance/invoices/i1')[0].body as Sent).lines![0];
    expect([l.productName, l.stockProductId ?? null, l.stockUnitId ?? null]).toEqual(['Peynir', null, null]);
  });
  it('uygulanmayan eşleme için "eşlendi" denmez', async () => {
    const user = userEvent.setup();
    const match = held();
    await restore(user, draft({ stockWarehouseId: '', lines: [line({ stockProductId: '', stockUnitId: '' })] }), { 'POST /finance/line-matches/resolve': () => match.promise });
    await choose(user, depot(), 'Kadıköy deposu');
    fireEvent.change(screen.getByLabelText('Miktar'), { target: { value: '7' } });
    await act(async () => match.release({ supplierTaxId: null, lines: [{ match: { id: 'm1', basis: 'NAME', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unitId: 'u-adet', unitName: 'Adet', multiplier: 1 } }] }));
    await unlocked();
    await waitFor(() => expect(screen.getByLabelText('1. kalemin stok kartı')).toHaveValue(''));
    expect(screen.queryByText('1 kalem stok kartına eşlendi.')).toBeNull();
  });
  it('klavyeyle depo seçince odak depo alanında kalır', async () => {
    const user = userEvent.setup();
    const match = held();
    await restore(user, draft({ stockWarehouseId: '', lines: [line({ stockProductId: '', stockUnitId: '' })] }), { 'POST /finance/line-matches/resolve': () => match.promise });
    await waitFor(() => expect(depot()).toBeEnabled());
    act(() => depot().focus());
    await user.keyboard('{Enter}');
    await screen.findByRole('option', { name: 'Kadıköy deposu' });
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await act(async () => match.release({ supplierTaxId: null, lines: [{ match: null }] }));
    await unlocked();
    expect(depot()).toHaveTextContent('Kadıköy deposu');
    expect(depot()).toHaveFocus();
  });
});
