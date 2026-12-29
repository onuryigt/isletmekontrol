/** Merkezden yemek platformları: liste, toplu değişiklik, satır satır sonuç ve istek kaydı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../../api/client';
import type { MyAccess } from '../../../../api/types';
import { applyPlatformChange, changeRequests, connectedRows, guessMappingColumns, type PlatformOverview, type PlatformTarget, totalsByCurrency } from '../../../../lib/deliveryPlatforms';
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

describe('ürün ve seçenek eşlemesi', () => {
  const MAP = `/pos/delivery/${A}/mappings/GETIR`;
  const item = (id: string, name: string, codes: string[] = [], kind = 'ITEM', group: string | null = null) => ({ kind, id, name, group, codes });
  const mappings = (over = {}) => ({ platform: 'GETIR', counts: { mapped: 2, unmapped: 1 }, items: [item('i1', 'Kıymalı Pide', ['G-1']), item('i2', 'Ayran'), item('o1', 'Acılı', ['S-1'], 'OPTION', 'Acı')], stale: [{ kind: 'OPTION', code: 'S-9' }], ...over });
  const at = `${PATH}?sekme=eslemeler&sube=${A}&platform=GETIR`;
  const last = (api: ReturnType<typeof renderApp>['api']) => api.find('PUT', MAP).at(-1)?.body;

  it('kod eklenir, başkasındaki kod uyarıyla taşınır, kaldırma onay ister, satıştan kalkmış seçenek kodu ayrı kaldırılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(at, { ...signedIn, routes: routes({ [`GET ${MAP}`]: mappings(), [`PUT ${MAP}`]: { added: 0, moved: 1, removed: 0, unchanged: 0 } }) });
    await user.click(await screen.findByRole('button', { name: 'Ayran: kod ekle' }));
    const add = await screen.findByRole('dialog', { name: 'Ayran: kod ekle' });
    await user.type(within(add).getByRole('textbox', { name: 'Platform kodu' }), ' G-1 ');
    expect(within(add).getByText(/şu an Kıymalı Pide ile bağlı/)).toBeInTheDocument();
    await user.click(within(add).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(last(api)).toEqual({ set: [{ code: 'G-1', itemId: 'i2' }] }));
    expect(await screen.findByText(/Taşınan kod: 1/)).toHaveTextContent('bağlantısını yeniden deneyin');

    await user.click(screen.getByRole('button', { name: 'Kıymalı Pide: G-1 kodunu kaldır' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Kod kaldırılsın mı?' })).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(last(api)).toEqual({ set: [{ code: 'G-1' }] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Seçenek: S-9 kodunu kaldır' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Kod kaldırılsın mı?' })).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(last(api)).toEqual({ set: [{ code: 'S-9', option: true }] }));
  });

  it('yapıştırılan listede adı aynı olan seçili gelir, benzeyen onay bekler, bağlı olan yeniden gönderilmez', async () => {
    const user = userEvent.setup();
    const pide = { kind: 'ITEM', id: 'i1', name: 'Kıymalı Pide', group: null }, ayran = { ...pide, id: 'i2', name: 'Ayran' };
    const row = (code: string, name: string, match: string, target: object | null, over = {}) => ({ code, name, option: false, match, target, candidates: [], alike: [], ...over });
    const { api } = renderApp(at, {
      ...signedIn,
      routes: routes({
        [`GET ${MAP}`]: mappings(),
        [`POST ${MAP}/suggest`]: { platform: 'GETIR', rows: [row('G-1', 'Pide', 'MAPPED', pide), row('P-2', 'AYRAN', 'EXACT', ayran), row('P-3', 'Büyük pide', 'CLOSE', pide, { candidates: [pide] }), row('P-4', 'Çorba', 'NONE', null)] }, // i18n-ignore: test verisi
        [`PUT ${MAP}`]: { added: 2, moved: 0, removed: 0, unchanged: 0 },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Listeden eşle' }));
    const box = await screen.findByRole('dialog', { name: /listeden eşle/ });
    await user.click(within(box).getByRole('textbox', { name: 'Listeyi yapıştırın' }));
    await user.paste('Ürün adı;Ürün kodu\nPide;G-1\nAYRAN;P-2\nBüyük pide;P-3\nÇorba;P-4\nTekrar;P-4\n'); // i18n-ignore: test verisi
    expect(within(box).getByText(/Okunan satır: 4/)).toHaveTextContent('yinelenen satır: 1');
    await user.click(within(box).getByRole('button', { name: 'Eşleşmeleri bul' }));
    expect(await within(box).findByRole('checkbox', { name: 'AYRAN seç' })).toBeChecked();
    expect(api.find('POST', `${MAP}/suggest`)[0].body.rows[0]).toEqual({ code: 'G-1', name: 'Pide' });
    expect(within(box).getByRole('checkbox', { name: 'Büyük pide seç' })).not.toBeChecked();
    expect(within(box).getByRole('checkbox', { name: 'Çorba seç' })).toBeDisabled();
    await user.click(within(box).getByRole('checkbox', { name: 'Büyük pide seç' }));
    await user.click(within(box).getByRole('checkbox', { name: 'Pide seç' }));
    await user.click(within(box).getByRole('button', { name: 'Seçilenleri bağla (2)' }));
    await waitFor(() => expect(last(api)).toEqual({ set: [{ code: 'P-2', itemId: 'i2' }, { code: 'P-3', itemId: 'i1' }] }));
    expect(await screen.findByText(/Bağlanan kod: 2/)).toBeInTheDocument();
  });

  it('eski sunucuda eşleme bölümü bilgi verir', async () => {
    renderApp(at, { ...signedIn, routes: routes({ [`GET ${MAP}`]: reply(404, { statusCode: 404, message: 'Cannot GET' }) }) });
    expect(await screen.findByText('Bu ekran sunucu sürümünüzde henüz yok.')).toBeInTheDocument();
  });

  it('başlık yoksa ilk iki sütun; başlık varsa sırası ne olursa olsun kod ve ad bulunur', () => {
    expect(guessMappingColumns(['P-1', 'Pide'])).toEqual({ code: 0, name: 1, header: false });
    expect(guessMappingColumns(['Kategori', 'Ürün Adı', 'Ürün Kodu'])).toEqual({ code: 2, name: 1, header: true });
    expect(guessMappingColumns(['Barkod', 'Ad'])).toEqual({ code: 0, name: 1, header: true });
  });
});
