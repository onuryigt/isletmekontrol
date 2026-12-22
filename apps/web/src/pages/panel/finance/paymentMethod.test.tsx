/** Ödeme şekli alanı: kişinin ekranda görmediği bir ödeme şekli hiçbir formdan kaydedilmez. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { FinanceMeta, OtherPayment, PaymentMethodKey, RecurringCostDetail } from '../../../lib/finance';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { paymentSelection } from './PaymentMethodField';
// Tembel yüklenen sayfalar toplama sırasında derlensin; ilk test derlemeyi beklerken zaman aşımına düşmesin.
import './ExpensesPage';
import './OtherPaymentsPage';
import './RecurringCostDetailPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const UNAVAILABLE = 'Ödeme şekli kullanılamıyor. Başka bir yöntem seçin.';
const EMPTY = 'Ödeme yöntemi bulunamadı. Listeyi yenilemek için Tekrar dene’ye basın.';
const NOT_LOADED = 'Liste yüklenemedi. Seçili ödeme şeklini kontrol edin.';

const LABEL: Record<PaymentMethodKey, string> = { CASH_REGISTER: 'Kasadan nakit', CASH: 'Nakit (kasa dışı)', CARD: 'Kart', BANK_TRANSFER: 'Havale / EFT', OTHER: 'Diğer' };
const ALL = Object.keys(LABEL) as PaymentMethodKey[];
const metaOf = (keys: PaymentMethodKey[] = ALL): FinanceMeta => ({ paymentMethods: keys.map((key) => ({ key, label: LABEL[key] })), lineKinds: [], denominations: [] });

/** Yanıtı test bırakana kadar bekletir. */
function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function financeAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, ...Object.fromEntries(['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE'].map((k) => [k, 'ACCOUNT'])) }, modules: { FINANCE: true } } as MyAccess;
}

const otherPayment: OtherPayment = {
  id: 'op1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', direction: 'PAYMENT', directionLabel: 'Ödeme', businessDate: '2026-12-10', counterparty: null, description: 'Depozito', paymentMethod: 'OTHER',
  paymentMethodLabel: 'Diğer', amount: 40000, status: 'PENDING', statusLabel: 'Onay bekliyor', decidedAt: null, decidedByName: null, rejectReason: null, createdByName: 'Ayşe Yılmaz', createdAt: '2026-12-10T09:00:00Z', documents: [], canManage: true, canApprove: false,
};

const recurring = (paymentMethod: PaymentMethodKey): RecurringCostDetail => ({
  cost: {
    id: 'rc1', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', categoryId: 'c1', categoryName: 'Kira', name: 'Depo kirası', supplierName: null, supplierId: null, tags: [],
    amount: 500000, amountType: 'FIXED', amountTypeLabel: 'Sabit', schedule: 'MONTHLY', monthDays: [15], yearDates: [], scheduleText: 'Her ayın 15. günü', paymentMethod, paymentMethodLabel: LABEL[paymentMethod],
    startDate: '2026-10-15', endDate: null, note: null, createdByName: 'Ayşe Yılmaz', archivedAt: null, nextDue: '2026-12-15', documents: [], canManage: true,
  },
  today: '2026-12-13',
  monthlyEstimate: 500000,
  supplier: null,
  totals: { paid: 0, paidCount: 0, lastPaidDate: null, lastPaidAmount: null, pending: 500000, pendingCount: 1, upcoming30: 500000, overdue: 0, overdueCount: 0, skippedCount: 0 },
  occurrences: [
    {
      id: 'o1', costId: 'rc1', name: 'Depo kirası', supplierName: null, categoryName: 'Kira', amountType: 'FIXED', branchId: BRANCH_ID, branchName: 'Kadıköy', dueDate: '2026-12-15', amount: 500000,
      status: 'PENDING', statusLabel: 'Bekliyor', overdue: false, paymentMethod, expenseId: null, decidedAt: null, decidedByName: null, note: null, canManage: true, expense: null,
    },
  ],
  history: [],
});

function open(path: string, meta: Route, more: Record<string, Route> = {}) {
  return renderApp(path, {
    ...signedIn,
    routes: {
      ...signedInRoutes(financeAccess()),
      'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
      'GET /finance/categories': { canManage: true, items: [{ id: 'c1', businessId: BUSINESS_ID, name: 'Kira', builtIn: true, sortOrder: 0, archivedAt: null }] },
      'GET /finance/expenses': { from: '2026-12-01', to: '2026-12-13', items: [], truncated: false, total: { amount: 0, count: 0 }, byCategory: [], byMethod: [], revenue: null, canCreate: true },
      'GET /finance/other-payments': { from: '2026-12-01', to: '2026-12-13', items: [otherPayment], totals: { payments: 0, collections: 0, pending: 40000, pendingCount: 1 }, canCreate: true },
      'GET /finance/meta': meta,
      ...more,
    },
  });
}

