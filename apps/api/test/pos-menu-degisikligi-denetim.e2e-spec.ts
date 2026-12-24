/** Menü değişikliği bildirimi ve ürün önerisi: eşzamanlı yazım, şube sınırı, büyük menü. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { MenuChangeNoticesService, QUIET_MS } from '../src/pos/menu-change-notices.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('Menü değişikliği bildirimi: sınır durumları', () => {
  let app: INestApplication, db: Client, A: SignedUp, owner: string, kadikoy: string;
  let hq: Person, merkez: Person, kadi: Person;
  const kit = posKit(() => app, () => A);
  const { api, invite } = kit;
  const item = async (name: string, price: number) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price }).expect(201)).body;
  const branchPrice = (id: string, branchId: string, body: object) => api(A).put(`/pos/menu/items/${id}/branches/${branchId}`).send(body).expect(200);
  const run = (ms = QUIET_MS + 1000) => app.get(MenuChangeNoticesService).run({ now: new Date(Date.now() + ms), accountId: A.accountId });
  const got = async (who: { membershipId: string }) => (await db.query(`SELECT kind, title, body FROM notifications WHERE account_id = $1 AND membership_id = $2 AND kind LIKE 'CATALOG_%' ORDER BY created_at, title`, [A.accountId, who.membershipId])).rows;
  const clean = async () => { for (const t of ['pos_menu_changes', 'notifications']) await db.query(`DELETE FROM ${t} WHERE account_id = $1`, [A.accountId]); };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınır Zinciri');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    owner = (await db.query('SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2', [A.accountId, A.userId])).rows[0].id;
    hq = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Merkez Menü');
    merkez = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Müdür');
    kadi = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy Müdür');
  });
  afterAll(async () => { await db.end(); await app.close(); });
  beforeEach(clean);

  it('ürünün adını düzelten kişi, o sırada başkasının yaptığı zammı üstlenmez', async () => {
    const a = await item('Latte', 10_000);
    await clean();
    // Başkasının fiyat işlemi henüz bitmedi: ürün satırı kilitli.
    await db.query('BEGIN');
    await db.query('UPDATE pos_menu_items SET price = 11000 WHERE id = $1', [a.id]);
    const rename = api(A).patch(`/pos/menu/items/${a.id}`).send({ name: 'Latte büyük' }).then((r) => r.status);
    await new Promise((r) => setTimeout(r, 1_500));
    await db.query('COMMIT');
    expect(await rename).toBe(200);
    expect((await db.query('SELECT changes FROM pos_menu_changes WHERE account_id = $1', [A.accountId])).rows).toEqual([]);
  });

  it('paket fiyatı kaydedilirken araya giren fiyat iki kez bildirilmez', async () => {
    const a = await item('Pide', 10_000);
    await clean();
    const target = `item:${a.id}`;
    await Promise.all([1, 2].map(() => api(A).post(`/pos/delivery/${kadikoy}/prices`).send({ target, channel: 'GETIR', price: 12_000 }).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); })));
    expect((await db.query('SELECT changes FROM pos_menu_changes WHERE account_id = $1', [A.accountId])).rows.map((r) => r.changes)).toEqual([[[0, a.id, 'GETIR', 10_000, 12_000]]]);
  });

  it('bir şube için yazılan neden öteki şubenin bildiriminde görünmez', async () => {
    const a = await item('Mocha', 10_000), b = await item('Filtre', 8_000);
    await clean();
    await branchPrice(a.id, kadikoy, { price: 12_000, priceReason: 'Kadıköy kirası arttı' });
    await branchPrice(b.id, A.branchId, { price: 9_000, priceReason: 'Çekirdek zammı' });
    await run();
    expect((await got(merkez)).map((n) => n.body)).toEqual(['Filtre ₺80,00 → ₺90,00. Değiştiren: Hesap Sahibi. Neden: Çekirdek zammı']);
    expect((await got(kadi)).map((n) => n.body)).toEqual(['Mocha ₺100,00 → ₺120,00. Değiştiren: Hesap Sahibi. Neden: Kadıköy kirası arttı']);
    expect((await got(hq))[0].body).toContain('Neden: Kadıköy kirası arttı, Çekirdek zammı');
  });

  it('yalnız öneren şubede onaylanan ürün, kapalı şube geri açılınca orada satışa çıkmaz', async () => {
    const moda = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [moda]);
    const p = (await api(kadi).post('/pos/item-proposals').send({ branchId: kadikoy, name: 'Boza', price: 6_000 }).expect(201)).body;
    const { itemId } = (await api(hq).post(`/pos/item-proposals/${p.id}/approve`).send({}).expect(200)).body;
    await db.query('UPDATE branches SET archived_at = NULL WHERE id = $1', [moda]);
    const shut = (await db.query('SELECT branch_id FROM pos_menu_item_prices WHERE item_id = $1 AND NOT available', [itemId])).rows.map((r) => r.branch_id);
    expect(shut.sort()).toEqual([A.branchId, moda].sort());
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [moda]);
  });

  it('iki şubenin aynı ürün önerisi aynı anda onaylanırsa tek ürün açılır, öteki öneri beklemede kalır', async () => {
    const ids = [];
    for (const [who, branchId] of [[kadi, kadikoy], [merkez, A.branchId]] as const) ids.push((await api(who).post('/pos/item-proposals').send({ branchId, name: 'Salep', price: 5_000 }).expect(201)).body.id);
    const both = await Promise.all(ids.map((id) => api(hq).post(`/pos/item-proposals/${id}/approve`).send({})));
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect([400, 409]).toContain(both.find((r) => r.status !== 200)!.status);
    expect((await db.query(`SELECT status, count(*)::int AS n FROM pos_item_proposals WHERE id = ANY($1) GROUP BY status ORDER BY status`, [ids])).rows).toEqual([{ status: 'APPROVED', n: 1 }, { status: 'PENDING', n: 1 }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_menu_items WHERE account_id = $1 AND name = 'Salep'`, [A.accountId])).rows[0].n).toBe(1);
  });

  it('5.000 ürün, 30 şube: toplu kapama ve özetleme süre sınırına takılmaz', async () => {
    const [acc, biz] = [A.accountId, A.businessId];
    await db.query(`INSERT INTO branches (id, account_id, business_id, name, updated_at) SELECT gen_random_uuid(), $1, $2, 'Şube ' || g, now() FROM generate_series(1, 28) g`, [acc, biz]);
    await db.query(`INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, updated_at) SELECT gen_random_uuid(), $1, $2, 'Yük ' || g, 'yuk:' || g, 1000 + g, now() FROM generate_series(1, 5000) g`, [acc, biz]);
    // Her ürünün başka şubelerde kendi fiyatı var: ortak liste yok.
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, price, updated_at)
      SELECT gen_random_uuid(), $1, i.id, b.id, 2000, now() FROM pos_menu_items i JOIN branches b ON b.business_id = $2 WHERE i.business_id = $2 AND i.name LIKE 'Yük %' AND hashtext(i.id::text || b.id::text) % 2 = 0`, [acc, biz]);
    const ids = (await db.query(`SELECT id FROM pos_menu_items WHERE business_id = $1 AND name LIKE 'Yük %'`, [biz])).rows.map((r) => r.id);
    const r = await api(A).post('/pos/menu/items/bulk-edit').send({ businessId: biz, ids, set: { active: false } });
    expect(r.status).toBeLessThan(300);
    const at = Date.now();
    expect(await run()).toBe(3);
    const told = Date.now() - at;
    expect(told).toBeLessThan(20_000);
    expect((await got(kadi)).map((n) => n.title)).toEqual(['Satıştan kalktı: 5000 ürün · Kadıköy']);
    expect((await got({ membershipId: owner }))).toEqual([]);
  });

  it('zamanı gelen fiyat, uygulanmış kayıtlar birikse de dizinden bulunur', async () => {
    await db.query(`INSERT INTO pos_menu_price_schedules (id, account_id, business_id, item_id, price, effective_from, applied_at)
      SELECT gen_random_uuid(), $1, $2, i.id, 1, now() - g * interval '1 day', now() FROM pos_menu_items i, generate_series(1, 4) g WHERE i.business_id = $2`, [A.accountId, A.businessId]);
    await db.query('ANALYZE pos_menu_price_schedules');
    const plan = (await db.query(`EXPLAIN SELECT account_id, business_id FROM pos_menu_price_schedules WHERE applied_at IS NULL AND cancelled_at IS NULL AND effective_from <= now()::timestamp GROUP BY 1, 2`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toContain('pos_menu_price_schedules_pending_idx');
  });
});
