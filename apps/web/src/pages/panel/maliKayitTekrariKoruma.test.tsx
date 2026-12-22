/** Mali kayıt ekranları: iki sekmede aynı taslak, araya giren onay, kesin ret ve dosyalı taslak. */
import { CacheProvider } from '@emotion/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../api/types';
import { App } from '../../App';
import { freshEmotionCache } from '../../test/emotion';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, fakeApi, ownerAccess, type Route, signedInRoutes } from '../../test/fakeApi';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './finance/CashClosingPage';
import './finance/ExpensesPage';
import './finance/InvoiceDetailDialog';
import './finance/InvoiceFormPage';
import './finance/InvoicesPage';
import './finance/OtherPaymentsPage';
import './finance/RecurringCostsPage';
import './staffPayments/StaffPaymentsPage';

const ALI = '88888888-8888-4888-8888-888888888888';
const UNSURE = 'Kayıt doğrulanamadı';
const START = { timeout: 30_000 };

function access(): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT'];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}
const invoice = (over: object = {}) => ({
  id: 'k1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PAYMENT', kindLabel: 'Ödeme', status: 'PENDING', statusLabel: 'Onay bekliyor', isReturn: false,
  partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', counterBranchId: null, partyName: 'Toptancı Ahmet', documentNo: 'ODM-1', documentDate: '2026-12-10', dueDate: null, description: null,
  paymentMethod: 'BANK_TRANSFER', paymentMethodLabel: 'Havale / EFT', subtotal: 25000, vatTotal: 0, grandTotal: 25000, paid: 0, open: 0, pendingPayments: 0, allocated: 0, unallocated: 25000, dueState: 'NONE', dueStateLabel: '',
  daysLeft: null, lineCount: 0, documentCount: 0, tags: [], createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null,
  can: { edit: true, submit: false, approve: true, reject: false, unapprove: false, cancel: false, delete: true, allocate: false },
  lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
  updatedByName: null, updatedAt: '2026-12-10T09:05:00.000Z', documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: false, lines: [], ...over,
});
const perms = { canSubmit: true, canEdit: true, canApprove: true, canDelete: true, canManageExpenses: true, seesSystem: true };
const PAY = '/finance/recurring-costs/occurrences/o1/pay';
const routes: Record<string, Route> = {
  ...signedInRoutes(access()),
  'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
  'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Kira', builtIn: true, sortOrder: 0, archivedAt: null }] },
  'GET /finance/meta': { paymentMethods: [{ key: 'CASH', label: 'Nakit (kasa dışı)' }, { key: 'BANK_TRANSFER', label: 'Havale / EFT' }], lineKinds: [{ key: 'CASH', label: 'Nakit' }], denominations: [20000, 10000] },
  'GET /finance/expenses': { from: '2026-12-01', to: '2026-12-13', items: [], truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
  'GET /finance/closings': { from: '2026-11-30', to: '2026-12-13', items: [], summary: { entered: 0, missing: 0, pendingApproval: 0, diffDays: 0, totalDiff: null }, branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, today: '2026-12-13', ...perms }] },
  'GET /finance/closings/form': {
    branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }, businessDate: '2026-12-12', today: '2026-12-13', closing: null,
    lines: [{ lineId: 'l-cash', name: 'Nakit', kind: 'CASH', kindLabel: 'Nakit', archived: false, declared: 0 }], opening: { amount: 0, source: 'NONE', previousDate: null }, cashExpenses: [], cashExpensesTotal: 0,
    expenseCategories: [{ id: 'c1', name: 'Kira' }], blindCount: null, system: null, canSaveAsRevenue: false, revenueFromClosing: false, warnings: [], tolerance: 100, denominations: [20000, 10000], permissions: { ...perms, canWrite: true },
  },
  'GET /finance/other-payments': { from: '2026-12-01', to: '2026-12-13', items: [], truncated: false, totals: { payments: 0, collections: 0, pending: 0, pendingCount: 0, approvedPayments: 0, approvedCollections: 0, net: 0 }, canCreate: true, canApprove: true },
  'GET /finance/recurring-costs': { items: [], canCreate: true, monthlyTotal: 0 },
  'GET /finance/recurring-costs/occurrences': {
    from: '2026-11-13', to: '2027-01-27', today: '2026-12-13', totals: { pending: 25000, overdue: 0, overdueCount: 0, next7Days: 0, paid: 0 }, overdueBefore: 0,
    items: [{ id: 'o1', costId: 'rc1', name: 'Kira', supplierName: null, categoryName: 'Kira', amountType: 'FIXED', branchId: BRANCH_ID, branchName: 'Kadıköy', dueDate: '2026-12-10', amount: 1500000, status: 'PENDING', statusLabel: 'Bekliyor', overdue: true, paymentMethod: 'BANK_TRANSFER', expenseId: null, decidedAt: null, decidedByName: null, note: null, canManage: true }],
  },
  'GET /finance/ledger/scope': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }], businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }] },
  'GET /finance/ledger/meta': { paymentMethods: [{ key: 'BANK_TRANSFER', label: 'Havale / EFT' }] },
  'GET /finance/tags': { canManage: true, items: [] },
  'GET /finance/vat-groups': { canManage: true, items: [] },
  'GET /finance/parties': { items: [{ id: 'p1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', name: 'Toptancı Ahmet', isSupplier: true, isCustomer: true, tags: [], payable: 0, receivable: 0, archived: false, canManage: true }], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
  'GET /finance/invoice-lines/price-hints': { items: [] },
  'GET /finance/invoice-lines/product-names': { items: [] },
  'GET /finance/invoice-reader': { enabled: true, reason: null },
  'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
  'GET /finance/invoices/open': { total: 0, items: [] },
  'GET /finance/invoices/k1': invoice(),
  'GET /finance/invoices/k2': invoice({ id: 'k2' }),
  'GET /staff-payments': { items: [], truncated: false, totals: { accrued: 0, paid: 0, balance: 0, count: 0 }, byCategory: [], people: [{ membershipId: ALI, personName: 'Ali Kaya', left: false }], canManage: true },
  [`GET /staff-payments/people/${ALI}`]: { bankName: null },
  'GET /staff-payments/bank-accounts': { items: [] },
};

