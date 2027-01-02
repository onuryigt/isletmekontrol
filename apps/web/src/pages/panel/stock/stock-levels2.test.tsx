import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { BRANCH_ID, BUSINESS_ID, type FakeRequest, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, G, KG, levels, productList, signedIn, stockAccess, WH_MAIN } from './fixtures';
import type { BranchLevels, CrossBranchCritical, StockMatrix } from './levels2';

const MODA = 'b-moda';

const matrix = (): StockMatrix => ({
  businessId: BUSINESS_ID,
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  branches: [
    { id: BRANCH_ID, name: 'Kadıköy' },
    { id: MODA, name: 'Moda' },
  ],
  categories: [{ id: 'c-kuru', name: 'Kuru gıda' }],
  items: [
    {
      productId: 'p-un', name: 'Un', code: 'STK-0001', category: { id: 'c-kuru', name: 'Kuru gıda' }, unit: G, displayUnit: KG, total: 12000, criticalCount: 1,
      cells: [
        { branchId: BRANCH_ID, quantity: 3000, criticalLevel: 5000, maxLevel: 20000, overridden: false, status: 'CRITICAL' },
        { branchId: MODA, quantity: 9000, criticalLevel: 2000, maxLevel: null, overridden: true, status: 'OK' },
      ],
    },
  ],
  truncated: false,
  total: { count: 1, criticalCells: 1, criticalProducts: 1 },
});

const critical = (): CrossBranchCritical => ({
  businessId: BUSINESS_ID,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy' }, { id: MODA, name: 'Moda' }],
  categories: [],
  items: [
    {
      productId: 'p-un', name: 'Un', code: 'STK-0001', category: { id: 'c-kuru', name: 'Kuru gıda' }, unit: G, displayUnit: KG, branchId: MODA, branchName: 'Moda',
      quantity: 1500, criticalLevel: 2000, maxLevel: 20000, criticalSource: 'BRANCH', shortage: 500, suggestion: 18500, suggestionBasis: 'MAX', lastCost: 2.5, suggestionValue: 4625,
    },
  ],
  total: { count: 1, productCount: 1, branchCount: 1, suggestionValue: 4625, unpricedCount: 0 },
});

const branchLevels = (): BranchLevels => ({
  product: { id: 'p-un', name: 'Un', code: 'STK-0001', archived: false, unit: G, displayUnit: KG, criticalLevel: 5000, maxLevel: 20000 },
  branches: [
    { branchId: BRANCH_ID, branchName: 'Kadıköy', criticalLevel: null, maxLevel: null, effectiveCritical: 5000, effectiveMax: 20000, criticalSource: 'CARD', maxSource: 'CARD', monitoringOff: false, quantity: 3000, status: 'CRITICAL', canEdit: true, updatedByName: null, updatedAt: null },
    { branchId: MODA, branchName: 'Moda', criticalLevel: 2000, maxLevel: null, effectiveCritical: 2000, effectiveMax: 20000, criticalSource: 'BRANCH', maxSource: 'CARD', monitoringOff: false, quantity: 9000, status: 'OK', canEdit: true, updatedByName: 'Ayşe', updatedAt: '2026-12-20T10:00:00Z' },
  ],
  canEdit: true,
});

const singleAccess = (): MyAccess => {
  const a = stockAccess();
  return { ...a, account: { ...a.account, businessModel: 'SINGLE' } } as MyAccess;
};

