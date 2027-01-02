/**
 * Kioskta üye girişi: kart kodu ve SMS koduyla tanıma, puanla ödeme,
 * kazanımın adisyon ödenince bir kez yazılması (simpra-satis-112,
 * simpra-musteri-baglanti-18). SMS sahte göndericiyle sınanır.
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { MemorySmsSender } from '../src/phone/sms';
import { defaults } from '../src/pos/delivery/settings';
import { phoneRefHash } from '../src/sales/customer-ref';
import { normalizePhone } from '../src/trial/trial';
import request from 'supertest';
import { createTestApp, testEnv, uniquePhone } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

const many = <T>(n: number, fn: (i: number) => PromiseLike<T>) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const wrong = (code: string) => (code === '123456' ? '654321' : '123456');

type Device = ReturnType<DeliveryKit['kit']['terminal']>;
type Session = { session: string; ticketToken: string };

describe('Kioskta üye girişi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let kiosk: Device, kiosk2: Device, foreign: Device;
  let burger: string, cash: string, loyaltyMethod: string;
  const sms = new MemorySmsSender();
  const path = '/pos/qr/kiosk';
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true, showRequestPrice: true };
  const codeFor = (phone: string) => sms.lastCode(normalizePhone(phone)!)!;
  const smsTo = (phone: string) => sms.sent.filter((m) => m.to === normalizePhone(phone)).length;

  async function device(k: DeliveryKit) {
    const t = await k.kit.pairedTerminal(k.owner, k.branchId, 'KIOSK ' + randomUUID().slice(0, 4));
    const profile = (await k.api.post('/pos/terminal-profiles').send({ businessId: k.businessId, name: 'Kiosk ' + randomUUID().slice(0, 4), role: 'KIOSK' }).expect(201)).body;
    await k.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    return k.kit.terminal(t.deviceToken);
  }
  async function setup(k: DeliveryKit) {
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const stationId = (await k.api.post('/pos/stations').send({ businessId: k.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
    await k.api.post('/pos/printers').send({ branchId: k.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    await k.save('/menu', menu);
  }
  const program = (body: object = {}) => a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 1000, ...body }).expect(200);
  const setKiosk = (dto: object, k = a) => k.api.put(k.panel + '/kiosk').send(dto).expect(200);
  async function member(name: string, points = 0, k = a) {
    const phone = uniquePhone();
    const m = (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, phone, consent: true }).expect(201)).body;
    if (points) await k.api.post(`/loyalty/members/${m.id}/adjust`).send({ points, note: 'açılış' }).expect(201);
    return { id: m.id as string, code: m.code as string, phone };
  }
  const balance = async (id: string) => (await db.query('SELECT balance FROM loyalty_members WHERE id=$1', [id])).rows[0].balance as number;
  const moves = async (id: string) => (await db.query(`SELECT kind, points, verified_by FROM loyalty_transactions WHERE member_id=$1 AND source='SALE' AND reversed_at IS NULL ORDER BY created_at`, [id])).rows as { kind: string; points: number; verified_by: string | null }[];
  const start = async (d = kiosk): Promise<Session> => { const m = (await d.get(path).expect(200)).body; return { session: m.session, ticketToken: m.ticketToken }; };
  const card = (s: Session, code: string, status = 200, d = kiosk) => d.post(path + '/member/card').send({ ...s, code }).expect(status);
  const send = (s: Session, phone: string, status = 200, d = kiosk) => d.post(path + '/member/code').send({ ...s, phone }).expect(status);
  const verify = (s: Session, code: string, d = kiosk) => d.post(path + '/member/verify').send({ ...s, code });
  const cart = (s: Session, extra: object = {}) => ({ ...s, requestId: randomUUID(), lines: [{ menuItemId: burger, quantity: 1 }], ...extra });
  const quote = async (s: Session, extra: object = {}, status = 201, d = kiosk) => (await d.post(path + '/quote').send(cart(s, extra)).expect(status)).body;
  const order = async (s: Session, extra: object = {}, status = 201, d = kiosk) => (await d.post(path + '/order').send(cart(s, extra)).expect(status)).body;
  const signedIn = async (m: { phone: string }, d = kiosk) => {
    const s = await start(d);
    await send(s, m.phone, 200, d);
    await verify(s, codeFor(m.phone), d).expect(200);
    expect((await db.query('SELECT phone_verified_at FROM loyalty_members WHERE right(phone, 10) = $1', [m.phone.replace(/\D/g, '').slice(-10)])).rows[0].phone_verified_at).not.toBeNull();
    return s;
  };
  /** Yeni kod beklemeden istenebilsin: bekleme süresi ayrı testte sınanır. */
  const forgetWaits = (m: { phone: string }) => db.query(`UPDATE pos_kiosk_members SET created_at = created_at - interval '30 hours' WHERE account_id=$1 AND phone_hash=$2`, [a.accountId, phoneRefHash(normalizePhone(m.phone)!)]);
  const ticketOf = async (requestId: string) => (await db.query('SELECT t.* FROM pos_qr_requests r JOIN pos_tickets t ON t.id = r.ticket_id WHERE r.id=$1', [requestId])).rows[0];
  const pay = async (ticketId: string, status = 200) => {
    const t = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
    const row = t.ticket ?? t;
    return (await a.t.post(`/pos/tickets/${ticketId}/commands`).send({ type: 'PAY', version: row.version, clientOpId: randomUUID(), paymentMethodId: cash }).expect(status)).body;
  };

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await deliveryKit(app, 'Kiosk Üye A');
    b = await deliveryKit(app, 'Kiosk Üye B');
    for (const k of [a, b]) await setup(k);
    await program();
    await b.api.put('/loyalty/program').send({ businessId: b.businessId, type: 'POINTS', active: true, name: 'Komşu', earnRateBp: 1000 }).expect(200);
    burger = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Burger', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    [kiosk, kiosk2, foreign] = [await device(a), await device(a), await device(b)];
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  describe('ayar', () => {
    it('kapalıyken menü, hesap ve sipariş bugünküyle aynıdır; giriş uçları reddeder', async () => {
      const m = await member('Ayar Üyesi');
      const menuNow = (await kiosk.get(path).expect(200)).body;
      expect(menuNow).not.toHaveProperty('kioskSettings');
      const s = { session: menuNow.session, ticketToken: menuNow.ticketToken };
      expect((await card(s, m.code, 403)).body.code).toBe('POS_KIOSK_MEMBER_OFF');
      expect((await send(s, m.phone, 403)).body.code).toBe('POS_KIOSK_MEMBER_OFF');
      expect(await quote(s)).not.toHaveProperty('loyalty');
      expect(await quote(s)).not.toHaveProperty('earn');
      const placed = await order(s);
      expect(Object.keys(placed).sort()).toEqual(['id', 'number', 'status']);
      expect((await ticketOf(placed.id)).customer_ref).toBeNull();
    });

    it('panel ayarı yazar; menü yalnız açık yolları gösterir', async () => {
      expect((await a.api.get(a.panel).expect(200)).body).toMatchObject({ acceptsKioskMembers: true });
      expect((await a.api.get(a.panel + '/kiosk').expect(200)).body).toMatchObject({ memberLogin: 'OFF', memberSpend: true });
      await a.api.put(a.panel + '/kiosk').send({ memberLogin: 'PHONE' }).expect(400);
      await b.api.put(a.panel + '/kiosk').send({ memberLogin: 'BOTH' }).expect(404);
      const login = async () => (await kiosk.get(path).expect(200)).body.kioskSettings?.memberLogin;
      await setKiosk({ memberLogin: 'CARD' });
      expect(await login()).toEqual({ card: true, sms: false, spend: false });
      await setKiosk({ memberLogin: 'BOTH' });
      expect(await login()).toEqual({ card: true, sms: true, spend: true });
      await setKiosk({ memberSpend: false });
      expect(await login()).toEqual({ card: true, sms: true, spend: false });
      await setKiosk({ memberSpend: null });
      // Program kapalıyken giriş de yoktur.
      await program({ active: false });
      expect(await login()).toBeUndefined();
      expect((await card(await start(), '12345678', 409)).body.code).toBe('LOYALTY_PROGRAM_INACTIVE');
      await program();
    });
  });

  describe('kart kodu', () => {
    it('sipariş adisyona üyeyle düşer, puan ödeme alınınca bir kez yazılır', async () => {
      const m = await member('Ayşe Yılmaz', 700);
      const s = await start();
      const view = (await card(s, ` ${m.code.slice(0, 4)}-${m.code.slice(4)} `)).body;
      expect(view).toMatchObject({ name: 'Ayşe Y.', method: 'CARD', balance: 700, canSpend: false, program: { type: 'POINTS', name: 'Kart' } });
      expect(JSON.stringify(view)).not.toContain(m.code);
      const q = await quote(s, { member: true });
      expect(q).toMatchObject({ subtotal: 10_000, total: 10_000, earn: { type: 'POINTS', points: 1_000 }, loyalty: { canSpend: false, reason: 'SMS_REQUIRED' } });
      const dto = cart(s, { member: true });
      const placed = (await kiosk.post(path + '/order').send(dto).expect(201)).body;
      expect(placed.loyalty).toEqual({ amount: 0, points: 0, remaining: 10_000, paid: false });
      const t = await ticketOf(placed.id);
      expect(t).toMatchObject({ customer_ref: 'c:' + m.code, status: 'OPEN', channel: 'QR_ORDER' });
      expect(t.customer_label).toBe(`Ayşe Y. · Kart ••${m.code.slice(-4)}`);
      expect(await moves(m.id)).toEqual([]);
      // Yanıtı kaybolan sipariş yinelenince aynı sonuç döner.
      expect((await kiosk.post(path + '/order').send(dto).expect(201)).body).toEqual(placed);
      await pay(t.id);
      expect(await moves(m.id)).toEqual([{ kind: 'EARN', points: 1_000, verified_by: null }]);
      expect(await balance(m.id)).toBe(1_700);
      expect((await kiosk.post(path + '/order').send(dto).expect(201)).body.id).toBe(placed.id);
      expect(await moves(m.id)).toHaveLength(1);
    });

    it('kartla giren üye kioskta puan harcayamaz; sipariş de yazılmaz', async () => {
      const m = await member('Kart Üyesi', 5_000);
      const s = await start();
      await card(s, m.code);
      expect((await order(s, { member: true, loyaltyAmount: 1_000 }, 409)).code).toBe('POS_KIOSK_LOYALTY_CHANGED');
      expect(await balance(m.id)).toBe(5_000);
      // Geri alınan sipariş girişi harcamaz: puansız sipariş geçer.
      expect((await order(s, { member: true })).loyalty.remaining).toBe(10_000);
    });

    it('SMS ile giren üye son kiosk siparişlerini görür; kartla giren, numaranın eski sahibi ve başka üye görmez', async () => {
      const m = await member('Geçen Sipariş'), other = await member('Öteki Üye');
      // Kod sınırı kiosk başınadır; öteki testlerin hakkı harcanmaz.
      const d = await device(a);
      const past = async (who: { phone: string }) => { await forgetWaits(who); const s = await start(d); await send(s, who.phone, 200, d); return { s, past: (await verify(s, codeFor(who.phone), d).expect(200)).body.past }; };
      const first = await past(m);
      expect(first.past).toEqual([]);
      await order(first.s, { member: true, lines: [{ menuItemId: burger, quantity: 2, note: 'Soğansız' }] }, 201, d);
      const again = await past(m);
      expect(again.past).toEqual([{ at: expect.any(String), times: 1, names: { [burger]: 'Burger' }, lines: [{ menuItemId: burger, quantity: 2, note: 'Soğansız' }] }]);
      await order(again.s, { member: true, lines: [{ menuItemId: burger, quantity: 2, note: 'Soğansız' }] }, 201, d);
      const o = await order((await past(m)).s, { member: true }, 201, d);
      expect((await past(m)).past.map((p: { times: number; lines: { quantity: number }[] }) => [p.times, p.lines[0].quantity])).toEqual([[1, 1], [2, 2]]);
      // Girişsiz verilen siparişe müşteri sonradan yazılırsa, kartla verilen sipariş gibi, bu listeye girmez.
      const note = 'Başkasına'; const lines = [{ menuItemId: burger, quantity: 5, note }];
      const guest = await order(await start(d), { lines }, 201, d);
      const gt = (await a.t.get('/pos/tickets/' + (await ticketOf(guest.id)).id).expect(200)).body;
      await a.t.post(`/pos/tickets/${(gt.ticket ?? gt).id}/commands`).send({ type: 'SET_CUSTOMER', version: (gt.ticket ?? gt).version, clientOpId: randomUUID(), customer: m.phone }).expect(200);
      expect((await ticketOf(guest.id)).customer_ref).toBe('p:' + phoneRefHash(normalizePhone(m.phone)!));
      const byCard = await start(d);
      await card(byCard, m.code, 200, d);
      await order(byCard, { member: true, lines }, 201, d);
      expect(JSON.stringify((await past(m)).past)).not.toContain(note);
      // İptal edilen sipariş önerilmez.
      await db.query(`UPDATE pos_tickets SET status='CANCELLED' WHERE id=(SELECT ticket_id FROM pos_qr_requests WHERE id=$1)`, [o.id]);
      expect((await past(m)).past).toHaveLength(1);
      const s = await start(d);
      expect((await card(s, m.code, 200, d)).body).not.toHaveProperty('past');
      expect((await past(other)).past).toEqual([]);
      // Numara başka üyeye geçince eski sahibinin siparişi yenisine görünmez.
      await a.api.patch('/loyalty/members/' + m.id).send({ phone: uniquePhone() }).expect(200);
      await a.api.patch('/loyalty/members/' + other.id).send({ phone: m.phone }).expect(200);
      expect((await past({ phone: m.phone })).past).toEqual([]);
    });

    it('giriş tek siparişte ve yalnız kendi oturumunda geçer; girişsiz üye siparişi reddedilir', async () => {
      const m = await member('Oturum Üyesi');
      const s = await start();
      await card(s, m.code);
      const other = await start();
      expect((await order(other, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
      expect((await quote(other, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
      await order(s, { loyaltyAmount: 100 }, 400);
      // Başka kioskun oturum anahtarı burada geçmez.
      await card(await start(kiosk2), m.code, 403);
      // Üye istemeden verilen sipariş üyeye yazılmaz.
      const placed = await order(s);
      expect((await ticketOf(placed.id)).customer_ref).toBeNull();
      // Süresi dolan giriş.
      const late = await start();
      await card(late, m.code);
      await db.query(`UPDATE pos_kiosk_members SET expires_at = now() at time zone 'utc' - interval '1 second' WHERE member_id=$1`, [m.id]);
      expect((await order(late, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
      // QR (masa) menüsünde üye alanı yoktur.
      const table = await a.table();
      const token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1];
      await request(app.getHttpServer()).post('/pos/qr/quote').set('x-menu-token', token).send(cart(s, { member: true })).expect(400);
    });

    it('başka hesabın kartı, silinen üye ve panel anahtarı kabul edilmez', async () => {
      const mine = await member('Silinecek Üye');
      const theirs = await member('Komşu Üye', 0, b);
      expect((await card(await start(), theirs.code, 404)).body.code).toBe('POS_KIOSK_MEMBER_NOT_FOUND');
      await setKiosk({ memberLogin: 'BOTH' }, b);
      const f = await start(foreign);
      expect((await card(f, mine.code, 404, foreign)).body.code).toBe('POS_KIOSK_MEMBER_NOT_FOUND');
      await card(f, theirs.code, 200, foreign);
      const s = await start();
      await card(s, mine.code);
      await a.api.delete('/loyalty/members/' + mine.id).expect(200);
      expect((await order(s, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
      expect((await db.query('SELECT 1 FROM pos_kiosk_members WHERE member_id=$1', [mine.id])).rows).toEqual([]);
      await request(app.getHttpServer()).post(path + '/member/card').send({ ...s, code: theirs.code }).expect(401);
    });

    it('iki günden eski giriş kayıtları, kaldırılan kioskunki de olsa sonraki girişte silinir', async () => {
      const m = await member('Eski Üye');
      await card(await start(kiosk2), m.code, 200, kiosk2);
      await db.query(`UPDATE pos_kiosk_members SET created_at = created_at - interval '3 days' WHERE member_id=$1`, [m.id]);
      await card(await start(), (await member('Yeni Üye')).code);
      expect((await db.query('SELECT 1 FROM pos_kiosk_members WHERE member_id=$1', [m.id])).rows).toEqual([]);
    });

    it('tanınmayan kart kodu sınırlanır: paralel 25 denemenin 10’u değerlendirilir, öteki kiosk etkilenmez', async () => {
      const m = await member('Sınır Üyesi');
      const d = await device(a);
      const s = await start(d);
      const res = await many(25, (i) => d.post(path + '/member/card').send({ ...s, code: 'YOK' + (1000 + i) }));
      expect(res.filter((r) => r.status === 404)).toHaveLength(10);
      const limited = res.filter((r) => r.status === 429);
      expect(limited).toHaveLength(15);
      expect(limited[0].body).toMatchObject({ code: 'POS_KIOSK_MEMBER_LIMIT' });
      expect(limited[0].body.retryAfterSec).toBeGreaterThan(0);
      await card(s, m.code, 429, d);
      await card(await start(), m.code);
    });
  });

  describe('SMS kodu', () => {
    it('kayıtlı olmayan numara aynı yanıtı ve aynı beklemeyi alır, SMS gitmez', async () => {
      const m = await member('Telefon Üyesi');
      const stranger = uniquePhone();
      const known = await start(), unknown = await start();
      const [r1, r2] = [await send(known, m.phone), await send(unknown, stranger)];
      expect(r1.body).toEqual({ sent: true, expiresInSeconds: 300, retryAfterSec: 60 });
      expect(r2.body).toEqual(r1.body);
      expect(smsTo(m.phone)).toBe(1);
      expect(smsTo(stranger)).toBe(0);
      for (const [s, p] of [[known, m.phone], [unknown, stranger]] as const) expect((await send(s, p, 429)).body.code).toBe('CODE_COOLDOWN');
      const code = codeFor(m.phone);
      expect((await verify(unknown, code).expect(400)).body).toMatchObject({ code: 'WRONG_CODE', attemptsLeft: 4 });
      expect((await verify(known, wrong(code)).expect(400)).body).toMatchObject({ code: 'WRONG_CODE', attemptsLeft: 4 });
      // Kod istendiği oturumda geçer.
      expect((await verify(await start(), code).expect(400)).body.code).toBe('CODE_EXPIRED');
      expect((await send(known, '0212 555 11 22', 400)).body.code).toBe('PHONE_INVALID');
      // Numara ve kod açık yazılmaz.
      expect(JSON.stringify((await db.query('SELECT * FROM pos_kiosk_members WHERE member_id=$1', [m.id])).rows)).not.toMatch(new RegExp(`${normalizePhone(m.phone)}|"${code}"`));
    });

    it('yanlış kod 5 denemede kilitlenir, doğru kod da geçmez; paralel istek sınırı aşamaz', async () => {
      const m = await member('Kilit Üyesi');
      const s = await start();
      await send(s, m.phone);
      const code = codeFor(m.phone);
      const res = await many(12, () => verify(s, wrong(code)));
      expect(res.filter((r) => r.body.code === 'WRONG_CODE')).toHaveLength(5);
      expect(res.filter((r) => r.body.code === 'CODE_LOCKED')).toHaveLength(7);
      expect((await verify(s, code).expect(400)).body.code).toBe('CODE_LOCKED');
      expect((await order(s, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
    });

    it('aynı numaraya iki kiosktan aynı anda tek SMS gider; kiosk başına saatlik sınır vardır', async () => {
      const m = await member('Bomba Üyesi');
      const [s1, s2] = [await start(), await start(kiosk2)];
      const res = await Promise.all([kiosk.post(path + '/member/code').send({ ...s1, phone: m.phone }), kiosk2.post(path + '/member/code').send({ ...s2, phone: m.phone })]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 429]);
      expect(smsTo(m.phone)).toBe(1);
      const d = await device(a);
      const s = await start(d);
      const all = [];
      for (let i = 0; i < 21; i++) all.push((await d.post(path + '/member/code').send({ ...s, phone: uniquePhone() })).body);
      expect(all.filter((r) => r.sent)).toHaveLength(20);
      expect(all[20].code).toBe('CODE_LIMIT');
    });

    it('SMS sağlayıcısı kapalıysa ve gönderim başarısızsa açık hata koduyla söylenir', async () => {
      const m = await member('Hata Üyesi');
      const s = await start();
      sms.failNext = true;
      expect((await send(s, m.phone, 409)).body.code).toBe('SMS_FAILED');
      expect((await verify(s, '123456').expect(400)).body.code).toBe('CODE_EXPIRED');
      Object.assign(sms, { enabled: false });
      try {
        expect((await send(s, m.phone, 409)).body.code).toBe('SMS_DISABLED');
        expect((await kiosk.get(path).expect(200)).body.kioskSettings.memberLogin).toEqual({ card: true, sms: false, spend: false });
      } finally { Object.assign(sms, { enabled: true }); }
    });
  });

  describe('puan harcama', () => {
    it('sadakat ödeme yöntemi yoksa hesap nedenini söyler', async () => {
      const m = await member('Yöntemsiz Üye', 2_000);
      const s = await signedIn(m);
      expect((await quote(s, { member: true })).loyalty).toEqual({ canSpend: false, reason: 'NO_METHOD' });
      loyaltyMethod = (await a.api.post('/pos/payment-methods').send({ businessId: a.businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body.id;
      expect((await quote(s, { member: true })).loyalty).toMatchObject({ canSpend: true, amount: 2_000 });
    });

    it('doğrulanan üye puanını kullanır, kalanını kasada öder: puan bir kez düşer, bir kez yazılır', async () => {
      const m = await member('Harcayan Üye', 3_000);
      const s = await signedIn(m);
      const before = (await db.query('SELECT count(*)::int AS n FROM pos_tickets WHERE branch_id=$1', [a.branchId])).rows[0].n;
      const q = await quote(s, { member: true });
      expect(q).toMatchObject({ total: 10_000, loyalty: { canSpend: true, reason: null, amount: 3_000, maxAmount: 3_000, exact: false, points: 3_000, remaining: 7_000 } });
      expect((await quote(s, { member: true, loyaltyAmount: 1_200 })).loyalty).toMatchObject({ amount: 1_200, points: 1_200, remaining: 8_800 });
      // Hesap hiçbir şey yazmaz.
      expect((await db.query('SELECT count(*)::int AS n FROM pos_tickets WHERE branch_id=$1', [a.branchId])).rows[0].n).toBe(before);
      expect(await balance(m.id)).toBe(3_000);
      expect((await order(s, { member: true, loyaltyAmount: 3_001 }, 409))).toMatchObject({ code: 'POS_KIOSK_LOYALTY_CHANGED', maxAmount: 3_000 });

      const dto = cart(s, { member: true, loyaltyAmount: 3_000 });
      const placed = await many(4, () => kiosk.post(path + '/order').send(dto).expect(201));
      for (const r of placed) expect(r.body).toEqual(placed[0].body);
      expect(placed[0].body.loyalty).toEqual({ amount: 3_000, points: 3_000, remaining: 7_000, paid: false });
      expect(await balance(m.id)).toBe(0);
      const t = await ticketOf(placed[0].body.id);
      expect(t.customer_ref).toMatch(/^p:/);
      expect((await db.query('SELECT kind, amount, status, taken_by_name FROM pos_ticket_payments WHERE ticket_id=$1', [t.id])).rows).toEqual([{ kind: 'LOYALTY', amount: 3_000, status: 'SUCCESS', taken_by_name: 'Kiosk' }]);
      await pay(t.id);
      expect(await moves(m.id)).toEqual([{ kind: 'REDEEM', points: -3_000, verified_by: 'SMS' }, { kind: 'EARN', points: 700, verified_by: null }]);
      expect(await balance(m.id)).toBe(700);
      expect((await kiosk.post(path + '/order').send(dto).expect(201)).body.loyalty).toMatchObject({ amount: 3_000, points: 3_000, remaining: 0, paid: true });
      expect(await moves(m.id)).toHaveLength(2);
    });

    it('tamamı puanla ödenen sipariş kapanır ve mutfakta sürer', async () => {
      const m = await member('Tam Puanlı Üye', 12_000);
      const s = await signedIn(m);
      const placed = await order(s, { member: true, loyaltyAmount: 10_000 });
      expect(placed.loyalty).toEqual({ amount: 10_000, points: 10_000, remaining: 0, paid: true });
      expect((await ticketOf(placed.id)).status).toBe('PAID');
      expect((await kiosk.post(path + '/track').send({ session: s.session, id: placed.id }).expect(201)).body.status).toBe('QUEUED');
      // Ödeme mutfağa ikinci kez göndermez.
      expect((await db.query('SELECT count(*)::int AS n FROM pos_kitchen_items WHERE ticket_id=(SELECT ticket_id FROM pos_qr_requests WHERE id=$1)', [placed.id])).rows[0].n).toBe(1);
      expect(await balance(m.id)).toBe(2_000);
    });

    it('sipariş takibi ödemeyi mutfak aşamasından ayrı, güncel verir: kasada ödeme ve iade', async () => {
      const m = await member('Takip Üyesi', 3_000);
      const s = await signedIn(m, kiosk2);
      const placed = await order(s, { member: true, loyaltyAmount: 3_000 }, 201, kiosk2);
      const track = async (id = placed.id, session = s.session) => (await kiosk2.post(path + '/track').send({ session, id }).expect(201)).body;
      const { number } = placed;
      expect(await track()).toEqual({ status: 'QUEUED', number, payment: { amount: 3_000, points: 3_000, remaining: 7_000, paid: false, refunded: 0 } });
      const t = await ticketOf(placed.id);
      await pay(t.id);
      expect(await track()).toEqual({ status: 'QUEUED', number, payment: { amount: 3_000, points: 3_000, remaining: 0, paid: true, refunded: 0 } });
      await db.query(`UPDATE pos_tickets SET refunded_total = 7000 WHERE id = $1`, [t.id]);
      expect((await track()).payment).toMatchObject({ paid: true, remaining: 0, refunded: 7_000 });
      // Fiyat gizlenince ödeme de gelmez.
      await a.save('/menu', { ...menu, showRequestPrice: false });
      expect(await track()).toEqual({ status: 'QUEUED', number });
      await a.save('/menu', menu);
      // Birleşen adisyonun tutarı başka hesabındır.
      await db.query(`UPDATE pos_tickets SET status = 'MERGED' WHERE id = $1`, [t.id]);
      expect(await track()).toEqual({ status: 'CLOSED', number, payment: null });
      await db.query(`UPDATE pos_tickets SET status = 'PAID' WHERE id = $1`, [t.id]);

      // Üyesiz siparişin yanıtı değişmez.
      const plain = await start(kiosk2);
      const other = await order(plain, {}, 201, kiosk2);
      expect(await track(other.id, plain.session)).toEqual({ status: 'QUEUED', number: other.number });
    });

    it('iki kiosk aynı bakiyeyi aynı anda harcayamaz', async () => {
      const m = await member('Yarış Üyesi', 3_000);
      const s1 = await signedIn(m);
      await forgetWaits(m);
      const s2 = await signedIn(m, kiosk2);
      const res = await Promise.all([
        kiosk.post(path + '/order').send(cart(s1, { member: true, loyaltyAmount: 3_000 })),
        kiosk2.post(path + '/order').send(cart(s2, { member: true, loyaltyAmount: 3_000 })),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(res.find((r) => r.status === 409)!.body.code).toBe('POS_KIOSK_LOYALTY_CHANGED');
      expect(await balance(m.id)).toBe(0);
      expect(await moves(m.id)).toHaveLength(1);
    });

    it('sipariş iptal edilirken puan ödemesi silinince puan üyeye döner', async () => {
      const m = await member('İptal Üyesi', 2_500);
      const placed = await order(await signedIn(m), { member: true, loyaltyAmount: 2_500 });
      const t = await ticketOf(placed.id);
      const view = (await a.t.get('/pos/tickets/' + t.id).expect(200)).body;
      const row = view.ticket ?? view;
      const payment = row.payments.find((p: { kind: string }) => p.kind === 'LOYALTY');
      const res = await a.t.post(`/pos/tickets/${t.id}/commands`).send({ type: 'PAYMENT_VOID', version: row.version, clientOpId: randomUUID(), paymentId: payment.id, reason: 'Yanlış yöntem' });
      expect([res.status, res.body.code]).toEqual([200, undefined]);
      expect(await balance(m.id)).toBe(2_500);
    });

    it('ayar kapalıyken, donmuş üyede ve süresi dolan bakiyede harcanmaz', async () => {
      const m = await member('Donuk Üye', 2_000);
      const s = await signedIn(m);
      await setKiosk({ memberSpend: false });
      expect((await quote(s, { member: true })).loyalty).toEqual({ canSpend: false, reason: 'SPEND_OFF' });
      await order(s, { member: true, loyaltyAmount: 100 }, 409);
      await setKiosk({ memberSpend: null });
      await db.query('UPDATE loyalty_members SET frozen_at = now() WHERE id=$1', [m.id]);
      expect((await quote(s, { member: true })).loyalty).toEqual({ canSpend: false, reason: 'FROZEN' });
      await db.query(`UPDATE loyalty_members SET frozen_at = NULL, last_activity_at = now() - interval '40 days' WHERE id=$1`, [m.id]);
      await program({ expiryDays: 30 });
      expect((await quote(s, { member: true })).loyalty).toEqual({ canSpend: false, reason: 'NOT_ENOUGH' });
      expect(await balance(m.id)).toBe(2_000);
      await program({ expiryDays: null });
    });

    it('kendi programı olan şubede puan o şubenin bakiyesinden kullanılır', async () => {
      const other = (await a.api.post('/branches').send({ businessId: a.businessId, name: 'Ortak Şube ' + randomUUID().slice(0, 4) }).expect(201)).body.id;
      expect(other).toBeTruthy();
      // Ayırma, sadakat kullanılmış açık adisyon varken yapılmaz.
      for (const { id } of (await db.query(`SELECT DISTINCT t.id FROM pos_tickets t JOIN pos_ticket_payments p ON p.ticket_id = t.id WHERE t.branch_id=$1 AND t.status='OPEN' AND p.kind='LOYALTY' AND p.status='SUCCESS'`, [a.branchId])).rows) await pay(id);
      const m = await member('Şube Üyesi', 4_000);
      const seen = (await a.api.get(`/loyalty/branch-programs/${a.branchId}/preview`).expect(200)).body;
      await a.api.post(`/loyalty/branch-programs/${a.branchId}/split`).send({ confirm: seen.moving }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
      try {
        const wallet = async () => (await db.query('SELECT balance FROM loyalty_branch_wallets WHERE member_id=$1 AND branch_id=$2', [m.id, a.branchId])).rows[0]?.balance ?? 0;
        const [shared, own] = [await balance(m.id), await wallet()];
        expect(shared + own).toBe(4_000);
        const s = await start();
        expect((await card(s, m.code)).body.balance).toBe(own);
        if (!own) await a.api.post(`/loyalty/members/${m.id}/adjust`).send({ points: 1_500, note: 'şube', branchId: a.branchId }).expect(201);
        const had = await wallet();
        const placed = await order(await signedIn(m), { member: true, loyaltyAmount: 1_000 });
        expect(await wallet()).toBe(had - 1_000);
        expect(await balance(m.id)).toBe(shared);
        await pay((await ticketOf(placed.id)).id);
        expect(await wallet()).toBe(had - 1_000 + 900);
      } finally {
        const back = (await a.api.get(`/loyalty/branch-programs/${a.branchId}/preview`).expect(200)).body;
        await a.api.post(`/loyalty/branch-programs/${a.branchId}/join`).send({ confirm: back.moving });
      }
    });
  });

  describe('aykırı durumlar', () => {
    const policy = (value: number) => a.api.put('/pos/ops/policy').send({ businessId: a.businessId, serviceChargeType: value ? 'PERCENT' : 'NONE', serviceChargeValue: value, serviceChargeAuto: !!value, serviceChargeOrderTypes: ['TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);

    it('üye girişi ya da SMS yolu kapatılınca önceden giren üye de harcayamaz; sipariş üyeye yazılır', async () => {
      const m = await member('Kapanan Yol', 1_000);
      const s = await signedIn(m);
      try {
        for (const memberLogin of ['CARD', 'OFF']) {
          await setKiosk({ memberLogin });
          expect((await quote(s, { member: true })).loyalty).toEqual({ canSpend: false, reason: 'SPEND_OFF' });
          expect((await order(s, { member: true, loyaltyAmount: 1_000 }, 409)).reason).toBe('SPEND_OFF');
        }
      } finally { await setKiosk({ memberLogin: 'BOTH' }); }
      expect(await balance(m.id)).toBe(1_000);
    });

    it('aynı oturumdan aynı anda gelen iki ayrı siparişin biri yazılır, puan bir kez düşer', async () => {
      const m = await member('Çift Basan', 9_000);
      const s = await signedIn(m);
      const res = await many(3, () => kiosk.post(path + '/order').send(cart(s, { member: true, loyaltyAmount: 2_000 })));
      expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect(await balance(m.id)).toBe(7_000);
    });

    it('kiosk siparişi ve kasadaki puan ödemesi aynı bakiyeyi iki kez kullanamaz, birbirini kilitlemez', async () => {
      for (let i = 0; i < 6; i++) {
        const m = await member('Kasa Kiosk ' + i, 3_000);
        const first = await order(await signedIn(m), { member: true });
        const t = await ticketOf(first.id);
        const view = (await a.t.get('/pos/tickets/' + t.id).expect(200)).body;
        await forgetWaits(m);
        const s = await signedIn(m, kiosk2);
        const [k, c] = await Promise.all([
          kiosk2.post(path + '/order').send(cart(s, { member: true, loyaltyAmount: 3_000 })),
          new Promise((r) => setTimeout(r, i * 40)).then(() => a.t.post(`/pos/tickets/${t.id}/commands`).send({ type: 'PAY', version: (view.ticket ?? view).version, clientOpId: randomUUID(), paymentMethodId: loyaltyMethod, mode: 'AMOUNT', amount: 3_000 })),
        ]);
        expect([k.status, c.status]).toEqual(k.status === 201 ? [201, 422] : [409, 200]);
        expect(await balance(m.id)).toBe(0);
      }
    });

    it('servis ücretli ve kampanyalı siparişte hesap, sipariş ve adisyon aynı tutarı söyler', async () => {
      const m = await member('Servisli Üye', 50_000);
      await policy(1000);
      const promo = (await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Üyeye bir kez', effectType: 'PERCENT', effectValue: 1000, itemIds: [burger], customerLimit: 1 }));
      expect([promo.status, promo.body.message]).toEqual([201, undefined]);
      try {
        const s = await signedIn(m);
        const lines = [{ menuItemId: burger, quantity: 3 }];
        const q = await quote(s, { member: true, lines });
        expect(q).toMatchObject({ subtotal: 30_000, discount: 3_000, service: 2_700, total: 29_700, loyalty: { amount: 29_700, remaining: 0 } });
        const placed = await order(s, { member: true, lines, loyaltyAmount: q.total });
        expect(placed.loyalty).toEqual({ amount: 29_700, points: 29_700, remaining: 0, paid: true });
        expect((await ticketOf(placed.id)).total).toBe(29_700);
        // Kampanya hakkı üyenindir: kart koduyla girince ikinci kez verilmez.
        const again = await start();
        await card(again, m.code);
        expect(await quote(again, { member: true, lines })).toMatchObject({ discount: 0, total: 33_000 });
      } finally {
        await db.query('UPDATE pos_promotions SET active = false WHERE id=$1', [promo.body.id]);
        await policy(0);
      }
    });

    it('adisyonu elle kapatan işletmede tam ödenen sipariş açık kalır ve öyle söylenir', async () => {
      const m = await member('Elle Kapanan', 10_000);
      const settings = (autoCloseOnPaid: boolean) => a.api.put('/pos/settings').send({ businessId: a.businessId, settings: { autoCloseOnPaid } }).expect(200);
      await settings(false);
      try {
        const placed = await order(await signedIn(m), { member: true, loyaltyAmount: 10_000 });
        expect(placed.loyalty).toEqual({ amount: 10_000, points: 10_000, remaining: 0, paid: false });
      } finally { await settings(true); }
    });

    it('üye hesabı iz bırakmaz; sürerken şubede yeni adisyon açılmasını bekletmez', async () => {
      const m = await member('İzsiz Üye', 10_000);
      const s = await signedIn(m);
      const count = async () => (await db.query(`SELECT (SELECT count(*) FROM sales WHERE branch_id=$1)::int s, (SELECT count(*) FROM pos_ticket_events e JOIN pos_tickets t ON t.id=e.ticket_id WHERE t.branch_id=$1)::int e,
        (SELECT count(*) FROM loyalty_transactions WHERE member_id=$2)::int l, (SELECT count(*) FROM pos_kitchen_items k WHERE k.branch_id=$1)::int k`, [a.branchId, m.id])).rows[0];
      const before = await count();
      // Yeni adisyon numarası başka işlemde: hesap onu beklemez, demek ki kendisi de kimseyi bekletmez.
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['pos-ticket-no:' + a.branchId]);
      const all = await many(4, () => quote(s, { member: true, lines: [{ menuItemId: burger, quantity: 1 }, { menuItemId: burger, quantity: 2 }] })).finally(() => db.query('ROLLBACK'));
      for (const q of all) expect(q.loyalty).toMatchObject({ amount: 10_000, remaining: 20_000 });
      expect(await count()).toEqual(before);
    });
  });

  describe('öteki program türleri', () => {
    it('ürün puanında seçilen kalemin bir adedi ödül olur', async () => {
      const cola = (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name: 'Kola', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
      await db.query(`INSERT INTO pos_ops_policies (id, account_id, business_id, loyalty_rules, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now())
        ON CONFLICT (business_id) DO UPDATE SET loyalty_rules = $3`, [a.accountId, a.businessId, JSON.stringify({ productMode: true, earn: [], rewards: [{ itemId: burger, points: 900 }, { itemId: cola, points: 300 }] })]);
      try {
        const m = await member('Ödül Üyesi', 1_000);
        const s = await signedIn(m);
        const lines = [{ menuItemId: burger, quantity: 1 }, { menuItemId: cola, quantity: 2 }];
        const q = (await quote(s, { member: true, lines })).loyalty;
        expect(q).toMatchObject({ canSpend: true, exact: true, rewards: [{ line: 0, name: 'Burger', amount: 10_000, points: 900 }, { line: 1, name: 'Kola', amount: 4_000, points: 300 }] });
        expect((await quote(s, { member: true, lines, loyaltyLine: 1 })).loyalty).toMatchObject({ amount: 4_000, points: 300, remaining: 14_000 });
        await order(s, { member: true, lines, loyaltyLine: 1, loyaltyAmount: 3_999 }, 409);
        expect((await order(s, { member: true, lines, loyaltyLine: 1, loyaltyAmount: 4_000 })).loyalty).toEqual({ amount: 4_000, points: 300, remaining: 14_000, paid: false });
        expect(await balance(m.id)).toBe(700);
      } finally { await db.query('UPDATE pos_ops_policies SET loyalty_rules = NULL WHERE business_id=$1', [a.businessId]); }
    });

    it('üye indirimi ekranda görülen tutarla uygulanır; sıklık sınırı hesapta söylenir', async () => {
      const m = await member('İndirim Üyesi');
      // Türü değiştirmek için bakiyeler sıfırlanır (bu testin hesabı).
      await db.query('UPDATE loyalty_members SET balance = 0 WHERE business_id=$1', [a.businessId]);
      await program({ type: 'DISCOUNT', discountRateBp: 1000, discountFrequency: 'DAILY' });
      const s = await signedIn(m);
      expect((await quote(s, { member: true })).loyalty).toMatchObject({ canSpend: true, amount: 1_000, exact: true, points: 0, remaining: 9_000 });
      await order(s, { member: true, loyaltyAmount: 900 }, 409);
      expect((await order(s, { member: true, loyaltyAmount: 1_000 })).loyalty).toEqual({ amount: 1_000, points: 0, remaining: 9_000, paid: false });
      await forgetWaits(m);
      expect((await quote(await signedIn(m), { member: true })).loyalty).toEqual({ canSpend: false, reason: 'FREQUENCY' });
      expect(loyaltyMethod).toBeTruthy();
    });

    it('damgada tek ürün adedi ödül olur, eşik kadar damga düşer', async () => {
      await db.query('UPDATE loyalty_members SET balance = 0 WHERE business_id=$1', [a.businessId]);
      await program({ type: 'STAMP', stampThreshold: 5, stampReward: 'Bir burger' });
      const m = await member('Damga Üyesi', 7);
      const s = await signedIn(m);
      const lines = [{ menuItemId: burger, quantity: 2 }];
      expect((await quote(s, { member: true, lines })).loyalty).toMatchObject({ canSpend: true, amount: 10_000, exact: true, points: 5, remaining: 10_000 });
      await order(s, { member: true, lines, loyaltyAmount: 9_999 }, 409);
      const placed = await order(s, { member: true, lines, loyaltyAmount: 10_000 });
      expect(placed.loyalty).toEqual({ amount: 10_000, points: 5, remaining: 10_000, paid: false });
      expect(await balance(m.id)).toBe(2);
      await pay((await ticketOf(placed.id)).id);
      expect((await moves(m.id)).map((x) => x.kind).filter((k) => k === 'REDEEM')).toHaveLength(1);
      await forgetWaits(m);
      expect((await quote(await signedIn(m), { member: true })).loyalty).toEqual({ canSpend: false, reason: 'NOT_ENOUGH' });
    });

    it('üyeye tanımlı indirim kioskta girişten sonra hesapta ve siparişte uygulanır', async () => {
      const m = await member('İndirimli Üye');
      const promo = (await a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name: 'Kiosk üyesi', effectType: 'PERCENT', effectValue: 2000, scope: 'TICKET', customerLimit: 1, memberIds: [m.id] }).expect(201)).body.id;
      const s = await signedIn(m);
      expect((await quote(await start())).total).toBe(10_000);
      expect((await quote(s, { member: true })).total).toBe(8_000);
      const placed = await order(s, { member: true });
      expect((await ticketOf(placed.id)).total).toBe(8_000);
      await a.api.put('/pos/ops/promotions/' + promo).send({ name: 'Kiosk üyesi', effectType: 'PERCENT', effectValue: 2000, active: false }).expect(200);
    });
  });
});