type User = ReturnType<typeof userEvent.setup>;
/** Söz: kaydedilir, söz bitince yanıt kaybolur. kayip: kaydedilir, yanıt gelmez. ulasmadi: sunucuya varmaz. yarim: gövdenin yarısı gelir. Sayı: kaydedilmeden o durum kodu. */
type Fault = Promise<void> | 'kayip' | 'ulasmadi' | '502' | 'yarim' | { status: number; code?: string; message: string };
interface Sent { url: string; key?: string; raw: string }

/** İstek anahtarını sözleşmedeki gibi uygulayan sahte sunucu; kayıtları kendisi sayar. */
function open(path: string, collection: string, faults: Fault[] = [], opts: { ignoresKey?: boolean; more?: Record<string, Route>; hold?: Promise<void> } = {}) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const sent: Sent[] = [];
  const records: { id: string; raw: string; key?: string }[] = [];
  const uploads: string[] = [];
  const api = fakeApi({ ...routes, ...opts.more });
  const json = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
    if (init?.method === 'POST' && init.body instanceof FormData) {
      uploads.push(url);
      return json(201, '{}');
    }
    if (init?.method !== 'POST' || url !== collection) return api.fetchImpl(input, init);
    const key = (init.headers as Record<string, string>)['Idempotency-Key'];
    const raw = String(init.body);
    sent.push({ url, key, raw });
    await opts.hold;
    const fault = faults.shift();
    if (fault === 'ulasmadi') throw new TypeError('Failed to fetch');
    if (typeof fault === 'object' && 'status' in fault) return json(fault.status, JSON.stringify({ statusCode: fault.status, code: fault.code, message: fault.message }));
    let record = opts.ignoresKey ? undefined : records.find((r) => r.key === key);
    if (record && record.raw !== raw) return json(409, JSON.stringify({ statusCode: 409, code: 'REQUEST_KEY_USED', message: 'Başka bilgilerle gönderilmiş.' }));
    if (!record) records.push((record = { id: `k${records.length + 1}`, raw, key }));
    // Sabit maliyet ödemesi ayrı kayıt numarası değil, ödenen dönemin kendisini döndürür.
    const body = JSON.stringify(collection === PAY ? { id: 'o1', status: 'PAID', expenseId: record.id } : invoice({ id: record.id }));
    if (fault instanceof Promise) {
      await fault;
      throw new TypeError('Failed to fetch');
    }
    if (fault === 'kayip') throw new TypeError('Failed to fetch');
    if (fault === '502') return new Response('<html>Bad gateway</html>', { status: 502 });
    return json(201, fault === 'yarim' ? body.slice(0, body.length / 2) : body);
  }) as typeof fetch;
  render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={[path]}>
        <App fetchImpl={fetchImpl} />
      </MemoryRouter>
    </CacheProvider>,
  );
  return { sent, records, uploads, api };
}

