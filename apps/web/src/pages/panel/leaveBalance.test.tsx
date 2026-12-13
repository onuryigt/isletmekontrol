import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { LeaveBalanceRow, LeaveSettings, PersonLeaveBalance, WorkConditions } from '../../api/leaveTerms';
import type { Leave } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { balancesCsv, balanceTone, filterBalances, fmtDays, leaveLength, presetRange } from '../../lib/leaveTerms';
import { ACCOUNT_ID, fakeApi, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { card, detailRoutes, ID, member } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const row = (over: Partial<LeaveBalanceRow>): LeaveBalanceRow => ({
  membershipId: 'm-1',
  personName: 'Ayşe Yılmaz',
  roleName: 'Personel',
  branchNames: ['Kadıköy'],
  branchIds: ['b-1'],
  hiredOn: '2023-01-10',
  serviceYears: 3,
  status: 'OK',
  yearFrom: '2026-01-10',
  yearTo: '2027-01-09',
  entitled: 14,
  personalEntitlement: false,
  carriedIn: 4,
  adjustments: 0,
  used: 6,
  pending: 2,
  remaining: 12,
  remainingAfterPending: 10,
  nextAccrual: { date: '2027-01-10', days: 14 },
  usedThisCalendarYear: 6,
  condition: { weeklyDays: 6, dailyMinutes: 450, paidWeeklyOff: true, source: 'default' },
  onLeaveToday: null,
  ...over,
});

const leave = (over: Partial<Leave>): Leave => ({
  id: 'a1',
  membershipId: 'm-1',
  personName: 'Ayşe Yılmaz',
  type: 'ANNUAL',
  startDate: '2026-12-21',
  endDate: '2026-12-27',
  days: 7,
  workDays: 6,
  paid: true,
  deductsBalance: true,
  note: null,
  status: 'APPROVED',
  decidedAt: null,
  decisionNote: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});

const settings = (): LeaveSettings => {
  const policy = {
    daysTier1: 14,
    daysTier2: 20,
    daysTier3: 26,
    minDaysYoungOld: 20,
    waitFirstYear: true,
    maxCarryDays: null,
    excludeHolidays: true,
    defaultWeeklyDays: 6,
    defaultDailyMinutes: 450,
    defaultPaidWeeklyOff: true,
  };
  const t = (type: LeaveSettings['types'][number]['type'], label: string, paid: boolean, deductsBalance: boolean, requestable = true) => ({
    type,
    label,
    paid,
    deductsBalance,
    requestable,
    default: { paid, deductsBalance, requestable: true },
    customized: !requestable,
  });
  return {
    types: [t('ANNUAL', 'Yıllık izin', true, true), t('SICK', 'Hastalık / rapor', false, false), t('EXCUSE', 'Mazeret izni', true, false), t('UNPAID', 'Ücretsiz izin', false, false), t('OTHER', 'Diğer', false, false, false)],
    policy,
    defaults: policy,
    policyCustomized: false,
    legalNote: "Varsayılan izin süreleri İş Kanunu'nun asgari sürelerini esas alır. Bu bir hesap yardımıdır, hukuki danışmanlık değildir.",
    canEdit: true,
  };
};

describe('izin bakiyesi yardımcıları', () => {
  it('süre yazısı, bakiye durumu, süzgeç, CSV ve tarih kısayolları', () => {
    expect(leaveLength(leave({}))).toBe('6 iş günü (7 takvim günü)');
    expect(leaveLength(leave({ workDays: 0.5, startDate: '2026-12-21', endDate: '2026-12-21', days: 1, startTime: '09:00', endTime: '12:45' }))).toBe('09:00–12:45');
    expect(leaveLength(leave({ workDays: null, days: 3 }))).toBe('3 gün');
    expect(fmtDays(1.5)).toBe('1,5 gün');
    expect(balanceTone(row({}))).toBe('ok');
    expect(balanceTone(row({ remaining: -2 }))).toBe('negative');
    expect(balanceTone(row({ remaining: 30 }))).toBe('high');
    expect(balanceTone(row({ status: 'NO_HIRE_DATE', remaining: null }))).toBe('unknown');
    const rows = [row({}), row({ membershipId: 'm-2', personName: 'Can Demir', remaining: -1, branchIds: ['b-2'], branchNames: ['Moda'] }), row({ membershipId: 'm-3', personName: 'Deniz', status: 'NO_HIRE_DATE', remaining: null })];
    expect(filterBalances(rows, { q: 'can', branchId: '', only: '' }).map((r) => r.membershipId)).toEqual(['m-2']);
    expect(filterBalances(rows, { q: '', branchId: 'b-2', only: '' }).map((r) => r.membershipId)).toEqual(['m-2']);
    expect(filterBalances(rows, { q: '', branchId: '', only: 'noHire' }).map((r) => r.membershipId)).toEqual(['m-3']);
    expect(filterBalances(rows, { q: '', branchId: '', only: 'negative' }).map((r) => r.membershipId)).toEqual(['m-2']);
    const csv = balancesCsv([row({ remaining: 1.5 })]);
    expect(csv.split('\n')[0]).toContain('Kişi;Şube;İşe giriş');
    expect(csv.split('\n')[1]).toContain(';1,5;');
    const now = new Date(2026, 11, 13);
    expect(presetRange('thisMonth', now)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('lastMonth', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetRange('thisYear', now)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
});

describe('izinler ekranı: 40. aşama', () => {
  it('bakiyeler sekmesi: hak, kullanılan, kalan ve işe giriş tarihi eksik uyarısı', async () => {
    const routes = {
      ...signedInRoutes(ownerAccess()),
      'GET /leaves': [],
      'GET /leave-balances': {
        asOf: '2026-12-13',
        rows: [row({}), row({ membershipId: 'm-2', personName: 'Can Demir', status: 'NO_HIRE_DATE', hiredOn: null, serviceYears: null, entitled: null, remaining: null, used: null, carriedIn: null, adjustments: null, nextAccrual: null })],
        totals: { people: 2, noHireDate: 1, entitled: 14, used: 6, pending: 2, remaining: 12, negative: 0, highRemaining: 0 },
        canManage: true,
      },
    };
    renderApp('/panel/izinler?sekme=bakiyeler', { ...signedIn, routes });
    const table = await screen.findByRole('table', { name: 'İzin bakiyeleri' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('Ayşe Yılmaz');
    expect(rows[1]).toHaveTextContent('12 gün');
    expect(rows[2]).toHaveTextContent('Girilmemiş');
    expect(screen.getByText(/1 kişinin işe giriş tarihi girilmemiş/)).toBeInTheDocument();
    await userEvent.click(rows[1]);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-1'));
  });

  it('izin ata: canlı ön izleme, vardiya çakışmasında seçim ister, seçimle gönderir', async () => {
    const api = fakeApi({});
    const routes = {
      ...signedInRoutes(ownerAccess()),
      'GET /leaves': [],
      'GET /members': [member('m-1', 'Ayşe Yılmaz')],
      'GET /leave-settings': settings(),
      'GET /leaves/preview': {
        membershipId: 'm-1',
        personName: 'Ayşe Yılmaz',
        calendarDays: 7,
        workDays: 5,
        hourly: false,
        dailyMinutes: 450,
        offDays: [{ day: '2026-12-27', reason: 'REST' }, { day: '2026-12-25', reason: 'HOLIDAY', name: 'Bayram' }],
        paid: true,
        deductsBalance: true,
        balance: { status: 'OK', remaining: 12, afterThis: 7 },
        overlap: null,
        shifts: [{ id: 's1', startsAt: '2026-12-22T06:00:00Z', endsAt: '2026-12-22T14:00:00Z', branchName: 'Kadıköy' }],
      },
      'POST /leaves/assign': (req: { body: unknown }) => {
        api.calls.push({ method: 'POST', path: '/leaves/assign', body: req.body, query: new URLSearchParams(), headers: {} });
        return { ...leave({}), assigned: true, removedShifts: 1, keptShifts: 0 };
      },
    };
    renderApp('/panel/izinler', { ...signedIn, routes });
    await userEvent.click(await screen.findByRole('button', { name: 'İzin ata' }));
    const dialog = await screen.findByRole('dialog', { name: 'İzin ata' });
    fireEvent.mouseDown(within(dialog).getByLabelText(/Kişi/));
    await userEvent.click(await screen.findByRole('option', { name: 'Ayşe Yılmaz' }));
    const summary = await within(dialog).findByLabelText('İzin özeti', {}, { timeout: 3000 });
    expect(summary).toHaveTextContent('5 gün iş günü');
    expect(summary).toHaveTextContent('Bayram');
    expect(summary).toHaveTextContent('bu izinden sonra 7 gün');
    const submit = within(dialog).getByRole('button', { name: 'İzni ata' });
    expect(submit).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('Vardiyaları kaldır'));
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    expect(await screen.findByText('İzin atandı, 1 vardiya kaldırıldı.')).toBeInTheDocument();
    expect(api.calls[0].body).toMatchObject({ membershipId: 'm-1', type: 'ANNUAL', shifts: 'remove' });
  });

  it('tümü sekmesi: iş günü ve ücret sütunu; onaylı izin nedenle iptal edilir', async () => {
    let revokeBody: unknown;
    const routes = {
      ...signedInRoutes(ownerAccess()),
      'GET /leaves': [leave({}), leave({ id: 'p1', status: 'PENDING', type: 'UNPAID', paid: false, workDays: 2, days: 2, startDate: '2026-12-29', endDate: '2026-12-30' })],
      'POST /leaves/a1/revoke': (req: { body: unknown }) => {
        revokeBody = req.body;
        return { ...leave({}), status: 'CANCELLED', revoked: true };
      },
    };
    renderApp('/panel/izinler?sekme=tumu', { ...signedIn, routes });
    const table = await screen.findByRole('table', { name: 'İzin talepleri' });
    expect(table).toHaveTextContent('6 iş günü (7 takvim günü)');
    expect(table).toHaveTextContent('Ücretsiz');
    const buttons = within(table).getAllByRole('button', { name: 'İptal et' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'İzni iptal et' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/İptal nedeni/), 'Plan değişti');
    await userEvent.click(confirm);
    expect(await screen.findByText('İzin iptal edildi.')).toBeInTheDocument();
    expect(revokeBody).toEqual({ note: 'Plan değişti' });
    // Tarih kısayolu süzgeci adrese yazar.
    await userEvent.click(screen.getByRole('button', { name: 'Bu ay' }));
    await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).toContain('bas='));
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain('sekme=tumu');
  });

  it('ayarlar: yasal not, tür ayarları kaydedilir, varsayılana dönüş onay ister', async () => {
    const puts: unknown[] = [];
    const routes = {
      ...signedInRoutes(ownerAccess()),
      'GET /leaves': [],
      'GET /leave-settings': settings(),
      'PUT /leave-settings': (req: { body: unknown }) => {
        puts.push(req.body);
        return settings();
      },
    };
    renderApp('/panel/izinler?sekme=ayarlar', { ...signedIn, routes });
    expect(await screen.findByText(/hukuki danışmanlık değildir/)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Hastalık / rapor ücretli'));
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect((puts[0] as { types: { type: string; paid: boolean }[] }).types.find((t) => t.type === 'SICK')!.paid).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Varsayılana dön' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Varsayılana dön' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toEqual({ reset: true });
  });
});

describe('personel: izin bakiyesi ve talep formu', () => {
  it('bakiyeyi gösterir, yalnız yöneticinin atadığı türü listelemez, saatlik izin gönderir', async () => {
    let created: unknown;
    const today = dayKey(new Date());
    const routes = {
      ...signedInRoutes(staffAccess()),
      'GET /leaves/mine': [leave({ id: 'x', assigned: true, startDate: dayKey(addDays(new Date(), 30)), endDate: dayKey(addDays(new Date(), 36)) })],
      'GET /leave-settings': { ...settings(), canEdit: false },
      'GET /leave-balances/me': {
        membershipId: 'm-staff',
        personName: 'Ayşe',
        today,
        status: 'OK',
        hiredOn: '2023-01-10',
        serviceYears: 3,
        current: { index: 3, from: '2026-01-10', to: '2027-01-09', serviceYears: 3, entitled: 14, legalEntitled: 14, personal: false, ageMinimum: false, carriedIn: 0, adjustments: 0, used: 2, pending: 0, remaining: 12, },
        years: [],
        nextAccrual: { date: '2027-01-10', days: 14 },
        remainingAfterPending: 12,
        usedThisCalendarYear: 2,
        pendingTotal: 0,
        adjustments: [],
        leaves: [],
        legalNote: '',
        canManage: false,
      } satisfies PersonLeaveBalance,
      'POST /leaves': (req: { body: unknown }) => {
        created = req.body;
        return reply(201, leave({ id: 'n1', status: 'PENDING' }));
      },
    };
    renderApp('/m/izin', { ...signedIn, routes });
    expect(await screen.findByLabelText('Yıllık izin bakiyesi')).toHaveTextContent('Kalan 12 gün');
    expect(screen.getByText(/yöneticiniz ekledi/)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('İzin türü'));
    const options = await screen.findAllByRole('option');
    expect(options.some((o) => o.textContent?.startsWith('Diğer'))).toBe(false);
    await userEvent.click(options.find((o) => o.textContent?.startsWith('Mazeret izni'))!);
    expect(screen.getByText(/Ücretli izin\./)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Saatlik izin (günün bir bölümü)'));
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '11:30' } });
    await userEvent.click(screen.getByRole('button', { name: 'Talep gönder' }));
    await waitFor(() => expect(created).toBeTruthy());
    expect(created).toMatchObject({ type: 'EXCUSE', startDate: today, endDate: today, startTime: '09:00', endTime: '11:30' });
  });
});

describe('personel kartı: çalışma koşulları', () => {
  it('geçerli koşulu, geçmişi ve yasal hakkın altındaki kişisel hakkı gösterir; yeni koşul kaydedilir', async () => {
    let saved: unknown;
    const conditions: WorkConditions = {
      membershipId: ID,
      personName: 'Ali Demir',
      today: '2026-12-13',
      current: { weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true, annualLeaveDays: 10, overtimeRatePct: 200, source: 'person', versionId: 'v1', effectiveFrom: '2026-01-01' },
      offWeekdays: [6, 7],
      restDay: 7,
      weeklyMinutes: 2700,
      legalAnnualLeaveDays: 14,
      versions: [{ id: 'v1', effectiveFrom: '2026-01-01', weeklyDays: 5, dailyMinutes: 540, paidWeeklyOff: true, annualLeaveDays: 10, overtimeRatePct: 200, note: 'Sözleşme', state: 'CURRENT', belowLegal: true }],
      defaults: { weeklyDays: 6, dailyMinutes: 450, paidWeeklyOff: true },
      canEdit: true,
    };
    const routes = {
      ...detailRoutes(ownerAccess(), card()),
      [`GET /work-conditions/${ID}`]: conditions,
      [`POST /work-conditions/${ID}`]: (req: { body: unknown }) => {
        saved = req.body;
        return conditions;
      },
    };
    renderApp(`/panel/kisiler/${ID}?sekme=calisma-kosullari`, { ...signedIn, routes });
    expect(await screen.findByText(/Haftada 5 gün · günde 9 sa · hafta tatili ücretli/)).toBeInTheDocument();
    expect(screen.getByText(/İzin günü: Cumartesi, Pazar/)).toBeInTheDocument();
    expect(screen.getByText('10 gün (yasal hakkın altında)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yeni koşul ekle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.clear(within(dialog).getByLabelText('Günlük saat'));
    await userEvent.type(within(dialog).getByLabelText('Günlük saat'), '7,5');
    await userEvent.clear(within(dialog).getByLabelText('Yıllık izin günü (kişiye özel)'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(saved).toBeTruthy());
    expect(saved).toMatchObject({ weeklyDays: 5, dailyMinutes: 450, annualLeaveDays: null, overtimeRatePct: 200 });
  });
});
