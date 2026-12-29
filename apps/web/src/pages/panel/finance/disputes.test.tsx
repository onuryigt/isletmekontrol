/** Faturaya kalem seçerek itiraz, sonuçlandırma, ayrıntı ve şubenin ekstre itirazı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { notificationTarget } from '../../../components/NotificationBell';
import type { InvoiceDispute, InvoiceDisputes } from '../../../lib/partyRelations';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'];
function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, account: { ...a.account, businessModel: 'FRANCHISE' }, permissions: { ...a.permissions, ...Object.fromEntries(KEYS.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}
const scope = {
  items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canView: true, canCreate: true, canApprove: true, canDelete: true, canManage: true }],
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', canManageDefinitions: true }],
};
const invoice = {
  id: 'i1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', kind: 'PURCHASE', kindLabel: 'Alış faturası', status: 'APPROVED', statusLabel: 'Onaylı', isReturn: false,
  partyType: 'BRANCH', partyTypeLabel: 'Şube', partyId: null, counterBranchId: 'hq', partyName: 'Merkez', documentNo: 'UCR-1', documentDate: '2026-12-10', dueDate: null, description: null,
  paymentMethod: null, paymentMethodLabel: null, subtotal: 10000, vatTotal: 2000, grandTotal: 12000, paid: null, open: null, pendingPayments: 0, allocated: null, unallocated: null, dueState: 'NONE', dueStateLabel: '', daysLeft: null,
  lineCount: 2, documentCount: 0, tags: [], createdByName: 'Ayşe', createdAt: '2026-12-10T09:00:00.000Z', submittedByName: null, submittedAt: null, decidedByName: null, decidedAt: null, decisionReason: null, can: {},
  lineDiscountTotal: 0, discount: 0, otvTotal: 0, shipping: 0, shippingVatRate: 20, shippingVat: 0, rounding: 0, vatBreakdown: [], expenseCategoryId: null, expenseCategoryName: null, partyArchived: false, partyPaymentTermDays: null,
  updatedByName: null, updatedAt: '2026-12-10T09:05:00.000Z', lines: [], documents: [], allocations: [], payments: [], expense: null, effects: [], effectsApplied: true,
};
const reasons = [
  { code: 'MISSING_QUANTITY', label: 'Eksik geldi', needsNote: false, needsFile: false },
  { code: 'DAMAGED', label: 'Hasarlı geldi', needsNote: false, needsFile: true },
  { code: 'OTHER', label: 'Diğer', needsNote: true, needsFile: false },
];
const none: InvoiceDisputes = { items: [], open: null, canDispute: true, canResolve: false, acceptsLines: true, reasons };
const returnable = {
  invoiceId: 'i1', remainingTotal: 12000,
  lines: [
    { lineId: 'l1', productName: 'Un', unit: 'çuval', remainingQuantity: 4, remainingTotal: 8000 },
    { lineId: 'l2', productName: 'Pazarlama payı', unit: 'ay', remainingQuantity: 1, remainingTotal: 4000 },
    { lineId: 'l3', productName: 'İade edilmiş', unit: 'adet', remainingQuantity: 0, remainingTotal: 0 },
  ],
};
const dispute = (over: Partial<InvoiceDispute> = {}): InvoiceDispute => ({
  id: 'd1', invoiceId: 'i1', partyId: null, partyName: null, branchId: BRANCH_ID, raisedBy: 'US', raisedByLabel: 'Biz', reason: 'Hasarlı geldi', reasonCode: 'DAMAGED', reasonLabel: 'Hasarlı geldi', amount: 6000, status: 'OPEN', statusLabel: 'Açık',
  resolutionNote: null, resolvedAt: null, resolvedByName: null, createdByName: 'Müdür', createdAt: '2026-12-11T09:00:00.000Z', followUp: null,
  invoice: { documentNo: 'UCR-1', documentDate: '2026-12-10', kind: 'PURCHASE', kindLabel: 'Alış faturası', grandTotal: 12000, status: 'APPROVED' },
  lines: [{ lineId: 'l1', productName: 'Un', unit: 'çuval', quantity: 1, amount: 2000 }, { lineId: 'l2', productName: 'Pazarlama payı', unit: 'ay', quantity: null, amount: 4000 }],
  internal: true, counterInvoiceId: 'i2', settlement: null, settlementLabel: null, acceptedAmount: null, settlementInvoiceId: null, counterSettlementInvoiceId: null, evidenceMissing: false, files: [], messages: [], canResolve: true, canReply: true,
  ...over,
});
const base = (): Record<string, Route> => ({
  ...signedInRoutes(access()),
  'GET /finance/ledger/scope': scope,
  'GET /finance/tags': { canManage: true, items: [] },
  'GET /finance/vat-groups': { canManage: true, items: [] },
  'GET /finance/invoices/i1': invoice,
  'GET /finance/invoices/i1/returnable': returnable,
});
const openInvoice = (routes: Record<string, Route>) => renderApp('/panel/finans/faturalar?belge=i1', { ...signedIn, routes: { ...base(), ...routes } });
const openList = (d: InvoiceDispute, routes: Record<string, Route> = {}) =>
  renderApp('/panel/finans/mutabakat?sekme=itirazlar', { ...signedIn, routes: { ...base(), 'GET /finance/invoice-disputes': { items: [d], totals: { count: 1, amount: d.amount } }, ...routes } });

async function choose(dialog: HTMLElement, label: RegExp | string, option: string) {
  await userEvent.click(within(dialog).getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('faturaya kalem seçerek itiraz', () => {
  it('şube miktar ve tutar yazar; kalandan fazlası ve belirsiz miktar gitmez', async () => {
    const { api } = openInvoice({ 'GET /finance/invoices/i1/disputes': none, 'POST /finance/invoices/i1/disputes': dispute() });
    await userEvent.click(await screen.findByRole('button', { name: 'İtiraz ekle' }));
    const box = await screen.findByRole('dialog', { name: 'Faturaya itiraz' });
    expect(await within(box).findByRole('checkbox', { name: 'Un' })).toBeInTheDocument();
    expect(within(box).queryByRole('checkbox', { name: 'İade edilmiş' })).not.toBeInTheDocument();
    // Şubeler arası faturada itiraz eden hep alan şubedir.
    expect(within(box).queryByRole('combobox', { name: 'İtiraz eden' })).not.toBeInTheDocument();
    const save = within(box).getByRole('button', { name: 'Kaydet' });
    await userEvent.click(save);
    expect(within(box).getByText('İtiraz sebebini seçin.')).toBeInTheDocument();
    await choose(box, /Sebep/, 'Hasarlı geldi');
    expect(within(box).getByText(/fotoğraf ya da belge gerekir/)).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('checkbox', { name: 'Un' }));
    const qty = within(box).getByRole('textbox', { name: 'Un: itiraz edilen miktar' });
    await userEvent.type(qty, '5');
    await userEvent.click(save);
    expect(within(box).getByText(/Un: en çok 4 çuval/)).toBeInTheDocument();
    await userEvent.clear(qty);
    await userEvent.type(qty, '1.500');
    await userEvent.click(save);
    expect(within(box).getByText('1500 ya da 1,500 yazın.')).toBeInTheDocument();
    await userEvent.clear(qty);
    await userEvent.type(qty, '1,5');
    await userEvent.click(within(box).getByRole('checkbox', { name: 'Pazarlama payı' }));
    await userEvent.click(within(box).getAllByRole('combobox', { name: 'Neye itiraz' })[1]);
    await userEvent.click(await screen.findByRole('option', { name: 'Tutar' }));
    await userEvent.type(within(box).getByRole('textbox', { name: 'Pazarlama payı: itiraz edilen tutar' }), '12,50');
    expect(within(box).getByText(/yaklaşık ₺42,50/)).toBeInTheDocument();
    expect(api.find('POST', '/finance/invoices/i1/disputes')).toHaveLength(0);
    await userEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/disputes')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices/i1/disputes')[0].body).toEqual({ raisedBy: 'US', reasonCode: 'DAMAGED', lines: [{ lineId: 'l1', quantity: 1.5 }, { lineId: 'l2', amount: 1250 }] });
  });

  it('eski sunucuda şubeler arası faturada bölüm yok; cari faturasında yalnız gerekçe ve tutar', async () => {
    const old = { items: [], open: null, canDispute: true, canResolve: true };
    const first = openInvoice({ 'GET /finance/invoices/i1/disputes': old });
    await waitFor(() => expect(first.api.find('GET', '/finance/invoices/i1/disputes')).toHaveLength(1));
    expect(screen.queryByText('Bu faturaya itiraz kaydedilmemiş.')).not.toBeInTheDocument();
    first.unmount();
    const { api } = openInvoice({ 'GET /finance/invoices/i1': { ...invoice, partyType: 'SUPPLIER', partyId: 'p1' }, 'GET /finance/invoices/i1/disputes': old, 'POST /finance/invoices/i1/disputes': dispute() });
    await userEvent.click(await screen.findByRole('button', { name: 'İtiraz ekle' }));
    const box = await screen.findByRole('dialog', { name: 'Faturaya itiraz' });
    expect(within(box).queryByRole('combobox', { name: /Sebep/ })).not.toBeInTheDocument();
    await userEvent.type(within(box).getByRole('textbox', { name: /Gerekçe/ }), 'Eksik teslim');
    await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoices/i1/disputes')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoices/i1/disputes')[0].body).toEqual({ raisedBy: 'PARTY', reason: 'Eksik teslim', amount: 12000 });
  });
});

describe('itirazı sonuçlandırma', () => {
  it('merkez bir kısmını kabul eder; kanıt eksikken kabul kapalı', async () => {
    const { api, unmount } = openList(dispute(), { 'POST /finance/invoice-disputes/d1/resolve': dispute({ status: 'ACCEPTED' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'UCR-1 itirazını sonuçlandır' }));
    let box = await screen.findByRole('dialog', { name: 'İtirazı sonuçlandır' });
    await userEvent.click(within(box).getByRole('combobox', { name: 'Açılacak belge' }));
    expect(screen.queryByRole('option', { name: 'İade faturası' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Fark faturası' }));
    await userEvent.click(within(box).getByRole('checkbox', { name: 'Un' }));
    const amount = within(box).getByRole('textbox', { name: 'Pazarlama payı: kabul edilen tutar' });
    await userEvent.type(within(box).getByRole('textbox', { name: /Çözüm notu/ }), 'Yarısı');
    await userEvent.clear(amount);
    await userEvent.type(amount, '50');
    await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
    expect(within(box).getByText(/0 ile ₺40,00 arasında/)).toBeInTheDocument();
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoice-disputes/d1/resolve')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoice-disputes/d1/resolve')[0].body).toEqual({ outcome: 'ACCEPTED', note: 'Yarısı', settlement: 'PRICE_DIFFERENCE', lines: [{ lineId: 'l2', amount: 2000 }] });
    unmount();

    openList(dispute({ evidenceMissing: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'UCR-1 itirazını sonuçlandır' }));
    box = await screen.findByRole('dialog', { name: 'İtirazı sonuçlandır' });
    await userEvent.type(within(box).getByRole('textbox', { name: /Çözüm notu/ }), 'Olmaz');
    expect(within(box).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await choose(box, 'Sonuç', 'Reddedildi');
    expect(within(box).getByRole('button', { name: 'Kaydet' })).toBeEnabled();
  });

  it('tedarikçide iade taslağı belge numarası ister; yetkisi olmayan düğmeyi görmez', async () => {
    const d = dispute({ internal: false, partyId: 'p1', partyName: 'Toptancı', lines: [{ lineId: 'l1', productName: 'Un', unit: 'çuval', quantity: 1, amount: 2000 }], amount: 2000 });
    const { api, unmount } = openList(d, { 'POST /finance/invoice-disputes/d1/resolve': d });
    await userEvent.click(await screen.findByRole('button', { name: 'UCR-1 itirazını sonuçlandır' }));
    const box = await screen.findByRole('dialog', { name: 'İtirazı sonuçlandır' });
    await choose(box, 'Açılacak belge', 'İade faturası');
    await userEvent.type(within(box).getByRole('textbox', { name: /Çözüm notu/ }), 'Geri aldılar');
    await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
    expect(within(box).getByText('Belge numarasını yazın.')).toBeInTheDocument();
    await userEvent.type(within(box).getByRole('textbox', { name: /Belge no/ }), 'IA-1');
    await userEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoice-disputes/d1/resolve')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoice-disputes/d1/resolve')[0].body).toEqual({ outcome: 'ACCEPTED', note: 'Geri aldılar', settlement: 'RETURN', lines: [{ lineId: 'l1', amount: 2000 }], documentNo: 'IA-1' });
    unmount();
    openList(dispute({ canResolve: false }));
    expect(await screen.findByRole('button', { name: 'UCR-1 itirazının ayrıntısı' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'UCR-1 itirazını sonuçlandır' })).not.toBeInTheDocument();
  });

  it('ayrıntıda kanıt eklenir, mesaj yazılır; kapanınca yalnız sonuç görünür', async () => {
    const { api, unmount } = openList(dispute({ evidenceMissing: true, messages: [{ id: 'm1', side: 'RAISER', body: 'Çuval yırtıktı', byName: 'Müdür', createdAt: '2026-12-11T10:00:00.000Z' }] }), {
      'POST /finance/invoice-disputes/d1/files': reply(201, {}),
      'POST /finance/invoice-disputes/d1/messages': dispute(),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'UCR-1 itirazının ayrıntısı' }));
    const box = await screen.findByRole('dialog', { name: 'UCR-1 itirazı' });
    expect(within(box).getByText('Çuval yırtıktı')).toBeInTheDocument();
    await userEvent.upload(within(box).getByLabelText('Kanıt dosyası'), new File(['x'], 'cuval.png', { type: 'image/png' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoice-disputes/d1/files')).toHaveLength(1));
    expect((api.find('POST', '/finance/invoice-disputes/d1/files')[0].body as FormData).get('file')).toBeInstanceOf(File);
    await userEvent.type(within(box).getByRole('textbox', { name: 'Mesaj' }), 'Fotoğraf eklendi');
    await userEvent.click(within(box).getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(api.find('POST', '/finance/invoice-disputes/d1/messages')).toHaveLength(1));
    expect(api.find('POST', '/finance/invoice-disputes/d1/messages')[0].body).toEqual({ body: 'Fotoğraf eklendi' });
    unmount();
    openList(dispute({ status: 'ACCEPTED', statusLabel: 'Kabul edildi', canReply: false, canResolve: false, acceptedAmount: 2000, resolutionNote: 'Olur', resolvedByName: 'Ayşe', settlementInvoiceId: 'f1', counterSettlementInvoiceId: 'f2' }));
    await userEvent.click(await screen.findByRole('button', { name: 'UCR-1 itirazının ayrıntısı' }));
    const closed = await screen.findByRole('dialog', { name: 'UCR-1 itirazı' });
    expect(within(closed).getByText('Kabul edilen: ₺20,00')).toBeInTheDocument();
    expect(within(closed).getByRole('link', { name: 'Şubeye kesilen fark belgesi' })).toHaveAttribute('href', '/panel/finans/faturalar?belge=f1');
    expect(within(closed).queryByRole('button', { name: 'Dosya ekle' })).not.toBeInTheDocument();
    expect(within(closed).queryByRole('textbox', { name: 'Mesaj' })).not.toBeInTheDocument();
  });
});

describe('şubenin ekstre itirazı', () => {
  const line = (id: string, description: string, over: object = {}) => ({ id, date: '2026-11-05', kind: 'CHARGE', kindLabel: 'Borç', description, reference: null, debit: 5000, credit: 0, balance: 5000, groupId: null, billId: null, partners: [], createdByName: 'Merkez', voided: false, voidReason: null, disputed: false, ...over });
  const statement = (over: object = {}) => ({ branch: { id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe' }, from: '2026-11-01', to: '2026-11-30', opening: 0, debit: 10000, credit: 0, closing: 10000, lines: [line('e1', 'Reklam'), line('e2', 'Kira')], ack: null, canManage: false, canAnswer: true, acceptsReportedBalance: true, ...over });
  const open = (s: object, routes: Record<string, Route> = {}) =>
    renderApp(`/panel/finans/merkez-ofis?sekme=ekstre&sube=${BRANCH_ID}&baslangic=2026-11-01&bitis=2026-11-30`, {
      ...signedIn,
      routes: { ...signedInRoutes(access()), 'GET /franchise-office/balances': { rows: [{ branchId: BRANCH_ID, branchName: 'Kadıköy' }], totals: {} }, [`GET /franchise-office/branches/${BRANCH_ID}/statement`]: s, ...routes },
    });
  const answer = `/franchise-office/branches/${BRANCH_ID}/statement/answer`;

  it('hatalı satır ve kendi bakiyesiyle itiraz eder', async () => {
    const { api } = open(statement(), { [`PUT ${answer}`]: {} });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Reklam hatalı' }));
    // İşaretli satır varken yanlışlıkla onaylanamaz.
    expect(screen.getByRole('button', { name: 'Ekstreyi onayla' })).toBeDisabled();
    const balance = screen.getByRole('textbox', { name: 'Sizin hesabınızdaki bakiye (TL)' });
    await userEvent.type(balance, '0.125');
    expect(screen.getByRole('button', { name: 'İtiraz et' })).toBeDisabled();
    await userEvent.clear(balance);
    await userEvent.type(balance, '-50');
    expect(screen.getByText(/Ekstreden farkı -₺150,00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'İtiraz et' }));
    await waitFor(() => expect(api.find('PUT', answer)).toHaveLength(1));
    expect(api.find('PUT', answer)[0].body).toEqual({ from: '2026-11-01', to: '2026-11-30', status: 'DISPUTED', note: null, reportedBalance: -5000, entryIds: ['e1'] });
  });

  it('merkez itirazı görür; eski sunucuda yalnız not vardır', async () => {
    const first = open(statement({ canAnswer: false, canManage: true, lines: [line('e1', 'Reklam', { disputed: true })], ack: { status: 'DISPUTED', note: null, userName: 'Müdür', at: '2026-12-01T09:00:00.000Z', closingBalance: 10000, changed: false, reportedBalance: 5000, difference: -5000, entryIds: ['e1'], files: [{ id: 'f1', fileName: 'dekont.pdf', mimeType: 'application/pdf', sizeBytes: 10, uploadedById: 'x', uploadedByName: 'Müdür', createdAt: '2026-12-01T09:00:00.000Z' }] } }));
    expect(await screen.findByText('Şube itiraz etti')).toBeInTheDocument();
    expect(screen.getByText(/Şubenin hesabındaki bakiye ₺50,00, ekstreden farkı -₺50,00/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'dekont.pdf dosyasını indir' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dosya ekle' })).not.toBeInTheDocument();
    first.unmount();
    const { api } = open(statement({ acceptsReportedBalance: undefined }), { [`PUT ${answer}`]: {} });
    await userEvent.type(await screen.findByRole('textbox', { name: 'Not (itirazda zorunlu)' }), 'Yanlış');
    expect(screen.queryByRole('checkbox', { name: 'Reklam hatalı' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'İtiraz et' }));
    await waitFor(() => expect(api.find('PUT', answer)).toHaveLength(1));
    expect(api.find('PUT', answer)[0].body).toEqual({ from: '2026-11-01', to: '2026-11-30', status: 'DISPUTED', note: 'Yanlış' });
  });

  it('itiraz bildirimi o şubenin o dönemini açar', () => {
    expect(notificationTarget({ kind: 'FINANCE_STATEMENT_DISPUTED', entityType: 'BRANCH', entityId: 'b1', body: '2026-11-01 – 2026-11-30 · Yanlış' }, 'panel')).toBe('/panel/finans/merkez-ofis?sekme=ekstre&sube=b1&baslangic=2026-11-01&bitis=2026-11-30');
  });
});
