import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Shift, ShiftTemplatePlan, ShiftWeekSummary } from '../../api/types';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';
import { telefonGenisligi } from '../../test/telefon';
import { weekBalance } from '../../lib/shiftBalance';
import { coverageRows, shiftsCsv } from './ShiftWeekInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const staff = [
  { membershipId: 'm-1', fullName: 'Ayşe Yılmaz', roleName: 'Personel' },
  { membershipId: 'm-2', fullName: 'Can Demir', roleName: 'Personel' },
];
const monday = dayKey(startOfWeek(new Date()));
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString();
const shifts: Shift[] = [
  { id: 'sh1', branchId: BRANCH_ID, branchName: 'Merkez', membershipId: 'm-1', personName: 'Ayşe Yılmaz', startsAt: at(monday, '09:00'), endsAt: at(monday, '17:00'), note: 'Kasa' },
];

const hours = (map: Record<number, number>) => Array.from({ length: 24 }, (_, h) => map[h] ?? 0);

function summary(over: Partial<ShiftWeekSummary> = {}): ShiftWeekSummary {
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: dayKey(addDays(new Date(`${monday}T00:00:00`), i)),
    weekday: i + 1,
    plannedMinutes: 0,
    people: 0,
    coverage: hours({}),
    plannedCost: 0,
    expectedNet: null as number | null,
    expectedHours: null as number[] | null,
    basisDays: 0,
    ratio: null as number | null,
  }));
  days[0] = {
    ...days[0],
    plannedMinutes: 480,
    people: 1,
    coverage: hours({ 9: 1, 10: 1, 11: 1, 12: 1, 13: 1, 14: 1, 15: 1, 16: 1 }),
    plannedCost: 80000,
    expectedNet: 60000,
    expectedHours: hours({ 9: 5000, 10: 5000, 12: 30000, 18: 20000 }),
    basisDays: 4,
    ratio: 133.3,
  };
  return {
    branchId: BRANCH_ID,
    weekStart: monday,
    timeZone: 'Europe/Istanbul',
    weeklyLimitMinutes: 2700,
    costVisible: true,
    salesVisible: true,
    lookbackWeeks: 4,
    people: [
      { membershipId: 'm-1', personName: 'Ayşe Yılmaz', branchMinutes: 480, weekMinutes: 2880, shiftCount: 1, overLimit: true },
      { membershipId: 'm-2', personName: 'Can Demir', branchMinutes: 0, weekMinutes: 0, shiftCount: 0, overLimit: false },
    ],
    leaves: [{ id: 'l1', membershipId: 'm-2', personName: 'Can Demir', type: 'ANNUAL', status: 'APPROVED', startDate: monday, endDate: monday, days: [monday] }],
    days,
    missingRates: [{ membershipId: 'm-2', personName: 'Can Demir' }],
    totals: { plannedMinutes: 480, plannedCost: 80000, expectedNet: 60000, ratio: 133.3, overLimit: 1 },
    ...over,
  };
}

const routes = (sum: ShiftWeekSummary | ((req: { query: URLSearchParams }) => ShiftWeekSummary), access = ownerAccess()) => ({
  ...signedInRoutes(access),
  'GET /shifts': shifts,
  'GET /shifts/week-summary': sum,
  [`GET /branches/${BRANCH_ID}/staff`]: staff,
});

