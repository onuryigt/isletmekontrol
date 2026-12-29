/**
 * Gider, fatura ve personel ödemesinde "önce kayıt, sonra ek dosya" akışı.
 * Ana kural: ek dosya yüklenemese de mali kayıt ikinci kez açılmaz.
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
      businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY', canManageDefinitions: true }],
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
const sentFile = (r: FakeRequest) => ((r.body as FormData).get('file') as File).name;
const newRecord = (r: FakeRequest) => reply(201, { ...invoice(), ...(r.body as object), id: 'new' });
/** Yüklemede sırayla verilecek yanıtlar; biterse son yanıt sürer. */
const inTurn = (...replies: unknown[]): Route => {
  let i = 0;
  return () => replies[Math.min(i++, replies.length - 1)];
};


describe.each(FORMS)('$name: kayıt ve ek dosya', { timeout: 90_000 }, (form) => {
  it('dosya 400, 413 ve 503 ile geri çevrilir: her denemede aynı kayda yalnız dosya gider, kayıt bir kez açılır', async () => {
    const user = userEvent.setup();
    const { api } = open(form.page, {
      [`POST ${form.collection}`]: newRecord,
      [`POST ${form.documents}`]: inTurn(
        reply(400, { message: 'Yalnızca JPEG, PNG, WebP görsel ya da PDF yüklenebilir.' }),
        reply(413),
        reply(503),
        reply(201, { id: 'd1' }),
      ),
    });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    const listed = api.find('GET', form.collection).length;
    await user.click(button(root, form.save));

    const dialog = await savedDialog();
    for (const [i, text] of ['Yalnızca JPEG, PNG, WebP görsel ya da PDF yüklenebilir.', 'Dosya çok büyük.', 'Sistem şu an bakımda ya da yoğun. Biraz sonra tekrar deneyin.'].entries()) {
      // Kişi hem kaydın tamamlandığını hem dosyanın neden gitmediğini görür.
      expect(await within(dialog).findByText(text)).toBeInTheDocument();
      expect(within(dialog).getByText(FAILED)).toBeInTheDocument();
      expect(within(dialog).getByText('fis.pdf')).toBeInTheDocument();
      expect(api.find('POST', form.documents)).toHaveLength(i + 1);
      // Kayıt duruyor: liste, pencere kapanmadan yenilenir.
      await waitFor(() => expect(api.find('GET', form.collection).length).toBeGreaterThan(listed + i));
      await user.click(button(dialog, 'Tekrar dene'));
    }
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SAVED })).toBeNull());
    expect(api.find('POST', form.collection)).toHaveLength(1);
    const uploads = api.find('POST', form.documents);
    expect(uploads.map(sentFile)).toEqual(['fis.pdf', 'fis.pdf', 'fis.pdf', 'fis.pdf']);
    expect(uploads.every((r) => r.headers['X-Account-Id'] === ACCOUNT_ID)).toBe(true);
  });

  it('kaydederken ve dosya giderken pencere kapanmaz, çift tık ikinci istek göndermez', async () => {
    const user = userEvent.setup();
    const record = held();
    const upload = held();
    const second = held();
    const { api } = open(form.page, { [`POST ${form.collection}`]: () => record.promise, [`POST ${form.documents}`]: inTurn(upload.promise, second.promise) });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    await user.dblClick(button(root, form.save));
    await waitFor(() => expect(button(root, form.save)).toBeDisabled());
    expect(button(root, 'Vazgeç')).toBeDisabled();
    await user.keyboard('{Escape}');
    fireEvent.click(document.querySelector('.MuiDialog-container')!);
    expect(root).toBeInTheDocument();
    expect(screen.queryByText('Kaydedilmemiş değişiklikler var')).toBeNull();
    expect(api.find('POST', form.documents)).toHaveLength(0);

    record.release(reply(201, { ...invoice(), id: 'new' }));
    const dialog = await savedDialog();
    expect(within(dialog).getByRole('progressbar', { name: 'Yükleniyor…' })).toBeInTheDocument();
    expect(within(dialog).queryByText(FAILED)).toBeNull();
    expect(button(dialog, 'Kapat')).toBeDisabled();
    expect(button(dialog, 'Tekrar dene')).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();

    upload.release(reply(503));
    await waitFor(() => expect(button(dialog, 'Tekrar dene')).toBeEnabled());
    // Aynı anda gelen iki tık: ikincisi düğme kapanmadan ulaşsa da istek bir tanedir.
    act(() => {
      button(dialog, 'Tekrar dene').click();
      button(dialog, 'Tekrar dene').click();
    });
    await waitFor(() => expect(button(dialog, 'Tekrar dene')).toBeDisabled());
    second.release(reply(201, { id: 'd1' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SAVED })).toBeNull());
    expect(api.find('POST', form.collection)).toHaveLength(1);
    expect(api.find('POST', form.documents)).toHaveLength(2);
  });

  it('başka dosya seçilince eski uyarı nedeni kalkar ve yeni dosya aynı kayda gider', async () => {
    const user = userEvent.setup();
    const { api } = open(form.page, { [`POST ${form.collection}`]: newRecord, [`POST ${form.documents}`]: inTurn(reply(413), reply(201, { id: 'd1' })) });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel, pdf('buyuk.pdf'));
    await user.click(button(root, form.save));
    const dialog = await savedDialog();
    expect(await within(dialog).findByText('Dosya çok büyük.')).toBeInTheDocument();
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toBe('image/png,image/jpeg,image/webp,application/pdf');
    // Seçimden vazgeçmek eldeki dosyayı düşürmez.
    fireEvent.change(input, { target: { files: [] } });
    expect(within(dialog).getByText('buyuk.pdf')).toBeInTheDocument();
    await user.upload(input, pdf('kucuk.pdf'));
    expect(within(dialog).getByText('kucuk.pdf')).toBeInTheDocument();
    expect(within(dialog).queryByText('buyuk.pdf')).toBeNull();
    expect(within(dialog).queryByText('Dosya çok büyük.')).toBeNull();
    // Seçmek tek başına göndermez.
    expect(api.find('POST', form.documents)).toHaveLength(1);
    await user.click(button(dialog, 'Tekrar dene'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SAVED })).toBeNull());
    expect(api.find('POST', form.documents).map(sentFile)).toEqual(['buyuk.pdf', 'kucuk.pdf']);
    expect(api.find('POST', form.collection)).toHaveLength(1);
  });

  it('dosyasız kapatınca yeni istek gitmez; odak pencerede kalır, sonra açan düğmeye döner ve yeni kayıt açılabilir', async () => {
    const user = userEvent.setup();
    const { api } = open(form.page, { [`POST ${form.collection}`]: newRecord, [`POST ${form.documents}`]: reply(503) });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    await user.click(button(root, form.save));
    const dialog = await savedDialog();
    expect(await within(dialog).findByText(FAILED)).toBeInTheDocument();
    // Ekran okuyucu: başarısızlık ve nedeni duyurulur.
    expect(within(dialog).getAllByRole('alert').map((a) => a.textContent)).toEqual([FAILED, 'Sistem şu an bakımda ya da yoğun. Biraz sonra tekrar deneyin.']);
    await waitFor(() => expect(document.activeElement?.closest('[role="presentation"], [role="dialog"]')).toContainElement(dialog));
    await user.click(button(dialog, 'Tekrar dene'));
    await waitFor(() => expect(api.find('POST', form.documents)).toHaveLength(2));
    await waitFor(() => expect(button(dialog, 'Kapat')).toBeEnabled());
    // Düğme kapanıp açılırken odak sayfanın arkasına düşmez.
    await waitFor(() => expect(document.body).not.toHaveFocus());
    expect(document.activeElement!.contains(dialog) || dialog.contains(document.activeElement)).toBe(true);

    await user.click(button(dialog, 'Kapat'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: SAVED })).toBeNull());
    expect(api.find('POST', form.collection)).toHaveLength(1);
    expect(api.find('POST', form.documents)).toHaveLength(2);
    if (form.name === 'fatura') {
      // Fatura listesinde kaydedilen belge açılır.
      await waitFor(() => expect(screen.getByTestId('location').dataset.search).toContain('belge=new'));
      return;
    }
    await waitFor(() => expect(form.opener()).toHaveFocus());
    const again = await form.create(user);
    await user.click(button(again, form.save));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.find('POST', form.collection)).toHaveLength(2);
    expect(api.find('POST', form.documents)).toHaveLength(2);
  });

  it('kayıt geri çevrilirse dosya gitmez, form açık kalır ve düzeltilip yeniden kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = open(form.page, {
      [`POST ${form.collection}`]: inTurn(reply(409, { message: 'Bu dönem kapalı.' }), reply(201, { ...invoice(), id: 'new' })),
      [`POST ${form.documents}`]: reply(201, { id: 'd1' }),
    });
    const root = await form.create(user);
    await attach(user, root, form.fileLabel);
    await user.click(button(root, form.save));
    expect(await within(root).findByText('Bu dönem kapalı.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: SAVED })).toBeNull();
    expect(within(root).getByText('fis.pdf')).toBeInTheDocument();
    expect(api.find('POST', form.documents)).toHaveLength(0);
    expect(button(root, 'Vazgeç')).toBeEnabled();
    await user.click(button(root, form.save));
    await waitFor(() => expect(api.find('POST', form.documents)).toHaveLength(1));
    await waitFor(() => expect(root).not.toBeInTheDocument());
    expect(api.find('POST', form.collection)).toHaveLength(2);
  });

  it('düzenleme: çift tıkta tek değişiklik gider, kaydederken kapanmaz, dosya isteği olmaz ve liste yenilenir', async () => {
    const user = userEvent.setup();
    const record = held();
    const { api } = open(form.name === 'fatura' ? '/panel/finans/faturalar/old/duzenle' : form.page, { [`PATCH ${form.collection}/old`]: () => record.promise });
    const root = await form.edit(user);
    // Var olan kayıtta ekler kendi bölümünden yönetilir; kayıtla birlikte giden dosya alanı yoktur.
    expect(within(root).queryByLabelText(form.fileLabel)).toBeNull();
    type(root, form.name === 'fatura' ? /Belge no/ : /Tutar/, '4000');
    const refreshed = form.name === 'fatura' ? `${form.collection}/old` : form.collection;
    const listed = api.find('GET', refreshed).length;
    await user.dblClick(button(root, form.save));
    await waitFor(() => expect(button(root, 'Vazgeç')).toBeDisabled());
    await user.keyboard('{Escape}');
    expect(root).toBeInTheDocument();
    expect(button(root, form.save)).toBeDisabled();
    record.release({ ...invoice(), id: 'old' });
    await waitFor(() => expect(screen.queryByRole('button', { name: form.save })).toBeNull());
    expect(api.find('PATCH', `${form.collection}/old`)).toHaveLength(1);
    expect(api.calls.filter((c) => c.method === 'POST' && c.path.includes('documents'))).toHaveLength(0);
    await waitFor(() => expect(api.find('GET', refreshed).length).toBeGreaterThan(listed));
  });
});

