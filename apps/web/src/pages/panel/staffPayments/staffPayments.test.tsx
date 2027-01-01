import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { monthLabel, monthOf, shiftMonth, type EstimateDay, type EstimateRow, type StaffEntry, type StaffList } from '../../../lib/staffPayments';
import { ACCOUNT_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { card, detailRoutes, ID } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';
import { HR_REPORT_MAX_DAYS, hrReportQuery } from '../ReportsPage';
import { timesheetQuery } from '../TimesheetPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const ALI = '88888888-8888-4888-8888-888888888888';
const AYSE = '99999999-9999-4999-8999-999999999999';

function entry(over: Partial<StaffEntry> = {}): StaffEntry {
  return {
    id: 'e-1',
    membershipId: ALI,
    personName: 'Ali Kaya',
    kind: 'ACCRUAL',
    category: 'SALARY',
    amount: 3_000_000,
    entryDate: '2026-11-30',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    method: null,
    bankName: null,
    description: 'Kasım maaşı',
    source: 'MANUAL',
    createdByName: 'Ayşe Yılmaz',
    createdAt: '2026-11-30T09:00:00Z',
    updatedByName: null,
    updatedAt: '2026-11-30T09:00:00Z',
    deletedAt: null,
    deletedByName: null,
    documents: [],
    canManage: true,
    ...over,
  };
}

function list(over: Partial<StaffList> = {}): StaffList {
  const items = over.items ?? [
    entry(),
    entry({ id: 'e-2', kind: 'PAYMENT', category: 'ADVANCE', amount: 500_000, entryDate: '2026-11-15', periodStart: null, periodEnd: null, method: 'BANK_TRANSFER', bankName: 'Ziraat Bankası', description: null }),
  ];
  return {
    items,
    truncated: false,
    totals: { accrued: 3_000_000, paid: 500_000, balance: 2_500_000, count: items.length },
    byCategory: [
      { category: 'SALARY', accrued: 3_000_000, paid: 0 },
      { category: 'ADVANCE', accrued: 0, paid: 500_000 },
    ],
    people: [
      { membershipId: ALI, personName: 'Ali Kaya', left: false },
      { membershipId: AYSE, personName: 'Ayşe Demir', left: true },
    ],
    canManage: true,
    ...over,
  };
}

const zero = {
  workedDays: 0, plannedMinutes: 0, netMinutes: 0, regularMinutes: 0, overtimeMinutes: 0, pendingOvertimeMinutes: 0, restDayWorkMinutes: 0, holidayWorkMinutes: 0,
  absentDays: 0, unpaidLeaveDays: 0, paidLeaveDays: 0, paidHolidayDays: 0, unpricedDays: 0, outsideDays: 0, openDays: 0,
  base: 0, absenceDeduction: 0, unpaidLeaveDeduction: 0, overtimePay: 0, restDayWorkPay: 0, holidayWorkPay: 0, paidLeavePay: 0, paidHolidayPay: 0, total: 0,
};

function row(over: Partial<EstimateRow> = {}): EstimateRow {
  return {
    membershipId: ALI,
    personName: 'Ali Kaya',
    hiredOn: '2024-03-01',
    leftOn: null,
    rate: { payType: 'MONTHLY', amount: 3_000_000, monthlyHours: 225, hourly: 13_333, effectiveFrom: '2026-01-01' },
    rateChanged: false,
    totals: { ...zero, workedDays: 20, netMinutes: 9_000, overtimeMinutes: 120, base: 3_000_000, absenceDeduction: 100_000, overtimePay: 40_000, total: 2_940_000 },
    ledger: { accruedInPeriod: 0, paidInPeriod: 500_000, advancesInPeriod: 500_000, balance: 0, estimateAccrued: false },
    warnings: [],
    ...over,
  };
}

const meta = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  branches: [],
  from: '2026-11-01',
  to: '2026-11-30',
  timeZone: 'Europe/Istanbul',
  settings: { dailyLimitMinutes: null, weeklyLimitMinutes: 2700, weeklyRestDay: 7, overtimeRatePct: 150, restDayRatePct: 150, holidayRatePct: 200 },
  overtimeMode: 'APPROVED',
  overtimeModeLabel: 'Onaylı fazla mesai',
  conditions: { dailyMinutes: 450, paidLeaveTypes: ['ANNUAL', 'EXCUSE', 'OTHER'], paidRestDay: true, paidHoliday: true },
  canManage: true,
};