const type = (root: HTMLElement, label: RegExp, value: string) => fireEvent.change(within(root).getByLabelText(label), { target: { value } });
async function choose(user: User, root: HTMLElement, field: RegExp, option: string) {
  await user.click(within(root).getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}
const press = (root: HTMLElement, name: string) => within(root).getByRole('button', { name });
const pause = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

interface Form {
  name: string;
  page: string;
  collection: string;
  list: string;
  save: string;
  amount: RegExp;
  file?: { label: string; path: string };
  fill(user: User): Promise<HTMLElement>;
}
const CLOSING = `/panel/finans/kasa-kapanisi?sube=${BRANCH_ID}&gun=2026-12-12`;
const FORMS: Form[] = [
  {
    name: 'gider', page: '/panel/finans/giderler', collection: '/finance/expenses', list: '/finance/expenses', save: 'Kaydet', amount: /^Tutar/, file: { label: 'Fiş ya da fatura dosyası', path: '/finance/documents/EXPENSE/k1' },
    async fill(user) {
      await user.click((await screen.findAllByRole('button', { name: 'Gider ekle' }, START))[0]);
      const root = await screen.findByRole('dialog', { name: 'Gider ekle' });
      await choose(user, root, /Kategori/, 'Kira');
      type(root, /^Tutar/, '250');
      return root;
    },
  },
  {
    name: 'kapanıştan gider', page: CLOSING, collection: '/finance/expenses', list: '/finance/closings/form', save: 'Gider ekle', amount: /^Tutar/,
    async fill(user) {
      const root = await screen.findByRole('group', { name: 'Kasadan ödenen gider ekle' }, START);
      await choose(user, root, /Kategori/, 'Kira');
      type(root, /^Tutar/, '250');
      return root;
    },
  },
  {
    name: 'fatura (ödeme belgesi)', page: '/panel/finans/faturalar', collection: '/finance/invoices', list: '/finance/invoices', save: 'Kaydet ve onaya gönder', amount: /^Tutar/, file: { label: 'Fatura dosyası', path: '/finance/documents/INVOICE/k1' },
    async fill(user) {
      await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }, START));
      const root = await screen.findByRole('dialog', { name: 'Belge ekle' });
      await choose(user, root, /Tedarikçi/, 'Toptancı Ahmet');
      type(root, /^Tutar/, '250');
      return root;
    },
  },
  {
    name: 'diğer ödeme', page: '/panel/finans/diger-odemeler', collection: '/finance/other-payments', list: '/finance/other-payments', save: 'Kaydet', amount: /^Tutar/,
    async fill(user) {
      await user.click(await screen.findByRole('button', { name: 'Kayıt ekle' }, START));
      const root = await screen.findByRole('dialog', { name: 'Ödeme ya da tahsilat ekle' });
      type(root, /^Açıklama/, 'Virman');
      type(root, /^Tutar/, '250');
      return root;
    },
  },
  {
    name: 'sabit maliyet ödemesi', page: '/panel/finans/sabit-maliyetler', collection: PAY, list: '/finance/recurring-costs/occurrences', save: 'Ödendi olarak kaydet', amount: /^Ödenen tutar/,
    async fill(user) {
      await user.click(await screen.findByRole('button', { name: /^Kira .*: ödendi$/ }, START));
      const root = await screen.findByRole('dialog', { name: 'Kira: ödendi' });
      type(root, /^Ödenen tutar/, '250');
      return root;
    },
  },
  {
    name: 'personel ödemesi', page: '/panel/personel-odemeleri', collection: '/staff-payments', list: '/staff-payments', save: 'Kaydet', amount: /^Tutar/, file: { label: 'Dekont ya da makbuz dosyası', path: '/staff-payments/k1/documents' },
    async fill(user) {
      await user.click((await screen.findAllByRole('button', { name: 'Ödeme ekle' }, START))[0]);
      const root = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
      await choose(user, root, /^Kişi/, 'Ali Kaya');
      type(root, /^Tutar/, '250');
      return root;
    },
  },
];
const unsure = () => screen.findByRole('dialog', { name: UNSURE });
const gone = () => waitFor(() => expect(screen.queryByRole('dialog', { name: UNSURE })).not.toBeInTheDocument());

