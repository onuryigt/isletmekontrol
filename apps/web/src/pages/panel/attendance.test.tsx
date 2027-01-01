import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AttendanceRecord, MissedShift } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { activeAttendancePreset, attendancePreset, filterRecords, groupByDay, minutesText, personTotals, planStats } from './attendanceInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const rec = (over: Partial<AttendanceRecord>): AttendanceRecord => ({
  id: 'a1',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  membershipId: 'm-1',
  personName: 'Ayşe Yılmaz',
  clockInAt: '2026-12-12T06:00:00Z',
  clockOutAt: '2026-12-12T14:00:00Z',
  clockInDistanceM: null,
  clockOutDistanceM: null,
  source: 'SELF',
  note: null,
  edited: false,
  grossMinutes: 480,
  breakMinutes: 0,
  unpaidBreakMinutes: 0,
  netMinutes: 480,
  breaks: [],
  openBreak: null,
  longBreaks: 0,
  plan: null,
  ...over,
});
const plan = (lateMinutes = 0, earlyLeaveMinutes = 0, shiftId = 's1') => ({
  shiftId,
  startsAt: '2026-12-12T06:00:00Z',
  endsAt: '2026-12-12T14:00:00Z',
  lateMinutes,
  earlyLeaveMinutes,
});
const missed = (over: Partial<MissedShift>): MissedShift => ({
  shiftId: 'x1',
  membershipId: 'm-3',
  personName: 'Berk Su',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  startsAt: '2026-12-12T09:00:00Z',
  endsAt: '2026-12-12T17:00:00Z',
  state: 'ABSENT',
  ...over,
});

