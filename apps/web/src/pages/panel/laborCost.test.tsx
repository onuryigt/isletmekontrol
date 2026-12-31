import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { LaborCell, LaborCostReport, LaborWhy } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { periodAxisLabel } from './LaborCostPage';
import { arrangePeople, gapText, hourlyCost, periodCompare, planDeviants, planGap, sharePct, signedPct } from './laborInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';
const dur = (m: number) => `${m} dk`;

const cell = (over: Partial<LaborCell> = {}): LaborCell => ({ cost: 0, minutes: 0, plannedCost: 0, plannedMinutes: 0, net: null, ratio: null, ...over });
const person = (id: string, name: string, over: Partial<LaborCostReport['people'][number]> = {}) => ({
  membershipId: id,
  personName: name,
  branchIds: [BRANCH_ID],
  cost: 0,
  minutes: 0,
  plannedCost: 0,
  plannedMinutes: 0,
  periods: [],
  ...over,
});
const period = (key: string, from: string, to: string, total: LaborCell) => ({ key, label: `${from} – ${to}`, from, to, total, branches: [] });

const report: LaborCostReport = {
  from: '2026-11-23',
  to: '2026-12-11',
  groupBy: 'week',
  timeZone: 'Europe/Istanbul',
  asOf: '2026-12-11T12:00:00Z',
  salesVisible: true,
  branches: [
    { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', salesVisible: true, ...cell({ cost: 300_000, minutes: 3000, plannedCost: 280_000, plannedMinutes: 2800, net: 1_000_000, ratio: 30 }) },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', salesVisible: true, ...cell({ cost: 100_000, minutes: 1000, plannedCost: 100_000, plannedMinutes: 1000, net: 500_000, ratio: 20 }) },
  ],
  total: cell({ cost: 400_000, minutes: 4000, plannedCost: 380_000, plannedMinutes: 3800, net: 1_500_000, ratio: 26.7 }),
  periods: [
    period('2026-11-23', '2026-11-23', '2026-11-29', cell({ cost: 100_000, minutes: 1000, ratio: 25 })),
    period('2026-11-30', '2026-11-30', '2026-12-06', cell({ cost: 120_000, minutes: 1200, ratio: 24 })),
    period('2026-12-07', '2026-12-07', '2026-12-13', cell({ cost: 180_000, minutes: 1800, ratio: 30 })),
  ],
  people: [
    person('m1', 'Ali Kaya', { cost: 200_000, minutes: 2000, plannedCost: 160_000, plannedMinutes: 1600 }),
    person('m2', 'Zeynep Ak', { cost: 120_000, minutes: 1200, plannedCost: 120_000, plannedMinutes: 1200 }),
    person('m3', 'Burak Er', { cost: 80_000, minutes: 800, branchIds: [BRANCH2] }),
  ],
  hiddenPeople: 0,
  missingRates: [],
};

describe('personel maliyeti yardımcıları', () => {
  it('saat başı, plandan fark, pay', () => {
    expect(hourlyCost({ cost: 90_000, minutes: 600 })).toBe(9_000);
    expect(hourlyCost({ cost: 0, minutes: 0 })).toBeNull();
    expect(planGap(cell({ cost: 110, minutes: 660, plannedCost: 100, plannedMinutes: 600 }))).toEqual({ minutes: 60, cost: 10, pct: 10, unplanned: false });
    expect(planGap(cell({ cost: 50, minutes: 120 }))).toMatchObject({ unplanned: true, minutes: 120 });
    expect(planGap(cell())).toBeNull();
    expect(gapText(planGap(cell({ minutes: 610, plannedMinutes: 600 })), dur)).toBe('plana uygun');
    expect(gapText(planGap(cell({ minutes: 540, plannedMinutes: 600 })), dur)).toBe('−60 dk');
    expect(gapText(planGap(cell({ minutes: 90 })), dur)).toBe('plansız çalışma');
    expect(sharePct(1, 3)).toBe(33.3);
    expect(signedPct(12.5)).toBe('+%12,5');
    expect(signedPct(-4)).toBe('−%4');
  });

  it('dönem kıyası süren dönemi dışarıda bırakır', () => {
    const cmp = periodCompare(report.periods, '2026-12-11')!;
    expect(cmp.current.key).toBe('2026-11-30');
    expect(cmp.previous.key).toBe('2026-11-23');
    expect(cmp.costPct).toBe(20);
    expect(periodCompare(report.periods.slice(1), '2026-12-11')).toBeNull();
  });

  it('plandan sapanlar ve kişi sıralama', () => {
    expect(planDeviants(report.people).map((p) => p.personName)).toEqual(['Burak Er', 'Ali Kaya']);
    expect(arrangePeople(report.people, '', 'gap').map((p) => p.personName)).toEqual(['Burak Er', 'Ali Kaya', 'Zeynep Ak']);
    expect(arrangePeople(report.people, '', 'name').map((p) => p.personName)).toEqual(['Ali Kaya', 'Burak Er', 'Zeynep Ak']);
    expect(arrangePeople(report.people, 'zey', 'cost').map((p) => p.personName)).toEqual(['Zeynep Ak']);
    expect(periodAxisLabel('2026-12-07', 'week')).toMatch(/^7 Ara/);
  });
});

