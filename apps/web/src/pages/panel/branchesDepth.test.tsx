import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Branch, BranchSalesTarget, KioskDevice, Member, SalesSource } from '../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { arrangeBranches, branchReadiness, countDone, readinessPct, staffCount } from './branchInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const B2 = '66666666-6666-4666-8666-666666666666';

const located: Branch = { ...branch, latitude: 41, longitude: 29, geofenceRadiusM: 150 };
const bare: Branch = { ...branch, id: B2, name: 'Bornova', geofenceRadiusM: null };

function member(id: string, units: Member['units'], over: Partial<Member> = {}): Member {
  return { id, status: 'ACTIVE', user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName: id, phone: null }, role: { id: 'r', name: 'Garson', isOwner: false }, units, ...over };
}

const members = [
  member('a', [{ branchId: BRANCH_ID }]),
  member('b', [{ businessId: BUSINESS_ID, branchId: null }]),
  member('c', [{ branchId: BRANCH_ID }], { status: 'DISABLED' }),
  member('o', [], { role: { id: 'o', name: 'Sahip', isOwner: true } }),
];

const source = (over: Partial<SalesSource> = {}): SalesSource => ({
  id: 's1', name: 'Kasa', kind: 'CSV' as SalesSource['kind'], businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', branchId: BRANCH_ID, branchName: 'Kadıköy',
  mapping: null, salesCount: 120, lastImport: null, apiKeys: [], createdAt: '2026-12-01T00:00:00Z', ...over,
});

const target = (branchId: string, set: boolean): BranchSalesTarget => ({
  branchId, branchName: '', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', timeZone: 'Europe/Istanbul', canManage: true,
  target: set ? ({ dailyAmounts: [1, 1, 1, 1, 1, 1, 1] } as unknown as BranchSalesTarget['target']) : null, recent: [], live: false, alerts: [],
});

const kiosk = (branchId: string): KioskDevice => ({
  id: 'k1', name: 'Kapı', branchId, branchName: '', businessName: '', status: 'PAIRED', tokenPrefix: null, pairingExpiresAt: null, pairedAt: null, lastSeenAt: null, revokedAt: null, createdAt: '',
});

describe('şube hazırlığı yardımcıları', () => {
  it('kişi sayısı: şubeye ya da işletmeye bağlı etkin kişiler, sahip hariç', () => {
    expect(staffCount(located, members)).toBe(2);
    expect(staffCount(bare, members)).toBe(1);
  });

  it('maddeler ve oran; bilinmeyen kaynak madde olarak çıkmaz', () => {
    const full = branchReadiness(located, { members, sources: [source()], targets: [target(BRANCH_ID, true)], kiosks: [kiosk(BRANCH_ID)] });
    expect(full.map((c) => [c.key, c.done])).toEqual([['location', true], ['staff', true], ['sales', true], ['target', true], ['kiosk', true]]);
    expect(readinessPct(full)).toBe(100);
    const thin = branchReadiness(bare, { members: [], sources: [source({ salesCount: 0, branchId: B2 })], targets: [target(B2, false)], kiosks: [] });
    expect(thin.find((c) => c.key === 'sales')!.text).toBe('Kaynak var, henüz satış gelmedi');
    expect(readinessPct(thin)).toBe(0);
    expect(branchReadiness(bare, {}).map((c) => c.key)).toEqual(['location']);
    expect(countDone([full, thin], 'staff')).toEqual({ done: 1, of: 2 });
    expect(countDone([branchReadiness(bare, {})], 'sales')).toBeNull();
    const rows = [{ branch: located, pct: 100 }, { branch: bare, pct: 0 }];
    expect(arrangeBranches(rows, '', 'name').map((r) => r.branch.name)).toEqual(['Bornova', 'Kadıköy']);
    expect(arrangeBranches(rows, '', 'missing').map((r) => r.branch.name)).toEqual(['Bornova', 'Kadıköy']);
    expect(arrangeBranches(rows, 'kad', 'name').map((r) => r.branch.name)).toEqual(['Kadıköy']);
  });
});

describe('şubeler ekranı (derinlik)', () => {
  it('kartlar, hazırlık maddeleri ve eksik madde bağlantıları', async () => {
    renderApp('/panel/subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /branches': [located, bare],
        'GET /members': members,
        'GET /sales-sources': [source()],
        'GET /sales-targets': [target(BRANCH_ID, true), target(B2, false)],
        'GET /kiosks': [],
      },
    });
    const tile = await screen.findByRole('region', { name: 'Şube' });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Satış verisi gelen' })).toHaveTextContent('1/2'));
    expect(tile).toHaveTextContent('1 şubede eksik var');
    expect(screen.getByRole('region', { name: 'Konumla giriş-çıkış' })).toHaveTextContent('1/2');
    expect(screen.getByRole('progressbar', { name: 'Kadıköy hazırlık' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Bornova hazırlık maddeleri' });
    expect(within(list).getByText('Konum girilmedi; personel her yerden giriş yapabilir')).toBeInTheDocument();
    expect(within(list).getByText('Satış kaynağı yok')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Konum ekle' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});
