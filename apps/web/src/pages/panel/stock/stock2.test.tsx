import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { countDifference, discountBpOf, marginTone, profitOf, transferLineTotal, usagePeriodStarts } from '../../../lib/stock2';
import { BRANCH_ID, BUSINESS_ID, gate, reply, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { visibleCards } from '../../staff/StaffHome';
import { baseRoutes, lookup, signedIn, stockAccess, WH_BAR, WH_MAIN } from './fixtures';

/** Sayım yapan personel: yalnızca sayım izni, stok görme yok (kör sayım). */
function countOnlyAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Vardiya Sorumlusu' }, permissions: { ...a.permissions, STOCK_COUNT: 'BRANCH' }, modules: { STOCK: true } } as MyAccess;
}

describe('stok 2 hesapları', () => {
  it('brüt kâr, marj, transfer tutarı ve sayım farkı', () => {
    expect(profitOf(4000, 1000)).toEqual({ grossProfit: 3000, margin: 75 });
    expect(profitOf(null, 1000)).toEqual({ grossProfit: null, margin: null });
    expect(marginTone(75)).toBe('ahead');
    expect(marginTone(45)).toBe('behind');
    expect(marginTone(10)).toBe('critical');
    expect(marginTone(null)).toBe('info');
    // 3 x 15,00 TL, yüzde 10 iskonto = 40,50 TL
    expect(transferLineTotal(3, 1500, 1000)).toBe(4050);
    expect(countDifference(2.5, 3, 4000)).toEqual({ diff: -0.5, amount: -2000 });
    expect(countDifference(null, 3, 4000)).toEqual({ diff: null, amount: null });
    expect(discountBpOf('12,5')).toBe(1250);
    expect(discountBpOf('')).toBe(0);
    expect(discountBpOf('150')).toBeNull();
  });

  it('sayım kartı yalnızca sayım izni olan personele görünür', () => {
    expect(visibleCards(countOnlyAccess()).map((c) => c.key)).toContain('stockCount');
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('stockCount');
  });
});

describe('reçeteler', () => {
  const list = {
    items: [
      {
        key: 'pos:latte', recipeId: null, kind: 'MENU', name: 'Latte', category: 'Kahveler', productKey: 'latte', stockProductId: null, status: 'MISSING', lineCount: 0, groupCount: 0, cost: null, costMin: null, costMax: null,
        incomplete: false, salePrice: 9000, margin: null, soldQuantity: 42, lastSoldAt: '2026-12-12', unit: null, yieldQuantity: null, updatedAt: null, archived: false,
      },
    ],
    total: { count: 1, withRecipe: 0, missing: 1, ignored: 0 },
    canManage: true,
  };

  async function newRecipe(items: unknown[], failOnce = false) {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/receteler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/recipes': list,
        'GET /stock/products/lookup': lookup,
        'GET /stock/recipes/sale-products': ({ query }: { query: URLSearchParams }) => {
          if (failOnce && query.get('q')) {
            failOnce = false;
            return reply(400, { message: 'Ürünler alınamadı' });
          }
          return { items };
        },
        'POST /stock/recipes': { id: 'r-1' },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Reçete ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Menü ürünü reçetesi' }));
    const field = await dialog.findByRole('combobox', { name: /Ürün adı/ });
    const save = dialog.getByRole('button', { name: 'Reçeteyi kaydet' });
    return { api, user, dialog, field, save };
  }

  const latte = { key: 'K-01', name: 'Latte', category: 'Sıcak', price: 9000, quantity: 0 };
  it('aynı adlı ürünlerde seçim ister, doğru kasa kodu ve kategoriyle kaydeder', async () => {
    const { api, user, dialog, field, save } = await newRecipe([{ ...latte, quantity: 9, onMenu: false }, { ...latte, key: 'K-02', category: 'Soğuk', price: null, onMenu: true }]);
    await user.type(field, 'Latte');
    const option = await screen.findByRole('option', { name: /Soğuk.*K-02/ });
    expect(screen.getAllByRole('option')[0]).toBe(option);
    expect(save).toBeDisabled();
    await user.click(option);
    expect(field).toHaveValue('Latte');
    expect(dialog.getByLabelText('Kategori')).toHaveValue('Soğuk');
    const picker = dialog.getByLabelText('Ana malzemeler: 1. malzeme');
    await user.click(picker);
    await user.paste('STK-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Süt'));
    await user.type(dialog.getByLabelText('Ana malzemeler: 1. satır miktar'), '1');
    await user.click(save);
    await waitFor(() => expect(api.find('POST', '/stock/recipes')).toHaveLength(1));
    expect(api.find('POST', '/stock/recipes')[0].body).toMatchObject({ productKey: 'K-02', name: 'Latte', category: 'Soğuk' });
  });

  it('seçili ürünün adı değişince eski bağlantıyı kaldırır ve eşleşmeyen adı bildirir', async () => {
    const { user, dialog, field, save } = await newRecipe([latte]);
    await user.click(field);
    await user.click(await screen.findByRole('option', { name: /K-01/ }));
    await user.type(field, ' yeni');
    expect(save).toBeDisabled();
    expect(await dialog.findByText('Kasadan gelen ürün bulunamadı')).toBeVisible();
    expect(dialog.getByLabelText('Kategori')).toHaveValue('');
    expect(dialog.queryByText('K-01')).toBeNull();
    expect(save).toBeEnabled();
  });

  it('Türkçe harflerle tam yazılan adı doğru kod ve kategoriyle eşleştirir', async () => {
    const { user, dialog, field } = await newRecipe([{ ...latte, name: 'IŞIK İçecek' }]);
    await user.type(field, 'ışık içecek');
    expect(await dialog.findByText('K-01')).toBeVisible();
    expect(dialog.getByLabelText('Kategori')).toHaveValue('Sıcak');
    await user.clear(field);
    expect(dialog.getByLabelText('Kategori')).toHaveValue('');
  });

  it('arama hatasını ürün yok gibi göstermez, yeniden denemede tek tam eşleşmeyi bulur', async () => {
    const { user, dialog, field, save } = await newRecipe([latte], true);
    await user.type(field, 'Latte');
    expect(await dialog.findByText('Ürünler alınamadı')).toBeVisible();
    expect(save).toBeDisabled();
    expect(dialog.queryByText('Kasadan gelen ürün bulunamadı')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Yeniden dene' }));
    expect(await dialog.findByText('K-01')).toBeVisible();
    expect(save).toBeEnabled();
  });

  it('reçetesiz ürüne reçete yazar ve yok sayar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/receteler', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/recipes': list,
        'GET /stock/products/lookup': lookup,
        'POST /stock/recipes': { id: 'r-1' },
        'POST /stock/recipes/ignore': { ignored: true },
      },
    });
    const table = await screen.findByRole('table', { name: 'Reçeteler' });
    expect(api.find('GET', '/stock/recipes')[0].query.get('businessId')).toBe(BUSINESS_ID);

    await user.click(within(table).getByRole('button', { name: 'Latte: yok say' }));
    await waitFor(() => expect(api.find('POST', '/stock/recipes/ignore')).toHaveLength(1));
    expect(api.find('POST', '/stock/recipes/ignore')[0].body).toEqual({ businessId: BUSINESS_ID, productKey: 'latte', name: 'Latte', ignored: true });

    await user.click(within(table).getByText('Latte'));
    const dialog = await screen.findByRole('dialog', { name: 'Menü ürünü reçetesi' });
    expect(within(dialog).getByLabelText(/Ürün adı/)).toHaveValue('Latte');
    const picker = await within(dialog).findByLabelText('Ana malzemeler: 1. malzeme');
    await user.click(picker);
    await user.paste('STK-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Süt'));

    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    expect(within(dialog).getByText('Ana malzemeler: Süt için miktarı sıfırdan büyük bir sayı olarak girin.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Ana malzemeler: 1. satır miktar'), '0,2');
    await user.click(within(dialog).getByRole('button', { name: 'Reçeteyi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/recipes')).toHaveLength(1));
    expect(api.find('POST', '/stock/recipes')[0].body).toMatchObject({
      businessId: BUSINESS_ID,
      kind: 'MENU',
      productKey: 'latte',
      name: 'Latte',
      category: 'Kahveler',
      lines: [{ productId: 'p-sut', quantity: 0.2, unitId: 'u-adet' }],
      groups: [],
    });
  });
});

