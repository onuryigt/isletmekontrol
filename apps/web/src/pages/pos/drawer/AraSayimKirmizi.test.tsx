// KIRMIZI: PR 222 (74916b17) hatası. i222t/apps/web/src/pages/pos/drawer altına kopyalanıp çalıştırılır; dala girmez.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, fakeApi, ownerAccess, signedInRoutes, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { createPosApi } from '../posApi';
import { Drawer } from './Drawer';

beforeEach(() => sessionStorage.clear());
const state = { from: '2026-01-02T02:00:00Z', to: '2026-01-03T02:00:00Z', timezone: 'UTC', day: '2026-01-02', id: 'd', currency: 'TRY',
  session: { id: 's', opening: 0, cashierId: 'u', cashier: 'Ayşe' }, spotCounts: [], canSpotCount: true, closed: false, suggested: 0,
  canReport: false, canApprove: false, canOpenDrawer: true, people: [], terminals: [], expenses: [], categories: [], denominations: [5], timeline: [],
  control: { open: [], pending: 0, pendingVoid: 0, approvals: 0, issues: 0, manual: 0 } };

it('yanıtı kaybolan sayım listede görünüp bırakıldıktan sonra yapılan aynı tutarlı YENİ sayım da kaydedilir', async () => {
  const rows: { request: string; id: string; createdAt: string; cash: number }[] = [];
  let lose = 1;
  const api = createPosApi({ getDeviceToken: () => 'x', getSessionToken: () => 'y', fetchImpl: fakeApi({
    'GET /pos/day-end': () => ({ ...state, spotCounts: rows.map(({ request: _, ...r }) => r) }),
    'POST /pos/drawers/d/spot-counts': ({ body }: FakeRequest) => {
      let row = rows.find(r => r.request === body.clientRequestId);
      if (!row) rows.push(row = { request: body.clientRequestId, id: 'c' + rows.length, cash: body.cash, createdAt: `2026-01-02T1${rows.length}:00:00Z` });
      if (lose-- > 0) throw new TypeError('Failed to fetch');
      return row;
    },
  }).fetchImpl });
  render(<Drawer api={api} memberId="u" initial="cash" dismiss={vi.fn()} lock={vi.fn()} onDayEnd={vi.fn()}/>);
  const count = async (value: string) => {
    fireEvent.click(await screen.findByRole('tab', { name: 'Ara sayım' }));
    fireEvent.change(screen.getByLabelText('Sayılan nakit'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: /Ara sayımı kaydet/ }));
    await waitFor(() => expect(screen.getByText('Yenile')).toBeEnabled());
  };
  await count('10');                               // 10:00, kayıt yazıldı, yanıt kayboldu
  fireEvent.click(screen.getByText('Yenile'));      // kasiyer listede kaydı görür, yeniden denemez
  await waitFor(() => expect(screen.getByText('2026-01-02 10:00')).toBeVisible());
  await count('12');                               // sonraki sayım
  await count('10');                               // günün üçüncü sayımı, kasada yine 10
  expect(screen.getByText(/Ara sayım kaydedildi/)).toBeVisible();
  expect(rows.map(r => r.cash)).toEqual([1000, 1200, 1000]);
});

it('süre bir kez kaydedildikten sonra başka yöneticinin yazdığı yeni süre, dokunulmadan geri yazılmaz', async () => {
  const rules = { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false };
  let drawer: Record<string, unknown> = { ...rules, maxOpenHours: null };
  const access = { ...ownerAccess(), modules: { POS: true } } as MyAccess;
  access.permissions = { ...access.permissions, POS_MANAGE: 'ACCOUNT', POS_REPORTS_VIEW: 'ACCOUNT' };
  const url = '/pos-admin/drawers/' + BRANCH_ID;
  const { api } = renderApp('/panel/satis-ekrani/kasa', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access),
    'GET /pos-admin/drawers': () => [{ timezone: 'UTC', branchId: BRANCH_ID, name: 'Merkez', day: '2026-01-02', open: [], total: 0, unpaid: 0,
      channels: [], issues: [], alerts: [], missing: 0, ratio: 0, past: 0, noSale: 0, staleMinutes: 60, openTooLong: 0, tills: [], drawer }],
    ['GET ' + url]: { issues: [], manage: true, timeline: [], sessions: [], stats: { from: state.from, to: state.to, timezone: 'UTC', day: '2026-01-02',
      currency: 'TRY', average: 0, open: [], cards: [], categories: [], staff: [], staffDetail: [], operations: [], payments: [] } },
    [`PUT ${url}/rules`]: ({ body }: FakeRequest) => { drawer = { ...drawer, ...body }; return drawer; },
  } });
  const puts = () => api.calls.filter(c => c.method === 'PUT');
  fireEvent.change(await screen.findByLabelText('Açık kasa uyarısı (saat)'), { target: { value: '5' } });
  fireEvent.click(screen.getByText('Kuralları kaydet'));
  await screen.findByText('Kaydedildi.');
  drawer = { ...drawer, maxOpenHours: 24 };         // başka yönetici
  fireEvent.change(screen.getByLabelText('Satışsız açılış sınırı'), { target: { value: '9' } });
  fireEvent.click(screen.getByText('Kuralları kaydet'));
  await waitFor(() => expect(puts()).toHaveLength(2));
  expect(puts()[1].body).not.toHaveProperty('maxOpenHours');
});