const summary = () => ({
  ...meta,
  rows: [row(), row({ membershipId: AYSE, personName: 'Ayşe Demir', rate: null, totals: { ...zero, workedDays: 3 }, warnings: ['Ücret kaydı yok'] })],
  totals: { people: 2, priced: 1, base: 3_000_000, deductions: 100_000, overtimePay: 40_000, extraPay: 0, total: 2_940_000, accruedInPeriod: 0, paidInPeriod: 500_000, balance: 0 },
});

const day = (d: string, over: Partial<EstimateDay> = {}): EstimateDay => ({
  day: d, weekday: 1, status: 'WORK', leaveType: null, leavePaid: null, holiday: null, restDay: false, open: false,
  plannedMinutes: 450, netMinutes: 450, regularMinutes: 450, overtimeMinutes: 0, pendingOvertimeMinutes: 0, restDayWorkMinutes: 0, holidayWorkMinutes: 0,
  unpriced: false, outside: false, payType: 'MONTHLY', base: 100_000, deduction: 0, overtimePay: 0, extraPay: 0, total: 100_000, note: null, ...over,
});

describe('personel ödemeleri yardımcıları', () => {
  it('ay kaydırma, ay adı ve PDF adresleri', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(monthOf(new Date(2026, 11, 13))).toBe('2026-12');
    expect(monthLabel('2026-11')).toMatch(/Kasım 2026/);
    expect(timesheetQuery({ month: '2026-11', businessId: BUSINESS_ID, branchId: '' }, 'pdf')).toBe(`/timesheet?month=2026-11&businessId=${BUSINESS_ID}&format=pdf`);
    expect(hrReportQuery({ from: '2026-11-01', to: '2026-11-30', businessId: '', branchId: 'b1', graceMinutes: '5', groupBy: 'assignee' })).toBe('/reports/hr?from=2026-11-01&to=2026-11-30&format=pdf&branchId=b1');
    expect(HR_REPORT_MAX_DAYS).toBe(62);
  });
});

