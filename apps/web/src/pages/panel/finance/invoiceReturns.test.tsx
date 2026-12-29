/** Asıl faturadan iade, açık sipariş uyarısı ve muhasebe işareti. docs/sozlesme/fatura-iadesi.md, muhasebeye-gecen-belge.md */
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { estimate, type Returnable } from '../../../lib/invoiceReturns';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'];
const access = { ...ownerAccess(), permissions: { ...ownerAccess().permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true, STOCK: false } } as MyAccess;
const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'i1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PURCHASE', kindLabel: 'Alış faturası', status: 'APPROVED', statusLabel: 'Onaylı', isReturn: false,
  partyType: 'SUPPLIER', partyTypeLabel: 'Tedarikçi', partyId: 'p1', partyName: 'Değirmen', documentNo: 'ABC-1', documentDate: '2026-01-02', dueDate: null, description: null, // i18n-ignore: test verisi
  paymentMethod: null, paymentMethodLabel: null, subtotal: 10000, vatTotal: 2000, grandTotal: 12000, paid: 0, open: 9000, pendingPayments: 0, allocated: null, unallocated: null, dueState: 'NONE', dueStateLabel: '', daysLeft: null,
  lineCount: 1, documentCount: 0, tags: [], createdByName: 'Ayşe', createdAt: '2026-01-02T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null, can: { return: true },
  lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
  updatedByName: null, updatedAt: '2026-01-02T09:05:00.000Z', documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: true,
  lines: [{ id: 'l1', productName: 'Un', quantity: 10, unit: 'kg', unitPrice: 1000, discount: 0, otv: 0, vatRate: 20, vat: 2000, vatIncluded: false, total: 12000, base: 10000, tags: [] }],
  returned: 3000, returnState: 'PARTIAL', returnLink: null, returnOf: null, openOrderWarning: null,
  returnSummary: { state: 'PARTIAL', returnedTotal: 3000, pendingTotal: 0, remainingTotal: 9000, returns: [{ id: 'r0', documentNo: 'IADE-0', documentDate: '2026-01-05', status: 'APPROVED', statusLabel: 'Onaylı', grandTotal: 3000, link: 'ORIGINAL' }] },
  accounting: { state: 'CHANGED', exportedAt: '2026-01-10T09:00:00.000Z', exportedByName: 'Ayşe', layout: 'GENEL', batchId: 'b1' },
  ...over,
});
const returnable = (over: Partial<Returnable> = {}): Returnable => ({
  invoiceId: 'i1', documentNo: 'ABC-1', documentDate: '2026-01-02', partyName: 'Değirmen', canReturn: true, blockedReason: null, state: 'PARTIAL', returnedTotal: 3000, pendingTotal: 0, remainingTotal: 9000, remainingShipping: 0, shippingVatRate: 20, returns: [],
  lines: [{ lineId: 'l1', productName: 'Un', unit: 'kg', quantity: 10, returnedQuantity: 2.5, pendingQuantity: 0, remainingQuantity: 7.5, remainingTotal: 9000 }],
  ...over,
});
const show = (routes: Record<string, Route> = {}, path = '/panel/finans/faturalar?belge=i1') => ({
  user: userEvent.setup(),
  ...renderApp(path, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/ledger/scope': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }], businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManageDefinitions: true }] },
      'GET /finance/invoices/i1': invoice(),
      'GET /finance/invoices/i1/returnable': returnable(),
      ...routes,
    },
  }),
});

it('kısmi iade: kalandan fazlası gönderilmez, görülen kalan tutarla birlikte gider ve açılan iade gösterilir', async () => {
  const { user, api } = show({ 'POST /finance/invoices/i1/returns': reply(201, { id: 'r1', duplicate: false }), 'GET /finance/invoices/r1': invoice({ id: 'r1', documentNo: 'IADE-1', isReturn: true, returnState: 'NONE', returnSummary: null, returnLink: 'ORIGINAL', returnOf: { id: 'i1', documentNo: 'ABC-1', documentDate: '2026-01-02' }, can: {} }) });
  await user.click(await screen.findByRole('button', { name: 'İade aç' }));
  const box = await screen.findByRole('dialog', { name: 'ABC-1: iade aç' });
  await user.type(await within(box).findByRole('textbox', { name: /İade faturası no/ }), 'IADE-1');
  await user.click(within(box).getByRole('radio', { name: 'Seçtiğim miktarlar' }));
  const qty = within(box).getByRole('textbox', { name: 'Un: iade miktarı' });
  await user.type(qty, '8');
  await user.click(within(box).getByRole('button', { name: 'Taslak kaydet' }));
  expect(await within(box).findByText(/en çok 7,5 kg/)).toBeInTheDocument();
  expect(api.find('POST', '/finance/invoices/i1/returns')).toHaveLength(0);
  await user.clear(qty);
  await user.type(qty, '2,5');
  expect(within(box).getByRole('status')).toHaveTextContent('30,00');
  await user.click(within(box).getByRole('button', { name: 'Taslak kaydet' }));
  expect(await screen.findByRole('dialog', { name: /IADE-1/ })).toBeInTheDocument();
  expect(api.find('POST', '/finance/invoices/i1/returns')[0].body).toMatchObject({ documentNo: 'IADE-1', submit: false, expectedTotal: 9000, lines: [{ lineId: 'l1', quantity: 2.5 }] });
  expect(api.find('POST', '/finance/invoices/i1/returns')[0].body).not.toHaveProperty('all');
  expect(screen.getByRole('link', { name: /ABC-1/ })).toBeInTheDocument();
});

