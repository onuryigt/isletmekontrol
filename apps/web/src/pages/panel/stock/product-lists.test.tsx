import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { groupTree, moveSibling, parentOptions } from '../../../lib/productLists';
import type { NamedItem } from '../../../lib/stock';
import { BRANCH_ID, BUSINESS_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { buildLines, newLine } from '../purchasing/parts';
import { baseRoutes, levels, lookup, product, productList, signedIn, stockAccess, WH_MAIN } from './fixtures';

const g = (id: string, parentId: string | null = null, over: Partial<NamedItem> = {}): NamedItem => ({ id, name: id, archived: false, parentId, productCount: 1, totalProductCount: 1, ...over }) as NamedItem;
// ic > sicak > cay ; ic > soguk ; kuru
const GROUPS = [g('ic', null, { totalProductCount: 4 }), g('sicak', 'ic', { totalProductCount: 2 }), g('soguk', 'ic'), g('cay', 'sicak'), g('kuru')];

const LISTS = {
  canManage: true,
  maxLines: 200,
  items: [{ id: 'l-1', name: 'Haftalık bar sayımı', note: null, productCount: 2, archived: false, updatedByName: 'Ayşe', updatedAt: '2026-12-26T14:05:00.000Z' }],
};
const LINE = { categoryName: null, stockUnitId: 'u-g', trackLots: false, requestable: true };
const DETAIL = {
  id: 'l-1',
  businessId: BUSINESS_ID,
  name: 'Haftalık bar sayımı',
  note: null,
  archived: false,
  canManage: true,
  lines: [
    { ...LINE, productId: 'p-un', productName: 'Un', productCode: 'STK-0001', unitId: 'u-kg', unit: 'kg', quantity: 2.5, stockUnit: 'g', onHand: 3000 },
    { ...LINE, productId: 'p-sut', productName: 'Süt', productCode: 'STK-0002', unitId: 'u-adet', unit: 'adet', quantity: null, stockUnit: 'adet', onHand: null },
  ],
  hiddenProducts: [{ productId: 'p-eski', productName: 'Eski şurup' }],
};
const routes = (over = {}) => ({ ...baseRoutes(stockAccess()), 'GET /stock/product-lists': LISTS, 'GET /stock/product-lists/l-1': DETAIL, 'GET /stock/products/lookup': lookup, ...over });

describe('kademeli grup yardımcıları', () => {
  it('ağaç sırası, basamak ve kayıp üst', () => {
    expect(groupTree(GROUPS).map((x) => [x.id, x.level])).toEqual([['ic', 1], ['sicak', 2], ['cay', 3], ['soguk', 2], ['kuru', 1]]);
    expect(groupTree([g('a', 'yok')]).map((x) => x.level)).toEqual([1]);
    expect(groupTree([g('a', 'b'), g('b', 'a')])).toHaveLength(2);
  });

  it('üst seçenekleri kendi altını ve basamak sınırını aşanı vermez', () => {
    expect(parentOptions(GROUPS, null, 3).map((x) => x.id)).toEqual(['ic', 'sicak', 'soguk', 'kuru']);
    // "sicak" altında bir basamak taşır: ancak en üsttekilerin altına girer.
    expect(parentOptions(GROUPS, GROUPS[1], 3).map((x) => x.id)).toEqual(['ic', 'kuru']);
    expect(parentOptions(GROUPS, GROUPS[0], 3)).toEqual([]);
  });

  it('sıralama yalnız kardeşler arasında yer değiştirir', () => {
    expect(moveSibling(GROUPS, 'soguk', -1)).toEqual(['ic', 'soguk', 'sicak', 'cay', 'kuru']);
    expect(moveSibling(GROUPS, 'cay', -1)).toBeNull();
    expect(moveSibling(GROUPS, 'ic', 1)).toEqual(['kuru', 'sicak', 'soguk', 'cay', 'ic']);
  });
});

describe('listeden gelen form satırı', () => {
  it('miktarı boşsa gönderilmez, elle eklenen boş satır hata verir ve ekrandaki sırayı söyler', () => {
    const blank = newLine({ productId: 'p-un', unitId: 'u-kg', fromList: true });
    const full = newLine({ productId: 'p-sut', unitId: 'u-adet', qty: '3', fromList: true });
    expect(buildLines([blank, full], false)).toEqual({ lines: [{ productId: 'p-sut', unitId: 'u-adet', quantity: 3 }], error: null });
    expect(buildLines([blank], false).error).toBe('En az bir ürünün miktarını yazın.');
    expect(buildLines([blank, full, newLine({ productId: 'p-x', unitId: 'u' })], false).error).toContain('3. satırda');
  });
});

describe('hazır listeler', () => {
  const PATH = '/panel/stok/tanimlar?sekme=listeler';

  it('eski sunucuda sekme görünmez', async () => {
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /stock/product-lists': reply(404, { message: 'yok' }) }) });
    await screen.findByRole('tab', { name: 'Depolar', selected: true });
    expect(screen.queryByRole('tab', { name: 'Hazır listeler' })).not.toBeInTheDocument();
  });

  it('düzenleme sırayı ve boş miktarı korur, gizli ürünü göndermez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'PUT /stock/product-lists/l-1': DETAIL }) });
    await user.click(await screen.findByRole('button', { name: 'Haftalık bar sayımı: düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/Eski şurup/)).toBeInTheDocument();
    await user.click(await within(dialog).findByRole('button', { name: '2. satırı yukarı taşı' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() =>
      expect(api.find('PUT', '/stock/product-lists/l-1')[0]?.body).toEqual({
        name: 'Haftalık bar sayımı',
        note: null,
        lines: [
          { productId: 'p-sut', unitId: 'u-adet' },
          { productId: 'p-un', unitId: 'u-kg', quantity: 2.5 },
        ],
      }),
    );
  });

  it('listeden sayım seçilen depoda açılır ve karta gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'POST /stock/counts': { results: [{ countId: 'c-9', outcome: 'CREATED' }] } }) });
    await user.click(await screen.findByRole('button', { name: 'Haftalık bar sayımı: sayım başlat' }));
    await user.click(await screen.findByRole('combobox', { name: /Depo/ }));
    await user.click(await screen.findByRole('option', { name: /Ana depo/ }));
    await user.click(await screen.findByRole('button', { name: 'Sayımı başlat' }));
    await waitFor(() => expect(api.find('POST', '/stock/counts')[0]?.body).toEqual({ warehouseIds: [WH_MAIN], productListId: 'l-1' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/stok/sayim/c-9'));
  });

  it('satın alma talebi listeden dolar; formdaki ürün yinelenmez, miktarsız ürün gönderilmez', async () => {
    const user = userEvent.setup();
    const meta = {
      businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', settings: { approvalLimit: null, coverDays: 7, historyDays: 28, priceTolerance: 20 }, canManage: true }],
      branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }],
      warehouses: [{ id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, isSales: true, branchName: 'Kadıköy' }],
      suppliers: [],
      statuses: { request: {}, order: {} },
      can: { request: true, manage: true, receive: true, prices: true },
    };
    const { api } = renderApp('/panel/stok/satin-alma?sekme=talepler', {
      ...signedIn,
      routes: routes({ 'GET /purchasing/meta': meta, 'GET /purchasing/requests': { items: [], counts: {} }, 'POST /purchasing/requests': { id: 'r' } }),
    });
    await user.click((await screen.findAllByRole('button', { name: /Yeni talep|Talep oluştur|Talep aç/ }))[0]);
    const dialog = await screen.findByRole('dialog', { name: /talep|Talep/ });
    const fill = async () => {
      await user.click(await within(dialog).findByRole('button', { name: 'Hazır listeden doldur' }));
      await user.click(await screen.findByRole('menuitem', { name: /Haftalık bar sayımı/ }));
    };
    await fill();
    expect(await within(dialog).findByText(/listesinden 2 ürün eklendi\..*Miktarı boş kalan ürünler gönderilmez\./)).toBeInTheDocument();
    await fill();
    await user.click(await screen.findByRole('button', { name: 'Ekle' }));
    expect(await within(dialog).findByText(/listesinden 0 ürün eklendi\. 2 ürün zaten formdaydı\./)).toBeInTheDocument();
    await user.click(await within(dialog).findByRole('button', { name: 'Talebi gönder' }));
    await waitFor(() => expect(api.find('POST', '/purchasing/requests')[0]?.body).toMatchObject({ lines: [{ productId: 'p-un', unitId: 'u-kg', quantity: 2.5 }] }));
    expect((api.find('POST', '/purchasing/requests')[0]?.body as { lines: unknown[] }).lines).toHaveLength(1);
  });
});

describe('kademeli stok grupları ekranı', () => {
  it('üst grup seçilip kaydedilir, sıralama kardeşlerle sınırlıdır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/tanimlar?sekme=kategoriler', { ...signedIn, routes: routes({ 'GET /stock/categories': { canManage: true, maxDepth: 3, items: GROUPS }, 'PATCH /stock/categories/kuru': {}, 'PUT /stock/categories/kuru': {} }) });
    expect(await screen.findByText('altındakilerle 4')).toBeInTheDocument();
    await user.click(within(screen.getByRole('row', { name: /^kuru/ })).getByRole('button', { name: /Düzenle|Adını değiştir|düzenle/ }));
    await user.click(await screen.findByRole('combobox', { name: 'Üst grup' }));
    await user.click(await screen.findByRole('option', { name: 'soguk' }));
    await user.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect([...api.find('PATCH', '/stock/categories/kuru'), ...api.find('PUT', '/stock/categories/kuru')][0]?.body).toEqual({ name: 'kuru', parentId: 'soguk' }));
  });

  it('stok durumunda gruba göre değerler; fiyatı görülmeyen grup sıfır yazmaz', async () => {
    const user = userEvent.setup();
    const categoryTotals = [
      { id: 'ic', name: 'İçecek', parentId: null, depth: 1, count: 14, criticalCount: 2, stockValue: 184250, unpricedCount: 1 },
      { id: 'cay', name: 'Çaylar', parentId: 'ic', depth: 2, count: 3, criticalCount: 0, stockValue: null, unpricedCount: 0 },
    ];
    renderApp('/panel/stok/durum', { ...signedIn, routes: routes({ 'GET /stock/levels': levels({ categoryTotals }) }) });
    await user.click(await screen.findByRole('button', { name: 'Gruplara göre stok değeri' }));
    const rows = within(await screen.findByRole('list', { name: 'Gruplara göre stok değeri' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('1.842,50');
    expect(rows[0]).toHaveTextContent('2 kritik');
    expect(rows[1]).toHaveTextContent('–');
  });
});

describe('toplu talep izni', () => {
  it('seçilen kartları açar ve kaç kartın değiştiğini söyler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/urunler', { ...signedIn, routes: routes({ 'GET /stock/products': productList({ bulkMax: 500, items: [product({ requestable: true }), product({ id: 'p-sut', name: 'Süt' })] }), 'POST /stock/products/bulk-requestable': { requestable: true, selected: 2, changed: 1 } }) });
    await user.click(await screen.findByRole('button', { name: 'Talep izni' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Hepsini seç (2)' }));
    await user.click(screen.getByRole('button', { name: 'Talebe aç' }));
    await waitFor(() => expect(api.find('POST', '/stock/products/bulk-requestable')[0]?.body).toEqual({ ids: ['p-sut', 'p-un'], requestable: true }));
    expect(await screen.findByText('1 ürün şube taleplerine açıldı.')).toBeInTheDocument();
  });

  it('eski sunucuda düğme çıkmaz', async () => {
    renderApp('/panel/stok/urunler', { ...signedIn, routes: routes({ 'GET /stock/products': productList() }) });
    await screen.findAllByText('Süt');
    expect(screen.queryByRole('button', { name: 'Talep izni' })).not.toBeInTheDocument();
  });
});

describe('fiyatları listeden düzenleme', () => {
  const items = [product({ listPrice: 3000, branchPrice: null }), product({ id: 'p-sut', name: 'Süt', code: 'STK-0002', listPrice: null, branchPrice: 1250.5 }), product({ id: 'p-tuz', name: 'Tuz', code: 'STK-0003', listPrice: 500, branchPrice: null })];
  const open = async (extra: object = {}) => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/urunler', { ...signedIn, routes: routes({ 'GET /stock/products': productList({ items }), 'PATCH /stock/products/p-un': {}, 'PATCH /stock/products/p-sut': {}, 'PATCH /stock/products/p-tuz': {}, ...extra }) });
    await user.click(await screen.findByRole('button', { name: 'Fiyatlar' }));
    return { user, api, box: within(await screen.findByRole('dialog', { name: 'Fiyatları düzenle' })) };
  };
  const fill = async (user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) => {
    await user.clear(input);
    if (text) await user.type(input, text);
  };

  it('yalnız değişen fiyat gider; boşaltılan fiyat silinir, geçersiz tutar kaydı durdurur', async () => {
    const { user, api, box } = await open();
    expect(box.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(box.getByLabelText('Süt: Şube fiyatı')).toHaveValue('12,505');
    // Aynı değerin başka yazımı değişiklik değildir.
    await fill(user, box.getByLabelText('Tuz: Liste fiyatı'), '5');
    expect(box.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await fill(user, box.getByLabelText('Un: Liste fiyatı'), 'x');
    expect(box.getByText('Geçerli bir tutar girin.')).toBeVisible();
    await fill(user, box.getByLabelText('Un: Liste fiyatı'), '32,50');
    await fill(user, box.getByLabelText('Süt: Şube fiyatı'), '');
    await user.click(box.getByRole('button', { name: '2 kartı kaydet' }));
    expect(await screen.findByText('2 kartın fiyatı güncellendi.')).toBeVisible();
    expect(api.find('PATCH', '/stock/products/p-un').map((c) => c.body)).toEqual([{ listPrice: 3250 }]);
    expect(api.find('PATCH', '/stock/products/p-sut').map((c) => c.body)).toEqual([{ branchPrice: null }]);
    expect(api.find('PATCH', '/stock/products/p-tuz')).toHaveLength(0);
  });

  it('bağlantı kopunca kalan kartlar beklenmez; yazılan tutarlar durur', async () => {
    const { user, api, box } = await open({ 'PATCH /stock/products/p-sut': () => { throw new TypeError('Failed to fetch'); } });
    await fill(user, box.getByLabelText('Un: Liste fiyatı'), '32,50');
    await fill(user, box.getByLabelText('Süt: Liste fiyatı'), '40');
    await user.click(box.getByRole('button', { name: '2 kartı kaydet' }));
    expect(await box.findByText('Bağlantı koptuğu için gönderilmedi.')).toBeVisible();
    expect(box.getByLabelText('Un: Liste fiyatı')).toHaveValue('32,50');
    expect(api.find('PATCH', '/stock/products/p-un')).toHaveLength(0);
  });

  it('kaydedilemeyen kart nedeniyle kalır; yeniden denemede kaydedilen kart bir daha gitmez', async () => {
    let n = 0;
    const { user, api, box } = await open({ 'PATCH /stock/products/p-sut': () => (n++ ? {} : reply(409, { message: 'Kart başka biri tarafından değiştirildi.' })) }); // i18n-ignore: test verisi
    await fill(user, box.getByLabelText('Un: Liste fiyatı'), '32,50');
    await fill(user, box.getByLabelText('Süt: Liste fiyatı'), '40');
    await user.click(box.getByRole('button', { name: '2 kartı kaydet' }));
    expect(await box.findByText('Kart başka biri tarafından değiştirildi.')).toBeVisible();
    expect(box.getByLabelText('Un: Liste fiyatı')).toHaveValue('32,50');
    await user.type(box.getByLabelText('Ara'), 'tuz');
    expect(box.getByLabelText('Süt: Liste fiyatı')).toHaveValue('40');
    expect(box.queryByLabelText('Un: Liste fiyatı')).toBeNull();
    await user.click(box.getByRole('button', { name: '1 kartı kaydet' }));
    expect(await screen.findByText('1 kartın fiyatı güncellendi.')).toBeVisible();
    expect(api.find('PATCH', '/stock/products/p-un')).toHaveLength(1);
    expect(api.find('PATCH', '/stock/products/p-sut')).toHaveLength(2);
  });
});
