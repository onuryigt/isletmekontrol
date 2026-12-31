import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import {
  changePct,
  filterLines,
  lineInputProblem,
  lineScopeText,
  pctText,
  type PriceVersion,
  type PriceVersionDetail,
  type PriceVersionLine,
  REACH_REFRESH_MS,
  scheduleProblem,
  warningText,
} from '../../../lib/posPriceVersions';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const LIST = '/panel/satis-ekrani/fiyat-versiyonlari';
const V1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const V2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BRANCH2 = '66666666-6666-4666-8666-666666666666';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const version = (over: Partial<PriceVersion> = {}): PriceVersion => ({
  id: V1,
  businessId: BUSINESS_ID,
  number: 3,
  name: null,
  status: 'DRAFT',
  effectiveAt: null,
  publishedAt: null,
  failure: null,
  createdByName: 'Ayşe Yılmaz',
  publishedByName: null,
  createdAt: '2026-12-20T09:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  itemCount: 2,
  ...over,
});

const line = (over: Partial<PriceVersionLine> = {}): PriceVersionLine => ({
  id: 'l1',
  itemId: 'i1',
  name: 'Latte',
  code: 'LAT',
  category: 'Kahveler',
  archived: false,
  branchId: null,
  branchName: null,
  oldPrice: 10_000,
  newPrice: 13_000,
  currentPrice: 10_000,
  inherited: false,
  schedule: null,
  ...over,
});

