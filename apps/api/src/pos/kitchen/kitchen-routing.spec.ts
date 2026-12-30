import { destinationsFor, groupByDestination, kitchenUnits, orderGroupKey, routeUnits, RouteContext, RouteLine, rulesFor, suggestStation } from './kitchen-routing';

const line = (p: Partial<RouteLine> & { id: string; name: string }): RouteLine => ({
  parentLineId: null,
  kind: 'ITEM',
  menuItemId: null,
  quantity: 1,
  unitQuantity: 1,
  groupName: null,
  note: null,
  course: null,
  sortOrder: 0,
  ...p,
});

function ctx(over: Partial<RouteContext> = {}): RouteContext {
  return {
    items: new Map([
      ['kebap', { menuCategoryId: 'ana', printAsSingleLine: false }],
      ['ayran', { menuCategoryId: 'icecek', printAsSingleLine: false }],
      ['salata', { menuCategoryId: 'soguk-alt', printAsSingleLine: false }],
      ['menu', { menuCategoryId: 'menuler', printAsSingleLine: false }],
      ['tekmenu', { menuCategoryId: 'menuler', printAsSingleLine: true }],
      ['yonsuz', { menuCategoryId: null, printAsSingleLine: false }],
    ]),
    categories: new Map([
      ['ana', null],
      ['icecek', null],
      ['soguk', null],
      ['soguk-alt', 'soguk'],
      ['menuler', null],
    ]),
    routes: [
      { menuItemId: null, menuCategoryId: 'ana', stationId: 'sicak', printerId: null },
      { menuItemId: null, menuCategoryId: 'icecek', stationId: 'bar', printerId: null },
      { menuItemId: null, menuCategoryId: 'soguk', stationId: 'soguk', printerId: null },
    ],
    stations: [
      { id: 'sicak', isDefault: true },
      { id: 'soguk', isDefault: false },
      { id: 'bar', isDefault: false },
    ],
    printers: [
      { id: 'p-sicak', stationId: 'sicak', kind: 'PRINTER' },
      { id: 'kds-sicak', stationId: 'sicak', kind: 'KDS' },
      { id: 'p-bar', stationId: 'bar', kind: 'PRINTER' },
      { id: 'p-kasa', stationId: null, kind: 'PRINTER' },
    ],
    settings: { useOwnPrinters: true, splitSetComponents: true, setMenuSingleLine: false },
    ...over,
  };
}

