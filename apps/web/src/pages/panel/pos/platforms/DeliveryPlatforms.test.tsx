/** Merkezden yemek platformları: liste, toplu değişiklik, satır satır sonuç ve istek kaydı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../../api/client';
import type { MyAccess } from '../../../../api/types';
import { applyPlatformChange, changeRequests, connectedRows, type PlatformOverview, type PlatformTarget, totalsByCurrency } from '../../../../lib/deliveryPlatforms';
import { ACCOUNT_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../../test/fakeApi';
import { renderApp } from '../../../../test/render';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PATH = '/panel/satis-ekrani/platformlar';

function access(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT' }, modules: { POS: true, CHANNELS: true } } as MyAccess;
}
const cell = (platform: string, state: string, over = {}) => ({ platform, state, minutes: state === 'NONE' ? null : 15, orders: 0, total: 0, cancelled: 0, waiting: 0, ...over });
const place = (branchId: string, branchName: string, platforms: unknown[], currency = 'TRY') => ({ branchId, branchName, businessId: 'i1', businessName: 'Yılmaz Kafe', currency, today: '2026-12-28', platforms });
const overview = (over = {}) => ({
  prepMinutes: [10, 15, 20, 30],
  maxRows: 100,
  requestLog: true,
  branches: [
    place(A, 'Kadıköy', [cell('GETIR', 'OPEN', { orders: 12, total: 480_000, cancelled: 1, waiting: 2 }), cell('TRENDYOL', 'CLOSED')]),
    place(B, 'Berlin', [cell('GETIR', 'OPEN', { orders: 3, total: 9_000 }), cell('TRENDYOL', 'NONE')], 'EUR'),
    place(C, 'Moda', [cell('GETIR', 'NONE'), cell('TRENDYOL', 'NONE')]),
  ],
  ...over,
}) as unknown as PlatformOverview;

const requests = {
  from: '2026-11-29', to: '2026-12-28', page: 1, pageSize: 50, total: 120, errors: 1, retentionDays: 30,
  kinds: [{ kind: 'ORDERS', label: 'Siparişleri alma' }, { kind: 'ACCEPT', label: 'Sipariş onayı' }],
  items: [
    { id: 'r1', branchId: A, branchName: 'Kadıköy', platform: 'GETIR', kind: 'ORDERS', kindLabel: 'Siparişleri alma', ok: false, code: 'HTTP_503', reason: 'Platform isteği 503 koduyla geri çevirdi.', orders: [], durationMs: 212, repeats: 14, firstAt: '2026-12-28T09:00:00.000Z', lastAt: '2026-12-28T09:07:00.000Z' },
    { id: 'r2', branchId: A, branchName: 'Kadıköy', platform: 'GETIR', kind: 'ACCEPT', kindLabel: 'Sipariş onayı', ok: true, code: null, reason: null, orders: ['G-77'], durationMs: 1500, repeats: 1, firstAt: '2026-12-28T08:00:00.000Z', lastAt: '2026-12-28T08:00:00.000Z' },
  ],
};
const routes = (over = {}) => ({ ...signedInRoutes(access()), 'GET /pos/delivery-platforms': overview(), 'GET /pos/delivery-platforms/requests': requests, ...over });

describe('yardımcılar', () => {
  it('bağlı olmayan platform satır olmaz; farklı para birimleri toplanmaz', () => {
    const rows = connectedRows(overview().branches);
    expect(rows.map((r) => r.key)).toEqual([`${A}:GETIR`, `${A}:TRENDYOL`, `${B}:GETIR`]);
    expect(totalsByCurrency(rows)).toEqual([{ currency: 'TRY', total: 480_000 }, { currency: 'EUR', total: 9_000 }]);
  });

  it('istek platform başına ve sunucu sınırına göre bölünür; seçilmeyen eşleşme gitmez', () => {
    const x = (branchId: string, platform: string): PlatformTarget => ({ key: `${branchId}:${platform}`, branchId, branchName: branchId, platform });
    const parts = changeRequests([x('1', 'GETIR'), x('2', 'GETIR'), x('3', 'GETIR'), x('1', 'MIGROS')], 2);
    expect(parts.map((p) => p.map((r) => r.key))).toEqual([['1:GETIR', '2:GETIR'], ['3:GETIR'], ['1:MIGROS']]);
  });

  it('bağlantı kesilince sonucu bilinmeyen yinelenmez, kalanlar gönderilmez', async () => {
    const x = (branchId: string): PlatformTarget => ({ key: `${branchId}:GETIR`, branchId, branchName: branchId, platform: 'GETIR' });
    const post = vi.fn()
      .mockResolvedValueOnce({ results: [{ branchId: '1', platform: 'GETIR', status: 'CHANGED' }] })
      .mockRejectedValueOnce(new TypeError('ağ'));
    const out = await applyPlatformChange({ post } as never, [x('1'), x('2'), x('3')], { enabled: false }, 1, () => {});
    expect(out.map((r) => r.status)).toEqual(['CHANGED', 'UNKNOWN', 'NOT_SENT']);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('sunucu isteği geri çevirirse satır "yapılamadı" olur', async () => {
    const post = vi.fn().mockRejectedValue(new ApiError(403, 'Yetkiniz yok.'));
    const out = await applyPlatformChange({ post } as never, [{ key: '1:GETIR', branchId: '1', branchName: '1', platform: 'GETIR' }], { minutes: 20 }, 100, () => {});
    expect(out).toMatchObject([{ status: 'FAILED', message: 'Yetkiniz yok.' }]);
  });
});

describe('yemek platformları ekranı', () => {
  it('seçilen satırları kapatır, sonucu satır satır yazar ve yapılamayanı seçili bırakır', async () => {
    const sent: unknown[] = [];
    renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'POST /pos/delivery-platforms': (r: FakeRequest) => {
          sent.push(r.body);
          return { results: [{ branchId: A, platform: 'GETIR', status: 'CHANGED' }, { branchId: B, platform: 'GETIR', status: 'FAILED', message: 'Bağlantı sınaması başarısız.' }] };
        },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Şubelerin yemek platformları' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('link', { name: 'Moda' })).toHaveAttribute('href', `/panel/satis-ekrani/paket/ayarlar?sube=${C}`);
    expect(screen.getByRole('button', { name: 'Kapat' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kadıköy, Getir seç' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Berlin, Getir seç' }));
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Platformları kapat' });
    expect(within(dialog).getByText(/orada da kapatın/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    expect(await within(dialog).findByText(/Bağlantı sınaması başarısız/)).toBeInTheDocument();
    expect(sent).toEqual([{ branchIds: [A, B], platforms: ['GETIR'], enabled: false }]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Kadıköy, Getir seç' })).not.toBeChecked());
    expect(screen.getByRole('checkbox', { name: 'Berlin, Getir seç' })).toBeChecked();
  });

  it('süzgeçle gizlenen seçili satır işleme girmez; süre seçilmeden kaydedilmez', async () => {
    const sent: unknown[] = [];
    renderApp(PATH, {
      ...signedIn,
      routes: routes({ 'POST /pos/delivery-platforms': (r: FakeRequest) => { sent.push(r.body); return { results: [{ branchId: B, platform: 'GETIR', status: 'CHANGED' }] }; } }),
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Görünenlerin hepsini seç' }));
    expect(screen.getByText('Seçili satır: 3')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Şube ara'), 'berlin');
    expect(screen.getByText('Seçili satır: 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hazırlama süresi' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hazırlama süresini değiştir' });
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: '20 dk' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await within(dialog).findByText(/Değişen: 1/);
    expect(sent).toEqual([{ branchIds: [B], platforms: ['GETIR'], minutes: 20 }]);
  });

  it('satırdan istek kaydına geçilir; tekrar sayısı, neden ve süzgeç görünür', async () => {
    const asked: string[] = [];
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/delivery-platforms/requests': (r: FakeRequest) => { asked.push(String(new URLSearchParams(r.query as never))); return requests; } }) });
    await userEvent.click(await screen.findByRole('link', { name: 'Kadıköy, Getir: istek kaydı' }));
    const table = await screen.findByRole('table', { name: 'İstek kaydı' });
    expect(within(table).getByText('14 kez')).toBeInTheDocument();
    expect(within(table).getByText('Platform isteği 503 koduyla geri çevirdi.')).toBeInTheDocument();
    expect(within(table).getByText('G-77')).toBeInTheDocument();
    expect(asked[0]).toContain(`branchId=${A}`);
    expect(asked[0]).toContain('platform=GETIR');
    await userEvent.click(screen.getByRole('button', { name: 'Sonraki sayfa' }));
    await waitFor(() => expect(asked.at(-1)).toContain('page=2'));
    await userEvent.type(screen.getByLabelText('Platform sipariş no'), 'G-77{Enter}');
    await waitFor(() => expect(asked.at(-1)).toContain('order=G-77'));
    expect(asked.at(-1)).toContain('page=1');
  });

  it('bayrak yoksa istek kaydı gizlidir; eski sunucuda ekran bunu söyler', async () => {
    const { unmount } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/delivery-platforms': overview({ requestLog: undefined }) }) });
    await screen.findByRole('table', { name: 'Şubelerin yemek platformları' });
    expect(screen.queryByRole('tab', { name: 'İstek kaydı' })).toBeNull();
    unmount();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/delivery-platforms': reply(404, { message: 'yok' }) }) });
    expect(await screen.findByText('Bu ekran sunucu sürümünüzde henüz yok.')).toBeInTheDocument();
  });
});
