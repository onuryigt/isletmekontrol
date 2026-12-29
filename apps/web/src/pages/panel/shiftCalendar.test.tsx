import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { StaffingGaps } from '../../api/phase41';
import type { Shift, ShiftWeekSummary } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { dayCellLabel, dayExtras, dayTimeline, dayTotalsOf, draftTotalsOf, monthGrid, parseDay } from './ShiftCalendarViews';
import { shiftSourceLabel } from './ShiftOrigin';
import { draftBadge, type ShiftDraft } from './ShiftDrafts';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString();
const shift = (id: string, membershipId: string, personName: string, day: string, start: string, end: string, extra: Partial<Shift> = {}): Shift => {
  const s = new Date(`${day}T${start}:00`);
  let e = new Date(`${day}T${end}:00`);
  if (e <= s) e = addDays(e, 1);
  return { id, branchId: BRANCH_ID, branchName: 'Merkez', membershipId, personName, startsAt: s.toISOString(), endsAt: e.toISOString(), note: null, ...extra };
};

describe('takvim hesapları', () => {
  it('ay ızgarası Pazartesi başlar, ayın tamamını tam haftalarla kapsar', () => {
    // Aralık 2026: 1'i Salı, 31'i Perşembe.
    const grid = monthGrid(new Date(2026, 11, 15));
    expect(grid).toHaveLength(35);
    expect(dayKey(grid[0])).toBe('2026-11-30');
    expect(dayKey(grid[34])).toBe('2027-01-03');
    // Şubat 2027: 1'i Pazartesi, 28'i Pazar → tam 4 hafta.
    expect(monthGrid(new Date(2027, 1, 10))).toHaveLength(28);
    // Ağustos 2027: 1'i Pazar → 6 hafta.
    expect(monthGrid(new Date(2027, 7, 1))).toHaveLength(42);
  });

  it('gün anahtarını okur, geçersizi reddeder', () => {
    expect(dayKey(parseDay('2026-12-21')!)).toBe('2026-12-21');
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('dün')).toBeNull();
    expect(parseDay(null)).toBeNull();
  });

  it('gün toplamı: vardiya, kişi ve saat', () => {
    const t = dayTotalsOf([
      shift('a', 'm-1', 'Ayşe', '2026-12-21', '09:00', '17:00'),
      shift('b', 'm-1', 'Ayşe', '2026-12-21', '18:00', '20:00'),
      shift('c', 'm-2', 'Can', '2026-12-21', '12:00', '16:30'),
    ]).get('2026-12-21')!;
    expect(t).toEqual({ count: 3, people: 2, hours: 14.5 });
  });

  it('zaman çizelgesi: çakışma, gece yarısını aşan vardiya, eksen ve kapsama', () => {
    const day = new Date(2026, 11, 21);
    const tl = dayTimeline(
      [
        shift('a', 'm-1', 'Ayşe', '2026-12-21', '09:00', '17:00'),
        shift('b', 'm-1', 'Ayşe', '2026-12-21', '16:00', '18:00'),
        shift('c', 'm-2', 'Can', '2026-12-21', '20:00', '02:00'),
        shift('d', 'm-3', 'Deniz', '2026-12-20', '22:00', '06:00'),
        shift('e', 'm-4', 'Ece', '2026-12-22', '09:00', '17:00'),
      ],
      day,
    );
    expect(tl.rows.map((r) => r.personName)).toEqual(['Deniz', 'Ayşe', 'Can']);
    const ayse = tl.rows.find((r) => r.membershipId === 'm-1')!;
    expect(ayse.blocks.every((b) => b.overlap)).toBe(true);
    const can = tl.rows.find((r) => r.membershipId === 'm-2')!.blocks[0];
    expect(can).toMatchObject({ from: 20 * 60, to: 1440, after: true, before: false });
    const deniz = tl.rows.find((r) => r.membershipId === 'm-3')!.blocks[0];
    expect(deniz).toMatchObject({ from: 0, to: 6 * 60, before: true });
    expect(tl.startHour).toBe(0);
    expect(tl.endHour).toBe(24);
    expect(tl.coverage[3]).toBe(1); // 03:00 yalnız Deniz
    expect(tl.coverage[16]).toBe(1); // 16:00 Ayşe (iki vardiya, tek kişi)
    expect(tl.totals).toMatchObject({ count: 4, people: 3 });
  });

  it('boş günde eksen en az 8 saat', () => {
    const tl = dayTimeline([shift('a', 'm-1', 'Ayşe', '2026-12-21', '10:00', '12:00')], new Date(2026, 11, 21));
    expect(tl.endHour - tl.startHour).toBe(8);
    expect(tl.startHour).toBe(10);
  });

  it('gün hücresinin ekran okuyucu metni izin ve kadro açığını söyler', () => {
    const x = dayExtras(
      '2026-12-21',
      [
        {
          leaves: [
            { id: 'l1', membershipId: 'm-2', personName: 'Can', type: 'ANNUAL', status: 'APPROVED', startDate: '2026-12-21', endDate: '2026-12-21', days: ['2026-12-21'] },
            { id: 'l2', membershipId: 'm-3', personName: 'Deniz', type: 'SICK', status: 'PENDING', startDate: '2026-12-21', endDate: '2026-12-22', days: ['2026-12-21', '2026-12-22'] },
          ],
          offDays: [],
        } as unknown as ShiftWeekSummary,
      ],
      [{ items: [{ ruleId: 'r', day: '2026-12-21', kind: 'UNDER', start: '12:00', end: '14:00', required: 3, planned: 1, mode: 'WARN', message: '12:00–14:00 arası 3 kişi gerekir, 1 planlı.' }] } as unknown as StaffingGaps],
    );
    expect(x.leaves).toHaveLength(2);
    expect(dayCellLabel(new Date(2026, 11, 21), { count: 2, people: 2, hours: 16 }, x)).toBe(
      '21 Aralık Pazartesi: 2 vardiya, 2 kişi, 16 sa, 1 kişi izinli, 1 izin talebi, kadro eksik. Günü aç',
    );
    expect(dayCellLabel(new Date(2026, 11, 22), undefined, { leaves: [], holiday: null, gaps: [] })).toBe('22 Aralık Salı: plan yok. Günü aç');
  });
});