describe('vardiya planı: haftalık özet', () => {
  it('rakamlar, sınır aşımı, ücreti eksik olanlar ve izin rozeti', async () => {
    const { api } = renderApp('/panel/vardiya', { ...signedIn, routes: routes(summary()) });
    const tiles = await screen.findByRole('region', { name: 'Planlanan maliyet' });
    expect(within(tiles).getByText('₺800,00')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Beklenen ciro' })).getByText('₺600,00')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Maliyet / ciro' })).getByText('%133,3')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '45 sa sınırını aşan' })).getByText('1')).toBeInTheDocument();
    expect(screen.getByText(/Haftalık 45 sa sınırını aşan plan: Ayşe Yılmaz 48 sa/)).toBeInTheDocument();
    expect(screen.getByText(/maliyete katılmayanlar: Can Demir/)).toBeInTheDocument();
    expect(screen.getByText('8 sa (tüm şubeler 48 sa) · sınır aşıldı')).toBeInTheDocument();
    const plan = screen.getByRole('table', { name: 'Haftalık vardiya planı' });
    expect(within(plan).getByText('İzinli')).toBeInTheDocument();
    expect(within(plan).getByText('Planlanan maliyet')).toBeInTheDocument();
    expect(within(plan).getByText('maliyet %133,3')).toBeInTheDocument();
    expect(api.find('GET', '/shifts/week-summary')[0].query.get('weekStart')).toBe(monday);
    expect(api.find('GET', '/shifts/week-summary')[0].query.get('branchId')).toBe(BRANCH_ID);
  });

  describe('telefonda', () => {
    telefonGenisligi();

    it('plan gün gün listelenir: çalışan önce gelir, gün değişir, vardiya eklenir; araçlar katlıdır', async () => {
      renderApp('/panel/vardiya', { ...signedIn, routes: routes(summary()) });
      const plan = within(await screen.findByRole('region', { name: 'Haftalık vardiya planı' }));
      const days = plan.getByRole('group', { name: 'Gün' });
      await userEvent.click(within(days).getAllByRole('button')[0]);
      let people = within(plan.getByRole('list')).getAllByRole('listitem');
      expect(people.map((x) => x.getAttribute('aria-label'))).toEqual(['Ayşe Yılmaz', 'Can Demir']);
      expect(people[0]).toHaveTextContent('09:00–17:00');
      expect(plan.getByText(/^1 kişi · 8 sa · maliyet ₺800,00 · beklenen ciro ₺600,00 · maliyet %133,3$/)).toBeInTheDocument();

      expect(screen.queryByRole('button', { name: 'Geçen haftayı kopyala' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Plan araçları' }));
      expect(screen.getByRole('button', { name: 'Geçen haftayı kopyala' })).toBeInTheDocument();

      await userEvent.click(within(days).getAllByRole('button')[2]);
      expect(plan.getByText(/^Bu gün vardiya yok/)).toBeInTheDocument();
      people = within(plan.getByRole('list')).getAllByRole('listitem');
      await userEvent.click(within(people[1]).getByRole('button', { name: /^Can Demir .* vardiya ekle$/ }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
  });

  it('saat saat kapsama: kimsenin olmadığı ve yoğun saatler işaretli', async () => {
    renderApp('/panel/vardiya', { ...signedIn, routes: routes(summary()) });
    const panel = await screen.findByRole('region', { name: 'Saat saat kapsama' });
    await userEvent.click(within(panel).getAllByRole('button')[0]);
    const table = within(panel).getByRole('table', { name: 'Saat saat kapsama' });
    const row18 = within(table).getByText('18:00–19:00').closest('tr')!;
    expect(within(row18).getByText('Kimse yok')).toBeInTheDocument();
    const row12 = within(table).getByText('12:00–13:00').closest('tr')!;
    expect(within(row12).getByText('Yoğun, kişi az')).toBeInTheDocument();
    expect(within(panel).getByText(/12:00 yoğun, kişi az, 18:00 kimse yok/)).toBeInTheDocument();
  });

  /** Her gün 9-17 arası iki kişi: öğlen iş yoğun, 14'ten sonra sakin; 18-20 boş. */
  const uneven = (over: Partial<ShiftWeekSummary> = {}) => {
    const s = summary();
    return summary({
      missingRates: [], totals: { ...s.totals, plannedMinutes: 6720, plannedCost: 1_120_000 },
      days: s.days.map((d) => ({ ...d, plannedMinutes: 960, people: 2, basisDays: 4, expectedNet: 1, coverage: hours({ 9: 2, 10: 2, 11: 2, 12: 2, 13: 2, 14: 2, 15: 2, 16: 2 }), expectedHours: hours({ 9: 20_000, 10: 20_000, 11: 20_000, 12: 60_000, 13: 60_000, 14: 5_000, 15: 5_000, 16: 5_000, 18: 20_000, 19: 20_000, 22: 100 }) })),
      ...over,
    });
  };

  it('gece yarısından sonrası, önceki günün planı yazılmadıysa boş sayılmaz', () => {
    const night = (previousPlanned: boolean) => uneven({
      days: uneven().days.map((d, i) => (i ? d : { ...d, previousPlanned, expectedHours: d.expectedHours!.map((v, h) => (h < 2 ? 20_000 : v)) })),
    });
    const empty = (planned: boolean) => weekBalance(night(planned), monday)!.blocks.filter((b) => b.date === monday && b.kind === 'EMPTY').map((b) => [b.from, b.to]);
    expect(empty(false)).toEqual([[18, 20]]);
    expect(empty(true)).toEqual([[0, 2], [18, 20]]);
  });

  it('fazla ve eksik saatler: bloklar, süre ve tutar; geçmiş gün ve yazılmamış gün söylenmez', () => {
    // Kişi saati başına 195.000 / 16 = 12.187,5: sabah iki, öğlen dört, öğleden sonra bir kişi gerekir.
    const b = weekBalance(uneven(), monday)!;
    expect(b.blocks.filter((x) => x.date === monday)).toEqual([
      { date: monday, from: 12, to: 14, kind: 'SHORT', people: 2, personHours: 4, expected: 120_000 },
      { date: monday, from: 14, to: 17, kind: 'OVER', people: 1, personHours: 3, expected: 15_000 },
      { date: monday, from: 18, to: 20, kind: 'EMPTY', people: 2, personHours: 4, expected: 40_000 },
    ]);
    expect(b).toMatchObject({ overHours: 21, overCost: 210_000 });
    const last = uneven().days[6].date;
    expect(new Set(weekBalance(uneven(), last)!.blocks.map((x) => x.date))).toEqual(new Set([last]));
    const unplanned = uneven();
    unplanned.days[6] = { ...unplanned.days[6], people: 0, coverage: hours({ 0: 1, 1: 1 }) };
    expect(weekBalance(unplanned, last)!.blocks).toEqual([]);
    expect(weekBalance(uneven({ missingRates: summary().missingRates }), monday)!.overCost).toBeNull();
    expect(weekBalance({ ...uneven(), days: uneven().days.map((d) => ({ ...d, basisDays: 1 })) }, monday)).toBeNull();
  });

  it('fazla ve eksik saat satırı o günün tablosunu açar; satış yetkisi yoksa görünmez', async () => {
    const { unmount } = renderApp('/panel/vardiya', { ...signedIn, routes: routes(uneven()) });
    const box = within(await screen.findByRole('region', { name: 'Fazla ve eksik saatler' }));
    const rows = box.getAllByRole('button', { name: /1 kişi fazla görünüyor/ });
    await userEvent.click(rows[rows.length - 1]);
    const panel = within(screen.getByRole('region', { name: 'Saat saat kapsama' }));
    expect(panel.getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(box.getByText(/Fazla görünen süre toplam .*₺/)).toBeInTheDocument();
    unmount();
    renderApp('/panel/vardiya', { ...signedIn, routes: routes(uneven({ salesVisible: false })) });
    await screen.findByRole('region', { name: 'Saat saat kapsama' });
    expect(screen.queryByRole('region', { name: 'Fazla ve eksik saatler' })).toBeNull();
  });

  it('maliyet yetkisi yoksa maliyet görünmez', async () => {
    renderApp('/panel/vardiya', { ...signedIn, routes: routes(summary({ costVisible: false, missingRates: [], totals: { ...summary().totals, plannedCost: null, ratio: null } })) });
    await screen.findByRole('region', { name: 'Beklenen ciro' });
    expect(screen.queryByRole('region', { name: 'Planlanan maliyet' })).not.toBeInTheDocument();
    expect(screen.queryByText(/maliyete katılmayanlar/)).not.toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Haftalık vardiya planı' })).queryByText('Planlanan maliyet')).not.toBeInTheDocument();
  });

  it('40. aşama: hücre menüsünden hafta tatili işaretlenir, işaretli gün rozetle görünür, onaylı izin iptal edilir', async () => {
    const tuesday = dayKey(addDays(new Date(`${monday}T00:00:00`), 1));
    const sunday = dayKey(addDays(new Date(`${monday}T00:00:00`), 6));
    const posted: unknown[] = [];
    const sum = summary({
      offDays: [
        { membershipId: 'm-1', day: sunday, reason: 'REST', weeklyOffId: null },
        { membershipId: 'm-2', day: tuesday, reason: 'WEEKLY_OFF', weeklyOffId: 'w1' },
      ],
    });
    const r = {
      ...routes(sum),
      'POST /weekly-offs': (req: { body: unknown }) => {
        posted.push(req.body);
        return { id: 'w2', membershipId: 'm-1', personName: 'Ayşe Yılmaz', day: tuesday, note: null, replaced: [], warnings: [] };
      },
    };
    renderApp('/panel/vardiya', { ...signedIn, routes: r });
    const plan = await screen.findByRole('table', { name: 'Haftalık vardiya planı' });
    expect(await within(plan).findAllByText('Hafta tatili')).toHaveLength(2);
    const menus = within(plan).getAllByRole('button', { name: /Ayşe Yılmaz .* izin ve hafta tatili/ });
    await userEvent.click(menus[1]);
    expect(screen.getByRole('menuitem', { name: /İzin ata/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /Hafta tatilini bu güne al/ }));
    await waitFor(() => expect(posted).toEqual([{ membershipId: 'm-1', day: tuesday }]));
    expect(await screen.findByText(/hafta tatili olarak işaretlendi/)).toBeInTheDocument();
    // Can'ın onaylı izni olan günde iptal seçeneği çıkar.
    const canMenus = within(plan).getAllByRole('button', { name: /Can Demir .* izin ve hafta tatili/ });
    await userEvent.click(canMenus[0]);
    expect(screen.getByRole('menuitem', { name: 'İzni iptal et' })).toBeInTheDocument();
  });

  it('özet gelmezse plan yine görünür', async () => {
    const r = routes(summary());
    delete (r as Record<string, unknown>)['GET /shifts/week-summary'];
    renderApp('/panel/vardiya', { ...signedIn, routes: r });
    expect(await screen.findByRole('table', { name: 'Haftalık vardiya planı' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Saat saat kapsama' })).not.toBeInTheDocument();
  });
});

describe('vardiya planı: geçen haftayı kopyala', () => {
  const nextMonday = dayKey(addDays(startOfWeek(new Date()), 7));
  const plan: ShiftTemplatePlan = {
    templateId: null,
    templateName: 'hafta',
    fromWeek: monday,
    branchId: BRANCH_ID,
    branchName: 'Merkez',
    weekStart: nextMonday,
    mode: 'ADD',
    items: [
      { day: nextMonday, weekday: 1, startsAt: at(nextMonday, '09:00'), endsAt: at(nextMonday, '17:00'), label: 'Kasa', membershipId: 'm-1', personName: 'Ayşe Yılmaz', action: 'SHIFT', reason: null, availability: null },
    ],
    existing: [],
    existingOpen: [],
    counts: { shifts: 1, openShifts: 0, skipped: 0, removed: 0, kept: 0, cancelledOpen: 0, warnings: 0 },
    needsConfirmation: false,
  };

  it('önizler ve uygular', async () => {
    const { api } = renderApp('/panel/vardiya', {
      ...signedIn,
      routes: {
        ...routes((req) => summary({ weekStart: req.query.get('weekStart')! })),
        'POST /shift-templates/copy-week/preview': plan,
        'POST /shift-templates/copy-week/apply': { applied: true, ...plan },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Sonraki hafta' }));
    await userEvent.click(screen.getByRole('button', { name: 'Geçen haftayı kopyala' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Kopyalanacaklar')).toBeInTheDocument();
    // Varsayılan taslağa yazmaktır; bu sınama hemen yayınlama yolunu dener.
    await userEvent.click(within(dialog).getByLabelText('Hemen yayınla'));
    expect(await within(dialog).findByText('1 vardiya yazılır.')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Şablon')).not.toBeInTheDocument();
    expect(api.find('POST', '/shift-templates/copy-week/preview')[0].body).toEqual({ weekStart: nextMonday, mode: 'ADD', keepShiftIds: [], branchId: BRANCH_ID, fromWeek: monday });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Uygula' }));
    await waitFor(() => expect(api.find('POST', '/shift-templates/copy-week/apply')).toHaveLength(1));
    expect(api.find('POST', '/shift-templates/copy-week/apply')[0].body).toEqual({
      weekStart: nextMonday,
      mode: 'ADD',
      keepShiftIds: [],
      allowUnavailable: false,
      branchId: BRANCH_ID,
      fromWeek: monday,
    });
    expect(await screen.findByText('Hafta kopyalandı')).toBeInTheDocument();
  });
});

describe('yardımcılar', () => {
  it('kapsama satırları: ilk ve son hareketli saat arası', () => {
    const rows = coverageRows(summary().days[0]);
    expect(rows[0].hour).toBe(9);
    expect(rows[rows.length - 1].hour).toBe(18);
    expect(rows.find((r) => r.hour === 18)).toMatchObject({ people: 0, expected: 20000, status: 'critical' });
    expect(rows.find((r) => r.hour === 12)).toMatchObject({ people: 1, perHead: 30000, status: 'behind' });
    expect(rows.find((r) => r.hour === 11)).toMatchObject({ expected: 0, status: 'info' });
    expect(coverageRows(summary().days[3])).toEqual([]);
  });

  it('CSV: kişi, gün, saatler ve izinler', () => {
    const csv = shiftsCsv(shifts, staff, summary());
    const lines = csv.replace('﻿', '').trim().split('\n');
    expect(lines[0]).toBe('Kişi;Görev;Gün;Başlangıç;Bitiş;Saat;Not');
    expect(lines[1]).toMatch(/^Ayşe Yılmaz;Personel;.+;09:00;17:00;8;Kasa$/);
    expect(lines[2]).toMatch(/^Can Demir;Personel;.+;;;;Yıllık izin$/);
  });
});
