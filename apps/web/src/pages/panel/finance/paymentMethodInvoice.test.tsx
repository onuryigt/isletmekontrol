/** Cari belgelerde ödeme şekli: kasa hiç sunulmaz, para taşımayan fatura bu alandan ötürü engellenmez. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { InvoiceDetail } from '../../../lib/ledger';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './InvoiceFormPage';
import './InvoicesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const UNAVAILABLE = 'Ödeme şekli kullanılamıyor. Başka bir yöntem seçin.';
const NOT_LOADED = 'Liste yüklenemedi. Seçili ödeme şeklini kontrol edin.';
/** Sunucu kasayı ayıklar; burada yanlışlıkla gelse bile ekranın sunmadığı sınanır. */
const ledgerMeta = {
  paymentMethods: [
    { key: 'CASH_REGISTER', label: 'Kasadan nakit' },
    { key: 'CASH', label: 'Nakit (kasa dışı)' },
    { key: 'CARD', label: 'Kart' },
    { key: 'BANK_TRANSFER', label: 'Havale / EFT' },
  ],
};
const OFFERED = ['Nakit (kasa dışı)', 'Kart', 'Havale / EFT'];

/** Yanıtı test bırakana kadar bekletir. */
function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function ledgerAccess(): MyAccess {
  const a = ownerAccess();
  const keys = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const party = { id: 'p1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', name: 'Toptancı Ahmet', isSupplier: true, isCustomer: true, tags: [], payable: 0, receivable: 0, archived: false, canManage: true };
const can = { edit: true, submit: true, approve: false, reject: false, unapprove: false, cancel: false, delete: true, allocate: false };

const detail = (over: Partial<InvoiceDetail> & Record<string, unknown> = {}): InvoiceDetail =>
  ({
    id: 'i1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PAYMENT', kindLabel: 'Ödeme', status: 'PENDING', statusLabel: 'Onay bekliyor', isReturn: false,
    partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', counterBranchId: null, partyName: 'Toptancı Ahmet', documentNo: 'ODM-1', documentDate: '2026-12-10', dueDate: null, description: null,
    paymentMethod: 'CARD', paymentMethodLabel: 'Kart', subtotal: 75000, vatTotal: 0, grandTotal: 75000, paid: null, open: null, pendingPayments: 0, allocated: 0, unallocated: 75000, dueState: 'NONE', dueStateLabel: '',
    daysLeft: null, lineCount: 0, documentCount: 0, tags: [], createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null, can,
    lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
    updatedByName: null, updatedAt: '2026-12-10T09:05:00.000Z', lines: [], documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: false,
    ...over,
  }) as unknown as InvoiceDetail;

const purchase = detail({
  kind: 'PURCHASE', kindLabel: 'Gider faturası', documentNo: 'A-100', paymentMethod: null, paymentMethodLabel: null, subtotal: 100000, vatTotal: 20000, grandTotal: 120000, lineCount: 1,
  lines: [{ id: 'l1', productName: 'Süt', quantity: 100, unit: 'lt', unitPrice: 1000, vatIncluded: false, vatRate: 20, vatGroupId: null, vatGroupName: null, gross: 100000, discount: 0, net: 100000, discountShare: 0, otv: 0, base: 100000, vat: 20000, total: 120000, tags: [] }],
});

function open(path: string, meta: Route, more: Record<string, Route> = {}) {
  return renderApp(path, {
    ...signedIn,
    routes: {
      ...signedInRoutes(ledgerAccess()),
      'GET /finance/ledger/scope': {
        items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
        businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
      },
      'GET /finance/tags': { canManage: true, items: [] },
      'GET /finance/vat-groups': { canManage: true, items: [] },
      'GET /finance/parties': { items: [party], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
      'GET /finance/categories': { canManage: true, items: [] },
      'GET /finance/invoice-lines/price-hints': { items: [] },
      'GET /finance/invoice-lines/product-names': { items: [] },
      'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
      'GET /finance/invoices/open': { total: 0, items: [] },
      'GET /finance/ledger/meta': meta,
      ...more,
    },
  });
}

const method = (root: HTMLElement) => within(root).getByRole('combobox', { name: 'Ödeme şekli' });
const button = (root: HTMLElement, name: string) => within(root).getByRole('button', { name });
/** Açılan listede seçilebilen yöntemler. */
const offered = async () => (await screen.findAllByRole('option')).filter((o) => o.getAttribute('aria-disabled') !== 'true').map((o) => o.textContent);

async function paymentDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }));
  return screen.findByRole('dialog', { name: 'Belge ekle' });
}