describe('birim maliyetler', () => {
  it('A·P-58/45 ve /51 hazır miligram ve milimetre çevrimleri, özel birim uyarısı', async () => {
    const items = [
      { id: 'mg', name: 'Miligram', abbreviation: 'mg', example: '1 mg = 0,001 g', builtin: true },
      { id: 'mm', name: 'Milimetre', abbreviation: 'mm', example: '1 mm = 0,1 cm', builtin: true },
    ];
    renderApp('/panel/stok/tanimlar?sekme=birimler', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/units': { items, canManage: true },
    } });
    const table = await screen.findByRole('table', { name: 'Stok birimleri' });
    for (const u of items) {
      const row = within(table).getByText(u.name).closest('tr');
      expect(row).toHaveTextContent('Hazır');
      expect(row).toHaveTextContent(u.example);
    }
    expect(screen.queryByText(/özel birim korundu/)).toBeNull();
  });

  it('çakışan özel birimi ve kendi çevrimini gösterir', async () => {
    const items = [{ id: 'ozel', name: 'Özel ölçü', abbreviation: 'MG', example: '1 MG = 2 adet', builtin: false }];
    renderApp('/panel/stok/tanimlar?sekme=birimler', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/units': { items, canManage: true },
    } });
    expect(await screen.findByText(/özel birim korundu/)).toHaveTextContent('Özel ölçü');
    expect(screen.getByText('1 MG = 2 adet')).toBeVisible();
  });

  it.each(['MENU', 'SEMI'])('X-24/16–19 %s ürün tipi ile boş reçete, seçenek ve opsiyonları ayrı gösterir', async kind => {
    const user = userEvent.setup();
    const row = { id: 'r', kind, name: 'Örnek ürün', cost: 0, costMin: 0, costMax: 0, unitCost: 0, yieldQuantity: 1, yieldUnit: 'g', grossProfit: null, margin: null, salePrice: null };
    renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [row], total: { count: 1, averageMargin: null, lowMargin: 0, incomplete: 0 } },
      'GET /stock/costs/r': { ...row, lines: [], history: [], groups: [] },
    } });
    await user.click(await screen.findByText('Örnek ürün'));
    const dialog = await screen.findByRole('dialog', { name: 'Maliyet: Örnek ürün' });
    for (const text of ['Ürün tipi', kind === 'MENU' ? 'Menü ürünü' : 'Yarı mamul', 'Bu reçetede malzeme yok.', 'Bu reçetede seçenek grubu yok.', 'Bu reçetede opsiyon yok.']) {
      expect(within(dialog).getByText(text)).toBeVisible();
    }
  });

  it('ana malzeme, seçenek ve opsiyon satırları miktar ve tutarla dökülür; fiyatı eksik malzeme uyarılır', async () => {
    const user = userEvent.setup();
    const row = { id: 'r', kind: 'MENU', name: 'Latte', category: 'Kahve', cost: 1880, costMin: 1880, costMax: 2080, unitCost: 1880, yieldQuantity: 1, yieldUnit: null, grossProfit: 7120, margin: 79.1, salePrice: 9000, salePriceSource: 'POS', incomplete: true, missing: ['Tarçın'] };
    const cl = (productName: string, quantity: number, unit: string, baseUnit: string, unitCost: number | null, cost: number | null, semi = false) => ({ productId: productName, productName, quantity, unit, baseQuantity: quantity, baseUnit, unitCost, cost, semi });
    renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [row], total: { count: 1, averageMargin: 79.1, lowMargin: 0, incomplete: 1 } },
      'GET /stock/costs/r': {
        ...row,
        history: [],
        lines: [cl('Kahve çekirdeği', 18, 'g', 'kg', 60_000, 1080), cl('Tarçın', 2, 'g', 'kg', null, null)],
        groups: [
          { id: 'g1', name: 'Süt seçimi', required: true, options: [{ id: 'o1', name: 'Normal süt', isDefault: true, extraPrice: 0, cost: 800, lines: [cl('Süt', 200, 'ml', 'lt', 4000, 800)] }] },
          { id: 'g2', name: 'Şurup', required: false, options: [{ id: 'o2', name: 'Karamel', isDefault: false, extraPrice: 1500, cost: 200, lines: [cl('Karamel şurubu', 20, 'ml', 'lt', 10_000, 200, true)] }] },
        ],
      },
    } });
    const list = await screen.findByRole('table', { name: 'Birim maliyetler' });
    expect(within(list).getByText(/eksik fiyat/)).toBeInTheDocument();
    await user.click(within(list).getByText('Latte'));
    const dialog = await screen.findByRole('dialog', { name: 'Maliyet: Latte' });
    expect(within(dialog).getByText('Alış fiyatı olmayan malzeme maliyete 0 olarak girdi: Tarçın.')).toBeVisible();
    const rows = (name: string) => within(within(dialog).getByRole('table', { name })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows('Ana malzemeler')).toEqual([
      ['Kahve çekirdeği', '18 g', '₺600,00 / kg', '₺10,80'],
      ['Tarçın', '2 g', 'Alış fiyatı yok', '–'],
    ]);
    expect(rows('Süt seçimi: Normal süt')).toEqual([['Süt', '200 ml', '₺40,00 / lt', '₺8,00']]);
    expect(rows('Şurup: Karamel')).toEqual([['Karamel şurubu (yarı mamul)', '20 ml', '₺100,00 / lt', '₺2,00']]);
    expect(within(dialog).getByText('Karamel · ₺2,00 · ek fiyat ₺15,00')).toBeInTheDocument();
  });

  it('maliyet neden değişti: malzeme ve reçete payları, dönem seçimi', async () => {
    const user = userEvent.setup({ delay: null });
    const row = { id: 'r', kind: 'MENU', name: 'Köfte', cost: 7650, costMin: 7650, costMax: 7650, unitCost: 7650, yieldQuantity: 1, yieldUnit: null, grossProfit: null, margin: null, salePrice: null };
    const { api } = renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [row], total: { count: 1, averageMargin: null, lowMargin: 0, incomplete: 0 } },
      'GET /stock/costs/r': { ...row, lines: [], history: [], groups: [] },
      'GET /stock/costs/r/why': (req: { query: URLSearchParams }) => req.query.get('days') === '30'
        ? { status: 'INCOMPLETE', from: '2026-12-01', short: false, before: null, now: null, change: null, ingredients: [], recipe: 0, recipeChanges: [], missing: ['Tuz'] }
        : {
          status: 'OK', from: '2026-10-02', short: true, before: 4200, now: 7650, change: 3450, recipe: 1000, missing: [],
          ingredients: [{ productId: 'p-et', name: 'Kıyma', unit: 'kg', before: 20000, after: 30000, effect: 2500 }, { productId: 'p-un', name: 'Un', unit: 'kg', before: 2000, after: 1500, effect: -50 }],
          recipeChanges: [{ at: '2026-12-20T10:00:00.000Z', text: 'Kıyma 200 g → 250 g' }],
        },
    } });
    await user.click(await screen.findByText('Köfte'));
    await user.click(await screen.findByRole('button', { name: 'Neden değişti?' }));
    const dialog = await screen.findByRole('dialog', { name: 'Köfte: maliyet neden değişti?' });
    expect(await within(dialog).findByText('Maliyet geçmişi 2 Eki 2026 tarihinde başlıyor.')).toBeInTheDocument();
    for (const text of ['+₺25,00', '-₺0,50', '+₺10,00', '₺76,50', 'Fark +₺34,50', '₺200,00/kg idi, ₺300,00/kg oldu', '20 Ara 2026 · Kıyma 200 g → 250 g']) expect(within(dialog).getByText(text)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Kıyma' })).toHaveAttribute('href', expect.stringContaining('p-et'));
    expect(api.find('GET', '/stock/costs/r/why')[0].query.get('days')).toBe('90');

    await user.click(within(dialog).getByRole('combobox', { name: 'Dönem' }));
    await user.click(await screen.findByRole('option', { name: 'Son 30 gün' }));
    expect(await within(dialog).findByText('Alış fiyatı olmayan malzeme var, bugünkü maliyet eksik: Tuz.')).toBeInTheDocument();
  });

  it('yeniden hesaplama onay ister', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/maliyet', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/costs': { items: [], total: { count: 0, incomplete: 0, averageMargin: null, lowMargin: 0 }, canManage: true },
        'POST /stock/costs/recalculate': { changed: 3 },
      },
    });
    expect(await screen.findByText('Maliyeti hesaplanacak reçete yok')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yeniden hesapla' }));
    const confirm = await screen.findByRole('dialog', { name: 'Maliyetleri yeniden hesapla' });
    expect(api.find('POST', '/stock/costs/recalculate')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Yeniden hesapla' }));
    await waitFor(() => expect(api.find('POST', '/stock/costs/recalculate')).toHaveLength(1));
    expect(api.find('POST', '/stock/costs/recalculate')[0].body).toEqual({ businessId: BUSINESS_ID });
  });
});

describe('satıştan düşüm', () => {
  it('panelden açılıp kapatılır; kapalıyken alt ayarlar kilitlenir', async () => {
    const user = userEvent.setup();
    let current = { saleDeduction: false, allowNegative: true, restockReturns: false, deductSince: null as string | null, updatedByName: null, updatedAt: null, canManage: true };
    const { api } = renderApp(`/panel/stok/satis-dusumu?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/sale-deduction/settings': () => current,
        'PUT /stock/sale-deduction/settings': (r: { body: { saleDeduction: boolean } }) => (current = { ...current, saleDeduction: r.body.saleDeduction, deductSince: '2026-12-13' }),
        'GET /stock/sale-deduction': { from: '2026-12-07', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { byStatus: {}, receipts: 0 }, missing: [], canBackfill: true },
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Kasadan gelen satışları reçeteyle stoktan düş' });
    const negative = screen.getByRole('checkbox', { name: /Stok yetmese de düş/ });
    const save = screen.getByRole('button', { name: 'Ayarı kaydet' });
    expect(toggle).not.toBeChecked();
    expect(negative).toBeDisabled();
    expect(save).toBeDisabled();
    await user.click(toggle);
    expect(negative).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/stock/sale-deduction/settings')).toHaveLength(1));
    // Sunucunun yazdığı başlangıç günü ekrana gelir, sonra yeniden kapatılır.
    expect(await screen.findByLabelText('Düşüm başlangıcı')).toHaveValue('2026-12-13');
    await waitFor(() => expect(save).toBeDisabled());
    await user.click(toggle);
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/stock/sale-deduction/settings')).toHaveLength(2));
    expect(api.find('PUT', '/stock/sale-deduction/settings').map((c) => c.body)).toEqual([
      { businessId: BUSINESS_ID, saleDeduction: true, allowNegative: true, restockReturns: false },
      { businessId: BUSINESS_ID, saleDeduction: false, allowNegative: true, restockReturns: false, deductSince: '2026-12-13' },
    ]);
    await waitFor(() => expect(negative).toBeDisabled());
  });

  it('geriye dönük düşüm önce önizler, sonra işler', async () => {
    const user = userEvent.setup({ delay: null });
    const preview = { dryRun: true, from: '2026-12-13', to: '2026-12-13', saleCount: 5, syncedCount: 2, pendingCount: 3, orphanCount: 0, result: null };
    const { api } = renderApp(`/panel/stok/satis-dusumu?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', updatedByName: null, updatedAt: null, canManage: true },
        'GET /stock/sale-deduction': { from: '2026-12-07', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { byStatus: {}, receipts: 0 }, missing: [], canBackfill: true },
        'POST /stock/sale-deduction/backfill': (r: { body: { dryRun: boolean } }) =>
          r.body.dryRun ? preview : { ...preview, dryRun: false, result: { processed: 5, changed: 3, deducted: 4, partial: 1, noRecipe: 0, reversed: 0 } },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Geriye dönük düşüm' }));
    const dialog = await screen.findByRole('dialog', { name: 'Geriye dönük düşüm' });
    await user.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    expect(await within(dialog).findByText(/Aralıkta 5 fiş var/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '5 fişi işle' }));
    expect(await within(dialog).findByText(/4 fiş düşüldü, 1 fiş kısmen düşüldü/)).toBeInTheDocument();
    const calls = api.find('POST', '/stock/sale-deduction/backfill');
    expect(calls.map((c) => (c.body as { dryRun: boolean }).dryRun)).toEqual([true, false]);
    expect(calls[1].body).toMatchObject({ businessId: BUSINESS_ID, branchId: BRANCH_ID, recompute: false });
  });
});

