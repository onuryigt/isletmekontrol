/** Faturayı siparişlere satır satır bağlama: docs/sozlesme/fatura-siparis-baglari.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { type InvoiceLinkOrder, type InvoiceLinks, linksBody, spread } from '../../../lib/invoiceLinks';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'STOCK_MANAGE'];
const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: true } } as MyAccess;
const invoice = {
  id: 'i1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PURCHASE', kindLabel: 'Alış faturası', status: 'PENDING', statusLabel: 'Onay bekliyor', isReturn: false,
  partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', partyName: 'Değirmen', documentNo: 'ABC-1', documentDate: '2027-03-02', dueDate: null, description: null, // i18n-ignore: test verisi
  paymentMethod: null, paymentMethodLabel: null, subtotal: 10000, vatTotal: 2000, grandTotal: 12000, paid: null, open: null, pendingPayments: 0, allocated: null, unallocated: null, dueState: 'NONE', dueStateLabel: '', daysLeft: null,
  lineCount: 1, documentCount: 0, tags: [], createdByName: 'Ayşe', createdAt: '2027-03-02T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null, can: {},
  lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
  updatedByName: null, updatedAt: '2027-03-02T09:05:00.000Z', documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: false,
  lines: [{ id: 'l1', productName: 'Un çuval', quantity: 13, unit: 'kg', unitPrice: 1000, discount: 0, otv: 0, vatRate: 20, vat: 2600, vatIncluded: false, total: 15600, base: 13000, tags: [] }], // i18n-ignore: test verisi
};
const order = (n: number, received: number, over = {}): InvoiceLinkOrder => ({
  id: `o${n}`, no: `S-0000${n}`, status: received ? 'RECEIVED' : 'ORDERED', orderDate: `2027-03-0${n}`, branch: { id: BRANCH_ID, name: 'Kadıköy' },
  lines: [{ id: `ol${n}`, productId: 'un', productName: 'Un', unit: 'kg', ordered: 6, received, linkedToOthers: 0, available: 6, unitPrice: 1000, ...over }],
});
const links = (over: Partial<InvoiceLinks> = {}): InvoiceLinks => ({
  invoice: { id: 'i1', documentNo: 'ABC-1', documentDate: '2027-03-02', status: 'PENDING', partyId: 'p1', partyName: 'Değirmen', branchId: BRANCH_ID },
  revision: 'none', wholeMatch: null, hasHiddenLinks: false, links: [],
  lines: [
    { id: 'l1', name: 'Un çuval', productId: 'un', productName: 'Un', quantity: 13, unit: 'kg', linkedQuantity: 0, remaining: 13, linkable: true }, // i18n-ignore: test verisi
    { id: 'l2', name: 'Nakliye', productId: null, productName: null, quantity: 1, unit: 'adet', linkedQuantity: 0, remaining: 1, linkable: false },
  ],
  orders: [order(1, 0), order(2, 6)],
  ...over,
});
const link = (orderLine: number, quantity: number, note: string | null = null) => ({ id: `k${orderLine}`, invoiceLineId: 'l1', orderId: `o${orderLine}`, orderLineId: `ol${orderLine}`, orderNo: `S-0000${orderLine}`, quantity, stockedQuantity: 0, priceDiffPermille: 25, note, linkedByName: 'Ayşe', linkedAt: '2027-03-02T09:00:00.000Z' });
const base = (): Record<string, Route> => ({
  ...signedInRoutes(access),
  'GET /finance/ledger/scope': {
    items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
    businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManageDefinitions: true }],
  },
  'GET /finance/invoices/i1': invoice,
  'GET /purchasing/meta': { acceptsInvoiceLinks: true },
  'GET /purchasing/invoices/i1/links': links(),
});
const show = async (routes: Record<string, Route> = {}) => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/finans/faturalar?belge=i1', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...base(), ...routes } });
  await user.click(await screen.findByRole('button', { name: 'Siparişe bağla' }));
  const box = await screen.findByRole('dialog', { name: 'ABC-1: siparişe bağla' });
  await within(box).findByText(/Değirmen/);
  return { user, api, box };
};
const qty = (box: HTMLElement, n: number) => within(box).getByRole('textbox', { name: `Un çuval, S-0000${n}: bağlanacak miktar` });

it('kalan miktar önce teslim alınan siparişe dağıtılır; sürümle birlikte bağların tamamı gider', async () => {
  const { user, api, box } = await show({ 'PUT /purchasing/invoices/i1/links': links() });
  expect(within(box).getByText(/stok kartına bağlı değil/)).toBeInTheDocument();
  expect(within(box).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  await user.click(within(box).getByRole('button', { name: 'Kalan miktarı siparişlere dağıt' }));
  expect(qty(box, 2)).toHaveValue('6');
  expect(qty(box, 1)).toHaveValue('6');
  expect(within(box).getByText('Faturada 13 kg, bağlanan 12 kg, kalan 1 kg')).toBeInTheDocument();
  await user.clear(qty(box, 1));
  await user.type(qty(box, 1), '4,5');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'ABC-1: siparişe bağla' })).not.toBeInTheDocument());
  const body = api.find('PUT', '/purchasing/invoices/i1/links')[0].body;
  expect(body.revision).toBe('none');
  expect(body).not.toHaveProperty('confirm');
  expect(body.links).toHaveLength(2);
  expect(body.links).toEqual(expect.arrayContaining([{ invoiceLineId: 'l1', orderLineId: 'ol2', quantity: 6 }, { invoiceLineId: 'l1', orderLineId: 'ol1', quantity: 4.5 }]));
});

it('fatura miktarı aşılırsa ya da yazı okunamazsa kaydedilemez', async () => {
  const { user, box } = await show();
  const save = within(box).getByRole('button', { name: 'Kaydet' });
  await user.type(qty(box, 1), '14');
  expect(within(box).getByText('Faturada 13 kg var, 14 kg yazdınız.')).toBeInTheDocument();
  expect(save).toBeDisabled();
  await user.clear(qty(box, 1));
  await user.type(qty(box, 1), 'iki');
  expect(within(box).getByText('Miktarı sayıyla yazın.')).toBeInTheDocument();
  expect(save).toBeDisabled();
});

it('fiyat farkında not istenir ve farklı kalem gösterilir', async () => {
  let first = true;
  const { user, api, box } = await show({
    'PUT /purchasing/invoices/i1/links': () => {
      if (!first) return links();
      first = false;
      return reply(400, { statusCode: 400, code: 'DIFF_NOTE_REQUIRED', message: 'Farkın nedenini yazın.', differences: [{ invoiceLineId: 'l1', orderLineId: 'ol2', priceDiffPermille: 125 }] }); // i18n-ignore: test verisi
    },
  });
  await user.type(qty(box, 2), '6');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByText('Un çuval · S-00002: Fatura fiyatı siparişten %12,5 yüksek.')).toBeInTheDocument();
  expect(within(box).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  await user.type(within(box).getByRole('textbox', { name: /^Not/ }), 'Zam geldi');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PUT', '/purchasing/invoices/i1/links')).toHaveLength(2));
  expect(api.find('PUT', '/purchasing/invoices/i1/links')[1].body.note).toBe('Zam geldi');
});

it('stok uyarısı ayrı onay ister; miktar değişince onay düşer', async () => {
  const { user, api, box } = await show({
    'GET /purchasing/invoices/i1/links': links({ revision: 'r1', links: [link(2, 6, 'Zam geldi')] }),
    'PUT /purchasing/invoices/i1/links': (req: { body: { confirm?: boolean } }) => (req.body.confirm ? links() : reply(409, { statusCode: 409, code: 'UNLINK_STOCK_WARNING', message: 'Mal ikinci kez girebilir.' })), // i18n-ignore: test verisi
  });
  // Eski not kaybolmasın: kaydetmek bütün bağların notunu yeniden yazar.
  expect(within(box).getByRole('textbox', { name: /^Not/ })).toHaveValue('Zam geldi');
  await user.clear(qty(box, 2));
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByText('Mal ikinci kez girebilir.')).toBeInTheDocument();
  await user.type(qty(box, 2), '2');
  expect(within(box).queryByRole('button', { name: 'Yine de kaydet' })).not.toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await user.click(await within(box).findByRole('button', { name: 'Yine de kaydet' }));
  await waitFor(() => expect(api.find('PUT', '/purchasing/invoices/i1/links')).toHaveLength(3));
  expect(api.find('PUT', '/purchasing/invoices/i1/links')[2].body).toEqual({ revision: 'r1', note: 'Zam geldi', confirm: true, links: [{ invoiceLineId: 'l1', orderLineId: 'ol2', quantity: 2 }] });
});

it('bağlar bu arada değiştiyse güncel hâli yüklenir', async () => {
  let current = links();
  const { user, box } = await show({
    'GET /purchasing/invoices/i1/links': () => current,
    'PUT /purchasing/invoices/i1/links': () => {
      current = links({ revision: 'r2', links: [link(1, 3)] });
      return reply(409, { statusCode: 409, message: 'Belge bu arada değişti.' }); // i18n-ignore: test verisi
    },
  });
  await user.type(qty(box, 2), '6');
  await user.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await user.click(await within(box).findByRole('button', { name: 'Güncel bağları yükle' }));
  await waitFor(() => expect(qty(box, 1)).toHaveValue('3'));
  expect(qty(box, 2)).toHaveValue('');
});

it('bütün olarak eşli fatura salt okunur; siparişe bağlantı verilir', async () => {
  const { box } = await show({ 'GET /purchasing/invoices/i1/links': links({ wholeMatch: { id: 'm1', orderId: 'o9', orderNo: 'S-00009' } }) });
  expect(within(box).getByRole('link', { name: 'Siparişi aç' })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=siparisler&siparis=o9');
  expect(within(box).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
  expect(qty(box, 1)).toBeDisabled();
});

it('eski sunucuda ve iade faturasında düğme yoktur', async () => {
  const at = async (routes: Record<string, Route>) => {
    const r = renderApp('/panel/finans/faturalar?belge=i1', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...base(), ...routes } });
    expect((await screen.findAllByText('Un çuval')).length).toBeGreaterThan(0);
    return r;
  };
  const old = await at({ 'GET /purchasing/meta': {} });
  await waitFor(() => expect(old.api.find('GET', '/purchasing/meta')).toHaveLength(1));
  expect(screen.queryByRole('button', { name: 'Siparişe bağla' })).not.toBeInTheDocument();
  old.unmount();
  const back = await at({ 'GET /finance/invoices/i1': { ...invoice, isReturn: true } });
  expect(back.api.find('GET', '/purchasing/meta')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Siparişe bağla' })).not.toBeInTheDocument();
});

it('dağıtma: birimi farklı satırı atlar, aynı siparişi iki kaleme fazla dağıtmaz', () => {
  const line = links().lines[0];
  const d = links({ lines: [{ ...line, quantity: 4 }, { ...line, id: 'l3', quantity: 5 }], orders: [order(1, 6, { unit: 'gr' }), order(2, 0)] });
  expect(linksBody(spread(d, {}))).toEqual([{ invoiceLineId: 'l1', orderLineId: 'ol2', quantity: 4 }, { invoiceLineId: 'l3', orderLineId: 'ol2', quantity: 2 }]);
});
