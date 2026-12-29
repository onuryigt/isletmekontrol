import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { POS_PATHS } from '../../../lib/posPanel';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, type Route, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const path = '/pos/onboarding/' + BRANCH_ID + '/delivery-grant';
const other = '66666666-6666-4666-8666-666666666666';
const active = { active: true, expiresAt: new Date(Date.now() + 900000).toISOString() };
const inactive = { active: false, expiresAt: null };

function setup(routes: Record<string, Route> = {}) {
  const owner = ownerAccess();
  const access: MyAccess = { ...owner, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true } };
  const branch = { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Örnek' };
  const report = { branchId: BRANCH_ID, businessId: BUSINESS_ID, checkedAt: new Date().toISOString(),
    readyForTrial: false, readyForLive: false, checks: [] };
  return renderApp(POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=paket', {
    accountId: ACCOUNT_ID, token: 'test', routes: {
      ...signedInRoutes(access),
      'GET /me/branches': [branch, { ...branch, id: other, name: 'İkinci' }],
      ['GET /pos/onboarding/' + BRANCH_ID + '/readiness']: report,
      ['GET /pos/onboarding/' + other + '/readiness']: { ...report, branchId: other },
      ['GET ' + path]: inactive, ['GET /pos/onboarding/' + other + '/delivery-grant']: inactive,
      ['POST ' + path]: active, ['DELETE ' + path]: inactive, ...routes,
    },
  });
}

describe('Uzaktan teslimat ayar izni', () => {
  it('açılışta yalnız durumu okur, şube ve süre onayından sonra izin verir, anında kaldırır', async () => {
    const actor = userEvent.setup();
    const { api } = setup();
    await actor.click(await screen.findByRole('combobox', { name: 'İzin süresi' }));
    await actor.click(screen.getByRole('option', { name: '30 dakika' }));
    await actor.click(screen.getByText('Geçici izin ver'));
    const prompt = within(await screen.findByRole('dialog'));
    expect(prompt.getByText('Örnek · Merkez')).toBeVisible();
    expect(prompt.getByText(/ileri tarihli sipariş/)).toBeVisible();
    expect(api.find('POST', path)).toHaveLength(0);
    await actor.click(prompt.getByText('30 dakika izin ver'));
    expect(await screen.findByText(/İzin açık · Bitiş/)).toBeVisible();
    expect(api.find('POST', path)[0].body).toEqual({ minutes: 30 });
    expect(api.find('POST', path)[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
    await actor.click(await screen.findByRole('button', { name: 'İzni şimdi kaldır' }));
    expect(await screen.findByText(/İzin kapalı/)).toBeVisible();
    expect(api.find('DELETE', path)).toHaveLength(1);
  });
  it('vazgeçince izin oluşturmaz ve şube değişiminde eski erişimi taşımaz', async () => {
    const actor = userEvent.setup();
    const { api } = setup({ ['GET /pos/onboarding/' + other + '/delivery-grant']: active });
    await actor.click(await screen.findByText('Geçici izin ver'));
    const prompt = within(await screen.findByRole('dialog'));
    expect(prompt.getByText('15 dakika izin ver')).toBeVisible();
    await actor.click(prompt.getByText('Vazgeç'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await actor.click(screen.getByRole('combobox', { name: 'Şube' }));
    await actor.click(screen.getByRole('option', { name: 'İkinci' }));
    const steps = within(await screen.findByRole('navigation', { name: 'Kurulum adımları' }));
    await actor.click(steps.getByRole('button', { name: 'Paket ve kurye' }));
    expect(await screen.findByRole('heading', { name: 'Paket ve kurye' })).toBeVisible();
    expect(await screen.findByText(/İkinci · İzin açık/)).toBeVisible();
    expect(api.find('POST', path)).toHaveLength(0);
    expect(api.find('DELETE', path)).toHaveLength(0);
  });
  it('durum okunamadığında yeni yetki başlatamaz', async () => {
    setup({ ['GET ' + path]: reply(403) });
    expect(await screen.findByText('Uzaktan ayar izni doğrulanamadı.')).toBeVisible();
    expect(screen.queryByText('Geçici izin ver')).toBeNull();
  });
});
