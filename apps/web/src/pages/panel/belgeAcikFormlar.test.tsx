/**
 * Ek dosyalı gider, fatura ve personel ödemesi formlarında açık maddeler ve
 * düzeltirken bozulmaması gereken davranışlar.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './finance/ExpensesPage';
import './finance/InvoiceDetailDialog';
import './finance/InvoiceFormPage';
import './finance/InvoicesPage';
import './staffPayments/StaffPaymentsPage';

const ALI = '88888888-8888-4888-8888-888888888888';
const SAVED = 'Kayıt tamamlandı';
const FAILED = 'Dosya yüklenemedi. Tekrar denediğinizde yalnızca dosya gönderilir.';
const DRAFT_KEY = `ik.invoiceDraft.${ACCOUNT_ID}.PURCHASE`;

/** Yanıtı test bırakana kadar bekletir. */
function held<T = unknown>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
const pdf = (name = 'fis.pdf') => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

function access(): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const expense = {
  id: 'old', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', categoryId: 'c1', categoryName: 'Kira', businessDate: '2026-12-10', description: 'Aralık', amount: 40000, paymentMethod: 'CARD', paymentMethodLabel: 'Kart',
  supplierName: null, supplierId: null, tags: [], source: 'MANUAL', sourceLabel: 'Elle', recurring: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00Z', updatedByName: null, updatedAt: '2026-12-10T09:00:00Z', documents: [], canManage: true,
};
const staffEntry = {
  id: 'old', membershipId: ALI, personName: 'Ali Kaya', kind: 'PAYMENT', category: 'SALARY', amount: 40000, entryDate: '2026-12-10', periodStart: null, periodEnd: null, method: 'CASH', bankName: null, bankAccountId: null, description: null,
  source: 'MANUAL', createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00Z', updatedByName: null, updatedAt: '2026-12-10T09:00:00Z', deletedAt: null, deletedByName: null, documents: [], canManage: true,
};
const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'old', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PURCHASE', kindLabel: 'Gider faturası', status: 'DRAFT', statusLabel: 'Taslak', isReturn: false,
  partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', counterBranchId: null, partyName: 'Toptancı Ahmet', documentNo: 'A-100', documentDate: '2026-12-10', dueDate: null, description: null,
  paymentMethod: null, paymentMethodLabel: null, subtotal: 100000, vatTotal: 20000, grandTotal: 120000, paid: 0, open: 120000, pendingPayments: 0, allocated: 0, unallocated: 0, dueState: 'NONE', dueStateLabel: '',
  daysLeft: null, lineCount: 1, documentCount: 0, tags: [], createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null,
  can: { edit: true, submit: true, approve: false, reject: false, unapprove: false, cancel: false, delete: true, allocate: false },
  lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
  updatedByName: null, updatedAt: '2026-12-10T09:05:00.000Z', documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: false,
  lines: [{ id: 'l1', productName: 'Süt', quantity: 100, unit: 'lt', unitPrice: 1000, vatIncluded: false, vatRate: 20, vatGroupId: null, vatGroupName: null, gross: 100000, discount: 0, net: 100000, discountShare: 0, otv: 0, base: 100000, vat: 20000, total: 120000, tags: [] }],
  ...over,
});
const party = { id: 'p1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', name: 'Toptancı Ahmet', isSupplier: true, isCustomer: true, tags: [], payable: 0, receivable: 0, archived: false, canManage: true };

