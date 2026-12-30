/** Ürün formunda "yanında öner": son 90 günün adisyonlarında ürünle en çok birlikte satılanlar. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120_000);

describe('birlikte satılan ürünler', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  const id: Record<string, string> = {};
  let no = 9000;
  const read = async (item = id.burger) => (await a.api.get(`/pos/menu/items/${item}/bought-together`).expect(200)).body;

  /** Kapanmış (ya da verilen durumda) adisyon; kalem yanında `{ removed, child }` verilebilir. */
  async function ticket(items: (string | { item: string; removed?: boolean; parent?: boolean })[], over: { status?: string; daysAgo?: number; branchId?: string } = {}) {
    const ticketId = randomUUID(), at = new Date(Date.now() - (over.daysAgo ?? 1) * 86_400_000);
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_at, opened_by_name, closed_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6::"PosTicketStatus",$7,'Kasa',$7,now())`,
      [ticketId, a.owner.accountId, a.businessId, over.branchId ?? a.branchId, no++, over.status ?? 'PAID', at]);
    let first: string | null = null;
    for (const raw of items) {
      const l = typeof raw === 'string' ? { item: raw } : raw, lineId = randomUUID();
      await db.query(`INSERT INTO pos_ticket_lines (id, account_id, ticket_id, menu_item_id, name, product_key, tax_rate_bp, unit_price, quantity, total, added_by_name, removed_at, parent_line_id, created_at, updated_at) VALUES ($1,$2,$3,$4,'x','x',1000,1000,1,1000,'Kasa',$5,$6,$7,now())`,
        [lineId, a.owner.accountId, ticketId, l.item, 'removed' in l && l.removed ? at : null, 'parent' in l && l.parent ? first : null, at]);
      first ??= lineId;
    }
  }
  const times = async (n: number, ...x: Parameters<typeof ticket>) => { for (let i = 0; i < n; i++) await ticket(...x); };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Birlikte A');
    b = await deliveryKit(app, 'Birlikte B');
    const cat = (await a.api.post('/pos/menu/categories').send({ businessId: a.businessId, name: 'Menü' }).expect(201)).body.id;
    for (const [key, name, extra] of [['burger', 'Burger'], ['cola', 'Kola'], ['fries', 'Patates'], ['tea', 'Çay'], ['old', 'Eski tatlı'], ['open', 'Açık fiyatlı', { openPrice: true }], ['lone', 'Yalnız']] as const)
      id[key] = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price: 1000, taxRateBp: 1000, menuCategoryId: cat, ...(extra ?? {}) }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('satış yokken boş döner', async () => {
    expect(await read()).toEqual({ days: 90, tickets: 0, items: [] });
  });

  it('oran adisyon sayısıyladır; çok satılan önce gelir, üçten az görülen yazılmaz', async () => {
    await times(4, [id.burger, id.cola, id.cola, id.fries]);
    await times(2, [id.burger, id.cola, id.tea]);
    await times(2, [id.burger]);
    await times(5, [id.cola, id.fries]);
    expect(await read()).toEqual({ days: 90, tickets: 8, items: [{ itemId: id.cola, tickets: 6, shareBp: 7500 }, { itemId: id.fries, tickets: 4, shareBp: 5000 }] });
    expect(await read(id.lone)).toEqual({ days: 90, tickets: 0, items: [] });
  });

  it('iptal, silinen kalem, menü bileşeni, eski satış, arşivdeki ve açık fiyatlı ürün sayılmaz', async () => {
    const before = await read();
    await times(3, [id.burger, id.tea], { status: 'CANCELLED' });
    await times(3, [id.burger, id.tea], { daysAgo: 91 });
    await times(3, [id.burger, { item: id.tea, removed: true }, { item: id.fries, parent: true }, id.old, id.open]);
    await a.api.post('/pos/menu/items/bulk-archive').send({ businessId: a.businessId, ids: [id.old] }).expect(200);
    const now = await read();
    expect(now.tickets).toBe(before.tickets + 3);
    expect(now.items.map((i: { itemId: string; tickets: number }) => [i.itemId, i.tickets])).toEqual([[id.cola, 6], [id.fries, 4]]);
  });

  describe('önerisi olmayan ürünlere toplu öneri', () => {
    const FILL = '/pos/menu/suggestion-fill';
    const list = async () => (await a.api.get(FILL).query({ businessId: a.businessId }).expect(200)).body;
    const of = async (item: string) => (await a.api.get('/pos/menu').query({ businessId: a.businessId }).expect(200)).body.items.find((i: { id: string }) => i.id === item).suggestedItemIds;
    const apply = (items: object[], status = 200, businessId = a.businessId) => a.api.post(FILL).send({ businessId, items }).expect(status);

    it('yalnız önerisi olmayan ürünler, yeterince sık birlikte satılanlarla listelenir', async () => {
      await a.api.patch('/pos/menu/items/' + id.cola).send({ suggestedItemIds: [id.tea] }).expect(200);
      const r = await list();
      expect(r.days).toBe(90);
      expect(r.items.find((i: { itemId: string }) => i.itemId === id.burger)).toEqual({ itemId: id.burger, tickets: 11, suggest: [{ itemId: id.cola, tickets: 6, shareBp: 5455 }, { itemId: id.fries, tickets: 4, shareBp: 3636 }] });
      expect(r.items.map((i: { itemId: string }) => i.itemId)).not.toEqual(expect.arrayContaining([id.cola]));
      for (const i of r.items) for (const s of i.suggest) expect([id.old, id.open, i.itemId]).not.toContain(s.itemId);
    });

    it('seçilenler yazılır; o arada önerisi girilen ürünün listesi ezilmez', async () => {
      await a.api.patch('/pos/menu/items/' + id.fries).send({ suggestedItemIds: [id.tea] }).expect(200);
      const r = await apply([{ itemId: id.burger, suggestedItemIds: [id.cola, id.fries] }, { itemId: id.fries, suggestedItemIds: [id.cola] }]);
      expect(r.body).toEqual({ updated: 1, skipped: 1 });
      expect(await of(id.burger)).toEqual([id.cola, id.fries]);
      expect(await of(id.fries)).toEqual([id.tea]);
      expect((await list()).items.map((i: { itemId: string }) => i.itemId)).not.toContain(id.burger);
      const log = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.item_updated' AND entity_id = $2 AND meta->>'bulk' = 'suggestions'`, [a.owner.accountId, id.burger]);
      expect(log.rows[0].n).toBe(1);
    });

    it('geçersiz ve yabancı istek hiçbir şey yazmaz', async () => {
      await apply([{ itemId: id.tea, suggestedItemIds: [id.cola] }, { itemId: id.lone, suggestedItemIds: [id.lone] }], 400);
      expect(await of(id.tea)).toEqual([]);
      await apply([{ itemId: b.item, suggestedItemIds: [id.cola] }], 404);
      await apply([{ itemId: id.tea, suggestedItemIds: [] }], 400);
      await apply([{ itemId: id.tea, suggestedItemIds: [id.cola] }], 404, b.businessId);
      await b.api.get(FILL).query({ businessId: a.businessId }).expect((r) => { if (![403, 404].includes(r.status)) throw new Error(String(r.status)); });
    });
  });

  it('başka hesap göremez', async () => {
    await b.api.get(`/pos/menu/items/${id.burger}/bought-together`).expect(404);
    await b.api.get('/pos/menu/items/x/bought-together').expect(400);
  });
});
