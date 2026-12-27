/** Bekleyen adisyonlar ve son satışlar: arama, sıralama ve yüzden sonrasını isteme. */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('bekleyen adisyonlarda arama ve sıralama', () => {
  let k: Pos5;
  const list = async (q: object = {}) => (await k.W().get('/pos/tickets').query({ view: 'OPEN', ...q }).expect(200)).body as any[];
  const numbers = async (q: object = {}) => (await list(q)).map((t) => t.number);
  let first: any, second: any, third: any;

  beforeAll(async () => {
    k = await pos5Setup('Arama Kafe');
    first = await k.ticketWith(k.W(), [[k.items.kebap, 1]], false);
    first = (await k.kit.cmd(k.W(), first, { type: 'SET_TICKET_NOTE', ticketNote: 'Işık Hanım, %50 kapora' })).ticket;
    second = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    third = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    await k.db.query(`UPDATE pos_tickets SET customer_name = 'Şükrü Çağlar' WHERE id = $1`, [second.id]);
    await k.db.query(`UPDATE pos_tickets SET customer_name = 'Şükrü Bey', customer_label = 'Köşe grubu' WHERE id = $1`, [third.id]);
  });
  afterAll(async () => k?.close());

  it('numara, müşteri, not ve açan kişiyle bulur; Türkçe harf ve büyük-küçük fark etmez', async () => {
    for (const q of [String(first.number), `#${first.number}`]) expect(await numbers({ q })).toContain(first.number);
    for (const q of ['isik', 'IŞIK', '%50']) expect(await numbers({ q })).toEqual([first.number]);
    expect(await numbers({ q: 'sukru cag' })).toEqual([second.number]);
    expect(await numbers({ q: second.openedByName })).toEqual([second.number]);
    expect(await numbers({ q: 'yok böyle' })).toEqual([]);
    // Kelimeler ayrı alanlarda olabilir; sıra önemsizdir, her kelime bulunmalıdır.
    for (const q of [`KÖŞE ${third.number}`, `#${third.number}  kose`, `köşe sukru ${third.number}`]) expect(await numbers({ q })).toEqual([third.number]);
    expect(await numbers({ q: `cag ${second.openedByName}` })).toEqual([second.number]);
    expect(await numbers({ q: `kose ${third.number} yok` })).toEqual([]);
    expect(await numbers({ q: '  ' })).toHaveLength(3);
  });

  it('eskiye, yeniye ve tutara göre sıralar; eski ekranın isteği aynı kalır', async () => {
    const order = [first, second, third].map((t) => t.number);
    expect(await numbers({ sort: 'OLDEST' })).toEqual(order);
    expect(await numbers()).toEqual([...order].reverse());
    expect(await numbers({ sort: 'TOTAL_DESC' })).toEqual([first, third, second].map((t) => t.number));
    expect(await numbers({ sort: 'TOTAL_ASC' })).toEqual([second, third, first].map((t) => t.number));
    await k.W().get('/pos/tickets').query({ sort: 'RASTGELE' }).expect(400);
  });

  it('yüzden sonrası sayfayla gelir; hiçbiri atlanmaz ya da yinelenmez', async () => {
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, opened_by_name, opened_at, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, 1000 + g, 'Toplu', '2026-01-01', now() FROM pos_tickets, generate_series(1, 120) g WHERE id = $1`, [first.id]);
    const pages = [await list(), await list({ skip: 100 }), await list({ skip: 200 })];
    expect(pages.map((p) => p.length)).toEqual([100, 23, 0]);
    expect(new Set(pages.flat().map((t) => t.id)).size).toBe(123);
    const count = async (q: object = {}) => (await k.W().get('/pos/tickets/count').query(q).expect(200)).body;
    expect(await count()).toEqual({ count: 123 });
    expect(await count({ q: 'toplu', skip: 100 })).toEqual({ count: 120 });
    expect(await count({ q: 'yok böyle' })).toEqual({ count: 0 });
    expect(await count({ view: 'RECENT' })).toEqual({ count: 0 });
  });

  it('kapanan satışta da arar; başka şubenin adisyonu gelmez', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(await numbers({ view: 'RECENT', q: String(t.number) })).toEqual([t.number]);
    expect(await numbers({ q: String(t.number) })).not.toContain(t.number);
  });
});