function routes(more: Record<string, Route> = {}): Record<string, Route> {
  return {
    ...signedInRoutes(access()),
    'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
    'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Kira', builtIn: true, sortOrder: 0, archivedAt: null }] },
    'GET /finance/meta': { paymentMethods: [{ key: 'CASH', label: 'Nakit (kasa dışı)' }, { key: 'CARD', label: 'Kart' }], lineKinds: [], denominations: [] },
    'GET /finance/expenses': { from: '2026-12-01', to: '2026-12-13', items: [expense], truncated: false, total: { amount: 40000, count: 1 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
    'GET /finance/ledger/scope': {
      items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
      businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
    },
    'GET /finance/ledger/meta': { paymentMethods: [{ key: 'BANK_TRANSFER', label: 'Havale / EFT' }] },
    'GET /finance/tags': { canManage: true, items: [] },
    'GET /finance/vat-groups': { canManage: true, items: [] },
    'GET /finance/parties': { items: [party], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
    'GET /finance/invoice-lines/price-hints': { items: [] },
    'GET /finance/invoice-lines/product-names': { items: [] },
    'GET /finance/invoice-reader': { enabled: true, reason: null },
    'GET /finance/invoices': { today: '2026-12-13', items: [invoice()], truncated: false, totals: { count: 1, open: 0, byKind: [] }, canCreate: true, canApprove: true },
    'GET /finance/invoices/open': { total: 0, items: [] },
    'GET /finance/invoices/new': invoice({ id: 'new' }),
    'GET /finance/invoices/old': invoice(),
    'GET /staff-payments': { items: [staffEntry], truncated: false, totals: { accrued: 0, paid: 40000, balance: -40000, count: 1 }, byCategory: [], people: [{ membershipId: ALI, personName: 'Ali Kaya', left: false }], canManage: true },
    [`GET /staff-payments/people/${ALI}`]: { bankName: null },
    'GET /staff-payments/bank-accounts': { items: [] },
    ...more,
  };
}

type User = ReturnType<typeof userEvent.setup>;
const START = { timeout: 30_000 };
const open = (path: string, more: Record<string, Route> = {}) => renderApp(path, { token: 'tok', accountId: ACCOUNT_ID, routes: routes(more) });
const type = (root: HTMLElement, label: string | RegExp, value: string) => fireEvent.change(within(root).getByLabelText(label), { target: { value } });
async function choose(user: User, root: HTMLElement, field: RegExp, option: string) {
  await user.click(within(root).getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}
async function fillInvoice(user: User, root: HTMLElement) {
  await choose(user, root, /Tedarikçi/, 'Toptancı Ahmet');
  type(root, /Belge no/, 'F-1');
  type(root, /Ürün ya da hizmet/, 'Süt');
  type(root, /Birim fiyat/, '10');
}

interface Form {
  name: string;
  page: string;
  collection: string;
  documents: string;
  save: string;
  fileLabel: string;
  /** Yeni kayıt penceresini açar ve geçerli bilgilerle doldurur. */
  create(user: User): Promise<HTMLElement>;
  opener(): HTMLElement;
  edit(user: User): Promise<HTMLElement>;
}

const FORMS: Form[] = [
  {
    name: 'gider', page: '/panel/finans/giderler', collection: '/finance/expenses', documents: '/finance/documents/EXPENSE/new', save: 'Kaydet', fileLabel: 'Fiş ya da fatura dosyası',
    opener: () => screen.getAllByRole('button', { name: 'Gider ekle' })[0],
    async create(user) {
      await user.click((await screen.findAllByRole('button', { name: 'Gider ekle' }, START))[0]);
      const root = await screen.findByRole('dialog', { name: 'Gider ekle' });
      await choose(user, root, /Kategori/, 'Kira');
      type(root, /Tutar/, '250,75');
      return root;
    },
    async edit(user) {
      await user.click(await screen.findByRole('button', { name: /düzenle$/ }, START));
      return screen.findByRole('dialog', { name: 'Gideri düzenle' });
    },
  },
  {
    name: 'fatura', page: '/panel/finans/faturalar', collection: '/finance/invoices', documents: '/finance/documents/INVOICE/new', save: 'Kaydet ve onaya gönder', fileLabel: 'Fatura dosyası',
    opener: () => screen.getByRole('button', { name: 'Ödeme ekle' }),
    async create(user) {
      await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }, START));
      const root = await screen.findByRole('dialog', { name: 'Belge ekle' });
      await choose(user, root, /Tedarikçi/, 'Toptancı Ahmet');
      type(root, /Tutar/, '750');
      return root;
    },
    async edit() {
      await screen.findByRole('button', { name: 'Kaydet ve onaya gönder' }, START);
      return document.body;
    },
  },
  {
    name: 'personel ödemesi', page: '/panel/personel-odemeleri', collection: '/staff-payments', documents: '/staff-payments/new/documents', save: 'Kaydet', fileLabel: 'Dekont ya da makbuz dosyası',
    opener: () => screen.getAllByRole('button', { name: 'Ödeme ekle' })[0],
    async create(user) {
      await user.click((await screen.findAllByRole('button', { name: 'Ödeme ekle' }, START))[0]);
      const root = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
      await choose(user, root, /Kişi/, 'Ali Kaya');
      type(root, /Tutar/, '4000');
      return root;
    },
    async edit(user) {
      await user.click(await screen.findByRole('button', { name: /kaydını düzenle$/ }, START));
      return screen.findByRole('dialog', { name: /kaydını düzenle$/ });
    },
  },
];

