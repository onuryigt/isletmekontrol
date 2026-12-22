/**
 * Fatura formunda şube değişimi: eski şubenin deposu gönderilmez, artık
 * kullanılamayan depo ya da kategori kaydı durdurur ve ne yapılacağını söyler.
 * Örnek yanıtların alanları sunucudaki görünümlerle aynıdır (warehouseView,
 * categoryView, vatView, ledger/scope).
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { PanelLanguage } from '../../../i18n/languages';
import { setLanguage, t } from '../../../i18n';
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
const W_GONE = 'aaaaaaaa-0000-4000-8000-000000000009';
const NEW = '/panel/finans/faturalar/yeni?tur=alis';
const EDIT = '/panel/finans/faturalar/i1/duzenle';
const DRAFT_KEY = `ik.invoiceDraft.${ACCOUNT_ID}.PURCHASE`;
const START = { timeout: 20_000 };
const WAREHOUSE_BAD = 'Bu depo kullanılamıyor. Şubenin bir deposunu seçin veya stok girişini kaldırın.';
const CATEGORY_BAD = 'Bu kategori kullanılamıyor. Başka bir kategori seçin veya seçimi kaldırın.';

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
const branchBox = () => box(/^Şube/);
const depot = () => box(/Stoğa giriş deposu/);
const button = (name: string) => screen.getByRole('button', { name });
const SAVE = ['Taslak kaydet', 'Kaydet ve onaya gönder'];
const locked = () => SAVE.forEach((name) => expect(button(name)).toBeDisabled());
const unlocked = () => waitFor(() => SAVE.forEach((name) => expect(button(name)).toBeEnabled()));
type User = ReturnType<typeof userEvent.setup>;
const optionsOf = async (user: User, field: HTMLElement) => {
  await user.click(field);
  return (await screen.findAllByRole('option')).filter((o) => o.getAttribute('aria-disabled') !== 'true').map((o) => o.textContent);
};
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
const posts = (api: { find(m: string, p: string): FakeRequest[] }) => api.find('POST', '/finance/invoices');
const settle = (ms = 100) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe('fatura şubesi değişince', { timeout: 60_000 }, () => {
  it('aynı işletmede depo temizlenir; tedarikçi, kategori ve kalemler kalır, eski depo gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ expenseCategoryId: 'c1' }));
    await waitFor(() => expect(depot()).toHaveTextContent('Kadıköy deposu'));
    await choose(user, branchBox(), 'Yılmaz Kafe · Moda');
    expect(depot()).not.toHaveTextContent('Kadıköy deposu');
    expect(screen.queryByLabelText('1. kalemin stok kartı')).toBeNull();
    expect(box(/^Tedarikçi/)).toHaveValue('Toptancı Ahmet');
    await waitFor(() => expect(box('Gider kategorisi')).toHaveTextContent('Gıda'));
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    const { body } = posts(api)[0];
    expect(body).toMatchObject({ branchId: MODA, partyId: 'p1', expenseCategoryId: 'c1', stockWarehouseId: null });
    expect(body.lines[0]).toMatchObject({ productName: 'Süt', vatGroupId: 'v1', stockProductId: null, stockUnitId: null });
  });

  it('yeni şubede yalnız o şubenin deposu sunulur; seçilince stok kartı geri gelir ve doğru depo gider', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft());
    await choose(user, branchBox(), 'Yılmaz Kafe · Moda');
    expect(await optionsOf(user, depot())).toEqual(['Stoğa işleme', 'Moda deposu']);
    await user.click(screen.getByRole('option', { name: 'Moda deposu' }));
    await waitFor(() => expect(screen.getByLabelText('1. kalemin stok kartı')).toHaveValue('Süt'));
    await unlocked();
    await user.click(button('Kaydet ve onaya gönder'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).toMatchObject({ branchId: MODA, stockWarehouseId: W_MODA, submit: true });
    expect(posts(api)[0].body.lines[0]).toMatchObject({ stockProductId: 'p-sut', stockUnitId: 'u-adet' });
  });

  it('aynı şubeyi yeniden seçmek hiçbir şeyi silmez', async () => {
    const user = userEvent.setup();
    await restore(user, draft());
    await waitFor(() => expect(depot()).toHaveTextContent('Kadıköy deposu'));
    await choose(user, branchBox(), 'Yılmaz Kafe · Kadıköy');
    expect(depot()).toHaveTextContent('Kadıköy deposu');
  });

  it('başka işletmeye geçince o işletmeye ait olmayan her seçim boşalır, tedarikçi seçilmeden kayıt olmaz', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ expenseCategoryId: 'c1', tags: [{ id: 't1', name: 'Mutfak', color: 'green', direction: 'EXPENSE', archived: false }] }));
    await waitFor(() => expect(box('Gider kategorisi')).toHaveTextContent('Gıda'));
    await choose(user, branchBox(), 'Bursa Fırın · Nilüfer');
    expect(box(/^Tedarikçi/)).toHaveValue('');
    expect(box('Gider kategorisi')).not.toHaveTextContent('Gıda');
    await user.click(button('Taslak kaydet'));
    expect(await screen.findByText('Tedarikçi seçin.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);

    await choose(user, box(/^Tedarikçi/), 'Uncu Veli');
    expect(await optionsOf(user, depot())).toEqual(['Stoğa işleme', 'Nilüfer deposu']);
    await user.click(screen.getByRole('option', { name: 'Nilüfer deposu' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(await optionsOf(user, box('Gider kategorisi'))).toEqual(['Gider kaydı açma', 'Un ve maya']);
    await user.click(screen.getByRole('option', { name: 'Un ve maya' }));
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    const { body } = posts(api)[0];
    expect(body).toMatchObject({ branchId: BURSA, partyId: 'p2', stockWarehouseId: W_BURSA, expenseCategoryId: 'c2', tagIds: [] });
    // Eski işletmenin KDV grubu ve stok kartı gitmez; oran korunur.
    expect(body.lines[0]).toMatchObject({ vatRate: 10, vatGroupId: null, stockProductId: null, stockUnitId: null });
  });

  it('iki kez değişince geç kalan işletme yanıtı son seçilen şubenin formuna karışmaz', async () => {
    const user = userEvent.setup();
    const late = held();
    const lateParties = held();
    const { api } = await restore(user, draft(), {
      'GET /finance/categories': byBusiness({ canManage: true, items: [category('c1', 'Gıda')] }, late.promise),
      'GET /finance/parties': byBusiness(partyList([party('p1', 'Toptancı Ahmet')]), lateParties.promise),
    });
    await choose(user, branchBox(), 'Bursa Fırın · Nilüfer');
    await choose(user, branchBox(), 'Yılmaz Kafe · Moda');
    await act(async () => {
      late.release({ canManage: true, items: [category('c2', 'Un ve maya', OTHER_BUSINESS)] });
      lateParties.release(partyList([party('p2', 'Uncu Veli', OTHER_BUSINESS)]));
    });
    await settle();
    expect(branchBox()).toHaveTextContent('Moda');
    expect(await optionsOf(user, box('Gider kategorisi'))).toEqual(['Gider kaydı açma', 'Gıda']);
    await user.keyboard('{Escape}');
    await choose(user, box(/^Tedarikçi/), 'Toptancı Ahmet');
    expect(await optionsOf(user, depot())).toEqual(['Stoğa işleme', 'Moda deposu']);
    await user.click(screen.getByRole('option', { name: 'Moda deposu' }));
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).toMatchObject({ branchId: MODA, partyId: 'p1', stockWarehouseId: W_MODA });
  });

  it('ödemede fatura eşlemeleri temizlenir, ödeme yöntemi ve tutar kalır', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ kind: 'PAYMENT', lines: [], amount: '500', paymentMethod: 'CARD', allocations: { o1: '500' }, stockWarehouseId: '' }));
    await choose(user, branchBox(), 'Yılmaz Kafe · Moda');
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    const { body } = posts(api)[0];
    expect(body).toMatchObject({ branchId: MODA, amount: 50000, paymentMethod: 'CARD', allocations: [] });
    expect(body).not.toHaveProperty('stockWarehouseId');
  });

  it('şubeler arası belgede eski karşı şube belgenin kendi şubesi olarak gidemez', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ partyType: 'BRANCH', partyId: null, partyName: null, counterBranchId: MODA, stockWarehouseId: '' }));
    await choose(user, branchBox(), 'Yılmaz Kafe · Moda');
    await user.click(button('Taslak kaydet'));
    expect(await screen.findByText('Karşı şubeyi seçin.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
    expect(await optionsOf(user, box(/^Karşı şube/))).toEqual(['Kadıköy']);
  });

  it('klavyeyle değişir, odak şube alanında kalır', async () => {
    const user = userEvent.setup();
    await restore(user, draft());
    act(() => branchBox().focus());
    await user.keyboard('{Enter}');
    await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(branchBox()).toHaveTextContent('Moda');
    expect(branchBox()).toHaveFocus();
  });
});

describe('kullanılamayan depo ve kategori', { timeout: 60_000 }, () => {
  it.each([
    ['silinmiş', W_GONE, WAREHOUSES],
    ['başka şubenin', W_MODA, WAREHOUSES],
    ['arşivlenmiş', W_GONE, warehouses([...WAREHOUSES.items, warehouse(W_GONE, 'Eski depo', KADIKOY, 'Kadıköy', { archived: true })])],
  ])('taslakta %s depo: sebep okunur, iki kayıt düğmesi kapalıdır, geçerli depoyla açılır', async (_, stockWarehouseId, list) => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ stockWarehouseId }), { 'GET /stock/warehouses': list });
    await waitFor(() => expect(depot()).toHaveAccessibleDescription(WAREHOUSE_BAD));
    expect(depot()).toHaveTextContent('Depoyu yeniden seçin');
    expect(depot()).toHaveAttribute('aria-invalid', 'true');
    locked();
    expect(await optionsOf(user, depot())).toEqual(['Stoğa işleme', 'Kadıköy deposu']);
    await user.click(screen.getByRole('option', { name: 'Kadıköy deposu' }));
    await unlocked();
    expect(posts(api)).toHaveLength(0);
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).toMatchObject({ branchId: KADIKOY, stockWarehouseId: W_KADIKOY });
  });

  it('kayıtlı belgenin deposu arşivdeyse stok girişi kaldırılarak kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = open(EDIT, { 'GET /finance/invoices/i1': detail({ stockWarehouseId: W_GONE }) });
    await screen.findByRole('button', { name: 'Kaydet' }, START);
    await waitFor(() => expect(depot()).toHaveAccessibleDescription(WAREHOUSE_BAD));
    expect(button('Kaydet')).toBeDisabled();
    expect(branchBox()).toHaveAttribute('aria-disabled', 'true');
    await choose(user, depot(), 'Stoğa işleme');
    await user.click(button('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    const { body } = api.find('PATCH', '/finance/invoices/i1')[0];
    expect(body.stockWarehouseId).toBeNull();
    expect(body).not.toHaveProperty('branchId');
    expect(body.lines[0]).toMatchObject({ stockProductId: null, stockUnitId: null });
  });

  it('kayıtlı belgenin deposu geçerliyse hiçbir şeye dokunmadan aynen kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = open(EDIT);
    await waitFor(() => expect(button('Kaydet')).toBeEnabled(), START);
    await user.click(button('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/invoices/i1')[0].body).toMatchObject({ stockWarehouseId: W_KADIKOY, lines: [{ stockProductId: 'p-sut', stockUnitId: 'u-adet' }] });
  });

  it('depo listesi gecikirken kayıt kapalıdır ama depo hatalı denmez', async () => {
    const user = userEvent.setup();
    const list = held();
    await restore(user, draft(), { 'GET /stock/warehouses': () => list.promise });
    expect(depot()).toHaveAccessibleDescription('Yükleniyor…');
    expect(depot()).not.toHaveAttribute('aria-invalid', 'true');
    locked();
    await act(async () => list.release(WAREHOUSES));
    await unlocked();
    expect(depot()).toHaveTextContent('Kadıköy deposu');
  });

  it('depo listesi alınamazsa sebep görünür; yeniden denenince aynı seçimle kaydedilir', async () => {
    const user = userEvent.setup();
    let asked = 0;
    const { api } = await restore(user, draft(), { 'GET /stock/warehouses': () => (++asked === 1 ? reply(500, { message: 'Depolar şu an okunamadı.' }) : WAREHOUSES) });
    const alert = (await screen.findByText('Depolar şu an okunamadı.')).closest('[role="alert"]') as HTMLElement;
    locked();
    await user.click(within(alert).getByRole('button', { name: 'Tekrar dene' }));
    await unlocked();
    expect(screen.queryByText('Depolar şu an okunamadı.')).toBeNull();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body.stockWarehouseId).toBe(W_KADIKOY);
  });

  it('taslakta artık olmayan kategori kaydı durdurur; seçim kaldırılınca gider kaydı olmadan gider', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ expenseCategoryId: 'c-eski' }));
    await waitFor(() => expect(box('Gider kategorisi')).toHaveAccessibleDescription(CATEGORY_BAD));
    expect(box('Gider kategorisi')).toHaveTextContent('Kategoriyi yeniden seçin');
    locked();
    await choose(user, box('Gider kategorisi'), 'Gider kaydı açma');
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body.expenseCategoryId).toBeNull();
  });

  it.each([
    ['listede yok', scopeOf([scopeRow(KADIKOY, 'Kadıköy')])],
    ['yalnız görülebiliyor', scopeOf([scopeRow(KADIKOY, 'Kadıköy'), scopeRow(MODA, 'Moda', { canCreate: false })])],
  ])('taslağın şubesi %s: ekranda seçili görünmeyen şube adına istek gitmez', async (_, scope) => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ branchId: MODA, stockWarehouseId: '', lines: [line({ vat: 'r:20' })] }), { 'GET /finance/ledger/scope': scope });
    expect(branchBox()).not.toHaveTextContent('Moda');
    await user.click(button('Taslak kaydet'));
    expect(await screen.findByText('Şubeyi seçin.')).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
    await choose(user, branchBox(), 'Kadıköy');
    if (!(box(/^Tedarikçi/) as HTMLInputElement).value) await choose(user, box(/^Tedarikçi/), 'Toptancı Ahmet');
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body.branchId).toBe(KADIKOY);
  });

  it('tek şubeli hesapta şube kendiliğinden seçilidir ve o şubenin deposuyla kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft(), { 'GET /finance/ledger/scope': scopeOf([scopeRow(KADIKOY, 'Kadıköy')]) });
    expect(branchBox()).toHaveTextContent('Kadıköy');
    expect(await optionsOf(user, depot())).toEqual(['Stoğa işleme', 'Kadıköy deposu']);
    await user.keyboard('{Escape}');
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).toMatchObject({ branchId: KADIKOY, stockWarehouseId: W_KADIKOY });
  });

  it('stok yetkisi yoksa taslaktaki depo engel olmaz ve stok alanı gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = await restore(user, draft({ stockWarehouseId: W_GONE }), {}, access(false));
    expect(screen.queryByRole('combobox', { name: /Stoğa giriş deposu/ })).toBeNull();
    await unlocked();
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).not.toHaveProperty('stockWarehouseId');
    expect(posts(api)[0].body.lines[0]).not.toHaveProperty('stockProductId');
    expect(api.find('GET', '/stock/warehouses')).toHaveLength(0);
  });

  it('stok alanlarını döndürmeyen eski sunucunun belgesi düzenlenebilir', async () => {
    const user = userEvent.setup();
    const old = detail();
    delete (old as Partial<InvoiceDetail>).stockWarehouseId;
    old.lines.forEach((l) => { delete l.stockProductId; delete l.stockUnitId; });
    const { api } = open(EDIT, { 'GET /finance/invoices/i1': old });
    await waitFor(() => expect(button('Kaydet')).toBeEnabled(), START);
    await user.click(button('Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/invoices/i1')[0].body.stockWarehouseId).toBeNull();
  });
});

describe('sunucu yanıtı ve bekleyen işler', { timeout: 60_000 }, () => {
  it.each([
    'Depo belgenin şubesine ait değil. Belgenin şubesindeki bir depoyu seçin.',
    'Arşivlenmiş depo seçilemez.',
  ])('sunucu reddi sebebiyle görünür, form dolu kalır ve düzeltilip kaydedilir: %s', async (message) => {
    const user = userEvent.setup();
    let tries = 0;
    const { api } = await restore(user, draft(), { 'POST /finance/invoices': (r: FakeRequest) => (++tries === 1 ? reply(400, { statusCode: 400, message, error: 'Bad Request' }) : reply(201, detail({ id: 'i9', ...(r.body as object) }))) });
    await unlocked();
    await user.click(button('Taslak kaydet'));
    expect((await screen.findByText(message)).closest('[role="alert"]')).not.toBeNull();
    expect(screen.getByLabelText(/Belge no/)).toHaveValue('A-300');
    await unlocked();
    await choose(user, depot(), 'Stoğa işleme');
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(2));
    expect(posts(api)[1].body.stockWarehouseId).toBeNull();
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
  });

  it('eşleme sürerken şube ve kayıt kilitlidir; geç yanıt yazılan satırı geri almaz', async () => {
    const user = userEvent.setup();
    const match = held();
    const { api } = await restore(user, draft({ stockWarehouseId: '', lines: [line({ stockProductId: '', stockUnitId: '' })] }), { 'POST /finance/line-matches/resolve': () => match.promise });
    await choose(user, depot(), 'Kadıköy deposu');
    await waitFor(() => expect(api.find('POST', '/finance/line-matches/resolve')).toHaveLength(1));
    expect(branchBox()).toHaveAttribute('aria-disabled', 'true');
    locked();
    expect(button('Eşleşmeleri uygula')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Miktar'), { target: { value: '7' } });
    await act(async () => match.release({ supplierTaxId: null, lines: [{ match: { id: 'm1', basis: 'NAME', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unitId: 'u-adet', unitName: 'Adet', multiplier: 12 } }] }));
    await unlocked();
    expect(branchBox()).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('Miktar')).toHaveValue('7');
    await user.click(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body.lines[0]).toMatchObject({ quantity: 7, unitPrice: 4500, stockProductId: null });
    expect(api.find('POST', '/finance/line-matches/resolve')).toHaveLength(1);
  });

  it('eşleme hata verirse sebep görünür ve kilit açılır', async () => {
    const user = userEvent.setup();
    await restore(user, draft({ stockWarehouseId: '', lines: [line({ stockProductId: '', stockUnitId: '' })] }), { 'POST /finance/line-matches/resolve': reply(503, { message: 'Eşleşmeler şu an okunamadı.' }) });
    await choose(user, depot(), 'Kadıköy deposu');
    expect(await screen.findByText('Eşleşmeler şu an okunamadı.')).toBeInTheDocument();
    await unlocked();
    expect(branchBox()).not.toHaveAttribute('aria-disabled', 'true');
  });

  it.each([201, 503])('belge okunurken (yanıt %i) şube ve iki kayıt düğmesi kapalı, yazma yok; sonra tek fatura açılır', async (status) => {
    const user = userEvent.setup();
    const read = held();
    const { api } = await restore(user, draft(), { 'POST /finance/invoice-reader/read': () => read.promise, 'POST /finance/documents/INVOICE/i9': reply(201, {}) });
    await unlocked();
    fireEvent.change(screen.getByLabelText('Okunacak fatura görseli ya da PDF'), { target: { files: [new File(['x'], 'okunan.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(api.find('POST', '/finance/invoice-reader/read')).toHaveLength(1));
    expect(branchBox()).toHaveAttribute('aria-disabled', 'true');
    locked();
    SAVE.forEach((name) => fireEvent.click(button(name)));
    expect(posts(api)).toHaveLength(0);
    await act(async () => read.release(status === 201
      ? reply(201, { via: 'READER', party: null, draft: { documentNo: 'F-1', documentDate: null, dueDate: null, supplierName: null, supplierTaxId: null, isReturn: false, lines: [], expectedTotal: 0, rounding: 0, discount: 0, warnings: [] } })
      : reply(503, { message: 'Belge okuyucu yanıt vermedi.' })));
    await unlocked();
    if (status === 503) expect(screen.getByText('Belge okuyucu yanıt vermedi.')).toBeInTheDocument();
    await user.dblClick(button('Taslak kaydet'));
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    expect(posts(api)[0].body).toMatchObject({ branchId: KADIKOY, stockWarehouseId: W_KADIKOY, documentNo: status === 201 ? 'F-1' : 'A-300' });
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
    expect(posts(api)).toHaveLength(1);
    expect(api.find('POST', '/finance/documents/INVOICE/i9')).toHaveLength(status === 201 ? 1 : 0);
  });
});

describe('altı dilde uyarılar', { timeout: 60_000 }, () => {
  it.each<PanelLanguage>(['en', 'de', 'fr', 'es', 'ru', 'ar'])('%s', async (language) => {
    const user = userEvent.setup();
    await setLanguage(language, { remember: false });
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ d: draft({ stockWarehouseId: W_GONE, expenseCategoryId: 'c-eski' }), incomingId: null, savedAt: '2026-12-12T09:00:00.000Z' }));
    open(NEW, {}, { ...access(), language } as MyAccess);
    await user.click(await screen.findByRole('button', { name: t('Geri yükle') }, START));
    for (const [label, shown, reason] of [['Stoğa giriş deposu', 'Depoyu yeniden seçin', WAREHOUSE_BAD], ['Gider kategorisi', 'Kategoriyi yeniden seçin', CATEGORY_BAD]]) {
      // Çevrilmemiş metin Türkçe kalır; üçü de çevrilmiş olmalı.
      for (const text of [label, shown, reason]) expect(t(text)).not.toBe(text);
      await waitFor(() => expect(box(t(label))).toHaveAccessibleDescription(t(reason)));
      expect(box(t(label))).toHaveTextContent(t(shown));
    }
    for (const name of SAVE) expect(button(t(name))).toBeDisabled();
  });
});
