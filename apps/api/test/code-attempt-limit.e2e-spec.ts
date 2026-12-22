/**
 * Kısa kodların deneme sınırı paralel isteklerde de geçer ve reddedilen işlem
 * sayacı geri almaz: sadakat kodu (panel ve satış ekranı), müşteri uygulaması
 * girişi, kiosk kodu, e-posta ve telefon doğrulaması, iki adımlı giriş.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { MemorySmsSender } from '../src/phone/sms';
import { ChannelRuntime } from '../src/platform/channels.controller';
import { totpCode } from '../src/platform/totp';
import { normalizePhone } from '../src/trial/trial';
import { as, createTestApp, signup, SignedUp, testEnv, uniquePhone } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const many = <T>(n: number, fn: (i: number) => PromiseLike<T>) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const other = (code: string) => (code === '123456' ? '654321' : '123456');

describe('kısa kod deneme sınırı (paralel istekler)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager: Person;
  const sms = new MemorySmsSender();
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const http = () => request(app.getHttpServer());
  const codeFor = (phone: string) => sms.lastCode(normalizePhone(phone)!)!;

  beforeAll(async () => {
    app = await createTestApp({ sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kodlu Kafe');
    for (const m of ['POS', 'LOYALTY']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 500 }).expect(200);
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
  });
  afterAll(async () => {
    await db?.query(`UPDATE platform_channels SET phone_verification = false`);
    await db?.end();
    await app?.close();
  });

  async function member(name: string) {
    const phone = uniquePhone();
    const m = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, phone, consent: true }).expect(201)).body;
    await api(A).post(`/loyalty/members/${m.id}/adjust`).send({ points: 5_000, note: 'açılış' }).expect(201);
    return { id: m.id as string, phone };
  }
  const attemptsOf = async (id: string) => (await db.query('SELECT attempts, used_at FROM loyalty_redeem_codes WHERE member_id = $1 ORDER BY created_at DESC LIMIT 1', [id])).rows[0];

  it('panelde ödül kodu: 12 paralel yanlış denemede 5’i değerlendirilir, sonra doğru kod geçmez', async () => {
    const m = await member('Panel Üyesi');
    const redeem = (code: string) => api(A).post(`/loyalty/members/${m.id}/redeem`).send({ branchId: A.branchId, verification: { method: 'SMS', code }, points: 100 });
    await api(A).post(`/loyalty/members/${m.id}/send-code`).send({ branchId: A.branchId });
    const code = codeFor(m.phone);
    const res = await many(12, () => redeem(other(code)));
    expect(res.filter((r) => r.body.code === 'WRONG_CODE')).toHaveLength(5);
    expect(res.filter((r) => r.body.code === 'CODE_LOCKED')).toHaveLength(7);
    expect((await redeem(code)).body.code).toBe('CODE_LOCKED');
    expect((await attemptsOf(m.id)).attempts).toBe(5);
  });

  /** Satış ekranı: sadakat yöntemi, üyenin adisyonu ve kodla ödeme isteği. */
  async function till(m: { phone: string }, name: string) {
    const device = (await pairedTerminal(A, A.branchId, name)).deviceToken;
    const session = await login(device, manager.membershipId, '8642');
    const T = () => terminal(device, session);
    const item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: `Kebap ${name}`, price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    const method = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'LOYALTY', name: `Sadakat ${name}` }).expect(201)).body.id;
    const ticket = async () => {
      let tk = (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      tk = (await cmd(T(), tk, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
      tk = (await cmd(T(), tk, { type: 'SET_CUSTOMER', customer: m.phone })).ticket;
      return (await T().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    };
    const pay = (t: any, code: string, amount = 1_000, clientOpId = randomUUID() as string) => T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId, version: t.version, type: 'PAY', paymentMethodId: method, mode: 'AMOUNT', amount, loyaltyCode: code });
    return { ticket, pay };
  }

  it('satış ekranında sadakat kodu: reddedilen ödeme sayacı geri almaz; başarısız ödeme doğru kodu harcamaz', async () => {
    const m = await member('Kasa Üyesi');
    const { ticket, pay } = await till(m, 'Kasa');
    await api(A).post(`/loyalty/members/${m.id}/send-code`).send({ branchId: A.branchId });
    const code = codeFor(m.phone);
    const t = await ticket();
    // Doğru kod ama bakiyeyi aşan tutar: ödeme olmaz, kod harcanmaz.
    const over = await pay(t, code, 9_000);
    expect([over.status, over.body.code]).toEqual([422, 'LOYALTY_NOT_ENOUGH']);
    expect((await attemptsOf(m.id)).used_at).toBeNull();
    const wrong = await pay(t, other(code));
    expect([wrong.status, wrong.body.code]).toEqual([400, 'WRONG_CODE']);
    expect((await attemptsOf(m.id)).attempts).toBe(1);
    const others = [];
    for (let i = 0; i < 8; i++) others.push(await ticket());
    const res = await Promise.all(others.map((x) => pay(x, other(code))));
    expect(res.filter((r) => r.body.code === 'WRONG_CODE')).toHaveLength(4);
    expect(res.filter((r) => r.body.code === 'CODE_LOCKED')).toHaveLength(4);
    expect((await pay(t, code)).body.code).toBe('CODE_LOCKED');
    // Sayaç sıfırlanınca aynı kod bir kez geçer.
    await db.query('UPDATE loyalty_redeem_codes SET attempts = 0 WHERE member_id = $1', [m.id]);
    const ok = await pay(t, code);
    expect(ok.status).toBe(200);
    expect((await attemptsOf(m.id)).used_at).not.toBeNull();
    expect((await pay(ok.body.ticket, code)).body.code).toBe('CODE_EXPIRED');
  });

  it('satış ekranında sadakat kodu: aynı ödeme aynı anda üç kez gelirse kopyalar da başarılı döner', async () => {
    const m = await member('Tekrar Üyesi');
    const { ticket, pay } = await till(m, 'Kasa 2');
    await api(A).post(`/loyalty/members/${m.id}/send-code`).send({ branchId: A.branchId });
    const code = codeFor(m.phone);
    const t = await ticket();
    const op = randomUUID();
    const send = async () => pay(t, code, 1_000, op);
    const waiting = async (n: number) => {
      const until = Date.now() + 4_000;
      const blocked = async () => (await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n as number;
      while ((await blocked()) < n) {
        if (Date.now() > until) throw new Error(`${n} bekleyen istek oluşmadı`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    // İlk ödeme kodu harcar ve hareketi yazarken bekletilir; kopyalar o sırada kod satırını bekler.
    const gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
    let res;
    try {
      await gate.query('BEGIN');
      await gate.query('LOCK TABLE loyalty_transactions IN SHARE MODE');
      const first = send();
      await waiting(1);
      const copies = [send(), send()];
      await waiting(3);
      await gate.query('COMMIT');
      res = await Promise.all([first, ...copies]);
    } finally {
      await gate.end();
    }
    expect(res.map((r) => [r.status, r.body.code, r.body.duplicate])).toEqual([[200, undefined, false], [200, undefined, true], [200, undefined, true]]);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_ticket_payments WHERE ticket_id = $1', [t.id])).rows[0].n).toBe(1);
    expect((await attemptsOf(m.id)).attempts).toBe(0);
    // Kod harcandı: başka işlem kimliğiyle gelen ödeme geçmez.
    expect((await pay(res[0].body.ticket, code)).body.code).toBe('CODE_EXPIRED');
  });

  it('müşteri uygulaması girişi: paralel yanlış denemeler sınırı aşmaz, sonra doğru kod geçmez', async () => {
    const m = await member('Uygulama Üyesi');
    const token = (await api(A).get('/mobile-admin').query({ businessId: A.businessId }).expect(200)).body.appToken;
    const post = (url: string, body: object) => http().post(url).set('x-app-token', token).send(body);
    await post('/mobile-app/login/code', { phone: m.phone }).expect(200);
    const code = codeFor(m.phone);
    const res = await many(12, () => post('/mobile-app/login/verify', { phone: m.phone, code: other(code) }));
    expect(res.map((r) => [r.status, r.body.code])).toEqual(Array(12).fill([400, 'WRONG_CODE']));
    expect((await db.query('SELECT attempts FROM mobile_login_codes WHERE member_id = $1', [m.id])).rows[0].attempts).toBe(5);
    await post('/mobile-app/login/verify', { phone: m.phone, code }).expect(400);
  });

  it('kiosk kodu: ilk yanlış denemeler paralel gelse de işletme sınırında kilitlenir', async () => {
    const kiosk = (await api(A).post('/kiosks').send({ branchId: A.branchId, name: 'Giriş' }).expect(201)).body;
    await http().post('/kiosk/pair').send({ code: kiosk.pairingCode }).expect((r) => expect(r.status).toBeLessThan(300));
    await api(A).put('/attendance-policy').send({ businessId: A.businessId, codeEntryEnabled: true, codeMaxAttempts: 3, codeLockSeconds: 120 }).expect(200);
    const res = await many(8, (i) => api(manager).post('/attendance/code').send({ code: `90${10 + i}` }));
    expect(res.filter((r) => r.status === 400).map((r) => r.body.remaining).sort()).toEqual([1, 2]);
    expect(res.filter((r) => r.status === 429 && r.body.code === 'CODE_LOCKED')).toHaveLength(6);
  });

  it('e-posta doğrulama kodu: paralel yanlış denemeler sınırı aşmaz', async () => {
    const u = await signup(app, 'E-posta Kafe', undefined, { verified: false, salesModule: false });
    const verify = () => as(app, u.token).post('/auth/email/verify').send({ code: '123456' });
    await db.query(`UPDATE email_verifications SET code_hash = repeat('0', 64) WHERE user_id = $1`, [u.userId]);
    const res = await many(12, verify);
    expect(res.filter((r) => r.body.attemptsLeft > 0).map((r) => r.body.attemptsLeft).sort()).toEqual([1, 2, 3, 4]);
    expect(res.filter((r) => r.status === 400 && r.body.attemptsLeft === 0)).toHaveLength(8);
    const row = (await db.query('SELECT attempts, used_at FROM email_verifications WHERE user_id = $1', [u.userId])).rows[0];
    expect(row.attempts).toBe(5);
    expect(row.used_at).not.toBeNull();
  });

  it('telefon doğrulama kodu: paralel yanlış denemeler sınırı aşmaz', async () => {
    await db.query(`UPDATE platform_channels SET phone_verification = true WHERE kind = 'sms'`);
    await app.get(ChannelRuntime).refresh();
    const phone = uniquePhone();
    await http().post('/auth/phone/code').send({ phone }).expect(200);
    const wrong = other(codeFor(phone));
    const res = await many(12, (i) =>
      http().post('/auth/signup').send({ fullName: 'SMS Kişi', email: `paralel.${Date.now()}.${i}@ornek.test`, phone, phoneCode: wrong, password: 'parola-12345', businessName: 'SMS Kafe', acceptTerms: true, acceptPrivacyNotice: true }),
    );
    expect(res.filter((r) => r.body.attemptsLeft > 0).map((r) => r.body.attemptsLeft).sort()).toEqual([1, 2, 3, 4]);
    expect(res.filter((r) => r.status === 400 && r.body.code === 'PHONE_CODE_INVALID' && r.body.attemptsLeft === 0)).toHaveLength(8);
  });

  it('iki adımlı giriş: 12 paralel yanlış kodda 5’i değerlendirilir, sonra doğru kod geçmez', async () => {
    await db.query(`UPDATE platform_channels SET phone_verification = false`);
    await app.get(ChannelRuntime).refresh();
    const u = await signup(app, '2FA Kafe', undefined, { salesModule: false });
    const secret = (await as(app, u.token).post('/me/two-factor/setup').send({ password: 'parola-12345' }).expect(200)).body.secret;
    await as(app, u.token).post('/me/two-factor/confirm').send({ code: totpCode(secret) }).expect(200);
    await db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [u.userId]);
    const { challenge } = (await http().post('/auth/login').send({ email: u.email, password: 'parola-12345' }).expect(200)).body;
    const second = (code: string) => http().post('/auth/login/2fa').send({ challenge, code });
    const valid = totpCode(secret);
    const res = await many(12, () => second(other(valid)));
    expect(res.filter((r) => r.status === 400)).toHaveLength(5);
    expect(res.filter((r) => r.status === 429 && r.body.code === 'TWO_FACTOR_LOCKED')).toHaveLength(7);
    expect((await second(totpCode(secret))).status).toBe(429);
  });
});
