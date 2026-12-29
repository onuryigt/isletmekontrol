/** Bütün bölümlere toplu masa ve toplu eklemeyi geri alma. */
import { wallet } from './SetupWallet.fixture';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const access = () => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
};
const table = (n: number) => ({ id: `t${n}`, name: `Masa ${n}`, shape: 'RECT', x: n, y: 0, w: 1, h: 1, rotation: 0, seats: 4, openTickets: 0 });
const salon = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Salon', sortOrder: 0, gridCols: 10, gridRows: 5, showPlan: true, colorRules: null, fixtures: [], layoutVersion: 1, archived: false, updatedByName: null, updatedAt: '2026-12-12T09:00:00.000Z', tables: [table(1), table(2)] };
const batch = (over = {}) => ({ id: 'b1', kind: 'TABLES', source: 'TABLES', count: 3, createdAt: '2026-12-28T09:00:00.000Z', createdByName: 'Ayşe', undoneAt: null, undoneByName: null, canUndo: true, ...over });
const SETUP = `/pos/setup/${BRANCH_ID}`;
const open = (extra: Record<string, unknown>, areas = [salon]) =>
  renderApp('/panel/satis-ekrani/salon', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access()),
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
      'GET /pos/floor-plan': { branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }, defaultColorRules: DEFAULT_SETTINGS.colorRules, areas },
      [`GET ${SETUP}`]: { batches: [batch(), batch({ id: 'b2', kind: 'MENU', source: 'AI', count: 40 })], steps: [{ step: 'TABLES', summary: { suggested: [{ name: 'Bahçe', count: 8, seats: 2 }] } }] },
      ...extra,
    } as never,
  });

it('bölümler toplam masa sayısıyla önizlenir, sonra eklenir; sayısı artmayan bölüm gönderilmez', async () => {
  const user = userEvent.setup();
  const { api } = open({
    [`POST ${SETUP}/tables`]: (r: FakeRequest) => ({ dryRun: r.body.dryRun, batchId: null, created: r.body.dryRun ? 0 : 2, areas: [{ name: 'Teras', areaId: null, newArea: true, existing: 0, added: ['T 1', 'T 2'] }] }),
  });
  await user.click(await screen.findByRole('button', { name: 'Bütün bölümlere masa aç' }));
  const box = await screen.findByRole('dialog', { name: 'Kadıköy: masaları topluca aç' });
  const first = await within(box).findByRole('group', { name: 'Salon' });
  expect(within(first).getByRole('textbox', { name: 'Toplam masa' })).toHaveValue('2');
  expect(within(box).getByRole('button', { name: 'Önizle' })).toBeDisabled();
  await user.click(within(box).getByRole('button', { name: 'Bölüm ekle' }));
  const row = within(box).getByRole('group', { name: '2. bölüm' });
  await user.type(within(row).getByRole('textbox', { name: 'Toplam masa' }), '2');
  await user.type(within(row).getByRole('textbox', { name: 'Masa adının başı' }), 'T');
  await user.type(within(row).getByRole('textbox', { name: 'Bölüm adı' }), 'Salon');
  expect(within(box).getByText('Bu bölüm listede iki kez var.')).toBeInTheDocument();
  const name = within(box).getAllByRole('textbox', { name: 'Bölüm adı' })[1];
  await user.clear(name);
  await user.type(name, 'Teras');
  await user.click(within(box).getByRole('button', { name: 'Önizle' }));
  expect(await within(box).findByText('Eklenecek masa: 2')).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Masaları ekle' }));
  expect(await screen.findByText(/Eklenen masa: 2/)).toBeInTheDocument();
  const areas = [{ name: 'Teras', count: 2, seats: 4, prefix: 'T' }];
  expect(api.find('POST', `${SETUP}/tables`).map((c) => c.body)).toEqual([{ dryRun: true, areas }, { dryRun: false, areas }]);
});

