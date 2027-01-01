/** Rafta bekleyen para: kapalı özet, nedenler, transfer ve sipariş bağlantısı, eski sunucu (docs/sozlesme/rafta-bekleyen-para.md). */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { fmtDate, fmtMoney } from '../../../lib/format';
import { reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { IdleItem } from './IdleStock';

const status = {
  business: { id: 'biz' }, businesses: [{ id: 'biz', name: 'Kafe' }], categories: [], warehouses: [], items: [], truncated: false,
  total: { stockValue: 0, unpricedCount: 0, criticalCount: 0, zeroCount: 0, negativeCount: 0, levelMissingCount: 0 },
};
const item = (name: string, extra: Partial<IdleItem> = {}): IdleItem => ({
  product: { id: `p-${name}`, name, unitId: 'u-kg', unit: 'kg' }, branch: { id: 'b-1', name: 'Moda', businessId: 'biz' }, warehouse: { id: 'w-1', name: 'Depo' },
  quantity: 200, kind: 'SLOW', perDay: 1, lasts: 200, excess: 140, value: 140_000, lastOut: '2026-12-20', lastIn: '2026-12-01', inRecipe: true, onOrder: null, moveTo: null, ...extra,
});
const list = (items: IdleItem[], over: object = {}) => ({ windowDays: 60, keepDays: 60, count: items.length, value: 150_000, stockValue: 1_000_000, unknownBranches: [], items, ...over });
const show = (answer: unknown, access: object = {}) =>
  renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes({ ...stockAccess(), ...access } as never), 'GET /stock/levels': status, 'GET /stock/levels/negative': { count: 0, items: [] }, 'GET /stock/levels/idle': answer } });
const title = `Rafta bekleyen para: ${fmtMoney(150_000)}`;

describe('rafta bekleyen para', () => {
  it('kapalı özet olarak durur; açılınca nedeni, gönderilecek şubeyi ve yoldaki siparişi yazar', async () => {
    show(list([
      item('Un', { moveTo: { branch: { id: 'b-2', name: 'Kadıköy' }, quantity: 55, perDay: 2 }, onOrder: { id: 'o-1', no: 'S-00012', quantity: 25 } }),
      item('Nar ekşisi', { kind: 'STOPPED', perDay: 0, lasts: null, quantity: 20, excess: 20, expired: 4, lastOut: '2026-10-02' }),
      item('Kestane', { kind: 'NEVER', perDay: 0, lasts: null, quantity: 10, excess: 10, lastOut: null, inRecipe: false }),
    ], { unknownBranches: ['Bebek'] }));
    const box = await screen.findByRole('region', { name: title });
    expect(box).toHaveTextContent('3 ürün hiç çıkmıyor ya da üç aydan uzun yetecek kadar var. Stok değerinin yüzde 15 kadarı.');
    expect(within(box).queryByRole('listitem')).toBeNull();
    await userEvent.setup({ delay: null }).click(within(box).getByRole('button', { name: 'Ürünleri göster' }));
    const [un, nar, kestane] = within(box).getAllByRole('listitem');
    expect(un).toHaveTextContent('Elde 200 kg var, günde 1 kg çıkıyor: 200 gün yeter.60 günlükten fazlası 140 kg.');
    expect(un).toHaveTextContent('Yolda 25 kg daha var.');
    expect(un).toHaveTextContent('Kadıköy günde 2 kg kullanıyor; 55 kg oraya gönderilebilir.');
    expect(within(un).getByRole('link', { name: 'Transferi hazırla: Un' })).toHaveAttribute('href', '/panel/stok/transfer');
    expect(within(un).getByRole('link', { name: 'S-00012 siparişini aç' })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=siparisler&siparis=o-1');
    expect(nar).toHaveTextContent(`Elde 20 kg var. 60 gündür çıkmıyor; son çıkış ${fmtDate('2026-10-02')}.`);
    expect(nar).not.toHaveTextContent('reçetede');
    expect(kestane).toHaveTextContent('Hiç çıkışı yazılmamış. Kullanılıyorsa stok kaydı yanlıştır, sayın.Hiçbir reçetede kullanılmıyor.');
    expect(box).toHaveTextContent('Bazı satışları stoktan düşmediği için bakılmayan şube: Bebek.');
  });

  it('transfer yetkisi olmayan düğmeyi görmez; ilk beşi görünür, ötekiler açılır', async () => {
    const a = stockAccess();
    show(list(['A', 'B', 'C', 'D', 'E', 'F'].map((n) => item(n, { moveTo: { branch: { id: 'b-2', name: 'Kadıköy' }, quantity: 5, perDay: 2 } })), { count: 9 }), { isOwner: false, permissions: { ...a.permissions, STOCK_TRANSFER: undefined } });
    const user = userEvent.setup({ delay: null });
    const box = await screen.findByRole('region', { name: title });
    await user.click(within(box).getByRole('button', { name: 'Ürünleri göster' }));
    expect(within(box).getAllByRole('listitem')).toHaveLength(5);
    expect(within(box).queryByRole('link', { name: /Transferi hazırla/ })).toBeNull();
    await user.click(within(box).getByRole('button', { name: 'Hepsini göster (6)' }));
    expect(within(box).getAllByRole('listitem')).toHaveLength(6);
    expect(box).toHaveTextContent('3 ürün daha var; şube seçerek daraltın.');
  });

  it('söylenecek ürün yokken ve eski sunucuda hiç görünmez', async () => {
    const bos = show(list([]));
    await screen.findByText('Stok değeri');
    expect(screen.queryByRole('heading', { name: /Rafta bekleyen para/ })).toBeNull();
    bos.unmount();
    show(reply(404, { message: 'Cannot GET' }));
    await screen.findByText('Stok değeri');
    expect(screen.queryByRole('heading', { name: /Rafta bekleyen para/ })).toBeNull();
  });
});
