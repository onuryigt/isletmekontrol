/** Kasa personeli düzenleme: kapatılmış şube bağı, yetki dışındaki kişi ve dar ekran. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { Member } from '../../api/types';
import { BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, STAFF_ROLE, type FakeRequest } from '../../test/fakeApi';
import { BRANCH2, card, detailRoutes, ID, member, signedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';

const CLOSED = '99999999-9999-4999-8999-999999999999';
const WAITER = '12121212-1212-4212-8212-121212121212';
const role = (id: string, name: string) => ({ id, name, description: null, allowed: true, blockedReason: null, blockedPermissions: [] });
const shop = (id: string, name: string) => ({ id, name, businessId: BUSINESS_ID, businessName: 'Kafe', activeTillStaff: 1, limit: 100 });
const options = { roles: [role(STAFF_ROLE, 'Personel'), role(WAITER, 'Garson')], branches: [shop(BRANCH_ID, 'Merkez'), shop(BRANCH2, 'Kadıköy')] };
const closed = { businessId: null, branchId: CLOSED, archived: true, locked: false };
const unit = (branchId: string) => ({ businessId: null, branchId, archived: false, locked: false });
const till = (units: Member['units'], over: Partial<Member> = {}) =>
  member(ID, 'Ali Demir', { loginType: 'TILL', version: 'ilk', role: { id: STAFF_ROLE, name: 'Personel', isOwner: false }, units, ...over });

function open(m: Member, others: Member[] = []) {
  return renderApp('/panel/kisiler', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /members': [m, ...others], 'GET /members/till/options': options,
    [`PATCH /members/${ID}`]: ({ body }: FakeRequest) => reply(200, body),
  } });
}
const edit = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Ali Demir düzenle' }));
  return within(await screen.findByRole('dialog', { name: 'Ali Demir' }));
};
const pick = async (d: ReturnType<typeof within>, field: string, name: RegExp | string) => {
  await userEvent.click(d.getByRole('combobox', { name: new RegExp('^' + field) }));
  await userEvent.click(await screen.findByRole('option', { name }));
};
const sent = (api: ReturnType<typeof open>['api']) => api.find('PATCH', `/members/${ID}`).map((c) => c.body);
const NOTE = 'Kapatılmış şubenin bağı kaydedince kaldırılacak.';

it('şubelerinden biri kapatılmış kişinin yalnız rolü değişir; şube bağına dokunulmaz', async () => {
  const { api } = open(till([unit(BRANCH_ID), closed]));
  const d = await edit();
  expect(d.queryByText(/Şube artık listede yok/)).toBeNull();
  await pick(d, 'Rol', 'Garson');
  expect(d.queryByText(NOTE)).toBeNull();
  await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(sent(api)).toEqual([{ expectedVersion: 'ilk', roleId: WAITER }]));
});

it('tek şubesi kapatılmış kişinin de rolü değişir, yeni şube seçmesi istenir', async () => {
  const { api } = open(till([closed]));
  const d = await edit();
  expect(d.getByText('Şube artık listede yok. Yeni bir şube seçin veya kişiyi pasife alın.')).toBeVisible();
  await pick(d, 'Rol', 'Garson');
  await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(sent(api)).toEqual([{ expectedVersion: 'ilk', roleId: WAITER }]));
});

it('şube değişince kapalı şube bağının kaldırılacağı kaydedene kadar yazar', async () => {
  const { api } = open(till([unit(BRANCH_ID), closed]));
  const d = await edit();
  await pick(d, 'Şubeler', /Kadıköy/);
  expect(d.getByText(NOTE)).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(d.getByText(NOTE)).toBeVisible();
  await userEvent.click(d.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(sent(api)).toEqual([{ expectedVersion: 'ilk', units: [{ branchId: BRANCH_ID }, { branchId: BRANCH2 }] }]));
});

it('bütün şubelerini yönetemediği kişide düzenle ve çıkar düğmeleri görünmez', async () => {
  open(till([unit(BRANCH_ID), unit(BRANCH2)], { manageable: false }), [member('b', 'Berk Can', { manageable: true }), member('c', 'Cem Eski')]);
  expect(await screen.findByRole('button', { name: 'Berk Can düzenle' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Cem Eski düzenle' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ali Demir kartını aç' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ali Demir düzenle' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ali Demir çıkar' })).toBeNull();
});

it('kişi kartında uzun tek kelimelik ad satıra bölünür', async () => {
  const name = 'Uzunisimlikişi'.repeat(6);
  const c = card();
  renderApp(`/panel/kisiler/${ID}`, { ...signedIn, routes: detailRoutes(ownerAccess(), { ...c, person: { ...c.person, user: { ...c.person.user, fullName: name } } }) });
  expect(await screen.findByRole('heading', { level: 1, name })).toHaveStyle({ overflowWrap: 'anywhere' });
});

it('kişi kartında rol ve birim düzenleme yalnız kaydedebilecek olana açılır', async () => {
  const c = card();
  renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: detailRoutes(ownerAccess(), { ...c, can: { ...c.can, editMember: false } }) });
  expect(await screen.findByText('Hesap ve rol')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Rol ve birimleri düzenle' })).toBeNull();
  expect(screen.getByRole('button', { name: 'İşten ayrılışı kaydet' })).toBeInTheDocument();
});
