/** Kişiler listesinde toplu işlem: docs/sozlesme/yonetici-oturum-yonetimi.md 2. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { Member } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, STAFF_ROLE } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const member = (id: string, fullName: string, over: Partial<Member> = {}): Member => ({
  id, status: 'ACTIVE', version: `v-${id}`, user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName, phone: null },
  role: { id: STAFF_ROLE, name: 'Personel', isOwner: false }, units: [{ businessId: null, branchId: BRANCH_ID }], ...over,
});
const free = { openAttendance: null, openDrawers: [], openTickets: 0, openCourierShifts: [], hasPin: true };
const list = [member('m-1', 'Ayşe Yılmaz'), member('m-2', 'Can Demir'), member('m-3', 'Sahip Kişi', { role: { id: 'r-o', name: 'Hesap sahibi', isOwner: true } })];

it('seçilenler sürümleriyle gider; atlanan kişi nedeniyle yazılır', async () => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /members': list,
    'GET /personnel/people/m-1/departure-check': free, 'GET /personnel/people/m-2/departure-check': free,
    'POST /members/bulk': { done: 1, unchanged: 0, skipped: 1, items: [{ id: 'm-1', result: 'DONE', version: 'v2' }, { id: 'm-2', result: 'SKIPPED', code: 'MEMBER_CHANGED', message: 'Kişi başka bir ekranda değişti.' }] },
  } });
  await user.click(await screen.findByRole('button', { name: 'Toplu işlem' }));
  const bar = screen.getByRole('group', { name: 'Toplu işlem' });
  expect(within(bar).getByRole('button', { name: 'Pasife al' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: 'Ayşe Yılmaz' }));
  expect(within(bar).getByText('1 kişi seçildi')).toBeInTheDocument();
  // Hesap sahibi "Listedekileri seç" ile de seçilmez.
  await user.click(within(bar).getByRole('button', { name: 'Listedekileri seç' }));
  expect(within(bar).getByText('2 kişi seçildi')).toBeInTheDocument();
  await user.click(within(bar).getByRole('button', { name: 'Pasife al' }));
  const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pasife al' });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  await waitFor(() => expect(api.find('POST', '/members/bulk')).toHaveLength(1));
  expect(api.find('POST', '/members/bulk')[0].body).toEqual({ action: 'DISABLE', members: [{ id: 'm-1', expectedVersion: 'v-m-1' }, { id: 'm-2', expectedVersion: 'v-m-2' }] });
  const skipped = await screen.findByRole('list', { name: 'Atlananlar' });
  expect(skipped).toHaveTextContent('Can Demir: Kişi başka bir ekranda değişti.');
  await user.click(screen.getByRole('button', { name: 'Tamam' }));
  expect(await screen.findByRole('button', { name: 'Toplu işlem' })).toBeInTheDocument();
});

it('sürüm göndermeyen eski sunucuda toplu işlem görünmez', async () => {
  renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': list.map((m) => ({ ...m, version: undefined })) } });
  await screen.findByText('Ayşe Yılmaz');
  expect(screen.queryByRole('button', { name: 'Toplu işlem' })).not.toBeInTheDocument();
});

it('pasife almada açık iş sonucu beklenir; işi olan işaretlenmeden, bakılamayan hiç gönderilmez', async () => {
  const user = userEvent.setup();
  const people = ['1', '2', '3', '4', '5', '6'].map((n) => member(`p-${n}`, `Kişi ${n}`));
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  let now = 0;
  let most = 0;
  let broken = true;
  const checks = Object.fromEntries(people.map((m) => [`GET /personnel/people/${m.id}/departure-check`, async () => {
    most = Math.max(most, ++now);
    await gate;
    now--;
    if (m.id === 'p-1' && broken) return reply(500, { message: 'x' });
    return m.id === 'p-2' ? { ...free, openTickets: 3, openDrawers: [{ branchName: 'Kadıköy', terminalName: 'Kasa 1', openedAt: '2026-12-12T09:00:00Z' }] } : free;
  }]));
  const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /members': people, ...checks, 'POST /members/bulk': { done: 5, unchanged: 0, skipped: 0, items: [] },
  } });
  await user.click(await screen.findByRole('button', { name: 'Toplu işlem' }));
  const bar = screen.getByRole('group', { name: 'Toplu işlem' });
  await user.click(within(bar).getByRole('button', { name: 'Listedekileri seç' }));
  await user.click(within(bar).getByRole('button', { name: 'Pasife al' }));
  const dialog = await screen.findByRole('dialog');
  const confirm = within(dialog).getByRole('button', { name: 'Pasife al' });
  expect(within(dialog).getByText('Açık işlere bakılıyor: 0 / 6')).toBeInTheDocument();
  expect(confirm).toBeDisabled();
  expect(most).toBe(4);
  release();
  expect(await within(dialog).findByText(/pasife alınmayacaklar: Kişi 1/)).toBeInTheDocument();
  const busy = within(dialog).getByRole('list', { name: 'Açık işi olanlar' });
  expect(busy).toHaveTextContent('Kişi 2');
  expect(busy).toHaveTextContent('Açık adisyon sayısı · 3');
  expect(within(dialog).getByText(/^4 kişi pasife alınır/)).toBeInTheDocument();
  await user.click(within(busy).getByRole('checkbox', { name: 'Kişi 2: yine de pasife al' }));
  broken = false;
  await user.click(within(dialog).getByRole('button', { name: 'Tekrar dene' }));
  expect(await within(dialog).findByText(/^6 kişi pasife alınır/)).toBeInTheDocument();
  expect(api.find('GET', '/personnel/people/p-3/departure-check')).toHaveLength(1);
  // Onay geri alınınca kişi istekten çıkar.
  await user.click(within(dialog).getByRole('checkbox', { name: 'Kişi 2: yine de pasife al' }));
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  await waitFor(() => expect(api.find('POST', '/members/bulk')).toHaveLength(1));
  expect((api.find('POST', '/members/bulk')[0].body as { members: { id: string }[] }).members.map((m) => m.id)).toEqual(['p-1', 'p-3', 'p-4', 'p-5', 'p-6']);
});