it('kalan bu arada değiştiyse güncel kalan getirilir', async () => {
  const { user, api } = show({ 'POST /finance/invoices/i1/returns': reply(409, { statusCode: 409, code: 'RETURN_CHANGED', message: 'Kalan değişti.', remainingTotal: 6000 }) }); // i18n-ignore: test verisi
  await user.click(await screen.findByRole('button', { name: 'İade aç' }));
  const box = await screen.findByRole('dialog', { name: 'ABC-1: iade aç' });
  await user.type(await within(box).findByRole('textbox', { name: /İade faturası no/ }), 'IADE-1');
  await user.click(within(box).getByRole('button', { name: 'Onaya gönder' }));
  await user.click(await within(box).findByRole('button', { name: 'Güncel kalanı getir' }));
  expect(api.find('POST', '/finance/invoices/i1/returns')[0].body).toMatchObject({ all: true, submit: true });
  await waitFor(() => expect(api.find('GET', '/finance/invoices/i1/returnable').length).toBeGreaterThan(1));
});

it('bağlantı gidip gelince yazılanlar ve istek kimliği korunur: yeniden kaydetmek aynı iadeyi bulur', async () => {
  const { user, api } = show({ 'POST /finance/invoices/i1/returns': reply(502, { statusCode: 502, message: 'Yanıt yok' }) }); // i18n-ignore: test verisi
  await user.click(await screen.findByRole('button', { name: 'İade aç' }));
  const box = await screen.findByRole('dialog', { name: 'ABC-1: iade aç' });
  await user.type(await within(box).findByRole('textbox', { name: /İade faturası no/ }), 'IADE-1');
  await user.click(within(box).getByRole('button', { name: 'Taslak kaydet' }));
  await within(box).findByText(/Kayıt yapılmış olabilir/);
  const reads = api.find('GET', '/finance/invoices/i1').length;
  act(() => onlineManager.setOnline(false));
  act(() => onlineManager.setOnline(true));
  // Bağlantı olayı işlendi: arkadaki fatura yenilendi, form yenilenmedi.
  await waitFor(() => expect(api.find('GET', '/finance/invoices/i1').length).toBeGreaterThan(reads));
  expect(api.find('GET', '/finance/invoices/i1/returnable')).toHaveLength(1);
  expect(within(box).getByRole('textbox', { name: /İade faturası no/ })).toHaveValue('IADE-1');
  await user.click(within(box).getByRole('button', { name: 'Taslak kaydet' }));
  await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/returns')).toHaveLength(2));
  const ids = api.find('POST', '/finance/invoices/i1/returns').map((c) => (c.body as { clientRequestId: string }).clientRequestId);
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toBe(ids[0]);
});

