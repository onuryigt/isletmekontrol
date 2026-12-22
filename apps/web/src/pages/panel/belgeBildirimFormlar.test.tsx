/** Ek dosyalı formlarda sayfadan ayrılma, taslak ve oturum değişimi: panelin tamamıyla. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, accountSummary, ownerAccess, reply, type Route, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './finance/ExpensesPage';
import './finance/InvoiceFormPage';

const ALI = '88888888-8888-4888-8888-888888888888';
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
const NEW = '/panel/finans/faturalar/yeni?tur=alis';
const B = '99999999-9999-4999-8999-999999999999';
const button = (name: string) => screen.getByRole('button', { name });
const pause = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Menüden panonun açılışına geçer (pencere açıkken gerçek kullanımda tarayıcının Geri düğmesi). */
async function leave() {
  fireEvent.click(screen.getByRole('button', { name: 'Menüyü aç', hidden: true }));
  const nav = await screen.findByRole('navigation', { name: 'Ana menü', hidden: true });
  const here = screen.getByTestId('location').textContent!;
  const link = within(nav).getAllByRole('link', { hidden: true }).find((x) => x.getAttribute('href') === '/panel')!;
  await act(async () => void fireEvent.click(link));
  await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent(here));
}
async function saving(more: Record<string, Route> = {}) {
  const user = userEvent.setup();
  const record = held();
  const { api } = open(NEW, { 'POST /finance/invoices': () => record.promise, ...more });
  await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
  await fillInvoice(user, document.body);
  await user.upload(screen.getByLabelText('Fatura dosyası'), pdf());
  await user.click(button('Taslak kaydet'));
  await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
  expect(localStorage.getItem(DRAFT_KEY)).toContain('F-1');
  return { user, api, finish: () => act(async () => record.release(reply(201, invoice({ id: 'new' })))) };
}
const DOCS = 'POST /finance/documents/INVOICE/new';

describe('ek dosyalı formlar: sayfadan ayrılma ve taslak', { timeout: 90_000 }, () => {
  it('kayıt sürerken ayrılıp dosya reddedilirse kişiye haber verilir', async () => {
    const { api, finish } = await saving({ [DOCS]: reply(503) });
    await leave();
    await finish();
    await waitFor(() => expect(api.find('POST', '/finance/documents/INVOICE/new')).toHaveLength(1));
    await pause(1500);
    expect(document.body.textContent).toMatch(/fis\.pdf|Dosya yüklenemedi/);
  });

  it('dosya giderken ayrılıp dosya reddedilirse kişiye haber verilir', async () => {
    const upload = held();
    const { api, finish } = await saving({ [DOCS]: () => upload.promise });
    await finish();
    await waitFor(() => expect(api.find('POST', '/finance/documents/INVOICE/new')).toHaveLength(1));
    await leave();
    await act(async () => upload.release(reply(413)));
    await pause(1500);
    expect(document.body.textContent).toMatch(/fis\.pdf|Dosya yüklenemedi/);
  });

  const accounts = { 'GET /me': { user: { id: 'u1', email: 'ayse@ornek.com', fullName: 'Ayşe Yılmaz', phone: null }, accounts: [accountSummary(access()), { ...accountSummary(access()), id: B, name: 'İkinci hesap' }] }, 'POST /auth/logout': {}, [DOCS]: reply(201, {}) };
  const switchAccount = async (user: User) => {
    await user.click(button('Menüyü aç'));
    await user.click((await screen.findAllByRole('button', { name: 'Hesap değiştir' }))[0]);
    await user.click(await screen.findByRole('menuitem', { name: /İkinci hesap/ }));
  };
  it('kayıt sürerken hesap değişirse kaydedilmiş fatura ilk hesapta taslak olarak kalmaz', async () => {
    const { user, finish } = await saving(accounts);
    await switchAccount(user);
    await waitFor(() => expect(localStorage.getItem('ik.account')).toBe(B));
    await finish();
    await pause(500);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('kayıt sürerken çıkış yapılırsa kaydedilmiş fatura taslak olarak kalmaz', async () => {
    const { user, finish } = await saving(accounts);
    await user.click(button('Kullanıcı menüsü'));
    await user.click(await screen.findByRole('menuitem', { name: 'Çıkış yap' }));
    await waitFor(() => expect(localStorage.getItem('ik.token')).toBeNull());
    await finish();
    await pause(500);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
});