describe('stok durumu: düzenleme modu', () => {
  it('değişen satır vurgulanır; tek gerekçeyle tek toplu düzeltme gönderilir', async () => {
    let lost = true;
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/stok/durum?depo=${WH_MAIN}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'POST /stock/levels/bulk-adjust': () => (lost ? reply(504, {}) : { batchId: 'b-1', lineCount: 1, changedCount: 1, totalDifference: -500 }) },
    });
    await screen.findByRole('table', { name: 'Stok durumu' });
    await user.click(screen.getByRole('switch', { name: 'Düzenleme modu' }));
    const input = screen.getByRole('textbox', { name: 'Un: Ana depo yeni miktar' });
    expect(input).toHaveValue('2500');
    expect(within(screen.getByRole('region', { name: 'Toplu düzeltme' })).getByText('Değişen satır yok')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '2000');
    const bar = screen.getByRole('region', { name: 'Toplu düzeltme' });
    expect(within(bar).getByText('1 satır değişti')).toBeInTheDocument();
    expect(screen.getByText('önce 2.500 g')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: 'Kaydet' }));
    const dialog = await screen.findByRole('dialog', { name: 'Toplu düzeltmeyi kaydet' });
    expect(within(dialog).getByText(/Toplam fark: -500 g/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '1 satırı kaydet' }));
    expect(within(dialog).getByText('Düzeltme nedenini seçin.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/levels/bulk-adjust')).toHaveLength(0);
    await user.click(within(dialog).getByLabelText(/Düzeltme nedeni/));
    await user.click(await screen.findByRole('option', { name: 'Sayım farkı' }));
    await user.click(within(dialog).getByRole('button', { name: '1 satırı kaydet' }));
    expect(await within(dialog).findByText(/ikinci kayıt açılmaz/)).toBeInTheDocument();
    lost = false;
    await user.click(within(dialog).getByRole('button', { name: '1 satırı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/levels/bulk-adjust')).toHaveLength(2));
    const [first, second] = api.find('POST', '/stock/levels/bulk-adjust').map((c) => c.body as { clientRequestId: string });
    expect(second).toEqual({ clientRequestId: first.clientRequestId, warehouseId: WH_MAIN, reason: 'COUNT_DIFF', lines: [{ productId: 'p-un', quantity: 2000 }] });
    expect(await screen.findByText('1 satır tek toplu düzeltme olarak kaydedildi.')).toBeInTheDocument();
  });

  it('geçersiz miktar kaydı engeller; vazgeç değişiklikleri atar; depo seçilmeden düzenlenmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels() } });
    await screen.findByRole('table', { name: 'Stok durumu' });
    await user.click(screen.getByRole('switch', { name: 'Düzenleme modu' }));
    expect(screen.getByText('Düzenlemek için bir depo seçin.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /yeni miktar/ })).toBeNull();
    await user.click(screen.getByLabelText(/Düzenlenen depo/));
    await user.click(await screen.findByRole('option', { name: /Bar deposu/ }));
    const input = screen.getByRole('textbox', { name: 'Un: Bar deposu yeni miktar' });
    expect(input).toHaveValue('500');
    await user.clear(input);
    await user.type(input, 'abc');
    const bar = screen.getByRole('region', { name: 'Toplu düzeltme' });
    expect(within(bar).getByText(/1 geçersiz miktar/)).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.click(within(bar).getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByRole('region', { name: 'Toplu düzeltme' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Düzenleme modu' })).not.toBeChecked();
    expect(api.find('POST', '/stock/levels/bulk-adjust')).toHaveLength(0);
  });
});

describe('stok durumu: şube görünümleri', () => {
  it('şube matrisi şube sütunları, toplam ve kritik hücreyle açılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/durum?gorunum=matris', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/matrix': matrix() } });
    const table = await screen.findByRole('table', { name: 'Şube stok matrisi' });
    expect(within(table).getByRole('columnheader', { name: 'Kadıköy' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Moda' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Toplam' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: /Un, Kadıköy: 3 kg · Kritik · kritik 5.000 g/ })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: /Un, Moda: 9 kg · Yeterli .*şubeye özel seviye/ })).toBeInTheDocument();
    expect(within(table).getByText('12 kg')).toBeInTheDocument();
    expect(api.find('GET', '/stock/levels/matrix').at(-1)!.query.get('businessId')).toBe(BUSINESS_ID);
    // Kritik süzgeci matrise de uygulanır.
    await user.click(screen.getByRole('button', { name: 'Kritik seviyenin altındakiler' }));
    await waitFor(() => expect(api.find('GET', '/stock/levels/matrix').some((c) => c.query.get('critical') === 'true')).toBe(true));
    // Depo süzgeci matriste yoktur.
    expect(screen.queryByLabelText('Depo')).toBeNull();
  });

  it('matriste kategori ve ad süzgeci tabloyu daraltır; indirilen dosya aynı süzgeçleri taşır', async () => {
    const user = userEvent.setup();
    const base = matrix();
    const kola = { ...base.items[0], productId: 'p-kola', name: 'Kola', code: 'STK-0002', category: { id: 'c-icecek', name: 'İçecek' } };
    const { api } = renderApp('/panel/stok/durum?gorunum=matris', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/levels': { ...levels(), categories: [{ id: 'c-kuru', name: 'Kuru gıda' }, { id: 'c-icecek', name: 'İçecek' }] },
        'GET /stock/levels/matrix': (r: FakeRequest) => ({ ...base, items: [base.items[0], kola].filter((i) => (!r.query.get('categoryId') || i.category.id === r.query.get('categoryId')) && i.name.toLowerCase().includes((r.query.get('q') ?? '').toLowerCase())) }),
        'GET /stock/levels/matrix/export': 'x',
      },
    });
    const row = (name: string) => screen.queryByRole('link', { name });
    await waitFor(() => expect(row('Kola')).toBeInTheDocument());
    expect(row('Un')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Kategori' }));
    await user.click(await screen.findByRole('option', { name: 'İçecek' }));
    await waitFor(() => expect(row('Un')).toBeNull());
    expect(row('Kola')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Ad, stok kodu ya da barkod'), 'un');
    expect(await screen.findByText('Süzgeçlere uyan ürün yok')).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText('Ad, stok kodu ya da barkod'));
    await user.type(screen.getByPlaceholderText('Ad, stok kodu ya da barkod'), 'kol');
    await waitFor(() => expect(row('Kola')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /CSV/ }));
    await waitFor(() => expect(api.find('GET', '/stock/levels/matrix/export')).toHaveLength(1));
    const q = api.find('GET', '/stock/levels/matrix/export')[0].query;
    expect([q.get('categoryId'), q.get('q')]).toEqual(['c-icecek', 'kol']);
  });

  it('şubeler geneli kritik liste eksik ve azamiye tamamlama önerisini gösterir', async () => {
    renderApp('/panel/stok/durum?gorunum=kritik', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/critical': critical() } });
    const table = await screen.findByRole('table', { name: 'Şubeler geneli kritik stok' });
    expect(within(table).getByText('Moda')).toBeInTheDocument();
    expect(within(table).getByText('Şubeye özel')).toBeInTheDocument();
    expect(within(table).getByText('18,5 kg')).toBeInTheDocument();
    expect(within(table).getByText('azamiye')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Tahmini sipariş tutarı' })).getByText(/46,25/)).toBeInTheDocument();
  });

  it('kritik listede miktar depolara ayrılır; tek depoda yalnız adı yazar', async () => {
    const base = critical();
    const row = base.items[0]!;
    const items = [
      { ...row, warehouses: [{ id: 'd1', name: 'Mutfak deposu', quantity: 1000 }, { id: 'd2', name: 'Arka depo', quantity: 500 }] },
      { ...row, branchId: 'b-tek', branchName: 'Tek depolu', warehouses: [{ id: 'd3', name: 'Ana depo', quantity: 1500 }] },
    ];
    renderApp('/panel/stok/durum?gorunum=kritik', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/critical': { ...base, items } } });
    const table = await screen.findByRole('table', { name: 'Şubeler geneli kritik stok' });
    expect(within(table).getByText(/^Mutfak deposu: 1/)).toBeInTheDocument();
    expect(within(table).getByText(/^Arka depo: 0,5|^Arka depo: 500/)).toBeInTheDocument();
    expect(within(table).getByText('Ana depo')).toBeInTheDocument();
  });

  it('boş kritik liste için açıklayıcı boş durum gösterilir', async () => {
    renderApp('/panel/stok/durum?gorunum=kritik', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/critical': { ...critical(), items: [], total: { count: 0, productCount: 0, branchCount: 0, suggestionValue: 0, unpricedCount: 0 } } },
    });
    expect(await screen.findByText('Kritik seviyenin altında ürün yok')).toBeInTheDocument();
  });

  it.each([
    [{ levelProductCount: 0, levelTrackedCount: 0, levelMissingCount: 0 }, 'Henüz stokta izlenen ürün yok', true],
    [{ levelProductCount: 5, levelTrackedCount: 0, levelMissingCount: 5 }, 'Kritik seviye girilmemiş', true],
    [{ levelProductCount: 5, levelTrackedCount: 3, levelMissingCount: 2 }, 'Seviyesi girilen ürünler yeterli', true],
    [{ levelProductCount: 5, levelTrackedCount: 5, levelMissingCount: 0 }, 'Hepsi yeterli', false],
  ])('kritik liste boşken seviyesi eksik ürünler gizlenmez: %o', async (coverage, title, link) => {
    renderApp('/panel/stok/durum?gorunum=kritik', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/critical': { ...critical(), items: [], total: { count: 0, productCount: 0, branchCount: 0, suggestionValue: 0, unpricedCount: 0, ...coverage } } },
    });
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryAllByRole('link', { name: 'Ürün kartlarına git' })).toHaveLength(link ? 1 : 0);
  });

  it('seviyesi girilmemiş satır ve hücre "yeterli" görünmez', async () => {
    const list = levels();
    const { unmount } = renderApp('/panel/stok/durum', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': { ...list, items: list.items.map((i) => ({ ...i, critical: false, levelTracked: false, levelMissing: true })), total: { ...list.total, criticalCount: 0, levelProductCount: list.items.length, levelTrackedCount: 0, levelMissingCount: list.items.length } } },
    });
    expect((await screen.findAllByText('Kritik seviye yok')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Yeterli')).not.toBeInTheDocument();
    expect(screen.getByText(`${list.items.length} üründe kritik seviye eksik`)).toBeInTheDocument();
    unmount();
    const m = matrix();
    renderApp('/panel/stok/durum?gorunum=matris', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': list, 'GET /stock/levels/matrix': { ...m, items: m.items.map((i) => ({ ...i, cells: i.cells.map((c) => ({ ...c, status: 'OK' as const, criticalLevel: null })) })) } },
    });
    expect((await screen.findAllByRole('cell', { name: /Kritik seviye yok/ })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('cell', { name: /Yeterli/ })).not.toBeInTheDocument();
  });

  it('stoğu kalan arşivli ürünler istenince gelir; etiketlenir, sevk talebi açılmaz, dosyaya da geçer', async () => {
    const user = userEvent.setup();
    const base = matrix();
    const { api } = renderApp('/panel/stok/durum?gorunum=matris', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(),
        'GET /stock/levels/matrix': (r: FakeRequest) => ({ ...base, items: base.items.map((i) => ({ ...i, archived: r.query.get('archived') === 'only' })) }),
        'GET /stock/levels/matrix/export': 'x',
      },
    });
    const table = await screen.findByRole('table', { name: 'Şube stok matrisi' });
    expect(within(table).getByRole('button', { name: /sevk talebi aç/ })).toBeInTheDocument();
    expect(within(table).queryByText('Arşivde')).toBeNull();
    expect(api.find('GET', '/stock/levels/matrix').at(-1)!.query.has('archived')).toBe(false);
    await user.click(screen.getByLabelText('Ürünler'));
    await user.click(await screen.findByRole('option', { name: 'Yalnız stoğu kalan arşivliler' }));
    expect(await screen.findByText('Arşivde')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sevk talebi aç/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.find('GET', '/stock/levels/matrix/export').at(-1)?.query.get('archived')).toBe('only'));
  });

  it('eski sunucuda arşiv seçimi çizilmez', async () => {
    renderApp('/panel/stok/durum?gorunum=matris', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/matrix': matrix() } });
    await screen.findByRole('table', { name: 'Şube stok matrisi' });
    expect(screen.queryByLabelText('Ürünler')).toBeNull();
  });

  it('tek işletme hesabında şube görünümleri gizlidir', async () => {
    const { api } = renderApp('/panel/stok/durum?gorunum=matris', { ...signedIn, routes: { ...baseRoutes(singleAccess()), 'GET /stock/levels': levels(), 'GET /stock/levels/matrix': matrix() } });
    await screen.findByRole('table', { name: 'Stok durumu' });
    expect(screen.queryByRole('tab', { name: 'Şube matrisi' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Şubeler geneli kritik' })).toBeNull();
    expect(api.find('GET', '/stock/levels/matrix')).toHaveLength(0);
  });
});

describe('ürün kartı: şubeye özel seviyeler', () => {
  it('şube ezmesi kaydedilir; boş alan kart değerine düşer', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/products': productList(),
        'GET /stock/categories': { items: [{ id: 'c-kuru', name: 'Kuru gıda', archived: false }] },
        'GET /stock/products/p-un/branch-levels': branchLevels(),
        'PUT /stock/products/p-un/branch-levels': { changed: 2, ...branchLevels() },
      },
    });
    const row = (await screen.findAllByText('Un')).map((el) => el.closest('tr')).find(Boolean)!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün kartını düzenle' });
    const section = await within(dialog).findByRole('region', { name: 'Şubeye özel seviyeler' });
    expect(within(section).getByRole('textbox', { name: 'Moda kritik seviye' })).toHaveValue('2000');
    expect(within(section).getByText('Şubeye özel')).toBeInTheDocument();
    const save = within(section).getByRole('button', { name: 'Şube seviyelerini kaydet' });
    expect(save).toBeDisabled();
    await user.type(within(section).getByRole('textbox', { name: 'Kadıköy kritik seviye' }), '0');
    await user.clear(within(section).getByRole('textbox', { name: 'Moda kritik seviye' }));
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/stock/products/p-un/branch-levels')).toHaveLength(1));
    expect(api.find('PUT', '/stock/products/p-un/branch-levels')[0].body).toEqual({
      levels: [
        { branchId: BRANCH_ID, criticalLevel: 0, maxLevel: null },
        { branchId: MODA, criticalLevel: null, maxLevel: null },
      ],
    });
  });

  it('azami seviye kritikten küçükse gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList(), 'GET /stock/products/p-un/branch-levels': branchLevels() },
    });
    const row = (await screen.findAllByText('Un')).map((el) => el.closest('tr')).find(Boolean)!;
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Düzenle' }));
    const section = await screen.findByRole('region', { name: 'Şubeye özel seviyeler' });
    await user.type(within(section).getByRole('textbox', { name: 'Kadıköy azami seviye' }), '1000');
    await user.click(within(section).getByRole('button', { name: 'Şube seviyelerini kaydet' }));
    expect(within(section).getByText('Kadıköy: azami seviye kritik seviyeden küçük olamaz.')).toBeInTheDocument();
    expect(api.find('PUT', '/stock/products/p-un/branch-levels')).toHaveLength(0);
  });
});
