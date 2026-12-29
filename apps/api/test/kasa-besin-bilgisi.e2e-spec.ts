/** Kasa menüsü: ürünün alerjen ve kalori bilgisi, değişince yenilenen önbellek etiketiyle. */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kasa menüsünde alerjen ve kalori', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Besin Kafe'); });
  afterAll(async () => k?.close());

  it('girilen bilgi gelir, girilmemişi boş görünür; değişince eski paket geçerli sayılmaz', async () => {
    const edit = (body: object) => k.kit.api(k.A).patch(`/pos/menu/items/${k.items.cay}`).send(body).expect(200);
    const read = (etag?: string, status = 200) => { const r = k.W().get('/pos/menu/terminal'); if (etag) void r.set('If-None-Match', etag); return r.expect(status); };
    const food = (res: any, id: string) => { const { allergens, calories } = res.body.items.find((i: any) => i.id === id); return { allergens, calories }; };
    const empty = await read();
    expect(food(empty, k.items.cay)).toEqual({ allergens: [], calories: null });
    await edit({ allergens: ['MILK', 'GLUTEN'], calories: 0 });
    const filled = await read(empty.headers.etag);
    expect(food(filled, k.items.cay)).toEqual({ allergens: ['GLUTEN', 'MILK'], calories: 0 });
    expect(food(filled, k.items.tatli)).toEqual({ allergens: [], calories: null });
    await read(filled.headers.etag, 304);
    await edit({ allergens: [], calories: 120 });
    expect(food(await read(filled.headers.etag), k.items.cay)).toEqual({ allergens: [], calories: 120 });
  });
});
