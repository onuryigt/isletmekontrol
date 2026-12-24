/**
 * Siparişi tedarikçiye e-postalama: PDF eki, sonucun siparişte görünmesi, çift
 * istekte tek posta, gönderilemeyenin "gönderildi" sayılmaması, kapalı kurulum,
 * bilerek yeniden gönderme; hesap ve şube yetkisi. Dışarı posta gitmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import type { MailMessage } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

class FakeSender {
  driver = 'sahte';
  sent: MailMessage[] = [];
  /** Verilirse posta bununla karşılanır (hata ya da bekletme). */
  next: (() => Promise<void>) | null = null;
  async send(m: MailMessage) {
    const act = this.next;
    this.next = null;
    this.sent.push(m);
    await act?.();
  }
}

describe('siparişi e-postayla gönderme', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let branchUser: { token: string };
  let depo: string;
  let kg: string;
  let un: string;
  let supplier: string;
  const mail = new FakeSender();

  const api = (p: { token: string } = A, account = A) => as(app, p.token, account.accountId);
  const approved = async () => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 10, unitPrice: 2000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    return o as { id: string; no: string };
  };
  const send = (id: string, body: object = {}) => api().post(`/purchasing/orders/${id}/send`).send({ via: 'EMAIL', ...body });
  const get = async (id: string) => (await api().get(`/purchasing/orders/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Posta Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const x of [A, B]) for (const m of ['STOCK', 'FINANCE']) await api(x, x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    const cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Un', unitId: kg }).expect(201)).body.id;
    supplier = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen', isSupplier: true, email: 'siparis@degirmen.test' }).expect(201)).body.id;
    const other = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roleId = (await api().post('/roles').send({ name: 'Şube stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('sube'), roleId, units: [{ branchId: other }] }).expect(201);
    branchUser = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Yetkilisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
    mail.sent = [];
  });
  afterEach(() => {
    mail.sent = [];
    mail.next = null;
    mail.driver = 'sahte';
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('onaylı sipariş PDF ekiyle tedarikçi adresine gider, sonuç siparişte görünür; taslak gitmez', async () => {
    expect((await api().get('/purchasing/meta').expect(200)).body.orderMail).toEqual({ enabled: true, code: null, reason: null });
    const draft = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 1 }] }).expect(201)).body;
    expect((await send(draft.id).expect(409)).body.code).toBe('ORDER_NOT_SENDABLE');
    const o = await approved();
    const r = (await send(o.id).expect(201)).body;
    expect(r).toMatchObject({ status: 'SENT', sentByName: 'Hesap Sahibi', alreadySent: false, can: { email: true }, mails: [{ to: 'siparis@degirmen.test', status: 'SENT', errorCode: null, requestedByName: 'Hesap Sahibi' }] });
    expect(r.sentAt).toBeTruthy();
    expect(mail.sent).toHaveLength(1);
    const m = mail.sent[0];
    expect(m).toMatchObject({ to: 'siparis@degirmen.test', replyTo: A.email });
    expect(m.subject).toContain(o.no);
    expect(m.text).toContain('Un');
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments![0].filename).toMatch(/\.pdf$/);
    expect(m.attachments![0].content.subarray(0, 5).toString()).toBe('%PDF-');
    const log = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'purchase.order_mailed'`, [A.accountId, o.id]);
    expect(log.rows).toHaveLength(1);
  });

  it('aynı anda gelen ve sonradan yinelenen istek tek posta gönderir', async () => {
    const o = await approved();
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      mail.next = () => {
        resolve();
        return new Promise<void>((done) => (release = done));
      };
    });
    const first = send(o.id).then((r) => r);
    await started;
    expect((await send(o.id).expect(409)).body.code).toBe('ORDER_MAIL_IN_PROGRESS');
    expect((await get(o.id)).status).toBe('APPROVED');
    release();
    expect((await first).body.status).toBe('SENT');
    expect((await send(o.id).expect(201)).body).toMatchObject({ status: 'SENT', alreadySent: true });
    expect(mail.sent).toHaveLength(1);

    const race = await approved();
    const codes = (await Promise.all([1, 2, 3, 4].map(() => send(race.id)))).map((r) => r.status);
    expect(codes.filter((c) => c === 201).length).toBeGreaterThanOrEqual(1);
    expect(mail.sent).toHaveLength(2);
  });

  it('reddedilen gönderim siparişi gönderildi yapmaz; nedeni döner ve yeniden denenebilir', async () => {
    const o = await approved();
    mail.next = async () => {
      throw Object.assign(new Error('550'), { code: 'EENVELOPE', responseCode: 550 });
    };
    const r = await send(o.id).expect(409);
    expect(r.body).toMatchObject({ code: 'ORDER_MAIL_REJECTED', mail: { status: 'FAILED', errorCode: 'REJECTED' } });
    expect(r.body.message).toContain('gönderilmedi');
    expect(await get(o.id)).toMatchObject({ status: 'APPROVED', sentAt: null, mails: [{ status: 'FAILED', errorCode: 'REJECTED' }] });
    expect((await send(o.id, { to: 'yeni@degirmen.test' }).expect(201)).body).toMatchObject({ status: 'SENT', mails: [{ to: 'yeni@degirmen.test', status: 'SENT' }, { status: 'FAILED' }] });
  });

  it('sonucu bilinmeyen gönderim kendiliğinden yinelenmez; son kaydın kimliğiyle bilerek yinelenir', async () => {
    const o = await approved();
    mail.next = async () => {
      throw new Error('bağlantı koptu');
    };
    expect((await send(o.id).expect(409)).body.code).toBe('ORDER_MAIL_UNKNOWN');
    expect((await get(o.id)).status).toBe('APPROVED');
    const stopped = await send(o.id).expect(409);
    expect(stopped.body.code).toBe('ORDER_MAIL_UNKNOWN');
    expect(mail.sent).toHaveLength(1);
    await send(o.id, { resendOf: stopped.body.mailId }).expect(201);
    expect(mail.sent).toHaveLength(2);
    // Aynı onayın çift tıklaması üçüncü postayı göndermez.
    expect((await send(o.id, { resendOf: stopped.body.mailId }).expect(201)).body.alreadySent).toBe(true);
    expect(mail.sent).toHaveLength(2);
  });

  it('posta giderken sipariş kapatılırsa kapalı kalır, gönderim yine yazılır; elle işaretlenen sipariş sonradan e-postalanabilir', async () => {
    const o = await approved();
    mail.next = async () => {
      await api().post(`/purchasing/orders/${o.id}/close`).send({ reason: 'Vazgeçildi' }).expect(201);
    };
    const r = (await send(o.id).expect(201)).body;
    expect(r.status).not.toBe('SENT');
    expect(r).toMatchObject({ alreadySent: false, can: { email: false }, mails: [{ status: 'SENT' }] });
    expect(r.sentAt).toBeTruthy();
    // Kapalı siparişte yineleme eski sonucu döner, bilerek yeniden gönderme durur.
    expect((await send(o.id).expect(201)).body.alreadySent).toBe(true);
    expect((await send(o.id, { resendOf: r.mails[0].id }).expect(409)).body.code).toBe('ORDER_NOT_SENDABLE');
    expect(mail.sent).toHaveLength(1);

    const manual = await approved();
    const marked = (await api().post(`/purchasing/orders/${manual.id}/send`).send({}).expect(201)).body;
    expect(marked).toMatchObject({ status: 'SENT', mails: [] });
    expect((await send(manual.id).expect(201)).body).toMatchObject({ status: 'SENT', sentAt: marked.sentAt, alreadySent: false, mails: [{ status: 'SENT' }] });
    expect(mail.sent).toHaveLength(2);
  });

  it('yarıda kalan gönderim süresi dolunca belirsiz görünür ve engel olmaz', async () => {
    const o = await approved();
    const id = (await db.query(`INSERT INTO purchase_order_mails (id, account_id, order_id, to_email, requested_by_name, created_at) VALUES (gen_random_uuid(), $1, $2, 'x@y.test', 'Biri', (now() AT TIME ZONE 'UTC') - interval '1 hour') RETURNING id`, [A.accountId, o.id])).rows[0].id;
    expect((await get(o.id)).mails[0]).toMatchObject({ status: 'UNKNOWN', errorCode: 'NO_ANSWER' });
    expect((await send(o.id).expect(409)).body).toMatchObject({ code: 'ORDER_MAIL_UNKNOWN', mailId: id });
    expect((await send(o.id, { resendOf: id }).expect(201)).body.status).toBe('SENT');
  });

  it('e-posta kapalıyken sipariş gönderildi sayılmaz ve nedeni döner; elle işaretleme bugünkü gibi çalışır', async () => {
    for (const driver of ['none', 'log']) {
      mail.driver = driver;
      const o = await approved();
      const r = await send(o.id).expect(409);
      expect(r.body.code).toBe('MAIL_DISABLED');
      expect(r.body.message).toContain('kapalı');
      expect(mail.sent).toEqual([]);
      expect(await get(o.id)).toMatchObject({ status: 'APPROVED', sentAt: null, mails: [] });
      expect((await api().get('/purchasing/meta').set('Accept-Language', 'en').expect(200)).body.orderMail).toMatchObject({ enabled: false, code: 'MAIL_DISABLED', reason: expect.stringContaining('turned off') });
      expect((await api().post(`/purchasing/orders/${o.id}/send`).expect(201)).body.status).toBe('SENT');
      expect(mail.sent).toEqual([]);
    }
  });

  it('adresi olmayan ya da bozuk adresli gönderim durur', async () => {
    const o = await approved();
    expect((await send(o.id, { to: 'a@b.test\nBcc: x@y.test' }).expect(400)).body.code).toBe('ORDER_MAIL_BAD_ADDRESS');
    const mute = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Adressiz', isSupplier: true }).expect(201)).body.id;
    const p = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: mute, lines: [{ productId: un, unitId: kg, quantity: 1 }] }).expect(201)).body.id;
    await api().post(`/purchasing/orders/${p}/approve`).expect(201);
    expect((await send(p).expect(400)).body.code).toBe('ORDER_MAIL_NO_ADDRESS');
    expect(mail.sent).toEqual([]);
  });

  it('başka şubenin ve başka hesabın siparişi gönderilemez', async () => {
    const o = await approved();
    await api(branchUser).post(`/purchasing/orders/${o.id}/send`).send({ via: 'EMAIL' }).expect(404);
    await api(B, B).post(`/purchasing/orders/${o.id}/send`).send({ via: 'EMAIL', to: 'x@y.test' }).expect(404);
    expect(mail.sent).toEqual([]);
    expect((await get(o.id)).mails).toEqual([]);
  });
});
