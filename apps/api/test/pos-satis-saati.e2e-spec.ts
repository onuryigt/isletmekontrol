/**
 * Üründe satış saati: aralık dışında kasada eklenmez ve adedi artmaz; zayi girilebilir;
 * boş kısıt bugünkü gibidir. Saat, testin koştuğu ana göre kurulur.
 */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('ürün satış saati', () => {
  let k: Pos5;
  const hm = (offsetMin: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + offsetMin * 60_000));
  const closed = () => ({ from: hm(120), to: hm(180) });
  const open = () => ({ from: hm(-60), to: hm(60) });
  const setWindow = (saleWindow: unknown, status = 200) => k.kit.api(k.A).patch(`/pos/menu/items/${k.items.cay}`).send({ saleWindow }).expect(status);
  const add = (t: any, status = 200) => k.kit.cmd(k.W(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 }, status);
  const fresh = async () => (await k.W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;

  beforeAll(async () => { k = await pos5Setup('Satış Saati Kafe'); });
  afterAll(async () => k?.close());

  it('saati dolan ürün eklenmez, açık adisyondaki adedi artmaz ama azalır; kasa paketi saati taşır', async () => {
    await setWindow(open());
    let t = (await add(await fresh())).ticket;
    const w = closed();
    await setWindow(w);
    const refused = await add(t, 400);
    expect(refused).toMatchObject({ code: 'POS_ITEM_HOURS', saleWindow: { ...w, days: [] } });
    expect(refused.message).toContain(`${w.from}–${w.to}`);
    const lineId = t.lines[0].id;
    expect((await k.kit.cmd(k.W(), t, { type: 'SET_QUANTITY', lineId, quantity: 2 }, 400)).code).toBe('POS_ITEM_HOURS');
    t = (await k.kit.cmd(k.W(), t, { type: 'REMOVE_LINE', lineId })).ticket;
    expect(t.lines).toEqual([]);

    const items = (await k.W().get('/pos/menu/terminal').expect(200)).body.items;
    expect(items.find((i: any) => i.id === k.items.cay).saleWindow).toEqual({ ...w, days: [] });
    expect(items.find((i: any) => i.id === k.items.kebap)).not.toHaveProperty('saleWindow');
    await k.M().post('/pos/waste').send({ clientOpId: randomUUID(), items: [{ menuItemId: k.items.cay, quantity: 1 }], reason: 'Bozulma' }).expect(200);
  });

  it('gün kısıtı, kaldırma ve geçersiz değer', async () => {
    const weekday = ((new Date(Date.now() + 3 * 3600_000).getUTCDay() + 6) % 7) + 1;
    await setWindow({ days: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== weekday) });
    expect((await add(await fresh(), 400)).code).toBe('POS_ITEM_HOURS');
    for (const bad of [{ from: '25:00', to: '10:00' }, { from: '10:00' }, {}, { days: [8] }, { days: [1, 1] }]) await setWindow(bad, 400);
    await setWindow(null);
    await add(await fresh());
  });
});
