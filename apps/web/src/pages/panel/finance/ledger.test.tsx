import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import { fmtMoney } from '../../../lib/format';
import {
  changeLabel,
  changePct,
  computeInvoice,
  type Invoice,
  type InvoiceDetail,
  invoicePath,
  lineGross,
  parseQty,
  type Party,
  partyPath,
  qtyInput,
  tagFitsKind,
  taxIdHint,
} from '../../../lib/ledger';
import { copyName } from '../../../lib/posOptionPages';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, gate, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { navFor } from '../PanelLayout';
import { unitPriceInput, unitPriceOf } from './InvoiceFormDialog';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const stockWarehouses = {
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }],
  items: [{ id: 'w-main', name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, branchName: 'Kadıköy', isSales: true, archived: false, stockedProducts: 1, canManage: true }],
};
const stockLookup = {
  items: [{ id: 'p-sut', name: 'Süt', code: 'STK-0002', barcodes: [], brand: null, categoryName: 'Süt ürünleri', unitId: 'u-adet', displayUnitId: null, family: 'PIECE', lastCost: 4500 }],
  units: [{ id: 'u-adet', name: 'Adet', abbreviation: 'adet', family: 'PIECE', ratio: 1 }],
};

const LEDGER_KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];

/** Hesap sahibi: modül açık, cari ve fatura izinlerinin hepsi var. */
function ledgerAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(LEDGER_KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

/** Yalnızca fatura giren kişi: onaylayamaz, silemez, tanım yönetemez. */
function creatorAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Şube Müdürü' }, permissions: { ...a.permissions, INVOICE_CREATE: 'BRANCH' }, modules: { FINANCE: true } } as MyAccess;
}

const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};

const tag = { id: 't1', name: 'Mutfak', color: 'green', direction: 'EXPENSE' as const, archived: false };

const party = (over: Partial<Party> = {}): Party => ({
  id: 'p1',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  name: 'Toptancı Ahmet',
  isSupplier: true,
  isCustomer: false,
  contactName: 'Ahmet Usta',
  phone: '0216 555 00 00',
  fax: null,
  email: null,
  address: null,
  city: 'İstanbul',
  taxOffice: 'Kadıköy',
  taxId: '4810058590',
  iban: null,
  paymentTermDays: 30,
  note: null,
  archived: false,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-01T09:00:00.000Z',
  tags: [tag],
  payable: 1250000,
  receivable: 0,
  overduePayable: 250000,
  overdueReceivable: 0,
  overdueCount: 1,
  lastDocumentDate: '2026-12-10',
  canManage: true,
  ...over,
});

const partyList = { items: [party()], truncated: false, partialScope: false, cities: ['İstanbul'], totals: { count: 1, payable: 1250000, receivable: 0, overduePayable: 250000, overdueReceivable: 0 }, canCreate: true };

const can = (over: Partial<Invoice['can']> = {}): Invoice['can'] => ({ edit: false, submit: false, approve: false, reject: false, unapprove: false, cancel: false, delete: false, allocate: false, ...over });

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'i1',
  businessId: BUSINESS_ID,
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  kind: 'PURCHASE',
  kindLabel: 'Gider faturası',
  status: 'PENDING',
  statusLabel: 'Onay bekliyor',
  isReturn: false,
  partyType: 'SUPPLIER',
  partyTypeLabel: 'Tedarikçi',
  partyId: 'p1',
  counterBranchId: null,
  partyName: 'Toptancı Ahmet',
  documentNo: 'A-100',
  documentDate: '2026-12-10',
  dueDate: '2026-12-20',
  description: null,
  paymentMethod: null,
  paymentMethodLabel: null,
  subtotal: 100000,
  vatTotal: 20000,
  grandTotal: 120000,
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
  submittedByName: 'Ayşe Yılmaz',
  submittedAt: '2026-12-10T09:05:00.000Z',
  decidedByName: null,
  decidedAt: null,
  decisionReason: null,
  can: can({ edit: true, approve: true, reject: true, delete: true }),
  ...over,
});

const detail = (over: Partial<InvoiceDetail> = {}): InvoiceDetail => ({
  ...invoice(),
  lineDiscountTotal: 0,
  discount: 0,
  otvTotal: 0,
  shipping: 0,
  shippingVatRate: 20,
  shippingVat: 0,
  rounding: 0,
  vatBreakdown: [{ rate: 20, base: 100000, vat: 20000 }],
  expenseCategoryId: null,
  expenseCategoryName: null,
  partyArchived: false,
  partyPaymentTermDays: 30,
  updatedByName: null,
  updatedAt: '2026-12-10T09:05:00.000Z',
  lines: [
    {
      id: 'l1', productName: 'Süt', quantity: 100, unit: 'lt', unitPrice: 1000, vatIncluded: false, vatRate: 20, vatGroupId: null, vatGroupName: null,
      gross: 100000, discount: 0, net: 100000, discountShare: 0, otv: 0, base: 100000, vat: 20000, total: 120000, tags: [],
    },
  ],
  documents: [],
  allocations: [],
  payments: [],
  expense: null,
  effects: ['Toptancı Ahmet carisine 1.200,00 TL borç yazılır.'],
  effectsApplied: false,
  ...over,
});

const invoiceList = (items: Invoice[]) => ({
  today: '2026-12-13',
  items,
  truncated: false,
  totals: { count: items.length, open: 0, byKind: [{ kind: 'PURCHASE', label: 'Gider faturası', count: items.length, amount: 120000, vat: 20000 }] },
  canCreate: true,
  canApprove: true,
});

const summary = {
  today: '2026-12-13',
  dueSoonDays: 7,
  awaitingApproval: 1,
  counts: { draft: 0, pending: 1, approved: 3, rejected: 0, cancelled: 0 },
  payable: 1250000,
  receivable: 400000,
  overduePayable: { count: 1, amount: 250000 },
  overdueReceivable: { count: 0, amount: 0 },
  soonPayable: { count: 2, amount: 300000 },
  soonReceivable: { count: 0, amount: 0 },
};

const vatGroups = {
  canManage: true,
  items: [
    { id: 'g20', businessId: BUSINESS_ID, name: 'Genel', rate: 20, sortOrder: 0, system: true, archived: false, usage: 4, canManage: true },
    { id: 'g1', businessId: BUSINESS_ID, name: 'Temel gıda', rate: 1, sortOrder: 2, system: true, archived: false, usage: 0, canManage: true },
  ],
};

const baseRoutes = (access: MyAccess) => ({
  ...signedInRoutes(access),
  'GET /finance/ledger/scope': scope,
  'GET /finance/tags': { canManage: true, items: [{ ...tag, businessId: BUSINESS_ID, directionLabel: 'Gider', usage: 3, canManage: true }] },
  'GET /finance/vat-groups': vatGroups,
  'GET /finance/parties': partyList,
  'GET /finance/invoices/summary': summary,
  'GET /finance/invoice-lines/price-hints': { items: [] },
  'GET /finance/invoice-lines/product-names': { items: [] },
  'GET /finance/categories': { canManage: true, items: [] },
});

