import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtDate } from '../../../lib/format';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { IdlePerson } from './IdleAccess';

const person = (n: number, over: Partial<IdlePerson> = {}): IdlePerson => ({ membershipId: `${n}1111111-1111-4111-8111-111111111111`, personName: `Kişi ${n}`, roleName: 'Garson', unitNames: ['Kadıköy'], till: false, lastAt: '2026-09-10T10:00:00Z', memberSince: '2026-01-05T10:00:00Z', wide: false, ...over });
const open = (idle: unknown, access: MyAccess = ownerAccess(), more: object = {}) =>
  renderApp('/panel/kisiler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /members': [], 'GET /personnel/people': { counts: {}, people: [] }, 'GET /personnel/starters': { today: '2027-01-01', rows: [], noDate: [] }, 'GET /members/idle': idle, ...more } });
const card = async () => within(await screen.findByRole('region', { name: /Uzun süredir kullanılmayan erişim/ }));

describe('uzun süredir kullanılmayan erişim', () => {
  it('son hareketi ve geniş yetkiyi yazar, kişinin hesabına götürür; "erişimi kalsın" yazılır', async () => {
    const a = person(1, { wide: true, roleName: 'İşletme Müdürü' });
    const { api } = open({ days: 60, items: [a, person(2, { lastAt: null, till: true }), person(3, { lastAt: null })] }, ownerAccess(), { [`POST /members/${a.membershipId}/idle/keep`]: { ok: true } });
    const c = await card();
    expect(c.getByRole('heading')).toHaveTextContent('Uzun süredir kullanılmayan erişim: 3');
    expect(c.getByRole('link', { name: 'Kişi 1' })).toHaveAttribute('href', `/panel/kisiler/${a.membershipId}?sekme=hesap`);
    const rows = c.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(`Son hareketi: ${fmtDate('2026-09-10')}. Yönetici yetkileri var.`);
    expect(rows[1]).toHaveTextContent(`Kasaya hiç girmemiş; ${fmtDate('2026-01-05')} günü eklendi.`);
    expect(rows[1]).not.toHaveTextContent('Yönetici');
    await userEvent.click(c.getByRole('button', { name: 'Tümünü göster (3)' }));
    expect(c.getAllByRole('listitem')[2]).toHaveTextContent('Kayıtlı hareketi yok');
    await userEvent.click(c.getByRole('button', { name: 'Kişi 1: erişimi kalsın' }));
    await waitFor(() => expect(api.find('GET', '/members/idle').length).toBeGreaterThan(1));
  });

  it('kimse yoksa, eski sunucuda ve kişi yönetemeyende görünmez', async () => {
    const plain = ownerAccess();
    const viewer = { ...plain, isOwner: false, permissions: { MEMBER_VIEW: 'ACCOUNT' } } as unknown as MyAccess;
    for (const [idle, access, asked] of [[{ days: 60, items: [] }, plain, true], [reply(404, { message: 'yok' }), plain, true], [{ days: 60, items: [person(1)] }, viewer, false]] as const) {
      const { api, unmount } = open(idle, access);
      await screen.findByRole('heading', { name: 'Kişiler' });
      if (asked) await waitFor(() => expect(api.find('GET', '/members/idle').length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 50));
      expect(api.find('GET', '/members/idle').length > 0).toBe(asked);
      expect(screen.queryByText(/Uzun süredir kullanılmayan/)).toBeNull();
      unmount();
    }
  });
});
