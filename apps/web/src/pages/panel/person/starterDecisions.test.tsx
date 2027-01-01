import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { notificationTarget } from '../../../components/NotificationBell';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { StarterRow } from './StarterDecisions';

const row = (over: Partial<StarterRow>): StarterRow => ({
  membershipId: '11111111-1111-4111-8111-111111111111', personName: 'Ali Deneme', roleName: 'Garson', branchNames: ['Merkez'], hiredOn: '2026-11-05', kind: 'PROBATION', day: '2027-01-04', daysLeft: 3,
  attendance: { shifts: 20, late: 2, absent: 1 }, tasks: { due: 8, onTime: 6 }, warnings: 1, commendations: 0, rehired: false, canDepart: true, ...over,
});
const open = (starters: unknown, access = ownerAccess()) =>
  renderApp('/panel/kisiler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /members': [], 'GET /personnel/people': { counts: {}, people: [] }, 'GET /personnel/starters': starters } });
const card = () => screen.findByRole('region', { name: 'Yeni başlayanlar' });

describe('yeni başlayanlar', () => {
  beforeEach(() => window.localStorage.clear());

  it('kalan günü, kayıtları ve ayrılış bağlantısını gösterir; yılı dolanda ayrılış önerilmez', async () => {
    open({ today: '2027-01-01', rows: [row({}), row({ membershipId: '22222222-2222-4222-8222-222222222222', personName: 'Ece Yıl', kind: 'YEAR', day: '2027-01-20', daysLeft: 19, attendance: null, tasks: null, warnings: 0 })], noDate: [] });
    const c = within(await card());
    expect(c.getByText('3 gün kaldı')).toBeInTheDocument();
    expect(c.getByText(/20 vardiyadan 2 tanesine geç geldi, 1 tanesine gelmedi\. 8 görevin 6 tanesini zamanında bitirdi\. 1 uyarısı var\./)).toBeInTheDocument();
    expect(c.getByText(/bir yılı doluyor; yıllık izin ve kıdem tazminatı hakkı doğar\.$/)).toBeInTheDocument();
    expect(c.getAllByRole('link', { name: /ayrılışını kaydet/ }).map((a) => a.getAttribute('href'))).toEqual(['/panel/kisiler/11111111-1111-4111-8111-111111111111?sekme=hesap']);
  });

  it('yeniden alınanda uyarır; ayrılış yetkisi yoksa düğme yok; tarihi boş kişiyi söyler', async () => {
    open({ today: '2027-01-01', rows: [row({ rehired: true, canDepart: false, daysLeft: 0, attendance: { shifts: 0, late: 0, absent: 0 } }), row({ membershipId: '44444444-4444-4444-8444-444444444444', personName: 'Eski Yeni', kind: 'YEAR', rehired: true })], noDate: [{ membershipId: '33333333-3333-4333-8333-333333333333', personName: 'Yeni Kişi' }] });
    const c = within(await card());
    expect(c.getByText('Bugün')).toBeInTheDocument();
    expect(c.getByText(/Yazılmış vardiyası yok/)).toBeInTheDocument();
    expect(c.getByText(/yeni deneme süresi geçerli olmayabilir/)).toBeInTheDocument();
    expect(c.getByText(/yıllık izin ve kıdem hakkı daha önce doğmuş olabilir; muhasebecinize sorun/)).toBeInTheDocument();
    expect(c.queryByText(/hakkı doğar/)).toBeNull();
    expect(c.queryByRole('link', { name: /ayrılışını/ })).toBeNull();
    expect(c.getByRole('link', { name: 'Yeni Kişi' })).toBeInTheDocument();
  });

  it('kimse yoksa ve eski sunucuda görünmez', async () => {
    for (const starters of [{ today: '2027-01-01', rows: [], noDate: [] }, reply(404, { message: 'yok' })]) {
      const { api, unmount } = open(starters) as any;
      await screen.findByRole('heading', { name: 'Kişiler' });
      await expect.poll(() => api.find('GET', '/personnel/starters').length).toBeGreaterThan(0);
      expect(screen.queryByText('Yeni başlayanlar')).toBeNull();
      unmount();
    }
  });

  it('bildirim kişiler sayfasını açar; personel ekranında bir yere gitmez', () => {
    const n = { kind: 'PERSONNEL_PROBATION_ENDING', entityType: 'MEMBER', link: '/panel/kisiler' };
    expect(notificationTarget(n, 'panel')).toBe('/panel/kisiler');
    expect(notificationTarget(n, 'staff')).toBeNull();
  });
});
