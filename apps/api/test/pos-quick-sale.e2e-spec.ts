/**
 * POS-1: masasız hızlı satış uçtan uca: terminal → adisyon → ödeme → Sale →
 * Satışlar/Fişler/rapor; reçeteden stok düşümü, sadakat puanı, komut tekrarı
 * ve sürüm çatışması. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

// Soğuk ts-jest derlemesinde uygulama kurulumu 30 sn'yi aşabiliyor; yarım kurulum Jest'i açık tutmasın.
jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

describe('POS-1 hızlı satış', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  let latteId: string;
  let suId: string;
  let reportCat: string;
  let cash: { id: string };
  let card: { id: string };
  let bardak: string;
  let merkezDepo: string;
  let memberId: string;
  const phone = '0532 111 22 67';
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const range = { from: istDay(1), to: istDay(0) };

  async function open() {
    return (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  }
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hızlı Kafe');
    for (const m of ['POS', 'STOCK', 'LOYALTY']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);

    // Rapor kategorisi ve katalog.
    reportCat = (await db.query(`INSERT INTO product_categories (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Sıcak içecek', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    const cat = await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kahveler', color: '#7a4b2a', productCategoryId: reportCat }).expect(201);
    latteId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, menuCategoryId: cat.body.id, name: 'Latte', code: 'LAT', barcode: '8690000000017', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id;
    suId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Su', price: 1_500, taxRateBp: 2000 }).expect(201)).body.id;
    const methods = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: any) => m.kind === 'CASH');
    card = methods.find((m: any) => m.kind === 'CARD');

    // Stok: bardak kartı, giriş, Latte reçetesi (katalogdaki ürün anahtarıyla) ve satıştan düşüm.
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    merkezDepo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const stockCat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Ambalaj' }).expect(201)).body.id;
    bardak = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: stockCat, name: 'Karton bardak', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, entryDate: istDay(1), lines: [{ productId: bardak, quantity: 100, unitId: adet, unitPrice: 150 }] }).expect(201);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const latteKey = menu.items.find((i: any) => i.id === latteId).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: latteKey, name: 'Latte', lines: [{ productId: bardak, quantity: 1, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);

    // Sadakat: puan programı ve telefonla üye.
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Kafe Puan', earnRateBp: 500, minSpend: 0 }).expect(200);
    memberId = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Deniz Yılmaz', phone, consent: true }).expect(201)).body.id;

    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('satış paketi şubede satıştaki ürünleri, fiyatları ve ödeme yöntemlerini verir; ETag ile 304', async () => {
    const res = await T().get('/pos/menu/terminal').expect(200);
    expect(res.body.items.map((i: any) => i.name).sort()).toEqual(['Latte', 'Su']);
    expect(res.body.items.find((i: any) => i.name === 'Latte')).toMatchObject({ price: 9_000, taxRateBp: 1000, barcode: '8690000000017', code: 'LAT' });
    expect(res.body.paymentMethods.map((m: any) => m.name)).toEqual(['Nakit', 'Kredi kartı', 'Yemek kartı']);
    expect(res.body.categories).toEqual([expect.objectContaining({ name: 'Kahveler', color: '#7a4b2a' })]);
    const etag = res.headers.etag;
    expect(etag).toBeTruthy();
    await T().get('/pos/menu/terminal').set('If-None-Match', etag).expect(304);
  });

  it('adisyon açma aynı clientOpId ile tekrar edilirse aynı adisyon döner; numara şubede artar', async () => {
    const op = randomUUID();
    const a = (await T().post('/pos/tickets').send({ clientOpId: op }).expect(200)).body;
    const b = (await T().post('/pos/tickets').send({ clientOpId: op }).expect(200)).body;
    expect(b.duplicate).toBe(true);
    expect(b.ticket.id).toBe(a.ticket.id);
    const c = await open();
    expect(c.number).toBe(a.ticket.number + 1);
    // Boş adisyon kapatılır; satış kaydı oluşmaz.
    for (const t of [a.ticket, c]) {
      const r = await cmd(T(), t, { type: 'DISCARD' });
      expect(r.ticket).toMatchObject({ status: 'CANCELLED', hasSale: false });
    }
  });

  it('hızlı satış: ekle, adet, müşteri, nakit öde → satış kaydı, raporlar, stok, sadakat', async () => {
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: latteId })).ticket;
    // Açık adisyon satışlarda açık adisyon olarak görünür.
    const openList = (await api(A).get('/sales').query({ ...range, kind: 'OPEN' }).expect(200)).body.rows;
    expect(openList.map((r: any) => r.receiptNo)).toContain(String(t.number));
    // Aynı ürün ikinci kez: adet artar (tek kalem).
    t = (await cmd(T(), t, { type: 'ADD_ITEM', barcode: '8690000000017' })).ticket;
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toMatchObject({ name: 'Latte', quantity: 2, total: 18_000 });
    // Aynı clientOpId iki kez: tek uygulanır.
    const op = randomUUID();
    const first = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: op, version: t.version, type: 'ADD_ITEM', menuItemId: suId }).expect(200);
    const again = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: op, version: t.version, type: 'ADD_ITEM', menuItemId: suId }).expect(200);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.ticket.lines.filter((l: any) => l.name === 'Su')).toHaveLength(1);
    expect(again.body.ticket.version).toBe(first.body.ticket.version);
    t = again.body.ticket;
    // Eski sürümle komut: 409 ve güncel adisyon.
    const stale = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version - 1, type: 'ADD_ITEM', menuItemId: suId }).expect(409);
    expect(stale.body.code).toBe('TICKET_VERSION');
    expect(stale.body.ticket.version).toBe(t.version);
    // Su adedi 2, sonra kaldırılıp yeniden eklenir.
    const su = t.lines.find((l: any) => l.name === 'Su');
    t = (await cmd(T(), t, { type: 'SET_QUANTITY', lineId: su.id, quantity: 2 })).ticket;
    t = (await cmd(T(), t, { type: 'REMOVE_LINE', lineId: su.id })).ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: suId })).ticket;
    expect(t.total).toBe(19_500);
    // Müşteri: tanınmayan değer reddedilir; telefon maskelenir, üye adı görünür.
    await cmd(T(), t, { type: 'SET_CUSTOMER', customer: '12' }, 400);
    t = (await cmd(T(), t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
    expect(t.customerLabel).toBe('Deniz Y. · 0532 *** ** 67');
    // Eksik nakit reddedilir; tutar toplamdan farklıysa reddedilir.
    await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 10_000 }, 400);
    await cmd(T(), t, { type: 'PAY', paymentMethodId: card.id, amount: 100 }, 400);
    const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 20_000 })).ticket;
    expect(paid).toMatchObject({ status: 'PAID', total: 19_500, paidTotal: 19_500, changeGiven: 500, hasSale: true, closedByName: 'Ayşe Kasa' });
    expect(paid.payments).toEqual([expect.objectContaining({ kind: 'CASH', name: 'Nakit', amount: 19_500, tendered: 20_000, change: 500 })]);
    expect(paid.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Kapanan adisyona komut gitmez.
    const closed = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: paid.version, type: 'ADD_ITEM', menuItemId: suId }).expect(409);
    expect(closed.body.code).toBe('TICKET_CLOSED');

    // Satış kaydı: kaynak türü POS, kalem ve ödeme alanları.
    const sale = (
      await db.query(
        `SELECT s.*, src.kind AS source_kind, src.name AS source_name FROM sales s JOIN sales_sources src ON src.id = s.source_id WHERE s.external_id = $1 AND s.account_id = $2`,
        [t.id, A.accountId],
      )
    ).rows[0];
    expect(sale).toMatchObject({
      source_kind: 'POS',
      source_name: 'Satış ekranı',
      status: 'COMPLETED',
      type: 'SALE',
      total: 19_500,
      receipt_no: String(t.number),
      staff_membership_id: cashier.membershipId,
      staff_name: 'Ayşe Kasa',
      device_name: 'Kasa 1',
      order_type: 'TAKEAWAY',
      channel: 'Satış ekranı',
      branch_id: A.branchId,
    });
    expect(sale.tax_total).toBe(1636 + 250);
    expect(sale.customer_ref).toMatch(/^p:/);
    const items = (await db.query(`SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows;
    expect(items.map((i) => [i.name, Number(i.quantity), i.unit_price, i.total, i.tax_rate_bp])).toEqual([
      ['Latte', 2, 9_000, 18_000, 1000],
      ['Su', 1, 1_500, 1_500, 2000],
    ]);
    expect(items[0]).toMatchObject({ product_code: 'LAT', category: 'Kahveler', category_id: reportCat, staff_membership_id: cashier.membershipId });
    const pays = (await db.query(`SELECT * FROM sale_payments WHERE sale_id = $1`, [sale.id])).rows;
    expect(pays).toEqual([expect.objectContaining({ method: 'CASH', label: 'Nakit', amount: 19_500, staff_ref: `i:${cashier.membershipId}` })]);

    // Satışlar, Fişler ve 38. aşama raporları aynı anda görür.
    const list = (await api(A).get('/sales').query({ ...range, q: String(t.number) }).expect(200)).body.rows;
    expect(list.find((r: any) => r.id === sale.id)).toBeTruthy();
    const detail = (await api(A).get(`/sales/${sale.id}`).expect(200)).body;
    expect(detail).toMatchObject({ total: 19_500, deviceName: 'Kasa 1', channel: 'Satış ekranı' });
    const counts = (await api(A).get('/sales-reports/sell-counts').query(range).expect(200)).body;
    expect(JSON.stringify(counts)).toContain('Latte');
    const summary = (await api(A).get('/sales/summary').query({ ...range, branchId: A.branchId }).expect(200)).body;
    expect(summary.totals.net).toBeGreaterThanOrEqual(19_500);

    // Stok: reçeteden iki bardak düştü (hareket türü SALE). Açık adisyon değiştikçe yalnız fark yazılır.
    expect(await level(merkezDepo, bardak)).toBe(98);
    const moves = (await db.query(`SELECT type, quantity::float8 AS q FROM stock_movements WHERE source_type = 'SALE' AND source_id = $1`, [sale.id])).rows;
    expect(moves.every((m) => m.type === 'SALE')).toBe(true);
    expect(moves.reduce((a, m) => a + m.q, 0)).toBe(-2);

    // Sadakat: %5 puan.
    const member = (await api(A).get(`/loyalty/members/${memberId}`).expect(200)).body;
    expect(member.balance).toBe(Math.floor(19_500 * 0.05));
  });

  it('kart ödemesinde verilen tutar ve para üstü yok; kalemsiz adisyon ödenmez', async () => {
    let t = await open();
    await cmd(T(), t, { type: 'PAY', paymentMethodId: card.id }, 400);
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: suId, quantity: 3 })).ticket;
    const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: card.id, tendered: 99_999 })).ticket;
    expect(paid.payments[0]).toMatchObject({ kind: 'CARD', name: 'Kredi kartı', amount: 4_500, tendered: null, change: 0 });
    const pays = (await db.query(`SELECT sp.method, sp.label FROM sale_payments sp JOIN sales s ON s.id = sp.sale_id WHERE s.external_id = $1`, [t.id])).rows;
    expect(pays).toEqual([{ method: 'CARD', label: 'Kredi kartı' }]);
  });

  it('kalemi kalmayan açık adisyonun satış kaydı ve stok düşümü geri alınır', async () => {
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: latteId })).ticket;
    expect(await level(merkezDepo, bardak)).toBe(97);
    t = (await cmd(T(), t, { type: 'REMOVE_LINE', lineId: t.lines[0].id })).ticket;
    expect(t.hasSale).toBe(false);
    const n = (await db.query(`SELECT count(*)::int AS n FROM sales WHERE external_id = $1`, [t.id])).rows[0].n;
    expect(n).toBe(0);
    expect(await level(merkezDepo, bardak)).toBe(98);
    // Kaldırma olay günlüğünde kalır.
    const events = (await db.query(`SELECT type, actor_name FROM pos_ticket_events WHERE ticket_id = $1 ORDER BY created_at`, [t.id])).rows;
    expect(events.map((e) => e.type)).toEqual(['OPEN', 'ADD_ITEM', 'REMOVE_LINE']);
    expect(events.every((e) => e.actor_name === 'Ayşe Kasa')).toBe(true);
    await cmd(T(), t, { type: 'DISCARD' });
  });

  it('aynı sürümle eşzamanlı iki komut: biri uygulanır, öteki 409', async () => {
    const t = await open();
    const send = () => T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: suId });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const cur = (await T().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(cur.lines).toHaveLength(1);
    expect(cur.lines[0].quantity).toBe(1);
    // Açık adisyonlar listesinde görünür.
    const opens = (await T().get('/pos/tickets').query({ view: 'OPEN' }).expect(200)).body;
    expect(opens.map((x: any) => x.id)).toContain(t.id);
    const recent = (await T().get('/pos/tickets').query({ view: 'RECENT' }).expect(200)).body;
    expect(recent.some((x: any) => x.status === 'PAID')).toBe(true);
  });

  it('şubede satışa kapalı ürün eklenemez; paket onu göstermez', async () => {
    await api(A).put(`/pos/menu/items/${suId}/branches/${A.branchId}`).send({ available: false }).expect(200);
    const t = await open();
    const res = await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: suId }, 400);
    expect(res.code).toBe('POS_ITEM_UNAVAILABLE');
    expect((await T().get('/pos/menu/terminal').expect(200)).body.items.map((i: any) => i.name)).toEqual(['Latte']);
    await cmd(T(), t, { type: 'ADD_ITEM', barcode: '000' }, 400);
    await api(A).put(`/pos/menu/items/${suId}/branches/${A.branchId}`).send({ available: true }).expect(200);
  });

  it('salt okunur hesapta satış yazılamaz', async () => {
    await db.query(`UPDATE accounts SET trial_ends_at = (now() AT TIME ZONE 'UTC') - interval '1 day' WHERE id = $1`, [A.accountId]);
    try {
      const res = await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(403);
      expect(res.body.code).toBe('ACCOUNT_READ_ONLY');
      await T().get('/pos/menu/terminal').expect(200);
    } finally {
      await db.query(`UPDATE accounts SET trial_ends_at = (now() AT TIME ZONE 'UTC') + interval '14 day' WHERE id = $1`, [A.accountId]);
    }
  });
});