describe('envanter sayımı', () => {
  const line = (over: Record<string, unknown> = {}) => ({
    id: 'cl-1', productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', barcodes: [], categoryId: 'c-sut', categoryName: 'Süt ürünleri', unitId: 'u-adet', unit: 'adet',
    countedQuantity: null, enteredQuantity: null, enteredUnit: null, outOfStock: false, countedAt: null, countedByName: null, approved: false,
    expectedQuantity: null, diff: null, diffAmount: null, errorRate: null, unitCost: null, correction: null, ...over,
  });
  const detail = (over: Record<string, unknown> = {}) => ({
    id: 'c-1', countDate: '2026-12-13', status: 'OPEN', statusLabel: 'Sayılıyor', businessId: BUSINESS_ID, branchId: BRANCH_ID, branchName: 'Kadıköy', warehouseId: WH_MAIN, warehouseName: 'Ana depo', note: null, blind: true,
    createdByName: 'Ali Kaya', createdAt: '2026-12-13T08:00:00Z', submittedAt: null, submittedByName: null, approvedAt: null, approvedByName: null, reopenedAt: null, reopenedByName: null, reopenReason: null, archived: false,
    lines: [line()],
    total: { lineCount: 1, countedCount: 0, approvedCount: 0, diffAmount: null, plus: null, minus: null },
    can: { count: true, submit: true, approve: false, reopen: false, archive: true },
    ...over,
  });

  const entriesPath = '/stock/counts/c-1/entries';
  function rapidCount(first: ReturnType<typeof gate>) {
    const lines = Array.from({ length: 6 }, (_, i) => line({ id: 'l' + i, productId: 'p' + i, productName: 'Ürün ' + i, countedQuantity: 1 }));
    const current = detail({ lines, total: { ...detail().total, lineCount: 6, countedCount: 6 } });
    let n = 0;
    return renderApp('/panel/stok/sayim/c-1', { ...signedIn, routes: {
      ...baseRoutes(countOnlyAccess()), 'GET /stock/counts/c-1': () => current,
      ['POST ' + entriesPath]: () => n++ === 0 ? first.route() : { saved: 1 },
    } }).api;
  }
  const qtyField = (i: number) => screen.getByLabelText('Ürün ' + i + ': sayılan miktar (adet)');
  const submitCount = () => screen.getByRole('button', { name: 'Onaya gönder' });
  it('altı satırda hızlı Tab girişi odağı düşürmez, yazım bitmeden onay açılmaz', async () => {
    const first = gate({ saved: 1 });
    const api = rapidCount(first);
    const user = userEvent.setup({ delay: null });
    await screen.findByRole('table', { name: 'Sayım satırları' });
    await user.click(qtyField(0));
    for (let i = 0; i < 6; i++) {
      expect(qtyField(i)).toHaveFocus();
      await user.clear(qtyField(i));
      await user.keyboard(String(i + 2));
      await user.tab();
      if (i < 5) await user.tab();
    }
    expect(submitCount()).toBeDisabled();
    first.open();
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath).map(r => r.body.entries[0].quantity)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it('aynı satırda ilk kayıt dönmeden eski miktara düzeltme de sırayla yazılır', async () => {
    const first = gate({ saved: 1 });
    const api = rapidCount(first);
    await screen.findByRole('table', { name: 'Sayım satırları' });
    for (const value of ['3', '1']) {
      fireEvent.change(qtyField(0), { target: { value } });
      fireEvent.blur(qtyField(0));
    }
    await waitFor(() => expect(api.find('POST', entriesPath)).toHaveLength(1));
    first.open();
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath).map(r => r.body.entries[0].quantity)).toEqual([3, 1]);
  });

  it('geçersiz sayı onayı durdurur, düzeltilince yalnız doğru değer gider', async () => {
    const first = gate({ saved: 1 });
    const api = rapidCount(first);
    await screen.findByRole('table', { name: 'Sayım satırları' });
    fireEvent.change(qtyField(0), { target: { value: '-2' } });
    fireEvent.blur(qtyField(0));
    expect(qtyField(0)).toBeInvalid();
    expect(submitCount()).toBeDisabled();
    expect(api.find('POST', entriesPath)).toHaveLength(0);
    fireEvent.change(qtyField(0), { target: { value: '2' } });
    fireEvent.blur(qtyField(0));
    first.open();
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath).map(r => r.body.entries[0].quantity)).toEqual([2]);
  });

  it('iki anlama gelen 1.500 kutuda kalır, nedeni yazar ve onayı durdurur', async () => {
    const first = gate({ saved: 1 });
    const api = rapidCount(first);
    await screen.findByRole('table', { name: 'Sayım satırları' });
    fireEvent.change(qtyField(0), { target: { value: '1.500' } });
    fireEvent.blur(qtyField(0));
    expect(qtyField(0)).toHaveValue('1.500');
    expect(qtyField(0)).toHaveAccessibleDescription('1500 ya da 1,500 yazın.');
    expect(submitCount()).toBeDisabled();
    expect(api.find('POST', entriesPath)).toHaveLength(0);
    fireEvent.change(qtyField(0), { target: { value: '1,500' } });
    fireEvent.blur(qtyField(0));
    first.open();
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath).map(r => r.body.entries[0].quantity)).toEqual([1.5]);
  });

  it('Enter sıradaki ürüne geçer; son kutu yazılırken gönder basılabilir ve önce kaydeder', async () => {
    const first = gate({ saved: 1 });
    first.open();
    const api = rapidCount(first);
    const user = userEvent.setup({ delay: null });
    await screen.findByRole('table', { name: 'Sayım satırları' });
    await user.click(qtyField(4));
    await user.keyboard('3{Enter}');
    expect(qtyField(5)).toHaveFocus();
    await waitFor(() => expect(api.find('POST', entriesPath)).toHaveLength(1));
    await waitFor(() => expect(submitCount()).toBeEnabled());
    await user.keyboard('7');
    expect(submitCount()).toBeEnabled();
    await user.click(submitCount());
    expect(await screen.findByRole('dialog', { name: 'Onaya gönder' })).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', entriesPath).at(-1)!.body.entries[0]).toMatchObject({ productId: 'p5', quantity: 7 }));
  });

  it('sayılmayanlar tek kutuyla süzülür; telefonda sayı ve gönder düğmesi altta durur', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('max-width') })) as typeof window.matchMedia;
    try {
      const lines = [line({ productId: 'a', productName: 'Süt', countedQuantity: 2 }), line({ id: 'x', productId: 'b', productName: 'Un' })];
      renderApp('/panel/stok/sayim/c-1', { ...signedIn, routes: { ...baseRoutes(countOnlyAccess()), 'GET /stock/counts/c-1': detail({ lines, total: { ...detail().total, lineCount: 2, countedCount: 1 } }) } });
      fireEvent.click(await screen.findByLabelText('Yalnızca sayılmayanlar (1)'));
      expect(screen.queryByRole('listitem', { name: 'Süt' })).toBeNull();
      expect(screen.getByRole('listitem', { name: 'Un' })).toBeInTheDocument();
      const bar = within(screen.getByRole('group', { name: 'Sayımı bitir' }));
      expect(bar.getByText('1 / 2 sayıldı')).toBeInTheDocument();
      expect(bar.getByRole('button', { name: 'Onaya gönder' })).toBeEnabled();
    } finally {
      window.matchMedia = original;
    }
  });

  it('yalnız sayım yapan kişide stok ayarı istenmez', async () => {
    const { api } = renderApp('/panel/stok/sayim', { ...signedIn, routes: { ...baseRoutes(countOnlyAccess()), 'GET /stock/counts': { from: '2026-12-01', to: '2026-12-31', items: [], total: { count: 0, open: 0, submitted: 0, approved: 0, diffAmount: 0 }, canCreate: true } } });
    expect((await screen.findAllByRole('button', { name: 'Sayım başlat' })).length).toBeGreaterThan(0);
    expect(api.find('GET', '/stock/sale-deduction/settings')).toHaveLength(0);
  });

  it('açılamayan sayımda neden yazar ve sayım listesine döner', async () => {
    renderApp('/panel/stok/sayim/c-1', { ...signedIn, routes: { ...baseRoutes(countOnlyAccess()), 'GET /stock/counts/c-1': () => reply(404, { message: 'Sayım bulunamadı.' }) } });
    expect(await screen.findByText('Sayım bulunamadı.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sayım' })).toHaveAttribute('href', '/panel/stok/sayim');
  });

  it('ikinci sayımda belirsiz miktar nedenini yazar, kaydetmez', async () => {
    renderApp('/panel/stok/sayim/c-1', { ...signedIn, routes: {
      ...baseRoutes(countOnlyAccess()),
      'GET /stock/counts/c-1': () => detail({ status: 'SUBMITTED', can: { ...detail().can, count: false, submit: false, approve: true, recount: true }, lines: [line({ countedQuantity: 1, needsRecount: true })] }),
    } });
    fireEvent.click(await screen.findByRole('button', { name: /ikinci sayım/ }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByLabelText(/^İkinci sayım \(/);
    fireEvent.change(box, { target: { value: '1.500' } });
    expect(box).toHaveAccessibleDescription('1500 ya da 1,500 yazın.');
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    fireEvent.change(box, { target: { value: '1,500' } });
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeEnabled();
  });

  it('stokta yok kaydı başarısızsa aynı işaretle yeniden dener', async () => {
    const first = gate(reply(400, { message: 'Sayım kaydedilemedi' }));
    const api = rapidCount(first);
    await screen.findByRole('table', { name: 'Sayım satırları' });
    const box = screen.getByLabelText('Ürün 0: stokta yok');
    fireEvent.click(box);
    first.open();
    await screen.findByText('Sayım kaydedilemedi');
    expect(box).toBeChecked();
    expect(submitCount()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath).map(r => r.body.entries[0].outOfStock)).toEqual([true, true]);
  });

  it('başarısız miktarı korur ve kayıt yenilenene kadar onay vermez', async () => {
    const first = gate(reply(400, { message: 'Sayım kaydedilemedi' }));
    const api = rapidCount(first);
    await screen.findByRole('table', { name: 'Sayım satırları' });
    fireEvent.change(qtyField(0), { target: { value: '8' } });
    fireEvent.blur(qtyField(0));
    first.open();
    await screen.findByText('Sayım kaydedilemedi');
    expect(qtyField(0)).toHaveValue('8');
    expect(submitCount()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(submitCount()).toBeEnabled());
    expect(api.find('POST', entriesPath)).toHaveLength(2);
  });

  it('kör sayımda beklenen miktar görünmez; sayılan kaydedilir ve onaya gönderilir', async () => {
    const user = userEvent.setup({ delay: null });
    let current = detail();
    const { api } = renderApp('/panel/stok/sayim/c-1', {
      ...signedIn,
      routes: {
        ...baseRoutes(countOnlyAccess()),
        'GET /stock/counts/c-1': () => current,
        'POST /stock/counts/c-1/entries': () => {
          current = detail({ lines: [line({ countedQuantity: 12, countedByName: 'Ali Kaya' })], total: { lineCount: 1, countedCount: 1, approvedCount: 0, diffAmount: null, plus: null, minus: null } });
          return { saved: 1 };
        },
        'POST /stock/counts/c-1/submit': () => detail({ status: 'SUBMITTED', statusLabel: 'Onay bekliyor', can: { count: false, submit: false, approve: false, reopen: false, archive: false } }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Sayım satırları' });
    expect(within(table).queryByText('Beklenen')).toBeNull();
    expect(within(table).queryByText('Fark')).toBeNull();
    const qty = within(table).getByLabelText('Süt: sayılan miktar (adet)');
    await user.type(qty, '12');
    await user.tab();
    await waitFor(() => expect(api.find('POST', '/stock/counts/c-1/entries')).toHaveLength(1));
    expect(api.find('POST', '/stock/counts/c-1/entries')[0].body).toEqual({ entries: [{ productId: 'p-sut', quantity: 12 }] });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Onaya gönder' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Onaya gönder' }));
    const confirm = await screen.findByRole('dialog', { name: 'Onaya gönder' });
    await user.click(within(confirm).getByRole('button', { name: 'Onaya gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts/c-1/submit')).toHaveLength(1));
  });

  it('son miktar kaydedilemezse onay penceresi nedeni söyler', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/sayim/c-1', {
      ...signedIn,
      routes: {
        ...baseRoutes(countOnlyAccess()),
        'GET /stock/counts/c-1': detail(),
        'POST /stock/counts/c-1/entries': () => reply(409, { statusCode: 409, message: 'Sayım başka biri tarafından kapatıldı.' }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Sayım satırları' });
    await user.type(within(table).getByLabelText('Süt: sayılan miktar (adet)'), '12');
    await user.click(screen.getByRole('button', { name: 'Onaya gönder' }));
    const confirm = await screen.findByRole('dialog', { name: 'Onaya gönder' });
    expect(await within(confirm).findByText('Sayım başka biri tarafından kapatıldı.')).toBeInTheDocument();
    expect(api.find('POST', '/stock/counts/c-1/submit')).toHaveLength(0);
  });

  const move = (over: Record<string, unknown> = {}) => ({ id: 'm1', type: 'PURCHASE', typeLabel: 'Alış girişi', quantity: 3, businessDate: '2026-12-10', createdAt: '2026-12-14T09:00:00Z', createdByName: 'Ece', ...over });
  const why = (over: Record<string, unknown> = {}, hints: Record<string, unknown> = {}) => ({
    countId: 'c-1', productId: 'p-sut', productName: 'Süt', unit: 'lt', status: 'SUBMITTED', warehouseId: WH_MAIN, branchId: BRANCH_ID, at: '2026-12-13T12:00:00Z', counted: 11, expected: 12, diff: -1, diffAmount: -4000,
    since: { countId: 'c-0', countDate: '2026-12-06', at: '2026-12-06T12:00:00Z' }, start: 9,
    groups: [{ key: 'PURCHASE', quantity: 25, records: 2, from: '2026-12-08', to: '2026-12-12', types: ['PURCHASE', 'PURCHASE_REVERSAL'] }, { key: 'SALE', quantity: -20, records: 40, from: '2026-12-01', to: '2026-12-12', types: ['SALE', 'SALE_REVERSAL'] }, { key: 'WASTE', quantity: -2, records: 1, from: '2026-12-10', to: '2026-12-10', types: ['WASTE'] }],
    late: { quantity: 0, items: [] }, unexplained: -1, history: [],
    ...over, hints: { sameDay: [], equal: [], inTransit: [], otherWarehouses: [], unit: null, ...hints },
  });
  const whyPage = (body: unknown, url = '/panel/stok/sayim/c-1') => renderApp(url, { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/counts/c-1': detail({ blind: false, status: 'SUBMITTED', can: { count: false, submit: false, approve: true, recount: false, reopen: true, archive: true }, lines: [
      line({ countedQuantity: 11, expectedQuantity: 12, diff: -1, diffAmount: -4000, unit: 'lt' }),
      line({ id: 'cl-2', productId: 'p-un', productName: 'Un', countedQuantity: 5, expectedQuantity: 5, diff: 0, diffAmount: 0 }),
      line({ id: 'cl-3', productId: 'p-et', productName: 'Kıyma', countedQuantity: 1, expectedQuantity: 3, diff: -2, diffAmount: -90000 }),
    ] }),
    'GET /stock/counts/c-1/lines/p-sut/why': body as never,
  } });

  it('farkın yanındaki "Neden?" hareketleri, açıklanamayanı ve kayıtlara giden bağlantıları açar', async () => {
    const user = userEvent.setup({ delay: null });
    whyPage(why({ history: [{ countId: 'c-0', countDate: '2026-12-06', counted: 9, diff: -1 }, { countId: 'c-y', countDate: '2026-11-29', counted: 4, diff: -2 }] }));
    const table = await screen.findByRole('table', { name: 'Sayım satırları' });
    expect(within(table).queryByRole('button', { name: 'Un: fark nereden geldi?' })).toBeNull();
    await user.click(within(table).getByRole('button', { name: 'Süt: fark nereden geldi?' }));
    const box = within(await screen.findByRole('dialog', { name: 'Süt: fark nereden geldi?' }));
    const how = within(await box.findByRole('region', { name: 'Miktar nasıl oluştu' }));
    expect(how.getByRole('link', { name: /^Önceki sayım/ })).toHaveAttribute('href', '/panel/stok/sayim/c-0');
    const href = new URL(how.getByRole('link', { name: 'Satış' }).getAttribute('href')!, 'http://x');
    expect(href.pathname).toBe('/panel/stok/hareketler');
    expect(Object.fromEntries(href.searchParams)).toEqual({ sube: BRANCH_ID, depo: WH_MAIN, urun: 'p-sut', tur: 'SALE,SALE_REVERSAL', bas: '2026-12-01', bit: '2026-12-12', yazbas: '2026-12-06T12:00:00Z', yazbit: '2026-12-13T12:00:00Z' });
    expect(how.getByText('-20 lt')).toBeVisible();
    expect(how.getByText('12 lt')).toBeVisible();
    // 1 lt fark, satıştan düşen 20 lt'nin yüzde 5'i.
    expect(box.getByText(/üst üste eksik çıkıyor.*%5/)).toBeVisible();
    await user.click(box.getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('checkbox', { name: 'Yalnızca farklı olanlar' }));
    expect(within(table).getAllByRole('button', { name: /fark nereden geldi/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Kıyma: fark nereden geldi?', 'Süt: fark nereden geldi?']);
  });

  it('sayımdan açılan hareket listesi yalnız o arada yazılanları ister; süzgeç tek dokunuşla kalkar', async () => {
    const { api } = renderApp(`/panel/stok/hareketler?depo=${WH_MAIN}&urun=p-sut&bas=2026-12-01&bit=2026-12-12&yazbas=2026-12-06T12:00:00Z&yazbit=2026-12-13T12:00:00Z`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/movements': { from: '2026-12-01', to: '2026-12-12', page: 1, pageSize: 50, count: 0, items: [], byType: [], types: [] },
    } });
    const chip = (await screen.findByText(/^Yazılma:/)).closest('.MuiChip-root')!;
    const last = () => Object.fromEntries(api.find('GET', '/stock/movements').at(-1)!.query);
    await waitFor(() => expect(last()).toMatchObject({ productId: 'p-sut', from: '2026-12-01', writtenFrom: '2026-12-06T12:00:00Z', writtenTo: '2026-12-13T12:00:00Z' }));
    fireEvent.click(chip.querySelector('svg')!);
    await waitFor(() => expect(screen.queryByText(/^Yazılma:/)).toBeNull());
    await waitFor(() => { expect(last()).not.toHaveProperty('writtenFrom'); expect(last()).not.toHaveProperty('writtenTo'); });
    expect(last()).toMatchObject({ productId: 'p-sut', from: '2026-12-01' });
  });

  it('adresteki bozuk yazılma anı yok sayılır, sayfa açılır', async () => {
    const { api } = renderApp(`/panel/stok/hareketler?bas=2026-12-01&bit=2026-12-12&yazbas=bozuk&yazbit=2026-12-13T12:00:00Z`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/movements': { from: '2026-12-01', to: '2026-12-12', page: 1, pageSize: 50, count: 0, items: [], byType: [], types: [] },
    } });
    expect(await screen.findByText(/^Yazılma: .* ve öncesi$/)).toBeVisible();
    const last = Object.fromEntries(api.find('GET', '/stock/movements').at(-1)!.query);
    expect(last).toMatchObject({ writtenTo: '2026-12-13T12:00:00Z' });
    expect(last).not.toHaveProperty('writtenFrom');
  });

  it('adresten açılan farkta sonradan yazılan kayıt ve olası nedenler görünür', async () => {
    whyPage(why({ status: 'APPROVED', late: { quantity: -3, items: [move({ quantity: -3 })] }, unexplained: 2 }, {
      equal: [move()], otherWarehouses: [{ countId: 'c-9', warehouseName: 'Soğuk oda', countDate: '2026-12-13', diff: -2 }],
      inTransit: [{ transferId: 't1', documentNo: 'TR-7', quantity: 2 }], unit: { entered: 2000, enteredUnit: 'lt', unit: 'ml' },
    }), '/panel/stok/sayim/c-1?neden=p-sut');
    const box = within(await screen.findByRole('dialog', { name: 'Süt: fark nereden geldi?' }));
    const late = within(await box.findByRole('region', { name: 'Sayımdan sonra yazılanlar' }));
    expect(late.getByText('+2 lt')).toBeVisible();
    expect(late.getByText(/ikinci kez işlenmiş olabilir/)).toBeVisible();
    const reasons = within(box.getByRole('region', { name: 'Olası nedenler' }));
    expect(reasons.getAllByRole('listitem')).toHaveLength(4);
    expect(reasons.getByText('Miktar başka birimle yazılmış olabilir: 2.000 lt yerine 2.000 ml.')).toBeVisible();
    expect(reasons.getByRole('link', { name: 'O sayıma bak' })).toHaveAttribute('href', '/panel/stok/sayim/c-9?neden=p-sut');
    expect(reasons.getByRole('link', { name: 'Transfere git' })).toHaveAttribute('href', '/panel/stok/transfer?ara=TR-7');
  });

  it('hızlı sayım: okutulan barkod 1 birim ekler, tanınmayan barkod sayıma yazılmaz', async () => {
    const user = userEvent.setup();
    let counted = 11;
    const { api } = renderApp('/panel/stok/sayim/c-1', {
      ...signedIn,
      routes: {
        ...baseRoutes(countOnlyAccess()),
        'GET /stock/counts/c-1': () => detail({ lines: [line({ countedQuantity: counted })] }),
        'GET /stock/counts/c-1/scan': (r: { query: URLSearchParams }) =>
          r.query.get('code') === '86900024' ? { productId: 'p-sut', name: 'Süt', unit: 'adet', countedQuantity: counted } : reply(404, { statusCode: 404, message: 'Bu barkod ya da kodla ürün bulunamadı.' }),
        'POST /stock/counts/c-1/entries': () => {
          counted += 1;
          return { saved: 1 };
        },
      },
    });
    const code = await screen.findByLabelText('Barkod ya da stok kodu');
    await user.type(code, '86900024{Enter}');
    expect(await screen.findByText('Süt: 1 adet eklendi (12 adet).')).toBeInTheDocument();
    expect(code).toHaveValue('');
    await waitFor(() => expect(screen.getByLabelText('Süt: sayılan miktar (adet)')).toHaveValue('12'));
    await user.type(code, '86900024{Enter}');
    expect(await screen.findByText('Süt: 1 adet eklendi (13 adet).')).toBeInTheDocument();
    await user.type(code, '000{Enter}');
    expect(await screen.findByText('Bu barkod ya da kodla ürün bulunamadı.')).toBeInTheDocument();
    const add = { entries: [{ productId: 'p-sut', quantity: 1, add: true }] };
    expect(api.find('POST', '/stock/counts/c-1/entries').map((c) => c.body)).toEqual([add, add]);
  });

  it('sayım kontrolü: önceki sayım, aradaki tüketim, fark ve sürekli eksik çıkan ürün görünür', async () => {
    const cell = (over: object) => ({ warehouseId: WH_MAIN, counted: 9.2, expected: 9.5, diff: -0.3, previousCounted: 10, consumed: 2.5, ...over });
    const { api } = renderApp(`/panel/stok/sayim/kontrol?sube=${BRANCH_ID}&gun=2026-12-12`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/counts/check': {
          date: '2026-12-12', branchId: BRANCH_ID, branchName: 'Kadıköy', today: '2026-12-13', blind: false,
          warehouses: [{ id: WH_MAIN, name: 'Ana depo', countId: 'c-1', status: 'APPROVED' }],
          items: [
            { productId: 'p-kahve', productName: 'Çekirdek', productCode: 'STK-1', categoryName: 'Kahve', unit: 'kg', cells: [cell({})], counted: 9.2, expected: 9.5, diff: -0.3, diffAmount: -21_000, errorRate: 3.2 },
            { productId: 'p-un', productName: 'Un', productCode: 'STK-2', categoryName: 'Kuru gıda', unit: 'kg', cells: [cell({ counted: 4, expected: 4, diff: 0, previousCounted: null, consumed: null })], counted: 4, expected: 4, diff: 0, diffAmount: 0, errorRate: 0 },
          ],
          recurring: [{ productId: 'p-kahve', productName: 'Çekirdek', times: 3, total: -0.9, amount: -63_000 }],
          total: { diffAmount: -21_000, products: 2, counted: 2 },
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Sayım kontrolü' });
    const cells = (name: RegExp) => within(within(table).getByRole('row', { name })).getAllByRole('cell').slice(1).map((c) => c.textContent);
    expect(cells(/^Çekirdek/)).toEqual(['9,2Önceki 10 · tüketim 2,5', '9,2 kg', '9,5', '-0,3Hata %3,2', '-₺210,00']);
    expect(cells(/^Un/)[0]).toBe('4');
    expect(cells(/^Un/)[3]).toBe('0');
    expect(screen.getByText(/sürekli eksik çıkan ürünler: Çekirdek \(3 kez, -₺630,00\)/)).toBeInTheDocument();
    expect(Object.fromEntries(api.find('GET', '/stock/counts/check')[0].query)).toEqual({ branchId: BRANCH_ID, date: '2026-12-12' });
    expect(screen.getByText('Toplam fark tutarı').parentElement).toHaveTextContent('-₺210,00');
    expect(screen.getByText('Son alış fiyatıyla')).toBeInTheDocument();
  });

  it('sayım kontrolü: depo ve ürün süzgeci sorguya gider, fiyatsız ürün söylenir', async () => {
    const user = userEvent.setup({ delay: null });
    const access = stockAccess();
    const item = { productId: 'p-un', productName: 'Un', productCode: 'STK-2', categoryName: 'Kuru gıda', unit: 'kg', cells: [{ warehouseId: WH_MAIN, counted: 4, expected: 5, diff: -1, previousCounted: null, consumed: null }], counted: 4, expected: 5, diff: -1, diffAmount: null, errorRate: 20 };
    const body = (items: object[]) => ({
      date: '2026-12-12', branchId: BRANCH_ID, branchName: 'Kadıköy', today: '2026-12-13', blind: false,
      warehouses: [{ id: WH_MAIN, name: 'Ana depo', countId: 'c-1', status: 'APPROVED' }], items, recurring: [],
      total: { diffAmount: 0, unpriced: items.length, products: items.length, counted: items.length },
    });
    const { api } = renderApp(`/panel/stok/sayim/kontrol?sube=${BRANCH_ID}&gun=2026-12-12&depo=${WH_MAIN}`, {
      ...signedIn,
      routes: { ...baseRoutes(access), 'GET /stock/counts/check': (r: { query: URLSearchParams }) => body(r.query.get('q') ? [] : [item]) },
    });
    expect(await screen.findByText('Alış fiyatı olmayan 1 ürün katılmadı')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Ara'), 'süt');
    expect(await screen.findByText('Eşleşen ürün yok')).toBeInTheDocument();
    expect(Object.fromEntries(api.find('GET', '/stock/counts/check').at(-1)!.query)).toEqual({ branchId: BRANCH_ID, date: '2026-12-12', warehouseId: WH_MAIN, q: 'süt' });
  });

  it('sayım kontrolü: kör sayımda toplam fark tutarı görünmez', async () => {
    renderApp(`/panel/stok/sayim/kontrol?sube=${BRANCH_ID}&gun=2026-12-12`, {
      ...signedIn,
      routes: {
        ...baseRoutes(countOnlyAccess()),
        'GET /stock/counts/check': {
          date: '2026-12-12', branchId: BRANCH_ID, branchName: 'Kadıköy', today: '2026-12-13', blind: true,
          warehouses: [{ id: WH_MAIN, name: 'Ana depo', countId: 'c-1', status: 'OPEN' }],
          items: [{ productId: 'p-un', productName: 'Un', productCode: 'STK-2', categoryName: 'Kuru gıda', unit: 'kg', cells: [{ warehouseId: WH_MAIN, counted: 4, expected: null, diff: null, previousCounted: null, consumed: null }], counted: 4, expected: null, diff: null, diffAmount: null, errorRate: null }],
          recurring: [], total: { diffAmount: null, unpriced: null, products: 1, counted: 1 },
        },
      },
    });
    expect(await screen.findByText('Sayılan ürün')).toBeInTheDocument();
    expect(screen.queryByText('Toplam fark tutarı')).toBeNull();
    expect(screen.queryByText('Fark')).toBeNull();
  });

  it('ek kart önceki sayımı beklerken miktar girişi açık kalır, eski karta gidilebilir', async () => {
    renderApp('/panel/stok/sayim/c-1', {
      ...signedIn,
      routes: {
        ...baseRoutes(countOnlyAccess()),
        'GET /stock/counts/c-1': detail({ pendingCountId: 'c-0', can: { ...detail().can, submit: false } }),
      },
    });
    expect(await screen.findByLabelText('Süt: sayılan miktar (adet)')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Onaya gönder' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sayım kartına git' })).toHaveAttribute('href', '/panel/stok/sayim/c-0');
  });

  it('onay bekleyen sayımda fark görünür ve stoklar eşitlenir', async () => {
    const user = userEvent.setup({ delay: null });
    const submitted = detail({
      status: 'SUBMITTED',
      statusLabel: 'Onay bekliyor',
      blind: false,
      lines: [line({ countedQuantity: 10, expectedQuantity: 12, diff: -2, diffAmount: -9000, unitCost: 4500 })],
      total: { lineCount: 1, countedCount: 1, approvedCount: 0, diffAmount: -9000, plus: 0, minus: 1 },
      can: { count: false, submit: false, approve: true, reopen: true, archive: true },
    });
    const { api } = renderApp('/panel/stok/sayim/c-1', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/counts/c-1': submitted, 'POST /stock/counts/c-1/approve': { ...submitted, status: 'APPROVED' } },
    });
    const table = await screen.findByRole('table', { name: 'Sayım satırları' });
    expect(within(table).getByText('-2 adet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stokları eşitle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Stokları eşitle' });
    await user.click(within(confirm).getByRole('button', { name: 'Stokları eşitle' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts/c-1/approve')).toHaveLength(1));
    expect(api.find('POST', '/stock/counts/c-1/approve')[0].body).toEqual({ approveAll: true });
  });

  it.each([['',WH_MAIN],['&depo=' + WH_BAR, WH_BAR]])('yeni sayım kartı depo ve günle açılır %s', async (filter, expected) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(`/panel/stok/sayim?sube=${BRANCH_ID}${filter}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/counts': { from: '2026-11-14', to: '2026-12-13', items: [], total: { count: 0, open: 0, submitted: 0, approved: 0, diffAmount: 0 }, canCreate: true },
        'GET /stock/categories': { items: [] },
        'POST /stock/counts': { dryRun: false, created: ['c-1'], skipped: [], preview: [] },
        'GET /stock/counts/c-1': detail(),
      },
    });
    expect(await screen.findByText('Bu aralıkta sayım yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Sayım başlat' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Sayım kartı aç' });
    await user.click(within(dialog).getByRole('button', { name: 'Sayımı başlat' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')).toHaveLength(1));
    expect(api.find('POST', '/stock/counts')[0].body).toMatchObject({ warehouseIds: [expected] });
    expect(await screen.findByRole('table', { name: 'Sayım satırları' })).toBeInTheDocument();
  });
});

describe('depo transferi', () => {
  const transfers = { from: '2026-11-14', to: '2026-12-13', items: [], groups: null, total: { count: 0, amount: 0, inTransit: 0 }, canCreate: true };
  const targets = {
    items: [{ id: WH_BAR, name: 'Bar deposu', branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', sameBranch: true, crossBusiness: false, canReceive: true }],
    financeActive: true,
  };

  it('giden filtresindeki depoyu yeni transferde kaynak olarak getirir', async () => {
    const { api } = renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}&depo=${WH_BAR}&yon=OUT`, {
      ...signedIn, routes: {
        ...baseRoutes(stockAccess()), 'GET /stock/transfers': transfers,
        'GET /stock/transfers/targets': { ...targets, items: [] }, 'GET /stock/products/lookup': lookup,
      },
    });
    await screen.findByText('Bu aralıkta transfer yok');
    await userEvent.click(screen.getAllByRole('button', { name: 'Transfer yap' })[0]);
    await waitFor(() => expect(api.find('GET', '/stock/transfers/targets')[0]?.query.get('sourceWarehouseId')).toBe(WH_BAR));
  });

  it.each([false, true])('stok yetmezse onayla gönderir, önceki kayıt çakışmasını ayrı gösterir (çakışma %s)', async (conflict) => {
    const user = userEvent.setup({ delay: null });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let posts = 0;
    const { api } = renderApp(`/panel/stok/transfer?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/transfers': transfers,
        'GET /stock/transfers/targets': targets,
        'GET /stock/products/lookup': lookup,
        'POST /stock/transfers': async () => {
          if (++posts === 1) {
            await pending;
            return reply(409, { message: 'Ana depo: Süt için stok yetersiz.', code: 'INSUFFICIENT_STOCK' });
          }
          return conflict ? reply(409, { code: 'REQUEST_ID_REUSED', message: 'Çakışma' }) : { id: 't-1' };
        },
      },
    });
    expect(await screen.findByText('Bu aralıkta transfer yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Transfer yap' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Depo transferi' });
    expect(api.find('GET', '/stock/transfers/targets')[0].query.get('sourceWarehouseId')).toBe(WH_MAIN);
    await user.click(within(dialog).getByLabelText(/Hedef depo/));
    await user.click(await screen.findByRole('option', { name: 'Bar deposu' }));
    const picker = within(dialog).getByLabelText('1. ürün');
    await user.click(picker);
    await user.paste('STK-0002');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(picker).toHaveValue('Süt'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '3');
    await user.clear(within(dialog).getByLabelText('1. satır birim fiyat'));
    await user.type(within(dialog).getByLabelText('1. satır birim fiyat'), '15');
    await user.type(within(dialog).getByLabelText('1. satır iskonto'), '10');
    expect(within(dialog).getByText(/40,50/)).toBeInTheDocument();
    // Aynı şubede fatura seçeneği yoktur.
    expect(within(dialog).queryByLabelText(/İrsaliye ve faturaları/)).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Transferi kaydet' }));
    const quantity = within(dialog).getByLabelText('1. satır miktar');
    await waitFor(() => expect(api.find('POST', '/stock/transfers')).toHaveLength(1));
    expect(quantity.closest('[inert]')).not.toBeNull();
    expect(picker.closest('[inert]')).not.toBeNull();
    release();
    expect(await within(dialog).findByText(/stok yetersiz görünüyor/)).toBeInTheDocument();
    expect(quantity.closest('[inert]')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Yine de gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers')).toHaveLength(2));
    const [first, second] = api.find('POST', '/stock/transfers').map((c) => c.body as Record<string, unknown>);
    expect(first).toMatchObject({ sourceWarehouseId: WH_MAIN, targetWarehouseId: WH_BAR, vatRate: 10, lines: [{ productId: 'p-sut', quantity: 3, unitId: 'u-adet', unitPrice: 1500, discountBp: 1000 }] });
    expect(first.force).toBeUndefined();
    expect(first.clientRequestId).toEqual(expect.any(String));
    expect(second.clientRequestId).toBe(first.clientRequestId);
    expect(second.force).toBe(true);
    if (conflict) {
      expect(await within(dialog).findByText(/ilk hali daha önce kaydedilmiş/)).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Yine de gönder' })).toBeNull();
      expect(api.find('GET', '/stock/transfers').length).toBeGreaterThan(1);
      return;
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('tüketim', () => {
  it('hareket türüne göre tüketimi gösterir; Excel seçili kategoriyle iner', async () => {
    const { api } = renderApp('/panel/stok/tuketim?kategori=c-sut', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/categories': { items: [{ id: 'c-sut', name: 'Süt ürünleri', archived: false }] },
        'GET /stock/consumption/export': 'dosya',
        'GET /stock/consumption': {
          from: '2026-12-01',
          to: '2026-12-13',
          types: [
            { key: 'PURCHASE', label: 'Stok girişi', direction: 'IN' },
            { key: 'SALE', label: 'Satış', direction: 'OUT' },
          ],
          warehouses: [],
          items: [
            {
              productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', categoryName: 'Süt ürünleri', unit: 'adet', opening: 10, openingValue: 45000,
              byType: { PURCHASE: { in: 24, out: 0, value: 108000 }, SALE: { in: 0, out: 20, value: 90000 } }, totalIn: 24, totalOut: 20, closing: 14, consumption: 20, consumptionValue: 90000, purchaseValue: 108000, closingValue: 63000, unpriced: false,
            },
          ],
          total: { products: 1, consumptionValue: 90000, purchaseValue: 108000, closingValue: 63000, byType: { PURCHASE: 108000, SALE: 90000 } },
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Tüketim' });
    expect(within(table).getByText('+24')).toBeInTheDocument();
    expect(within(table).getByText('-20')).toBeInTheDocument();
    expect(within(table).getByText('14')).toBeInTheDocument();
    await waitFor(() => expect(api.find('GET', '/stock/consumption').at(-1)!.query.get('categoryId')).toBe('c-sut'));
    await userEvent.click(await screen.findByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(api.find('GET', '/stock/consumption/export')).toHaveLength(1));
    const sent = api.find('GET', '/stock/consumption/export')[0].query;
    expect([sent.get('format'), sent.get('categoryId'), sent.get('branchId')]).toEqual(['xlsx', 'c-sut', null]);
  });
});

describe('k4-muhasebe 49–50: tüketimden eyleme', () => {
  const usage = {
    from: '2026-12-01',
    to: '2026-12-13',
    period: 'day',
    threshold: 10,
    periods: [{ period: '2026-12-01', recipe: 0, waste: 0, count: 0, recipeValue: 10000, wasteValue: 0, countValue: 2000, actual: 0, actualValue: 12000, deviation: 20 }],
    items: [
      { productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unit: 'lt', recipe: 10, waste: 0, count: 2, recipeValue: 10000, wasteValue: 0, countValue: 2000, actual: 12, actualValue: 12000, deviation: 20, overThreshold: true },
      { productId: 'p-un', productName: 'Un', productCode: 'STK-0003', unit: 'kg', recipe: 10, waste: 0, count: 0.5, recipeValue: 5000, wasteValue: 0, countValue: 250, actual: 10.5, actualValue: 5250, deviation: 5, overThreshold: false },
    ],
    total: { recipeValue: 15000, wasteValue: 0, countValue: 2250, actualValue: 17250, deviation: 15 },
  };

  it('eşiği aşan üründe "Sayım iste" o ürün için sayım kartı açar, "Reçeteyi düzelt" malzemeye süzülmüş reçetelere gider; eşik ayarlanır', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/categories': { items: [] },
        'GET /stock/usage': usage,
        'GET /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', recountAmount: null, usageDeviationAlert: 10, canManage: true },
        'PUT /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', recountAmount: null, usageDeviationAlert: 15, canManage: true },
        'POST /stock/counts': { dryRun: false, created: ['c-9'], skipped: [], preview: [], results: [{ warehouseId: 'w-1', warehouseName: 'Merkez depo', countId: 'c-9', outcome: 'CREATED', status: 'OPEN', added: 1 }] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Ürünlere göre kullanım' });
    expect(screen.getByText('1 ürünün sapması %10 eşiğini aşıyor: sayım isteyin ya da reçetesini düzeltin.')).toBeInTheDocument();
    expect(within(table).getAllByRole('button', { name: /sayım iste/ })).toHaveLength(1);
    expect(within(table).getByRole('link', { name: 'Süt reçetelerini düzelt' })).toHaveAttribute('href', '/panel/stok/receteler?malzeme=p-sut');

    await user.click(within(table).getByRole('button', { name: 'Süt için sayım iste' }));
    const dialog = await screen.findByRole('dialog', { name: 'Süt için sayım iste' });
    expect(within(dialog).getByRole('button', { name: 'Sayım iste' })).toBeDisabled();
    await user.click(within(dialog).getByRole('combobox', { name: 'Depo' }));
    await user.click(await screen.findByRole('option', { name: 'Bar deposu' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sayım iste' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')).toHaveLength(1));
    expect(api.find('POST', '/stock/counts')[0].body).toMatchObject({ productIds: ['p-sut'], warehouseIds: [WH_BAR] });
    expect(await within(dialog).findByText('Merkez depo deposunda bugün için yeni sayım kartı açıldı; Süt bu kartta.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Sayım kartına git' })).toBeInTheDocument();

    // Eşik ayarı
  });

  it('isletme-154: grafik bütün dönemleri gösterir, ölçüyle değişir, sayım fazlası sıfırın altındadır; tutar yoksa çizilmez', async () => {
    const user = userEvent.setup({ delay: null });
    const cell = { ...usage.periods[0], recipeValue: 8000, countValue: -3000, actualValue: 5000 };
    renderApp('/panel/stok/tuketim?gorunum=kullanim&donem=week', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()), 'GET /stock/categories': { items: [] }, 'GET /stock/sale-deduction/settings': { canManage: false, usageDeviationAlert: null },
      'GET /stock/usage': { ...usage, from: '2026-12-03', to: '2026-12-20', period: 'week', periods: [{ ...cell, period: '2026-11-30' }, { ...cell, period: '2026-12-14', countValue: 1000 }],
        total: { ...usage.total, wasteValue: 0, countValue: -2000, actualValue: 10000 } },
    } });
    const chart = await screen.findByRole('img', { name: /Gerçek kullanım.*₺100,00/ });
    // Hareketsiz 7 Aralık haftası da eksendedir.
    expect(within(chart).getAllByTestId(/^bar-/).map((b) => b.dataset.testid)).toEqual(['bar-2026-11-30', 'bar-2026-12-07', 'bar-2026-12-14']);
    await user.hover(within(chart).getByTestId('bar-2026-12-07'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('₺0,00');

    const pick = async (name: string) => {
      await user.click(screen.getByRole('combobox', { name: 'Ölçü' }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await pick('Sayım farkı');
    const count = await screen.findByRole('img', { name: /Sayım farkı.*-₺20,00/ });
    await user.hover(within(count).getByTestId('bar-2026-11-30'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('-₺30,00');
    expect(count.querySelectorAll('path')).toHaveLength(2);
    expect(within(count).getByText('-₺50')).toBeInTheDocument();
    await pick('Zayi');
    await waitFor(() => expect(screen.queryByRole('img', { name: /Toplam/ })).not.toBeInTheDocument());
  });

  it('dönem başlangıçları: ay, yıl ve hafta sınırları', () => {
    expect(usagePeriodStarts('2026-12-30', '2027-01-02', 'day')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(usagePeriodStarts('2026-11-15', '2027-01-02', 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
    expect(usagePeriodStarts('2025-06-01', '2026-01-01', 'year')).toEqual(['2025-01-01', '2026-01-01']);
    expect(usagePeriodStarts('2026-12-13', '2026-12-14', 'week')).toEqual(['2026-12-07', '2026-12-14']);
  });

  it('k5: "Sayım iste" bugünün açık kartına eklendiğini, zaten olduğunu ya da kartın kapalı olduğunu söyler', async () => {
    const outcomes = [
      { outcome: 'ADDED', text: 'Süt, Merkez depo deposundaki bugünün açık sayım kartına eklendi.', go: true },
      { outcome: 'ALREADY', text: 'Süt Merkez depo deposundaki bugünün açık sayım kartında zaten var.', go: true },
      { outcome: 'CLOSED', text: 'Merkez depo deposunda bugünün sayım kartı onaya gönderilmiş ya da onaylanmış; aynı gün ikinci kart açılamaz. Ürün eklenmedi.', go: true },
    ];
    for (const o of outcomes) {
      const user = userEvent.setup({ delay: null });
      const { api, unmount } = renderApp('/panel/stok/tuketim?gorunum=kullanim&depo=' + WH_MAIN, {
        ...signedIn,
        routes: {
          ...baseRoutes(stockAccess()),
          'GET /stock/categories': { items: [] },
          'GET /stock/usage': usage,
          'GET /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', recountAmount: null, usageDeviationAlert: 10, canManage: true },
          'POST /stock/counts': { dryRun: false, created: [], skipped: [{ warehouseId: 'w-1', warehouseName: 'Merkez depo', countId: 'c-1' }], preview: [], results: [{ warehouseId: 'w-1', warehouseName: 'Merkez depo', countId: 'c-1', outcome: o.outcome, status: o.outcome === 'CLOSED' ? 'APPROVED' : 'OPEN', added: o.outcome === 'ADDED' ? 1 : 0 }] },
        },
      });
      // Depolar gelmeden adresteki depo süzgece yazılmaz; önceki yanıtın düğmesi deponun yanıtında yenilenir.
      await waitFor(() => expect(api.find('GET', '/stock/usage').at(-1)?.query.get('warehouseId')).toBe(WH_MAIN));
      await user.click(await screen.findByRole('button', { name: 'Süt için sayım iste' }));
      const dialog = await screen.findByRole('dialog', { name: 'Süt için sayım iste' });
      await user.click(within(dialog).getByRole('button', { name: 'Sayım iste' }));
      expect(await within(dialog).findByText(o.text)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Sayım kartına git' })).toBeInTheDocument();
      unmount();
    }
  });

  it('kullanım dosyası dönem ve ölçüyü korur, malzeme dağılımı gizli maliyeti göstermez', async () => {
    const user = userEvent.setup({ delay: null });
    const path = '/stock/products/p-sut/consumption-breakdown';
    const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim&donem=week', {
      ...signedIn, routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/categories': { items: [] },
        'GET /stock/sale-deduction/settings': { canManage: false, usageDeviationAlert: null },
        'GET /stock/usage': { ...usage, periodExport: true, period: 'week' },
        'GET /stock/usage/export': 'dosya',
        ['GET ' + path]: {
          product: { name: 'Süt', unit: 'lt' }, seesCost: false, total: { quantity: 10, value: null },
          items: [{ productKey: 'latte', name: 'Latte', via: 'RECIPE', soldQuantity: 40, quantity: 9, share: 90, receipts: 10, value: null }],
          unmatched: { quantity: 1, share: 10, value: null, receipts: 1 },
          withoutRecipe: { count: 1, items: [{ productKey: 'simit', name: 'Simit', quantity: 2 }] },
        },
      },
    });
    await user.click(await screen.findByRole('combobox', { name: 'Ölçü' }));
    await user.click(await screen.findByRole('option', { name: 'Zayi' }));
    await user.click(screen.getByRole('button', { name: 'Excel' }));
    const query = api.find('GET', '/stock/usage/export')[0].query;
    expect([query.get('period'), query.get('measure'), query.get('format')]).toEqual(['week', 'waste', 'xlsx']);
    await user.click(screen.getAllByRole('button', { name: 'Reçetelerde kullanım' })[0]);
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('Latte')).toBeVisible();
    expect(dialog.getByText('Eşleşmedi')).toBeVisible();
    expect(dialog.getByText('10 lt')).toBeVisible();
    expect(dialog.queryByText('Maliyet')).toBeNull();
    expect(dialog.getByRole('link', { name: /Simit/ })).toHaveAttribute('href', '/panel/stok/receteler?ara=Simit');
    expect(api.find('GET', path)[0].query.get('from')).toBe(query.get('from'));
  });

  it('hafta, ay, yıl kırılımı ve kategori süzgeci sorguya ve adrese yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/categories': { items: [{ id: 'c-sut', name: 'Süt ürünleri', archived: false }] },
        'GET /stock/usage': (r: { query: URLSearchParams }) => ({ ...usage, period: r.query.get('period'), periods: [{ ...usage.periods[0], period: r.query.get('period') === 'year' ? '2026-01-01' : '2026-12-07' }] }),
        'GET /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: null, recountAmount: null, usageDeviationAlert: 10, canManage: true },
      },
    });
    await screen.findByRole('table', { name: 'Dönemlere göre kullanım' });
    // Eski sunucu dönem sütunlu dosya veremez; ölçü seçimi yalnız grafiği değiştirir.
    expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reçetelerde kullanım' })).toBeNull();
    const last = () => api.find('GET', '/stock/usage').at(-1)!.query;
    expect(last().get('period')).toBe('day');
    for (const [label, key] of [['Haftalık', 'week'], ['Aylık', 'month'], ['Yıllık', 'year']]) {
      await user.click(screen.getByRole('combobox', { name: 'Dönem' }));
      await user.click(await screen.findByRole('option', { name: label }));
      await waitFor(() => expect(last().get('period')).toBe(key));
    }
    expect(await within(screen.getByRole('table', { name: 'Dönemlere göre kullanım' })).findByText('1 Oca 2026')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Kategori' }));
    await user.click(await screen.findByRole('option', { name: 'Süt ürünleri' }));
    await waitFor(() => expect(last().get('categoryId')).toBe('c-sut'));
    expect(last().get('period')).toBe('year');
    expect(screen.getByTestId('location').dataset.search).toMatch(/donem=year.*kategori=c-sut/);
  });

  it.each([['Dönem', 'Haftalık'], ['Depo', 'Bar deposu']])('%s değişince yanıt gecikirse önceki grafik, rakam ve satır düğmeleri görünmez', async (field, option) => {
    const user = userEvent.setup({ delay: null });
    const late = gate({ ...usage, period: field === 'Dönem' ? 'week' : 'day', items: [], periods: [{ ...usage.periods[0], period: '2026-12-07' }] });
    let n = 0;
    const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/categories': { items: [] },
      'GET /stock/usage': () => (n++ === 0 ? { ...usage, periodExport: true } : late.route()),
    } });
    await screen.findByRole('button', { name: 'Süt için sayım iste' });
    await user.click(screen.getByRole('combobox', { name: field }));
    await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
    await waitFor(() => expect(api.find('GET', '/stock/usage')).toHaveLength(2));
    expect(screen.queryByRole('table', { name: 'Ürünlere göre kullanım' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Süt için sayım iste' })).toBeNull();
    expect(screen.queryByTestId('bar-2026-12-01')).toBeNull();
    expect(screen.queryByText(/eşiğini aşıyor/)).toBeNull();
    late.open();
    expect(await screen.findByRole('table', { name: 'Dönemlere göre kullanım' })).toHaveTextContent('7 Ara 2026');
    expect(screen.queryByRole('button', { name: 'Süt için sayım iste' })).toBeNull();
  });

  it('hareket türüne göre tüketimde depo değişince yanıt gecikirse önceki rakamlar görünmez', async () => {
    const user = userEvent.setup({ delay: null });
    const page = (value: number) => ({ from: '2026-12-01', to: '2026-12-13', types: [], items: [], total: { products: 0, consumptionValue: value, purchaseValue: 0, closingValue: 0 } });
    const late = gate(page(9900));
    let n = 0;
    renderApp('/panel/stok/tuketim', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/categories': { items: [] }, 'GET /stock/consumption': () => (n++ === 0 ? page(4400) : late.route()) } });
    await screen.findByText('₺44,00');
    await user.click(screen.getByRole('combobox', { name: 'Depo' }));
    await user.click(await screen.findByRole('option', { name: /Bar deposu/ }));
    await waitFor(() => expect(screen.queryByText('₺44,00')).toBeNull());
    late.open();
    expect(await screen.findByText('₺99,00')).toBeInTheDocument();
  });

  it('sapma eşiği işletme ayarından değiştirilir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/categories': { items: [] },
        'GET /stock/usage': usage,
        'GET /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', recountAmount: null, usageDeviationAlert: 10, canManage: true },
        'PUT /stock/sale-deduction/settings': { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', recountAmount: null, usageDeviationAlert: 15, canManage: true },
      },
    });
    const field = await screen.findByRole('textbox', { name: 'Sapma eşiği (%)' });
    await user.clear(field);
    await user.type(field, '15');
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/sale-deduction/settings')).toHaveLength(1));
    expect(api.find('PUT', '/stock/sale-deduction/settings')[0].body).toMatchObject({ usageDeviationAlert: 15, saleDeduction: true });
  });
});

it.each([new Date(2026, 11, 22, 11, 25, 45).toISOString(), '2026-12-22', 'geçersiz'])('son maliyet tarihi %s iken liste ve ayrıntı açılır', async lastChangeAt => {
  const row = { id: 'r', kind: 'MENU', name: 'Vitrin keki', cost: 3000, costMin: 3000, costMax: 3000,
    grossProfit: null, margin: null, markup: null, salePrice: null, previousCost: 2500, lastChangeAt, lastChangeReason: 'Alış güncellendi' };
  renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/costs': { items: [row], total: { count: 1, averageMargin: null, lowMargin: 0, incomplete: 0 } },
    'GET /stock/costs/r': { ...row, lines: [], history: [], groups: [] },
  } });
  const product = await screen.findByText('Vitrin keki');
  const cell = screen.getByText('Alış güncellendi').closest('td');
  expect(cell).toHaveTextContent(lastChangeAt === 'geçersiz' ? '–' : '22 Ara 2026');
  await userEvent.click(product);
  expect(await screen.findByRole('dialog', { name: 'Maliyet: Vitrin keki' })).toBeVisible();
});

describe('sayım önerisi', () => {
  const item = (over: object = {}) => ({ product: { id: 'p-sut', name: 'Süt', unit: 'lt' }, negative: false, stock: 4, lastCountAt: '2026-12-19T10:00:00Z', days: 12, used: 40, usedValue: 320000, past: { counts: 3, short: 3, over: 0, net: -4, value: -32000 }, ...over });
  const suggestions = {
    warehouses: [
      {
        warehouse: { id: WH_MAIN, name: 'Ana depo' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, unpriced: 2, share: 71,
        items: [
          item({ product: { id: 'p-tuz', name: 'Tuz', unit: 'kg' }, negative: true, stock: -2, days: null, used: 0, usedValue: null, past: { counts: 0, short: 0, over: 0, net: 0, value: null } }),
          item(),
          item({ product: { id: 'p-un', name: 'Un', unit: 'kg' }, past: { counts: 1, short: 0, over: 1, net: 2, value: null } }),
          item({ product: { id: 'p-et', name: 'Kıyma', unit: 'kg' }, days: null }),
        ],
      },
      { warehouse: { id: WH_BAR, name: 'Bar' }, branch: { id: BRANCH_ID, name: 'Kadıköy' }, unpriced: 0, share: 90, items: [item({ product: { id: 'p-kahve', name: 'Kahve', unit: 'kg' } })] },
    ],
  };
  const empty = { from: '2026-12-01', to: '2026-12-31', items: [], total: { count: 0, open: 0, submitted: 0, approved: 0, diffAmount: 0 }, canCreate: true };

  it('nedenini yazar; dokununca yalnız o malzemelerle sayım açar', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/sayim', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/counts': empty, 'GET /stock/counts/suggestions': suggestions, 'POST /stock/counts': { created: ['c-9'], skipped: [], preview: [], results: [{ countId: 'c-9' }] }, 'GET /stock/counts/c-9': () => reply(404, { message: 'Sayım bulunamadı.' }) },
    });
    const card = await screen.findByRole('region', { name: 'Sayım önerisi' });
    expect(card).toHaveTextContent('Bütün depoyu saymadan önce şu 4 malzemeyi sayın');
    expect(card).toHaveTextContent('Kayıtta -2 kg görünüyor; stok eksi olamaz. Hiç sayılmadı.');
    expect(card).toHaveTextContent(/12 gün önce sayıldı, o günden beri 40 lt \(.*3\.200.*\) çıktı\. Son 3 sayımın 3 tanesinde eksik çıktı, toplam 4 lt/);
    expect(card).toHaveTextContent('Son sayımda 2 kg fazla çıktı.');
    expect(card).toHaveTextContent('Alış fiyatı bilinmeyen 2 malzeme sıraya giremedi.');
    expect(card).not.toHaveTextContent('Kıyma');
    await user.click(within(card).getByRole('button', { name: 'Hepsini göster (4)' }));
    expect(card).toHaveTextContent('Kıyma');
    await user.click(within(card).getByRole('button', { name: 'Yalnız bunları say' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')).toHaveLength(1));
    expect(api.find('POST', '/stock/counts')[0].body).toEqual({ warehouseIds: [WH_MAIN], productIds: ['p-tuz', 'p-sut', 'p-un', 'p-et'] });
    await waitFor(() => expect(api.find('GET', '/stock/counts/c-9').length).toBeGreaterThan(0));
  });

  it('depo değişir; sunucu eskiyse kart yok, kör sayan sormaz', async () => {
    const user = userEvent.setup({ delay: null });
    const view = renderApp('/panel/stok/sayim', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/counts': empty, 'GET /stock/counts/suggestions': suggestions } });
    const card = await screen.findByRole('region', { name: 'Sayım önerisi' });
    await user.click(within(card).getByRole('combobox', { name: 'Depo' }));
    await user.click(await screen.findByRole('option', { name: 'Kadıköy · Bar' }));
    expect(card).toHaveTextContent('Bütün depoyu saymadan önce şu malzemeyi sayın');
    expect(card).toHaveTextContent('Kahve');
    view.unmount();

    const old = renderApp('/panel/stok/sayim', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/counts': empty, 'GET /stock/counts/suggestions': () => reply(400, { message: 'uuid' }) } });
    expect(await screen.findByText('Bu aralıkta sayım yok')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Sayım önerisi' })).not.toBeInTheDocument();
    old.unmount();

    const { api } = renderApp('/panel/stok/sayim', { ...signedIn, routes: { ...baseRoutes(countOnlyAccess()), 'GET /stock/counts': empty } });
    expect(await screen.findByText('Bu aralıkta sayım yok')).toBeInTheDocument();
    expect(api.find('GET', '/stock/counts/suggestions')).toHaveLength(0);
  });
});
