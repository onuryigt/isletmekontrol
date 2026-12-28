/** Nakit sınırı paneli: docs/sozlesme/nakit-siniri.md 3 ile 5. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../../api/types';
import { attentionText } from '../../../../lib/attention';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const PATH = '/panel/satis-ekrani/nakit-siniri';
const access = (...keys: string[]) => ({ ...ownerAccess(), role: { ...ownerAccess().role, isOwner: false }, permissions: Object.fromEntries(keys.map((k) => [k, 'ACCOUNT'])), modules: { POS: true } }) as MyAccess;
const unit = { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Kafe', timezone: 'Europe/Istanbul' };
const view = {
  canEditBusiness: true,
  business: { single: { mode: 'WARN', limit: 700000 }, tillLimit: 5000000, updatedByName: 'Ayşe', updatedAt: '2026-12-01T10:00:00Z' },
  branches: [{ id: BRANCH_ID, name: 'Merkez', own: { single: { mode: 'OFF', limit: null }, tillLimit: null, updatedByName: 'Ali', updatedAt: '2026-12-02T10:00:00Z' }, effective: { single: null, till: 5000000 } }],
};
const breach = { id: 'b1', source: 'TICKET', recordId: 'r', ownerId: 'o', ticketNumber: 42, accountName: null, mode: 'BLOCK', limit: 700000, cashTotal: 1000000, amount: 1000000, over: 300000, offline: true, active: false, byName: 'Ali', at: '2026-12-12T10:00:00Z' };
const open = (a: MyAccess, routes: Record<string, unknown> = {}) =>
  renderApp(PATH, { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(a), 'GET /me/branches': [unit], 'GET /pos-admin/cash-limits': view, 'GET /pos-admin/cash-limits/breaches': { truncated: false, items: [breach] }, ...routes } });

it('yalnız değişen alan gider; şube işletmenin sınırına dönebilir', async () => {
  const user = userEvent.setup();
  const { api } = open(access('POS_MANAGE', 'POS_REPORTS_VIEW'), { 'PUT /pos-admin/cash-limits': view });
  const table = await screen.findByRole('table', { name: 'Şubelerin nakit sınırı' });
  expect(table).toHaveTextContent('Biri şubenin, biri işletmenin sınırı');
  await user.click(within(table).getByRole('button', { name: 'Merkez: nakit sınırını düzenle' }));
  let dialog = await screen.findByRole('dialog');
  const save = () => within(dialog).getByRole('button', { name: 'Kaydet' });
  expect(save()).toBeDisabled();
  await user.click(within(dialog).getByLabelText('Tek işlemde alınan nakit'));
  await user.click(await screen.findByRole('option', { name: 'İşletmenin sınırını kullan' }));
  await user.click(save());
  await waitFor(() => expect(api.find('PUT', '/pos-admin/cash-limits')).toHaveLength(1));
  expect(api.find('PUT', '/pos-admin/cash-limits')[0].body).toEqual({ businessId: BUSINESS_ID, branchId: BRANCH_ID, single: null });

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Merkez: nakit sınırını düzenle' }));
  dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByLabelText('Kasada biriken nakit'));
  await user.click(await screen.findByRole('option', { name: 'Aşılınca uyar' }));
  await user.type(within(dialog).getByLabelText(/Kasa sınırı/), '0');
  expect(save()).toBeDisabled();
  await user.clear(within(dialog).getByLabelText(/Kasa sınırı/));
  await user.type(within(dialog).getByLabelText(/Kasa sınırı/), '30.000,50');
  await user.click(save());
  await waitFor(() => expect(api.find('PUT', '/pos-admin/cash-limits')).toHaveLength(2));
  expect(api.find('PUT', '/pos-admin/cash-limits')[1].body).toEqual({ businessId: BUSINESS_ID, branchId: BRANCH_ID, tillLimit: 3000050 });
});

it('yalnız rapor yetkisi olan ayarı görmez ve istemez; aşan nakit işaretleriyle görünür', async () => {
  const { api } = open(access('POS_REPORTS_VIEW', 'SALES_VIEW'));
  const table = await screen.findByRole('table', { name: 'Sınırı aşan nakit' });
  expect(table).toHaveTextContent('Adisyon 42');
  expect(table).toHaveTextContent('Bağlantı yokken');
  expect(table).toHaveTextContent('Sonradan geri alındı');
  expect(screen.queryByText('İşletme geneli')).not.toBeInTheDocument();
  expect(api.find('GET', '/pos-admin/cash-limits')).toHaveLength(0);
});

it('rapor yetkisi olmayan listeyi istemez; eski sunucuda açıklama çıkar', async () => {
  const { api } = open(access('POS_MANAGE'), { 'GET /pos-admin/cash-limits': () => reply(404, { message: 'Not Found' }) });
  expect(await screen.findByText('Nakit sınırı bu sunucu sürümünde yok.')).toBeInTheDocument();
  expect(api.find('GET', '/pos-admin/cash-limits/breaches')).toHaveLength(0);
});

it('dikkat satırı tutar gelmezse tutarsız yazar', () => {
  const line = (data: Record<string, unknown>) => attentionText({ id: '1', kind: 'POS_TILL_CASH', severity: 'warning', branchId: BRANCH_ID, branchName: 'Merkez', at: '2026-12-12T10:00:00Z', link: '/', data } as never).text;
  expect(line({ amount: 5200000, limit: 5000000 })).toMatch(/52\.000.*nakit birikti, sınır.*50\.000/);
  expect(line({ amount: null, limit: null })).toBe('Kasada biriken nakit sınırı aştı');
});
