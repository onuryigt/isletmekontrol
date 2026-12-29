/** Sabit gider ayrıntı sayfası (57. aşama). */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { RecurringCostDetail } from '../../../lib/finance';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const FINANCE_KEYS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE'] as const;

function financeAccess(manage = true): MyAccess {
  const a = ownerAccess();
  const keys = manage ? FINANCE_KEYS : (['FINANCE_VIEW'] as const);
  const permissions = Object.fromEntries(Object.entries(a.permissions).filter(([k]) => !k.startsWith('FINANCE') && !k.startsWith('INVOICE')));
  return { ...a, permissions: { ...permissions, ...Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const occ = (over: Partial<RecurringCostDetail['occurrences'][number]>): RecurringCostDetail['occurrences'][number] => ({
  id: 'o1', costId: 'rc1', name: 'Depo kirası', supplierName: 'Mülk Sahibi', categoryName: 'Kira', amountType: 'FIXED', branchId: BRANCH_ID, branchName: 'Kadıköy', dueDate: '2026-12-15', amount: 500000,
  status: 'PENDING', statusLabel: 'Bekliyor', overdue: false, paymentMethod: 'BANK_TRANSFER', expenseId: null, decidedAt: null, decidedByName: null, note: null, canManage: true, expense: null, ...over,
});

const detail = (canManage = true): RecurringCostDetail => ({
  cost: {
    id: 'rc1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', categoryId: 'cat1', categoryName: 'Kira', name: 'Depo kirası', supplierName: 'Mülk Sahibi', supplierId: 'p1', tags: [],
    amount: 500000, amountType: 'FIXED', amountTypeLabel: 'Sabit', schedule: 'MONTHLY', monthDays: [15], yearDates: [], scheduleText: 'Her ayın 15. günü', paymentMethod: 'BANK_TRANSFER', paymentMethodLabel: 'Havale / EFT',
    startDate: '2026-10-15', endDate: null, note: 'Sözleşme 2 yıllık', createdByName: 'Ayşe Yılmaz', archivedAt: null, nextDue: '2026-12-15', documents: [], canManage,
  },
  today: '2026-12-13',
  monthlyEstimate: 500000,
  supplier: { id: 'p1', name: 'Mülk Sahibi', archived: false },
  totals: { paid: 520000, paidCount: 1, pending: 1000000, pendingCount: 2, overdue: 500000, overdueCount: 1, skippedCount: 0, upcoming30: 500000, lastPaidDate: '2026-10-15', lastPaidAmount: 520000 },
  occurrences: [
    occ({ id: 'o3', dueDate: '2026-12-15' }),
    occ({ id: 'o2', dueDate: '2026-11-15', overdue: true }),
    occ({
      id: 'o1', dueDate: '2026-10-15', status: 'PAID', statusLabel: 'Ödendi', expenseId: 'e1', decidedAt: '2026-10-15T09:00:00Z', decidedByName: 'Ayşe Yılmaz',
      expense: { id: 'e1', amount: 520000, businessDate: '2026-10-15', paymentMethodLabel: 'Havale / EFT', deleted: false, documents: 1 },
    }),
  ],
  history: [{ id: 'h1', action: 'finance.recurring_paid', label: 'Sabit maliyet ödendi işaretlendi', at: '2026-10-15T09:00:00Z', actorName: 'Ayşe Yılmaz', meta: { dueDate: '2026-10-15' } }],
});

const routes = (access: MyAccess, d: RecurringCostDetail = detail()) => ({
  ...signedInRoutes(access),
  'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true }] },
  'GET /finance/meta': { paymentMethods: [{ key: 'BANK_TRANSFER', label: 'Havale / EFT' }, { key: 'CASH', label: 'Nakit' }] },
  'GET /finance/recurring-costs/rc1': d,
  'POST /finance/recurring-costs/occurrences/o2/pay': { id: 'o2', status: 'PAID' },
  'POST /finance/recurring-costs/rc1/archive': d.cost,
});

describe('sabit gider ayrıntısı', () => {
  it('tanım, toplamlar, bağlı cari, ödeme planı ve geçmiş; durum süzgeci adrese yazılır', async () => {
    renderApp('/panel/finans/sabit-maliyetler/rc1', { ...signedIn, routes: routes(financeAccess()) });
    expect(await screen.findByRole('heading', { name: 'Depo kirası' })).toBeInTheDocument();
    expect(screen.getByText('Her ayın 15. günü', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Sözleşme 2 yıllık')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mülk Sahibi' })).toHaveAttribute('href', '/panel/finans/cariler/p1');
    expect(screen.getByText('Sabit maliyet ödendi işaretlendi')).toBeInTheDocument();
    const plan = screen.getByRole('table', { name: 'Ödeme planı' });
    expect(within(plan).getAllByRole('row')).toHaveLength(4);
    expect(within(plan).getByText('Gecikti')).toBeInTheDocument();
    expect(within(plan).getByText(/Havale \/ EFT · 1 belge/)).toBeInTheDocument();

    const filters = screen.getByRole('group', { name: 'Ödeme durumu' });
    await userEvent.click(within(filters).getByRole('button', { name: 'Ödenen (1)' }));
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Ödeme planı' })).getAllByRole('row')).toHaveLength(2));
    expect(new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '').get('durum')).toBe('odenen');
  });

  it('geciken ödeme buradan ödendi işaretlenir; arşivleme onay ister', async () => {
    const { api } = renderApp('/panel/finans/sabit-maliyetler/rc1?durum=geciken', { ...signedIn, routes: routes(financeAccess()) });
    const plan = await screen.findByRole('table', { name: 'Ödeme planı' });
    expect(within(plan).getAllByRole('row')).toHaveLength(2);
    await userEvent.click(within(plan).getByRole('button', { name: /ödendi/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ödendi olarak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/pay')).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: 'Arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Depo kirası arşivlensin mi?' });
    expect(api.find('POST', '/finance/recurring-costs/rc1/archive')).toHaveLength(0);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/rc1/archive')).toHaveLength(1));
  });

  it('yalnızca görme yetkisi olan düğme görmez', async () => {
    renderApp('/panel/finans/sabit-maliyetler/rc1', { ...signedIn, routes: routes(financeAccess(false), detail(false)) });
    await screen.findByRole('heading', { name: 'Depo kirası' });
    expect(screen.queryByRole('button', { name: 'Düzenle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Arşivle' })).not.toBeInTheDocument();
  });
});

it.each([['CASH', 'Nakit'], ['CASH_REGISTER', 'Kasadan nakit']])('kayıtlı ödeme şekli artık yoksa yanlış yöntemle gider oluşturmaz (%s)', async (key, label) => {
  const { api } = renderApp('/panel/finans/sabit-maliyetler/rc1?durum=geciken', {
    ...signedIn,
    routes: { ...routes(financeAccess()), 'GET /finance/meta': { paymentMethods: [{ key, label }] } },
  });
  const plan = await screen.findByRole('table', { name: 'Ödeme planı' });
  await userEvent.click(within(plan).getByRole('button', { name: /ödendi/ }));
  const dialog = within(await screen.findByRole('dialog'));
  const save = dialog.getByRole('button', { name: 'Ödendi olarak kaydet' });
  fireEvent.click(save);
  expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/pay')).toHaveLength(0);
  expect(save).toBeDisabled();
  await userEvent.click(dialog.getByRole('combobox', { name: 'Ödeme şekli' }));
  await userEvent.click(await screen.findByRole('option', { name: label }));
  await userEvent.click(save);
  await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/pay')).toHaveLength(1));
  expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/pay')[0].body).toMatchObject({ paymentMethod: key });
});

it.each(['boş liste', 'sunucu hatası'])('ödeme şekilleri yüklenemezse tekrar denemede yazılmış tutarı korur (%s)', async reason => {
  let calls = 0;
  const base = routes(financeAccess());
  renderApp('/panel/finans/sabit-maliyetler/rc1?durum=geciken', {
    ...signedIn,
    routes: { ...base, 'GET /finance/meta': () => ++calls === 1 ? (reason === 'boş liste' ? { paymentMethods: [] } : reply(503, { message: 'Yöntemler alınamadı' })) : base['GET /finance/meta'] },
  });
  const plan = await screen.findByRole('table', { name: 'Ödeme planı' });
  await userEvent.click(within(plan).getByRole('button', { name: /ödendi/ }));
  const dialog = within(await screen.findByRole('dialog'));
  const amount = dialog.getByLabelText('Ödenen tutar');
  await userEvent.clear(amount);
  await userEvent.type(amount, '2500');
  const save = dialog.getByRole('button', { name: 'Ödendi olarak kaydet' });
  expect(save).toBeDisabled();
  await userEvent.click(await dialog.findByRole('button', { name: 'Yeniden dene' }));
  await waitFor(() => expect(save).toBeEnabled());
  expect(amount).toHaveValue('2500');
  expect(dialog.getByRole('combobox', { name: 'Ödeme şekli' })).toHaveTextContent('Havale / EFT');
});

it('yöntem listesi boşken ödeme atlama işlemi kullanılabilir', async () => {
  const { api } = renderApp('/panel/finans/sabit-maliyetler/rc1?durum=geciken', {
    ...signedIn,
    routes: {
      ...routes(financeAccess()),
      'GET /finance/meta': { paymentMethods: [] },
      'POST /finance/recurring-costs/occurrences/o2/skip': { id: 'o2', status: 'SKIPPED' },
    },
  });
  const plan = await screen.findByRole('table', { name: 'Ödeme planı' });
  await userEvent.click(within(plan).getByRole('button', { name: /atla/ }));
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.click(dialog.getByRole('button', { name: 'Atla' }));
  await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/skip')).toHaveLength(1));
  expect(api.find('POST', '/finance/recurring-costs/occurrences/o2/pay')).toHaveLength(0);
});

describe('günü gelen sabit giderin taslak faturası', () => {
  const invoice = { id: 'f1', documentNo: 'SBT-20261115-A1B2C3', status: 'DRAFT' as const, grandTotal: 500000 };
  const withInvoices = (cost: Partial<RecurringCostDetail['cost']> = {}, over: Partial<RecurringCostDetail> = {}): RecurringCostDetail => {
    const d = detail();
    return {
      ...d,
      cost: { ...d.cost, autoInvoice: false, autoInvoiceFrom: null, invoiceVatRate: null, autoInvoiceProblem: null, ...cost },
      occurrences: d.occurrences.map((o) => ({ ...o, amountType: 'VARIABLE' as const, invoice: o.id === 'o2' ? invoice : null })),
      ...over,
    };
  };
  const open = (d: RecurringCostDetail, extra = {}) => renderApp('/panel/finans/sabit-maliyetler/rc1', { ...signedIn, routes: { ...routes({ ...financeAccess(), permissions: { ...financeAccess().permissions, INVOICE_CREATE: 'ACCOUNT' } } as MyAccess, d), ...extra } });

  it('ayar KDV oranıyla kaydedilir; geçersiz oran gönderilmez', async () => {
    const { api } = open(withInvoices(), { 'PATCH /finance/recurring-costs/rc1': {} });
    await userEvent.click(await screen.findByRole('button', { name: 'Etkinleştir' }));
    const box = within(await screen.findByRole('dialog', { name: 'Kendiliğinden taslak fatura' }));
    await userEvent.click(box.getByRole('switch', { name: 'Günü gelince taslak alış faturası aç' }));
    const rate = box.getByLabelText('Tutarın içindeki KDV oranı (%)');
    await userEvent.type(rate, '101');
    expect(box.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(rate);
    await userEvent.type(rate, '20');
    await userEvent.click(box.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/finance/recurring-costs/rc1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/recurring-costs/rc1')[0].body).toEqual({ autoInvoice: true, invoiceVatRate: 20 });
  });

  it('açık faturası olan ödeme ödendi ya da atla denmeden faturaya götürür; ötekinin faturası elle açılır', async () => {
    const { api } = open(withInvoices({ autoInvoice: true, autoInvoiceFrom: '2026-11-01', invoiceVatRate: 20 }), { 'POST /finance/recurring-costs/occurrences/o3/invoice': {} });
    const plan = within(await screen.findByRole('table', { name: 'Ödeme planı' }));
    const row = within(plan.getByRole('link', { name: 'SBT-20261115-A1B2C3 faturasına git' }).closest('tr')!);
    expect(row.getByRole('link')).toHaveAttribute('href', '/panel/finans/faturalar?belge=f1');
    expect(row.getByText('Taslak')).toBeInTheDocument();
    expect(row.getByText(/onaylamadan önce faturadaki tutarı kontrol edin/)).toBeInTheDocument();
    expect(row.queryByRole('button')).toBeNull();
    await userEvent.click(plan.getByRole('button', { name: /fatura aç/ }));
    await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o3/invoice')).toHaveLength(1));
  });

  it('tedarikçi kartı yoksa açılmaz, nedeni yazar', async () => {
    open(withInvoices({}, { supplier: null }));
    expect(await screen.findByText('Önce sabit maliyeti düzenleyip bir tedarikçi kartı seçin.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Etkinleştir' })).toBeNull();
    expect(screen.queryByRole('button', { name: /fatura aç/ })).toBeNull();
  });

  it('eski sunucuda bölüm görünmez', async () => {
    open(detail());
    await screen.findByRole('heading', { name: 'Depo kirası' });
    expect(screen.queryByText('Kendiliğinden taslak fatura')).toBeNull();
    expect(screen.queryByRole('button', { name: /fatura aç/ })).toBeNull();
  });
});
