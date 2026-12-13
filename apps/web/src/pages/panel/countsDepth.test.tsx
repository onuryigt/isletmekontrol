import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { CountEntryView, CountReport, CountSessionView } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { missingDaysText } from './CountsPage';
import { byCounter, filterSessions, flaggedNames, missingCounts, repeatedDifferences } from './countInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const BRANCH2 = '66666666-6666-4666-8666-666666666666';

const entry = (patch: Partial<CountEntryView>): CountEntryView => ({
  id: 'e',
  itemId: 'i-sut',
  kind: 'ITEM',
  name: 'Süt',
  unit: 'lt',
  expectation: 'PREVIOUS',
  counted: 0,
  received: null,
  openingAmount: null,
  cashOutTotal: null,
  cashOuts: [],
  previous: null,
  sales: null,
  expected: null,
  difference: null,
  tolerance: null,
  flagged: false,
  reason: null,
  reasonText: null,
  ...patch,
});

const session = (id: string, day: string, who: { id: string; name: string }, entries: CountEntryView[], over: Partial<CountSessionView> = {}): CountSessionView => {
  const cash = entries.find((e) => e.kind === 'CASH');
  return {
    id,
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe',
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    templateId: 't1',
    templateName: 'Kapanış',
    businessDate: day,
    countedBy: who,
    submittedAt: `${day}T20:00:00Z`,
    note: null,
    status: 'ACTIVE',
    voided: null,
    entries,
    summary: { items: entries.length, flagged: entries.filter((e) => e.flagged).length, cashDifference: cash ? (cash.difference ?? 0) : null },
    ...over,
  };
};

const ayse = { id: 'm-ayse', name: 'Ayşe Yılmaz' };
const can = { id: 'm-can', name: 'Can Demir' };
const kasa = (diff: number) => entry({ id: `k${diff}`, itemId: 'i-kasa', kind: 'CASH', name: 'Kasa', unit: null, difference: diff, flagged: diff !== 0 });
const sut = (diff: number) => entry({ id: `s${diff}`, difference: diff, flagged: diff !== 0 });

const sessions = [
  session('s1', '2026-12-08', ayse, [kasa(-50), sut(-2)]),
  session('s2', '2026-12-09', ayse, [kasa(-30), sut(-1)]),
  session('s3', '2026-12-10', can, [kasa(0), sut(0)]),
  session('s4', '2026-12-10', can, [kasa(-100), sut(-4)], { status: 'VOIDED', branchId: BRANCH2, branchName: 'Moda' }),
];

describe('sayım yardımcıları (derinlik)', () => {
  it('tekrarlayan farklar yalnız geçerli sayımlardan', () => {
    const r = repeatedDifferences(sessions);
    expect(r.map((x) => [x.name, x.times, x.counted, x.total])).toEqual([
      ['Kasa', 2, 3, -80],
      ['Süt', 2, 3, -3],
    ]);
    expect(r[0].lastDay).toBe('2026-12-09');
  });

  it('kişiye göre ve arama', () => {
    expect(byCounter(sessions)).toEqual([
      { id: 'm-ayse', name: 'Ayşe Yılmaz', sessions: 2, flagged: 2, cash: -80 },
      { id: 'm-can', name: 'Can Demir', sessions: 1, flagged: 0, cash: 0 },
    ]);
    expect(filterSessions(sessions, 'süt').map((s) => s.id)).toEqual(['s1', 's2', 's4']);
    expect(filterSessions(sessions, 'moda').map((s) => s.id)).toEqual(['s4']);
    expect(flaggedNames(sessions[0])).toBe('Kasa, Süt');
    expect(flaggedNames(session('x', '2026-12-01', ayse, [kasa(-1), sut(-1), entry({ itemId: 'a', name: 'Un', flagged: true }), entry({ itemId: 'b', name: 'Şeker', flagged: true })]))).toBe(
      'Kasa, Süt ve 2 kalem daha',
    );
  });

  it('sayımı girilmemiş günler: bugün sayılmaz, şubesiz şablon bütün şubelere geçer', () => {
    const branches = [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID },
      { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID },
      { id: 'x', name: 'Başka', businessId: 'other' },
    ];
    const range = { from: '2026-12-08', to: '2026-12-11' };
    const out = missingCounts([{ businessId: BUSINESS_ID, branchId: null }], branches, sessions, range, '2026-12-11');
    expect(out).toEqual([
      { branchId: BRANCH2, branchName: 'Moda', days: ['2026-12-08', '2026-12-09', '2026-12-10'] },
    ]);
    expect(missingCounts([{ businessId: BUSINESS_ID, branchId: BRANCH_ID }], branches, sessions, { from: '2026-12-11', to: '2026-12-11' }, '2026-12-11')).toEqual([]);
    expect(missingCounts([{ businessId: BUSINESS_ID, branchId: null }], branches, sessions, range, '2026-12-11', BRANCH_ID)).toEqual([]);
    expect(missingDaysText(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'])).toMatch(/ve 1 gün daha$/);
  });
});

describe('yönetici sayım sayfası (derinlik)', () => {
  const today = dayKey(new Date());
  const d = (n: number) => dayKey(addDays(new Date(), n));
  const live = [session('s1', d(-3), ayse, [kasa(-50), sut(-2)]), session('s2', d(-2), ayse, [kasa(-30), sut(-1)]), session('s3', d(-1), can, [kasa(0), sut(0)])];
  const report: CountReport = {
    from: d(-6),
    to: today,
    salesModuleOn: true,
    sessions: live,
    totals: { sessions: 3, flaggedSessions: 2, flaggedItems: 4, cashDifference: -80 },
  };

  it('tekrarlayan farklar, eksik günler, kişiye göre ve arama', async () => {
    renderApp('/panel/sayim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /counts': report,
        'GET /counts/templates': [{ id: 't1', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy', name: 'Kapanış', canEdit: true, items: [], updatedAt: '' }],
      },
    });
    const repeated = await screen.findByRole('table', { name: 'Tekrarlayan farklar' });
    expect(within(repeated).getByText('Kasa')).toBeInTheDocument();
    expect(within(repeated).getByText('−80,00 TL')).toBeInTheDocument();
    expect(within(repeated).getAllByText('2 / 3 sayım')).toHaveLength(2);

    const missing = await screen.findByRole('table', { name: 'Sayımı girilmemiş günler' });
    expect(within(missing).getByText('Kadıköy')).toBeInTheDocument();
    expect(within(missing).getByText('3')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Sayım' })).toHaveTextContent('3 gün sayılmadı');

    const counters = screen.getByRole('table', { name: 'Sayan kişiye göre' });
    expect(within(counters).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(counters).getByText('2 sayım')).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Sayımlar' });
    expect(within(table).getAllByText('Kasa, Süt')).toHaveLength(2);
    await userEvent.type(screen.getByLabelText('Şube, sayım, kişi ya da kalem ara'), 'can');
    expect(within(table).queryByText('Ayşe Yılmaz')).not.toBeInTheDocument();
    expect(within(table).getByText('Can Demir')).toBeInTheDocument();
  });

  it('hazır aralık düğmesi tarihleri değiştirir', async () => {
    const { api } = renderApp('/panel/sayim', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /counts': report } });
    await screen.findByRole('table', { name: 'Sayımlar' });
    expect(screen.getByRole('button', { name: 'Son 7 gün' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Dün' }));
    await waitFor(() => expect(api.find('GET', '/counts').some((c) => c.query.get('from') === d(-1) && c.query.get('to') === d(-1))).toBe(true));
  });
});
