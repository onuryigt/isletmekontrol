/**
 * Yanıtı kaybolan tam sayfa ödeme taslağı ve uyarısı: geri yüklenen taslak salt okunur özet gösterir ve ilk
 * istekle aynı anahtar ve gövdeyi gönderir; kapanış sayımı silinmez; 429, saat farkı ve sayfadan ayrılma ele alınır.
 */
import { CacheProvider } from '@emotion/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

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
function open(path: string, collection: string, faults: Fault[] = [], opts: { ignoresKey?: boolean; more?: Record<string, Route> } = {}) {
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
const MAYBE = /İlk istek kaydedilmiş olabilir/;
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

describe('yanıtı kaybolan tam sayfa ödeme taslağı', { timeout: 90_000 }, () => {
  it.each<Fault>(['kayip', 'ulasmadi', '502', 'yarim'])('%s: Kapat, geri dön, geri yükle, Tekrar dene ile tek kayıt; ilk anahtar ve gövde', async (fault) => {
    const user = userEvent.setup();
    const { sent, records } = open(PAGE, '/finance/invoices', [fault]);
    await payment(user);
    await user.click(press(document.body, READY));
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    await comeBack(user);
    expect(screen.getByText(MAYBE)).toBeInTheDocument();
    await user.click(press(document.body, 'Geri yükle'));
    const form = screen.getByRole('region', { name: 'Belge formu' });
    expect(form).toHaveTextContent('71,00');
    expect(form).toHaveTextContent('Toptancı Ahmet');
    expect(within(form).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(form).queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: READY })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Taslak kaydet' })).not.toBeInTheDocument();
    await user.click(press(form, 'Tekrar dene'));
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0].key).toBeTruthy();
    expect(records).toHaveLength(1);
  });

  it('geri yüklenen taslağın yanıtı yine kaybolursa anahtar değişmeden yeniden sunulur', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored({}, attempt()));
    const { sent, records } = open(PAGE, '/finance/invoices', ['kayip', { status: 429, message: 'Biraz sonra tekrar deneyin.' }]);
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    await user.click(press(await unsure(), 'Tekrar dene'));
    await screen.findByText('Biraz sonra tekrar deneyin.');
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    await user.click(press(document.body, 'Tekrar dene'));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map((x) => x.key)).toEqual([KEY, KEY, KEY]);
    expect(new Set(sent.map((x) => x.raw)).size).toBe(1);
    expect(records).toHaveLength(1);
  });

  it('geri yüklenen denemenin anahtarı ve ilk zamanı, denenmeden ayrılınca ve yanıt yine kaybolunca saklı kalır', async () => {
    const user = userEvent.setup();
    const started = Date.now() - 10 * 86_400_000;
    localStorage.setItem(DRAFT, stored({}, attempt({ started })));
    const kept = () => JSON.parse(localStorage.getItem(DRAFT)!).retry;
    const { sent } = open(PAGE, '/finance/invoices', ['kayip']);
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await screen.findByRole('button', { name: 'Tekrar dene' });
    await leave();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument());
    expect(kept()).toEqual({ key: KEY, started, owner: OWNER, submit: true });
    fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü', hidden: true });
    fireEvent.click(within(nav).getAllByRole('link', { hidden: true }).find((x) => x.getAttribute('href')?.startsWith('/panel/finans/faturalar'))!);
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    await user.click(press(document.body, 'Tekrar dene'));
    await unsure();
    expect(sent.map((x) => x.key)).toEqual([KEY]);
    expect(kept()).toEqual({ key: KEY, started, owner: OWNER, submit: true });
  });

  it('kesin 400 yanıtından sonra taslak düzeltilebilir ve yeni anahtarla gider', async () => {
    const user = userEvent.setup();
    localStorage.setItem(DRAFT, stored({}, attempt()));
    const { sent, records } = open(PAGE, '/finance/invoices', [{ status: 400, message: 'Tarih geçersiz.' }]);
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }, START));
    await user.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('Tarih geçersiz.')).toBeInTheDocument();
    expect(await screen.findByLabelText(/^Tutar/)).toHaveValue('71');
    type(document.body, /^Tutar/, '72');
    await waitFor(() => expect(JSON.parse(localStorage.getItem(DRAFT)!).retry).toBeUndefined());
    await user.click(press(document.body, READY));
    await waitFor(() => expect(records).toHaveLength(1));
    expect(sent.map((x) => JSON.parse(x.raw).amount)).toEqual([7100, 7200]);
    expect(sent[1].key).not.toBe(KEY);
  });

  it('başka kişinin belirsiz denemesi ne sunulur ne yeniden gönderilir', async () => {
    localStorage.setItem(DRAFT, stored({}, attempt({ owner: 'u2' })));
    const { sent } = open(PAGE, '/finance/invoices');
    await screen.findByRole('button', { name: READY }, START);
    expect(screen.queryByRole('button', { name: 'Geri yükle' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Toptancı Ahmet/)).not.toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it('sunucunun hatırlama süresi dolan deneme geri yüklenemez', async () => {
    localStorage.setItem(DRAFT, stored({}, attempt({ started: Date.now() - 30 * 86_400_000 })));
    open(PAGE, '/finance/invoices');
    expect(await screen.findByRole('button', { name: 'Geri yükle' }, START)).toBeDisabled();
    expect(screen.getByText(/listeyi kontrol edin/)).toBeInTheDocument();
  });

  it('taslak olarak kaydedilen belge onaya gönderilmeden aynı istekle yinelenir', async () => {
    const user = userEvent.setup();
    const { sent, records } = open(PAGE, '/finance/invoices', ['kayip']);
    await payment(user);
    await user.click(press(document.body, 'Taslak kaydet'));
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    await comeBack(user);
    await user.click(press(document.body, 'Geri yükle'));
    await user.click(press(document.body, 'Tekrar dene'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual(sent[0]);
    expect(JSON.parse(sent[1].raw).submit).toBe(false);
    expect(records).toHaveLength(1);
  });

  it('istek yoldayken ayrılıp dönen kişi aynı anahtarla dener, ikinci belge açılmaz', async () => {
    const user = userEvent.setup();
    let lose!: () => void;
    const { sent, records } = open(PAGE, '/finance/invoices', [new Promise<void>((resolve) => (lose = resolve))]);
    await payment(user);
    await user.click(press(document.body, READY));
    await waitFor(() => expect(records).toHaveLength(1));
    const marked = JSON.parse(localStorage.getItem(DRAFT)!);
    expect(marked.retry.key).toBe(sent[0].key);
    await leave();
    await waitFor(() => expect(screen.queryByLabelText(/^Tutar/)).not.toBeInTheDocument());
    await act(async () => lose());
    expect(await screen.findByText(/Kayıt doğrulanamadı/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(DRAFT)!).retry.key).toBe(sent[0].key);
  });
});

describe('belirsiz yanıttan sonra yazılanlar ve uyarı', { timeout: 90_000 }, () => {
  it('kapanıştan gider: Kapat sayımı silmez, tutarı boşaltır ve listeyi kontrol ettirir', async () => {
    const user = userEvent.setup();
    const { sent, records } = open(CLOSING, '/finance/expenses', ['kayip']);
    const root = await FORMS[1].fill(user);
    fireEvent.change(screen.getByLabelText('200 TL'), { target: { value: '17' } });
    await user.click(press(root, 'Gider ekle'));
    await user.click(press(await unsure(), 'Kapat'));
    await gone();
    expect(await screen.findByLabelText('200 TL')).toHaveValue('17');
    const again = screen.getByRole('group', { name: 'Kasadan ödenen gider ekle' });
    expect(within(again).getByLabelText(/^Tutar/)).toHaveValue('');
    expect(screen.getByText(/listeyi kontrol edin/)).toBeInTheDocument();
    await user.click(press(again, 'Gider ekle'));
    expect(sent).toHaveLength(1);
    expect(records).toHaveLength(1);
  });

  it.each(FORMS)('$name: yanıt kaybından sonraki 429 aynı anahtarla yeniden denemeyi kaldırmaz', async (form) => {
    const user = userEvent.setup();
    const { sent, records } = open(form.page, form.collection, ['kayip', { status: 429, message: 'Biraz sonra tekrar deneyin.' }]);
    await user.click(press(await form.fill(user), form.save));
    await user.click(press(await unsure(), 'Tekrar dene'));
    await screen.findByText('Biraz sonra tekrar deneyin.');
    await user.click(press(await unsure(), 'Tekrar dene'));
    await gone();
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((x) => `${x.key} ${x.raw}`)).size).toBe(1);
    expect(records).toHaveLength(1);
  });

  it.each([{ minutes: 1, requests: 2 }, { minutes: 4, requests: 2 }, { minutes: 6, requests: 1 }])('bilgisayar saati $minutes dakika geri giderse toplam $requests istek', async ({ minutes, requests }) => {
    const user = userEvent.setup();
    const { sent, records } = open(FORMS[0].page, FORMS[0].collection, ['kayip']);
    await user.click(press(await FORMS[0].fill(user), 'Kaydet'));
    const retry = press(await unsure(), 'Tekrar dene');
    const real = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() - minutes * 60_000);
    try {
      act(() => retry.click());
      await pause(1000);
      expect(sent).toHaveLength(requests);
      expect(records).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(FORMS)('$name: yanıt beklenirken sayfadan ayrılan kişi yanıt kaybolunca uyarılır', async (form) => {
    const user = userEvent.setup();
    let lose!: () => void;
    const { records } = open(form.page, form.collection, [new Promise<void>((resolve) => (lose = resolve))]);
    await user.click(press(await form.fill(user), form.save));
    await waitFor(() => expect(records).toHaveLength(1));
    await leave();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/Kayıt doğrulanamadı/)).not.toBeInTheDocument();
    await act(async () => lose());
    const notice = (await screen.findByText(/Kayıt doğrulanamadı/)).closest('[role=alert]') as HTMLElement;
    expect(notice).toHaveTextContent('listeyi kontrol edin');
    await user.click(within(notice).getByRole('button'));
    expect(screen.queryByText(/Kayıt doğrulanamadı/)).not.toBeInTheDocument();
    expect(records).toHaveLength(1);
  });
});