it('geri almadan önce kalkacaklar ve kalma nedenleri yazılır; düzenlenenler ayrıca istenir', async () => {
  const user = userEvent.setup();
  const { api } = open({
    [`POST ${SETUP}/batches/b1/undo`]: (r: FakeRequest) => ({
      dryRun: r.body.dryRun, kind: 'TABLES', groups: [],
      removed: [{ id: 't1', name: 'Masa 1' }, ...(r.body.includeEdited ? [{ id: 't2', name: 'Masa 2' }] : [])],
      kept: [{ id: 't3', name: 'Masa 3', reason: 'OPEN_TICKET' }, ...(r.body.includeEdited ? [] : [{ id: 't2', name: 'Masa 2', reason: 'EDITED' }])],
    }),
  });
  await user.click(await screen.findByRole('button', { name: 'Toplu eklemeyi geri al' }));
  expect(within(await screen.findByRole('dialog', { name: 'Toplu eklemeler' })).queryByText(/Menü asistanı/)).not.toBeInTheDocument();
  await user.click(await screen.findByRole('button', { name: /Toplu masa ekleme · Masa: 3.*geri al/ }));
  const ask = await screen.findByRole('dialog', { name: 'Bu toplu ekleme geri alınsın mı?' });
  expect(await within(ask).findByText('Açık adisyonda: Masa 3')).toBeInTheDocument();
  expect(within(ask).getByText('Eklendikten sonra düzenlenmiş: Masa 2')).toBeInTheDocument();
  await user.click(within(ask).getByRole('checkbox', { name: 'Sonradan düzenlenenleri de kaldır' }));
  expect(await within(ask).findByText('Kalkacak: 2')).toBeInTheDocument();
  expect(api.find('POST', `${SETUP}/batches/b1/undo`).every((c) => c.body.dryRun)).toBe(true);
  await user.click(within(ask).getByRole('button', { name: 'Geri al' }));
  expect(await screen.findByText('Geri alındı. Arşive kalkan: 2')).toBeInTheDocument();
  await waitFor(() => expect(api.find('POST', `${SETUP}/batches/b1/undo`).at(-1)!.body).toEqual({ dryRun: false, includeEdited: true }));
});

it('bölüm yokken işletme türünün önerisi gelir; eski sunucuda bilgi yazar', async () => {
  const user = userEvent.setup();
  const first = open({}, []);
  await user.click(await screen.findByRole('button', { name: 'Bütün bölümlere masa aç' }));
  expect(within(await screen.findByRole('group', { name: 'Bahçe' })).getByRole('textbox', { name: 'Masa başına kişi' })).toHaveValue('2');
  first.unmount();
  open({ [`GET ${SETUP}`]: reply(404, { statusCode: 404, message: 'Cannot GET' }) });
  await user.click(await screen.findByRole('button', { name: 'Bütün bölümlere masa aç' }));
  expect(await screen.findByText('Bu ekran sunucu sürümünüzde henüz yok.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Önizle' })).not.toBeInTheDocument();
});

it('sunucunun key alanındaki masa önerisini yeni şubede düzenlenebilir getirir', async () => {
  const user = userEvent.setup();
  const { api } = open({ [`GET ${SETUP}`]: {
    branchId: BRANCH_ID, batches: [], steps: [{ key: 'TABLES', summary: { suggested: [{ name: 'Teras', count: 6, seats: 3 }] } }],
  } }, []);
  await user.click(await screen.findByRole('button', { name: 'Bütün bölümlere masa aç' }));
  const row = within(await screen.findByRole('group', { name: 'Teras' }));
  expect(row.getByRole('textbox', { name: 'Toplam masa' })).toHaveValue('6');
  expect(row.getByRole('textbox', { name: 'Masa başına kişi' })).toHaveValue('3');
  expect(api.find('POST', SETUP+'/tables')).toHaveLength(0);
});

it('yazı değişince kredi onayını sıfırlar, şüpheli satırı doğrulatır, taslak masaları kendiliğinden kaydetmez', async () => {
  const user = userEvent.setup();
  const path = '/pos/onboarding/' + BRANCH_ID + '/ai';
  const { api } = open({
    ['GET ' + path]: wallet,
    ['POST ' + path + '/tables']: { areas: [{ name: 'Salon', count: 12, check: false }, { name: 'Bahçe', count: 8, check: true }] },
  });
  await user.click(await screen.findByRole('button', { name: 'Bütün bölümlere masa aç' }));
  await user.click(await screen.findByRole('button', { name: 'Yazıdan masa taslağı' }));
  const text = screen.getByRole('textbox', { name: 'Bölüm adları ve masa sayıları' });
  await user.type(text, 'Salon 12');
  const consent = screen.getByRole('checkbox', { name: /gösterilen kredi tutarını/ });
  await user.click(consent);
  await user.type(text, ', Bahçe 8');
  expect(consent).not.toBeChecked();
  expect(api.find('POST', path+'/tables')).toHaveLength(0);
  await user.click(consent);
  await user.click(screen.getByRole('button', { name: 'Taslak oluştur' }));
  const check = await screen.findByRole('checkbox', { name: /Bahçe.*8/ });
  const apply = screen.getByRole('button', { name: 'Uygula' });
  expect(apply).toBeDisabled();
  expect(api.find('POST', path+'/tables')[0].body).toMatchObject({ description: 'Salon 12, Bahçe 8', expectedCredits: 1, consent: true });
  await user.click(check);
  await user.click(apply);
  expect(within(screen.getByRole('group', { name: 'Salon' })).getByRole('textbox', { name: 'Toplam masa' })).toHaveValue('12');
  expect(within(screen.getByRole('group', { name: 'Bahçe' })).getByRole('textbox', { name: 'Toplam masa' })).toHaveValue('8');
  expect(api.find('POST', SETUP+'/tables')).toHaveLength(0);
});
