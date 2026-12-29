/**
 * cari2: belgeyi başka şubeye taşıma, belge PDF'i ve ödeme / tahsilatta
 * iskonto (oran ↔ tutar ↔ tahsil edilen).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { Invoice, InvoiceDetail } from '../../../lib/ledger';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { moveTargets } from './ledgerCommon';
import { closingOf, discountFromRate, rateFromDiscount, splitError, updateSplit } from './settlementDiscount';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const OTHER_BRANCH = '22222222-2222-4222-8222-222222222222';
const LEDGER_KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];

function ledgerAccess(model?: 'SINGLE'): MyAccess {
  const a = ownerAccess();
  return {
    ...a,
    ...(model ? { account: { ...a.account, businessModel: model } } : {}),
    permissions: { ...a.permissions, ...Object.fromEntries(LEDGER_KEYS.map((k) => [k, 'ACCOUNT'])) },
    modules: { FINANCE: true },
  } as MyAccess;
}

const branchScope = (id: string, name: string) => ({ branchId: id, branchName: name, businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true });
const scope = (two: boolean) => ({
  items: [branchScope(BRANCH_ID, 'Kadıköy'), ...(two ? [branchScope(OTHER_BRANCH, 'Moda')] : [])],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
});

const can = (over: Record<string, boolean> = {}) => ({ edit: true, submit: true, approve: true, reject: false, unapprove: false, cancel: false, delete: true, allocate: false, moveBranch: true, ...over });

const invoice = (over: Partial<Invoice> & Record<string, unknown> = {}): Invoice =>
  ({
    id: 'i1',
    businessId: BUSINESS_ID,
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    kind: 'DISPATCH',
    kindLabel: 'İrsaliye',
    status: 'DRAFT',
    statusLabel: 'Taslak',
    isReturn: false,
    partyType: 'CUSTOMER',
    partyTypeLabel: 'Müşteri işletme',
    partyId: 'p1',
    counterBranchId: null,
    partyName: 'Kurumsal Müşteri',
    documentNo: 'IRS-7',
    documentDate: '2026-12-10',
    dueDate: null,
    description: null,
    paymentMethod: null,
    paymentMethodLabel: null,
    subtotal: 0,
    vatTotal: 0,
    grandTotal: 0,
    paid: null,
    open: null,
    pendingPayments: 0,
    allocated: null,
    unallocated: null,
    dueState: 'NONE',
    dueStateLabel: '',
    daysLeft: null,
    lineCount: 1,
    documentCount: 0,
    tags: [],
    createdByName: 'Ayşe Yılmaz',
    createdAt: '2026-12-10T09:00:00.000Z',
    submittedByName: null,
    submittedAt: null,
    decidedByName: null,
    decidedAt: null,
    decisionReason: null,
    can: can(),
    ...over,
  }) as Invoice;

const detail = (over: Partial<InvoiceDetail> & Record<string, unknown> = {}): InvoiceDetail =>
  ({
    ...invoice(),
    lineDiscountTotal: 0,
    discount: 0,
    otvTotal: 0,
    shipping: 0,
    shippingVatRate: 20,
    shippingVat: 0,
    rounding: 0,
    vatBreakdown: [],
    expenseCategoryId: null,
    expenseCategoryName: null,
    partyArchived: false,
    partyPaymentTermDays: null,
    updatedByName: null,
    updatedAt: '2026-12-10T09:05:00.000Z',
    lines: [{ id: 'l1', productName: 'Simit', quantity: 40, unit: 'adet', unitPrice: 0, vatIncluded: false, vatRate: 0, vatGroupId: null, vatGroupName: null, gross: 0, discount: 0, net: 0, discountShare: 0, otv: 0, base: 0, vat: 0, total: 0, tags: [] }],
    documents: [],
    allocations: [],
    payments: [],
    expense: null,
    effects: ['İrsaliye cari bakiyeyi değiştirmez.'],
    effectsApplied: false,
    ...over,
  }) as InvoiceDetail;

const party = { id: 'p1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', name: 'Kurumsal Müşteri', isSupplier: true, isCustomer: true, tags: [], payable: 0, receivable: 100000, archived: false, canManage: true };
const baseRoutes = (access: MyAccess, two = true) => ({
  ...signedInRoutes(access),
  'GET /finance/ledger/scope': scope(two),
  'GET /finance/tags': { canManage: true, items: [] },
  'GET /finance/vat-groups': { canManage: true, items: [] },
  'GET /finance/parties': { items: [party], truncated: false, partialScope: false, cities: [], totals: { count: 1, payable: 0, receivable: 100000, overduePayable: 0, overdueReceivable: 0 }, canCreate: true },
  'GET /finance/invoices/summary': {
    today: '2026-12-13',
    dueSoonDays: 7,
    awaitingApproval: 0,
    counts: { draft: 1, pending: 0, approved: 0, rejected: 0, cancelled: 0 },
    payable: 0,
    receivable: 100000,
    overduePayable: { count: 0, amount: 0 },
    overdueReceivable: { count: 0, amount: 0 },
    soonPayable: { count: 0, amount: 0 },
    soonReceivable: { count: 0, amount: 0 },
  },
  'GET /finance/invoice-lines/price-hints': { items: [] },
  'GET /finance/invoice-lines/product-names': { items: [] },
  'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Pazarlama', builtIn: false, sortOrder: 1, archivedAt: null }] },
  'GET /finance/invoices': { today: '2026-12-13', items: [invoice()], truncated: false, totals: { count: 1, open: 0, byKind: [] }, canCreate: true, canApprove: true },
});

describe('iskonto hesapları', () => {
  it('oran, iskonto ve tahsil edilen tutar seçilen açık tutara göre birbirini günceller', () => {
    expect(discountFromRate(100000, 5)).toBe(5000);
    expect(rateFromDiscount(100000, 2500)).toBe(2.5);
    expect(updateSplit('rate', 5, 100000, { amount: null, discount: 0, rate: null })).toEqual({ rate: 5, discount: 5000, amount: 95000 });
    expect(updateSplit('discount', 2000, 100000, { amount: null, discount: 0, rate: null })).toEqual({ discount: 2000, amount: 98000, rate: 2 });
    expect(updateSplit('amount', 90000, 100000, { amount: null, discount: 0, rate: null })).toEqual({ amount: 90000, discount: 10000, rate: 10 });
    // Taban yoksa (fatura seçilmedi) alanlar bağımsızdır.
    expect(updateSplit('discount', 700, null, { amount: 5000, discount: 0, rate: null })).toEqual({ amount: 5000, discount: 700, rate: null });
    expect(closingOf({ grandTotal: 95000, settlementDiscount: 5000 })).toBe(100000);
  });

  it('doğrulama: seçilen açık tutarı aşan toplam ve tutarsız iskonto reddedilir', () => {
    expect(splitError({ amount: 95000, discount: 5000, selectedOpen: 100000 })).toBeNull();
    expect(splitError({ amount: 95000, discount: 10000, selectedOpen: 100000 })).toMatch(/açık tutarını aşamaz/);
    expect(splitError({ amount: null, discount: 100, selectedOpen: null })).toMatch(/Tahsil edilen/);
    expect(splitError({ amount: 1, discount: -1, selectedOpen: null })).toMatch(/eksi/);
  });

  it('taşıma hedefleri: aynı işletme, yazma yetkisi; şimdiki ve karşı şube hariç', () => {
    const b = (id: string, over: object = {}) => ({ id, name: id, businessId: BUSINESS_ID, businessName: 'x', canManage: true, canCreate: true, canApprove: true, canDelete: true, canView: true, canDefine: true, ...over });
    const list = [b('a'), b('b'), b('c'), b('d', { canCreate: false }), b('e', { businessId: 'other' })];
    expect(moveTargets(list, { branchId: 'a', businessId: BUSINESS_ID, counterBranchId: 'c' }).map((x) => x.id)).toEqual(['b']);
  });
});

describe('belge ayrıntısı: şubeye taşı ve PDF', () => {
  it('şube seçimi ve gerekçe ister; istek gövdesi doğru gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoices/i1': detail(),
        'POST /finance/invoices/i1/move-branch': (r: FakeRequest) => reply(200, detail({ branchId: OTHER_BRANCH, branchName: 'Moda', ...(r.body as object) })),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'İrsaliye · IRS-7' });
    expect(within(dialog).getByRole('button', { name: /PDF'ini indir/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Şubeye taşı' }));
    const move = await screen.findByRole('dialog', { name: 'Belge başka şubeye taşınsın mı?' });
    const confirm = within(move).getByRole('button', { name: 'Şubeye taşı' });
    // Tek hedef şube kendiliğinden seçilir; gerekçe yazılmadan düğme kapalı.
    expect(confirm).toBeDisabled();
    await user.type(within(move).getByLabelText(/Gerekçe/), 'Yanlış şubeye girilmiş');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/move-branch')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices/i1/move-branch')[0].body).toEqual({ branchId: OTHER_BRANCH, reason: 'Yanlış şubeye girilmiş' });
  });

  it('tek şubeli işletmede ve yetki / hedef yoksa düğme görünmez', async () => {
    renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess('SINGLE')), 'GET /finance/invoices/i1': detail() },
    });
    const dialog = await screen.findByRole('dialog', { name: 'İrsaliye · IRS-7' });
    await within(dialog).findByText('Simit');
    expect(within(dialog).queryByRole('button', { name: 'Şubeye taşı' })).not.toBeInTheDocument();
  });

  it('onaylı belgede taşıma düğmesi yok; iskontolu tahsilat ayrıntısı kapanan tutarı gösterir', async () => {
    renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoices/i1': detail({
          kind: 'COLLECTION',
          kindLabel: 'Tahsilat',
          documentNo: 'THS-1',
          status: 'APPROVED',
          statusLabel: 'Onaylandı',
          grandTotal: 95000,
          settlementDiscount: 5000,
          closingTotal: 100000,
          settlementDiscountCategoryName: 'İskonto',
          allocated: 100000,
          unallocated: 0,
          lines: [],
          can: can({ moveBranch: false, edit: false, delete: false, approve: false, submit: false, unapprove: true }),
        }),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Tahsilat · THS-1' });
    const totals = await within(dialog).findByRole('region', { name: 'Toplamlar' });
    expect(within(totals).getByText('Verilen iskonto')).toBeInTheDocument();
    expect(within(totals).getByText('Hesaptan kapanan')).toBeInTheDocument();
    expect(within(totals).getByText('İskonto gider kategorisi')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Şubeye taşı' })).not.toBeInTheDocument();
  });
});

describe('ödeme formu: iskonto', () => {
  it('oran yazılınca iskonto ve ödenen tutar hesaplanır; gövdeye iskonto gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/faturalar', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/ledger/meta': { paymentMethods: [{ key: 'CASH', label: 'Nakit' }] },
        'GET /finance/invoices': { today: '2026-12-13', items: [], truncated: false, totals: { count: 0, open: 0, byKind: [] }, canCreate: true, canApprove: true },
        'GET /finance/invoices/open': { total: 100000, items: [{ id: 'o1', documentNo: 'SF-1', documentDate: '2026-11-01', dueDate: null, branchName: 'Kadıköy', grandTotal: 100000, paid: 0, open: 100000, overdue: false }] },
        'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', kind: 'PAYMENT', kindLabel: 'Ödeme', lines: [], ...(r.body as object) })),
        'GET /finance/invoices/i9': detail({ id: 'i9', kind: 'PAYMENT', kindLabel: 'Ödeme', lines: [] }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Belge ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Kurumsal Müşteri' }));
    const match = await within(dialog).findByRole('group', { name: 'Fatura eşleme' });
    await user.type(within(match).getByLabelText('SF-1 faturasına ayrılan tutar'), '1000');
    await user.click(within(dialog).getByRole('checkbox', { name: /Alınan iskonto/ }));
    await user.type(within(dialog).getByLabelText(/İskonto oranı/), '5');
    expect(within(dialog).getByLabelText(/İskonto tutarı/)).toHaveValue('50');
    expect(within(dialog).getByLabelText(/Tutar \(ödenen\)/)).toHaveValue('950');
    expect(within(dialog).getByText(/hesaptan kapanan/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet ve onaya gönder' })).toBeDisabled();
    await user.click(within(dialog).getByRole('combobox', { name: /Ödeme şekli/ }));
    await user.click(await screen.findByRole('option', { name: 'Nakit' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet ve onaya gönder' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices')[0].body).toMatchObject({
      paymentMethod: 'CASH',
      kind: 'PAYMENT',
      amount: 95000,
      settlementDiscount: 5000,
      allocations: [{ invoiceId: 'o1', amount: 100000 }],
    });
  });
});

it.each(['PAYMENT', 'COLLECTION'] as const)('%s belgesinde kasadan nakit kaydedilemez, geçerli yöntem seçilmelidir', async kind => {
  const user = userEvent.setup();
  const old = detail({
    kind, kindLabel: kind === 'PAYMENT' ? 'Ödeme' : 'Tahsilat',
    partyType: kind === 'PAYMENT' ? 'SUPPLIER' : 'CUSTOMER',
    paymentMethod: 'CASH_REGISTER', paymentMethodLabel: 'Kasadan nakit',
    lines: [], grandTotal: 75000, subtotal: 75000,
  });
  const { api } = renderApp('/panel/finans/faturalar/i1/duzenle', {
    ...signedIn,
    routes: {
      ...baseRoutes(ledgerAccess()),
      'GET /finance/invoices/i1': old,
      'GET /finance/invoices/open': { total: 0, items: [] },
      'GET /finance/ledger/meta': { paymentMethods: [
        { key: 'CASH_REGISTER', label: 'Kasadan nakit' },
        { key: 'CARD', label: 'Kart' },
        { key: 'BANK_TRANSFER', label: '  ' },
        { key: 'INVALID', label: 'Geçersiz' },
      ] },
    },
  });
  const method = await screen.findByRole('combobox', { name: 'Ödeme şekli' });
  await waitFor(() => expect(method).not.toHaveAttribute('aria-disabled', 'true'));
  const save = screen.getByRole('button', { name: 'Taslak kaydet' });
  expect(save).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Kaydet ve onaya gönder' })).toBeDisabled();
  await user.click(method);
  expect((await screen.findAllByRole('option')).map(o => o.textContent)).toEqual(['Kart']);
  await user.click(screen.getByRole('option', { name: 'Kart' }));
  expect(save).toBeEnabled();
  expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(0);
});