const method = (dialog: HTMLElement) => within(dialog).getByRole('combobox', { name: 'Ödeme şekli' });
const saveButton = (dialog: HTMLElement, name = 'Kaydet') => within(dialog).getByRole('button', { name });
/** Açılan listede seçilebilen yöntemler. */
const offered = async () => (await screen.findAllByRole('option')).filter((o) => o.getAttribute('aria-disabled') !== 'true').map((o) => o.textContent);

async function expenseDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click((await screen.findAllByRole('button', { name: 'Gider ekle' }))[0]);
  const dialog = await screen.findByRole('dialog', { name: 'Gider ekle' });
  await user.click(within(dialog).getByRole('combobox', { name: /Kategori/ }));
  await user.click(await screen.findByRole('option', { name: 'Kira' }));
  await user.click(within(dialog).getByLabelText(/Tutar/));
  await user.paste('250,75');
  return dialog;
}

async function otherDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Kayıt ekle' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByLabelText(/Açıklama/));
  await user.paste('Kasa farkı');
  await user.click(within(dialog).getByLabelText(/Tutar/));
  await user.paste('120');
  return dialog;
}

describe('ödeme şekli seçimi: kurallar', () => {
  const source = (over: Partial<Parameters<typeof paymentSelection>[0]> = {}) => ({ data: metaOf(), isPending: false, isFetching: false, isError: false, refetch: () => Promise.resolve(), ...over });
  const waiting = source({ data: undefined, isPending: true, isFetching: true });
  const failed = source({ data: undefined, isError: true });

  it('cari belgede kasa hiç seçenek olmaz; listenin durumu ne olursa olsun kayıtlı kasa kaydı engeller', () => {
    expect(paymentSelection(source(), 'CARD', true).options.map((m) => m.key)).toEqual(['CASH', 'CARD', 'BANK_TRANSFER', 'OTHER']);
    for (const s of [source(), waiting, failed]) expect(paymentSelection(s, 'CASH_REGISTER', true).blocked).toBe(true);
    // Gider ve sabit maliyette kasa geçerli bir ödeme şeklidir.
    expect(paymentSelection(source(), 'CASH_REGISTER')).toMatchObject({ present: true, blocked: false });
  });

  it('tanınmayan yöntem seçenek olmaz ve listede gelse bile kaydedilemez', () => {
    const unknown = 'CRYPTO' as PaymentMethodKey;
    const s = source({ data: { paymentMethods: [{ key: unknown, label: 'Kripto' }, { key: 'CARD', label: 'Kart' }] } });
    expect(paymentSelection(s, 'CARD').options.map((m) => m.key)).toEqual(['CARD']);
    expect(paymentSelection(s, unknown).blocked).toBe(true);
    expect(paymentSelection(failed, unknown).blocked).toBe(true);
    // Nesnenin kendi alanı olmayan adlar da yöntem sayılmaz.
    expect(paymentSelection(failed, 'toString' as PaymentMethodKey).blocked).toBe(true);
  });

  it('liste beklenirken ve yeniden denenirken kayıt kapalı; eldeki liste arka planda yenilenirken açık', () => {
    expect(paymentSelection(waiting, 'CARD').blocked).toBe(true);
    expect(paymentSelection(source({ isError: true, isFetching: true }), 'CARD').blocked).toBe(true);
    expect(paymentSelection(source({ isFetching: true }), 'CARD').blocked).toBe(false);
  });
});

