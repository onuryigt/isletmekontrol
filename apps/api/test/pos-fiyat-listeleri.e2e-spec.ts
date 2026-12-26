/** Adlı fiyat listeleri: bölüme ve şubeye bağlama, öncelik sırası, toplu doldurma ve yetki. */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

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
  const menu = async (channel = 'DINE_IN') => (await k.M().get('/pos/menu/terminal').query({ channel }).expect(200)).body;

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
    expect(await menu()).not.toHaveProperty('areaPrices');
    garden = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Bahçe' }).expect(201)).body;
    await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'bahçe' }).expect(409);
    garden = (await api().put(`/pos-admin/price-lists/${garden.id}/prices`).send({ prices: [{ target: item(k.items.cay), price: 3_000 }] }).expect(200)).body;
    expect(garden.prices).toEqual([{ target: item(k.items.cay), name: 'Çay', centerPrice: 2_000, price: 3_000 }]);
    expect((await priced(area['Bahçe'].table)).price).toBe(2_000);
    await api().put(`/pos-admin/price-lists/${garden.id}/links`).send({ branchIds: [], areaIds: [area['Bahçe'].id] }).expect(200);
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
    await api().put(`/pos-admin/price-lists/${coast.id}/links`).send({ branchIds: [k.A.branchId], areaIds: [area['Bahçe'].id] }).expect(200);
    expect((await priced(area['Bahçe'].table)).price).toBe(2_300);
    const lists = (await api().get('/pos-admin/price-lists').query({ businessId: k.A.businessId }).expect(200)).body.lists;
    expect(lists.find((l: any) => l.id === garden.id)).toMatchObject({ areaIds: [], branchIds: [], priceCount: 1 });
    // Silinen liste satışı bozmaz, alınmış adisyonun fiyatı değişmez.
    const kept = await priced(area['Bahçe'].table);
    await api().delete(`/pos-admin/price-lists/${coast.id}`).expect(200);
    expect((await priced(null)).price).toBe(2_000);
    expect(kept.ticket.lines[0].unitPrice).toBe(2_300);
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
});