describe('giriş-çıkış yardımcıları', () => {
  const list = [
    rec({ id: 'a', plan: plan(12, 0, 's1') }),
    rec({ id: 'b', membershipId: 'm-2', personName: 'Can Demir', plan: plan(0, 30, 's2'), netMinutes: 450 }),
    rec({ id: 'c', membershipId: 'm-2', personName: 'Can Demir', clockInAt: '2026-12-13T06:00:00Z', clockOutAt: null, source: 'MANAGER' }),
    rec({ id: 'd', plan: plan(0, 0, 's3'), clockInAt: '2026-12-13T06:00:00Z' }),
  ];

  it('plan özeti: geç giriş, erken çıkış, zamanında oranı, vardiyasız', () => {
    expect(planStats(list)).toEqual({ planned: 3, unplanned: 1, late: 1, lateMinutes: 12, early: 1, earlyMinutes: 30, onTimeRate: 67 });
    expect(planStats([]).onTimeRate).toBeNull();
  });

  it('süzgeç: tür ve kişi/şube araması', () => {
    const ids = (kind: Parameters<typeof filterRecords>[1]['kind'], q = '') => filterRecords(list, { q, kind }, (r) => r.id === 'c').map((r) => r.id);
    expect(ids('LATE')).toEqual(['a']);
    expect(ids('EARLY')).toEqual(['b']);
    expect(ids('UNPLANNED')).toEqual(['c']);
    expect(ids('MANUAL')).toEqual(['c']);
    expect(ids('MISSING')).toEqual(['c']);
    expect(ids('ALL', 'can')).toEqual(['b', 'c']);
    expect(ids('ALL', 'KADIKÖY')).toHaveLength(4);
  });

  it('güne göre gruplar: en yeni gün başta, kapanmış kayıtların net süresi', () => {
    const groups = groupByDay(list);
    expect(groups.map((g) => [g.day, g.records.map((r) => r.id), g.netMinutes, g.people])).toEqual([
      [dayKey(new Date('2026-12-13T06:00:00Z')), ['c', 'd'], 480, 2],
      [dayKey(new Date('2026-12-12T06:00:00Z')), ['a', 'b'], 930, 2],
    ]);
  });

  it('kişi toplamları: gün, net süre, geç, erken, gelmedi', () => {
    expect(personTotals(list, [missed({}), missed({ shiftId: 'x2', state: 'NOT_ARRIVED' })])).toEqual([
      { membershipId: 'm-1', name: 'Ayşe Yılmaz', days: 2, minutes: 960, late: 1, lateMinutes: 12, early: 0, absent: 0 },
      { membershipId: 'm-3', name: 'Berk Su', days: 0, minutes: 0, late: 0, lateMinutes: 0, early: 0, absent: 1 },
      { membershipId: 'm-2', name: 'Can Demir', days: 1, minutes: 450, late: 0, lateMinutes: 0, early: 1, absent: 0 },
    ]);
  });

  it('hazır aralıklar ve süre metni', () => {
    const now = new Date(2026, 11, 13, 10);
    expect(attendancePreset('today', now)).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(attendancePreset('yesterday', now)).toEqual({ from: '2026-12-12', to: '2026-12-12' });
    expect(attendancePreset('last-7', now)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(attendancePreset('last-week', now)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(activeAttendancePreset({ from: '2026-12-07', to: '2026-12-13' }, now)).toBe('last-7');
    expect(minutesText(12)).toBe('12 dk');
    expect(minutesText(65)).toBe('1 sa 5 dk');
    expect(minutesText(120)).toBe('2 sa');
  });
});

describe('Giriş-çıkış ekranı', () => {
  const day = (h: number, m = 0, back = 1) => {
    const d = addDays(new Date(), -back);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };

  it('çıkışı henüz yapılmayan kişiyi içeride gösterir, açık süreyi net toplama katmaz', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [
          rec({ personName: 'Deneme Görevlisi', plan: plan(), clockOutAt: null, missingClockOut: false, netMinutes: 481 }),
        ],
        'GET /attendance/missed': [],
        'GET /attendance/breaks': { rows: [], people: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('İçeride')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Şu an içeride' })).toHaveTextContent('1 kişi');
    expect(screen.getByRole('region', { name: 'Bu aralıkta net çalışma' })).toHaveTextContent('0 dk');
  });

  it('kaydı vardiyasıyla gösterir: geç giriş, erken çıkış, vardiyasız; gelmeyenler ayrı', async () => {
    const shift = { shiftId: 's1', startsAt: day(9), endsAt: day(17) };
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [
          rec({ id: 'a', clockInAt: day(9, 12), clockOutAt: day(16, 30), plan: { ...shift, lateMinutes: 12, earlyLeaveMinutes: 30 } }),
          rec({ id: 'b', membershipId: 'm-2', personName: 'Can Demir', clockInAt: day(11), clockOutAt: day(15), plan: null }),
        ],
        'GET /attendance/missed': [missed({ startsAt: day(12), endsAt: day(20) })],
        'GET /attendance/breaks': { rows: [], people: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Giriş-çıkış kayıtları' });
    expect(within(table).getByText('09:00–17:00')).toBeInTheDocument();
    expect(within(table).getByText('12 dk geç')).toBeInTheDocument();
    expect(within(table).getByText('30 dk erken')).toBeInTheDocument();
    expect(within(table).getByText('Vardiyasız')).toBeInTheDocument();

    expect(await screen.findByRole('region', { name: 'Gelmedi' })).toHaveTextContent('1 vardiya');
    expect(screen.getByRole('region', { name: 'Geç giriş' })).toHaveTextContent('1 kez');
    expect(screen.getByRole('region', { name: 'Geç giriş' })).toHaveTextContent('1 erken çıkış');
    const absent = screen.getByRole('table', { name: 'Gelmeyen vardiyalar' });
    expect(within(absent).getByText('Berk Su')).toBeInTheDocument();
    expect(within(absent).getByText('12:00–20:00')).toBeInTheDocument();

    const totals = screen.getByRole('table', { name: 'Kişi bazında toplam' });
    expect(within(totals).getByText('1 kez · 12 dk')).toBeInTheDocument();
    expect(within(totals).getByText('1 vardiya')).toBeInTheDocument();
  });

  it('vardiyası başlayıp giriş yapmayanı uyarır; türe göre süzer; kişi kartına gider', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [
          rec({ id: 'a', clockInAt: day(9, 12), clockOutAt: day(17), plan: { shiftId: 's1', startsAt: day(9), endsAt: day(17), lateMinutes: 12, earlyLeaveMinutes: 0 } }),
          rec({ id: 'b', membershipId: 'm-2', personName: 'Can Demir', clockInAt: day(10), clockOutAt: day(15), plan: null }),
        ],
        'GET /attendance/missed': [missed({ state: 'NOT_ARRIVED', personName: 'Deniz Ak', startsAt: day(9, 0, 0), endsAt: day(23, 0, 0) })],
        'GET /attendance/breaks': { rows: [], people: [] },
      },
    });
    expect(await screen.findByRole('status', { name: 'Vardiyası başladı, giriş yok' })).toHaveTextContent('Deniz Ak (09:00, Kadıköy)');
    const table = screen.getByRole('table', { name: 'Giriş-çıkış kayıtları' });
    await userEvent.click(screen.getByRole('button', { name: 'Geç giriş' }));
    await waitFor(() => expect(within(table).queryByText('Can Demir')).not.toBeInTheDocument());
    expect(within(table).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Vardiyasız' }));
    await userEvent.click(await within(table).findByRole('button', { name: 'Can Demir' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-2'));
  });

  it('gelmeyen vardiyadan kayıt eklerken kişi, gün ve saatler dolu gelir; elle yazılan saat korunur', async () => {
    const { api } = renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [], 'GET /attendance/breaks': { rows: [], people: [] },
        'GET /attendance/missed': [missed({ startsAt: day(5), endsAt: day(13) })],
        [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: missed({}).membershipId, fullName: 'Berk Su' }],
        'POST /attendance': {},
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Berk Su, .*: kayıt ekle$/ }));
    const form = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(form.getByLabelText('Giriş')).toHaveValue('05:00'));
    expect(form.getByLabelText('Çıkış')).toHaveValue('13:00');
    expect(form.getByRole('status')).toHaveTextContent('05:00–13:00');
    fireEvent.change(form.getByLabelText('Giriş'), { target: { value: '05:20' } });
    expect(form.getByLabelText('Çıkış')).toHaveValue('13:00');
    await userEvent.click(form.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/attendance')[0]?.body).toMatchObject({ membershipId: missed({}).membershipId, clockInAt: day(5, 20), clockOutAt: day(13) }));
  });

  it('aynı gün iki vardiyası olanda dokunulan vardiyanın saatleri gelir', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [], 'GET /attendance/breaks': { rows: [], people: [] },
        'GET /attendance/missed': [missed({ shiftId: 'aksam', startsAt: day(18), endsAt: day(22, 30) }), missed({ shiftId: 'ogle', startsAt: day(10), endsAt: day(14) })],
        [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: missed({}).membershipId, fullName: 'Berk Su' }],
      },
    });
    const buttons = await screen.findAllByRole('button', { name: /^Berk Su, .*: kayıt ekle$/ });
    const noon = buttons.find((b) => b.closest('li, tr, [role=listitem]')!.textContent!.includes('10:00'))!;
    await userEvent.click(noon);
    const form = within(await screen.findByRole('dialog'));
    expect(form.getByLabelText('Giriş')).toHaveValue('10:00');
    expect(form.getByLabelText('Çıkış')).toHaveValue('14:00');
  });

  it('elle açılan pencerede vardiya gelmeden varsayılan saat kaydedilmez', async () => {
    let answer = (_: unknown) => {};
    let asked = 0;
    const slow = new Promise((ok) => { answer = ok; });
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [], 'GET /attendance/breaks': { rows: [], people: [] },
        'GET /attendance/missed': () => (asked++ === 0 ? [] : slow),
        [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: missed({}).membershipId, fullName: 'Berk Su' }],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kayıt ekle' }));
    const form = within(await screen.findByRole('dialog'));
    fireEvent.change(form.getByLabelText('Gün'), { target: { value: dayKey(new Date(day(10))) } });
    await userEvent.click(form.getByRole('combobox', { name: /Kişi/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Berk Su' }));
    expect(form.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    answer([missed({ startsAt: day(10), endsAt: day(14) })]);
    await waitFor(() => expect(form.getByLabelText('Giriş')).toHaveValue('10:00'));
    expect(form.getByRole('button', { name: 'Kaydet' })).toBeEnabled();
  });

  it('müdür kendi gelmeyen vardiyasında kayıt ekleyemez, kişi listesinde kendini görmez', async () => {
    const access = { ...ownerAccess(), role: { ...ownerAccess().role, isOwner: false } };
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /attendance': [], 'GET /attendance/breaks': { rows: [], people: [] },
        'GET /attendance/missed': [
          missed({ shiftId: 's-ben', membershipId: access.membershipId, personName: 'Müdür Kendi', startsAt: day(5), endsAt: day(13) }),
          missed({ startsAt: day(5), endsAt: day(13) }),
        ],
        [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: missed({}).membershipId, fullName: 'Berk Su' }, { membershipId: access.membershipId, fullName: 'Müdür Kendi' }],
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Berk Su, .*: kayıt ekle$/ }));
    expect(screen.queryByRole('button', { name: /^Müdür Kendi, .*: kayıt ekle$/ })).toBeNull();
    const person = within(await screen.findByRole('dialog')).getByLabelText(/^Kişi/);
    await waitFor(() => expect(person).not.toHaveAttribute('aria-disabled'));
    await userEvent.click(person);
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Berk Su']);
  });

  it('hazır aralık seçince tarihleri değiştirip yeniden ister', async () => {
    const { api } = renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [], 'GET /attendance/missed': [] },
    });
    const last7 = await screen.findByRole('button', { name: 'Son 7 gün' });
    expect(last7).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Dün' }));
    expect(screen.getByRole('button', { name: 'Dün' })).toHaveAttribute('aria-pressed', 'true');
    const y = addDays(new Date(), -1);
    y.setHours(0, 0, 0, 0);
    await waitFor(() => expect(api.find('GET', '/attendance').some((c) => c.query.get('from') === y.toISOString())).toBe(true));
    expect(api.find('GET', '/attendance/missed').some((c) => c.query.get('from') === y.toISOString())).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Kayıt ekle' }));
    const form = within(await screen.findByRole('dialog'));
    expect(form.getByLabelText('Gün')).toHaveValue(dayKey(y));
    expect(form.getByLabelText('Şube')).toHaveValue('Kadıköy');
  });

  it('telefonda her kayıt karttır: saatler, geç giriş ve düzenleme yana kaydırmadan görünür', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
    try {
      renderApp('/panel/giris-cikis', {
        ...signedIn,
        routes: {
          ...signedInRoutes(ownerAccess()),
          'GET /attendance': [rec({ clockInAt: day(9), clockOutAt: day(17), breakMinutes: 30, netMinutes: 450, note: 'Kapıda bekledi', plan: { ...plan(12), startsAt: day(9), endsAt: day(17) } })],
          'GET /attendance/missed': [],
          'GET /attendance/breaks': { rows: [], people: [] },
        },
      });
      const card = await screen.findByRole('listitem', { name: 'Ayşe Yılmaz' });
      expect(screen.queryByRole('table', { name: 'Giriş-çıkış kayıtları' })).toBeNull();
      expect(within(card).getAllByText('09:00–17:00')).toHaveLength(2);
      expect(within(card).getByText('12 dk geç')).toBeInTheDocument();
      expect(within(card).getByText('7 sa 30 dk')).toBeInTheDocument();
      expect(within(card).getByText('Kapıda bekledi')).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: 'Ayşe Yılmaz kaydını düzenle' })).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
});