it('iadeler, açık tutardan düşülen pay ve muhasebe durumu görünür; işaret gerekçeyle kalkar', async () => {
  const { user, api } = show({ 'POST /accounting/journal/unmark': { unmarked: 1 } });
  const box = await screen.findByRole('region', { name: 'İadeler' });
  expect(within(box).getByRole('link', { name: 'IADE-0' })).toBeInTheDocument();
  expect(screen.getByText(/Yeniden aktarılmalı/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Muhasebe işaretini kaldır' }));
  const ask = await screen.findByRole('dialog', { name: /Muhasebe işareti/ }).catch(() => screen.getAllByRole('dialog').at(-1)!);
  await user.type(within(ask).getByRole('textbox', { name: /Gerekçe/ }), 'Yanlış dosya'); // i18n-ignore: test verisi
  await user.click(within(ask).getByRole('button', { name: 'Muhasebe işaretini kaldır' }));
  await waitFor(() => expect(api.find('POST', '/accounting/journal/unmark')[0]?.body).toEqual({ businessId: BUSINESS_ID, invoiceIds: ['i1'], reason: 'Yanlış dosya' }));
});

it('teslim bekleyen sipariş varken onay ayrıca sorulur; eski sunucuya yeni alan gitmez', async () => {
  const waiting = invoice({ status: 'PENDING', can: { approve: true }, effectsApplied: false, returnSummary: null, accounting: null, openOrderWarning: { count: 1, orders: [{ id: 'o1', no: 'S-7', statusLabel: 'Sipariş verildi', supplier: { id: 'p1', name: 'Değirmen' }, orderDate: '2026-01-01', expectedDate: null, matchedBy: ['PRODUCT'], lines: [{ orderLineId: 'ol1', product: { id: 'un', name: 'Un' }, remaining: 10, unit: 'kg', entering: true }] }] } }); // i18n-ignore: test verisi
  const { user, api, unmount } = show({ 'GET /finance/invoices/i1': waiting, 'GET /finance/invoices/i1/price-deviations': { items: [], threshold: 10 }, 'POST /finance/invoices/i1/approve': waiting });
  await user.click(await screen.findByRole('button', { name: 'Onayla' }));
  const box = (await screen.findByText(/S-7/)).closest<HTMLElement>('[role=dialog]')!;
  expect(box).toHaveTextContent('Un: 10 kg bekliyor');
  await waitFor(() => expect(within(box).getByRole('button', { name: 'Onayla' })).toBeDisabled());
  await user.click(within(box).getByRole('checkbox', { name: /ayrı bir mal/ }));
  await waitFor(() => expect(within(box).getByRole('button', { name: 'Onayla' })).toBeEnabled());
  await user.click(within(box).getByRole('button', { name: 'Onayla' }));
  await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/approve')[0]?.body).toEqual({ confirmOpenOrder: true }));
  unmount();

  const old = show({ 'GET /finance/invoices/i1': { ...waiting, openOrderWarning: undefined }, 'GET /finance/invoices/i1/price-deviations': { items: [], threshold: 10 }, 'POST /finance/invoices/i1/approve': waiting });
  await old.user.click(await screen.findByRole('button', { name: 'Onayla' }));
  const ok = (await screen.findAllByRole('button', { name: 'Onayla' })).at(-1)!;
  await waitFor(() => expect(ok).toBeEnabled());
  await old.user.click(ok);
  await waitFor(() => expect(old.api.find('POST', '/finance/invoices/i1/approve')[0]?.body).toEqual({}));
});

it('anlaşmadan pahalı kalem onayda ayrıca sorulur; sunucunun sonradan bulduğu kalem de pencereye gelir', async () => {
  const line = { lineId: 'l1', productName: 'Un', supplierPriceId: 'sp1', unitNet: 2100, agreedUnitPrice: 2000, unit: 'kg', overPct: 5, overAmount: 1000, validFrom: '2026-01-01', validTo: null };
  let warnings: unknown[] = [];
  let asked = 0;
  const { user, api } = show({
    'GET /finance/invoices/i1': () => invoice({ status: 'PENDING', can: { approve: true }, effectsApplied: false, returnSummary: null, accounting: null, agreementWarnings: warnings }),
    'GET /finance/invoices/i1/price-deviations': { items: [], threshold: 10 },
    'POST /finance/invoices/i1/approve': () => {
      warnings = [line];
      return asked++ ? invoice({}) : reply(409, { statusCode: 409, code: 'AGREEMENT_PRICE_EXCEEDED', message: 'Anlaşmadan pahalı.', agreementWarnings: warnings }); // i18n-ignore: test verisi
    },
  });
  await user.click(await screen.findByRole('button', { name: 'Onayla' }));
  const box = (await screen.findByText('Belge onaylansın mı?')).closest<HTMLElement>('[role=dialog]')!;
  const approve = () => within(box).getByRole('button', { name: 'Onayla' });
  await waitFor(() => expect(approve()).toBeEnabled());
  await user.click(approve());
  const check = await within(box).findByRole('checkbox', { name: /Anlaşmadan pahalı/ });
  expect(box).toHaveTextContent('fazla tutar');
  expect(check).not.toBeChecked();
  expect(approve()).toBeDisabled();
  await user.click(check);
  await user.click(approve());
  await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/approve').map((c) => c.body)).toMatchObject([{ confirmAgreementPrice: false }, { confirmAgreementPrice: true }]));
});

it('sipariş listesi değişince ya da pencere yeniden açılınca "ayrı mal" onayı yeniden istenir', async () => {
  const order = (id: string, no: string) => ({ id, no, statusLabel: 'Sipariş verildi', supplier: { id: 'p1', name: 'Değirmen' }, orderDate: '2026-01-01', expectedDate: null, matchedBy: ['PRODUCT'], lines: null }); // i18n-ignore: test verisi
  let orders = [order('o1', 'S-7')];
  const { user } = show({
    'GET /finance/invoices/i1': () => invoice({ status: 'PENDING', can: { approve: true }, effectsApplied: false, returnSummary: null, accounting: null, openOrderWarning: { count: orders.length, orders } }),
    'GET /finance/invoices/i1/price-deviations': { items: [], threshold: 10 },
    'POST /finance/invoices/i1/approve': () => {
      orders = [order('o1', 'S-7'), order('o2', 'S-8')];
      return reply(409, { statusCode: 409, code: 'OPEN_ORDER', message: 'Bekleyen sipariş var.' }); // i18n-ignore: test verisi
    },
  });
  await user.click(await screen.findByRole('button', { name: 'Onayla' }));
  const box = (await screen.findByText(/S-7/)).closest<HTMLElement>('[role=dialog]')!;
  const check = () => within(box).getByRole('checkbox', { name: /ayrı bir mal/ });
  await user.click(check());
  await waitFor(() => expect(within(box).getByRole('button', { name: 'Onayla' })).toBeEnabled());
  await user.click(within(box).getByRole('button', { name: 'Onayla' }));
  await within(box).findByText(/S-8/);
  expect(check()).not.toBeChecked();
  expect(within(box).getByRole('button', { name: 'Onayla' })).toBeDisabled();
  await user.click(check());
  await user.click(within(box).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(screen.queryByText(/S-8/)).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Onayla' }));
  await screen.findByText(/S-8/);
  expect(screen.getByRole('checkbox', { name: /ayrı bir mal/ })).not.toBeChecked();
});

it('elle girilmiş iade asıl faturaya bağlanır; bulunamayan kalem elle seçilir', async () => {
  const back = invoice({ isReturn: true, documentNo: 'EL-1', documentDate: '2026-01-09', returnState: 'NONE', returnSummary: null, returnLink: 'UNLINKED', can: {}, lines: [{ ...invoice().lines[0], id: 'rl1', productName: 'Un çuval' }] }); // i18n-ignore: test verisi
  let n = 0;
  const { user, api } = show({
    'GET /finance/invoices/i1': back,
    'GET /finance/invoices': { today: '2026-01-10', items: [invoice({ id: 'a1', documentNo: 'ASIL-1' }), invoice({ id: 'a2', documentNo: 'IADE-9', isReturn: true })], truncated: false, totals: { count: 2, open: 0, byKind: [] }, canCreate: false, canApprove: true },
    'GET /finance/invoices/a1/returnable': returnable({ invoiceId: 'a1' }),
    'PUT /finance/invoices/i1/return-of': () => (n++ ? back : reply(409, { statusCode: 409, code: 'RETURN_LINE_NOT_FOUND', message: 'Un çuval bulunamadı.', returnLineId: 'rl1' })), // i18n-ignore: test verisi
  });
  await user.click(await screen.findByRole('button', { name: 'Asıl faturaya bağla' }));
  const box = await screen.findByRole('dialog', { name: 'Asıl faturaya bağla' });
  await user.click(await within(box).findByRole('combobox', { name: 'Asıl fatura' }));
  expect(await screen.findAllByRole('option')).toHaveLength(1);
  await user.click(screen.getByRole('option', { name: /ASIL-1/ }));
  await user.click(within(box).getByRole('button', { name: 'Bağla' }));
  await user.click(await within(box).findByRole('combobox', { name: 'Un çuval: asıl faturadaki kalem' }));
  await user.click(await screen.findByRole('option', { name: /^Un ·/ }));
  await user.click(within(box).getByRole('button', { name: 'Bağla' }));
  await waitFor(() => expect(api.find('PUT', '/finance/invoices/i1/return-of').map((c) => c.body)).toEqual([{ invoiceId: 'a1' }, { invoiceId: 'a1', lines: [{ returnLineId: 'rl1', lineId: 'l1' }] }]));
});

it('muhasebeye geçiş süzgeci yalnız sunucu bilince çıkar ve isteğe eklenir', async () => {
  const list = { today: '2026-01-10', items: [invoice()], truncated: false, totals: { count: 1, open: 0, byKind: [] }, canCreate: false, canApprove: false };
  const { user, api, unmount } = show({ 'GET /finance/invoices': { ...list, accountingExport: true } }, '/panel/finans/faturalar');
  await user.click(await screen.findByRole('combobox', { name: 'Muhasebeye geçiş' }));
  await user.click(await screen.findByRole('option', { name: 'Sonradan değişti' }));
  await waitFor(() => expect(api.find('GET', '/finance/invoices').some((c: FakeRequest) => c.query.get('accounting') === 'CHANGED')).toBe(true));
  unmount();
  show({ 'GET /finance/invoices': list }, '/panel/finans/faturalar');
  await screen.findAllByText('ABC-1', { exact: false });
  expect(screen.queryByRole('combobox', { name: 'Muhasebeye geçiş' })).not.toBeInTheDocument();
});

it('yaklaşık tutar kalan paya göre hesaplanır, kargoya KDV eklenir', () => {
  expect(estimate(returnable(), { l1: 2.5 }, 1000)).toBe(3000 + 1200);
});