describe('tam sayfa fatura', { timeout: 90_000 }, () => {
  const NEW = '/panel/finans/faturalar/yeni?tur=alis';
  const DOCS = '/finance/documents/INVOICE/new';
  const xml = {
    duplicate: false, incoming: { id: 'in1', businessId: BUSINESS_ID, currency: 'TRY', status: 'NEW', documentNo: 'F-1' }, party: { id: 'p1', name: 'Toptancı Ahmet' },
    draft: { currency: 'TRY', documentNo: 'F-1', documentDate: '2026-12-10', dueDate: null, supplierName: 'Toptancı Ahmet', supplierTaxId: null, isReturn: false, lines: [{ productName: 'Süt', quantity: 1, unit: 'adet', unitPrice: 1000, vatRate: 20, vatIncluded: false, discount: 0 }], expectedTotal: 1200, rounding: 0, discount: 0, warnings: [] },
  };
  const blocksLeaving = () => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it.each([
    ['işletme', { businessId: 'other' }],
    ['para birimi', { currency: 'USD' }],
  ] as const)('e-Fatura yanıtında %s uyuşmuyorsa formu doldurmaz', async (_, change) => {
    const { api } = open(NEW, {
      'POST /finance/e-belge/upload': reply(201, { ...xml, incoming: { ...xml.incoming, ...change } }),
    });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    fireEvent.change(await screen.findByLabelText('e-Fatura XML dosyası'), { target: { files: [new File(['<Invoice/>'], 'f.xml', { type: 'text/xml' })] } });
    expect(await screen.findByText(/Beklenmeyen yanıt/)).toBeVisible();
    expect(screen.queryByText(/1 kalem dolduruldu/)).toBeNull();
    expect(api.find('POST', '/finance/line-matches/resolve')).toHaveLength(0);
    expect(api.find('POST', '/finance/invoices')).toHaveLength(0);
    expect(api.find('POST', '/finance/e-belge/incoming/in1/link')).toHaveLength(0);
  });

  it('e-Fatura bağlantısı ve onaya gönderme bir kez olur; taslak kayıt tamamlanınca silinir, kapatınca belge açılır', async () => {
    const user = userEvent.setup();
    const record = held();
    const { api } = open(NEW, {
      'POST /finance/e-belge/upload': reply(201, xml),
      'POST /finance/line-matches/resolve': { lines: [] },
      'POST /finance/invoices': () => record.promise,
      'POST /finance/e-belge/incoming/in1/link': { ok: true },
      [`POST ${DOCS}`]: reply(503),
    });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    fireEvent.change(await screen.findByLabelText('e-Fatura XML dosyası'), { target: { files: [new File(['<Invoice/>'], 'f.xml', { type: 'text/xml' })] } });
    await screen.findByText(/1 kalem dolduruldu/);
    await attach(user, document.body, 'Fatura dosyası');
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toContain('in1'));
    expect(blocksLeaving()).toBe(true);
    await user.click(button(document.body, 'Kaydet ve onaya gönder'));
    // Yanıt gelmeden taslak silinmez: kayıt başarısız olursa yazılanlar kaybolmasın.
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    record.release(reply(201, invoice({ id: 'new' })));

    const dialog = await savedDialog();
    expect(await within(dialog).findByText(FAILED)).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(blocksLeaving()).toBe(false);
    for (const n of [2, 3]) {
      await user.click(button(dialog, 'Tekrar dene'));
      await waitFor(() => expect(api.find('POST', DOCS)).toHaveLength(n));
      await waitFor(() => expect(button(dialog, 'Kapat')).toBeEnabled());
    }
    await user.click(button(dialog, 'Kapat'));
    await waitFor(() => expect(screen.getByTestId('location').textContent! + screen.getByTestId('location').dataset.search).toContain('new'));
    expect(api.find('POST', '/finance/invoices')).toHaveLength(1);
    expect(api.find('POST', '/finance/invoices')[0].body).toMatchObject({ submit: true, documentNo: 'F-1' });
    expect(api.find('POST', '/finance/e-belge/incoming/in1/link').map((r) => r.body)).toEqual([{ invoiceId: 'new' }]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('e-Fatura bağlanamazsa kayıt başarısız sayılmaz, dosya yine gider', async () => {
    const user = userEvent.setup();
    const { api } = open(NEW, {
      'POST /finance/e-belge/upload': reply(201, xml),
      'POST /finance/line-matches/resolve': { lines: [] },
      'POST /finance/invoices': newRecord,
      'POST /finance/e-belge/incoming/in1/link': reply(500),
      [`POST ${DOCS}`]: reply(201, { id: 'd1' }),
    });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    fireEvent.change(await screen.findByLabelText('e-Fatura XML dosyası'), { target: { files: [new File(['<Invoice/>'], 'f.xml', { type: 'text/xml' })] } });
    await screen.findByText(/1 kalem dolduruldu/);
    await attach(user, document.body, 'Fatura dosyası');
    await user.click(button(document.body, 'Taslak kaydet'));
    await waitFor(() => expect(screen.getByTestId('location').textContent! + screen.getByTestId('location').dataset.search).toContain('new'));
    expect(api.find('POST', '/finance/invoices')).toHaveLength(1);
    expect(api.find('POST', '/finance/invoices')[0].body).toMatchObject({ submit: false });
    expect(api.find('POST', '/finance/e-belge/incoming/in1/link')).toHaveLength(1);
    expect(api.find('POST', DOCS)).toHaveLength(1);
  });

  it('kayıt geri çevrilirse taslak durur', async () => {
    const user = userEvent.setup();
    open(NEW, { 'POST /finance/invoices': reply(409, { message: 'Bu numara kullanılmış.' }) });
    await screen.findByRole('button', { name: 'Taslak kaydet' }, START);
    await fillInvoice(user, document.body);
    await user.click(button(document.body, 'Taslak kaydet'));
    expect(await screen.findByText('Bu numara kullanılmış.')).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).toContain('F-1');
    expect(blocksLeaving()).toBe(true);
  });

  // Belge yenilenince form yeniden kurulur; öbür listeler geç gelse de kaydedilen düzenleme açık kalmamalı.
  it.each([
    ['belge penceresinden', '/panel/finans/faturalar?belge=old', 'PENDING'],
    ['tam sayfada', '/panel/finans/faturalar/old/duzenle', 'APPROVED'],
  ])('%s düzenleme: listeler geç yenilense de kaydedince form kapanır', async (_, path, status) => {
    const user = userEvent.setup();
    const slow = held();
    let saved = false;
    // Yarım kalan yeni belge taslağı, başka bir belgeyi düzenleyip kaydedince silinmez.
    localStorage.setItem(DRAFT_KEY, 'yarım taslak');
    const after = () => invoice({ documentNo: 'B-2', status, updatedAt: '2026-12-11T09:00:00.000Z', can: { ...invoice().can, edit: status === 'PENDING' } });
    const { api } = open(path, {
      'GET /finance/invoices/old': () => (saved ? after() : invoice()),
      'GET /finance/tags': () => (saved ? slow.promise : { canManage: true, items: [] }),
      'PATCH /finance/invoices/old': () => {
        saved = true;
        return after();
      },
    });
    if (status === 'PENDING') await user.click(await screen.findByRole('button', { name: 'Düzenle' }, START));
    const submit = await screen.findByRole('button', { name: 'Kaydet ve onaya gönder' }, START);
    type(document.body, /Belge no/, 'B-2');
    const read = api.find('GET', '/finance/invoices/old').length;
    await user.click(submit);
    await waitFor(() => expect(api.find('GET', '/finance/invoices/old').length).toBeGreaterThan(read));
    slow.release({ canManage: true, items: [] });
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('duzenle'));
    expect(await screen.findByRole('dialog', { name: 'Gider faturası · B-2' })).toBeInTheDocument();
    expect(localStorage.getItem(DRAFT_KEY)).toBe('yarım taslak');
    expect(api.find('PATCH', '/finance/invoices/old')).toHaveLength(1);
  });
});