// ---------------------------------------------------------------------------
// Ekran
// ---------------------------------------------------------------------------

const today = new Date();
const todayKey = dayKey(today);
const monday = dayKey(startOfWeek(today));
const staff = [
  { membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Garson' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Barista' },
  { membershipId: 'm-3', fullName: 'Deniz Kaya', roleName: 'Garson' },
];
const dayShifts: Shift[] = [
  shift('s1', 'm-1', 'Ayşe Yılmaz', todayKey, '09:00', '17:00'),
  shift('s2', 'm-1', 'Ayşe Yılmaz', todayKey, '16:00', '19:00'),
  shift('s3', 'm-2', 'Can Demir', todayKey, '12:00', '20:00', { note: 'Kasa' }),
];

function weekSummary(weekStart: string): ShiftWeekSummary {
  const days = Array.from({ length: 7 }, (_, i) => dayKey(addDays(new Date(`${weekStart}T00:00:00`), i)));
  return {
    branchId: BRANCH_ID,
    weekStart,
    timeZone: 'Europe/Istanbul',
    weeklyLimitMinutes: 2700,
    costVisible: false,
    salesVisible: false,
    lookbackWeeks: 4,
    people: [],
    leaves: days.includes(todayKey)
      ? [{ id: 'l1', membershipId: 'm-3', personName: 'Deniz Kaya', type: 'ANNUAL', status: 'APPROVED', startDate: todayKey, endDate: todayKey, days: [todayKey] }]
      : [],
    offDays: [],
    days: days.map((date, i) => ({
      date,
      weekday: i + 1,
      plannedMinutes: 0,
      people: 0,
      coverage: Array.from({ length: 24 }, () => 0),
      plannedCost: 0,
      expectedNet: null,
      expectedHours: null,
      basisDays: 0,
      ratio: null,
    })),
    missingRates: [],
    totals: { plannedMinutes: 0, plannedCost: 0, expectedNet: null, ratio: null, overLimit: 0 },
  } as unknown as ShiftWeekSummary;
}

