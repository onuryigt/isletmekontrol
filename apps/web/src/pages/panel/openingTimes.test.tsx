import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const issue = (o = {}) => ({ side: 'OPEN', days: 24, times: 4, minutes: 40, weekdays: [6], always: false, planned: 4, uncovered: 3, recent: [{ day: '2026-12-27', minutes: 40 }], lost: { amount: 1200, days: 4 }, ...o });
const branch = (n: number, o = {}) => ({ branchId: n ? `b-${n}` : BRANCH_ID, branchName: `Şube ${n}`, currency: 'TRY', canEditHours: true, issues: [issue()], ...o });
const hours = { branchId: BRANCH_ID, branchName: 'Şube 0', businessName: 'İşletme', configured: true, days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, closed: false, openMinute: 540, closeMinute: 1380 })), updatedAt: null, salesTarget: null, dayCutoffHour: null, suggestedCutoffHour: null, canEdit: true };
const open = (report: unknown) =>
  renderApp('/panel/giris-cikis', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance': [], 'GET /attendance/missed': [], 'GET /attendance/gaps': { items: [] }, 'GET /attendance/opening-times': report, [`GET /branches/${BRANCH_ID}/working-hours`]: hours } });

it('geç açılan şubenin gününü, vardiyasını ve kaçan satışını söyler; saat penceresini açar', async () => {
  const { api } = open({ days: 28, items: [branch(0), branch(1, { canEditHours: false, currency: null, issues: [issue({ side: 'CLOSE', minutes: 30, weekdays: [], always: true, uncovered: 0, lost: null })] }), branch(2, { targetHours: { open: 540, close: 1380 } })] });
  const row = (await screen.findByRole('heading', { name: 'Şube 0' })).closest('li')!;
  expect(row).toHaveTextContent('Bakılan 24 günün 4 gününde geç açıldı, genelde 40 dakika. En çok: Pazar.');
  expect(row).toHaveTextContent('3 günde açılış saatine vardiya yazılmamıştı. 1 günde açılışa vardiya yazılmıştı ama ilk giriş geç oldu.');
  expect(row).toHaveTextContent('4 günde toplam ₺12,00 satış kaçmış olabilir.');
  const second = screen.getByRole('heading', { name: 'Şube 1' }).closest('li')!;
  expect(second).toHaveTextContent('erken kapandı, genelde 30 dakika.Neredeyse her gün böyle.');
  expect(within(second).queryByRole('button')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Şube 2' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Hepsini göster (3)' }));
  expect(screen.getByRole('heading', { name: 'Şube 2' }).closest('li')!).toHaveTextContent('ciro hedefindeki saate bakıldı (09:00 ile 23:00 arası)');
  expect(row).not.toHaveTextContent('ciro hedefindeki');
  await userEvent.click(screen.getByRole('button', { name: 'Şube 0: çalışma saatlerini aç' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(api.find('GET', `/branches/${BRANCH_ID}/working-hours`)).toHaveLength(1);
});

it('sorun yoksa ve eski sunucuda görünmez', async () => {
  for (const r of [{ days: 28, items: [] }, reply(404, { message: 'yok' })]) {
    const { api, unmount } = open(r);
    await waitFor(() => expect(api.find('GET', '/attendance/opening-times').length).toBeGreaterThan(0));
    await screen.findByText('Bu aralıkta kayıt yok');
    expect(screen.queryByText('Yazılı saatine uymayan şubeler')).toBeNull();
    unmount();
  }
});