describe('cari ve fatura yardımcıları', () => {
  it('fatura hesabı sunucudaki kurallarla aynı sonucu verir', () => {
    const c = computeInvoice([
      { quantity: 10, unitPrice: 2500, vatRate: 1 },
      { quantity: 2, unitPrice: 15000, vatRate: 20 },
      { quantity: 1.5, unitPrice: 9990, vatRate: 10 },
    ]);
    expect(c.lines.map((l) => l.vat)).toEqual([250, 6000, 1499]);
    expect(c).toMatchObject({ subtotal: 69985, vatTotal: 7749, grandTotal: 77734 });
    expect(c.vatBreakdown).toEqual([
      { rate: 20, base: 30000, vat: 6000 },
      { rate: 10, base: 14985, vat: 1499 },
      { rate: 1, base: 25000, vat: 250 },
    ]);
    // Fiyata KDV dahil satırda yazılan tutar korunur.
    expect(computeInvoice([{ quantity: 1, unitPrice: 10000, vatRate: 20, vatIncluded: true }]).lines[0]).toMatchObject({ net: 8333, vat: 1667, total: 10000 });
    // Satır iskontosu, fatura iskontosu, ÖTV, kargo ve yuvarlama farkı.
    const d = computeInvoice(
      [
        { quantity: 1, unitPrice: 10000, vatRate: 20, discount: 1000 },
        { quantity: 1, unitPrice: 3000, vatRate: 10, otv: 500 },
      ],
      { discount: 1200, shipping: 2000, shippingVatRate: 20, rounding: -3 },
    );
    expect(d.lines.map((l) => l.discountShare)).toEqual([900, 300]);
    expect(d).toMatchObject({ lineDiscountTotal: 1000, otvTotal: 500, shippingVat: 400, vatTotal: 2340, grandTotal: 15637 });
    // Tevkifat: 10.000 TL hizmet, %10 KDV, 5/10.
    expect(computeInvoice([{ quantity: 1, unitPrice: 1_000_000, vatRate: 10, withholdingRate: 5 }])).toMatchObject({ vatTotal: 100_000, withheldVat: 50_000, grandTotal: 1_050_000 });
    expect(computeInvoice([])).toMatchObject({ subtotal: 0, grandTotal: 0, vatBreakdown: [] });
  });

  it('miktar, birim fiyat ve yüzde değişimi kuruş hatası biriktirmez', () => {
    expect(lineGross(3, 3333)).toBe(9999);
    expect(lineGross(2.5, 1999)).toBe(4998);
    expect(lineGross(750, 1.25)).toBe(938);
    expect(unitPriceOf('33,33')).toBe(3333);
    expect(unitPriceOf('0,0125')).toBe(1.25);
    expect(unitPriceOf('1.250,5')).toBe(125050);
    expect(unitPriceOf('abc')).toBeNull();
    expect(unitPriceOf('')).toBeNull();
    expect(unitPriceInput(3333)).toBe('33,33');
    expect(unitPriceInput(1.25)).toBe('0,0125');
    expect(unitPriceInput(5000)).toBe('50');
    expect(parseQty('1,5')).toBe(1.5);
    expect(parseQty('0')).toBeNull();
    expect(parseQty('1,2345')).toBeNull();
    expect(qtyInput(2.5)).toBe('2,5');
    expect(changePct(1100, 1000)).toBe(10);
    expect(changePct(1000, null)).toBeNull();
    expect(changeLabel(20)).toBe('%20 arttı');
    expect(changeLabel(-5.5)).toBe('%5,5 düştü');
    expect(changeLabel(0)).toBe('Aynı fiyat');
    expect(changeLabel(null)).toBeNull();
  });

  it('vergi numarası biçimi, etiket yönü ve adresler', () => {
    expect(taxIdHint('')).toBeNull();
    expect(taxIdHint('481 005 8590')).toBeNull();
    expect(taxIdHint('10000000146')).toBeNull();
    expect(taxIdHint('12345')).toMatch(/10, TCKN 11/);
    expect(taxIdHint('48100585AB')).toMatch(/rakam/);
    expect(tagFitsKind({ direction: 'INCOME' }, 'SALES')).toBe(true);
    expect(tagFitsKind({ direction: 'INCOME' }, 'PURCHASE')).toBe(false);
    expect(tagFitsKind({ direction: 'EXPENSE' }, 'PAYMENT')).toBe(true);
    expect(tagFitsKind({ direction: 'EXPENSE' }, 'DISPATCH')).toBe(true);
    expect(tagFitsKind({ direction: 'BOTH' }, 'COLLECTION')).toBe(true);
    expect(partyPath('p1', 'ekstre')).toBe('/panel/finans/cariler/p1?sekme=ekstre');
    expect(invoicePath('i1')).toBe('/panel/finans/faturalar?belge=i1');
  });

  it('fatura bildirimi belgeyi açar; adres yalnızca belge kimliğinden kurulur', () => {
    expect(notificationTarget({ kind: 'FINANCE_INVOICE_PENDING', entityType: 'INVOICE', entityId: 'i1', link: 'https://ornek.com/x' }, 'panel')).toBe('/panel/finans/faturalar?belge=i1');
    expect(notificationTarget({ kind: 'FINANCE_INVOICE_REJECTED', entityType: 'OTHER', entityId: 'x' }, 'panel')).toBe('/panel/finans/faturalar');
    expect(notificationTarget({ kind: 'FINANCE_INVOICE_PENDING', entityType: 'INVOICE', entityId: 'i1' }, 'staff')).toBeNull();
  });
});

describe('cari ve fatura menüsü', () => {
  // "Cari ve fatura", Muhasebe grubunun alt başlığı.
  const group = (a: MyAccess) => {
    const items = navFor(a).groups.find((g) => g.id === 'muhasebe')?.items.filter((i) => i.section === 'Cari ve fatura') ?? [];
    return items.length ? { items } : undefined;
  };

  it('yalnızca fatura giren kişi menüyü görür; izni olmayan görmez', () => {
    expect(group(creatorAccess())?.items.map((i) => i.label)).toEqual(['Faturalar', 'Satış faturaları', 'Alış faturaları', 'Tedarikçiler', 'Müşteri işletmeler', 'Cari mutabakat', 'Fatura kalemleri', 'e-Belge', 'Fatura eşleşmeleri', 'Toplu fatura okuma', 'Etiketler', 'Anlaşmalı şirketler', 'Hediye kartları']);
    expect(group({ ...staffAccess(), modules: { FINANCE: true } } as MyAccess)).toBeUndefined();
  });

  it('modül kapalıyken menüde yoktur, sayfa modülün kapalı olduğunu söyler', async () => {
    // Sunucu, modül kapalıyken o modülün izinlerini erişim yanıtından çıkarır.
    const off = { ...ownerAccess(), modules: { FINANCE: false } } as MyAccess;
    expect(group(off)).toBeUndefined();
    renderApp('/panel/finans/faturalar', { ...signedIn, routes: signedInRoutes(off) });
    expect(await screen.findByText(/Gider ve kasa modülü bu hesapta kapalı/)).toBeInTheDocument();
  });
});

