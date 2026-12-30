/** Adlı fiyat listeleri: bölüme ve şubeye bağlama, öncelik sırası, toplu doldurma ve yetki. */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

const ean13 = (head: string) => head + ((10 - ([...head].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10);

describe('fiyat listeleri', () => {
  let k: Pos5;
  const area: Record<string, { id: string; table: string }> = {};
  let garden: any;
  const api = () => k.kit.api(k.A);
  const item = (id: string) => `item:${id}`;
  const priced = async (tableId: string | null, menuItemId = k.items.cay) => {
    const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId } : {}) }).expect(200)).body;
    const t = (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId } as any)).ticket;
    const price = t.lines[0].unitPrice;
    return { price, ticket: t };
  };
  const linkArea = async (listId: string, areaId: string) => {
    await k.db.query('DELETE FROM pos_price_list_links WHERE area_id = $1', [areaId]);
    await k.db.query('INSERT INTO pos_price_list_links (id, account_id, list_id, branch_id, area_id) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), k.A.accountId, listId, k.A.branchId, areaId]);
  };
  const menu = async (channel = 'DINE_IN') => (await k.M().get('/pos/menu/terminal').query({ channel, areaPrices: '1', typePrices: '1' }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Fiyat Kafe');
    await k.putSettings({ tableSales: true, multiTicket: true });
    for (const name of ['Salon', 'Bahçe']) {
      const a = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name }).expect(201)).body;
      area[name] = { id: a.id, table: (await api().post(`/pos/areas/${a.id}/tables`).send({ count: 1 }).expect(201)).body.tables[0].id };
    }
  });
  afterAll(async () => k?.close());

  it('bölüme bağlı liste yalnız o bölümün masasında geçer; satış paketi aynı fiyatı taşır', async () => {
    garden = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Bahçe' }).expect(201)).body;
    await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'bahçe' }).expect(409);
    garden = (await api().put(`/pos-admin/price-lists/${garden.id}/prices`).send({ prices: [{ target: item(k.items.cay), price: 3_000 }] }).expect(200)).body;
    expect(garden.prices).toEqual([{ target: item(k.items.cay), name: 'Çay', centerPrice: 2_000, price: 3_000 }]);
    expect((await priced(area['Bahçe'].table)).price).toBe(2_000);
    // Bölüm fiyatını göstermeyen kasa varken bağ kurulmaz; kasa bildirince kurulur.
    const link = (status: number) => api().put(`/pos-admin/price-lists/${garden.id}/links`).send({ branchIds: [], areaIds: [area['Bahçe'].id] }).expect(status);
    await k.M().get('/pos/menu/terminal').expect(200);
    expect((await link(409)).body).toMatchObject({ code: 'POS_AREA_PRICES_NOT_READY', terminals: ['Kasa'] });
    expect(await menu()).not.toHaveProperty('areaPrices');
    expect((await link(200)).body.areaIds).toEqual([area['Bahçe'].id]);
    expect((await priced(area['Bahçe'].table)).price).toBe(3_000);
    expect((await priced(area['Salon'].table)).price).toBe(2_000);
    expect((await priced(null)).price).toBe(2_000);
    // Listede olmayan ürün bugünkü fiyatıyla satılır.
    expect((await priced(area['Bahçe'].table, k.items.kebap)).price).toBe(30_000);
    const pack = await menu();
    expect(pack.areaPrices).toEqual([{ name: 'Bahçe', areaIds: [area['Bahçe'].id], prices: [{ target: item(k.items.cay), price: 3_000 }] }]);
    expect(pack.items.find((i: any) => i.id === k.items.cay).price).toBe(2_000);
  });

  it('şube listesi tabandır: kanal fiyatı onu, bölüm listesi ikisini de geçer', async () => {
    const coast = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Sahil', copyFromId: garden.id }).expect(201)).body;
    expect(coast.prices[0].price).toBe(3_000);
    const filled = (await api().post(`/pos-admin/price-lists/${coast.id}/fill`).send({ from: 'CENTER', percentBp: 1_250, roundTo: 100 }).expect(200)).body;
    expect(filled.prices.find((p: any) => p.target === item(k.items.cay)).price).toBe(2_300);
    expect(filled.prices.find((p: any) => p.target === item(k.items.kebap)).price).toBe(33_800);
    await api().put(`/pos-admin/price-lists/${coast.id}/links`).send({ branchIds: [k.A.branchId], areaIds: [] }).expect(200);
    expect((await priced(null)).price).toBe(2_300);
    expect((await priced(area['Salon'].table)).price).toBe(2_300);
    expect((await priced(area['Bahçe'].table)).price).toBe(3_000);
    expect((await menu()).items.find((i: any) => i.id === k.items.cay).price).toBe(2_300);
    await k.db.query("INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES ($1, $2, $3, 'DINE_IN', $4, 2100)", [randomUUID(), k.A.accountId, k.A.branchId, item(k.items.cay)]);
    expect((await priced(area['Salon'].table)).price).toBe(2_100);
    expect((await priced(area['Bahçe'].table)).price).toBe(3_000);
    // Yer başka listeye bağlanınca ilkinden çıkar.
    await linkArea(coast.id, area['Bahçe'].id);
    expect((await priced(area['Bahçe'].table)).price).toBe(2_300);
    const lists = (await api().get('/pos-admin/price-lists').query({ businessId: k.A.businessId }).expect(200)).body.lists;
    expect(lists.find((l: any) => l.id === garden.id)).toMatchObject({ areaIds: [], branchIds: [], priceCount: 1 });
    // Silinen liste satışı bozmaz, alınmış adisyonun fiyatı değişmez.
    const kept = await priced(area['Bahçe'].table);
    await api().delete(`/pos-admin/price-lists/${coast.id}`).expect(200);
    expect((await priced(null)).price).toBe(2_000);
    expect(kept.ticket.lines[0].unitPrice).toBe(2_300);
  });

  it('şubeye bağlı liste etiketli ürüne, terazi dosyasına ve şube kopyasına da geçer', async () => {
    const kg = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Peynir', price: 20_000, taxRateBp: 1000, saleUnit: 'KG', code: '12345' }).expect(201)).body.id;
    const list = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Şube' }).expect(201)).body;
    const links = (body: object, status = 200) => api().put(`/pos-admin/price-lists/${list.id}/links`).send(body).expect(status);
    await api().put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices: [{ target: item(kg), price: 25_000 }] }).expect(200);
    await links({ branchIds: [k.A.branchId], areaIds: [] });
    await linkArea(list.id, area['Bahçe'].id);
    // Etikette 100,00 yazan ürün 100,00 tutar.
    const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body;
    const line = (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', barcode: ean13('281234510000') } as any)).ticket.lines[0];
    expect([line.quantity, line.unitPrice, line.total]).toEqual([0.4, 25_000, 10_000]);
    const scale = (await api().get('/pos/menu/scale-export').query({ branchId: k.A.branchId, format: 'json' }).expect(200)).body;
    expect(scale.items).toEqual([expect.objectContaining({ itemId: kg, pricePerKg: 25_000 })]);
    // Ürünün kopyası listedeki fiyatı da alır.
    const copy = (await api().post(`/pos/menu/items/${kg}/copy`).send({}).expect(201)).body;
    expect((await api().get(`/pos-admin/price-lists/${list.id}`).expect(200)).body.prices.find((p: any) => p.target === item(copy.id)).price).toBe(25_000);

    const linked = async (branchId: string) => (await k.db.query('SELECT a.name FROM pos_price_list_links l LEFT JOIN pos_areas a ON a.id = l.area_id WHERE l.branch_id = $1 ORDER BY a.name NULLS FIRST', [branchId])).rows.map((r) => r.name);
    const branch = (await api().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Moda', city: 'İstanbul', district: 'Kadıköy' }).expect(201)).body;
    expect(branch.copied.priceLists).toBe(2);
    expect(await linked(branch.branch.id)).toEqual([null, 'Bahçe']);
    const onlyPrices = (await api().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Bebek', city: 'İstanbul', district: 'Beşiktaş', parts: ['PRICES'] }).expect(201)).body;
    expect(await linked(onlyPrices.branch.id)).toEqual([null]);

    // Arşivdeki bölüm yanıtta yoktur ama bağı kalır; geri gelince fiyatı aynıdır.
    await k.db.query('UPDATE pos_areas SET archived_at = now() WHERE id = $1', [area['Bahçe'].id]);
    const seen = (await api().get(`/pos-admin/price-lists/${list.id}`).expect(200)).body;
    expect(seen.areaIds).not.toContain(area['Bahçe'].id);
    await links({ branchIds: seen.branchIds, areaIds: seen.areaIds });
    await k.db.query('UPDATE pos_areas SET archived_at = NULL WHERE id = $1', [area['Bahçe'].id]);
    expect(await linked(k.A.branchId)).toEqual([null, 'Bahçe']);
    await api().delete(`/pos-admin/price-lists/${list.id}`).expect(200);
  });

  it('bağdan sonra eklenen eski ekranlı kasa ayrı fiyatlı yerde satamaz, ekranını yenilemesi istenir; kesintideki satış yazılır', async () => {
    await linkArea(garden.id, area['Bahçe'].id);
    const { deviceToken } = await k.kit.pairedTerminal(k.A, k.A.branchId, 'Eski kasa');
    const old = k.kit.terminal(deviceToken, await k.kit.login(deviceToken, k.manager.membershipId, '8642'));
    await old.get('/pos/menu/terminal').expect(200);
    const open = async (tableId?: string) => (await old.post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId } : {}) }).expect(200)).body.ticket;
    const add = (t: any, body: object = {}) => old.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: k.items.cay, ...body });
    const t = await open(area['Bahçe'].table);
    expect((await add(t).expect(409)).body.code).toBe('POS_SCREEN_OUTDATED');
    const offline = (await add(t, { offline: true, clientAt: new Date().toISOString() }).expect(200)).body.ticket;
    expect(offline.lines[0].unitPrice).toBe(3_000);
    await add(await open()).expect(200);
    await old.get('/pos/menu/terminal').query({ areaPrices: '1' }).expect(200);
    await add(offline).expect(200);
    await k.db.query('UPDATE pos_terminals SET revoked_at = now() WHERE name = $1', ['Eski kasa']);
  });

  it('işletmenin kendi satış kanalı: sipariş türüne bağlı liste o türdeki adisyonda geçer, her şeyin önündedir', async () => {
    const own = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Wolt' }).expect(201)).body;
    expect(own.orderTypes).toEqual([]);
    await api().put(`/pos-admin/price-lists/${own.id}/prices`).send({ prices: [{ target: item(k.items.cay), price: 4_000 }] }).expect(200);
    const link = (body: object, status = 200, id = own.id) => api().put(`/pos-admin/price-lists/${id}/links`).send({ branchIds: [], areaIds: [], ...body }).expect(status);
    await link({ orderTypes: ['Wolt'] }, 400);
    await k.putSettings({ tableSales: true, multiTicket: true, orderTypes: ['Wolt', 'Servis aracı'] });
    await k.M().get('/pos/menu/terminal').query({ areaPrices: '1' }).expect(200);
    expect((await link({ orderTypes: ['Wolt'] }, 409)).body).toMatchObject({ code: 'POS_TYPE_PRICES_NOT_READY', terminals: ['Kasa'] });
    expect(await menu()).not.toHaveProperty('typePrices');
    expect((await link({ orderTypes: ['wolt'] })).body.orderTypes).toEqual(['Wolt']);
    // Eski panel alanı göndermez: bağ olduğu gibi kalır.
    expect((await link({})).body.orderTypes).toEqual(['Wolt']);
    expect((await menu()).typePrices).toEqual([{ name: 'Wolt', orderTypes: ['Wolt'], prices: [{ target: item(k.items.cay), price: 4_000 }] }]);

    const typed = async (body: object) => {
      const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body }).expect(200)).body;
      return (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    };
    let t = await typed({ typeName: 'Wolt' });
    expect(t.lines[0].unitPrice).toBe(4_000);
    expect((await typed({ typeName: 'Wolt', tableId: area['Bahçe'].table })).lines[0].unitPrice).toBe(4_000);
    expect((await typed({ typeName: 'Servis aracı' })).lines[0].unitPrice).toBe(2_000);
    // Tür sonradan değişince eklenmiş kalemin fiyatı aynı kalır, yenisi yeni türün fiyatıyla girer.
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_INFO', typeName: null } as any)).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    expect(t.total).toBe(6_000);

    // Tür tek listeye bağlıdır; başka listeye bağlanınca ilkinden çıkar.
    const second = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Araç' }).expect(201)).body;
    await link({ orderTypes: ['Wolt', 'Servis aracı'] }, 200, second.id);
    const lists = (await api().get('/pos-admin/price-lists').query({ businessId: k.A.businessId }).expect(200)).body.lists;
    expect(lists.find((l: any) => l.id === own.id).orderTypes).toEqual([]);
    expect((await typed({ typeName: 'Wolt' })).lines[0].unitPrice).toBe(2_000);
    for (const l of [own, second]) await api().delete(`/pos-admin/price-lists/${l.id}`).expect(200);
  });

  it('mutfağa giden kalem başka bölüme taşınıp adedi artınca fiyatını korur', async () => {
    await linkArea(garden.id, area['Bahçe'].id);
    let { ticket: t } = await priced(area['Bahçe'].table);
    t = (await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    expect(t.lines[0].sent).toBe(true);
    t = (await k.kit.cmd(k.M(), t, { type: 'MOVE_TABLE', tableId: area['Salon'].table } as any)).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'UPDATE_LINE', lineId: t.lines[0].id, quantity: 2 } as any)).ticket;
    expect([t.lines[0].quantity, t.lines[0].unitPrice, t.total]).toEqual([2, 3_000, 6_000]);
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay } as any)).ticket;
    // Yeni ürün salonun fiyatıyla girer (yukarıda yazılan kanal fiyatı 21,00).
    expect(t.total).toBe(8_100);
  });

  it('taslak kalemde yalnız not ya da adet değişince fiyat aynı kalır', async () => {
    let { ticket: t } = await priced(area['Bahçe'].table);
    t = (await k.kit.cmd(k.M(), t, { type: 'MOVE_TABLE', tableId: area['Salon'].table } as any)).ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'UPDATE_LINE', lineId: t.lines[0].id, note: 'Açık' } as any)).ticket;
    expect(t.lines[0]).toMatchObject({ note: 'Açık', unitPrice: 3_000, sent: false });
    // Satış ekranı seçimi değişmese de gönderir.
    t = (await k.kit.cmd(k.M(), t, { type: 'UPDATE_LINE', lineId: t.lines[0].id, quantity: 2, options: [], note: 'Koyu' } as any)).ticket;
    expect(t.lines[0]).toMatchObject({ note: 'Koyu', quantity: 2, unitPrice: 3_000, total: 6_000 });
  });

  it('aynı zam iki kez gönderilince katlanmaz; ek ücretli seçenek eksi yazılamaz', async () => {
    const list = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Zam', copyFromId: garden.id }).expect(201)).body;
    const fill = (body: object, status: number) => api().post(`/pos-admin/price-lists/${list.id}/fill`).send({ from: 'LIST', percentBp: 1_000, ...body }).expect(status);
    await fill({}, 400);
    const once = (await fill({ expectedUpdatedAt: list.updatedAt }, 200)).body;
    expect(once.prices.find((p: any) => p.target === item(k.items.cay)).price).toBe(3_300);
    expect((await fill({ expectedUpdatedAt: list.updatedAt }, 409)).body.code).toBe('POS_PRICE_LIST_CHANGED');
    const options = async (kind: string) => (await api().post('/pos/option-groups').send({ businessId: k.A.businessId, name: kind, kind, minSelect: kind === 'PORTION' ? 1 : 0, maxSelect: 1, options: [{ name: `${kind} A`, priceDelta: 100 }] }).expect(201)).body.id;
    for (const [kind, status] of [['OPTION', 400], ['PORTION', 200]] as const) {
      const groupId = await options(kind);
      const optionId = (await k.db.query('SELECT id FROM pos_options WHERE group_id = $1', [groupId])).rows[0].id;
      await api().put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices: [{ target: `option:${optionId}`, price: -50 }] }).expect(status);
    }
    await api().delete(`/pos-admin/price-lists/${list.id}`).expect(200);
  });

  it('okunan fiyat bu arada değiştiyse yazılmaz; hiçbir satır işlenmez ve güncel fiyat döner', async () => {
    const list = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Yarış' }).expect(201)).body;
    expect(list.acceptsWas).toBe(true);
    const put = (prices: object[], status = 200) => api().put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices }).expect(status);
    const [cay, kebap] = [item(k.items.cay), item(k.items.kebap)];
    // İkisi de listeyi boş gördü: yalnız biri yazar.
    const both = await Promise.all([2_100, 2_200].map((price) => api().put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices: [{ target: cay, price, was: null }] })));
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    const now = (await api().get(`/pos-admin/price-lists/${list.id}`).expect(200)).body.prices[0].price;
    const stale = (await put([{ target: kebap, price: 31_000, was: null }, { target: cay, price: 2_500, was: 9 }], 409)).body;
    expect(stale).toMatchObject({ code: 'POS_PRICE_LIST_STALE', prices: [{ target: cay, price: now }] });
    expect((await api().get(`/pos-admin/price-lists/${list.id}`).expect(200)).body.prices).toHaveLength(1);
    expect((await put([{ target: kebap, price: 31_000, was: null }, { target: cay, price: null, was: now }])).body.prices.map((p: any) => p.target)).toEqual([kebap]);
    // `was` göndermeyen eski ekran eskisi gibi yazar.
    await put([{ target: kebap, price: 32_000 }]);
    await put([{ target: kebap, price: 1, was: 'x' }], 400);
    await api().delete(`/pos-admin/price-lists/${list.id}`);
  });

  it('yabancı ürün, bölüm ve hesap geri çevrilir', async () => {
    const put = (path: string, body: object, status: number) => api().put(`/pos-admin/price-lists/${garden.id}/${path}`).send(body).expect(status);
    await put('prices', { prices: [{ target: item(randomUUID()), price: 1 }] }, 400);
    await put('prices', { prices: [{ target: item(k.items.cay), price: -1 }] }, 400);
    await put('prices', { prices: [{ target: 'x', price: 1 }] }, 400);
    await put('links', { branchIds: [randomUUID()], areaIds: [] }, 400);
    await api().post(`/pos-admin/price-lists/${garden.id}/fill`).send({ from: 'CENTER' }).expect(400);
    await api().post(`/pos-admin/price-lists/${garden.id}/fill`).send({ from: 'CENTER', amount: -5_000 }).expect(400);
    await put('prices', { prices: [{ target: item(k.items.cay), price: null }] }, 200);
    const other = await signup(k.app, 'Öteki Kafe');
    await k.kit.api(other, other).put('/modules/POS').send({ enabled: true }).expect(200);
    await k.kit.api(other, other).get(`/pos-admin/price-lists/${garden.id}`).expect(404);
    await k.kit.api(other, other).delete(`/pos-admin/price-lists/${garden.id}`).expect(404);
  });

  it('bölüm fiyatı geçerken 1,5 porsiyon o fiyattan hesaplanır; paket ürün fiyatının farkını ve çarpanı taşır', async () => {
    const boy = (await api().post('/pos/option-groups').send({ businessId: k.A.businessId, name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Tek', isDefault: true }, { name: '1,5', multiplier: 1.5, priceDelta: 100 }] }).expect(201)).body.id;
    const optionId = (await k.db.query("SELECT id FROM pos_options WHERE group_id = $1 AND name = '1,5'", [boy])).rows[0].id;
    const kebap = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Döner', price: 30_001, taxRateBp: 1000 }).expect(201)).body.id;
    await api().put(`/pos/menu/items/${kebap}/option-groups`).send({ groupIds: [boy] }).expect(200);
    const list = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Teras' }).expect(201)).body;
    const prices = (rows: object[]) => api().put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices: rows }).expect(200);
    await prices([{ target: item(kebap), price: 40_001 }]);
    await linkArea(list.id, area['Bahçe'].id);
    const sold = async (tableId: string) => {
      const { ticket } = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId }).expect(200)).body;
      return (await k.kit.cmd(k.M(), ticket, { type: 'ADD_ITEM', menuItemId: kebap, options: [{ optionId }] } as any)).ticket.lines[0].unitPrice;
    };
    expect(await sold(area['Salon'].table)).toBe(45_002 + 100);
    expect(await sold(area['Bahçe'].table)).toBe(60_002 + 100);
    const pack = await menu();
    const sent = pack.items.find((i: any) => i.id === kebap);
    expect(pack.optionGroups.find((g: any) => g.id === sent.groupIds[0]).options.find((o: any) => o.id === optionId)).toMatchObject({ priceDelta: 15_101, multiplier: 1.5 });
    // Listede seçeneğin kendi fiyatı varsa çarpanın üstüne o eklenir.
    await prices([{ target: `option:${optionId}`, price: 500 }]);
    expect(await sold(area['Bahçe'].table)).toBe(60_002 + 500);
  });
});
