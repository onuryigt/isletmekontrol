/**
 * Kioskta üye girişi: kart koduyla tanıma, kazanımın adisyon
 * ödenince bir kez yazılması (simpra-musteri-baglanti-18).
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { defaults } from '../src/pos/delivery/settings';
import request from 'supertest';
import { createTestApp, testEnv, uniquePhone } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240_000);

const many = <T>(n: number, fn: (i: number) => PromiseLike<T>) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));

type Device = ReturnType<DeliveryKit['kit']['terminal']>;
type Session = { session: string; ticketToken: string };

describe('Kioskta üye girişi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let kiosk: Device, kiosk2: Device, foreign: Device;
  let burger: string, cash: string;
  const path = '/pos/qr/kiosk';
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true, showRequestPrice: true };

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
  const cart = (s: Session, extra: object = {}) => ({ ...s, requestId: randomUUID(), lines: [{ menuItemId: burger, quantity: 1 }], ...extra });
  const quote = async (s: Session, extra: object = {}, status = 201, d = kiosk) => (await d.post(path + '/quote').send(cart(s, extra)).expect(status)).body;
  const order = async (s: Session, extra: object = {}, status = 201, d = kiosk) => (await d.post(path + '/order').send(cart(s, extra)).expect(status)).body;
  const ticketOf = async (requestId: string) => (await db.query('SELECT t.* FROM pos_qr_requests r JOIN pos_tickets t ON t.id = r.ticket_id WHERE r.id=$1', [requestId])).rows[0];
  const pay = async (ticketId: string, status = 200) => {
    const t = (await a.t.get('/pos/tickets/' + ticketId).expect(200)).body;
    const row = t.ticket ?? t;
    return (await a.t.post(`/pos/tickets/${ticketId}/commands`).send({ type: 'PAY', version: row.version, clientOpId: randomUUID(), paymentMethodId: cash }).expect(status)).body;
  };

  beforeAll(async () => {
    app = await createTestApp();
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
      expect(await quote(s)).not.toHaveProperty('loyalty');
      const placed = await order(s);
      expect(Object.keys(placed).sort()).toEqual(['id', 'number', 'status']);
      expect((await ticketOf(placed.id)).customer_ref).toBeNull();
    });

    it('panel ayarı yazar; menü yalnız açık yolları gösterir', async () => {
      expect((await a.api.get(a.panel).expect(200)).body).toMatchObject({ acceptsKioskMembers: true });
      expect((await a.api.get(a.panel + '/kiosk').expect(200)).body).toMatchObject({ memberLogin: 'OFF' });
      await a.api.put(a.panel + '/kiosk').send({ memberLogin: 'PHONE' }).expect(400);
      await b.api.put(a.panel + '/kiosk').send({ memberLogin: 'CARD' }).expect(404);
      const login = async () => (await kiosk.get(path).expect(200)).body.kioskSettings?.memberLogin;
      await setKiosk({ memberLogin: 'CARD' });
      expect(await login()).toEqual({ card: true });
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
      expect(q).toMatchObject({ subtotal: 10_000, total: 10_000 });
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

    it('giriş tek siparişte ve yalnız kendi oturumunda geçer; girişsiz üye siparişi reddedilir', async () => {
      const m = await member('Oturum Üyesi');
      const s = await start();
      await card(s, m.code);
      const other = await start();
      expect((await order(other, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
      expect((await quote(other, { member: true }, 409)).code).toBe('POS_KIOSK_MEMBER_EXPIRED');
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
      await setKiosk({ memberLogin: 'CARD' }, b);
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
});
