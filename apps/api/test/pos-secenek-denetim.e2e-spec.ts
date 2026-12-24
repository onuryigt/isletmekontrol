/**
 * Seçenek sınırı, şube fiyatı ve boy çarpanının sınır durumları: kapatılmış
 * şubenin fiyatı, aynı anda gelen değişiklikler, reçetenin satış fiyatı,
 * ürün sayımının satış karşılaştırması ve kategoriden doldurulan grup.
 */
import { randomUUID } from 'node:crypto';

import { CountsService } from '../src/counts/counts.service';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240_000);

describe('Seçenek ayarlarının sınır durumları', () => {
  let k: Pos5;
  const api = () => k.kit.api(k.A);
  const q = () => ({ businessId: k.A.businessId });
  const post = (url: string, body: object, status = 201) => api().post(url).send({ ...q(), ...body }).expect(status).then((r) => r.body);
  const group = async (id: string) => (await api().get('/pos/option-groups').query(q()).expect(200)).body.groups.find((g: any) => g.id === id);
  const sizes = async (name: string, options: object[]) => {
    const id = (await post('/pos/option-groups', { name, kind: 'PORTION', minSelect: 1, maxSelect: 1, options })).id as string;
    return { id, options: (await group(id)).options.map((o: any) => o.id) as string[] };
  };
  const sell = async (menuItemId: string, optionId: string) => {
    let t = (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId, options: [{ optionId }] })).ticket;
    return (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Sınır Lokantası', ['STOCK', 'SALES']);
  });
  afterAll(() => k?.close());

  it('kapatılmış şubenin eksi fiyatı grubun türünü değiştirmeyi engellemez ve eksi kalmaz', async () => {
    const branch = (await post('/branches', { name: 'Kapanan' })).id;
    const g = await sizes('Boy', [{ name: 'Küçük' }, { name: 'Orta', isDefault: true }]);
    await api().put(`/pos/option-groups/${g.id}/branches/${branch}/prices`).send({ prices: [{ optionId: g.options[0], priceDelta: -500 }] }).expect(200);
    await api().patch(`/pos/option-groups/${g.id}`).send({ kind: 'OPTION' }).expect(400);
    await k.db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [branch]);
    await api().patch(`/pos/option-groups/${g.id}`).send({ kind: 'OPTION' }).expect(200);
    const left = (await k.db.query('SELECT price_delta FROM pos_option_prices WHERE option_id = ANY($1)', [g.options])).rows;
    expect(left).toEqual([]);
  });

  it('tür değişirken yazılan şube fiyatı seçenekte eksi kalmaz', async () => {
    for (let i = 0; i < 12; i++) {
      const g = await sizes(`Yarış ${i}`, [{ name: 'Küçük' }, { name: 'Orta', isDefault: true }]);
      await Promise.all([
        api().patch(`/pos/option-groups/${g.id}`).send({ kind: 'OPTION' }),
        api().put(`/pos/option-groups/${g.id}/branches/${k.A.branchId}/prices`).send({ prices: [{ optionId: g.options[0], priceDelta: -500 }] }),
      ]);
      const now = await group(g.id);
      if (now.kind === 'OPTION') expect(now.options[0].branchPrices).toEqual([]);
    }
  });

  it('grup düzenlenirken yazılan ürün sınırı ürünü satılamaz bırakmaz', async () => {
    for (let i = 0; i < 12; i++) {
      const id = (await post('/pos/option-groups', { name: `Sos ${i}`, minSelect: 0, maxSelect: 3, options: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] })).id;
      await Promise.all([
        api().patch(`/pos/option-groups/${id}`).send({ minSelect: 2 }),
        api().put(`/pos/menu/items/${k.items.cay}/option-groups`).send({ groupIds: [id], limits: [{ groupId: id, maxSelect: 1 }] }),
      ]);
      const now = await group(id);
      const own = now.items[0]?.maxSelect ?? now.maxSelect;
      expect(now.minSelect).toBeLessThanOrEqual(own);
    }
    await api().put(`/pos/menu/items/${k.items.cay}/option-groups`).send({ groupIds: [] }).expect(200);
  });

  it('kategoriden doldurulan seçenek grubunda da çarpan yazılamaz', async () => {
    const cat = (await post('/pos/menu/categories', { name: 'İçecek' })).id;
    await post('/pos/menu/items', { name: 'Limonata', price: 5_000, taxRateBp: 1000, menuCategoryId: cat });
    const id = (await post('/pos/option-groups', { name: 'İçecek seçimi', sourceCategoryId: cat, options: [] })).id;
    const o = (await group(id)).options[0];
    await api().patch(`/pos/option-groups/${id}`).send({ options: [{ id: o.id, name: o.name, multiplier: 2 }] }).expect(400);
    await api().patch(`/pos/option-groups/${id}`).send({ options: [{ id: o.id, name: o.name, taxRateBp: 2000 }] }).expect(200);
  });

  it('son satış 1,5 porsiyonsa reçetenin satış fiyatı ve kâr oranı bir porsiyona göredir', async () => {
    const g = await sizes('Porsiyon', [{ name: 'Tek', isDefault: true }, { name: '1,5', multiplier: 1.5 }]);
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [g.id] }).expect(200);
    const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const cat = (await post('/stock/categories', { name: 'Hammadde' })).id;
    const et = (await post('/stock/products', { categoryId: cat, name: 'Et', unitId: adet, type: 'RAW' })).id;
    const productKey = (await api().get('/pos/menu').query(q()).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    const recipe = (await post('/stock/recipes', { kind: 'MENU', productKey, name: 'Kebap', lines: [{ productId: et, quantity: 2, unitId: adet }] })).id;
    await sell(k.items.kebap, g.options[1]);
    expect((await api().get(`/stock/recipes/${recipe}`).expect(200)).body.effectiveSalePrice).toBe(30_000);
    const row = (await api().get('/stock/recipes').query({ ...q(), kind: 'MENU' }).expect(200)).body.items.find((r: any) => r.recipeId === recipe);
    expect(row.salePrice).toBe(30_000);
  });

  it('ürün sayımında 1,5 porsiyon satış 1,5 adet beklenir', async () => {
    const g = await sizes('Dilim', [{ name: 'Tek', isDefault: true }, { name: '1,5', multiplier: 1.5 }]);
    const borek = (await post('/pos/menu/items', { name: 'Börek', code: 'BRK-1', price: 10_000, taxRateBp: 1000 })).id;
    await api().put(`/pos/menu/items/${borek}/option-groups`).send({ groupIds: [g.id] }).expect(200);
    const template = await post('/counts/templates', { name: 'Vitrin', items: [{ kind: 'ITEM', name: 'Börek', unit: 'dilim', expectation: 'SALES', productMatch: ['BRK-1'], tolerance: 0 }] });
    const count = (counted: number) => api().post('/counts').send({ templateId: template.id, branchId: k.A.branchId, entries: [{ itemId: template.items[0].id, counted }] }).expect(201);
    const service = k.app.get(CountsService);
    service.now = () => new Date(Date.now() - 24 * 3600_000);
    await count(10);
    await sell(borek, g.options[1]);
    await sell(borek, g.options[0]);
    service.now = () => new Date(Date.now() + 1_000);
    const id = (await count(7.5)).body.id;
    expect((await api().get(`/counts/${id}`).expect(200)).body.entries[0]).toMatchObject({ expected: 7.5, difference: 0, flagged: false, sales: { value: 2.5 } });
  });
});
