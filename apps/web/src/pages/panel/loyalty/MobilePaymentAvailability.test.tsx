import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

it.each(['NONE', 'FAKE'])('mobil ödeme listesinde sağlayıcıya göre iade ve iptal sunar (%s)', async (driver) => {
  const base = ownerAccess();
  const access = { ...base, permissions: { ...base.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
  renderApp('/panel/sadakat/mobil-uygulama', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
      'GET /mobile-admin': { business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], campaigns: [], pushDriver: 'http', payDriver: driver },
      'GET /mobile-admin/payments': { provider: driver, items: [{ id: 'p', provider: 'FAKE', memberName: 'Örnek Üye', amount: 1500, status: 'PAID', createdAt: '2026-12-01T00:00:00Z' }] },
    },
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Ödemeler' }));
  expect(await screen.findByText('Örnek Üye')).toBeVisible();
  expect(screen.getByText('Deneme · Alındı')).toBeVisible();
  if (driver === 'NONE') expect(screen.getByText(/Uygulama ödemeleri kapalı/)).toBeVisible();
  for (const name of ['Kısmi iade', 'İade et', 'İptal']) {
    const button = screen.queryByRole('button', { name });
    if (driver === 'NONE') expect(button).toBeNull();
    else expect(button).toBeEnabled();
  }
});

it('sonucu bekleyen, süren ve geri dönmeyen iadeler ayrı yazılır; bunlarda yeniden iade düğmesi yoktur', async () => {
  const base = ownerAccess();
  const access = { ...base, permissions: { ...base.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
  const row = (id: string, memberName: string, over: object) => ({ id, provider: 'FAKE', memberName, amount: 1500, status: 'PAID', createdAt: '2026-12-01T00:00:00Z', ...over });
  renderApp('/panel/sadakat/mobil-uygulama', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
      'GET /mobile-admin': { business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], campaigns: [], pushDriver: 'http', payDriver: 'FAKE' },
      'GET /mobile-admin/payments': { provider: 'FAKE', acceptsRequestId: true, pending: [row('a', 'Ali', { status: 'PENDING' })], items: [row('b', 'Banu', { refundPending: true }), row('c', 'Cem', { refundFailed: true, refundedAmount: 1500 })] },
    },
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Ödemeler' }));
  expect(await screen.findByText('Deneme · Sonucu bekleniyor')).toBeVisible();
  expect(screen.getByText('Deneme · Alındı · İade sürüyor')).toBeVisible();
  expect(screen.getByText('Deneme · Alındı · Para geri dönmedi')).toBeVisible();
  expect(screen.getByText(/Bazı iadelerde para üyeye dönmedi/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'İade et' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'İadeye bak' })).toHaveLength(2);
});
