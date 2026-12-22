/**
 * Yanıtı kaybolan mali kaydın altı formdan yeniden gönderilmesi
 * (docs/mali-kayit-tekrari.md): aynı gövde, aynı anahtar, tek kayıt.
 */
import { CacheProvider } from '@emotion/react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const MAYBE = /İlk istek kaydedilmiş olabilir/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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
/** kayip: kaydedilir, yanıt gelmez. ulasmadi: sunucuya varmaz. yarim: gövdenin yarısı gelir. govde: kaydedilir, 201 ama bu gövdeyle döner. Sayı: kaydedilmeden o durum kodu. */
type Fault = 'kayip' | 'ulasmadi' | '502' | 'yarim' | { govde: string } | { status: number; code?: string; message: string };
interface Sent { url: string; key?: string; raw: string }

/** İstek anahtarını sözleşmedeki gibi uygulayan sahte sunucu; kayıtları kendisi sayar. */
function open(path: string, collection: string, faults: Fault[] = [], opts: { ignoresKey?: boolean; more?: Record<string, Route>; refusals?: number[] } = {}) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const sent: Sent[] = [];
  const records: { id: string; raw: string; key?: string }[] = [];
  const uploads: string[] = [];
  /** Sunucunun kabul ettiği dosyalar. */
  const documents: string[] = [];
  const refusals = [...(opts.refusals ?? [])];
  const api = fakeApi({ ...routes, ...opts.more });
  const json = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
    if (init?.method === 'POST' && init.body instanceof FormData) {
      uploads.push(url);
      const refusal = refusals.shift();
      if (refusal) return json(refusal, JSON.stringify({ statusCode: refusal, message: `Dosya reddi ${refusal}` }));
      documents.push(`${url} ${(init.body.get('file') as File).name}`);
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
    if (fault === 'kayip') throw new TypeError('Failed to fetch');
    if (typeof fault === 'object') return json(201, fault.govde);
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
  return { sent, records, uploads, documents, api };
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

describe('yanıtı kaybolan mali kayıt', { timeout: 90_000 }, () => {
  it.each(FORMS)('$name: art arda kaybolan yanıtlarda aynı istek yinelenir, tek kayıt ve tek ek oluşur', async (form) => {
    const user = userEvent.setup();
    const { sent, records, uploads } = open(form.page, form.collection, ['kayip', 'yarim', '502', 'kayip']);
    const root = await form.fill(user);
    if (form.file) await user.upload(within(root).getByLabelText(form.file.label), new File(['%PDF-1.4'], 'fis.pdf', { type: 'application/pdf' }));
    const save = press(root, form.save);
    // Aynı çizimde iki dokunuş: düğme henüz kapanmamıştır.
    act(() => {
      save.click();
      save.click();
    });
    for (let n = 1; n <= 4; n += 1) {
      const dialog = await unsure();
      await waitFor(() => expect(press(dialog, 'Tekrar dene')).toBeEnabled());
      expect(sent).toHaveLength(n);
      expect(within(dialog).getByText(MAYBE)).toBeInTheDocument();
      const retry = press(dialog, 'Tekrar dene');
      act(() => {
        retry.click();
        retry.click();
      });
      await waitFor(() => expect(sent).toHaveLength(n + 1));
    }
    await gone();
    expect(sent[0].key).toMatch(UUID);
    expect(new Set(sent.map((s) => `${s.key} ${s.raw}`)).size).toBe(1);
    expect(records).toHaveLength(1);
    await waitFor(() => expect(uploads).toEqual(form.file ? [form.file.path] : []));
  });

  it.each(FORMS)('$name: bağlantı geri gelse de kendiliğinden yinelenmez', async (form) => {
    const user = userEvent.setup();
    const { sent, records } = open(form.page, form.collection, ['kayip']);
    await user.click(press(await form.fill(user), form.save));
    await unsure();
    act(() => {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await pause(2500);
    expect(sent).toHaveLength(1);
    expect(records).toHaveLength(1);
  });

  it.each(FORMS)('$name: reddedilen istekte form açık kalır, düzeltilen bilgi yeni anahtarla gider', async (form) => {
    const user = userEvent.setup();
    const { sent, records } = open(form.page, form.collection, [{ status: 400, message: 'Dönem kapalı.' }, { status: 403, message: 'Şubeye yetkiniz yok.' }]);
    let root = await form.fill(user);
    for (const message of ['Dönem kapalı.', 'Şubeye yetkiniz yok.']) {
      await user.click(press(root, form.save));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: UNSURE })).not.toBeInTheDocument();
      root = screen.getByRole('button', { name: form.save }).closest<HTMLElement>('[role=group], [role=dialog]')!;
      expect(within(root).getByLabelText(form.amount)).toHaveValue('250');
    }
    type(root, form.amount, '300');
    await user.click(press(root, form.save));
    await waitFor(() => expect(records).toHaveLength(1));
    expect(JSON.parse(records[0].raw)).toMatchObject({ amount: 30000 });
    expect(new Set(sent.map((s) => s.key)).size).toBe(3);
  });

  it.each(FORMS)('$name: silinmiş kayıt ya da kullanılmış anahtar yanıtından sonra yeniden gönderme sunulmaz', async (form) => {
    for (const code of ['REQUEST_RECORD_REMOVED', 'REQUEST_KEY_USED']) {
      const user = userEvent.setup();
      const { sent, records } = open(form.page, form.collection, ['kayip', { status: 409, code, message: `Sunucu: ${code}` }]);
      await user.click(press(await form.fill(user), form.save));
      await user.click(press(await unsure(), 'Tekrar dene'));
      expect(await screen.findByText(`Sunucu: ${code}`)).toBeInTheDocument();
      const dialog = await unsure();
      expect(within(dialog).queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
      await user.click(press(dialog, 'Kapat'));
      await gone();
      expect(sent).toHaveLength(2);
      expect(records).toHaveLength(1);
      cleanup();
    }
  });

  it.each(FORMS.filter((f) => f.collection !== PAY))('$name: bilerek girilen özdeş ikinci kayıt ayrı anahtarla ayrı kayıttır', async (form) => {
    const user = userEvent.setup();
    const { sent, records } = open(form.page, form.collection);
    for (let n = 1; n <= 2; n += 1) {
      const root = await form.fill(user);
      await user.click(press(root, form.save));
      await waitFor(() => expect(records).toHaveLength(n));
      if (form.page === CLOSING) await waitFor(() => expect(screen.getByLabelText(/^Tutar/)).toHaveValue(''));
      else await waitFor(() => expect(root).not.toBeInTheDocument());
      // Fatura kaydedilince belgesi açılır.
      if (form.collection === '/finance/invoices') {
        await user.click(await screen.findByRole('button', { name: 'Kapat' }, START));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      }
    }
    expect(sent[0].raw).toBe(sent[1].raw);
    expect(sent[0].key).not.toBe(sent[1].key);
  });

  it.each(FORMS.filter((f) => f.page !== CLOSING))('$name: Kapat uyarısını gördükten sonra liste yenilenir, yeni form yeni anahtar kullanır', async (form) => {
    const user = userEvent.setup();
    const { sent, api } = open(form.page, form.collection, ['kayip']);
    await user.click(press(await form.fill(user), form.save));
    const dialog = await unsure();
    expect(within(dialog).getByText(MAYBE)).toHaveTextContent('Yeni kayıt açmadan önce listeyi kontrol edin.');
    const before = api.find('GET', form.list).length;
    await user.click(press(dialog, 'Kapat'));
    await gone();
    await waitFor(() => expect(api.find('GET', form.list).length).toBeGreaterThan(before));
    await user.click(press(await form.fill(user), form.save));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].key).toMatch(UUID);
    expect(sent[1].key).not.toBe(sent[0].key);
  });

  it('başlığı tanımayan sunucuda istek yalnız kişi isterse yinelenir', async () => {
    const user = userEvent.setup();
    const { sent, records } = open(FORMS[0].page, FORMS[0].collection, ['kayip'], { ignoresKey: true });
    await user.click(press(await FORMS[0].fill(user), 'Kaydet'));
    const dialog = await unsure();
    await pause(1500);
    expect([sent.length, records.length]).toEqual([1, 1]);
    expect(within(dialog).getByText(MAYBE)).toBeInTheDocument();
  });

  it('kapanıştan gider: tekrar denemesinden sonra yazılan sayım yerinde durur', async () => {
    const user = userEvent.setup();
    const { records } = open(CLOSING, '/finance/expenses', ['kayip']);
    const root = await FORMS[1].fill(user);
    fireEvent.change(screen.getByLabelText('200 TL'), { target: { value: '17' } });
    await user.click(press(root, 'Gider ekle'));
    await user.click(press(await unsure(), 'Tekrar dene'));
    await gone();
    expect(await screen.findByLabelText('200 TL')).toHaveValue('17');
    expect(records).toHaveLength(1);
  });

  it('sunucunun hatırlama süresi dolan istek yeniden gönderilmez', async () => {
    const user = userEvent.setup();
    const { sent } = open(FORMS[0].page, FORMS[0].collection, ['kayip']);
    await user.click(press(await FORMS[0].fill(user), 'Kaydet'));
    const retry = press(await unsure(), 'Tekrar dene');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 30 * 86_400_000);
    try {
      act(() => retry.click());
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument());
    } finally {
      clock.mockRestore();
    }
    expect(sent).toHaveLength(1);
  });

  it.each(FORMS)('$name: boş, eksik ya da başka kayda ait başarılı yanıt kaydı onaylamaz', async (form) => {
    const user = userEvent.setup();
    const wrong = ['', 'null', '[]', '{}', '{"id":""}', '{"id":"   "}', '{"id":7}', '{"id":null}'];
    // Ödeme yanıtı istenen dönemin kendisi ve ödenmiş durumda olmalı.
    if (form.collection === PAY) wrong.push('{"id":"o2","status":"PAID"}', '{"id":"o1","status":"PENDING"}', '{"id":"o1","status":"SKIPPED"}', '{"id":"o1"}');
    const { sent, records, uploads } = open(form.page, form.collection, wrong.map((govde) => ({ govde })));
    const root = await form.fill(user);
    if (form.file) await user.upload(within(root).getByLabelText(form.file.label), new File(['%PDF-1.4'], 'fis.pdf', { type: 'application/pdf' }));
    await user.click(press(root, form.save));
    for (let n = 1; n <= wrong.length; n += 1) {
      await waitFor(() => expect(sent).toHaveLength(n));
      await waitFor(async () => expect(press(await unsure(), 'Tekrar dene'), wrong[n - 1]).toBeEnabled());
      expect(within(await unsure()).getByText(MAYBE)).toBeInTheDocument();
      expect(uploads).toEqual([]);
      act(() => press(screen.getByRole('dialog', { name: UNSURE }), 'Tekrar dene').click());
    }
    await gone();
    expect(sent).toHaveLength(wrong.length + 1);
    expect(new Set(sent.map((s) => `${s.key} ${s.raw}`)).size).toBe(1);
    expect(records).toHaveLength(1);
    await waitFor(() => expect(uploads).toEqual(form.file ? [form.file.path] : []));
  });

  it.each(FORMS.filter((f) => f.file))('$name: yanıt kaybı, aynı anahtarla onay ve belge reddinden sonra yalnız belge yeniden gider', async (form) => {
    const user = userEvent.setup();
    const { sent, records, uploads, documents } = open(form.page, form.collection, ['kayip'], { refusals: [503, 413] });
    const root = await form.fill(user);
    await user.upload(within(root).getByLabelText(form.file!.label), new File(['%PDF-1.4'], 'fis.pdf', { type: 'application/pdf' }));
    await user.click(press(root, form.save));
    const dialog = await unsure();
    expect(uploads).toEqual([]);
    await user.click(press(dialog, 'Tekrar dene'));
    for (const [n, status] of [503, 413].entries()) {
      await screen.findByText(new RegExp(`Dosya reddi ${status}`));
      const saved = screen.getByRole('dialog', { name: 'Kayıt tamamlandı' });
      expect(screen.queryByRole('dialog', { name: UNSURE })).not.toBeInTheDocument();
      expect(within(saved).getByText('fis.pdf')).toBeInTheDocument();
      expect([sent.length, records.length, uploads.length, documents.length]).toEqual([2, 1, n + 1, 0]);
      const retry = press(saved, 'Tekrar dene');
      act(() => {
        retry.click();
        retry.click();
      });
    }
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kayıt tamamlandı' })).not.toBeInTheDocument());
    await pause(300);
    expect(sent.map((s) => s.key)).toEqual([sent[0].key, sent[0].key]);
    expect(records).toHaveLength(1);
    expect(uploads).toEqual(Array(3).fill(form.file!.path));
    expect(documents).toEqual([`${form.file!.path} fis.pdf`]);
  });

  it.each([FORMS[1], FORMS[3], FORMS[4]])('$name: kayıt tamamlanınca takılan liste pencereyi birkaç saniyeden fazla tutmaz', async (form) => {
    const user = userEvent.setup();
    let stuck = false;
    const lists = Object.entries(routes).filter(([k]) => k.startsWith('GET /finance/'));
    const { sent, records } = open(form.page, form.collection, [], { more: Object.fromEntries(lists.map(([k, v]) => [k, () => (stuck ? new Promise(() => undefined) : v)])) });
    const root = await form.fill(user);
    stuck = true;
    await user.click(press(root, form.save));
    await waitFor(() => expect(records).toHaveLength(1));
    if (form.page === CLOSING) expect(await screen.findByLabelText('200 TL', {}, { timeout: 8000 })).toBeEnabled();
    else await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), { timeout: 8000 });
    expect(sent).toHaveLength(1);
  });
});