describe('cari belgede ödeme şekli', { timeout: 60_000 }, () => {
  it('liste geç gelir: iki kayıt düğmesi de kapalı; kasa sunulmaz, seçilen yöntem ve tutar bir kez gider', async () => {
    const user = userEvent.setup();
    const list = held<typeof ledgerMeta>();
    const { api } = open('/panel/finans/faturalar', () => list.promise, {
      'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', ...(r.body as object) })),
      'GET /finance/invoices/i9': detail({ id: 'i9' }),
    });
    const dialog = await paymentDialog(user);
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
    await user.click(within(dialog).getByLabelText(/Tutar/));
    await user.paste('750');
    expect(method(dialog)).toHaveTextContent('Havale / EFT');
    expect(button(dialog, 'Taslak kaydet')).toBeDisabled();
    expect(button(dialog, 'Kaydet ve onaya gönder')).toBeDisabled();

    list.release(ledgerMeta);
    await waitFor(() => expect(button(dialog, 'Taslak kaydet')).toBeEnabled());
    expect(button(dialog, 'Kaydet ve onaya gönder')).toBeEnabled();
    await user.click(method(dialog));
    expect(await offered()).toEqual(OFFERED);
    await user.click(screen.getByRole('option', { name: 'Kart' }));
    await user.dblClick(button(dialog, 'Kaydet ve onaya gönder'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Belge ekle' })).toBeNull());
    const posts = api.find('POST', '/finance/invoices');
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ kind: 'PAYMENT', partyId: 'p1', amount: 75000, paymentMethod: 'CARD', submit: true });
  });

  it('kasa ile kayıtlı eski ödeme belgesi, başka yöntem seçilene kadar kaydedilmez', async () => {
    const user = userEvent.setup();
    const old = detail({ paymentMethod: 'CASH_REGISTER', paymentMethodLabel: 'Kasadan nakit' });
    const { api } = open('/panel/finans/faturalar/i1/duzenle', ledgerMeta, { 'GET /finance/invoices/i1': old, 'PATCH /finance/invoices/i1': detail() });
    expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
    const page = document.body;
    expect(method(page)).toHaveTextContent('Kasadan nakit');
    expect(button(page, 'Kaydet')).toBeDisabled();
    // Liste yanıtı yoldayken de sonra da kasa seçilebilir olmaz.
    await waitFor(() => expect(method(page)).not.toHaveAttribute('aria-disabled', 'true'));
    expect(button(page, 'Kaydet')).toBeDisabled();
    await user.click(method(page));
    expect(await offered()).toEqual(OFFERED);
    await user.click(screen.getByRole('option', { name: 'Havale / EFT' }));
    await user.click(button(page, 'Kaydet'));
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/invoices/i1')[0].body).toMatchObject({ amount: 75000, paymentMethod: 'BANK_TRANSFER' });
  });

  it('liste gelmez: seçim görünür, yeniden denenince yöntemler gelir', async () => {
    const user = userEvent.setup();
    let asked = 0;
    open('/panel/finans/faturalar', () => (++asked === 1 ? reply(500, { message: 'hata' }) : ledgerMeta));
    const dialog = await paymentDialog(user);
    expect(await within(dialog).findByText(NOT_LOADED)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Havale / EFT');
    await user.click(button(dialog, 'Tekrar dene'));
    await waitFor(() => expect(within(dialog).queryByText(NOT_LOADED)).toBeNull());
    await waitFor(() => expect(button(dialog, 'Taslak kaydet')).toBeEnabled());
    await user.click(method(dialog));
    expect(await offered()).toEqual(OFFERED);
  });

  it('para taşımayan fatura liste gelmese de kaydedilir ve ödeme şekli göndermez', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/finans/faturalar/i1/duzenle', () => held<typeof ledgerMeta>().promise, { 'GET /finance/invoices/i1': purchase, 'PATCH /finance/invoices/i1': purchase });
    const save = await screen.findByRole('button', { name: 'Kaydet' });
    expect(screen.queryByRole('combobox', { name: 'Ödeme şekli' })).toBeNull();
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    const body = api.find('PATCH', '/finance/invoices/i1')[0].body;
    expect(body.lines).toHaveLength(1);
    expect(body).not.toHaveProperty('paymentMethod');
    expect(body).not.toHaveProperty('amount');
  });

  it('belge türü değişince engel de değişir: ödeme beklerken kapalı, faturada açık', async () => {
    const user = userEvent.setup();
    open('/panel/finans/faturalar', () => held<typeof ledgerMeta>().promise);
    const dialog = await paymentDialog(user);
    const pick = async (name: RegExp) => {
      await user.click(within(dialog).getByRole('combobox', { name: 'Belge türü' }));
      await user.click(await screen.findByRole('option', { name }));
    };
    expect(button(dialog, 'Taslak kaydet')).toBeDisabled();
    await pick(/^Gelir faturası/);
    expect(within(dialog).queryByRole('combobox', { name: 'Ödeme şekli' })).toBeNull();
    expect(button(dialog, 'Taslak kaydet')).toBeEnabled();
    expect(button(dialog, 'Kaydet ve onaya gönder')).toBeEnabled();
    await pick(/^Tahsilat/);
    expect(method(dialog)).toHaveTextContent('Havale / EFT');
    expect(button(dialog, 'Taslak kaydet')).toBeDisabled();
  });
});