const PAGE = '/panel/finans/faturalar/yeni?tur=alis';
const DRAFT = `ik.invoiceDraft.${ACCOUNT_ID}.PURCHASE`;
const OWNER = 'u1';
const KEY = '0b6e3a52-6a0e-4c3e-9a77-1f2d3c4b5a69';
const READY = 'Kaydet ve onaya gönder';
/** Tam sayfada ödeme belgesi: tedarikçi ve tutar yazılı, kaydedilmeye hazır. */
async function payment(user: User, amount = '71') {
  await screen.findByRole('button', { name: READY }, START);
  await choose(user, document.body, /Belge türü/, 'Ödeme');
  await user.click(screen.getAllByRole('combobox', { name: /Tedarikçi/ }).at(-1)!);
  await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
  type(document.body, /^Tutar/, amount);
}
async function comeBack(user: User) {
  await user.click(await screen.findByRole('link', { name: 'Tam sayfa alış faturası' }, START));
  await screen.findByRole('button', { name: READY }, START);
}
async function leave() {
  fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
  const nav = await screen.findByRole('navigation', { name: 'Ana menü', hidden: true });
  fireEvent.click(within(nav).getAllByRole('link', { hidden: true }).find((x) => x.getAttribute('href') === '/panel')!);
}
/** Tarayıcıda kalmış taslak; retry varsa ilk isteğin yanıtı kaybolmuştur. */
const stored = (d: object = {}, retry?: object) => JSON.stringify({
  d: {
    kind: 'PAYMENT', isReturn: false, branchId: BRANCH_ID, partyType: 'SUPPLIER', partyId: 'p1', partyName: 'Toptancı Ahmet', counterBranchId: '', documentNo: '', documentDate: '2026-12-10', dueDate: '', description: '',
    paymentMethod: 'BANK_TRANSFER', amount: '71', expenseCategoryId: '', discount: '', shipping: '', shippingVatRate: '20', rounding: '', tags: [], lines: [], stockWarehouseId: '', allocations: {}, ...d,
  },
  incomingId: null, savedAt: '2026-12-13T08:00:00.000Z', retry,
});
const attempt = (over: object = {}) => ({ key: KEY, started: Date.now() - 60_000, owner: OWNER, submit: true, ...over });
const WAREHOUSE = 'aaaaaaaa-0000-4000-8000-000000000001';
const LINE = { key: 1, productName: 'Süt', quantity: '1', unit: 'adet', unitPrice: '71', vat: 'r:20', vatIncluded: false, discount: '', otv: '', tags: [], open: false, stockProductId: '', stockUnitId: '' };
const PURCHASE = { kind: 'PURCHASE', documentNo: 'F-71', amount: '', lines: [LINE] };
const stockAccess = (): MyAccess => {
  const a = access();
  return { ...a, permissions: { ...a.permissions, STOCK_VIEW: 'ACCOUNT', STOCK_ENTRY: 'ACCOUNT' }, modules: { FINANCE: true, STOCK: true } } as MyAccess;
};

afterEach(() => { Reflect.deleteProperty(navigator, 'locks'); });