describe('personel ödemeleri ekranı', () => {
  it('menüde görünür; adresteki süzgeçler sorguya gider, toplamlar ve kalemler görünür', async () => {
    const { api } = renderApp(`/panel/personel-odemeleri?kisi=${ALI}&kalem=SALARY&from=2026-11-01&to=2026-11-30`, {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /staff-payments': () => list() },
    });
    const table = await screen.findByRole('table', { name: 'Personel ödemeleri' });
    expect(within(table).getByText('Kasım maaşı')).toBeInTheDocument();
    expect(within(table).getByText(/Havale \/ EFT · Ziraat Bankası/)).toBeInTheDocument();
    expect(screen.getByText('Toplam hak ediş')).toBeInTheDocument();
    expect(screen.getByText('Kalan (ödenecek)')).toBeInTheDocument();
    expect(screen.getByText(/Hak ediş ₺30\.000,00 · Ödeme ₺0,00/)).toBeInTheDocument();
    const call = api.find('GET', '/staff-payments').find((c) => c.query.get('membershipId') === ALI);
    expect(call?.query.get('category')).toBe('SALARY');
    expect(call?.query.get('from')).toBe('2026-11-01');

    await userEvent.click(within(within(table).getByRole('columnheader', { name: 'Hak ediş' })).getByRole('button'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', expect.stringContaining('sirala=amount')));
    await userEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle (3)' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?sirala=amount'));

    await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Personel ödemeleri')).toBeInTheDocument();
    expect(within(nav).getByText('Tahmini maaş')).toBeInTheDocument();
  });

  it('ödeme ekler: tutar kuruş olarak gider, banka kişinin özlük bilgisinden önerilir', async () => {
    const { api } = renderApp('/panel/personel-odemeleri', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /staff-payments': () => list(),
        [`GET /staff-payments/people/${ALI}`]: { membershipId: ALI, personName: 'Ali Kaya', accrued: 0, paid: 0, balance: 0, lastPayment: null, bankName: 'Garanti BBVA', salaryDay: 5, payType: 'MONTHLY', canManage: true },
        'POST /staff-payments': (req: any) => entry({ id: 'e-9', ...req.body }),
      },
    });
    await screen.findByRole('table', { name: 'Personel ödemeleri' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Ödeme ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Kişi/ }));
    const options = await screen.findAllByRole('option');
    // Ayrılan kişi yeni kayıtta seçilemez.
    expect(options.map((o) => o.textContent)).toEqual(['Ali Kaya']);
    await userEvent.click(options[0]);
    await waitFor(() => expect(within(dialog).getByLabelText('Banka')).toHaveValue('Garanti BBVA'));
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Kalem/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Avans' }));
    await userEvent.type(within(dialog).getByLabelText(/Tutar/), '1.250,50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/staff-payments')).toHaveLength(1));
    expect(api.find('POST', '/staff-payments')[0].body).toMatchObject({
      membershipId: ALI,
      kind: 'PAYMENT',
      category: 'ADVANCE',
      amount: 125_050,
      method: 'BANK_TRANSFER',
      bankName: 'Garanti BBVA',
      periodStart: null,
      periodEnd: null,
      description: null,
    });
  });

  it('avans yazarken kişinin hak ettiği ve kalanı görünür; aşınca uyarır ama kaydeder', async () => {
    const month = { from: '2026-12-01', to: '2026-12-15', earned: 1_500_000, advances: 400_000, paid: 0 };
    let basis: object = { day: '2026-12-15', priced: true, partial: false, leftOn: null, unpricedDays: 14, current: month, previous: null, available: 1_100_000 };
    const { api } = renderApp('/panel/personel-odemeleri', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /staff-payments': () => list(), [`GET /pay-estimates/${ALI}/advance`]: () => basis, 'POST /staff-payments': (req: any) => entry({ id: 'e-9', ...req.body }) },
    });
    await screen.findByRole('table', { name: 'Personel ödemeleri' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Ödeme ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme ekle' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Kişi/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ali Kaya' }));
    // Maaşta görünmez.
    expect(api.find('GET', `/pay-estimates/${ALI}/advance`)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Kalem/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Avans' }));
    const box = await within(dialog).findByRole('region', { name: 'Avans için kalan' });
    expect(box).toHaveTextContent('₺15.000,00');
    expect(box).toHaveTextContent('₺11.000,00');
    expect(within(dialog).queryByText(/fazla\./)).not.toBeInTheDocument();
    // Tutar işverene maliyettir: forma kendiliğinden yazılmaz.
    expect(box).toHaveTextContent('net ücret daha azdır');
    expect(box).toHaveTextContent('14 gün için ücret kaydı yok');
    expect(within(box).queryByRole('button')).not.toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText(/Tutar/));
    await userEvent.type(within(dialog).getByLabelText(/Tutar/), '12.500');
    expect(within(dialog).getByText('Bu avans, bugüne kadar hak ettiğinden ₺1.500,00 fazla.')).toBeInTheDocument();
    // Ayı bilinmeyen maaş hesaba katılmaz ve söylenir; hak ettiğinden fazla aldıysa fazlası görünür.
    basis = { ...basis, available: 0, overdrawn: 50_000, undated: 3_000_000 };
    fireEvent.change(within(dialog).getByLabelText(/Ödeme tarihi/), { target: { value: '2026-12-03' } });
    expect(await within(dialog).findByText(/^₺30\.000,00 maaş ödemesinin dönemi yazılmamış/)).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Avans için kalan' })).toHaveTextContent('Hak ettiğinden fazla aldığı-₺500,00Avans için kalan₺0,00');
    expect(within(dialog).getByText('Bu avans, bugüne kadar hak ettiğinden ₺13.000,00 fazla.')).toBeInTheDocument();
    // Gün değişince yeniden sorulur; ücret kaydı yoksa söylenir.
    basis = { ...basis, priced: false };
    fireEvent.change(within(dialog).getByLabelText(/Ödeme tarihi/), { target: { value: '2026-12-02' } });
    expect(await within(dialog).findByText(/hak ettiği hesaplanamadı/)).toBeInTheDocument();
    expect(api.find('GET', `/pay-estimates/${ALI}/advance`).at(-1)?.query.get('day')).toBe('2026-12-02');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/staff-payments')[0].body).toMatchObject({ category: 'ADVANCE', amount: 1_250_000 }));
  });

  it('dönemin yalnızca bir ucu girilirse kaydetmez', async () => {
    const { api } = renderApp('/panel/personel-odemeleri', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /staff-payments': () => list() } });
    await screen.findByRole('table', { name: 'Personel ödemeleri' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Hak ediş ekle' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Hak ediş ekle' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: /Kişi/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ali Kaya' }));
    await userEvent.type(within(dialog).getByLabelText(/Tutar/), '100');
    await userEvent.type(within(dialog).getByLabelText(/Dönem başı/), '2026-11-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Dönemin başını ve sonunu birlikte girin.')).toBeInTheDocument();
    expect(api.find('POST', '/staff-payments')).toHaveLength(0);
  });

  it('silme onay ister; silinenler sekmesinden geri alınır', async () => {
    const { api } = renderApp('/panel/personel-odemeleri', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /staff-payments': (req: any) =>
          req.query.get('deleted') === 'true' ? list({ items: [entry({ deletedAt: '2026-12-01T10:00:00Z', deletedByName: 'Ayşe Yılmaz' })] }) : list(),
        'DELETE /staff-payments/e-1': {},
        'POST /staff-payments/e-1/restore': entry(),
      },
    });
    await screen.findByRole('table', { name: 'Personel ödemeleri' });
    await userEvent.click(screen.getAllByRole('button', { name: /kaydını sil$/ })[0]);
    const confirm = await screen.findByRole('dialog', { name: 'Kayıt silinsin mi?' });
    expect(confirm).toHaveTextContent(/Silinenler sekmesinden geri alınabilir/);
    await userEvent.click(within(confirm).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/staff-payments/e-1')).toHaveLength(1));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('tab', { name: 'Silinenler' }));
    expect(await screen.findByText(/Silen: Ayşe Yılmaz/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hak ediş ekle' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /geri al$/ }));
    await waitFor(() => expect(api.find('POST', '/staff-payments/e-1/restore')).toHaveLength(1));
  });

  it('kişi bakiyeleri: kalan ve fazla ödenen; satırdan kişinin kayıtlarına geçer', async () => {
    renderApp('/panel/personel-odemeleri?gorunum=bakiyeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /staff-payments': () => list(),
        'GET /staff-payments/balances': {
          to: null,
          rows: [
            { membershipId: ALI, personName: 'Ali Kaya', left: false, accrued: 3_000_000, paid: 500_000, balance: 2_500_000, lastPaymentDate: '2026-11-15' },
            { membershipId: AYSE, personName: 'Ayşe Demir', left: true, accrued: 0, paid: 10_000, balance: -10_000, lastPaymentDate: null },
          ],
          totals: { accrued: 3_000_000, paid: 510_000, balance: 2_490_000 },
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Kişi bakiyeleri' });
    expect(within(table).getByText('₺100,00 fazla ödendi')).toBeInTheDocument();
    expect(within(table).getByText('₺24.900,00')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Ali Kaya kayıtlarını aç' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?kisi=${ALI}`));
  });

  it('ücret izni olmayan panele döner ve menüde görmez', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PAYROLL_VIEW;
    delete access.permissions.PAYROLL_MANAGE;
    renderApp('/panel/personel-odemeleri', { ...signedIn, routes: signedInRoutes(access) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).queryByText('Personel ödemeleri')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Tahmini maaş')).not.toBeInTheDocument();
  });
});

describe('tahmini maaş ekranı', () => {
  it('tahmin uyarısı, kişi satırları, uyarılar; hak ediş olarak ekleme onayla', async () => {
    const { api } = renderApp('/panel/tahmini-maas?ay=2026-11', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /pay-estimates': summary,
        'POST /pay-estimates/accrue': { from: '2026-11-01', to: '2026-11-30', days: 30, created: 2, restored: 0, skipped: [{ membershipId: AYSE, personName: 'Ayşe Demir', reason: 'Ücret kaydı yok' }] },
      },
    });
    expect(await screen.findByText(/Tahmindir, resmi bordro değildir/)).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Tahmini maaş' });
    expect(within(table).getByText('₺29.400,00')).toBeInTheDocument();
    expect(within(table).getByText('Ücret kaydı yok')).toBeInTheDocument();
    expect(api.find('GET', '/pay-estimates')[0].query.get('month')).toBe('2026-11');
    expect(screen.getByText('1 kişinin tahmini henüz hak ediş olarak eklenmedi.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Hak ediş olarak ekle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Tahmin hak ediş olarak eklensin mi?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pay-estimates/accrue')).toHaveLength(1));
    expect(api.find('POST', '/pay-estimates/accrue')[0].body).toEqual({ month: '2026-11', businessId: BUSINESS_ID, overtimeMode: 'APPROVED' });
    expect(await screen.findByText(/2 hak ediş kaydı eklendi. Atlananlar: Ayşe Demir \(Ücret kaydı yok\)/)).toBeInTheDocument();
  });

  it('fazla mesai kaynağı ve ay adreste; kişi dökümü gün gün; PDF indirilir', async () => {
    const { api } = renderApp('/panel/tahmini-maas?ay=2026-11', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /pay-estimates': summary,
        [`GET /pay-estimates/${ALI}`]: (req: any) =>
          req.query.get('format') === 'pdf'
            ? 'pdf'
            : {
                ...meta,
                person: { ...row(), days: [day('2026-11-02', { note: null }), day('2026-11-03', { status: 'ABSENT', netMinutes: 0, total: -100_000, deduction: 100_000, note: 'Devamsız: günlük pay kesildi' })] },
                entries: [{ id: 'e-2', kind: 'PAYMENT', category: 'ADVANCE', amount: 500_000, entryDate: '2026-11-15', method: 'CASH', description: null, source: 'MANUAL' }],
              },
      },
    });
    await screen.findByRole('table', { name: 'Tahmini maaş' });
    await userEvent.click(screen.getByRole('combobox', { name: /Fazla mesai/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Puantajda sınırı aşan süre' }));
    await waitFor(() => expect(api.find('GET', '/pay-estimates').some((c) => c.query.get('overtimeMode') === 'TIMESHEET')).toBe(true));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', expect.stringContaining('mesai=TIMESHEET'));

    await userEvent.click(screen.getByRole('button', { name: 'Önceki ay' }));
    await waitFor(() => expect(api.find('GET', '/pay-estimates').some((c) => c.query.get('month') === '2026-10')).toBe(true));

    await userEvent.click(screen.getAllByRole('button', { name: 'Ali Kaya maaş dökümü' })[0]);
    const drawer = await screen.findByRole('region', { name: 'Maaş dökümü' });
    const days = await within(drawer).findByRole('table', { name: 'Gün gün döküm' });
    expect(within(days).getByText('Devamsız: günlük pay kesildi')).toBeInTheDocument();
    expect(within(drawer).getByText(/Avans/)).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('button', { name: 'Döküm PDF' }));
    await waitFor(() => expect(api.find('GET', `/pay-estimates/${ALI}`).some((c) => c.query.get('format') === 'pdf')).toBe(true));
  });
});

describe('personel kartı ödemeler sekmesi', () => {
  it('bakiye, son ödeme, banka; liste kişiye süzülü; tam listeye bağlantı', async () => {
    const c = card({}, { tabs: [{ key: 'overview', state: 'open' }, { key: 'payments', state: 'open' }] });
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=odemeler`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess(), c),
        [`GET /staff-payments/people/${ID}`]: { membershipId: ID, personName: 'Ali Demir', accrued: 3_000_000, paid: 500_000, balance: 2_500_000, lastPayment: { date: '2026-11-15', amount: 500_000, category: 'ADVANCE' }, bankName: 'Ziraat Bankası', salaryDay: 5, payType: 'MONTHLY', canManage: true },
        'GET /staff-payments': () => list({ people: [{ membershipId: ID, personName: 'Ali Demir', left: false }] }),
      },
    });
    expect(await screen.findByRole('tab', { name: 'Ödemeler' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Ziraat Bankası')).toBeInTheDocument();
    expect(screen.getByText('Maaş günü: ayın 5. günü')).toBeInTheDocument();
    expect(screen.getByText(/15 Kas 2026 · Avans/)).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Personel ödemeleri' });
    expect(within(table).queryByRole('columnheader', { name: 'Kişi' })).not.toBeInTheDocument();
    expect(api.find('GET', '/staff-payments').every((x) => x.query.get('membershipId') === ID)).toBe(true);
    expect(screen.getByRole('link', { name: 'Personel ödemelerinde aç' })).toHaveAttribute('href', `/panel/personel-odemeleri?kisi=${ID}`);
  });
});