describe('cari kartlar', () => {
  it('tedarikçi listesi bakiyeyi gösterir; yeni kart gövdesi gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/tedarikciler', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess()), 'POST /finance/parties': (r: FakeRequest) => reply(201, party({ id: 'p2', ...(r.body as object) })) },
    });
    const table = await screen.findByRole('table', { name: 'Tedarikçiler' });
    expect(within(table).getByText('Toptancı Ahmet')).toBeInTheDocument();
    expect(within(table).getByText(fmtMoney(1250000))).toBeInTheDocument();
    expect(within(table).getByText('Mutfak')).toBeInTheDocument();
    expect(api.find('GET', '/finance/parties').some((c) => c.query.get('role') === 'SUPPLIER' && c.query.get('businessId') === BUSINESS_ID)).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Tedarikçi ekle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Firma adı/), 'Hal Sebze');
    await user.type(within(dialog).getByLabelText(/VKN ya da TCKN/), '123');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect((await within(dialog).findAllByText(/VKN 10, TCKN 11 hanedir/)).length).toBeGreaterThan(0);
    expect(api.find('POST', '/finance/parties')).toHaveLength(0);
    await user.clear(within(dialog).getByLabelText(/VKN ya da TCKN/));
    await user.type(within(dialog).getByLabelText(/VKN ya da TCKN/), '4810058590');
    await user.type(within(dialog).getByLabelText(/Vade \(gün\)/), '15');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/parties')).toHaveLength(1));
    expect(api.find('POST', '/finance/parties')[0].body).toMatchObject({ businessId: BUSINESS_ID, name: 'Hal Sebze', isSupplier: true, isCustomer: false, taxId: '4810058590', paymentTermDays: 15, phone: null, tagIds: [] });
  });

  it('arşivleme onay ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/tedarikciler', { ...signedIn, routes: { ...baseRoutes(ledgerAccess()), 'POST /finance/parties/p1/archive': party({ archived: true }) } });
    await user.click(await screen.findByRole('button', { name: 'Toptancı Ahmet kartını arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kart arşivlensin mi?' });
    expect(api.find('POST', '/finance/parties/p1/archive')).toHaveLength(0);
    expect(within(confirm).getByText(/Eski belgeleri ve bakiyesi silinmez/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', '/finance/parties/p1/archive')).toHaveLength(1));
  });

  it('cari sayfası: özet ve yürüyen bakiyeli ekstre', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/cariler/p1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/parties/p1': {
          ...party(),
          partialScope: false,
          today: '2026-12-13',
          counts: [],
          unapproved: { count: 1, amount: 120000 },
          lastPayment: { id: 'pay1', kind: 'PAYMENT', kindLabel: 'Ödeme', date: '2026-12-05', amount: 500000 },
          recurringCosts: [],
          directExpenses: { count: 0, amount: 0 },
        },
        'GET /finance/invoices': invoiceList([invoice()]),
        'GET /finance/parties/p1/statement': {
          party: { id: 'p1', name: 'Toptancı Ahmet', taxId: '4810058590', taxOffice: 'Kadıköy', isSupplier: true, isCustomer: false, businessName: 'Yılmaz Kafe' },
          side: 'PAYABLE',
          sideLabel: 'Tedarikçi hesabı',
          from: '2026-12-01',
          to: null,
          opening: 250000,
          debit: 1500000,
          credit: 500000,
          closing: 1250000,
          rows: [
            { id: 'i0', date: '2026-12-01', kind: 'PURCHASE', kindLabel: 'Gider faturası', isReturn: false, status: 'APPROVED', statusLabel: 'Onaylı', documentNo: 'A-090', dueDate: '2026-12-11', description: null, branchName: 'Kadıköy', debit: 1500000, credit: 0, balance: 1750000, counted: true },
            { id: 'pay1', date: '2026-12-05', kind: 'PAYMENT', kindLabel: 'Ödeme', isReturn: false, status: 'APPROVED', statusLabel: 'Onaylı', documentNo: 'ODM-1', dueDate: null, description: null, branchName: 'Kadıköy', debit: 0, credit: 500000, balance: 1250000, counted: true },
            { id: 'i1', date: '2026-12-10', kind: 'PURCHASE', kindLabel: 'Gider faturası', isReturn: false, status: 'PENDING', statusLabel: 'Onay bekliyor', documentNo: 'A-100', dueDate: '2026-12-20', description: null, branchName: 'Kadıköy', debit: 120000, credit: 0, balance: 1250000, counted: false },
          ],
          truncated: false,
          unapproved: { count: 1, amount: 120000 },
        },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Toptancı Ahmet' })).toBeInTheDocument();
    expect(await screen.findByText('Borcumuz')).toBeInTheDocument();
    expect(screen.getAllByText(fmtMoney(1250000)).length).toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(`${fmtMoney(120000).replace(/[.$]/g, '\\$&')}: bakiyeye girmedi`))).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Cari ekstre' }));
    const table = await screen.findByRole('table', { name: 'Cari ekstre' });
    expect(within(table).getByText('Devreden bakiye')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Gider faturası A-090 belgesini aç' })).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Ödeme ODM-1 belgesini aç' })).toBeInTheDocument();
    // Onay bekleyen belge ekstrede görünür ama bakiyeye girmez.
    expect(within(table).getByText(/bakiyeye girmedi/)).toBeInTheDocument();
    expect(within(table).getByLabelText('Kapanış bakiyesi')).toHaveTextContent(fmtMoney(1250000));
    expect(api.find('GET', '/finance/parties/p1/statement')[0].query.get('side')).toBe('PAYABLE');
    expect(screen.getByRole('button', { name: 'Yazdır' })).toBeInTheDocument();
  });
});