const gaps = (weekStart: string): StaffingGaps => ({
  branchId: BRANCH_ID,
  weekStart,
  ruleCount: 1,
  under: weekStart === monday ? 1 : 0,
  over: 0,
  items:
    weekStart === monday
      ? [{ ruleId: 'r1', day: todayKey, kind: 'UNDER', start: '20:00', end: '22:00', required: 2, planned: 0, mode: 'WARN', message: '20:00–22:00 arası 2 kişi gerekir, plan yok.' }]
      : [],
});

const calendarRoutes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(ownerAccess()),
  'GET /shifts': dayShifts,
  'GET /shifts/week-summary': (req: { query: URLSearchParams }) => weekSummary(req.query.get('weekStart')!),
  'GET /planning/staffing-gaps': (req: { query: URLSearchParams }) => gaps(req.query.get('weekStart')!),
  [`GET /branches/${BRANCH_ID}/staff`]: staff,
  'GET /planning/quick-shifts': [],
  'GET /planning/stations': [],
  'GET /shift-suggestions': [],
  'GET /shift-drafts': [],
  ...extra,
});

const search = () => new URLSearchParams(screen.getByTestId('location').dataset.search ?? '');

describe('vardiya planı: ay görünümü', () => {
  it('günlerde vardiya, kişi, saat, izin ve kadro açığını gösterir; güne tıklayınca gün görünümü açılır', async () => {
    const { api } = renderApp(`/panel/vardiya?gorunum=ay&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes() });
    const grid = await screen.findByRole('grid', { name: /takvimi$/ });
    const cell = await within(grid).findByRole('button', { name: /3 vardiya, 2 kişi, 19 sa, 1 kişi izinli, kadro eksik\. Günü aç$/ });
    expect(within(cell).getByText('1 izinli')).toBeInTheDocument();
    expect(within(cell).getByText('Kadro eksik')).toBeInTheDocument();
    expect(screen.getByTestId('month-totals')).toHaveTextContent('Bu ay 3 vardiya · 2 kişi · 19 sa.');
    // Izgaradaki her hafta için özet ve kadro açığı istenir; vardiyalar tek istekle, ızgaranın tamamı için.
    const weeks = within(grid).getAllByRole('row').length - 1;
    expect(api.find('GET', '/shifts/week-summary').length).toBeGreaterThanOrEqual(weeks);
    const q = api.find('GET', '/shifts')[0].query;
    expect(q.get('branchId')).toBe(BRANCH_ID);
    expect((new Date(q.get('to')!).getTime() - new Date(q.get('from')!).getTime()) / 86_400_000).toBe(weeks * 7);

    await userEvent.click(cell);
    expect(await screen.findByRole('region', { name: 'Günlük vardiya çizelgesi' })).toBeInTheDocument();
    expect(search().get('gorunum')).toBe('gun');
    expect(search().get('tarih')).toBe(todayKey);
  });

  it('önceki aya geçer, adres çubuğunu günceller', async () => {
    renderApp(`/panel/vardiya?gorunum=ay&tarih=2026-03-10`, { ...signedIn, routes: calendarRoutes({ 'GET /shifts': [] }) });
    expect(await screen.findByRole('heading', { name: 'Mart 2026' })).toBeInTheDocument();
    expect(await screen.findByText(/Bu ay için henüz vardiya yazılmadı/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Önceki ay' }));
    await waitFor(() => expect(search().get('tarih')).toBe('2026-02-01'));
    expect(await screen.findByRole('heading', { name: 'Şubat 2026' })).toBeInTheDocument();
  });

  it('vardiyalar yüklenemezse hata gösterir', async () => {
    renderApp(`/panel/vardiya?gorunum=ay`, { ...signedIn, routes: calendarRoutes({ 'GET /shifts': reply(500, { message: 'Sunucu hatası' }) }) });
    expect(await screen.findByText('Sunucu hatası')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });
});

describe('vardiya planı: gün görünümü', () => {
  it('kişi satırları, çakışma ve izin göstergesi; önceki ve sonraki gün', async () => {
    renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes() });
    expect(await screen.findByTestId('day-totals')).toHaveTextContent('3 vardiya · 2 kişi · 19 sa · 1 kişide çakışma ya da izin var');
    const table = screen.getByRole('table', { name: 'Günün vardiyaları' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(rows[0]).getByText('09:00–17:00')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Çakışma')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Kasa')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Barista')).toBeInTheDocument();
    // Vardiyası olmayan izinli ayrı listelenir.
    const off = screen.getByRole('region', { name: 'Bu gün izinli olanlar' });
    expect(within(off).getByText('Deniz Kaya')).toBeInTheDocument();
    expect(within(off).getByText('İzinli')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Sonraki gün' }));
    await waitFor(() => expect(search().get('tarih')).toBe(dayKey(addDays(today, 1))));
    await userEvent.click(screen.getByRole('button', { name: 'Önceki gün' }));
    await userEvent.click(screen.getByRole('button', { name: 'Önceki gün' }));
    await waitFor(() => expect(search().get('tarih')).toBe(dayKey(addDays(today, -1))));
  });

  it('vardiyasız günde boş durum ve haftaya geçiş', async () => {
    renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ 'GET /shifts': [] }) });
    expect(await screen.findByText('Bu gün plan yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Haftaya git' }));
    expect(await screen.findByRole('table', { name: 'Haftalık vardiya planı' })).toBeInTheDocument();
    expect(search().get('gorunum')).toBeNull();
  });
});

describe('vardiya planı: görünüm seçici', () => {
  it('haftalık ızgaradan aya geçer ve geri döner', async () => {
    renderApp('/panel/vardiya', { ...signedIn, routes: calendarRoutes() });
    const switcher = await screen.findByRole('group', { name: 'Görünüm' });
    expect(within(switcher).getByRole('button', { name: 'Hafta' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(switcher).getByRole('button', { name: 'Ay' }));
    expect(await screen.findByRole('region', { name: 'Aylık vardiya takvimi' })).toBeInTheDocument();
    expect(search().get('gorunum')).toBe('ay');
    expect(search().get('tarih')).toBe(todayKey);
    await userEvent.click(within(screen.getByRole('group', { name: 'Görünüm' })).getByRole('button', { name: 'Hafta' }));
    expect(await screen.findByRole('table', { name: 'Haftalık vardiya planı' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Taslak rozeti
// ---------------------------------------------------------------------------

describe('taslak uyarı rozeti', () => {
  it('en ağır sorunu öne çıkarır', () => {
    expect(draftBadge(undefined)).toBeNull();
    expect(draftBadge([])).toBeNull();
    expect(draftBadge([{ kind: 'REST', severity: 'WARN', message: 'Dinlenme 9 saat.' }])).toEqual({ tone: 'warn', text: '1 uyarı', detail: 'Kısa dinlenme: Dinlenme 9 saat.' });
    expect(draftBadge([{ kind: 'AVAILABILITY', severity: 'WARN', message: 'Bu saatlerde uygun değil.' }])?.text).toBe('Müsait değil');
    expect(
      draftBadge([
        { kind: 'REST', severity: 'WARN', message: 'Dinlenme 9 saat.' },
        { kind: 'DAILY_HOURS', severity: 'WARN', message: 'Günlük 10 saat.' },
      ]),
    ).toMatchObject({ tone: 'warn', text: '2 uyarı', detail: 'Kısa dinlenme: Dinlenme 9 saat. · Günlük süre: Günlük 10 saat.' });
    const b = draftBadge([
      { kind: 'REST', severity: 'WARN', message: 'Dinlenme 9 saat.' },
      { kind: 'OVERLAP', severity: 'BLOCK', message: 'Aynı saatte vardiyası var.' },
    ])!;
    expect(b).toMatchObject({ tone: 'crit', text: 'Çakışma' });
    expect(b.detail).toBe('Onayda yayınlanmaz. Aynı saatte vardiya: Aynı saatte vardiyası var. · Kısa dinlenme: Dinlenme 9 saat.');
    expect(draftBadge([{ kind: 'LEAVE', severity: 'BLOCK', message: 'Onaylı izinde.' }])?.text).toBe('İzinli');
  });

  it('hücredeki taslakta rozet ve açıklama; liste uyarılarla istenir; düzenleme penceresinde ayrıntı', async () => {
    const wed = dayKey(addDays(new Date(`${monday}T00:00:00`), 2));
    const drafts: ShiftDraft[] = [
      {
        id: 'd-1',
        branchId: BRANCH_ID,
        membershipId: 'm-2',
        personName: 'Can Demir',
        startsAt: at(wed, '10:00'),
        endsAt: at(wed, '18:00'),
        note: null,
        stationId: null,
        issues: [{ kind: 'LEAVE', severity: 'BLOCK', message: 'Can Demir bu gün onaylı izinde.' }],
      },
      { id: 'd-2', branchId: BRANCH_ID, membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(wed, '09:00'), endsAt: at(wed, '12:00'), note: null, stationId: null, issues: [] },
    ];
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: calendarRoutes({ 'GET /shifts': [], 'GET /shift-drafts': drafts }) });
    const flagged = await screen.findByRole('button', { name: 'Can Demir 10:00–18:00 taslağını düzenle' });
    expect(flagged).toHaveAccessibleDescription('Onayda yayınlanmaz. Onaylı izin: Can Demir bu gün onaylı izinde.');
    expect(within(flagged).getByTestId('draft-badge')).toHaveTextContent('İzinli');
    const clean = screen.getByRole('button', { name: 'Ayşe Yılmaz 09:00–12:00 taslağını düzenle' });
    expect(within(clean).queryByTestId('draft-badge')).not.toBeInTheDocument();
    expect(api.find('GET', '/shift-drafts')[0].query.get('withIssues')).toBe('true');

    await userEvent.click(flagged);
    const dialog = await screen.findByRole('dialog', { name: 'Taslağı düzenle' });
    expect(within(dialog).getByRole('alert', { name: 'Onayda yayınlanmaz' })).toHaveTextContent('Can Demir bu gün onaylı izinde.');
  });
});

// ---------------------------------------------------------------------------
// Son tur: gün görünümünde düzenleme, ay görünümünde taslaklar, atanmamış taslak
// ---------------------------------------------------------------------------

const draft = (id: string, membershipId: string | null, personName: string, day: string, start: string, end: string): ShiftDraft => ({
  id,
  branchId: BRANCH_ID,
  membershipId,
  personName,
  startsAt: at(day, start),
  endsAt: at(day, end),
  note: null,
  stationId: null,
  issues: [],
});
const okCheck = { 'POST /shifts/check': { ok: true, blocked: false, needsConfirmation: false, issues: [], weekMinutes: 0, alternatives: [] } };

describe('taslak toplamları', () => {
  it('gün başına taslak, kişi ve atanmamış sayısı; hücre metni taslağı söyler', () => {
    const t = draftTotalsOf([
      draft('d1', 'm-1', 'Ayşe', '2026-12-21', '09:00', '12:00'),
      draft('d2', 'm-1', 'Ayşe', '2026-12-21', '14:00', '18:00'),
      draft('d3', null, 'Atanmamış', '2026-12-21', '18:00', '22:00'),
    ]).get('2026-12-21')!;
    expect(t).toEqual({ count: 3, people: 1, unassigned: 1 });
    expect(dayCellLabel(new Date(2026, 11, 21), undefined, { leaves: [], holiday: null, gaps: [] }, 3)).toBe('21 Aralık Pazartesi: plan yok, 3 taslak. Günü aç');
  });
});

describe('vardiya planı: ay görünümü taslakları', () => {
  it('planlayana günde taslak sayısı ve ay özetinde bekleyen taslak; taslaklar ızgara aralığıyla, uyarısız istenir', async () => {
    const drafts = [draft('d1', 'm-1', 'Ayşe Yılmaz', todayKey, '09:00', '12:00'), draft('d2', null, 'Atanmamış', todayKey, '18:00', '22:00')];
    const { api } = renderApp(`/panel/vardiya?gorunum=ay&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ 'GET /shift-drafts': drafts }) });
    const grid = await screen.findByRole('grid', { name: /takvimi$/ });
    const cell = await within(grid).findByRole('button', { name: /3 vardiya, 2 kişi, 19 sa, 2 taslak, / });
    expect(within(cell).getByText('2 taslak')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('month-totals')).toHaveTextContent('2 taslak vardiya 1 günde onay bekliyor.'));
    const q = api.find('GET', '/shift-drafts')[0].query;
    expect(q.get('withIssues')).toBeNull();
    expect(q.get('from')).toBe(api.find('GET', '/shifts')[0].query.get('from'));
  });

  it('yalnız taslak varsa özet bunu söyler', async () => {
    renderApp(`/panel/vardiya?gorunum=ay&tarih=${todayKey}`, {
      ...signedIn,
      routes: calendarRoutes({ 'GET /shifts': [], 'GET /shift-drafts': [draft('d1', 'm-1', 'Ayşe Yılmaz', todayKey, '09:00', '12:00')] }),
    });
    await waitFor(() => expect(screen.getByTestId('month-totals')).toHaveTextContent('Bu ay yayınlanmış vardiya yok. 1 taslak vardiya 1 günde onay bekliyor.'));
  });
});