describe('mali kayıt tekrarı: korunan taslak ve kesin ret', { timeout: 90_000 }, () => {
  it.each(['yanıtı kayboldu', 'kaydedildi'])('iki sekme: aynı eski taslak öbür sekmede gönderildiyse (%s) bu sekme uyarısız ikinci ödeme açmaz', async (other) => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored());
    const { sent } = open(PAGE, '/finance/invoices');
    const restore = await screen.findByRole('button', { name: 'Geri yükle' }, START);
    // Öbür sekme aynı taslağı gönderdi: yanıt kaybolduysa işaretlendi, kaydedildiyse silindi.
    const now = other === 'kaydedildi' ? null : stored({}, attempt());
    if (now) localStorage.setItem(DRAFT, now);
    else localStorage.removeItem(DRAFT);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: DRAFT, newValue: now, storageArea: localStorage })));
    if (restore.isConnected) await user.click(restore);
    const save = screen.queryByRole('button', { name: READY });
    if (save && screen.queryByLabelText(/^Tutar/) && !screen.queryByText(/kaydedilmiş olabilir|kaydedildi|listeyi kontrol edin/)) await user.click(save);
    await pause(500);
    expect(sent.filter((x) => x.key !== KEY)).toHaveLength(0);
  });

  it.each(['yanıtı kayboldu', 'kaydedildi'])('iki sekme de taslağı geri yüklemişken öbürü gönderdiyse (%s) buradaki Kaydet istek göndermez', async (other) => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored());
    const { sent } = open(PAGE, '/finance/invoices');
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    expect(screen.getByLabelText(/^Tutar/)).toHaveValue('71');
    const now = stored({}, attempt());
    if (other === 'kaydedildi') localStorage.removeItem(DRAFT);
    else localStorage.setItem(DRAFT, now);
    await user.click(press(document.body, READY));
    expect(within(await unsure()).getByText('Taslak başka bir sekmede değişti. Yeni kayıt açmadan önce listeyi kontrol edin.')).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    // Öbür sekmenin işareti de buradan bozulmaz.
    expect(localStorage.getItem(DRAFT)).toBe(other === 'kaydedildi' ? null : now);
  });

  it('kilidi beklerken öbür sekme taslağı gönderdiyse sıra gelince ikinci ödeme gitmez', async () => {
    const user = userEvent.setup();
    let turn!: () => void;
    const waiting = new Promise<void>((resolve) => (turn = resolve));
    const request = vi.fn(async (_name: string, run: () => unknown) => { await waiting; return run(); });
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    localStorage.setItem(DRAFT, stored());
    const { sent } = open(PAGE, '/finance/invoices');
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(press(document.body, READY));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    localStorage.setItem(DRAFT, stored({}, attempt()));
    await act(async () => turn());
    await unsure();
    expect(sent).toHaveLength(0);
  });

  it('aynı bilgisayarda başka kişinin yazdığı taslak, ilk kişinin belirsiz denemesini silmez', async () => {
    localStorage.setItem(DRAFT, stored({}, attempt({ owner: 'u2' })));
    const user = userEvent.setup();
    const first = localStorage.getItem(DRAFT);
    const { sent } = open(PAGE, '/finance/invoices');
    await payment(user, '33');
    // İlk kişinin taslağı ne gösterilir ne değişir; ikinci kişinin ödemesi kendi anahtarıyla gider.
    expect(screen.queryByRole('button', { name: 'Geri yükle' })).not.toBeInTheDocument();
    await user.click(press(document.body, READY));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].key).not.toBe(KEY);
    expect(JSON.parse(sent[0].raw).amount).toBe(3300);
    await pause(300);
    expect(localStorage.getItem(DRAFT)).toBe(first);
  });

  it.each([
    { status: 409, code: 'DOCUMENT_NO_IN_USE', message: 'Bu cariye F-71 numarasıyla kayıtlı bir belge var.' },
    { status: 403, message: 'Bu işlem için yetkiniz yok.' },
  ])('kesin reddedilen ($status) belge sayfadan ayrılıp dönünce düzeltilebilir', async (refusal) => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored(PURCHASE));
    const { records } = open(PAGE, '/finance/invoices', [refusal]);
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(press(document.body, READY));
    await screen.findByText(refusal.message);
    expect(records).toHaveLength(0);
    await leave();
    await waitFor(() => expect(screen.queryByLabelText(/^Belge no/)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü', hidden: true });
    fireEvent.click(within(nav).getAllByRole('link', { hidden: true }).find((x) => x.getAttribute('href')?.startsWith('/panel/finans/faturalar'))!);
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    expect(screen.getByLabelText(/^Belge no/)).toHaveValue('F-71');
    type(document.body, /^Belge no/, 'F-72');
    await user.click(press(document.body, READY));
    await waitFor(() => expect(records).toHaveLength(1));
    expect(JSON.parse(records[0].raw).documentNo).toBe('F-72');
  });

  it('belirsiz ödeme yinelenirken gelen 403 kesin ret sayılmaz, ilk anahtar saklı kalır', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored({}, attempt()));
    const { sent } = open(PAGE, '/finance/invoices', [{ status: 403, message: 'Bu işlem için yetkiniz yok.' }]);
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((x) => x.key)).toEqual([KEY, KEY]);
  });

  it('geri yüklenen deneme formdan yeniden kurulmaz, saklanan ilk gövdeyle gider', async () => {
    const user = userEvent.setup();
    const requestBody = { branchId: BRANCH_ID, kind: 'PAYMENT', partyId: 'p1', amount: 7100, submit: true, description: 'ilk gövde' };
    localStorage.setItem(DRAFT, JSON.stringify({ ...JSON.parse(stored({}, attempt())), owner: OWNER, requestBody }));
    const { sent } = open(PAGE, '/finance/invoices');
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].key).toBe(KEY);
    expect(JSON.parse(sent[0].raw)).toEqual(requestBody);
  });

  it('eşlemeli ödeme araya giren onaydan sonra da aynı istekle doğrulanır', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored({ allocations: { o1: '71' } }, attempt()));
    // İlk ödeme kaydedilip onaylandı: 100 TL'lik faturanın açığı 29 TL'ye indi.
    const { sent } = open(PAGE, '/finance/invoices', [], { more: {
      'GET /finance/invoices/open': { total: 2900, items: [{ id: 'o1', documentNo: 'A-1', documentDate: '2026-12-01', dueDate: null, branchName: 'Kadıköy', grandTotal: 10000, paid: 7100, open: 2900, overdue: false }] },
    } });
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await pause(800);
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].key).toBe(KEY);
  });

  it.each([
    { what: 'depo', over: { stockWarehouseId: WAREHOUSE } },
    { what: 'gider kategorisi', over: { expenseCategoryId: 'c9' } },
  ])('$what sonradan arşivlenirse Tekrar dene sessizce boşa çıkmaz', async ({ over }) => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored({ ...PURCHASE, ...over }, attempt()));
    const { sent } = open(PAGE, '/finance/invoices', [], { more: {
      ...signedInRoutes(stockAccess()),
      'GET /stock/warehouses': { branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }], items: [] },
      'GET /stock/products/lookup': { items: [], units: [] },
    } });
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await pause(800);
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].key).toBe(KEY);
  });

  it.each([FORMS[0], FORMS[3], FORMS[5]])('$name: kaydederken sayfadan ayrılan kişi, kayıt kesin reddedilince haberdar olur', async (form) => {
    const user = userEvent.setup();
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    const refusal = { status: 403, message: 'Bu işlem için yetkiniz yok.' };
    const { sent, records } = open(form.page, form.collection, [refusal], { hold: held });
    await user.click(press(await form.fill(user), form.save));
    await waitFor(() => expect(sent).toHaveLength(1));
    await leave();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => answer());
    await pause(1000);
    expect(records).toHaveLength(0);
    expect(screen.getByText('Sayfadan ayrılırken gönderdiğiniz işlem kaydedilmedi.')).toBeInTheDocument();
  });

  it('dosyalı ödemenin geri yüklenen özeti, dosyanın yeniden eklenmesi gerektiğini söyler', async () => {
    const user = userEvent.setup();
    const { records, uploads } = open(PAGE, '/finance/invoices', ['kayip']);
    await payment(user);
    await user.upload(screen.getByLabelText('Fatura dosyası'), new File(['%PDF-1.4'], 'fis.pdf', { type: 'application/pdf' }));
    await user.click(press(document.body, READY));
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    expect(screen.getByText('Dosya taslakta saklanmadı. Kayıt doğrulanınca dosyayı yeniden ekleyin.')).toBeInTheDocument();
    await user.click(press(document.body, 'Tekrar dene'));
    await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
    await pause(500);
    expect(records).toHaveLength(1);
    expect(uploads).toHaveLength(0);
  });
});