const attach = (user: User, root: HTMLElement, label: string, file = pdf()) => user.upload(within(root).getByLabelText(label), file);
const button = (root: HTMLElement, name: string) => within(root).getByRole('button', { name });
const savedDialog = () => screen.findByRole('dialog', { name: SAVED });
const newRecord = (r: FakeRequest) => reply(201, { ...invoice(), ...(r.body as object), id: 'new' });



describe('ek dosyalı kayıtta açık maddeler: formlar', { timeout: 90_000 }, () => {
  const NEW = '/panel/finans/faturalar/yeni?tur=alis';
  const DOCS = '/finance/documents/INVOICE/new';
  /** Menüden Kişiler sayfasına geçer (pencere açıkken gerçek kullanımda tarayıcının Geri düğmesi). */
  const leave = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü', hidden: true });
    const here = screen.getByTestId('location').textContent!;
    const link = within(nav).getAllByRole('link', { hidden: true }).find((x) => /^\/panel(\/|$)/.test(x.getAttribute('href')!) && !here.startsWith(x.getAttribute('href')!.split('?')[0]) || x.getAttribute('href') === '/panel')!;
    await act(async () => void fireEvent.click(link));
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(here));
  };
  it.each(FORMS)('$name: kayıt sürerken sayfadan çıkılınca seçilen dosya yine gider', async (form) => {
    const user = userEvent.setup();
    const record = held();
    const { api } = open(form.page, { [`POST ${form.collection}`]: () => record.promise, [`POST ${form.documents}`]: reply(201, {}) });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    await user.click(button(root, form.save));
    await waitFor(() => expect(api.find('POST', form.collection)).toHaveLength(1));
    await leave();
    await act(async () => record.release(reply(201, { ...invoice(), id: 'new' })));
    await waitFor(() => expect(api.find('POST', form.documents)).toHaveLength(1), { timeout: 3000 });
  });
  it('tam sayfa fatura: kayıt sürerken çıkılırsa kaydedilmiş belge taslak olarak geri gelmez', async () => {
    const user = userEvent.setup();
    const record = held();
    const { api } = open(NEW, { 'POST /finance/invoices': () => record.promise });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    await fillInvoice(user, document.body);
    await user.click(button(document.body, 'Taslak kaydet'));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    await leave();
    await act(async () => record.release(reply(201, invoice({ id: 'new' }))));
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
  it('gider: kayıt sürerken seçilen dosya sessizce kaybolmaz ve liste yenilenir', async () => {
    const user = userEvent.setup();
    const record = held();
    const form = FORMS[0];
    const { api } = open(form.page, { [`POST ${form.collection}`]: () => record.promise, [`POST ${form.documents}`]: reply(201, {}) });
    const root = await form.create(user);
    await user.click(button(root, form.save));
    await waitFor(() => expect(button(root, form.save)).toBeDisabled());
    const listed = api.find('GET', form.collection).length;
    await attach(user, root, form.fileLabel);
    expect(within(root).getByText('fis.pdf')).toBeInTheDocument();
    await act(async () => record.release(reply(201, { id: 'new' })));
    await waitFor(() => expect(root).not.toBeInTheDocument());
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect.soft(api.find('GET', form.collection).length, 'liste yenilenmeli').toBeGreaterThan(listed);
    expect.soft(api.find('POST', form.documents), 'dosya gitmeli').toHaveLength(1);
  });
  it('gider düzenleme: kayıttan hemen sonra yeniden açılan form eski tutarı göstermez', async () => {
    const user = userEvent.setup();
    const form = FORMS[0];
    const fresh = held();
    let n = 0;
    let saved = false;
    const page = (amount: number) => ({ from: '2026-12-01', to: '2026-12-13', items: [{ ...expense, amount }], truncated: false, total: { amount, count: 1 }, byCategory: [], byMethod: [], revenue: null, canCreate: true });
    const { api } = open(form.page, {
      'GET /finance/expenses': () => { n += 1; return saved ? fresh.promise : page(40000); },
      'PATCH /finance/expenses/old': () => { saved = true; return { ...expense, amount: 90000 }; },
    });
    const root = await form.edit(user);
    type(root, /Tutar/, '900');
    await user.click(button(root, 'Kaydet'));
    // Liste yanıtı yoldayken pencere ya kapanmamalı ya da yeni tutarla açılmalı.
    await waitFor(() => expect(api.find('PATCH', '/finance/expenses/old')).toHaveLength(1));
    await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
    if (screen.queryByRole('dialog')) { fresh.release(page(90000)); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); }
    const again = await form.edit(user);
    expect(within(again).getByLabelText(/Tutar/)).toHaveValue('900');
  });
  it('personel düzenleme: kayıttan hemen sonra yeniden açılan form eski tutarı göstermez', async () => {
    const user = userEvent.setup();
    const form = FORMS[2];
    const fresh = held();
    let saved = false;
    const page = (amount: number) => ({ items: [{ ...staffEntry, amount }], truncated: false, totals: { accrued: 0, paid: amount, balance: -amount, count: 1 }, byCategory: [], people: [{ membershipId: ALI, personName: 'Ali Kaya', left: false }], canManage: true });
    const { api } = open(form.page, {
      'GET /staff-payments': () => (saved ? fresh.promise : page(40000)),
      'PATCH /staff-payments/old': () => { saved = true; return { ...staffEntry, amount: 90000 }; },
    });
    const root = await form.edit(user);
    type(root, /Tutar/, '900');
    await user.click(button(root, 'Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/staff-payments/old')).toHaveLength(1));
    await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
    if (screen.queryByRole('dialog')) { fresh.release(page(90000)); await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()); }
    const again = await form.edit(user);
    expect(within(again).getByLabelText(/Tutar/)).toHaveValue('900');
  });
  it('fatura penceresi: kayıttan hemen sonra yeniden açılan form eski numarayı göstermez', async () => {
    const user = userEvent.setup();
    const fresh = held();
    let saved = false;
    const after = () => invoice({ documentNo: 'B-2', status: 'PENDING', updatedAt: '2026-12-11T09:00:00.000Z' });
    const { api } = open('/panel/finans/faturalar?belge=old', {
      'GET /finance/invoices/old': () => (saved ? fresh.promise : invoice()),
      'PATCH /finance/invoices/old': () => { saved = true; return after(); },
    });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }, START));
    const submit = await screen.findByRole('button', { name: 'Kaydet ve onaya gönder' }, START);
    type(document.body, /Belge no/, 'B-2');
    await user.click(submit);
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/old')).toHaveLength(1));
    await act(async () => void (await new Promise((r) => setTimeout(r, 500))));
    if (screen.queryByLabelText(/Belge no/)) { fresh.release(after()); await act(async () => void (await new Promise((r) => setTimeout(r, 300)))); expect(screen.queryByLabelText(/Belge no/), 'form kapanmalı').toBeNull(); }
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }, START));
    expect(await screen.findByLabelText(/Belge no/)).toHaveValue('B-2');
  });
  it.each([201, 503])('tam sayfa fatura: belge okunurken kaydedilemez, okuma bitince tek fatura ve tek ek gider (ek yanıtı %i)', async (status) => {
    const user = userEvent.setup();
    const read = held();
    const { api } = open(NEW, { 'POST /finance/invoices': newRecord, 'POST /finance/invoice-reader/read': () => read.promise, [`POST ${DOCS}`]: reply(status, {}), 'POST /finance/line-matches/resolve': { lines: [] } });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    await fillInvoice(user, document.body);
    await attach(user, document.body, 'Fatura dosyası');
    fireEvent.change(await screen.findByLabelText('Okunacak fatura görseli ya da PDF'), { target: { files: [pdf('okunan.pdf')] } });
    await waitFor(() => expect(api.find('POST', '/finance/invoice-reader/read')).toHaveLength(1));
    for (const name of ['Taslak kaydet', 'Kaydet ve onaya gönder']) {
      expect(button(document.body, name)).toBeDisabled();
      fireEvent.click(button(document.body, name));
    }
    await act(async () => void (await new Promise((r) => setTimeout(r, 200))));
    expect(api.find('POST', '/finance/invoices')).toHaveLength(0);
    expect(api.find('POST', DOCS)).toHaveLength(0);
    // Okuma boş dönerse kişinin yazdıkları kalır ve kaydetme açılır.
    await act(async () => read.release(reply(422, { message: 'Belge okunamadı.' })));
    await waitFor(() => expect(button(document.body, 'Taslak kaydet')).toBeEnabled());
    await user.click(button(document.body, 'Taslak kaydet'));
    await waitFor(() => expect(api.find('POST', DOCS)).toHaveLength(1));
    if (status === 503) await within(await savedDialog()).findByText(FAILED);
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(api.find('POST', '/finance/invoices')).toHaveLength(1);
    expect(api.find('POST', DOCS)).toHaveLength(1);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
  it('başka dosya seçme klavyeyle açılır', async () => {
    const user = userEvent.setup();
    const form = FORMS[0];
    open(form.page, { [`POST ${form.collection}`]: newRecord, [`POST ${form.documents}`]: reply(503) });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    await user.click(button(root, form.save));
    const dialog = await savedDialog();
    await within(dialog).findByText(FAILED);
    let opened = 0;
    dialog.querySelector('input[type="file"]')!.addEventListener('click', () => { opened += 1; });
    within(dialog).getByText('Dosya seç').closest('label')!.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(opened).toBeGreaterThan(0);
  });

  const pause = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  it('tam sayfa fatura: dosya giderken ya da gitmemişken sekme kapatılırsa uyarılır', async () => {
    const user = userEvent.setup();
    const upload = held();
    const { api } = open(NEW, { 'POST /finance/invoices': newRecord, [`POST ${DOCS}`]: () => upload.promise });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    await fillInvoice(user, document.body);
    await attach(user, document.body, 'Fatura dosyası');
    await user.click(button(document.body, 'Taslak kaydet'));
    await waitFor(() => expect(api.find('POST', DOCS)).toHaveLength(1));
    await pause(100);
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });
  it('belge penceresinden düzenleme: kaydedince düzenleme penceresi kapanır', async () => {
    const user = userEvent.setup();
    let saved = false;
    const { api } = open('/panel/finans/faturalar?belge=old', {
      'GET /finance/invoices/old': () => invoice(saved ? { documentNo: 'B-2', updatedAt: '2026-12-11T09:00:00.000Z' } : {}),
      'PATCH /finance/invoices/old': () => { saved = true; return invoice({ documentNo: 'B-2', updatedAt: '2026-12-11T09:00:00.000Z' }); },
    });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }, START));
    const root = await screen.findByRole('dialog', { name: /: düzenle$/ });
    type(root, /Belge no/, 'B-2');
    await user.click(button(root, 'Taslak kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/old')).toHaveLength(1));
    await pause(800);
    expect(screen.queryByRole('dialog', { name: /: düzenle$/ })).toBeNull();
  });
  it('tam sayfa düzenleme: kaydedince belge açılır', async () => {
    const user = userEvent.setup();
    let saved = false;
    const after = { status: 'APPROVED', updatedAt: '2026-12-11T09:00:00.000Z', can: { ...invoice().can, edit: false } };
    open('/panel/finans/faturalar/old/duzenle', {
      'GET /finance/invoices/old': () => invoice(saved ? after : {}),
      'PATCH /finance/invoices/old': () => { saved = true; return invoice(after); },
    });
    await user.click(await screen.findByRole('button', { name: 'Kaydet ve onaya gönder' }, START));
    await pause(800);
    expect(screen.getByTestId('location').textContent).not.toContain('duzenle');
  });

  it.each(['pencere', 'sayfa'])('%s: liste geç yenilenirken düzenleme kapanır', async (where) => {
    const user = userEvent.setup();
    let saved = false;
    const slow = held();
    const after = { documentNo: 'B-2', status: 'APPROVED', updatedAt: '2026-12-11T09:00:00.000Z', can: { ...invoice().can, edit: where === 'pencere' } };
    const { api } = open(where === 'pencere' ? '/panel/finans/faturalar?belge=old' : '/panel/finans/faturalar/old/duzenle', {
      'GET /finance/invoices/old': () => invoice(saved ? after : {}),
      'GET /finance/invoices': () => (saved ? slow.promise : { today: '2026-12-13', items: [invoice()], truncated: false, totals: { count: 1, open: 0, byKind: [] }, canCreate: true, canApprove: true }),
      'GET /notifications/unread-count': () => (saved ? slow.promise : { count: 0 }),
      'PATCH /finance/invoices/old': () => { saved = true; return invoice(after); },
    });
    if (where === 'pencere') await user.click(await screen.findByRole('button', { name: 'Düzenle' }, START));
    const save = await screen.findByRole('button', { name: 'Kaydet ve onaya gönder' }, START);
    type(document.body, /Belge no/, 'B-2');
    await user.click(save);
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/old')).toHaveLength(1));
    await pause(500);
    console.log('GETLER', [...new Set(api.calls.slice(api.calls.findIndex((c) => c.method === 'PATCH')).map((c) => c.path))].join(' '));
    await act(async () => slow.release({ today: '2026-12-13', items: [], count: 0, truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true }));
    await pause(800);
    if (where === 'pencere') expect(screen.queryByRole('dialog', { name: /: düzenle$/ })).toBeNull();
    else expect(screen.getByTestId('location').textContent).not.toContain('duzenle');
  });
});