describe('vardiya planı: gün görünümünde düzenleme', () => {
  it.each([
    ['MANUAL', 'Elle'], ['SUGGESTION', 'Öneri'], ['TEMPLATE', 'Şablon'],
    ['COPY', 'Kopya'], ['OPEN_SHIFT', 'Açık vardiya'], ['FIXED', 'Sabit mesai'],
    [null, null], [undefined, null],
  ] as const)('kaynak etiketini sunucu kaydından alır (%s)', (source, label) => {
    expect(shiftSourceLabel(source)).toBe(label);
  });

  it('vardiyanın kaynağı, hazırlayanı ve onaylayanı yalnız ilgili kayıtta okunur', async () => {
    const shifts = [{ ...dayShifts[0], source: 'TEMPLATE', proposedByName: 'Ali Usta', approvedByName: 'Elif Şef' }, dayShifts[1],
      { ...dayShifts[2], source: 'FIXED', proposedByName: null, approvedByName: null }];
    renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ 'GET /shifts': shifts }) });
    const row = await screen.findByRole('row', { name: /Ayşe Yılmaz.*09:00/ });
    expect(row).toHaveTextContent('Şablon');
    expect(row).not.toHaveTextContent('Ali Usta');
    expect(screen.getByRole('row', { name: /Can Demir.*12:00/ })).toHaveTextContent('Sabit mesai');
    await userEvent.click(screen.getByTestId('timeline-s1'));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    expect(dialog).toHaveTextContent(/Kaynak\s*Şablon/);
    expect(dialog).toHaveTextContent(/Hazırlayan\s*Ali Usta/);
    expect(dialog).toHaveTextContent(/Onaylayan\s*Elif Şef/);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await userEvent.click(screen.getByTestId('timeline-s2'));
    expect(await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' })).not.toHaveTextContent(/Kaynak|Ali Usta|Elif Şef/);
  });

  it('tablodaki düğmeyle vardiyayı açar ve kaydeder; çizelgedeki bloğa tıklamak da açar', async () => {
    const { api } = renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ ...okCheck, 'PATCH /shifts/s3': dayShifts[2] }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Can Demir 12:00–20:00 vardiyasını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' });
    await userEvent.clear(within(dialog).getByLabelText('Bitiş'));
    await userEvent.type(within(dialog).getByLabelText('Bitiş'), '21:00');
    await userEvent.click(within(dialog).getByRole('button', { name: /Kaydet|Yine de kaydet/ }));
    await waitFor(() => expect(api.find('PATCH', '/shifts/s3')).toHaveLength(1));
    expect(new Date((api.find('PATCH', '/shifts/s3')[0].body as { endsAt: string }).endsAt).getHours()).toBe(21);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByTestId('timeline-s1'));
    expect(await screen.findByRole('dialog', { name: 'Vardiyayı düzenle' })).toBeInTheDocument();
  });

  it('"Vardiya ekle" günü dolu pencereyi açar ve yeni vardiya yazar; haftanın vardiyaları istenir', async () => {
    const { api } = renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ ...okCheck, 'POST /shifts': dayShifts[0] }) });
    await screen.findByTestId('day-totals');
    const q = api.find('GET', '/shifts')[0].query;
    expect(dayKey(new Date(q.get('from')!))).toBe(monday);
    await userEvent.click(screen.getByRole('button', { name: 'Vardiya ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Vardiya ekle' });
    expect(within(dialog).getByLabelText('Gün')).toHaveValue(todayKey);
    await userEvent.click(within(dialog).getByRole('button', { name: /Kaydet|Yine de kaydet/ }));
    await waitFor(() => expect(api.find('POST', '/shifts')).toHaveLength(1));
    expect(api.find('POST', '/shifts')[0].body).toMatchObject({ branchId: BRANCH_ID, membershipId: 'm-1' });
  });

  it('günün taslakları ayrı bölümde; atanmamış taslak "Atanmamış" seçimiyle yazılır', async () => {
    const drafts = [draft('d1', null, 'Atanmamış', todayKey, '18:00', '22:00')];
    const { api } = renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: calendarRoutes({ 'GET /shift-drafts': drafts, 'POST /shift-drafts': drafts[0] }) });
    const section = await screen.findByRole('region', { name: 'Günün taslakları' });
    expect(within(section).getByRole('button', { name: 'Atanmamış 18:00–22:00 taslağını düzenle' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Taslak ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Taslak vardiya ekle' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Kişi' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Atanmamış (açık vardiya)' }));
    expect(within(dialog).getByText(/açık vardiya olarak yayınlanır/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/shift-drafts')).toHaveLength(1));
    expect(api.find('POST', '/shift-drafts')[0].body).toMatchObject({ branchId: BRANCH_ID, membershipId: null });
  });

  it('planlama yetkisi olmayan düzenleme düğmelerini görmez', async () => {
    const base = ownerAccess();
    const permissions = { ...base.permissions };
    delete permissions.SHIFT_MANAGE;
    const access = { ...base, permissions };
    renderApp(`/panel/vardiya?gorunum=gun&tarih=${todayKey}`, { ...signedIn, routes: { ...calendarRoutes(), ...signedInRoutes(access) } });
    await screen.findByTestId('day-totals');
    expect(screen.queryByRole('button', { name: 'Vardiya ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /vardiyasını düzenle$/ })).not.toBeInTheDocument();
  });
});

describe('vardiya planı: haftada atanmamış taslak satırı', () => {
  it('atanmamış taslaklar ayrı satırda görünür, tıklanınca pencerede "Atanmamış" seçili açılır', async () => {
    const wed = dayKey(addDays(new Date(`${monday}T00:00:00`), 2));
    renderApp('/panel/vardiya', { ...signedIn, routes: calendarRoutes({ 'GET /shifts': [], 'GET /shift-drafts': [draft('d9', null, 'Atanmamış', wed, '18:00', '22:00')] }) });
    const row = await screen.findByTestId('unassigned-drafts');
    await userEvent.click(within(row).getByRole('button', { name: 'Atanmamış 18:00–22:00 taslağını düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Taslağı düzenle' });
    expect(within(dialog).getByRole('combobox', { name: 'Kişi' })).toHaveTextContent('Atanmamış (açık vardiya)');
  });
});
