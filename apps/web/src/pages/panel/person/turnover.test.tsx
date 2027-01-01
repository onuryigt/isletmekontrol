import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { TurnoverData } from './Turnover';

const data = (over: Partial<TurnoverData> = {}): TurnoverData => ({
  from: '2026-01-02', to: '2027-01-01', months: 12, left: 8, hired: 9, average: 20.5, rate: 39, reasons: [{ reason: 'RESIGNED', count: 6 }, { reason: 'DISMISSED', count: 2 }],
  stay: { early: 4, firstYear: 3, longer: 1, unknown: 0 }, previous: { left: 5, rate: 26.3 },
  branches: ['Merkez', 'Kadıköy', 'Moda', 'Bostancı', 'Ataşehir'].map((branchName, i) => ({ branchId: `b${i}`, branchName, left: 5 - i, average: 6 - i, rate: i ? null : 83.3, early: i ? 0 : 3 })), ...over,
});
const open = (turnover: unknown, access = ownerAccess()) =>
  renderApp('/panel/kisiler?sekme=ayrilanlar', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /members': [], 'GET /personnel/people': { counts: {}, people: [] }, 'GET /personnel/turnover': turnover } });
const card = () => screen.findByRole('region', { name: 'Neden ve ne zaman ayrılıyorlar' });

describe('işten ayrılma', () => {
  it('oran, önceki yıl, neden, kalış süresi ve şubeler', async () => {
    open(data());
    const c = within(await card());
    expect(c.getByText(/Son 12 ayda 8 kişi ayrıldı\. Ortalama 20,5 kişilik ekibe göre oran %39\./)).toBeInTheDocument();
    expect(c.getByText(/Önceki yıl 5 kişi, oran %26,3\. Aynı sürede 9 kişi işe başladı\./)).toBeInTheDocument();
    expect(c.getByText(/en az yarısı ilk üç ayında gitmiş/)).toBeInTheDocument();
    expect(within(c.getByRole('list', { name: 'Ayrılış nedeni' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['İstifa6 kişi', 'İşten çıkarma2 kişi']);
    const branches = within(c.getByRole('list', { name: 'Şubelere göre' }));
    expect(branches.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Merkez5 kişi · %83,33 kişi ilk üç ayında', 'Kadıköy4 kişi', 'Moda3 kişi', 'Bostancı2 kişi']);
    await userEvent.click(c.getByRole('button', { name: 'Hepsini göster (5)' }));
    expect(branches.getAllByRole('listitem')).toHaveLength(5);
  });

  it('yeni hesapta ve küçük ekipte oran yazmaz; tek şubede şube listesi yok', async () => {
    open(data({ months: 2, rate: null, previous: null, hired: 0, stay: { early: 3, firstYear: 0, longer: 0, unknown: 5 }, branches: data().branches.slice(0, 1) }));
    const c = within(await card());
    expect(c.getByText(/Kayıtların başladığı son 2 ayda 8 kişi ayrıldı\./)).toBeInTheDocument();
    expect(c.queryByText(/oran/)).toBeNull();
    expect(c.queryByText(/en az yarısı|işe başladı/)).toBeNull();
    expect(c.queryByText('Şubelere göre')).toBeNull();
  });

  it('ayrılan yoksa ve eski sunucuda görünmez', async () => {
    for (const r of [data({ left: 0 }), reply(404, { message: 'yok' })]) {
      const { api, unmount } = open(r) as any;
      await expect.poll(() => api.find('GET', '/personnel/turnover').length).toBeGreaterThan(0);
      await screen.findByText('Ayrılan kişi yok');
      expect(screen.queryByText('Neden ve ne zaman ayrılıyorlar')).toBeNull();
      unmount();
    }
  });
});
