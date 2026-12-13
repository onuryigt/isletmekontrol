import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess, PosDayCloseGroup, PosSource } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, branch, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { fmtSignedTl } from '../../lib/posHub';
import { coveredBranches, missingZDays, missingZText, nextSyncText, reconcileSummary, reconcileText, worstText } from './posHubInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function hubAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_HUB_MANAGE: 'ACCOUNT' } };
}

const source = (over: Partial<PosSource> = {}): PosSource => ({
  id: 'src-k',
  name: 'Kardo Kadıköy',
  kind: 'PULL',
  adapter: 'kardo',
  adapterLabel: 'Kardo',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  salesCount: 42,
  lastDataAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  staleAfterMinutes: 180,
  stale: false,
  reconcileToleranceTl: 1,
  sync: {
    everyMinutes: 15,
    paused: false,
    nextAt: null,
    lastAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    lastOkAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    lastError: null,
    failures: 0,
    lastRun: { at: new Date(Date.now() - 5 * 60_000).toISOString(), ok: true, created: 3, updated: 1, dayCloses: 0, requests: 4, done: true },
    config: { baseUrl: 'https://api.kardoapp.com', restaurantId: null, startFrom: null, maxDetailsPerRun: 150 },
    secretHint: '…a1b2',
  },
  unmapped: {},
  uncategorizedItems30d: 0,
  ...over,
});

const group = (over: Partial<PosDayCloseGroup> = {}): PosDayCloseGroup => ({
  branchId: BRANCH_ID, branchName: 'Kadıköy', businessDate: '2026-12-10', sourceId: null, sourceName: null, zTotal: 1000, zReceipts: 40, ourTotal: 1000, ourReceipts: 40,
  diff: 0, status: 'OK', toleranceTl: 1, closes: [], ...over,
});

describe('kasa merkezi hesapları', () => {
  it('mutabakat özeti ve en büyük fark', () => {
    const s = reconcileSummary([
      group(),
      group({ businessDate: '2026-12-11', diff: -50, status: 'MISMATCH' }),
      group({ businessDate: '2026-12-12', branchName: 'Moda', diff: 120.5, status: 'MISMATCH' }),
    ]);
    expect(s).toMatchObject({ total: 3, ok: 1, mismatched: 2, netDiff: 70.5 });
    expect(reconcileText(s)).toBe(`3 raporun 1 tanesi tutuyor. Toplam fark ${fmtSignedTl(70.5)}, bizde Z raporundan fazla satış var.`);
    expect(worstText(s)).toBe(`En büyük fark: 12 Ara 2026 · Moda, ${fmtSignedTl(120.5)}.`);
    expect(reconcileText(reconcileSummary([group(), group({ businessDate: '2026-12-11' })]))).toBe('2 raporun hepsi tutuyor.');
    expect(worstText(reconcileSummary([group()]))).toBeNull();
  });

  it('Z raporu olmayan günler: bugün sayılmaz, yalnız kaynağı olan şubeler', () => {
    const branches = [
      { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, archivedAt: null },
      { id: 'b2', name: 'Moda', businessId: BUSINESS_ID, archivedAt: null },
      { id: 'b3', name: 'Başka', businessId: 'other', archivedAt: null },
    ];
    expect(coveredBranches([{ businessId: BUSINESS_ID, branchId: BRANCH_ID }], branches).map((b) => b.name)).toEqual(['Kadıköy']);
    const scope = coveredBranches([{ businessId: BUSINESS_ID, branchId: null }], branches);
    expect(scope.map((b) => b.name)).toEqual(['Kadıköy', 'Moda']);
    const rows = missingZDays([group({ businessDate: '2026-12-10' }), group({ businessDate: '2026-12-11' })], scope, '2026-12-10', '2026-12-13', '2026-12-13');
    expect(rows).toEqual([
      { branchId: BRANCH_ID, branchName: 'Kadıköy', days: ['2026-12-12'] },
      { branchId: 'b2', branchName: 'Moda', days: ['2026-12-10', '2026-12-11', '2026-12-12'] },
    ]);
    expect(missingZText(rows, 3)).toMatch(/^Kadıköy: 12 Ara 2026 · Moda: 10 Ara 2026, 11 Ara 2026 ve 1 gün daha$/);
    expect(missingZDays([], scope, '2026-12-13', '2026-12-13', '2026-12-13')).toEqual([]);
  });

  it('sıradaki çekme', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    expect(nextSyncText({ paused: false, nextAt: '2026-12-13T12:04:00Z' }, now)).toBe('Sonraki çekme 4 dk sonra');
    expect(nextSyncText({ paused: false, nextAt: '2026-12-13T11:59:00Z' }, now)).toBe('Sonraki çekme birazdan');
    expect(nextSyncText({ paused: false, nextAt: '2026-12-13T15:00:00Z' }, now)).toBe('Sonraki çekme 3 sa sonra');
    expect(nextSyncText({ paused: true, nextAt: '2026-12-13T12:04:00Z' }, now)).toBeNull();
    expect(nextSyncText(null, now)).toBeNull();
  });
});

describe('kasa merkezi ekranı', () => {
  it('sıradaki çekmeyi gösterir', async () => {
    const s = source();
    s.sync = { ...s.sync!, nextAt: new Date(Date.now() + 7 * 60_000 + 20_000).toISOString() };
    renderApp('/panel/kasa-merkezi', { ...signedIn, routes: { ...signedInRoutes(hubAccess()), 'GET /pos-hub': { adapters: [], sources: [s] } } });
    expect(await screen.findByText(/Sonraki çekme 7 dk sonra/)).toBeInTheDocument();
  });

  it('mutabakat özeti ve Z raporu olmayan şube', async () => {
    renderApp('/panel/kasa-merkezi?sekme=mutabakat&gun=2026-12-10', {
      ...signedIn,
      routes: {
        ...signedInRoutes(hubAccess()),
        'GET /branches': [branch, { ...branch, id: 'b2', name: 'Moda' }],
        'GET /pos-hub': { adapters: [], sources: [source({ branchId: null, branchName: null })] },
        'GET /pos-hub/day-closes': { groups: [group({ ourTotal: 950, ourReceipts: 38, diff: -50, status: 'MISMATCH' })] },
        'GET /pos-hub/flagged': { items: [], truncated: false },
      },
    });
    const summary = await screen.findByLabelText('Mutabakat özeti');
    expect(summary).toHaveTextContent(`1 raporun hiçbiri tutmuyor. Toplam fark ${fmtSignedTl(-50)}, bizde Z raporundan az satış var.`);
    expect(summary).toHaveTextContent('En büyük fark: 10 Ara 2026 · Kadıköy');
    expect(await screen.findByLabelText('Eksik Z raporları')).toHaveTextContent('Moda: 10 Ara 2026');
    expect(within(screen.getByLabelText('Eksik Z raporları')).queryByText(/Kadıköy/)).toBeNull();
  });
});
