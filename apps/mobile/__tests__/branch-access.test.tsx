import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { HomeScreen } from '../src/screens/HomeScreen';
import { access, account, fakeFetch, renderWithSession, seedSession, user } from '../test/helpers';

const accountId = '11111111-1111-4111-8111-111111111111';
const businessId = '22222222-2222-4222-8222-222222222222';
const a = { id: '33333333-3333-4333-8333-333333333333', businessId, businessName: 'Kafe', name: 'Merkez' };
const b = { ...a, id: '44444444-4444-4444-8444-444444444444', name: 'Sahil' };
const runtime = (branchId: string) => ({
  accountId, businessId, branchId, schemaVersion: 1, checkedAt: new Date().toISOString(),
  revision: 'a'.repeat(64), modules: { POS: true, SALES: true },
  capabilities: { reports: true, sell: false, pay: false, deliver: false, manage: false, setupAi: false },
  surfaces: ['owner'],
});

afterEach(() => jest.restoreAllMocks());

it('şubeyi değiştirince veya arka plana geçince ciroyu gizler, kasa raporu iznini satış izni saymaz', async () => {
  let change: ((state: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') change = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() };
  });
  await seedSession('session', accountId);
  const f = fakeFetch({
    'GET /me': { user, accounts: [{ ...account, id: accountId }] },
    'GET /me/access': { ...access({ SALES_VIEW: 'BRANCH', POS_REPORTS_VIEW: 'BRANCH' }), account: { ...account, id: accountId } },
    'GET /me/branches?permission=SALES_VIEW': [a],
    'GET /me/branches?permission=POS_REPORTS_VIEW': [a, b],
    ['GET /modules/branches/' + a.id + '/runtime']: runtime(a.id),
    ['GET /modules/branches/' + b.id + '/runtime']: runtime(b.id),
    ['GET /pos-admin/mobile/' + a.id + '/summary']: {
      accountId, businessId, branchId: a.id, localFrom: '2026-12-18T03:00', localTo: '2026-12-19T03:00', revenue: 123456, receipts: 14,
      payments: [{ owner: 'Gizli' }],
    },
  });
  await renderWithSession(<HomeScreen />, f.impl);
  await fireEvent.press(await screen.findByText('Şube erişimim'));
  await act(async () => change?.('active'));
  await fireEvent.press(await screen.findByText('Kafe · Merkez'));
  expect(await screen.findByText(/1\.234,56/)).toBeTruthy();
  expect(screen.getByText(/14 fiş/)).toBeTruthy();
  expect(screen.queryByText(/Gizli/)).toBeNull();
  await fireEvent.press(screen.getByText('Şube değiştir'));
  expect(screen.queryByText(/1\.234,56/)).toBeNull();
  await fireEvent.press(await screen.findByText('Kafe · Sahil'));
  expect(await screen.findByText(/Yetkili ekranlarınız/)).toBeTruthy();
  expect(f.calls.filter(c => c.path.endsWith('/summary') && c.path.startsWith('/pos-admin/mobile/'))).toHaveLength(1);
  await fireEvent.press(screen.getByText('Şube değiştir'));
  await fireEvent.press(await screen.findByText('Kafe · Merkez'));
  expect(await screen.findByText(/1\.234,56/)).toBeTruthy();
  await act(async () => change?.('background'));
  expect(screen.queryByText(/1\.234,56/)).toBeNull();
  await act(async () => change?.('active'));
  expect(await screen.findByText('Kafe · Merkez')).toBeTruthy();
  expect(screen.queryByText(/1\.234,56/)).toBeNull();
});
