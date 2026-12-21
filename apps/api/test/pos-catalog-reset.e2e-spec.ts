/**
 * Kataloğu temizleme (deneme verisi): önizleme sayıları, satışlı/reçeteli
 * ürünün arşivlenip geri kalanın silinmesi, açık adisyonda 409, yanlış onay
 * metni 400, yetki ve hesap ayrımı, satış kayıtlarının yerinde kalması,
 * denetim kaydı.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

describe('Kataloğu temizleme (deneme verisi)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  const kit = posKit(() => app, () => A);
  const { api, invite } = kit;
  const biz = () => ({ businessId: A.businessId });
  const preview = async () => (await api(A).get('/pos/menu/reset-preview').query(biz()).expect(200)).body;
  const menu = async () => (await api(A).get('/pos/menu').query(biz()).expect(200)).body;
  const keyOf = async (id: string) => (await db.query('SELECT product_key FROM pos_menu_items WHERE id = $1', [id])).rows[0].product_key as string;
  let ticketNo = 1000;

  /** Kapanmış (PAID) ya da açık adisyon satırı yazar. */
  async function ticketLine(status: 'OPEN' | 'PAID', line: { menuItemId?: string | null; optionId?: string | null; slotId?: string | null; productKey: string }) {
    const ticketId = randomUUID();
    await db.query(
      `INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_name, updated_at) VALUES ($1, $2, $3, $4, $5, $6, 'Deneme', now())`,
      [ticketId, A.accountId, A.businessId, A.branchId, ticketNo++, status],
    );
    await db.query(
      `INSERT INTO pos_ticket_lines (id, account_id, ticket_id, menu_item_id, option_id, slot_id, name, product_key, tax_rate_bp, unit_price, quantity, total, added_by_name, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'Satır', $7, 1000, 100, 1, 100, 'Deneme', now())`,
      [randomUUID(), A.accountId, ticketId, line.menuItemId ?? null, line.optionId ?? null, line.slotId ?? null, line.productKey],
    );
    return ticketId;
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Temizlik Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('boş katalogda "temizlenecek bir şey yok" der', async () => {
    const p = await preview();
    expect(p).toMatchObject({ empty: true, openTicketItems: 0, items: { total: 0 }, categories: { total: 0 } });
  });

  it('önizler, satışlı ve reçeteli ürünü arşivler, gerisini siler; satış kayıtları yerinde kalır', async () => {
    const icecek = (await api(A).post('/pos/menu/categories').send({ ...biz(), name: 'İçecekler' }).expect(201)).body;
    const tatli = (await api(A).post('/pos/menu/categories').send({ ...biz(), name: 'Tatlılar' }).expect(201)).body;
    const sutlu = (await api(A).post('/pos/menu/categories').send({ ...biz(), name: 'Sütlü', parentId: tatli.id }).expect(201)).body;
    const item = async (name: string, menuCategoryId: string) => (await api(A).post('/pos/menu/items').send({ ...biz(), name, price: 5_000, menuCategoryId }).expect(201)).body;
    const cay = await item('Çay', icecek.id); // satış satırı (ürün anahtarıyla) → arşiv
    const kahve = await item('Kahve', icecek.id); // kapanmış adisyon → arşiv
    const sutlac = await item('Sütlaç', sutlu.id); // reçete → arşiv
    const kola = await item('Kola', icecek.id); // bağsız → sil
    const kek = await item('Kek', tatli.id); // bağsız → sil
    const bos = (await api(A).post('/pos/menu/categories').send({ ...biz(), name: 'Boş' }).expect(201)).body; // → sil

    const seker = (await api(A).post('/pos/option-groups').send({ ...biz(), name: 'Şeker', options: [{ name: 'Şekerli' }, { name: 'Şekersiz' }] }).expect(201)).body;
    const sos = (await api(A).post('/pos/option-groups').send({ ...biz(), name: 'Sos', options: [{ name: 'Ketçap' }] }).expect(201)).body;
    const sekerId = seker.id ?? seker.group?.id;
    const sosId = sos.id ?? sos.group?.id;
    const sekerli = (await db.query('SELECT id, sale_key FROM pos_options WHERE group_id = $1 AND name = $2', [sekerId, 'Şekerli'])).rows[0];
    const anaSlot = (await api(A).post('/pos/set-slots').send({ ...biz(), name: 'Ana yemek', items: [{ menuItemId: kola.id, isDefault: true }] }).expect(201)).body.id;
    const icecekSlot = (await api(A).post('/pos/set-slots').send({ ...biz(), name: 'İçecek seçimi', items: [{ menuItemId: kola.id, isDefault: true }] }).expect(201)).body.id;
    await api(A).put('/pos/price-versions/setting').send({ ...biz(), enabled: true }).expect(200);
    await api(A).post('/pos/price-versions').send(biz()).expect(201);

    // Satış geçmişi: satış satırı ürün anahtarıyla (dış kaynak) ve kapanmış adisyon.
    const sourceId = randomUUID();
    await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES ($1, $2, $3, 'Deneme kaynağı', 'FILE', now())`, [sourceId, A.accountId, A.businessId]);
    const saleId = randomUUID();
    await db.query(
      `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, updated_at) VALUES ($1, $2, $3, $4, $5, 'S-1', now(), 5000, now())`,
      [saleId, A.accountId, A.businessId, A.branchId, sourceId],
    );
    await db.query(
      `INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, product_key) VALUES ($1, $2, $3, 'Çay', 1, 5000, 5000, $4)`,
      [randomUUID(), A.accountId, saleId, await keyOf(cay.id)],
    );
    const paidTicket = await ticketLine('PAID', { menuItemId: kahve.id, productKey: await keyOf(kahve.id) });
    await ticketLine('PAID', { optionId: sekerli.id, productKey: sekerli.sale_key });
    await ticketLine('PAID', { slotId: anaSlot, productKey: 'menu' });
    // Reçete bağı.
    await db.query(
      `INSERT INTO stock_recipes (id, account_id, business_id, kind, product_key, name, created_by_name, updated_at) VALUES ($1, $2, $3, 'MENU', $4, 'Sütlaç', 'Deneme', now())`,
      [randomUUID(), A.accountId, A.businessId, await keyOf(sutlac.id)],
    );

    const p = await preview();
    expect(p).toMatchObject({
      empty: false,
      openTicketItems: 0,
      items: { total: 5, remove: 2, archive: 3, keptArchived: 0, withSales: 2, withRecipe: 1 },
      // İçecekler (çay, kahve), Sütlü (sütlaç) ve üstü Tatlılar arşivde kalır; "Boş" silinir.
      categories: { total: 4, remove: 1, archive: 3 },
      optionGroups: { total: 2, remove: 1, archive: 1, withSales: 1, withRecipe: 0 },
      setSlots: { total: 2, remove: 1, archive: 1, withSales: 1 },
      priceVersions: { drafts: 1, scheduled: 0 },
    });
    // Önizleme yazmaz.
    expect((await menu()).items.filter((i: any) => !i.archived)).toHaveLength(5);

    const done = (await api(A).post('/pos/menu/reset').send({ ...biz(), confirm: 'temizle' }).expect(200)).body;
    expect(done).toMatchObject({ done: true, items: { remove: 2, archive: 3 } });

    const items = await db.query('SELECT id, archived_at FROM pos_menu_items WHERE business_id = $1', [A.businessId]);
    const byId = new Map(items.rows.map((r) => [r.id, r]));
    for (const kept of [cay, kahve, sutlac]) expect(byId.get(kept.id)?.archived_at).toBeTruthy();
    for (const gone of [kola, kek]) expect(byId.has(gone.id)).toBe(false);
    const cats = new Map((await db.query('SELECT id, archived_at FROM pos_menu_categories WHERE business_id = $1', [A.businessId])).rows.map((r) => [r.id, r]));
    expect(cats.has(bos.id)).toBe(false);
    for (const c of [icecek, tatli, sutlu]) expect(cats.get(c.id)?.archived_at).toBeTruthy();
    const groups = new Map((await db.query('SELECT id, archived_at FROM pos_option_groups WHERE business_id = $1', [A.businessId])).rows.map((r) => [r.id, r]));
    expect(groups.get(sekerId)?.archived_at).toBeTruthy();
    expect(groups.has(sosId)).toBe(false);
    const slots = new Map((await db.query('SELECT id, archived_at FROM pos_set_menu_slots WHERE business_id = $1', [A.businessId])).rows.map((r) => [r.id, r]));
    expect(slots.get(anaSlot)?.archived_at).toBeTruthy();
    expect(slots.has(icecekSlot)).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_price_versions WHERE business_id = $1 AND status = 'DRAFT'`, [A.businessId])).rows[0].n).toBe(0);

    // Satış, adisyon ve reçete kayıtları yerinde.
    expect((await db.query('SELECT count(*)::int AS n FROM sale_items WHERE sale_id = $1', [saleId])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_ticket_lines WHERE ticket_id = $1', [paidTicket])).rows[0].n).toBe(1);
    expect((await db.query('SELECT count(*)::int AS n FROM stock_recipes WHERE business_id = $1', [A.businessId])).rows[0].n).toBe(1);

    // Denetim kaydı sayılarla.
    const log = (await db.query(`SELECT meta, entity_id FROM audit_logs WHERE account_id = $1 AND action = 'pos.catalog_reset'`, [A.accountId])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].entity_id).toBe(A.businessId);
    expect(log[0].meta).toMatchObject({ items: { removed: 2, archived: 3, withSales: 2, withRecipe: 1 }, categories: { removed: 1, archived: 3 }, priceVersions: { removed: 1 } });

    // İkinci kez: arşivdekiler arşivde kalır, yapılacak bir şey yok.
    const again = await preview();
    expect(again).toMatchObject({ empty: true, items: { total: 3, remove: 0, archive: 0, keptArchived: 3 } });
  });

  it('açık adisyonda kullanılan ürün varken 409 ve hiçbir şey silinmez', async () => {
    const cat = (await api(A).post('/pos/menu/categories').send({ ...biz(), name: 'Sıcaklar' }).expect(201)).body;
    const tost = (await api(A).post('/pos/menu/items').send({ ...biz(), name: 'Tost', price: 9_000, menuCategoryId: cat.id }).expect(201)).body;
    const ticket = await ticketLine('OPEN', { menuItemId: tost.id, productKey: await keyOf(tost.id) });
    expect(await preview()).toMatchObject({ openTicketItems: 1, openTickets: 1 });
    const res = await api(A).post('/pos/menu/reset').send({ ...biz(), confirm: 'TEMİZLE' }).expect(409);
    expect(res.body.code).toBe('POS_RESET_OPEN_TICKETS');
    expect(res.body.message).toMatch(/açık adisyonda/);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_menu_items WHERE id = $1', [tost.id])).rows[0].n).toBe(1);
    // Adisyon kapanınca temizlenir; kapanan adisyon satırı satış geçmişi sayılır.
    await db.query(`UPDATE pos_tickets SET status = 'PAID' WHERE id = $1`, [ticket]);
    await api(A).post('/pos/menu/reset').send({ ...biz(), confirm: 'TEMİZLE' }).expect(200);
    expect((await db.query('SELECT archived_at FROM pos_menu_items WHERE id = $1', [tost.id])).rows[0].archived_at).toBeTruthy();
  });

  it('onay metni yanlışsa 400', async () => {
    await api(A).post('/pos/menu/items').send({ ...biz(), name: 'Gazoz', price: 3_000 }).expect(201);
    const res = await api(A).post('/pos/menu/reset').send({ ...biz(), confirm: 'evet' }).expect(400);
    expect(res.body.code).toBe('POS_RESET_CONFIRM');
    await api(A).post('/pos/menu/reset').send(biz()).expect(400);
    expect((await menu()).items.some((i: any) => i.name === 'Gazoz' && !i.archived)).toBe(true);
  });

  it('yetki: personel ve şube müdürü 403, işletme yöneticisi yapabilir, başka hesap 404', async () => {
    const cashier = await invite('Personel', [{ branchId: A.branchId }], 'Kasa');
    const branchManager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Şube yöneticisi');
    for (const p of [cashier, branchManager]) {
      await api(p).get('/pos/menu/reset-preview').query(biz()).expect(403);
      await api(p).post('/pos/menu/reset').send({ ...biz(), confirm: 'TEMİZLE' }).expect(403);
    }
    await api(B, B).get('/pos/menu/reset-preview').query(biz()).expect(404);
    await api(B, B).post('/pos/menu/reset').send({ ...biz(), confirm: 'TEMİZLE' }).expect(404);
    expect((await menu()).items.some((i: any) => i.name === 'Gazoz' && !i.archived)).toBe(true);

    const manager = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İşletme yöneticisi');
    expect((await api(manager).get('/pos/menu/reset-preview').query(biz()).expect(200)).body.items.remove).toBe(1);
    await api(manager).post('/pos/menu/reset').send({ ...biz(), confirm: 'TEMİZLE' }).expect(200);
    expect((await menu()).items.some((i: any) => i.name === 'Gazoz')).toBe(false);
  });
});
