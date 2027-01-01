import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, describe, expect, it, vi } from 'vitest';

import type { ShiftWeekSummary } from '../../api/types';
import { laborTargetWeek } from '../../lib/laborTarget';
import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

// Geçen günler önerilmediği için hafta hep pazartesiden görülür; yalnız Date sabitlenir.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 5, 12) });
afterAll(() => void vi.useRealTimers());

const monday = startOfWeek(new Date());
const day = (i: number, cost: number, net: number | null, over = {}) => ({ date: dayKey(addDays(monday, i)), weekday: i + 1, plannedMinutes: cost ? 600 : 0, people: cost ? 2 : 0, coverage: Array(24).fill(0), plannedCost: cost, expectedNet: net, expectedHours: null, basisDays: net ? 4 : 0, ratio: null, ...over });
const summary = (over: Partial<ShiftWeekSummary> = {}): ShiftWeekSummary => ({
  branchId: BRANCH_ID, weekStart: dayKey(monday), timeZone: 'Europe/Istanbul', weeklyLimitMinutes: 2700, costVisible: true, salesVisible: true, laborTargetPct: 30, lookbackWeeks: 4, people: [], leaves: [], missingRates: [],
  // Pazartesi %50, salı %20; çarşamba planı, perşembe geçmişi, cuma yeterli geçmişi yok.
  days: [day(0, 500000, 1000000), day(1, 200000, 1000000), day(2, 0, 1000000), day(3, 400000, null), day(4, 900000, 1000000, { basisDays: 1 }), day(5, 0, null), day(6, 0, null)],
  totals: { plannedMinutes: 2400, plannedCost: 2000000, expectedNet: 4000000, ratio: 50, overLimit: 0 }, ...over,
});

describe('personel maliyeti hedefi hesabı', () => {
  it('yalnız planı ve geçmişi olan günleri kıyaslar; azaltılacak saati ve taşan günü bulur', () => {
    const w = laborTargetWeek(summary(), dayKey(monday))!;
    expect(w).toMatchObject({ days: 2, ratio: 35, cost: 700000, allowed: 600000, over: true, overHours: 2, overDays: [{ date: dayKey(monday), ratio: 50 }] });
    expect(laborTargetWeek(summary({ laborTargetPct: 35 }), dayKey(monday))).toMatchObject({ over: false, overHours: null });
    expect(laborTargetWeek(summary({ missingRates: [{ membershipId: 'm', personName: 'X' }] }), dayKey(monday))!.overHours).toBeNull();
    expect(laborTargetWeek(summary({ laborTargetPct: null }), dayKey(monday))).toBeNull();
    expect(laborTargetWeek(summary({ days: summary().days.slice(2, 4) }), dayKey(monday))).toBeNull();
  });

  it('hafta sürerken geçen günü önermez; kalan saat yetmiyorsa saat yazmaz', () => {
    const week = summary({ days: [day(0, 500000, 1000000), day(1, 400000, 1000000)] });
    expect(laborTargetWeek(week, dayKey(addDays(monday, 1)))).toMatchObject({ overHours: 7, overDays: [{ date: dayKey(addDays(monday, 1)) }] });
    expect(laborTargetWeek({ ...week, laborTargetPct: 5 }, dayKey(addDays(monday, 1)))!.overHours).toBeNull();
    expect(laborTargetWeek(week, dayKey(addDays(monday, 9)))).toMatchObject({ overHours: null, overDays: [{}, {}] });
  });
});

describe('vardiya planında personel maliyeti hedefi', () => {
  const open = (s: ShiftWeekSummary) =>
    renderApp('/panel/vardiya', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /shifts': [], [`GET /branches/${BRANCH_ID}/staff`]: [], 'GET /shifts/week-summary': s, 'PUT /shifts/labor-target': { branchId: BRANCH_ID, targetPct: 32 } } });

  it('aşan haftayı, saati ve günü söyler; hedef değişir ve kalkar', async () => {
    const { api } = open(summary());
    expect(await screen.findByText(/geçmiş satışı olan 2 günde plan .*hedef en çok %30, plan %35\./)).toBeInTheDocument();
    expect(screen.getByText(/en çok .*6\.000.* olmalı, plan .*7\.000.*yaklaşık 2 saat azaltın/)).toBeInTheDocument();
    expect(screen.getByText(/En çok taşan günler: .*Pazartesi %50\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Maliyet hedefini değiştir' }));
    const d = within(await screen.findByRole('dialog', { name: 'Personel maliyeti hedefi' }));
    const field = d.getByLabelText('En çok');
    await userEvent.clear(field);
    await userEvent.type(field, '0');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    expect(d.getByText('1 ile 99 arasında tam sayı yazın.')).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, '32');
    await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/shifts/labor-target').map((c) => c.body)).toEqual([{ branchId: BRANCH_ID, targetPct: 32 }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Maliyet hedefini değiştir' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Hedefi kaldır' }));
    await waitFor(() => expect(api.find('PUT', '/shifts/labor-target').at(-1)?.body).toEqual({ branchId: BRANCH_ID, targetPct: null }));
  });

  it('hedef yoksa yazma düğmesi; maliyeti göremeyende ve eski sunucuda hiçbir şey yok', async () => {
    const first = open(summary({ laborTargetPct: null }));
    expect(await screen.findByRole('button', { name: 'Maliyet hedefi yaz' })).toBeInTheDocument();
    first.unmount();
    const unpriced = open(summary({ laborTargetPct: 40, missingRates: [{ membershipId: 'm', personName: 'X' }] }));
    expect(await screen.findByText(/1 kişinin ücreti girilmemiş; plan %35 görünüyor ama gerçek maliyet daha yüksek/)).toBeInTheDocument();
    expect(screen.queryByText(/hedefinin içinde/)).toBeNull();
    unpriced.unmount();
    const none = open(summary({ missingRates: [{ membershipId: 'm', personName: 'X' }], days: summary().days.map((d) => ({ ...d, plannedCost: 0 })) }));
    expect(await screen.findByText(/Planlanan kimsenin ücreti girilmediği için/)).toBeInTheDocument();
    none.unmount();
    for (const s of [summary({ costVisible: false, laborTargetPct: null }), summary({ laborTargetPct: undefined })]) {
      const { unmount } = open(s);
      await screen.findByText('Planlı saat');
      expect(screen.queryByRole('button', { name: /hedefi/i })).toBeNull();
      unmount();
    }
  });
});
