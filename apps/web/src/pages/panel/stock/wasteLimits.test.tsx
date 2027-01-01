/** Zayi sayfasında şubenin zayi sınırı: aşan şube, sınır yazma ve kaldırma. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { WasteLimitItem } from './WasteLimits';

const item = (over: Partial<WasteLimitItem> = {}): WasteLimitItem => ({ branchId: 'b1', branchName: 'Merkez', currency: 'TRY', limitPct: 1.5, days: 30, cost: 50000, unpriced: 1, revenue: 2000000, ratio: 2.5, allowed: 30000, over: true, products: [{ productId: 'p', name: 'Ekmek', cost: 50000 }], canEdit: true, ...over });
const fine = (over: Partial<WasteLimitItem> = {}) => item({ branchId: 'b2', branchName: 'Moda', limitPct: 3, allowed: 60000, over: false, products: [], unpriced: 0, ...over });
const wastes = { from: '2026-12-01', to: '2026-12-31', page: 1, pageSize: 100, count: 0, items: [], total: { count: 0, cost: 0, unpricedCount: 0 }, groupBy: 'reason', groups: [], reasons: [], canCreate: true, seesCost: true };
const open = (limits: unknown) =>
  renderApp('/panel/stok/zayi?durum=ACTIVE', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/wastes': wastes, 'GET /stock/wastes/weekdays': { from: '', to: '', weeks: 4, more: 0, items: [] }, 'GET /stock/wastes/limits': limits as object, 'PUT /stock/wastes/limits': { ok: true } } });
const of = (...items: WasteLimitItem[]) => ({ from: '2026-12-02', to: '2026-12-31', items });
const section = () => screen.findByRole('region', { name: 'Zayi sınırı' });

describe('zayi sınırı', () => {
  it('aşan şubeyi, tutarı ve ürünü söyler; yalnız değişen sınırlar gönderilir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(of(item(), fine()));
    const s = await section();
    expect(s).toHaveTextContent('Son 30 günde 1 şube zayi sınırını aştı.');
    expect(within(s).getAllByRole('listitem').map((l) => l.textContent)).toEqual([expect.stringMatching(/^Merkez: cironun %2,5 kadarı, sınır %1,5.*500,00.* zayi, sınırın .*200,00.* üstünde\. En çok: Ekmek .*500,00.*Alış fiyatı bilinmeyen 1 kayıt sayılmadı\./)]);
    await user.click(within(s).getByRole('button', { name: 'Zayi sınırını değiştir' }));
    const d = within(await screen.findByRole('dialog', { name: 'Zayi sınırı' }));
    expect(d.getByLabelText('Merkez')).toHaveValue('1,5');
    await user.clear(d.getByLabelText('Merkez'));
    await user.type(d.getByLabelText('Merkez'), '2,55');
    await user.click(d.getByRole('button', { name: 'Kaydet' }));
    expect(d.getByText('0,1 ile 50 arasında bir sayı yazın.')).toBeInTheDocument();
    expect(api.find('PUT', '/stock/wastes/limits')).toHaveLength(0);
    await user.clear(d.getByLabelText('Merkez'));
    await user.click(d.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/wastes/limits').map((c) => c.body)).toEqual([{ items: [{ branchId: 'b1', limitPct: null }] }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sınır yoksa yazma düğmesi; sınırın içindeyse ve ciro azsa bunu söyler', async () => {
    for (const [data, text, button] of [
      [of(fine({ limitPct: null, allowed: null })), /aşan şubeyi burada görün/, 'Zayi sınırı yaz'],
      [of(fine()), /sınırın içinde: son 30 günde cironun %2,5 kadarı, sınır %3\./, 'Zayi sınırını değiştir'],
      [of(fine({ unpriced: 2, noRevenue: 3 })), /sınır %3\. Alış fiyatı bilinmeyen 2 kayıt sayılmadı\. Cirosu olmayan günlere yazılan 3 kayıt sayılmadı\./, 'Zayi sınırını değiştir'],
      [of(fine({ unpriced: 2 }), fine({ branchId: 'b3' })), /2 şubede zayi sınırın içinde\. Alış fiyatı bilinmeyen 2 kayıt/, 'Zayi sınırını değiştir'],
      [of(fine({ ratio: null, allowed: null, days: 5 })), /en az 14 günlük ciro bekleniyor/, 'Zayi sınırını değiştir'],
    ] as const) {
      const { unmount } = open(data);
      const s = await section();
      expect(s).toHaveTextContent(text);
      expect(within(s).getByRole('button', { name: button })).toBeInTheDocument();
      unmount();
    }
  });

  it('şube gelmiyorsa, yazamayana sınır yokken ve eski sunucuda görünmez', async () => {
    for (const r of [of(), of(fine({ limitPct: null, canEdit: false })), reply(404, { message: 'yok' })]) {
      const { api, unmount } = open(r) as any;
      await expect.poll(() => api.find('GET', '/stock/wastes/limits').length).toBeGreaterThan(0);
      expect(screen.queryByRole('region', { name: 'Zayi sınırı' })).toBeNull();
      unmount();
    }
  });
});