describe('faturalar', () => {
  it('onay kuyruğu: onay sorulur, onaylayınca istek gider', async () => {
    const user = userEvent.setup();
    let approved = false;
    const { api } = renderApp('/panel/finans/faturalar?durum=PENDING', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoices': () => invoiceList([approved ? invoice({ status: 'APPROVED', statusLabel: 'Onaylı' }) : invoice()]),
        'GET /finance/invoices/i1': () => (approved ? detail({ status: 'APPROVED', statusLabel: 'Onaylı', effectsApplied: true, can: can({ unapprove: true, cancel: true }) }) : detail()),
        'POST /finance/invoices/i1/approve': () => {
          approved = true;
          return detail({ status: 'APPROVED', statusLabel: 'Onaylı' });
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Faturalar' });
    expect(within(table).getByText('A-100')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Onay bekleyen (1)' })).toHaveAttribute('aria-selected', 'true');
    expect(api.find('GET', '/finance/invoices').some((c) => c.query.get('status') === 'PENDING')).toBe(true);
    expect(screen.getByText('Tedarikçilere borç')).toBeInTheDocument();
    expect(screen.getByText(/Vadesi geçen 1 fatura var/)).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Gider faturası A-100 belgesini aç' }));
    const dialog = await screen.findByRole('dialog', { name: 'Gider faturası · A-100' });
    expect(await within(dialog).findByText('Süt')).toBeInTheDocument();
    expect(within(dialog).getByText(/borç yazılır/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Onayla' }));
    const confirm = await screen.findByRole('dialog', { name: 'Belge onaylansın mı?' });
    expect(api.find('POST', '/finance/invoices/i1/approve')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/approve')).toHaveLength(1));
    expect(await within(dialog).findByRole('button', { name: 'Onayı kaldır' })).toBeInTheDocument();
  });

  it('onayı kaldırmak gerekçe ister', async () => {
    const user = userEvent.setup();
    const approvedDetail = detail({ status: 'APPROVED', statusLabel: 'Onaylı', effectsApplied: true, open: 120000, paid: 0, dueState: 'OPEN', dueStateLabel: 'Açık', can: can({ unapprove: true, cancel: true }) });
    const { api } = renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoices': invoiceList([invoice({ status: 'APPROVED', statusLabel: 'Onaylı' })]),
        'GET /finance/invoices/i1': approvedDetail,
        'POST /finance/invoices/i1/unapprove': { ...approvedDetail, status: 'DRAFT', statusLabel: 'Taslak' },
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Gider faturası · A-100' });
    await user.click(await within(dialog).findByRole('button', { name: 'Onayı kaldır' }));
    const confirm = await screen.findByRole('dialog', { name: 'Onay kaldırılsın mı?' });
    const go = within(confirm).getByRole('button', { name: 'Onayı kaldır' });
    expect(go).toBeDisabled();
    await user.type(within(confirm).getByLabelText(/Gerekçe/), 'Tutar yanlış girilmiş');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/unapprove')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices/i1/unapprove')[0].body).toEqual({ reason: 'Tutar yanlış girilmiş' });
  });

  it('yalnızca giren kişi onay ve silme düğmesi görmez; onaya gönderir', async () => {
    const user = userEvent.setup();
    const draft = detail({ status: 'DRAFT', statusLabel: 'Taslak', can: can({ edit: true, submit: true }) });
    const { api } = renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: {
        ...baseRoutes(creatorAccess()),
        'GET /finance/ledger/scope': { items: [{ ...scope.items[0], canView: false, canApprove: false, canDelete: false, canManage: false }], businesses: [{ ...scope.businesses[0], canManageDefinitions: false }] },
        'GET /finance/invoices': { ...invoiceList([invoice({ status: 'DRAFT', statusLabel: 'Taslak', can: can({ edit: true, submit: true }) })]), canApprove: false },
        'GET /finance/invoices/i1': draft,
        'POST /finance/invoices/i1/submit': { ...draft, status: 'PENDING', statusLabel: 'Onay bekliyor' },
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Gider faturası · A-100' });
    expect(await within(dialog).findByRole('button', { name: 'Onaya gönder' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Onayla' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Sil' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Onaya gönder' }));
    const confirm = await screen.findByRole('dialog', { name: 'Belge onaya gönderilsin mi?' });
    await user.click(within(confirm).getByRole('button', { name: 'Onaya gönder' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/submit')).toHaveLength(1));
  });

  it('tam sayfa belge: yanıt kaybolup sayfa kapanırsa geri yüklenen taslak aynı istek kimliğiyle gider', async () => {
    const user = userEvent.setup();
    const routes = {
      ...baseRoutes(ledgerAccess()),
      'GET /finance/ledger/meta': { paymentMethods: [{ key: 'BANK_TRANSFER', label: 'Havale' }] },
      'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak', ...(r.body as object) })),
      'GET /finance/invoices/i9': detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak' }),
    };
    const page = '/panel/finans/faturalar/yeni?tur=alis';
    const first = renderApp(page, { ...signedIn, routes: { ...routes, 'POST /finance/invoices': () => { throw new TypeError('Failed to fetch'); } } });
    await user.click(await screen.findByRole('combobox', { name: /Belge türü/ }));
    await user.click(await screen.findByRole('option', { name: 'Ödeme' }));
    await user.click(screen.getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
    await user.type(screen.getByLabelText(/^Tutar/), '55,5');
    await user.click(screen.getByRole('button', { name: 'Taslak kaydet' }));
    await waitFor(() => expect(first.api.find('POST', '/finance/invoices')).toHaveLength(1));
    await screen.findByText(/Kayıt yapılmış olabilir/);
    expect(first.api.find('POST', '/finance/invoices')[0].body).toMatchObject({ clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    first.unmount();

    const second = renderApp(page, { ...signedIn, routes });
    await user.click(await screen.findByRole('button', { name: 'Geri yükle' }));
    await user.click(screen.getByRole('button', { name: 'Taslak kaydet' }));
    await waitFor(() => expect(second.api.find('POST', '/finance/invoices')).toHaveLength(1));
    expect(second.api.find('POST', '/finance/invoices')[0].body).toEqual(first.api.find('POST', '/finance/invoices')[0].body);
  });


  it('yeni gider faturası: toplam anında hesaplanır, kalemler kuruş olarak gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/faturalar', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoices': invoiceList([]),
        'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak', ...(r.body as object) })),
        'GET /finance/invoices/i9': detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak' }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Belge ekle' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Belge ekle' });
    expect(within(dialog).getByText(/hiçbir bakiyeyi değiştirmez/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
    await user.type(within(dialog).getByLabelText(/Belge no/), 'A-200');
    const line = within(dialog).getByRole('group', { name: '1. kalem' });
    await user.type(within(line).getByLabelText(/Ürün ya da hizmet/), 'Süt');
    await user.clear(within(line).getByLabelText('Miktar'));
    await user.type(within(line).getByLabelText('Miktar'), '3');
    await user.type(within(line).getByLabelText('Birim fiyat'), '33,33');
    // 3 x 33,33 = 99,99; KDV %20 = 20,00; toplam 119,99
    await waitFor(() => expect(within(dialog).getByLabelText('Genel toplam')).toHaveTextContent(fmtMoney(11999)));
    await user.click(within(dialog).getByRole('button', { name: 'Taslak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    const body = api.find('POST', '/finance/invoices')[0].body;
    expect(body).toMatchObject({ branchId: BRANCH_ID, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: 'p1', documentNo: 'A-200', submit: false, discount: 0, shipping: 0, rounding: 0, isReturn: false });
    expect(body.lines).toEqual([{ productName: 'Süt', quantity: 3, unit: 'adet', unitPrice: 3333, vatRate: 20, vatGroupId: null, vatIncluded: false, discount: 0, otv: 0, withholdingCode: null, withholdingRate: null, exemptionCode: null, tagIds: [] }]);
    // Vade, tedarikçinin vade gününden önerilir.
    expect(body.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('tevkifat formda yazılır, ödenecek tutardan düşer; %0 kalemde yerine istisna kodu gelir', async () => {
    const user = userEvent.setup({ delay: null });
    const draft = detail({ status: 'DRAFT', statusLabel: 'Taslak', kind: 'SALES', kindLabel: 'Satış', partyType: 'CUSTOMER', can: can({ edit: true }) });
    const line0 = { ...draft.lines[0], withholdingCode: '604', withholdingRate: 5, withheld: 10000 };
    const free = { ...draft.lines[0], id: 'l2', productName: 'İstisnalı', quantity: 1, unitPrice: 1000, vatRate: 0, gross: 1000, net: 1000, base: 1000, vat: 0, total: 1000, exemptionCode: '350' };
    const { api } = renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess()), 'GET /finance/branch-settings': { items: [] }, 'GET /finance/invoices': invoiceList([draft]), 'GET /finance/invoices/i1': { ...draft, withheldVat: 10000, grandTotal: 111000, lines: [line0, free] }, 'PATCH /finance/invoices/i1': draft },
    });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const form = within(await screen.findByRole('dialog', { name: /düzenle/i }));
    // Etiketle arama her çizimden sonra bütün formu yeniden tarar (~2 sn); alanlar bir kez bulunur.
    const codeBox = form.getByLabelText('1. kalem tevkifat kodu');
    const exemption = form.getByLabelText('2. kalem istisna kodu');
    const due = form.getByLabelText('Ödenecek tutar');
    expect(codeBox).toHaveValue('604');
    expect(form.queryByLabelText('2. kalem tevkifat kodu')).toBeNull();
    expect(due).toHaveTextContent(fmtMoney(111000));

    const save = () => user.click(form.getByRole('button', { name: 'Taslak kaydet' }));
    const code = (v: string) => fireEvent.change(codeBox, { target: { value: v } });
    code('801');
    expect(due).toHaveTextContent(fmtMoney(101000));
    fireEvent.change(exemption, { target: { value: '351' } });
    code('624');
    await save();
    expect(form.getByText('1. kalem: tevkifat kodunu ve oranını birlikte yazın.')).toBeVisible();
    fireEvent.mouseDown(within(form.getByRole('group', { name: '1. kalem' })).getByRole('combobox', { name: 'Tevkifat oranı' }));
    fireEvent.click(await screen.findByRole('option', { name: '2/10' }));
    expect(due).toHaveTextContent(fmtMoney(117000));
    await save();
    await waitFor(() => expect(api.find('PATCH', '/finance/invoices/i1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/invoices/i1')[0].body.lines[0]).toMatchObject({ withholdingCode: '624', withholdingRate: 2, exemptionCode: null });
    expect(api.find('PATCH', '/finance/invoices/i1')[0].body.lines[1]).toMatchObject({ withholdingCode: null, withholdingRate: null, exemptionCode: '351' });
  });

  it('stok modülü açıksa alış faturası kalemleri stok kartına bağlanır (50. aşama)', async () => {
    const user = userEvent.setup({ delay: null });
    const a = ledgerAccess();
    const access = { ...a, permissions: { ...a.permissions, STOCK_VIEW: 'ACCOUNT', STOCK_ENTRY: 'ACCOUNT' }, modules: { ...(a.modules ?? {}), STOCK: true } } as MyAccess;
    const { api } = renderApp('/panel/finans/faturalar', {
      ...signedIn,
      routes: {
        ...baseRoutes(access),
        'GET /finance/invoices': invoiceList([]),
        'GET /stock/warehouses': stockWarehouses,
        'GET /stock/products/lookup': stockLookup,
        'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak', ...(r.body as object) })),
        'GET /finance/invoices/i9': detail({ id: 'i9', status: 'DRAFT', statusLabel: 'Taslak' }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Belge ekle' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Belge ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
    await user.click(within(dialog).getByLabelText(/Belge no/));
    await user.paste('A-201');
    await user.click(within(dialog).getByLabelText(/Stoğa giriş deposu/));
    await user.click(await screen.findByRole('option', { name: 'Ana depo' }));
    const line = within(dialog).getByRole('group', { name: '1. kalem' });
    await user.click(within(line).getByLabelText(/Ürün ya da hizmet/));
    await user.paste('Süt');
    await user.click(within(line).getByLabelText('Birim fiyat'));
    await user.paste('45');
    const picker = await within(line).findByLabelText('1. kalemin stok kartı');
    await user.click(picker);
    await user.paste('STK-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Süt'));
    await user.click(within(dialog).getByRole('button', { name: 'Taslak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    const body = api.find('POST', '/finance/invoices')[0].body;
    expect(body.stockWarehouseId).toBe('w-main');
    expect(body.lines[0]).toMatchObject({ productName: 'Süt', stockProductId: 'p-sut', stockUnitId: 'u-adet' });
  });

  it('ödeme belgesi açık faturalarla eşlenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/faturalar', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/ledger/meta': { paymentMethods: [{ key: 'BANK_TRANSFER', label: 'Havale' }] },
        'GET /finance/invoices': invoiceList([]),
        'GET /finance/invoices/open': {
          total: 320000,
          items: [
            { id: 'o1', documentNo: 'A-090', documentDate: '2026-11-01', dueDate: '2026-12-01', branchName: 'Kadıköy', grandTotal: 200000, paid: 0, open: 200000, overdue: true },
            { id: 'o2', documentNo: 'A-095', documentDate: '2026-11-20', dueDate: '2026-12-20', branchName: 'Kadıköy', grandTotal: 120000, paid: 0, open: 120000, overdue: false },
          ],
        },
        'POST /finance/invoices': (r: FakeRequest) => reply(201, detail({ id: 'i9', kind: 'PAYMENT', kindLabel: 'Ödeme', ...(r.body as object) })),
        'GET /finance/invoices/i9': detail({ id: 'i9', kind: 'PAYMENT', kindLabel: 'Ödeme', lines: [] }),
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Ödeme ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Belge ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: 'Toptancı Ahmet' }));
    await user.type(within(dialog).getByLabelText(/Tutar/), '2500');
    const match = await within(dialog).findByRole('group', { name: 'Fatura eşleme' });
    expect(await within(match).findByText(/A-090/)).toBeInTheDocument();
    await user.click(within(match).getByRole('button', { name: /Eski vadeden başlayarak dağıt/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet ve onaya gönder' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices')[0].body).toMatchObject({
      paymentMethod: 'BANK_TRANSFER',
      kind: 'PAYMENT',
      partyId: 'p1',
      amount: 250000,
      submit: true,
      allocations: [
        { invoiceId: 'o1', amount: 200000 },
        { invoiceId: 'o2', amount: 50000 },
      ],
    });
  });
});

describe('fatura kalemleri, etiketler ve KDV', () => {
  it('kalem listesi fiyat değişimini gösterir; ürün adı fiyat geçmişini açar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/fatura-kalemleri', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoice-lines': {
          items: [
            {
              id: 'l1', invoiceId: 'i1', documentNo: 'A-100', documentDate: '2026-12-10', kind: 'PURCHASE', kindLabel: 'Gider faturası', isReturn: false, partyId: 'p1', partyName: 'Toptancı Ahmet', branchName: 'Kadıköy',
              productName: 'Süt', quantity: 100, unit: 'lt', unitNet: 1200, vatRate: 20, base: 120000, vat: 24000, total: 144000, previousUnitNet: 1000, previousDate: '2026-11-10', changePct: 20, tags: [tag],
            },
          ],
          truncated: false,
          totals: { count: 1, base: 120000, vat: 24000, total: 144000 },
        },
        'GET /finance/invoice-lines/price-history': {
          productName: 'Süt',
          cheapest: 'Hal Sebze',
          suppliers: [
            { partyId: 'p1', partyName: 'Toptancı Ahmet', count: 2, lastPrice: 1200, lastDate: '2026-12-10', unit: 'lt', previousPrice: 1000, changePct: 20, minPrice: 1000, maxPrice: 1200, points: [{ date: '2026-12-10', unitNet: 1200, quantity: 100, unit: 'lt', invoiceId: 'i1', documentNo: 'A-100' }] },
            { partyId: 'p2', partyName: 'Hal Sebze', count: 1, lastPrice: 1100, lastDate: '2026-12-01', unit: 'lt', previousPrice: null, changePct: null, minPrice: 1100, maxPrice: 1100, points: [{ date: '2026-12-01', unitNet: 1100, quantity: 50, unit: 'lt', invoiceId: 'i5', documentNo: 'H-7' }] },
          ],
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Fatura kalemleri' });
    expect(within(table).getByText(/%20 arttı/)).toBeInTheDocument();
    expect(within(table).getByText('Mutfak')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Süt fiyat geçmişi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiyat geçmişi: Süt' });
    expect(await within(dialog).findByText(/en uygun fiyat: Hal Sebze/)).toBeInTheDocument();
    expect(within(dialog).getByRole('table', { name: 'Hal Sebze alışları' })).toBeInTheDocument();
    expect(api.find('GET', '/finance/invoice-lines/price-history')[0].query.get('productName')).toBe('Süt');
  });

  it('kalem listesi bugün dahil son 90 günle açılır; Excel ve CSV aynı süzgeçle iner', async () => {
    const user = userEvent.setup();
    const file = () => new Response('dosya', { headers: { 'Content-Disposition': 'attachment; filename="fatura-kalemleri.csv"' } });
    const { api } = renderApp('/panel/finans/fatura-kalemleri', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/invoice-lines': {
          items: [{ id: 'l1', invoiceId: 'i1', documentNo: 'A-100', documentDate: '2026-12-10', kind: 'PURCHASE', kindLabel: 'Gider faturası', isReturn: false, partyId: 'p1', partyName: 'Toptancı Ahmet', branchName: 'Kadıköy',
            productName: 'Süt', quantity: 1, unit: 'lt', unitNet: 1200, vatRate: 20, base: 1200, vat: 240, total: 1440, previousUnitNet: null, previousDate: null, changePct: null, tags: [] }],
          truncated: false,
          totals: { count: 1, base: 1200, vat: 240, total: 1440 },
        },
        'GET /finance/invoice-lines/export': file,
      },
    });
    await screen.findByRole('table', { name: 'Fatura kalemleri' });
    // Panelde "bugün" cihazın günüdür.
    const day = (back: number) => new Intl.DateTimeFormat('en-CA').format(new Date(Date.now() - back * 86_400_000));
    const range = { from: day(89), to: day(0) };
    const sent = (path: string) => api.find('GET', path).map((c) => ({ from: c.query.get('from'), to: c.query.get('to') }));
    expect(sent('/finance/invoice-lines')).toEqual([range]);
    expect(screen.getByLabelText('Başlangıç')).toHaveValue(range.from);
    expect(screen.getByLabelText('Bitiş')).toHaveValue(range.to);
    for (const [name, format] of [[/Excel/, 'xlsx'], [/CSV/, 'csv']] as const) {
      await user.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(api.find('GET', '/finance/invoice-lines/export').at(-1)?.query.get('format')).toBe(format));
    }
    expect(sent('/finance/invoice-lines/export')).toEqual([range, range]);
  });

  it('etiket eklenir; arşivleme onay ister', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/etiketler', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess()), 'POST /finance/tags': (r: FakeRequest) => reply(201, { id: 't2', ...(r.body as object) }), 'POST /finance/tags/t1/archive': { ...tag, archived: true } },
    });
    const table = await screen.findByRole('table', { name: 'Etiketler' });
    expect(within(table).getByText('Mutfak')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Etiket ekle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Etiket adı/), 'Bar');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/tags')).toHaveLength(1));
    expect(api.find('POST', '/finance/tags')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Bar', direction: 'BOTH', color: 'blue' });

    await user.click(await screen.findByRole('button', { name: 'Mutfak etiketini arşivle' }));
    const confirm = await screen.findByRole('dialog');
    expect(api.find('POST', '/finance/tags/t1/archive')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', '/finance/tags/t1/archive')).toHaveLength(1));
  });

  it('tevkif edilen KDV faturada ve KDV raporunda ayrı görünür', async () => {
    const base = detail();
    const view = renderApp('/panel/finans/faturalar?belge=i1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/branch-settings': { items: [] },
        'GET /finance/invoices': invoiceList([]),
        'GET /finance/invoices/i1': { ...base, withheldVat: 10000, grandTotal: 110000, lines: [{ ...base.lines[0], withholdingCode: '604', withholdingRate: 5, withheld: 10000 }] },
      },
    });
    const totals = within(await screen.findByRole('region', { name: 'Toplamlar' }));
    expect(totals.getByText('Tevkif edilen KDV')).toBeInTheDocument();
    expect(totals.getByText('Ödenecek tutar')).toBeInTheDocument();
    expect(totals.queryByText('Genel toplam')).toBeNull();
    expect(screen.getByText(/Tevkifat 5\/10 \(kod 604\)/)).toBeInTheDocument();
    view.unmount();

    const sum = { byRate: [{ rate: 20, base: 100000, vat: 20000 }], base: 100000, vat: 20000, total: 120000, withheld: 10000 };
    renderApp('/panel/finans/kdv-raporlari', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/branch-settings': { items: [] },
        'GET /finance/vat-report': { side: 'SUPPLIER', sideLabel: '', from: null, to: null, rates: [20], rows: [{ ...sum, partyId: 'p1', partyName: 'Toptancı Ahmet', taxId: null, taxOffice: null, invoiceCount: 1, returnCount: 0 }], byMonth: [{ ...sum, month: '2026-12' }], totals: { ...sum, invoiceCount: 1, returnCount: 0 }, truncated: false },
      },
    });
    const table = within(await screen.findByRole('table', { name: 'Tedarikçi KDV raporu' }));
    expect(table.getByRole('columnheader', { name: 'Tevkif edilen' })).toBeInTheDocument();
    expect(table.getAllByText(fmtMoney(10000))).toHaveLength(2);
    expect(screen.getByText(`${fmtMoney(10000)} tevkif edildi`)).toBeInTheDocument();
  });

  it('KDV raporu orana göre döküm verir; ürün KDV grubu eklenir', async () => {
    const user = userEvent.setup();
    const totals = { byRate: [{ rate: 20, base: 100000, vat: 20000 }, { rate: 1, base: 50000, vat: 500 }], base: 150000, vat: 20500, total: 170500 };
    const { api } = renderApp('/panel/finans/kdv-raporlari', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/branch-settings': { items: [] },
        'GET /finance/vat-report': {
          side: 'SUPPLIER',
          sideLabel: 'Tedarikçi KDV raporu',
          from: '2026-12-01',
          to: '2026-12-13',
          rates: [20, 1],
          rows: [{ ...totals, partyId: 'p1', partyName: 'Toptancı Ahmet', taxId: '4810058590', taxOffice: 'Kadıköy', invoiceCount: 2, returnCount: 0 }],
          byMonth: [{ ...totals, month: '2026-12' }],
          totals: { ...totals, invoiceCount: 2, returnCount: 0 },
          truncated: false,
        },
        'POST /finance/vat-groups': (r: FakeRequest) => reply(201, { id: 'g9', ...(r.body as object) }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Tedarikçi KDV raporu' });
    expect(within(table).getByText('Toptancı Ahmet')).toBeInTheDocument();
    expect(within(table).getAllByText(fmtMoney(20500)).length).toBeGreaterThan(0);
    expect(api.find('GET', '/finance/vat-report')[0].query.get('side')).toBe('SUPPLIER');
    expect(within(screen.getByRole('table', { name: 'Orana göre KDV' })).getByText(fmtMoney(500))).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Ürün KDV grupları' }));
    const groups = await screen.findByRole('table', { name: 'Ürün KDV grupları' });
    expect(within(groups).getByText('Temel gıda')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'KDV grubu ekle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Grup adı/), 'Alkollü içecek');
    await user.clear(within(dialog).getByLabelText(/KDV oranı/));
    await user.type(within(dialog).getByLabelText(/KDV oranı/), '20');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/vat-groups')).toHaveLength(1));
    expect(api.find('POST', '/finance/vat-groups')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Alkollü içecek', rate: 20 });

    // Kopya: oran kaynaktan gelir, sıra gönderilmez (sunucu sona ekler), kaynak değişmez.
    await user.click(await within(groups).findByRole('button', { name: 'Temel gıda grubunu kopyala' }));
    const copy = await screen.findByRole('dialog', { name: 'KDV grubunu kopyala' });
    expect(within(copy).getByLabelText(/Grup adı/)).toHaveValue('Temel gıda (kopya)');
    await user.click(within(copy).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/vat-groups')).toHaveLength(2));
    expect(api.find('POST', '/finance/vat-groups')[1].body).toEqual({ businessId: BUSINESS_ID, name: 'Temel gıda (kopya)', rate: 1 });
  });

  it('kopya adı 60 karaktere sığar, eki kesilmez ve arşivdekiler dahil var olan adla çakışmaz', async () => {
    const long = (n: number) => 'a'.repeat(n);
    for (const n of [52, 53, 59, 60]) {
      const name = copyName(long(n));
      expect(name).toHaveLength(60);
      expect(name.endsWith(' (kopya)')).toBe(true);
    }
    expect(copyName(long(60), [copyName(long(60))])).toBe(`${long(50)} (kopya 2)`);
    expect(copyName('Gıda', ['GIDA  (KOPYA)', 'Gıda (kopya 2)'])).toBe('Gıda (kopya 3)');

    const user = userEvent.setup();
    const source = vatGroups.items.find((g) => g.name === 'Temel gıda')!;
    const archived = { ...source, id: 'g-kopya', name: 'Temel gıda (kopya)', archived: true };
    const first = gate({ ...vatGroups, items: [...vatGroups.items, archived] });
    const second = gate({ ...vatGroups, items: [...vatGroups.items, archived, { ...source, id: 'g9', name: 'Temel gıda (kopya 2)' }] });
    let all = first;
    const { api } = renderApp('/panel/finans/kdv-raporlari?sekme=gruplar', { ...signedIn, routes: { ...baseRoutes(ledgerAccess()), 'GET /finance/vat-groups': (r: FakeRequest) => (r.query.get('includeArchived') === 'true' ? all.route() : vatGroups), 'POST /finance/vat-groups': (r: FakeRequest) => reply(201, { id: 'g9', ...(r.body as object) }) } });
    await user.click(await screen.findByRole('button', { name: 'Temel gıda grubunu kopyala' }));
    const copy = within(await screen.findByRole('dialog', { name: 'KDV grubunu kopyala' }));
    // Bütün adlar gelmeden kaydedilemez.
    expect(copy.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await act(async () => first.open());
    await waitFor(() => expect(copy.getByLabelText(/Grup adı/)).toHaveValue('Temel gıda (kopya 2)'));
    await user.click(copy.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/vat-groups')[0]?.body).toEqual({ businessId: BUSINESS_ID, name: 'Temel gıda (kopya 2)', rate: 1 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // İkinci kopya: eski liste elde dursa da yenisi gelmeden kaydedilemez.
    all = second;
    await user.click(await screen.findByRole('button', { name: 'Temel gıda grubunu kopyala' }));
    const again = within(await screen.findByRole('dialog', { name: 'KDV grubunu kopyala' }));
    expect(again.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await act(async () => second.open());
    await waitFor(() => expect(again.getByLabelText(/Grup adı/)).toHaveValue('Temel gıda (kopya 3)'));
    expect(again.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
  });

  it('raporu göremeyen kişi KDV sayfasında yalnızca grupları görür', async () => {
    renderApp('/panel/finans/kdv-raporlari', { ...signedIn, routes: baseRoutes(creatorAccess()) });
    expect(await screen.findByRole('table', { name: 'Ürün KDV grupları' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Tedarikçi KDV raporu' })).toBeNull();
  });
});

describe('gider ve kasa bağlantısı', () => {
  const branchSettings = {
    items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }],
  };
  const meta = { paymentMethods: [{ key: 'CASH', label: 'Nakit (kasa dışı)' }], lineKinds: [], denominations: [] };

  it('gider formu: tedarikçi kartına bağlanır ve etiket gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/giderler', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/branch-settings': branchSettings,
        'GET /finance/meta': meta,
        'GET /finance/expenses': { from: '2026-12-01', to: '2026-12-13', items: [], truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
        'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Mutfak gideri', builtIn: true, sortOrder: 0, archivedAt: null }] },
        'POST /finance/expenses': (r: FakeRequest) => reply(201, { id: 'e9', ...(r.body as object) }),
      },
    });
    await user.click((await screen.findAllByRole('button', { name: 'Gider ekle' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Gider ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: /Kategori/ }));
    await user.click(await screen.findByRole('option', { name: 'Mutfak gideri' }));
    await user.type(within(dialog).getByLabelText(/Tutar/), '100');
    await user.type(within(dialog).getByLabelText(/Tedarikçi/), 'toptancı ahmet');
    expect(await within(dialog).findByText('Tedarikçi kartına bağlı')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Etiketler' }));
    await user.click(await screen.findByRole('option', { name: 'Mutfak' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/expenses')).toHaveLength(1));
    expect(api.find('POST', '/finance/expenses')[0].body).toMatchObject({ amount: 10000, supplierId: 'p1', supplierName: 'toptancı ahmet', tagIds: ['t1'] });
  });

  it('rapor özeti toplam borç ve alacağı gösterir', async () => {
    renderApp('/panel/finans/raporlar', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess()), 'GET /finance/branch-settings': branchSettings, 'GET /finance/meta': meta },
    });
    const band = await screen.findByRole('group', { name: 'Cari durum' });
    expect(within(band).getByText('Tedarikçilere borç')).toBeInTheDocument();
    expect(within(band).getByText(fmtMoney(1250000))).toBeInTheDocument();
    expect(within(band).getByText(fmtMoney(400000))).toBeInTheDocument();
    expect(within(band).getByText(`${fmtMoney(250000)} gecikmiş`)).toBeInTheDocument();
  });
});

describe('POS cari hesabı (POS-5)', () => {
  it('müşteri kartında POS cari, eksi bakiye izni ve borç limiti gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/musteri-isletmeler', {
      ...signedIn,
      routes: { ...baseRoutes(ledgerAccess()), 'POST /finance/parties': (r: FakeRequest) => reply(201, party({ id: 'p3', ...(r.body as object) })) },
    });
    await user.click(await screen.findByRole('button', { name: 'Müşteri işletme ekle' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Firma adı/), 'Kaya Ltd.');
    await user.click(within(dialog).getByRole('checkbox', { name: 'POS cari hesabı (satış ekranında veresiye)' }));
    await user.type(within(dialog).getByLabelText(/Borç limiti/), '2000');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/parties')).toHaveLength(1));
    expect(api.find('POST', '/finance/parties')[0].body).toMatchObject({ name: 'Kaya Ltd.', isCustomer: true, posAccount: true, allowNegative: true, creditLimit: 200_000 });
  });
});

describe('k4-muhasebe B13: cari kartında vade hatırlatması', () => {
  it('müşteri kartında "hatırlatma gönderme" işaretlenir ve gönderim geçmişi görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/finans/cariler/p1', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/parties/p1': {
          ...party({ isSupplier: false, isCustomer: true, noDueReminder: false }),
          partialScope: false,
          today: '2026-12-13',
          counts: [],
          unapproved: { count: 0, amount: 0 },
          lastPayment: null,
          recurringCosts: [],
          directExpenses: { count: 0, amount: 0 },
        },
        'GET /finance/invoices': invoiceList([]),
        'PUT /finance/parties/p1/due-reminder': { id: 'p1', noDueReminder: true },
        'GET /finance/due-reminder-sends': {
          items: [{ id: 's1', partyId: 'p1', partyName: 'Toptancı Ahmet', kind: 'INSTALLMENT', dueDate: '2026-12-20', channel: 'EMAIL', recipient: 'ahmet@example.com', amount: 50000, status: 'SENT', error: null, createdAt: '2026-12-20T06:00:00Z', sentAt: '2026-12-20T06:00:01Z' }],
        },
      },
    });
    const flag = await screen.findByRole('switch', { name: 'Bu cariye vade hatırlatması gönderme' });
    expect(flag).not.toBeChecked();
    await user.click(flag);
    await waitFor(() => expect(api.find('PUT', '/finance/parties/p1/due-reminder')).toHaveLength(1));
    expect(api.find('PUT', '/finance/parties/p1/due-reminder')[0].body).toEqual({ noDueReminder: true });
    const table = await screen.findByRole('table', { name: 'Vade hatırlatması gönderim geçmişi' });
    expect(table).toHaveTextContent('ahmet@example.com');
    expect(api.find('GET', '/finance/due-reminder-sends')[0].query.get('partyId')).toBe('p1');
  });
});

describe('carinin aldığı ürünler', () => {
  const card = (pos?: object) => ({ ...party({ isCustomer: true }), partialScope: false, today: '2026-12-13', counts: [], unapproved: { count: 0, amount: 0 }, lastPayment: null, recurringCosts: [], directExpenses: { count: 0, amount: 0 }, ...(pos ? { pos } : {}) });
  const pos = { enabled: true, balance: -55_700, remainingLimit: null, overdue: false, overdueAmount: 0, lastEntryAt: null, entryCount: 3 };

  it('ürünler, ürünü bilinmeyen satış ve toplam; tarih değişince yeniden sorulur', async () => {
    const { api } = renderApp('/panel/finans/cariler/p1?sekme=urunler', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/parties/p1': card(pos),
        'GET /finance/parties/p1/pos-products': { total: 45_700, items: [{ kind: 'PRODUCT', menuItemId: 'm', name: 'Kebap', quantity: 1.5, amount: 45_000, lastPurchase: '2026-12-10' }, { kind: 'UNLISTED', menuItemId: null, name: null, quantity: null, amount: 700, lastPurchase: '2026-12-02' }] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Aldığı ürünler' });
    expect(within(table).getByRole('row', { name: /Kebap 1,5 ₺450,00/ })).toBeInTheDocument();
    expect(within(table).getByText('Ürünü kayıtlı olmayan satış')).toBeInTheDocument();
    expect(screen.getByText('Toplam ₺457,00')).toBeInTheDocument();
    expect(api.find('GET', '/finance/parties/p1/pos-products')).toHaveLength(1);
  });

  it('almayı bıraktığı ürünleri listenin üstünde yazar', async () => {
    renderApp('/panel/finans/cariler/p1?sekme=urunler', {
      ...signedIn,
      routes: {
        ...baseRoutes(ledgerAccess()),
        'GET /finance/parties/p1': card(pos),
        'GET /finance/parties/p1/pos-products': { total: 0, dropped: true, items: [] },
        'GET /finance/parties/p1/pos-products/dropped': { days: 180, items: [{ menuItemId: 'm', name: 'Kebap', days: 9, of: 10, lastPurchase: '2026-12-10', since: 4, monthly: 45_000 }] },
      },
    });
    const box = await screen.findByRole('region', { name: 'Almayı bıraktığı ürünler' });
    expect(box).toHaveTextContent('Kebap10 alışveriş gününün 9 gününde alıyordu, ayda yaklaşık ₺450,00. Son alış 10 Ara 2026; sonraki 4 alışveriş gününde almadı.');
  });

  it('satış ekranı hesabı olmayan caride sekme yoktur', async () => {
    renderApp('/panel/finans/cariler/p1', { ...signedIn, routes: { ...baseRoutes(ledgerAccess()), 'GET /finance/parties/p1': card({ ...pos, enabled: false, entryCount: 0 }) } });
    await screen.findByRole('tab', { name: 'Cari ekstre' });
    expect(screen.queryByRole('tab', { name: 'Aldığı ürünler' })).not.toBeInTheDocument();
  });
});
