/**
 * Seçenek sınırı, şube fiyatı ve boy çarpanının sınır durumları: kapatılmış
 * şubenin fiyatı, aynı anda gelen değişiklikler ve kategoriden doldurulan grup.
 */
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
  beforeAll(async () => {
    k = await pos5Setup('Sınır Lokantası');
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
});
