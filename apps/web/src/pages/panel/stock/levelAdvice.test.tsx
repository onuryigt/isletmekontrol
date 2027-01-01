/** Kullanıma göre kritik seviye: özet, seçme, miktarı değiştirme ve yazma. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import type { LevelAdviceItem } from './LevelAdvice';

const kg = { id: 'kg', code: 'KG', name: 'Kilogram', abbreviation: 'kg', family: 'MASS' };
const item = (over: Partial<LevelAdviceItem> = {}): LevelAdviceItem => ({ productId: 'p1', name: 'Kıyma', unit: kg, branchId: 'b1', branchName: 'Merkez', quantity: 8, criticalLevel: 5, maxLevel: 10, waitDays: 4, waitKnown: true, supplierName: 'Et A.Ş.', canEdit: true, kind: 'LOW', perDay: 3, need: 14, suggested: 18, suggestedMax: 39, ...over });
const missing = item({ productId: 'p2', name: 'Un', quantity: 90, criticalLevel: null, maxLevel: null, waitDays: 3, waitKnown: false, kind: 'MISSING', perDay: 0.5, need: 2, suggested: 2.5, suggestedMax: null });
const high = item({ productId: 'p3', name: 'Tuz', branchId: 'b2', branchName: 'Moda', criticalLevel: 60, kind: 'HIGH', perDay: 1, suggested: 5, maxLevel: null, suggestedMax: null });
const of = (items: LevelAdviceItem[], unknownBranches: string[] = []) => ({ windowDays: 28, counts: { LOW: 0, MISSING: 0, HIGH: 0, ...Object.fromEntries(items.map((i) => [i.kind, items.filter((x) => x.kind === i.kind).length])) }, unknownBranches, items });
const critical = { businessId: 'x', businesses: [], branches: [], categories: [], items: [], total: { count: 0, productCount: 0, branchCount: 0, suggestionValue: 0, unpricedCount: 0, levelProductCount: 3, levelTrackedCount: 3, levelMissingCount: 0 } };
const open = (advice: unknown, put: unknown = { changed: 2 }) =>
  renderApp('/panel/stok/durum?gorunum=kritik', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels/critical': critical, 'GET /stock/levels/advice': advice as object, 'PUT /stock/levels/advice': put as object } });
const section = () => screen.findByRole('region', { name: 'Kullanıma göre kritik seviye' });

describe('kullanıma göre kritik seviye', () => {
  it('nedenleri söyler; seçilenler değiştirilen miktarla yazılır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = open(of([item(), missing, high], ['Kadıköy']));
    const s = await section();
    expect(s).toHaveTextContent(/1 üründe seviye az.*Düzenli kullanılan 1 üründe seviye yazılmamış\. 1 üründe seviye çok.*bakılmayan şube: Kadıköy\./);
    await user.click(within(s).getByRole('button', { name: 'Önerilen seviyeleri göster' }));
    const d = within(await screen.findByRole('dialog', { name: 'Kullanıma göre kritik seviye' }));
    const rows = d.getAllByRole('listitem').map((l) => l.textContent);
    expect(rows[0]).toMatch(/Mal genelde en çok 4 günde geliyor\. Bu sürede 14 kg kullanılıyor, seviye 5 kg: uyarı geç gelir\.Elde 8 kg var: sipariş zamanı\.Azami seviye de 39 kg olur\./);
    expect(rows[1]).toMatch(/Seviye yazılmamış, günde 0,5 kg kullanılıyor\. Malın kaç günde geldiği bilinmiyor, 3 gün sayıldı\./);
    expect(rows[1]).not.toMatch(/sipariş zamanı|Azami/);
    expect(rows[2]).toMatch(/Seviye 60 kg, günde 1 kg kullanılıyor: 60 gün yetecek mal varken uyarır\./);
    await user.click(d.getByRole('checkbox', { name: 'Tuz · Moda' }));
    const un = d.getByLabelText('Un · Merkez: Kritik seviye');
    await user.clear(un);
    await user.click(d.getByRole('button', { name: 'Seçilenleri yaz (2)' }));
    expect(d.getByText('Sıfırdan büyük bir miktar yazın.')).toBeInTheDocument();
    expect(api.find('PUT', '/stock/levels/advice')).toHaveLength(0);
    await user.type(un, '3,5');
    await user.click(d.getByRole('button', { name: 'Seçilenleri yaz (2)' }));
    await waitFor(() => expect(api.find('PUT', '/stock/levels/advice').map((c) => c.body)).toEqual([{ items: [{ productId: 'p1', branchId: 'b1', criticalLevel: 18, seenCritical: 5, maxLevel: 39 }, { productId: 'p2', branchId: 'b1', criticalLevel: 3.5, seenCritical: null }] }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('şubeden ve mutfaktan gelen malın süresini ayrı söyler; seviye bu arada değiştiyse listeyi yeniler', async () => {
    const user = userEvent.setup({ delay: null });
    const rowsOf = (critical: number) => of([item({ source: 'TRANSFER', waitBasis: 'ASKED', waitDays: 2 }), item({ productId: 'p4', name: 'Sos', source: 'KITCHEN', waitDays: 1, criticalLevel: critical }), item({ productId: 'p5', name: 'Peynir', source: 'TRANSFER', waitBasis: 'ROUND', waitDays: 3 })]);
    let now = 5;
    const { api } = open(() => rowsOf(now), () => (now === 5 ? ((now = 6), reply(409, { message: 'Değişti.' })) : { changed: 2 }));
    await user.click(within(await section()).getByRole('button', { name: 'Önerilen seviyeleri göster' }));
    const d = within(await screen.findByRole('dialog'));
    const rows = d.getAllByRole('listitem').map((l) => l.textContent);
    expect(rows[0]).toMatch(/Başka şubeden genelde 2 günde geliyor\./);
    expect(rows[1]).toMatch(/Mutfakta yapılıyor, bir gün önceden yapılır sayıldı\..*Elde 8 kg var: yapma zamanı\./);
    expect(rows[2]).toMatch(/Şubeye genelde 3 günde bir sevk geliyor\./);
    const kiyma = d.getByLabelText('Kıyma: Kritik seviye');
    await user.clear(kiyma);
    await user.type(kiyma, '21');
    await user.click(d.getByRole('button', { name: 'Seçilenleri yaz (3)' }));
    // Değişen satırın seçimi kalkar, yazılan miktar kalır; pencere kapanmadan yeniden yazılır.
    await user.click(await d.findByRole('button', { name: 'Seçilenleri yaz (2)' }));
    await waitFor(() => expect(api.find('PUT', '/stock/levels/advice')).toHaveLength(2));
    expect((api.find('PUT', '/stock/levels/advice')[1].body as { items: unknown[] }).items).toMatchObject([{ productId: 'p1', criticalLevel: 21, seenCritical: 5 }, { productId: 'p5', criticalLevel: 18 }]);
  });

  it('yazamayan yalnız okur; söylenecek şey yoksa ve eski sunucuda görünmez', async () => {
    const user = userEvent.setup({ delay: null });
    const first = open(of([item({ canEdit: false })]));
    await user.click(within(await section()).getByRole('button', { name: 'Önerilen seviyeleri göster' }));
    const d = within(await screen.findByRole('dialog'));
    expect(d.queryByRole('checkbox')).toBeNull();
    expect(d.queryByRole('button', { name: /yaz/ })).toBeNull();
    first.unmount();
    for (const r of [of([], ['Kadıköy']), reply(404, { message: 'yok' })]) {
      const { api, unmount } = open(r);
      await expect.poll(() => api.find('GET', '/stock/levels/advice').length).toBeGreaterThan(0);
      expect(screen.queryByRole('region', { name: 'Kullanıma göre kritik seviye' })).toBeNull();
      unmount();
    }
  });
});
