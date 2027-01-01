/**
 * Tek kullanımlık kupon (docs/pos-4b.md "Tek kullanımlık kupon"): parti
 * üretimi ve tekrar gönderilen istek, iki kasada aynı kod, ayırma / kullanıldı
 * / geri dönüş, ücretsiz ürün kodu ve raporları, liste süzgeçleri, dışa
 * aktarım, iptal, yanlış deneme sınırı, kesinti ve yetki.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('Tek kullanımlık kupon', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  let device: string;
  let device2: string;
  let s1: string;
  let s2: string;
  let burgerId: string;
  let kolaId: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const M = () => terminal(device, s1);
  const K = () => terminal(device2, s2);
  const P = '/pos/ops/promotions';
  type T = ReturnType<typeof terminal>;
  const create = async (body: Record<string, unknown>, status = 201) => (await api(A).post(P).send({ businessId: A.businessId, effectType: 'PERCENT', effectValue: 1000, applyMode: 'COUPON', couponKind: 'SINGLE', ...body }).expect(status)).body;
  const generate = async (id: string, count: number, requestId = randomUUID(), status = 201) => (await api(A).post(`${P}/${id}/coupons`).send({ requestId, count }).expect(status)).body;
  const codes = async (id: string, query: Record<string, unknown> = {}) => (await api(A).get(`${P}/${id}/coupons`).query(query).expect(200)).body;
  const some = async (id: string, n = 1): Promise<string[]> => {
    await generate(id, n);
    return (await codes(id, { status: 'AVAILABLE' })).rows.map((r: any) => r.code);
  };
  const statusOf = async (id: string, code: string) => (await codes(id, { q: code })).rows[0].status;
  async function ticketWith(t: T, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return tk;
  }
  const post = (t: T, tk: { id: string; version: number }, body: Record<string, unknown>) => t.post(`/pos/tickets/${tk.id}/commands`).send({ clientOpId: randomUUID(), version: tk.version, ...body });
  const use = (couponCode: string) => ({ type: 'APPLY_PROMOTION', couponCode });
  const payBody = (tk: { total: number }) => ({ type: 'PAY', paymentMethodId: cash.id, amount: tk.total });
  const pay = async (t: T, tk: any) => (await cmd(t, tk, payBody(tk))).ticket;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kuponlu Büfe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    burgerId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Burger', price: 20_000, taxRateBp: 1000 }).expect(201)).body.id;
    kolaId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kola', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    device = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    device2 = (await pairedTerminal(A, A.branchId, 'Kasa 2')).deviceToken;
    s1 = await login(device, manager.membershipId, '8642');
    s2 = await login(device2, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('parti: 1-10.000 kod; karışan karakter yok, tekrar gönderilen istek aynı partiyi döner', async () => {
    const p = await create({ name: 'Broşür' });
    const requestId = randomUUID();
    const [a, b] = await Promise.all([generate(p.id, 10_000, requestId), generate(p.id, 10_000, requestId)]);
    expect(a.batch).toMatchObject({ count: 10_000 });
    expect(b.batch.id).toBe(a.batch.id);
    expect((await generate(p.id, 10_000, requestId)).batch.id).toBe(a.batch.id);
    const rows = (await db.query('SELECT code FROM pos_coupon_codes WHERE promotion_id = $1', [p.id])).rows.map((r) => r.code);
    expect(rows).toHaveLength(10_000);
    expect(new Set(rows).size).toBe(10_000);
    expect(rows.every((c) => /^[2-9A-HJ-KM-NP-TV-Z]{10}$/.test(c))).toBe(true);
    expect(await codes(p.id)).toMatchObject({ total: 10_000, counts: { AVAILABLE: 10_000, RESERVED: 0, USED: 0, CANCELLED: 0 } });
    await generate(p.id, 0, randomUUID(), 400);
    await generate(p.id, 10_001, randomUUID(), 400);
    // Kod yalnız tek kullanımlık kuponlu kampanyada üretilir.
    const shared = await create({ name: 'Ortak', couponKind: undefined, couponCode: 'ORTAK10' });
    expect((await generate(shared.id, 5, randomUUID(), 400)).code).toBe('POS_COUPON_KIND');
    expect((await create({ name: 'Kodlu', couponCode: 'TEK10' }, 400)).code).toBe('POS_PROMO_INVALID');
  });

  it('aynı kod iki kasada aynı anda: yalnız biri geçer; ayrılır, ödemede kullanıldı olur, iptalde ve süre dolunca serbest kalır', async () => {
    const p = await create({ name: 'Tek %10', itemIds: [burgerId] });
    const [code] = await some(p.id);
    let [a, b] = [await ticketWith(M(), [[burgerId, 1]]), await ticketWith(K(), [[burgerId, 1]])];
    // Küçük harf, boşluk ve tire fark etmez.
    const typed = code.toLowerCase().replace('-', ' ');
    const res = await Promise.all([post(M(), a, use(typed)), post(K(), b, use(code))]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 400]);
    const won = res.find((r) => r.status === 200)!.body.ticket;
    expect(won).toMatchObject({ total: 18_000, promoTotal: 2_000 });
    expect(res.find((r) => r.status === 400)!.body).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'RESERVED' });
    expect(await statusOf(p.id, code)).toBe('RESERVED');
    if (won.id === a.id) a = won;
    else [a, b] = [won, a];
    const [ta, tb] = res[0].status === 200 ? [M, K] : [K, M];
    // İptal: kod serbest kalır, öteki adisyon alır.
    await cmd(ta(), a, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' });
    expect(await statusOf(p.id, code)).toBe('AVAILABLE');
    b = (await cmd(tb(), b, use(code))).ticket;
    expect(b.total).toBe(18_000);
    // Süre dolar: başka adisyon kodu alır; eski adisyon ödemeden önce yeni tutarı görür.
    await db.query(`UPDATE pos_coupon_codes SET reserved_until = now() - interval '1 minute' WHERE promotion_id = $1`, [p.id]);
    expect(await statusOf(p.id, code)).toBe('AVAILABLE');
    let c = (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(code))).ticket;
    const stale = await post(tb(), b, payBody(b));
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'POS_PROMO_CHANGED', total: 20_000, ticket: { status: 'OPEN', payments: [] } });
    c = await pay(M(), c);
    expect(await codes(p.id)).toMatchObject({ rows: [{ status: 'USED', ticketNumber: c.number, cashier: 'Mine Müdür' }], counts: { USED: 1 } });
    const again = await post(M(), await ticketWith(M(), [[burgerId, 1]]), use(code));
    expect(again.body).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'USED' });
    // Tam iade kodu geri verir.
    c = (await cmd(M(), c, { type: 'REFUND', lines: [{ lineId: c.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' })).ticket;
    expect(c.refundedTotal).toBe(18_000);
    expect(await statusOf(p.id, code)).toBe('AVAILABLE');
  });

  it('kupon kaldırılınca kod serbest kalır; aynı kampanyanın ikinci kodu aynı adisyona girmez; tekrar gönderilen istek ikinci kodu yakmaz', async () => {
    const p = await create({ name: 'Bir adisyona bir kod', itemIds: [burgerId] });
    const [x, y] = await some(p.id, 2);
    let t = await ticketWith(M(), [[burgerId, 1]]);
    const body = { clientOpId: randomUUID(), version: t.version, ...use(x) };
    t = (await M().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body.ticket;
    expect((await M().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body.ticket.version).toBe(t.version);
    expect((await post(M(), t, use(y))).body.code).toBe('POS_PROMO_ALREADY_SELECTED');
    expect(await codes(p.id)).toMatchObject({ counts: { RESERVED: 1, AVAILABLE: 1 } });
    t = (await cmd(M(), t, { type: 'REMOVE_PROMOTION', promotionId: p.id })).ticket;
    expect([t.total, await statusOf(p.id, x)]).toEqual([20_000, 'AVAILABLE']);
    // Kampanya koşulu tutmadan ödenen adisyon kodu yakmaz.
    const other = (await cmd(M(), await ticketWith(M(), [[kolaId, 1]]), use(x))).ticket;
    await pay(M(), other);
    expect(await statusOf(p.id, x)).toBe('AVAILABLE');
  });

  it('ücretsiz ürün kodu ürünü yüzde 100 indirimle verir; puan istemez, ikram ve kampanya raporunda görünür', async () => {
    expect((await create({ name: 'Ürünsüz', effectType: 'FREE_ITEM', effectValue: undefined }, 400)).code).toBe('POS_PROMO_INVALID');
    expect((await create({ name: 'Otomatik', applyMode: 'AUTO', couponKind: undefined, effectType: 'FREE_ITEM', effectValue: undefined, itemIds: [kolaId] }, 400)).code).toBe('POS_PROMO_INVALID');
    const p = await create({ name: 'Bedava kola', effectType: 'FREE_ITEM', effectValue: undefined, itemIds: [kolaId] });
    const [code] = await some(p.id);
    let t = (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(code))).ticket;
    expect(t).toMatchObject({ total: 20_000, promotions: [expect.objectContaining({ applied: false })] });
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: kolaId, quantity: 2 })).ticket;
    expect(t).toMatchObject({ total: 24_000, promoTotal: 4_000 });
    t = await pay(M(), t);
    const report = (await M().get('/pos/reports/x').expect(200)).body;
    const rows = report.operations.filter((o: any) => o.name === 'Bedava kola');
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'APPLY_PROMOTION', reason: 'Kupon', quantity: 1, total: 4_000 }),
      expect.objectContaining({ type: 'TREAT', reason: 'Ücretsiz ürün kuponu', quantity: 1, total: 4_000 }),
    ]));
    const treats = (await api(A).get('/sales-reports/treats').query({ branchId: A.branchId }).expect(200)).body;
    expect(treats.rows).toEqual([expect.objectContaining({ label: 'Kola', quantity: 1, value: 4_000 })]);
    const row = (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions.find((x: any) => x.id === p.id);
    expect(row.stats.allTime).toMatchObject({ tickets: 1, items: 1, discount: 4_000 });

    // Birleşen otomatik kampanya aynı satıra girse de bedava adet ikram raporunda durur.
    const stack = await create({ name: 'A bedava kola', effectType: 'FREE_ITEM', effectValue: undefined, itemIds: [kolaId], stackable: true });
    const auto = await create({ name: 'B kola yüzde', applyMode: 'AUTO', couponKind: undefined, itemIds: [kolaId], stackable: true });
    t = (await cmd(M(), await ticketWith(M(), [[kolaId, 2]]), use((await some(stack.id))[0]))).ticket;
    expect(t.total).toBe(3_600);
    await pay(M(), t);
    await api(A).patch(`${P}/${auto.id}`).send({ archived: true }).expect(200);
    expect((await api(A).get('/sales-reports/treats').query({ branchId: A.branchId }).expect(200)).body.rows).toEqual([expect.objectContaining({ label: 'Kola', quantity: 2, value: 8_000 })]);
  });

  it('yalnız ücretsiz ürün olan adisyon ödemesiz kapanır, kod kullanılır; yeniden açılınca geri döner', async () => {
    const p = await create({ name: 'Yalnız kola', effectType: 'FREE_ITEM', effectValue: undefined, itemIds: [kolaId] });
    const [code] = await some(p.id);
    let t = (await cmd(M(), await ticketWith(M(), [[kolaId, 1]]), use(code))).ticket;
    expect(t.total).toBe(0);
    t = (await cmd(M(), t, { type: 'CLOSE' })).ticket;
    expect([t.status, await statusOf(p.id, code)]).toEqual(['PAID', 'USED']);
    await cmd(M(), t, { type: 'REOPEN', reason: 'Yanlış kapatıldı' });
    expect(await statusOf(p.id, code)).toBe('RESERVED');
  });

  it('süresi dolan kodu öteki kasa girerken ilk adisyon öderse kod yalnız birinde indirim yapar', async () => {
    const p = await create({ name: 'Süresi dolan', itemIds: [burgerId] });
    for (const code of await some(p.id, 4)) {
      const a = (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(code))).ticket;
      await db.query(`UPDATE pos_coupon_codes SET reserved_until = now() - interval '1 minute' WHERE promotion_id = $1`, [p.id]);
      const b = await ticketWith(K(), [[burgerId, 1]]);
      const [x, y] = await Promise.all([post(M(), a, payBody(a)), post(K(), b, use(code))]);
      expect([[200, 400], [409, 200]]).toContainEqual([x.status, y.status]);
      if (y.status === 200) expect((await pay(K(), y.body.ticket)).total).toBe(18_000);
      expect(await statusOf(p.id, code)).toBe('USED');
    }
    const { n } = (await db.query(`SELECT count(*)::int AS n FROM pos_tickets WHERE status = 'PAID' AND promo_notes @> $1::jsonb`, [JSON.stringify([{ promotionId: p.id, applied: true }])])).rows[0];
    expect(n).toBe(4);
  });

  it('liste durum, tarih, adisyon ve kasiyerle süzülür; CSV ve Excel iner; kullanılmamış kod iptal edilir', async () => {
    const p = await create({ name: 'Süzgeç', itemIds: [burgerId] });
    const [used, held, free, free2] = await some(p.id, 4);
    const paid = await pay(M(), (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(used))).ticket);
    await cmd(K(), await ticketWith(K(), [[burgerId, 1]]), use(held));
    const found = async (q: Record<string, unknown>) => (await codes(p.id, q)).rows.map((r: any) => r.code).sort();
    expect(await found({ status: 'USED' })).toEqual([used]);
    expect(await found({ status: 'RESERVED' })).toEqual([held]);
    expect(await found({ ticket: paid.number })).toEqual([used]);
    expect(await found({ cashier: 'mine' })).toEqual([used, held].sort());
    expect(await found({ cashier: 'başkası' })).toEqual([]);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
    const today = day.format(new Date());
    expect(await found({ from: today, to: today })).toHaveLength(4);
    expect(await found({ to: day.format(new Date(Date.now() - 86_400_000)) })).toEqual([]);

    const list = (await codes(p.id)).rows;
    const idOf = (code: string) => list.find((r: any) => r.code === code).id;
    // Kullanılan ve adisyonda duran kod iptal edilmez.
    const cancelled = (await api(A).post(`${P}/${p.id}/coupons/cancel`).send({ ids: [used, held, free].map(idOf) }).expect(200)).body;
    expect(cancelled).toEqual({ cancelled: 1 });
    expect(await statusOf(p.id, free)).toBe('CANCELLED');
    expect((await post(M(), await ticketWith(M(), [[burgerId, 1]]), use(free))).body).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'CANCELLED' });
    expect((await api(A).post(`${P}/${p.id}/coupons/cancel`).send({ batchId: list[0].batchId }).expect(200)).body).toEqual({ cancelled: 1 });
    expect(await statusOf(p.id, free2)).toBe('CANCELLED');

    const csv = await api(A).get(`${P}/${p.id}/coupons/export`).query({ format: 'csv', status: 'USED' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.trim().split('\r\n')).toHaveLength(2);
    expect(csv.text).toContain(used);
    const xlsx = await api(A).get(`${P}/${p.id}/coupons/export`).query({ format: 'xlsx' }).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect((xlsx.body as Buffer).toString('utf8')).toContain(held);
  });

  it('ön ekli kod: üretilir, ön ekiyle basılır, her yazımla kasada geçer, ortasından da aranır; kötü ön ek üretilmez', async () => {
    const p = await create({ name: 'Yaz broşürü', itemIds: [burgerId] });
    const make = (prefix: unknown, status = 201) => api(A).post(`${P}/${p.id}/coupons`).send({ requestId: randomUUID(), count: 3, prefix }).expect(status);
    await make('indirim');
    const [x, y, z] = (await codes(p.id)).rows.map((r: any) => r.code);
    for (const code of [x, y, z]) expect(code).toMatch(/^INDIRIM-[2-9A-HJ-KM-NP-TV-Z]{5}-[2-9A-HJ-KM-NP-TV-Z]{5}$/);
    // Türkçe klavye büyük harfte İ yazar; ön ekte I sayılır.
    const typed = x.replace('INDIRIM', 'İndırım').replace(/-/g, ' ');
    expect((await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(typed))).ticket.total).toBe(18_000);
    // Yırtık broşür: elde yalnız kodun sonu var.
    expect((await codes(p.id, { q: y.slice(-5).toLowerCase() })).rows.map((r: any) => r.code)).toEqual([y]);
    expect((await codes(p.id, { q: 'indirim' })).total).toBe(3);
    // Rastgele bölüm ön ekten bağımsızdır: yalnız ön eki yazan kod bulamaz.
    expect((await post(M(), await ticketWith(M(), [[burgerId, 1]]), use('INDIRIM'))).body).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'NOT_FOUND' });
    for (const bad of ['UZUNONEK1', 'KIŞ', 'A_B', '%', 5]) await make(bad, 400);
    // Boş ön ek, ön eksiz kod demektir.
    await make('');
    await make(null);
    expect((await codes(p.id)).total).toBe(9);
    const csv = await api(A).get(`${P}/${p.id}/coupons/export`).query({ format: 'csv' }).expect(200);
    expect(csv.text).toContain(y);
  });

  it('oluşturma ve kullanım tarihi ayrı gelir; liste seçilen sütuna göre sıralanır, sayfalar örtüşmez', async () => {
    const p = await create({ name: 'Sıralı', itemIds: [burgerId] });
    const older = (await generate(p.id, 30)).batch;
    const newer = (await generate(p.id, 30)).batch;
    await db.query(`UPDATE pos_coupon_batches SET created_at = created_at - interval '2 days' WHERE id = $1`, [older.id]);
    const [first, second] = (await codes(p.id, { batchId: older.id })).rows.map((r: any) => r.code);
    await pay(M(), (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(first))).ticket);
    await pay(M(), (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(second))).ticket);
    await cmd(K(), await ticketWith(K(), [[burgerId, 1]]), use((await codes(p.id, { batchId: newer.id })).rows[0].code));
    const list = async (sort: string, dir: string, page = 1) => (await codes(p.id, { sort, dir, page })).rows;
    const byUse = await list('usedAt', 'desc');
    // Kullanılmayan ve adisyonda duran kodun kullanım tarihi boştur, hep sonda durur.
    expect(byUse.slice(0, 3).map((r: any) => [r.code, r.usedAt !== null])).toEqual([[second, true], [first, true], [byUse[2].code, false]]);
    expect((await list('usedAt', 'asc')).slice(0, 2).map((r: any) => r.code)).toEqual([first, second]);
    expect(byUse[0].createdAt < byUse[0].usedAt).toBe(true);
    const all = [...await list('createdAt', 'asc'), ...await list('createdAt', 'asc', 2)];
    expect(all.map((r: any) => r.batchId)).toEqual([...Array(30).fill(older.id), ...Array(30).fill(newer.id)]);
    expect(new Set(all.map((r: any) => r.id)).size).toBe(60);
    const byCode = (await list('code', 'asc')).map((r: any) => r.code);
    expect(byCode).toEqual([...byCode].sort());
    await api(A).get(`${P}/${p.id}/coupons`).query({ sort: 'cashier' }).expect(400);
    const csv = await api(A).get(`${P}/${p.id}/coupons/export`).query({ format: 'csv', sort: 'usedAt', dir: 'desc' }).expect(200);
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toContain('Oluşturulma tarihi');
    expect(lines[0]).toContain('Kullanılma tarihi');
    expect(lines[1]).toContain(second);
  });

  it('kodların sonucu: kullanılan, hesabın tutarı, indirim; üyenin ilk gelişi ve sonra dönmesi', async () => {
    const id = (await create({ name: 'Sonuçlu' })).id;
    const result = async (query: object = {}) => (await api(A).get(`${P}/${id}/coupons/result`).query(query).expect(200)).body;
    const [x, y, z] = await some(id, 4);
    expect((await codes(id)).results).toBe(true);
    expect(await result()).toEqual({ made: 4, claimed: 0, used: 0, sales: 0, discount: 0, currency: 'TRY', members: 0, first: 0, back: 0 });
    const tickets: any[] = [];
    for (const code of [x, y, z]) tickets.push(await pay(M(), (await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(code))).ticket));
    expect(await result()).toMatchObject({ used: 3, sales: 54_000, discount: 6_000, members: 0 });
    // İki üye: biri eskiden geliyordu ve döndü, öteki ilk kez geldi. Üçüncü hesabın üyesi bilinmiyor.
    const member = async (name: string) => (await db.query(`INSERT INTO loyalty_members (id, account_id, business_id, code, name, created_by_name, consent_at, updated_at, created_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'Deneme', now(), now(), now() - interval '60 days') RETURNING id`, [A.accountId, A.businessId, randomUUID().slice(0, 8), name])).rows[0].id as string;
    const [old, fresh] = [await member('Eski'), await member('Yeni')];
    for (const [i, who] of [[0, old], [1, fresh]] as const) {
      await db.query(`UPDATE pos_coupon_codes SET member_id = $2, claimed_at = now() WHERE ticket_id = $1`, [tickets[i].id, who]);
      await db.query(`UPDATE sales SET business_date = business_date - 5 WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [tickets[i].id]);
    }
    const visit = (who: string, days: number) => db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, kind, points, created_by_name, created_at) VALUES (gen_random_uuid(), $1, $2, $3, 'EARN', 1, 'Deneme', now() - $4::int * interval '1 day')`, [A.accountId, A.businessId, who, days]);
    await visit(old, 20); await visit(old, 1);
    await db.query('UPDATE pos_tickets SET refunded_total = total / 2 WHERE id = $1', [tickets[2].id]);
    expect(await result()).toEqual({ made: 4, claimed: 2, used: 3, sales: 45_000, discount: 5_000, currency: 'TRY', members: 2, first: 1, back: 1 });
    const other = (await generate(id, 2)).batch.id;
    expect(await result({ batchId: other })).toMatchObject({ made: 2, used: 0, members: 0 });
    await api(A).get(`${P}/${id}/coupons/result`).query({ batchId: 'x' }).expect(400);
    await api(manager).get(`${P}/${id}/coupons/result`).expect(403);
  });

  it('kesintide kod kabul edilmez; eski ortak kod aynen çalışır; art arda yanlış kod bir süre durdurur', async () => {
    const p = await create({ name: 'Sınırlı deneme', itemIds: [burgerId] });
    const [code] = await some(p.id);
    await create({ name: 'Ortak kupon', couponKind: undefined, couponCode: 'YAZ10', itemIds: [burgerId] });
    const t = await ticketWith(K(), [[burgerId, 1]]);
    expect((await post(K(), t, { ...use(code), offline: true, clientAt: new Date().toISOString() })).body.code).toBe('POS_COUPON_OFFLINE');
    expect((await cmd(K(), await ticketWith(K(), [[burgerId, 1]]), use('yaz10'))).ticket.total).toBe(18_000);
    expect((await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use('YAZ10'))).ticket.total).toBe(18_000);
    for (let i = 0; i < 10; i++) expect((await post(K(), t, use(`YANLIS${i}`))).body).toMatchObject({ code: 'POS_COUPON_INVALID', reason: 'NOT_FOUND' });
    const locked = await post(K(), t, use(code));
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('POS_COUPON_LOCKED');
    // Sınır denemeyi yapan kasayadır; öteki kasa çalışır.
    expect((await cmd(M(), await ticketWith(M(), [[burgerId, 1]]), use(code))).ticket.total).toBe(18_000);
  });

  it('yanlış kod sayacı veritabanındadır: başka sunucunun saydığını görür, aynı anda gelenleri sayar, süre dolunca açılır', async () => {
    const p = await create({ name: 'Ortak sayaç', itemIds: [burgerId] });
    const [code, code2] = await some(p.id, 2);
    await db.query('DELETE FROM pos_coupon_misses');
    const opened = await ticketWith(K(), [[burgerId, 1]]);
    const good = { ...use(code2), clientOpId: randomUUID() };
    const first = await post(K(), opened, good);
    expect(first.status).toBe(200);
    const t = first.body.ticket;
    // Aynı anda 14 yanlış kod: 10'u denenir, gerisi durdurulur.
    const wrong = await Promise.all(Array.from({ length: 14 }, (_, i) => post(K(), t, use(`YANLIS${i}`))));
    expect(wrong.filter((r) => r.body.reason === 'NOT_FOUND')).toHaveLength(10);
    expect(wrong.filter((r) => r.status === 429 && r.body.code === 'POS_COUPON_LOCKED')).toHaveLength(4);
    const { rows } = await db.query('SELECT account_id, actor_id, count FROM pos_coupon_misses');
    expect(rows).toHaveLength(1);
    // Kilitliyken tekrar gelen, işlenmiş komut kayıtlı sonucunu alır.
    expect((await post(K(), opened, good)).body).toMatchObject({ duplicate: true });
    // Süre dolunca sayaç baştan başlar.
    await db.query(`UPDATE pos_coupon_misses SET window_started_at = window_started_at - interval '11 minutes'`);
    expect((await post(K(), t, use('YANLISTEK'))).body).toMatchObject({ reason: 'NOT_FOUND' });
    expect((await db.query('SELECT count FROM pos_coupon_misses')).rows).toEqual([{ count: 1 }]);
    // Başka sunucunun yazdığı sayaç bu sunucuda da geçerlidir.
    await db.query('UPDATE pos_coupon_misses SET count = 10');
    const other = await ticketWith(K(), [[burgerId, 1]]);
    expect((await post(K(), other, use(code))).body.code).toBe('POS_COUPON_LOCKED');
    await db.query('DELETE FROM pos_coupon_misses');
    expect((await cmd(K(), other, use(code))).ticket.total).toBe(18_000);
    expect((await db.query('SELECT 1 FROM pos_coupon_misses')).rows).toEqual([]);
  });

  it('yetkisiz kişi ve yalnız şube yetkili müdür kod üretemez, göremez, indiremez, iptal edemez', async () => {
    const p = await create({ name: 'Yetki', itemIds: [burgerId] });
    for (const role of ['Personel', 'Şube Müdürü']) {
      const who = api(await invite(role, [{ branchId: A.branchId }], `${role} Kişi`), A);
      await who.post(`${P}/${p.id}/coupons`).send({ requestId: randomUUID(), count: 1 }).expect(403);
      await who.get(`${P}/${p.id}/coupons`).expect(403);
      await who.get(`${P}/${p.id}/coupons/export`).expect(403);
      await who.post(`${P}/${p.id}/coupons/cancel`).send({ ids: [randomUUID()] }).expect(403);
    }
  });

  it('başka işletme kodu göremez, kullanamaz, üretemez', async () => {
    const p = await create({ name: 'Yalıtım', itemIds: [burgerId] });
    const [code] = await some(p.id);
    const B = await signup(app, 'Komşu Büfe');
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).get(`${P}/${p.id}/coupons`).expect(404);
    await api(B, B).post(`${P}/${p.id}/coupons`).send({ requestId: randomUUID(), count: 5 }).expect(404);
    await api(B, B).post(`${P}/${p.id}/coupons/cancel`).send({ ids: [randomUUID()] }).expect(404);
    await api(B, B).get(`${P}/${p.id}/coupons/export`).expect(404);
    expect(await statusOf(p.id, code)).toBe('AVAILABLE');
    const rls = (await db.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('pos_coupon_batches', 'pos_coupon_codes') ORDER BY 1`)).rows;
    expect(rls).toEqual(['pos_coupon_batches', 'pos_coupon_codes'].map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
  });
});