const detail = (over: Partial<PriceVersionDetail> = {}): PriceVersionDetail => ({
  version: version(),
  enabled: true,
  maxScheduleDays: 90,
  branches: [
    { id: BRANCH_ID, name: 'Merkez' },
    { id: BRANCH2, name: 'Moda' },
  ],
  items: [line(), line({ id: 'l2', itemId: 'i2', name: 'Çay', code: null, category: 'Sıcak', branchId: BRANCH2, branchName: 'Moda', oldPrice: 2_000, newPrice: 2_100, currentPrice: 2_000, inherited: true })],
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [
    { id: BRANCH_ID, name: 'Merkez', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
    { id: BRANCH2, name: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' },
  ],
  'GET /pos/price-versions': (req: FakeRequest) => ({
    enabled: true,
    draftId: V1,
    versions: req.query.get('status') === 'SCHEDULED' ? [version({ id: V2, number: 2, status: 'SCHEDULED', effectiveAt: '2026-12-25T06:00:00.000Z', name: 'Yılbaşı' })] : [version(), version({ id: V2, number: 2, status: 'SCHEDULED', effectiveAt: '2026-12-25T06:00:00.000Z', name: 'Yılbaşı' })],
  }),
  'GET /pos/price-versions/setting': { enabled: true },
  [`GET /pos/price-versions/${V1}`]: detail(),
  [`GET /pos/price-versions/${V1}/impact`]: {
    days: 30,
    lines: [],
    total: { quantity: 15, before: 150_000, after: 195_000, impact: 45_000, changePct: 30 },
    warnings: [
      { code: 'BIG_CHANGE', count: 1 },
      { code: 'INHERITED_BRANCHES', branches: 2, lines: 1 },
    ],
  },
  'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [], productCategories: [], categories: [], items: [] },
  ...extra,
});

describe('fiyat versiyonları (yardımcılar)', () => {
  it('yüzde ve metinler', () => {
    expect(changePct(10_000, 12_500)).toBe(25);
    expect(pctText(25)).toBe('+%25');
    expect(pctText(-3.3)).toBe('−%3,3');
    expect(pctText(null)).toBe('yeni');
    expect(warningText({ code: 'INHERITED_BRANCHES', branches: 4, lines: 2 })).toBe('2 merkez fiyatı değişikliği, kendi fiyatı olmayan 4 şubeyi birlikte etkiler.');
    expect(warningText({ code: 'BIG_CHANGE', count: 3 })).toMatch(/^3 kalemde fiyat %20/);
  });

  it('kapsam ve arama süzgeci (Türkçe harf duyarsız)', () => {
    const lines = detail().items;
    expect(filterLines(lines, '', 'base').map((l) => l.id)).toEqual(['l1']);
    expect(filterLines(lines, '', BRANCH2).map((l) => l.id)).toEqual(['l2']);
    expect(filterLines(lines, 'ÇAY', 'all').map((l) => l.id)).toEqual(['l2']);
    expect(filterLines(lines, 'kahve', 'all').map((l) => l.id)).toEqual(['l1']);
    expect(filterLines(lines, 'moda', 'base')).toEqual([]);
  });

  it('zamanlama sınırı', () => {
    const now = Date.parse('2026-12-21T10:00:00.000Z');
    expect(scheduleProblem(null, 90, now)).toBe('Geçerli bir tarih ve saat girin.');
    expect(scheduleProblem('2026-12-21T09:00:00.000Z', 90, now)).toBe('Yayın zamanı gelecekte olmalı.');
    expect(scheduleProblem('2027-04-01T09:00:00.000Z', 90, now)).toBe('Yayın en çok 90 gün sonrası için zamanlanır.');
    expect(scheduleProblem('2026-12-22T09:00:00.000Z', 90, now)).toBeNull();
  });
});

describe('fiyat versiyonları sayfaları', () => {
  it('liste: durum süzgeci isteğe gider, açık taslağa geçilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(LIST, { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Fiyat versiyonları' })).toBeVisible();
    expect(await screen.findByText('Versiyon #3')).toBeInTheDocument();
    expect(screen.getByText('#2 · Yılbaşı')).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: 'Durum süzgeci' })).getByRole('button', { name: 'Zamanlandı' }));
    await waitFor(() => expect(api.find('GET', '/pos/price-versions').some((r) => r.query.get('status') === 'SCHEDULED')).toBe(true));
    await waitFor(() => expect(screen.queryByText('Versiyon #3')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Açık taslağa git' }));
    expect(await screen.findByRole('heading', { name: 'Versiyon #3' })).toBeVisible();
  });

  it('liste: boş durum ve kapalı ayar bilgisi; ayar çekmecesi ayarı yazar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(LIST, {
      ...signedIn,
      routes: routes({ 'GET /pos/price-versions': { enabled: false, draftId: null, versions: [] }, 'PUT /pos/price-versions/setting': { enabled: true, draftId: null } }),
    });
    expect(await screen.findByText('Henüz fiyat versiyonu yok')).toBeVisible();
    expect(screen.getByText(/Fiyat versiyonu kapalı/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Fiyat versiyonu ayarları' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fiyat versiyonu ayarları' });
    expect(dialog).toHaveTextContent('yeni ürünün ilk fiyatı');
    await user.click(within(dialog).getByLabelText('Fiyatları versiyonla yayınla'));
    await waitFor(() => expect(api.find('PUT', '/pos/price-versions/setting')[0]?.body).toEqual({ businessId: BUSINESS_ID, enabled: true }));
  });

  it('detay: kapsam sekmeleri, arama, kalem silme', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${LIST}/${V1}`, { ...signedIn, routes: routes({ [`DELETE /pos/price-versions/${V1}/items/l2`]: { ok: true } }) });
    const table = await screen.findByRole('table', { name: 'Kalemler' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(table).toHaveTextContent('Moda (şu an merkez fiyatı)');
    expect(table).toHaveTextContent('+%30');
    await user.click(screen.getByRole('tab', { name: 'Moda (1)' }));
    expect(within(screen.getByRole('table', { name: 'Kalemler' })).getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('tab', { name: 'Tümü (2)' }));
    await user.type(screen.getByRole('textbox', { name: 'Kalem ara' }), 'zzz');
    expect(await screen.findByText('Aramaya uyan kalem yok')).toBeVisible();
    await user.clear(screen.getByRole('textbox', { name: 'Kalem ara' }));
    await user.click(screen.getByRole('button', { name: 'Çay (Moda (şu an merkez fiyatı)): kalemi sil' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', `/pos/price-versions/${V1}/items/l2`)).toHaveLength(1));
  });

  it('detay: yayın penceresi etki ve uyarıları gösterir; zamanlama geçmiş tarihe izin vermez, hemen yayın gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${LIST}/${V1}`, { ...signedIn, routes: routes({ [`POST /pos/price-versions/${V1}/publish`]: { version: version({ status: 'PUBLISHED' }), changed: 2 } }) });
    await user.click(await screen.findByRole('button', { name: 'Yayınla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Versiyon #3 yayınla' });
    expect(await within(dialog).findByText(/kendi fiyatı olmayan 2 şubeyi/)).toBeVisible();
    expect(dialog).toHaveTextContent('+₺450,00');
    expect(within(dialog).getByText(/1 kalemde fiyat %20/)).toBeVisible();
    await user.click(within(dialog).getByRole('radio', { name: 'Zamanla' }));
    const when = within(dialog).getByLabelText('Yayın zamanı', { selector: 'input' });
    await user.clear(when);
    await user.type(when, '2020-01-01T10:00');
    await user.click(within(dialog).getByRole('button', { name: 'Zamanla' }));
    expect(await within(dialog).findByText('Yayın zamanı gelecekte olmalı.')).toBeVisible();
    expect(api.find('POST', `/pos/price-versions/${V1}/publish`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('radio', { name: 'Hemen yayınla' }));
    await user.click(within(dialog).getByRole('button', { name: 'Şimdi yayınla' }));
    await waitFor(() => expect(api.find('POST', `/pos/price-versions/${V1}/publish`)[0]?.body).toEqual({ at: null }));
  });

  it('detay: zamanlanmış versiyonda düzenleme yok, zamanlama kaldırılır; başarısızlık nedeni görünür', async () => {
    const user = userEvent.setup();
    const scheduled = detail({ version: version({ status: 'SCHEDULED', effectiveAt: '2026-12-25T06:00:00.000Z', failure: null }) });
    const { api } = renderApp(`${LIST}/${V1}`, { ...signedIn, routes: routes({ [`GET /pos/price-versions/${V1}`]: scheduled, [`POST /pos/price-versions/${V1}/unschedule`]: version() }) });
    await screen.findByRole('table', { name: 'Kalemler' });
    expect(screen.queryByRole('form', { name: 'Kalem ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /kalemi sil/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zamanlamayı kaldır' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Zamanlamayı kaldır' }));
    await waitFor(() => expect(api.find('POST', `/pos/price-versions/${V1}/unschedule`)).toHaveLength(1));
  });

  it('detay: başarısız versiyonun nedeni gösterilir', async () => {
    renderApp(`${LIST}/${V1}`, {
      ...signedIn,
      routes: routes({ [`GET /pos/price-versions/${V1}`]: detail({ version: version({ status: 'FAILED', publishedAt: '2026-12-20T06:00:00.000Z', failure: '1 kalem uygulanmadı: ileri tarihli fiyatı sonradan iptal edildi.' }) }) }),
    });
    expect(await screen.findByText('1 kalem uygulanmadı: ileri tarihli fiyatı sonradan iptal edildi.')).toBeVisible();
    expect(screen.getByText('Başarısız')).toBeInTheDocument();
  });
});

describe('fiyat versiyonu: kanal fiyatı kalemi', () => {
  const channelLine = line({ id: 'l3', itemId: 'i3', name: 'Pide', code: null, category: 'Fırın', branchId: BRANCH2, branchName: 'Moda', channel: 'DELIVERY', oldPrice: 20_000, newPrice: 24_000, currentPrice: 20_000, inherited: true });
  const pide = { id: 'i3', name: 'Pide', code: null, kind: 'ITEM', archived: false, active: true, price: 18_000, branchPrices: [{ branchId: BRANCH2, price: 20_000 }], deliveryPrices: [{ branchId: BRANCH2, price: 22_000 }] };
  const menu = { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [], productCategories: [], categories: [], items: [pide] };

  it('kapsam metni, kanal süzgeci ve giriş denetimi', () => {
    expect(lineScopeText(channelLine)).toBe('Moda · Paket servis');
    expect(lineScopeText(line())).toBe('Merkez fiyatı');
    expect(filterLines([line(), channelLine], '', 'channel').map((l) => l.id)).toEqual(['l3']);
    expect(filterLines([line(), channelLine], 'paket', 'all').map((l) => l.id)).toEqual(['l3']);
    expect(lineInputProblem({ branchId: null, channel: 'DELIVERY', price: 100 })).toBe('Kanal fiyatı şubeye göredir; önce şube seçin.');
    expect(lineInputProblem({ branchId: BRANCH2, channel: 'DELIVERY', price: 100 })).toBeNull();
    expect(warningText({ code: 'CHANNEL_NOT_COMPUTED', count: 2 })).toMatch(/2 kanal fiyatı kaleminin ciro etkisi hesaplanamadı/);
  });

  it('detay: kanal satırı ve sekmesi görünür; satır düzenlenir ve silinir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${LIST}/${V1}`, {
      ...signedIn,
      routes: routes({
        'GET /pos/menu': menu,
        [`GET /pos/price-versions/${V1}`]: detail({ items: [line(), channelLine] }),
        [`PUT /pos/price-versions/${V1}/items`]: { removed: false },
        [`DELETE /pos/price-versions/${V1}/items/l3`]: { ok: true },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Kalemler' });
    expect(table).toHaveTextContent('Moda · Paket servis (şu an şube fiyatı)');
    await user.click(screen.getByRole('tab', { name: 'Kanal fiyatları (1)' }));
    expect(within(screen.getByRole('table', { name: 'Kalemler' })).getAllByRole('row')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Pide (Moda · Paket servis (şu an şube fiyatı)): fiyatı düzenle' }));
    const form = await screen.findByRole('form', { name: 'Kalemi düzenle' });
    const price = within(form).getByRole('textbox', { name: 'Yeni fiyat (₺)' });
    await user.clear(price);
    await user.type(price, '250');
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/pos/price-versions/${V1}/items`)[0]?.body).toEqual({ itemId: 'i3', branchId: BRANCH2, channel: 'DELIVERY', price: 25_000 }));
    await user.click(screen.getByRole('button', { name: 'Pide (Moda · Paket servis (şu an şube fiyatı)): kalemi sil' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', `/pos/price-versions/${V1}/items/l3`)).toHaveLength(1));
  });

  it('detay: kanal fiyatı eklenir; şube seçilmeden kanal seçilemez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`${LIST}/${V1}`, {
      ...signedIn,
      routes: routes({ 'GET /pos/menu': menu, [`PUT /pos/price-versions/${V1}/items`]: { removed: false } }),
    });
    const form = await screen.findByRole('form', { name: 'Kalem ekle' });
    expect(within(form).getByText('Kanal fiyatı için şube seçin')).toBeVisible();
    await user.click(within(form).getByRole('combobox', { name: 'Ürün' }));
    await user.click(await screen.findByRole('option', { name: 'Pide' }));
    await user.click(within(form).getByRole('combobox', { name: 'Kapsam' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await user.click(within(form).getByRole('combobox', { name: 'Fiyat türü' }));
    await user.click(await screen.findByRole('option', { name: 'Kanal: Paket servis' }));
    expect(within(form).getByText('Şu an ₺220,00 (kanal fiyatı)')).toBeVisible();
    await user.type(within(form).getByRole('textbox', { name: 'Yeni fiyat (₺)' }), '240');
    await user.click(within(form).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('PUT', `/pos/price-versions/${V1}/items`)[0]?.body).toEqual({ itemId: 'i3', branchId: BRANCH2, channel: 'DELIVERY', price: 24_000 }));
  });

  it('yayın penceresi: kanal kalemlerinin etkisi hesaplanamadı notu', async () => {
    const user = userEvent.setup();
    renderApp(`${LIST}/${V1}`, {
      ...signedIn,
      routes: routes({
        [`GET /pos/price-versions/${V1}`]: detail({ items: [channelLine] }),
        [`GET /pos/price-versions/${V1}/impact`]: {
          days: 30,
          lines: [{ id: 'l3', currentPrice: 20_000, newPrice: 24_000, unitDelta: 4_000, changePct: 20, big: true, quantity: 0, impact: 0, affectedBranches: 1, ownPriceBranches: 0, computed: false }],
          total: { quantity: 0, before: 0, after: 0, impact: 0, changePct: null },
          warnings: [{ code: 'CHANNEL_NOT_COMPUTED', count: 1 }],
        },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Yayınla' }));
    const dialog = await screen.findByRole('dialog', { name: 'Versiyon #3 yayınla' });
    expect(await within(dialog).findByText(/1 kanal fiyatı kaleminin ciro etkisi hesaplanamadı/)).toBeVisible();
  });
});

describe('yayının sonucu listede', () => {
  const published = (reach: PriceVersion['reach']) => ({ enabled: true, draftId: null, versions: [version({ status: 'PUBLISHED', publishedAt: '2026-12-20T10:00:00.000Z', reach }), version({ id: V2, number: 2, status: 'FAILED', failure: '1 kalem uygulanmadı.' })] });

  it('kaç kasanın yeni fiyatı aldığı kendiliğinden yenilenir; bitince durur', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let reach = { reached: 1, waiting: 1, total: 3 };
      const { api } = renderApp(LIST, { ...signedIn, routes: routes({ 'GET /pos/price-versions': () => published(reach) }) });
      const bar = await screen.findByRole('progressbar', { name: 'Kasalara ulaşma' });
      expect(bar).toHaveAttribute('aria-valuetext', '1/3 kasa yeni fiyatları aldı');
      expect(screen.getByText('1/3 kasa yeni fiyatları aldı · 1 kasa çevrimdışı olabilir')).toBeInTheDocument();
      expect(screen.getByText('1 kalem uygulanmadı.')).toBeInTheDocument();
      reach = { reached: 2, waiting: 0, total: 3 };
      await vi.advanceTimersByTimeAsync(REACH_REFRESH_MS + 100);
      expect(await screen.findByText('2/3 kasa yeni fiyatları aldı · 1 kasa çevrimdışı olabilir')).toBeInTheDocument();
      const n = api.find('GET', '/pos/price-versions').length;
      await vi.advanceTimersByTimeAsync(REACH_REFRESH_MS * 3);
      expect(api.find('GET', '/pos/price-versions')).toHaveLength(n);
    } finally {
      vi.useRealTimers();
    }
  });

  it('eski yayında ve ulaşma bilgisi gelmeyen yanıtta çubuk çizilmez', async () => {
    renderApp(LIST, { ...signedIn, routes: routes({ 'GET /pos/price-versions': published(null) }) });
    expect(await screen.findByText('1 kalem uygulanmadı.')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Kasalara ulaşma' })).not.toBeInTheDocument();
  });
});