describe('personel maliyeti ekranı derinlik', () => {
  it('özet kartları, plandan sapanlar, şube payı ve kişi araması', async () => {
    renderApp('/panel/personel-maliyeti', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/labor-cost': report },
    });
    const cost = await screen.findByRole('region', { name: 'Personel maliyeti' });
    expect(cost).toHaveTextContent('+%20');
    expect(screen.getByRole('region', { name: 'Plana göre' })).toHaveTextContent(/\+₺200,00/);
    expect(screen.getByRole('region', { name: 'Ciroya oranı' })).toHaveTextContent('son tam hafta %24');
    expect(screen.getByRole('region', { name: 'Saat başı maliyet' })).toHaveTextContent('₺60,00');
    expect(screen.getByText('Haftalara göre personel maliyeti')).toBeInTheDocument();

    const deviants = screen.getByRole('table', { name: 'Plandan sapanlar' });
    expect(within(deviants).getByText('Burak Er')).toBeInTheDocument();
    expect(within(deviants).getByText('Ali Kaya')).toBeInTheDocument();
    expect(within(deviants).queryByText('Zeynep Ak')).not.toBeInTheDocument();

    const branches = screen.getByRole('table', { name: 'Şubelere göre' });
    expect(within(branches).getByRole('progressbar', { name: 'Toplamdaki payı %75' })).toBeInTheDocument();

    const people = screen.getByRole('table', { name: 'Kişilere göre' });
    expect(within(people).getByText('%50')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Kişi ara'), 'burak');
    expect(within(people).queryByText('Ali Kaya')).not.toBeInTheDocument();
    expect(within(people).getByText('plansız çalışma')).toBeInTheDocument();
  });

  it('kişi adı kişi kartına götürür', async () => {
    renderApp('/panel/personel-maliyeti', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /reports/labor-cost': report },
    });
    const people = await screen.findByRole('table', { name: 'Kişilere göre' });
    await userEvent.click(within(people).getByRole('button', { name: 'Zeynep Ak' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m2'));
  });

  it('"Neden değişti?" farkı süre, ücret ve kişiye ayırır; oranın nedenini söyler', async () => {
    const side = (from: string, to: string, c: Partial<LaborCostReport['total']>) => ({ from, to, label: '', ...cell(c) });
    const why: LaborWhy = {
      before: side('2026-11-23', '2026-11-29', { cost: 100_000, minutes: 1000, net: 400_000, ratio: 25 }),
      after: side('2026-11-30', '2026-12-06', { cost: 120_000, minutes: 1200, net: 300_000, ratio: 40 }),
      diff: 20_000,
      effects: [{ key: 'hours', effect: 5_000, people: 1 }, { key: 'rate', effect: 25_000, people: 1 }, { key: 'absent', effect: -20_000, people: 1 }, { key: 'hidden', effect: 10_000, people: 0 }],
      people: {
        items: [
          { membershipId: 'm1', personName: 'Ali Kaya', before: { cost: 60_000, minutes: 600 }, after: { cost: 90_000, minutes: 660 }, diff: 30_000, cause: 'rate', hours: 5_000, rate: 25_000 },
          { membershipId: 'm2', personName: 'Zeynep Ak', before: { cost: 20_000, minutes: 120 }, after: { cost: 0, minutes: 0 }, diff: -20_000, cause: 'absent', hours: 0, rate: 0 },
        ],
        rest: { count: 0, diff: 0 },
      },
      ratio: { before: 25, after: 40, costOnly: 30 },
    };
    renderApp('/panel/personel-maliyeti', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /businesses': [], 'GET /branches': [], 'GET /reports/labor-cost': { ...report, why, missingRates: [{ membershipId: 'm9', personName: 'X' }] } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Neden değişti?' }));
    const dialog = await screen.findByRole('dialog', { name: 'Personel maliyeti neden değişti?' });
    expect(within(dialog).getByText('₺200,00 fazla')).toBeInTheDocument();
    const account = within(dialog).getByRole('region', { name: 'Fark nereden geldi' });
    expect(account).toHaveTextContent(/Çalışma süresi1 kişi\+₺50,00Saat ücreti1 kişi\+₺250,00Bu dönemde hiç çalışmayanlar1 kişi-₺200,00Ücretini göremediğiniz kişiler\+₺100,00Toplam fark\+₺200,00/);
    expect(within(dialog).getByRole('region', { name: 'Ciroya oranı' })).toHaveTextContent(/değiştiği için\+5 puanCiro değiştiği için.*\+10 puan/);
    expect(within(dialog).getByRole('region', { name: 'En çok değişen kişiler' })).toHaveTextContent('saat ücreti ₺60,00 idi, ₺81,82 oldu');
    expect(within(dialog).getByRole('link', { name: 'Ali Kaya' })).toHaveAttribute('href', '/panel/kisiler/m1');
    expect(dialog).toHaveTextContent('1 kişinin ücreti girilmemiş');
  });
});