describe('mutfak yönlendirmesi', () => {
  it('satış yerinin kendi hazırlık yeri ötekinin yerine geçer; doğrudan yazıcıya giden ürün değişmez', () => {
    const stations = [...ctx().stations, { id: 'bahce', isDefault: false }];
    const printers = [...ctx().printers, { id: 'p-bahce', stationId: 'bahce', kind: 'PRINTER' }];
    const at = (stationSwaps: Record<string, string>, over: Partial<RouteContext> = {}) => ctx({ stations, printers, stationSwaps, ...over });
    const to = (id: string, c: RouteContext) => destinationsFor(id, c).map((d) => [d.stationId, d.printerIds]);
    expect(to('ayran', at({ bar: 'bahce' }))).toEqual([['bahce', ['p-bahce']]]);
    expect(to('kebap', at({ bar: 'bahce' }))).toEqual([['sicak', ['p-sicak']]]);
    // Yönlendirmesi olmayan ürünün varsayılan yeri de değişir.
    expect(to('yonsuz', at({ sicak: 'bahce' }))).toEqual([['bahce', ['p-bahce']]]);
    // İki yer birbirinin yerine geçebilir; zincirlenmez.
    expect(to('ayran', at({ bar: 'sicak', sicak: 'bar' }))).toEqual([['sicak', ['p-sicak']]]);
    // Arşivlenmiş ya da başka şubenin yeri seçiliyse ürün kaybolmaz, eski yerine gider.
    expect(to('ayran', at({ bar: 'yok' }))).toEqual([['bar', ['p-bar']]]);
    const both = [{ menuItemId: 'ayran', menuCategoryId: null, stationId: 'bar', printerId: null }, { menuItemId: 'ayran', menuCategoryId: null, stationId: 'bahce', printerId: null }];
    expect(to('ayran', at({ bar: 'bahce' }, { routes: both }))).toEqual([['bahce', ['p-bahce']]]);
    expect(to('ayran', at({ bar: 'bahce' }, { routes: [{ menuItemId: 'ayran', menuCategoryId: null, stationId: null, printerId: 'p-kasa' }] }))).toEqual([[null, ['p-kasa']]]);
  });

  it('bekleyen kartı marş, istasyon ve yazıcı kümesi belirler, menü bileşenleri ayrı kalır', () => {
    const a = { lineId: 'ilk', parentLineId: null };
    const b = { lineId: 'ikinci', parentLineId: null };
    const key = orderGroupKey(a, 'sıcak', ['a', 'b'], 3);
    expect(orderGroupKey(b, 'sıcak', ['b', 'a'], 3)).toBe(key);
    expect(orderGroupKey(b, 'sıcak', ['a'], 3)).not.toBe(key);
    expect(orderGroupKey(b, 'soğuk', ['a', 'b'], 3)).not.toBe(key);
    expect(orderGroupKey(b, 'sıcak', ['a', 'b'], 2)).not.toBe(key);
    expect(orderGroupKey({ ...a, parentLineId: 'menü' }, 'sıcak', [], 3))
      .not.toBe(orderGroupKey({ ...b, parentLineId: 'menü' }, 'sıcak', [], 3));
  });

  it('aynı istasyondaki başka yazıcıya doğrudan yönlendirilmiş ürünü sızdırmaz', () => {
    const c = ctx();
    c.printers.push({ id: 'ikinci', stationId: 'bar', kind: 'PRINTER' });
    c.routes.push({ menuItemId: 'ayran', menuCategoryId: null, stationId: null, printerId: 'ikinci' });
    expect(destinationsFor('ayran', c)[0].printerIds).toEqual(['ikinci']);
  });

  it('başka şubenin yazıcısı bu şubenin kategori yönlendirmesini bastırmaz', () => {
    const c = ctx();
    c.routes.push({ menuItemId: 'ayran', menuCategoryId: null, stationId: null, printerId: 'uzak' });
    expect(destinationsFor('ayran', c)).toEqual([{ key: 'station:bar', stationId: 'bar', printerIds: ['p-bar'] }]);
  });

  it('doğrudan yönlendirme kapalıyken istasyonsuz kasa yazıcısı içeceğin Bar kuralını engellemez', () => {
    const c = ctx();
    c.settings.useOwnPrinters = false;
    c.routes.push({ menuItemId: 'ayran', menuCategoryId: null, stationId: null, printerId: 'p-kasa' });
    expect(destinationsFor('ayran', c)).toEqual([{ key: 'station:bar', stationId: 'bar', printerIds: ['p-bar'] }]);
  });

  it('menü bileşeninin kendi marşı varsa üst satırın marşından önce gelir', () => {
    const lines = [
      line({ id: 'm', name: 'Menü', kind: 'SET', course: 1 }),
      line({ id: 'a', parentLineId: 'm', kind: 'COMPONENT', name: 'Başlangıç' }),
      line({ id: 'b', parentLineId: 'm', kind: 'COMPONENT', name: 'Ana yemek', course: 2 }),
    ];
    expect(kitchenUnits(lines, ['m'], ctx()).map(u => u.course)).toEqual([1, 2]);
  });

  it('kategori kuralı, üst kategoriden kalıtım ve varsayılan istasyon', () => {
    expect(destinationsFor('ayran', ctx())).toEqual([{ key: 'station:bar', stationId: 'bar', printerIds: ['p-bar'] }]);
    expect(destinationsFor('salata', ctx())).toEqual([{ key: 'station:soguk', stationId: 'soguk', printerIds: [] }]);
    // KDS ekranına iş basılmaz: istasyonun yazıcıları yalnız PRINTER.
    expect(destinationsFor('yonsuz', ctx())).toEqual([{ key: 'station:sicak', stationId: 'sicak', printerIds: ['p-sicak'] }]);
    // Varsayılan istasyon yoksa istasyonsuz.
    expect(destinationsFor('yonsuz', ctx({ stations: [{ id: 'bar', isDefault: false }] }))).toEqual([{ key: 'none', stationId: null, printerIds: [] }]);
  });

  it('ürünün kendi kuralı kategoriden önce gelir; iki hedef, her biri bir kez', () => {
    const c = ctx();
    c.routes.push({ menuItemId: 'kebap', menuCategoryId: null, stationId: 'bar', printerId: null }, { menuItemId: 'kebap', menuCategoryId: null, stationId: 'soguk', printerId: null }, { menuItemId: 'kebap', menuCategoryId: null, stationId: 'bar', printerId: null });
    expect(rulesFor('kebap', c)).toHaveLength(3);
    expect(destinationsFor('kebap', c).map((d) => d.key)).toEqual(['station:bar', 'station:soguk']);
  });

  it('ürünün kendi yazıcısı: açıkken doğrudan yazıcıya, kapalıyken yazıcının istasyonuna', () => {
    const c = ctx();
    c.routes.push({ menuItemId: 'kebap', menuCategoryId: null, stationId: null, printerId: 'p-kasa' }, { menuItemId: 'kebap', menuCategoryId: null, stationId: null, printerId: 'p-bar' });
    expect(destinationsFor('kebap', c)).toEqual([
      { key: 'none', stationId: null, printerIds: ['p-kasa'] },
      { key: 'station:bar', stationId: 'bar', printerIds: ['p-bar'] },
    ]);
    c.settings.useOwnPrinters = false;
    expect(destinationsFor('kebap', c)).toEqual([{ key: 'station:bar', stationId: 'bar', printerIds: ['p-bar'] }]);
  });

  it('tek satır fiş seçimi bileşenlerin istasyonunu ve marşını değiştirmez', () => {
    const lines = [
      line({ id: 'm', kind: 'SET', menuItemId: 'menu', name: 'Kebap Menü', quantity: 2, course: 2, note: 'acısız' }),
      line({ id: 'm1', parentLineId: 'm', kind: 'COMPONENT', menuItemId: 'kebap', name: 'Kebap', quantity: 2, sortOrder: 1 }),
      line({ id: 'm1o', parentLineId: 'm1', kind: 'OPTION', name: 'Az pişmiş', groupName: 'Pişirme', quantity: 2, sortOrder: 2 }),
      line({ id: 'm2', parentLineId: 'm', kind: 'COMPONENT', menuItemId: 'ayran', name: 'Ayran', quantity: 2, sortOrder: 3 }),
    ];
    const units = routeUnits(lines, ['m'], ctx());
    expect(units.map((u) => [u.lineId, u.parentLineId, u.name, u.quantity, u.course, u.note, u.destinations.map((d) => d.key)])).toEqual([
      ['m1', 'm', 'Kebap', 2, 2, 'acısız', ['station:sicak']],
      ['m2', 'm', 'Ayran', 2, 2, 'acısız', ['station:bar']],
    ]);
    expect(units[0].detail).toEqual([{ kind: 'SET', name: 'Kebap Menü' }, { kind: 'OPTION', name: 'Az pişmiş', group: 'Pişirme' }]);
    const single = routeUnits(lines, ['m'], { ...ctx(), settings: { ...ctx().settings, setMenuSingleLine: true } });
    expect(single).toEqual(units);
    const flagged = lines.map((l) => (l.id === 'm' ? { ...l, menuItemId: 'tekmenu' } : l));
    expect(routeUnits(flagged, ['m'], ctx())).toEqual(units);
    expect(kitchenUnits(lines, ['m'], { ...ctx(), settings: { ...ctx().settings, splitSetComponents: false } })).toHaveLength(1);
  });

  it('hedefe göre gruplama: her birim her hedefte bir kez, yazıcılar birleşir', () => {
    const c = ctx();
    c.routes.push({ menuItemId: 'kebap', menuCategoryId: null, stationId: 'sicak', printerId: null }, { menuItemId: 'kebap', menuCategoryId: null, stationId: 'bar', printerId: null });
    const lines = [line({ id: 'k', menuItemId: 'kebap', name: 'Kebap' }), line({ id: 'a', menuItemId: 'ayran', name: 'Ayran', sortOrder: 1 })];
    const groups = groupByDestination(routeUnits(lines, ['k', 'a'], c));
    expect(groups.map((g) => [g.destination.key, g.destination.printerIds, g.units.map((u) => u.lineId)])).toEqual([
      ['station:sicak', ['p-sicak'], ['k']],
      ['station:bar', ['p-bar'], ['k', 'a']],
    ]);
  });

  it('kategori adından istasyon önerisi', () => {
    expect(['Sıcak İçecekler', 'Kahveler', 'Tatlılar', 'Salatalar', 'Mezeler', 'Izgaralar'].map(suggestStation)).toEqual(['Bar', 'Bar', 'Tatlı', 'Soğuk', 'Soğuk', 'Sıcak']);
  });
});
