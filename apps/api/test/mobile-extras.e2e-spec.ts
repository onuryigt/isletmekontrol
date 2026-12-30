import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { MobileClock } from '../src/mobile-app/mobile-clock';
import { MobileExtrasService } from '../src/mobile-app/mobile-extras.service';
import { MOBILE_PUSH_SENDER, MemoryPushSender } from '../src/mobile-app/web-push';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

/** Müşteri uygulaması ikinci tur: hediye kataloğu, uygulamadan sipariş, değerlendirme, şubeler, otomatik bildirim, raporlar. */
describe('Müşteri uygulaması · ikinci tur', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let appToken: string;
  let push: MemoryPushSender;
  const http = () => request(app.getHttpServer());
  const appH = () => ({ 'x-app-token': appToken });
  const q = () => ({ businessId: a.businessId });
  const join = async (name: string) => (await http().post('/mobile-app/join').set(appH()).send({ name, consent: true }).expect(201)).body as { code: string; session: string };
  const me = async (s: string) => (await http().get('/mobile-app/me').set('x-member-session', s).expect(200)).body;
  const extras = async (s: string) => (await http().get('/mobile-app/extras').set('x-member-session', s).expect(200)).body;
  const sub = () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    return { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(8).toString('hex'), p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    push = app.get(MOBILE_PUSH_SENDER);
    a = await deliveryKit(app, 'Uygulama A');
    b = await deliveryKit(app, 'Uygulama B');
    for (const k of [a, b]) {
      await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
      await k.api.put('/loyalty/program').send({ businessId: k.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    }
    appToken = (await a.api.get('/mobile-admin').query(q()).expect(200)).body.appToken;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('bildirim imza anahtarı veritabanında şifreli durur', async () => {
    const home = (await http().get('/mobile-app/home').set(appH()).expect(200)).body;
    const row = (await db.query('SELECT public_key, private_key FROM mobile_push_keys WHERE account_id = $1', [a.accountId])).rows[0];
    expect(row.public_key).toBe(home.pushPublicKey);
    expect(row.private_key).toMatch(/^p1\./);
    // İlk turdan kalan düz kayıt ilk kullanımda şifrelenir.
    const plain = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg' + 'a'.repeat(10);
    await db.query('UPDATE mobile_push_keys SET private_key = $2 WHERE account_id = $1', [a.accountId, plain]);
    await http().get('/mobile-app/home').set(appH()).expect(200);
    expect((await db.query('SELECT private_key FROM mobile_push_keys WHERE account_id = $1', [a.accountId])).rows[0].private_key).toMatch(/^p1\./);
    // Geçerli anahtarı geri koy (sonraki gönderimler için).
    await db.query('DELETE FROM mobile_push_keys WHERE account_id = $1', [a.accountId]);
  });

  it('hediye kataloğu: puanla alınır, kasada kodla teslim edilir; stok, kişi sınırı, ziyaret eşiği; iptal ve süre dolunca puan iadesi', async () => {
    const coffee = (await a.api.post('/mobile-admin/catalog').query(q()).send({ name: 'Bedava kahve', points: 300, stock: 2, perMemberLimit: 1, validDays: 7 }).expect(201)).body;
    const vip = (await a.api.post('/mobile-admin/catalog').query(q()).send({ name: 'Tatlı', points: 100, minVisits: 5 }).expect(201)).body;
    const m = await join('Katalog Üye');
    const mid = (await me(m.session)).member.id;
    await a.api.post(`/loyalty/members/${mid}/adjust`).send({ points: 1000, note: 'Başlangıç' }).expect(201);
    const h = { 'x-member-session': m.session };
    const x = await extras(m.session);
    expect(x.catalog.find((c: { id: string }) => c.id === vip.id).locked).toBe(true);
    await http().post('/mobile-app/redemptions').set(h).send({ productId: vip.id }).expect(403);
    const r = (await http().post('/mobile-app/redemptions').set(h).send({ productId: coffee.id }).expect(201)).body;
    expect(r.code).toMatch(/^\d{6}$/);
    expect(r.balance).toBe(700);
    await http().post('/mobile-app/redemptions').set(h).send({ productId: coffee.id }).expect(409);
    // Kasada teslim.
    const done = (await a.api.post('/mobile-admin/redeem').send({ ...q(), code: r.code, branchId: a.branchId }).expect(200)).body;
    expect(done).toEqual(expect.objectContaining({ productName: 'Bedava kahve', memberName: expect.stringContaining('Katalog Üye') }));
    await a.api.post('/mobile-admin/redeem').send({ ...q(), code: r.code }).expect(404);
    // Başka hesap kodu göremez.
    await b.api.post('/mobile-admin/redeem').send({ businessId: b.businessId, code: r.code }).expect(404);

    // İptal: puan ve stok geri.
    const m2 = await join('İkinci Üye');
    const m2id = (await me(m2.session)).member.id;
    await a.api.post(`/loyalty/members/${m2id}/adjust`).send({ points: 500, note: 'Başlangıç' }).expect(201);
    const r2 = (await http().post('/mobile-app/redemptions').set('x-member-session', m2.session).send({ productId: coffee.id }).expect(201)).body;
    const cat1 = (await a.api.get('/mobile-admin/catalog').query(q()).expect(200)).body;
    expect(cat1.products.find((p: { id: string }) => p.id === coffee.id).stock).toBe(0);
    const m3 = await join('Üçüncü Üye');
    const m3id = (await me(m3.session)).member.id;
    await a.api.post(`/loyalty/members/${m3id}/adjust`).send({ points: 500, note: 'Başlangıç' }).expect(201);
    await http().post('/mobile-app/redemptions').set('x-member-session', m3.session).send({ productId: coffee.id }).expect(409);
    const back = (await http().post(`/mobile-app/redemptions/${r2.id}/cancel`).set('x-member-session', m2.session).expect(200)).body;
    expect(back.balance).toBe(500);

    // Süresi dolan kod: zamanlayıcı puanı iade eder.
    const r3 = (await http().post('/mobile-app/redemptions').set('x-member-session', m3.session).send({ productId: coffee.id }).expect(201)).body;
    await db.query(`UPDATE mobile_gift_redemptions SET expires_at = now() - interval '1 hour' WHERE id = $1`, [r3.id]);
    await app.get(MobileClock).tick();
    expect((await me(m3.session)).member.balance).toBe(500);
    const mine = (await extras(m3.session)).redemptions;
    expect(mine[0]).toEqual(expect.objectContaining({ status: 'EXPIRED', code: null }));
    // Hediye, iadesi ve elle düzeltme aynı türdedir; kaynakları ayrıdır.
    const sources = (await db.query('SELECT kind::text, source, points FROM loyalty_transactions WHERE member_id = $1 ORDER BY created_at', [m3id])).rows;
    expect(sources).toEqual([{ kind: 'ADJUST', source: 'MANUAL', points: 500 }, { kind: 'ADJUST', source: 'GIFT', points: -300 }, { kind: 'ADJUST', source: 'GIFT_RETURN', points: 300 }]);
    const cat2 = (await a.api.get('/mobile-admin/catalog').query(q()).expect(200)).body;
    expect(cat2.redemptions.find((x2: { id: string }) => x2.id === r3.id).status).toBe('EXPIRED');
    // Geçmişi olan hediye silinmez, katalogdan kalkar.
    expect((await a.api.delete(`/mobile-admin/catalog/${coffee.id}`).query(q()).expect(200)).body.archived).toBe(true);
  });

  it('uygulamadan masa siparişi mevcut QR ucundan geçer; adisyona kart yazılır; değerlendirme ve panel yanıtı bildirim olur', async () => {
    const table = await a.table();
    await a.save('/menu', { ...defaults.qr, published: true, orders: true });
    const menuToken = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
    await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200);
    const menu = (await http().get('/pos/qr').set('x-menu-token', menuToken).expect(200)).body;
    const session = randomUUID();
    const requestId = randomUUID();
    const placed = (await http().post('/pos/qr/order').set('x-menu-token', menuToken).send({ session, ticketToken: menu.ticketToken, requestId, lines: [a.line] }).expect(201)).body;
    // Garson onayı (mevcut QR akışı); onaylanan satırlar adisyona yazılır.
    await a.post('/qr/' + placed.id, { approve: true });
    const m = await join('Masadaki Üye');
    const h = { 'x-member-session': m.session };
    await http().post('/mobile-app/push').set(h).send(sub()).expect(200);
    // Başka oturumun siparişi bağlanamaz.
    await http().post('/mobile-app/orders').set(h).send({ menuToken, session: randomUUID(), requestId }).expect(404);
    const linked = (await http().post('/mobile-app/orders').set(h).send({ menuToken, session, requestId }).expect(201)).body;
    expect(linked.cardLinked).toBe(true);
    const ticket = (await db.query('SELECT customer_ref FROM pos_tickets WHERE id = (SELECT ticket_id FROM mobile_orders WHERE id = $1)', [linked.id])).rows[0];
    expect(ticket.customer_ref).toBe(`c:${m.code}`);
    // Başka üye aynı siparişi alamaz.
    const other = await join('Başka Üye');
    await http().post('/mobile-app/orders').set('x-member-session', other.session).send({ menuToken, session, requestId }).expect(409);
    const x = await extras(m.session);
    expect(x.orders).toEqual([expect.objectContaining({ id: linked.id, payMode: 'CASHIER', cardLinked: true, total: 10000 })]);
    expect(x.badges.find((bd: { id: string }) => bd.id === 'MOBIL').earned).toBe(true);
    const panelOrders = (await a.api.get('/mobile-admin/orders').query(q()).expect(200)).body.items;
    expect(panelOrders).toHaveLength(1);

    await http().post('/mobile-app/ratings').set(h).send({ kind: 'ORDER', refId: linked.id, stars: 2, productStars: 6 }).expect(400);
    await http().post('/mobile-app/ratings').set(h).send({ kind: 'ORDER', refId: linked.id, stars: 2, productStars: 1, serviceStars: 5, comment: 'Soğuktu' }).expect(201);
    const mine = (await http().get('/mobile-app/extras').set(h).expect(200)).body;
    expect(mine.rateParts).toBe(true);
    expect(mine.ratings[0]).toMatchObject({ stars: 2, productStars: 1, serviceStars: 5 });
    await http().post('/mobile-app/ratings').set(h).send({ kind: 'ORDER', refId: linked.id, stars: 5 }).expect(409);
    await http().post('/mobile-app/ratings').set('x-member-session', other.session).send({ kind: 'ORDER', refId: linked.id, stars: 5 }).expect(404);
    const ratings = (await a.api.get('/mobile-admin/ratings').query(q()).expect(200)).body;
    expect(ratings.average).toBe(2);
    const before = push.sent.length;
    const replied = (await a.api.post(`/mobile-admin/ratings/${ratings.items[0].id}/reply`).send({ ...q(), reply: 'Özür dileriz, bir sonraki kahve bizden.' }).expect(200)).body;
    expect(replied.notified).toBe(true);
    expect(push.sent.length).toBe(before + 1);
    expect((await extras(m.session)).ratings[0].reply).toMatch(/Özür/);
  });

  it('şubeler: saat, açık mı, yol tarifi; gizli şube görünmez', async () => {
    await a.api.put(`/mobile-admin/branches/${a.branchId}`).query(q()).send({ hours: [{ day: 1, open: '25:00', close: '22:00' }] }).expect(400);
    const all = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '00:00', close: '23:59' }));
    await a.api.put(`/mobile-admin/branches/${a.branchId}`).query(q()).send({ hours: all, phone: '0212 555 11 22' }).expect(200);
    const list = (await http().get('/mobile-app/branches').set(appH()).expect(200)).body.items;
    const mine = list.find((x: { id: string }) => x.id === a.branchId);
    expect(mine).toEqual(expect.objectContaining({ phone: '0212 555 11 22', state: expect.objectContaining({ known: true }) }));
    await a.api.put(`/mobile-admin/branches/${a.branchId}`).query(q()).send({ hours: all, visible: false }).expect(200);
    expect((await http().get('/mobile-app/branches').set(appH()).expect(200)).body.items.find((x: { id: string }) => x.id === a.branchId)).toBeUndefined();
    await b.api.put(`/mobile-admin/branches/${a.branchId}`).query({ businessId: b.businessId }).send({ hours: [] }).expect(404);
  });

  it('otomatik bildirim: doğum günü (hediye puanla), tekrar etmez, üye kapatabilir; puanı sona erecek kuralı', async () => {
    const x = app.get(MobileExtrasService);
    await a.api.put('/mobile-admin/auto-rules/BIRTHDAY').query(q()).send({ active: true, days: 1, title: 'İyi ki doğdun {ad}', body: 'Kartına 200 puan ekledik.', bonusPoints: 200, sendHour: 10 }).expect(200);
    await a.api.put('/mobile-admin/auto-rules/EXPIRING').query(q()).send({ active: true, days: 7, title: 'Puanın gidiyor', body: '{ad}, puanların bitmek üzere.' }).expect(200);
    const m = await join('Doğan Kaya');
    const h = { 'x-member-session': m.session };
    await http().post('/mobile-app/push').set(h).send(sub()).expect(200);
    await http().put('/mobile-app/profile').set(h).send({ birthMonth: 2, birthDay: 30 }).expect(400);
    await http().put('/mobile-app/profile').set(h).send({ birthMonth: 3, birthDay: 14 }).expect(200);
    const off = await join('Kapatan Üye');
    await http().put('/mobile-app/profile').set('x-member-session', off.session).send({ birthMonth: 3, birthDay: 14, autoOff: true }).expect(200);
    const before = push.sent.length;
    // 14 Mart 2028 12:00 İstanbul (09:00 UTC); puan süresi penceresine kimse düşmez.
    const day = new Date('2028-03-14T09:00:00Z');
    expect(await x.runAutoRules(a.accountId, new Date('2028-03-14T05:00:00Z'))).toBe(0); // gönderim saatinden önce
    await x.runAutoRules(a.accountId, day);
    expect(push.sent.length).toBe(before + 1);
    expect(JSON.parse(push.sent.at(-1)!.payload).title).toBe('İyi ki doğdun Doğan');
    expect((await me(m.session)).member.balance).toBe(200);
    // Aynı gün ikinci çalıştırma ve aynı yıl tekrar gönderim yok.
    await db.query(`UPDATE mobile_auto_rules SET last_run_on = NULL WHERE account_id = $1`, [a.accountId]);
    await x.runAutoRules(a.accountId, day);
    expect(push.sent.length).toBe(before + 1);
    const rules = (await a.api.get('/mobile-admin/auto-rules').query(q()).expect(200)).body;
    expect(rules.items.find((r: { kind: string }) => r.kind === 'BIRTHDAY').active).toBe(true);
    expect(rules.weeklyCap).toBe(2);
    const log = (await a.api.get('/mobile-admin/deliveries').query({ ...q(), kind: 'AUTO' }).expect(200)).body.items;
    expect(log.some((d: { ruleKind: string }) => d.ruleKind === 'BIRTHDAY')).toBe(true);
  });

  it('puanı sona erecek kuralı kendi programı olan şubenin bakiyesine ve süresine de bakar', async () => {
    const x = app.get(MobileExtrasService);
    const programs = '/loyalty/branch-programs';
    const branchId = (await a.api.post('/branches').send({ ...q(), name: 'Sahil' }).expect(201)).body.id;
    await a.api.post(`${programs}/${branchId}/split`).send({ confirm: { cards: 0, balance: 0 } }).expect(200);
    const save = (expiryDays: number | null) => a.api.put(`${programs}/${branchId}`).send({ name: 'Sahil kartı', active: true, expiryDays }).expect(200);
    const rule = (status: number) => a.api.put('/mobile-admin/auto-rules/EXPIRING').query(q()).send({ active: true, days: 7, title: 'Puanın gidiyor', body: 'x', sendHour: 10 }).expect(status);
    const main = (await db.query(`SELECT expiry_days FROM loyalty_programs WHERE business_id = $1`, [a.businessId])).rows[0].expiry_days;
    await db.query(`UPDATE loyalty_programs SET expiry_days = NULL WHERE business_id = $1`, [a.businessId]);
    await save(null);
    await rule(400);
    await save(30);
    // Süre yalnız şubenin programında tanımlı.
    await rule(200);
    expect((await a.api.get('/mobile-admin/auto-rules').query(q()).expect(200)).body.expiryDays).toBe(30);

    const day = new Date('2029-05-10T09:00:00Z');
    const m = await join('Sahil Üyesi');
    await http().post('/mobile-app/push').set({ 'x-member-session': m.session }).send(sub()).expect(200);
    const id = (await me(m.session)).member.id;
    await db.query(`INSERT INTO loyalty_branch_wallets (id, account_id, member_id, branch_id, balance, last_activity_at) VALUES (gen_random_uuid(), $1, $2, $3, 500, $4)`, [a.accountId, id, branchId, new Date(day.getTime() - 25 * 86_400_000)]);
    const sent = async () => (await db.query(`SELECT 1 FROM mobile_auto_sends s JOIN mobile_auto_rules r ON r.id = s.rule_id WHERE s.member_id = $1 AND r.kind = 'EXPIRING'`, [id])).rowCount;
    await x.runAutoRules(a.accountId, day);
    expect(await sent()).toBe(1);
    await db.query(`UPDATE mobile_auto_rules SET last_run_on = NULL WHERE account_id = $1`, [a.accountId]);
    await x.runAutoRules(a.accountId, day);
    expect(await sent()).toBe(1);

    await db.query(`DELETE FROM loyalty_branch_wallets WHERE member_id = $1`, [id]);
    await a.api.post(`${programs}/${branchId}/join`).send({ confirm: { cards: 0, balance: 0 } }).expect(200);
    await db.query(`UPDATE loyalty_programs SET expiry_days = $2 WHERE business_id = $1`, [a.businessId, main]);
  });

  it('raporlar: etkin üye, kurulum, açılma oranı, hikâye görüntülenmesi, uygulama siparişi; önceki dönem ve günlük seyir', async () => {
    const story = (await a.api.post('/mobile-admin/contents').send({ ...q(), kind: 'STORY', title: 'Kış menüsü', imageUrl: 'https://cdn.example.com/k.webp' }).expect(201)).body;
    await http().post(`/mobile-app/contents/${story.id}/view`).set(appH()).expect(200);
    await http().post(`/mobile-app/contents/${story.id}/view`).set(appH()).expect(200);
    const rep = (await a.api.get('/mobile-admin/reports').query({ ...q(), days: 7 }).expect(200)).body;
    expect(rep.days).toBe(7);
    expect(rep.daily).toHaveLength(7);
    expect(rep.current.storyViews).toBe(2);
    expect(rep.current.activeMembers).toBeGreaterThanOrEqual(3);
    expect(rep.current.installs).toBeGreaterThanOrEqual(2);
    expect(rep.current.inAppOrders).toBe(1);
    expect(rep.current.inAppOrderTotal).toBe(10000);
    expect(rep.current.notificationsSent).toBeGreaterThanOrEqual(1);
    expect(rep.previous.storyViews).toBe(0);
    expect(rep.topContents[0]).toEqual(expect.objectContaining({ title: 'Kış menüsü', views: 2 }));
    await b.api.get('/mobile-admin/reports').query({ businessId: a.businessId }).expect(404);
  });
});