describe('ödeme şekli: gider ve diğer ödemeler', { timeout: 60_000 }, () => {
  it('liste geç gelir: seçim görünür, Kaydet liste gelene kadar kapalı; seçilen yöntem ve tutar bir kez gider', async () => {
    const user = userEvent.setup();
    const list = held<FinanceMeta>();
    const saved = held<unknown>();
    const { api } = open('/panel/finans/giderler', () => list.promise, { 'POST /finance/expenses': () => saved.promise });
    const dialog = await expenseDialog(user);
    expect(method(dialog)).toHaveTextContent('Nakit (kasa dışı)');
    expect(method(dialog)).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByText('Yükleniyor…')).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();

    list.release(metaOf());
    await waitFor(() => expect(saveButton(dialog)).toBeEnabled());
    expect(method(dialog)).toHaveTextContent('Nakit (kasa dışı)');
    await user.click(method(dialog));
    expect(await offered()).toEqual(ALL.map((k) => LABEL[k]));
    await user.click(screen.getByRole('option', { name: 'Kart' }));
    expect(method(dialog)).toHaveTextContent('Kart');

    // Yanıt gelmeden ikinci tık yeni kayıt açmaz.
    await user.dblClick(saveButton(dialog));
    await waitFor(() => expect(saveButton(dialog)).toBeDisabled());
    saved.release(reply(201, { id: 'e2' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const posts = api.find('POST', '/finance/expenses');
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ branchId: BRANCH_ID, categoryId: 'c1', amount: 25075, paymentMethod: 'CARD' });
  });

  it('form açıkken listeden çıkan yöntem kaydı engeller; başka yöntem seçilince açılır', async () => {
    const user = userEvent.setup();
    const fresh = held<FinanceMeta>();
    let asked = 0;
    const { api } = open('/panel/finans/giderler', () => (++asked === 1 ? metaOf() : fresh.promise), { 'POST /finance/expenses': reply(201, { id: 'e2' }) });
    const dialog = await expenseDialog(user);
    await waitFor(() => expect(asked).toBe(2));
    expect(saveButton(dialog)).toBeEnabled();

    fresh.release(metaOf(['CARD', 'BANK_TRANSFER']));
    expect(await within(dialog).findByText(UNAVAILABLE)).toBeInTheDocument();
    // Eski seçim gizlenmez: kişi neyin kullanılamadığını görür.
    expect(method(dialog)).toHaveTextContent('Nakit (kasa dışı)');
    expect(saveButton(dialog)).toBeDisabled();
    await user.click(method(dialog));
    expect(await offered()).toEqual(['Kart', 'Havale / EFT']);
    await user.click(screen.getByRole('option', { name: 'Havale / EFT' }));
    expect(within(dialog).queryByText(UNAVAILABLE)).toBeNull();
    await user.click(saveButton(dialog));
    await waitFor(() => expect(api.find('POST', '/finance/expenses')).toHaveLength(1));
    expect(api.find('POST', '/finance/expenses')[0].body).toMatchObject({ amount: 25075, paymentMethod: 'BANK_TRANSFER' });
  });

  it('liste gelmez: seçim görünür kalır, Tekrar dene çalışır ve denerken Kaydet kapalıdır', async () => {
    const user = userEvent.setup();
    const second = held<FinanceMeta>();
    let asked = 0;
    const { api } = open('/panel/finans/diger-odemeler', () => (++asked === 1 ? reply(500, { message: 'hata' }) : second.promise), { 'POST /finance/other-payments': reply(201, { id: 'op2' }) });
    const dialog = await otherDialog(user);
    expect(await within(dialog).findByText(NOT_LOADED)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Havale / EFT');

    await user.click(within(dialog).getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(asked).toBe(2));
    await waitFor(() => expect(saveButton(dialog)).toBeDisabled());
    expect(method(dialog)).toHaveTextContent('Havale / EFT');

    second.release(metaOf());
    await waitFor(() => expect(saveButton(dialog)).toBeEnabled());
    expect(within(dialog).queryByText(NOT_LOADED)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
    await user.click(method(dialog));
    await user.click(await screen.findByRole('option', { name: 'Diğer' }));
    await user.click(saveButton(dialog));
    await waitFor(() => expect(api.find('POST', '/finance/other-payments')).toHaveLength(1));
    expect(api.find('POST', '/finance/other-payments')[0].body).toMatchObject({ amount: 12000, paymentMethod: 'OTHER' });
  });

  it('liste hiç gelmezse yalnızca ekranda görünen yöntem kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/finans/diger-odemeler', reply(500, { message: 'hata' }), { 'POST /finance/other-payments': reply(201, { id: 'op2' }) });
    const dialog = await otherDialog(user);
    expect(await within(dialog).findByText(NOT_LOADED)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Havale / EFT');
    await user.click(saveButton(dialog));
    await waitFor(() => expect(api.find('POST', '/finance/other-payments')).toHaveLength(1));
    expect(api.find('POST', '/finance/other-payments')[0].body).toMatchObject({ amount: 12000, paymentMethod: 'BANK_TRANSFER' });
  });

  it('kayıtlı yöntem listeden çıkarılmışsa düzenleme başka yöntem seçilene kadar kaydedilmez', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/finans/diger-odemeler', metaOf(['CASH', 'CARD']), { 'PATCH /finance/other-payments/op1': otherPayment });
    await user.click(await screen.findByRole('button', { name: 'Depozito: düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(UNAVAILABLE)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Diğer');
    expect(saveButton(dialog)).toBeDisabled();
    await user.click(method(dialog));
    expect(await offered()).toEqual(['Nakit (kasa dışı)', 'Kart']);
    await user.click(screen.getByRole('option', { name: 'Kart' }));
    await user.click(saveButton(dialog));
    await waitFor(() => expect(api.find('PATCH', '/finance/other-payments/op1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/other-payments/op1')[0].body).toMatchObject({ amount: 40000, paymentMethod: 'CARD' });
  });

  it('boş liste kaydı engeller; yeniden denemede yöntemler gelince kayıt açılır', async () => {
    const user = userEvent.setup();
    let methods: PaymentMethodKey[] = [];
    const { api } = open('/panel/finans/diger-odemeler', () => metaOf(methods));
    const dialog = await otherDialog(user);
    expect(await within(dialog).findByText(EMPTY)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Havale / EFT');
    expect(method(dialog)).toHaveAttribute('aria-disabled', 'true');
    expect(saveButton(dialog)).toBeDisabled();
    methods = ['CASH', 'BANK_TRANSFER'];
    await user.click(within(dialog).getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(saveButton(dialog)).toBeEnabled());
    expect(within(dialog).queryByText(EMPTY)).toBeNull();
    expect(api.find('POST', '/finance/other-payments')).toHaveLength(0);
  });
});

describe('ödeme şekli: sabit maliyet', { timeout: 60_000 }, () => {
  const PAGE = '/panel/finans/sabit-maliyetler/rc1';

  it('ödendi: listede olmayan yöntemle kaydedilmez; seçilen yöntem ve tutar bir kez gider', async () => {
    const user = userEvent.setup();
    const { api } = open(PAGE, metaOf(['CASH_REGISTER', 'BANK_TRANSFER']), { 'GET /finance/recurring-costs/rc1': recurring('CARD'), 'POST /finance/recurring-costs/occurrences/o1/pay': { id: 'o1', status: 'PAID' } });
    await user.click(await screen.findByRole('button', { name: /: ödendi$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(UNAVAILABLE)).toBeInTheDocument();
    expect(method(dialog)).toHaveTextContent('Kart');
    expect(saveButton(dialog, 'Ödendi olarak kaydet')).toBeDisabled();
    await user.click(method(dialog));
    await user.click(await screen.findByRole('option', { name: 'Kasadan nakit' }));
    await user.click(saveButton(dialog, 'Ödendi olarak kaydet'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const posts = api.find('POST', '/finance/recurring-costs/occurrences/o1/pay');
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ amount: 500000, paidDate: '2026-12-15', paymentMethod: 'CASH_REGISTER', note: null });
  });

  it('atla: para hareketi yoktur, liste gelmese de engellenmez ve ödeme şekli gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = open(PAGE, () => held<FinanceMeta>().promise, { 'GET /finance/recurring-costs/rc1': recurring('CARD'), 'POST /finance/recurring-costs/occurrences/o1/skip': { id: 'o1', status: 'SKIPPED' } });
    await user.click(await screen.findByRole('button', { name: /: atla$/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('combobox', { name: 'Ödeme şekli' })).toBeNull();
    await user.click(saveButton(dialog, 'Atla'));
    await waitFor(() => expect(api.find('POST', '/finance/recurring-costs/occurrences/o1/skip')).toHaveLength(1));
    expect(api.find('POST', '/finance/recurring-costs/occurrences/o1/skip')[0].body).toEqual({ note: null });
  });

  it('tanım: listeden çıkarılan yöntemle kaydedilmez, seçilen yöntem gider', async () => {
    const user = userEvent.setup();
    const { api } = open(PAGE, metaOf(['CASH', 'BANK_TRANSFER']), { 'GET /finance/recurring-costs/rc1': recurring('OTHER'), 'PATCH /finance/recurring-costs/rc1': recurring('CASH').cost });
    await user.click(await screen.findByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sabit maliyeti düzenle' });
    expect(await within(dialog).findByText(UNAVAILABLE)).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();
    await user.click(method(dialog));
    await user.click(await screen.findByRole('option', { name: 'Nakit (kasa dışı)' }));
    await user.click(saveButton(dialog));
    await waitFor(() => expect(api.find('PATCH', '/finance/recurring-costs/rc1')).toHaveLength(1));
    expect(api.find('PATCH', '/finance/recurring-costs/rc1')[0].body).toMatchObject({ amount: 500000, paymentMethod: 'CASH' });
  });
});
