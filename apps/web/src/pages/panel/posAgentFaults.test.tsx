import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess, PosOverview } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { AgentFaultList, minutesText } from './posAgentFaults';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
function hubAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_HUB_MANAGE: 'ACCOUNT' } };
}
const overview: PosOverview = { adapters: [], sources: [] };

const faults: AgentFaultList = {
  from: '2026-09-22T00:00:00Z',
  to: '2026-12-21T00:00:00Z',
  branches: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', count: 3, open: 1, totalMinutes: 130, avgMinutes: 65, longestMinutes: 1500, lastAt: '2026-12-20T09:00:00Z' }],
  items: [
    { id: 'f1', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Yerel kasa ajanı', agentId: 'ag1', agentName: 'Kasa 1', hostname: 'KASA-PC', downSince: '2026-12-20T09:00:00Z', detectedAt: '2026-12-20T09:31:00Z', closedAt: null, closeReason: null, closeLabel: null, minutes: 1500, lastError: 'Sunucuya ulaşılamadı' },
    { id: 'f2', branchId: BRANCH_ID, branchName: 'Kadıköy', sourceName: 'Yerel kasa ajanı', agentId: 'ag1', agentName: 'Kasa 1', hostname: 'KASA-PC', downSince: '2026-12-10T09:00:00Z', detectedAt: '2026-12-10T09:31:00Z', closedAt: '2026-12-10T10:15:00Z', closeReason: 'RECOVERED', closeLabel: 'Ajan yeniden bağlandı', minutes: 75, lastError: null },
  ],
};

describe('ajan arızaları (F12)', () => {
  it('süreyi okunur yazar', () => {
    expect(minutesText(null)).toBe('—');
    expect(minutesText(45)).toBe('45 dk');
    expect(minutesText(75)).toBe('1 sa 15 dk');
    expect(minutesText(120)).toBe('2 sa');
    expect(minutesText(1500)).toBe('1 gün 1 sa');
  });

  it('şube özeti ve son arızalar ajan sekmesinde görünür', async () => {
    renderApp('/panel/kasa-merkezi?sekme=ajan', {
      ...signedIn,
      routes: { ...signedInRoutes(hubAccess()), 'GET /pos-hub': overview, 'GET /pos-hub/agents': [], 'GET /pos-hub/faults': faults },
    });
    const summary = await screen.findByRole('table', { name: 'Şube bazında arıza özeti' });
    const row = within(summary).getByText('Kadıköy').closest('tr')!;
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(row).getByText('1 sa 5 dk')).toBeInTheDocument();
    expect(within(row).getByText('1 gün 1 sa')).toBeInTheDocument();
    const open = screen.getByTestId('agent-fault-f1');
    expect(within(open).getByText('Açık, sürüyor')).toBeInTheDocument();
    expect(within(open).getByText('Son hata: Sunucuya ulaşılamadı')).toBeInTheDocument();
    expect(within(screen.getByTestId('agent-fault-f2')).getByText('Ajan yeniden bağlandı')).toBeInTheDocument();
  });

  it('arıza yoksa boş durum', async () => {
    renderApp('/panel/kasa-merkezi?sekme=ajan', {
      ...signedIn,
      routes: { ...signedInRoutes(hubAccess()), 'GET /pos-hub': overview, 'GET /pos-hub/agents': [], 'GET /pos-hub/faults': { ...faults, items: [], branches: [] } },
    });
    expect(await screen.findByText('Bu dönemde ajan arızası yok.')).toBeInTheDocument();
  });
});
