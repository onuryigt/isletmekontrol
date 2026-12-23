/**
 * PIN tahmin sınırı paralel isteklerde de geçer: aynı kişinin PIN'i için en
 * çok 5 hatalı deneme değerlendirilir, sonra gelen doğru PIN de reddedilir.
 * Sınır; adla giriş, yerinde onay ve personel puanıyla ödemede ortaktır ve
 * reddedilen işlem hatalı deneme sayısını geri almaz.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import * as password from '../src/auth/password';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('PIN tahmin sınırı (paralel istekler)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let cashier: Person;
  let waiter: Person;
  let manager: Person;
  let deviceToken: string;
  let second: string;
  let session: string;
  let staffMethod: string;
  let tost: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(deviceToken, session);

  const unlock = () => db.query('UPDATE pos_staff_pins SET failed_attempts = 0, locked_until = NULL WHERE account_id = $1', [A.accountId]);
  const pinRow = async (p: Person) => (await db.query('SELECT failed_attempts, locked_until FROM pos_staff_pins WHERE membership_id = $1', [p.membershipId])).rows[0];
  const wrongLogin = (p: Person, pin = '9091', device = deviceToken) => terminal(device).post('/pos/session').send({ membershipId: p.membershipId, pin });
  const failedRows = async () => (await db.query(`SELECT count(*)::int AS n FROM pos_approvals WHERE account_id = $1 AND status = 'PIN_FAILED'`, [A.accountId])).rows[0].n as number;
  const send = (t: { id: string; version: number }, body: object) => C().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  async function ticket(quantity = 1) {
    let tk = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await cmd(C(), tk, { type: 'ADD_ITEM', menuItemId: tost, quantity })).ticket;
    return (await C().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const tickets = async (n: number) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await ticket());
    return out;
  };
  const staffPay = (t: any, pin: string) => send(t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id }], staffMembershipId: waiter.membershipId, staffPin: pin });
  const cancel = (t: any, pin: string) => send(t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı', approval: { membershipId: manager.membershipId, pin } });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kilitli Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Can Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    for (const [p, pin] of [[cashier, '1357'], [waiter, '2468'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    tost = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(A).put(`/pos-admin/staff-points/items/${tost}`).send({ staffAllowed: true, staffPoints: 1 }).expect(200);
    await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 500 }).expect(200);
    staffMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'STAFF_POINTS', name: 'Personel puanı' }).expect(201)).body.id;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    second = (await pairedTerminal(A, A.branchId, 'Kasa 2')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '1357');
  });
  beforeEach(unlock);
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('adla giriş: iki terminalden gelen 12 paralel yanlış PIN’de en çok 5’i değerlendirilir', async () => {
    const res = await Promise.all(Array.from({ length: 12 }, (_, i) => wrongLogin(waiter, '9091', i % 2 ? deviceToken : second)));
    const wrong = res.filter((r) => r.status === 401);
    expect(wrong.map((r) => r.body.attemptsLeft).sort()).toEqual([1, 2, 3, 4]);
    expect(wrong.every((r) => r.body.code === 'POS_PIN_INVALID')).toBe(true);
    const locked = res.filter((r) => r.status === 423);
    expect(locked).toHaveLength(8);
    expect(locked.every((r) => r.body.code === 'POS_PIN_LOCKED' && r.body.lockedUntil)).toBe(true);
    const late = await wrongLogin(waiter, '2468');
    expect([late.status, late.body.code]).toEqual([423, 'POS_PIN_LOCKED']);
    const logs = (await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.pin_locked' AND entity_id = $2`, [A.accountId, waiter.membershipId])).rows[0].n;
    expect(logs).toBe(1);
  });

  it('yerinde onay: ayrı adisyonlardan gelen paralel yanlış PIN’ler sınırı aşmaz; kilitten sonra doğru PIN reddedilir', async () => {
    const list = await tickets(10);
    const before = await failedRows();
    const res = await Promise.all(list.map((t) => cancel(t, '9091')));
    expect(res.filter((r) => r.status === 403).map((r) => [r.body.code, r.body.attemptsLeft]).sort()).toEqual([1, 2, 3, 4].map((n) => ['POS_APPROVER_PIN_INVALID', n]));
    expect(res.filter((r) => r.status === 423)).toHaveLength(6);
    expect((await failedRows()) - before).toBe(5);
    expect((await cancel(list[0], '8642')).status).toBe(423);
    await unlock();
    expect((await cancel(list[0], '8642')).status).toBe(200);
  });

  it('giriş, onay ve doğrudan PIN aynı kişide birlikte çalışır: ortak sınır geçerli, kilitlenme yok', async () => {
    const list = await tickets(5);
    const before = await failedRows();
    const res = await Promise.all([
      ...list.map((t) => cancel(t, '9091')),
      ...Array.from({ length: 5 }, (_, i) => wrongLogin(manager, '9091', i % 2 ? deviceToken : second)),
      ...Array.from({ length: 3 }, () => terminal(deviceToken).post('/pos/session/pin').send({ pin: '1357' })),
    ]);
    expect(res.every((r) => r.status < 500)).toBe(true);
    const guesses = res.slice(0, 10);
    expect(guesses.filter((r) => r.status === 403 || r.status === 401)).toHaveLength(4);
    expect(guesses.filter((r) => r.status === 423)).toHaveLength(6);
    expect((await failedRows()) - before).toBeLessThanOrEqual(5);
    expect(res.slice(10).map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await wrongLogin(manager, '8642')).status).toBe(423);
  });

  it('aynı kişi aynı anda adla ve doğrudan PIN’le girer: karşılıklı bekleme olmaz', async () => {
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? wrongLogin(waiter, '2468') : terminal(deviceToken).post('/pos/session/pin').send({ pin: '2468' }))));
    expect(res.map((r) => r.status)).toEqual(Array(8).fill(200));
  });

  it('personel puanı: reddedilen ödeme hatalı denemeyi geri almaz; 5 yanlıştan sonra doğru PIN de geçmez', async () => {
    const t = await ticket();
    const left = [];
    for (let i = 0; i < 5; i++) {
      const r = await staffPay(t, '9091');
      expect([r.status, r.body.code]).toEqual([403, 'STAFF_PIN_INVALID']);
      left.push(r.body.attemptsLeft);
    }
    expect(left).toEqual([4, 3, 2, 1, 0]);
    const late = await staffPay(t, '2468');
    expect([late.status, late.body.code]).toEqual([423, 'POS_PIN_LOCKED']);
    // Aynı PIN girişte de kilitlidir.
    expect((await wrongLogin(waiter, '2468')).status).toBe(423);
    await unlock();
    const op = randomUUID();
    const body = { clientOpId: op, version: t.version, type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id }], staffMembershipId: waiter.membershipId, staffPin: '2468' };
    expect((await C().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body.ticket.status).toBe('PAID');
    // Aynı işlem yeniden gelirse PIN bir daha denenmez, kayıtlı sonuç döner.
    expect((await C().post(`/pos/tickets/${t.id}/commands`).send({ ...body, staffPin: '9091' }).expect(200)).body.duplicate).toBe(true);
    expect((await pinRow(waiter)).failed_attempts).toBe(0);
  });

  it('personel puanı: açık kalan adisyonda tekrar gelen ödeme PIN’i yeniden denemez', async () => {
    const t = await ticket(2);
    const body = { clientOpId: randomUUID(), type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id, quantity: 1 }], staffMembershipId: waiter.membershipId };
    const post = (version: number, staffPin: string) => C().post(`/pos/tickets/${t.id}/commands`).send({ ...body, version, staffPin });
    const first = (await post(t.version, '2468').expect(200)).body;
    expect(first.ticket.status).toBe('OPEN');
    // İstemci adisyonu tazeleyip aynı işlemi güncel sürümle de gönderebilir.
    for (const version of [t.version, first.ticket.version]) {
      const again = await post(version, '9091');
      expect([again.status, again.body.duplicate]).toEqual([200, true]);
    }
    expect((await pinRow(waiter)).failed_attempts).toBe(0);
    expect((await db.query('SELECT count(*)::int AS n FROM pos_ticket_payments WHERE ticket_id = $1', [t.id])).rows[0].n).toBe(1);
  });

  it('personel puanı: ayrı adisyonlardan paralel yanlış PIN’lerde en çok 5’i değerlendirilir', async () => {
    const list = await tickets(10);
    const res = await Promise.all(list.map((t) => staffPay(t, '9091')));
    expect(res.filter((r) => r.status === 403).map((r) => r.body.attemptsLeft).sort()).toEqual([0, 1, 2, 3, 4]);
    expect(res.filter((r) => r.status === 423)).toHaveLength(5);
    expect((await staffPay(list[0], '2468')).status).toBe(423);
  });

  describe('doğrudan PIN karşılaştırması sürerken', () => {
    const direct = (pin: string) => terminal(deviceToken).post('/pos/session/pin').send({ pin });
    /** PIN'ler okunduktan sonra, karşılaştırma bitmeden `change` çalışır. */
    const during = (change: () => Promise<unknown>) => {
      const real = password.verifyPassword;
      let changed: Promise<unknown> | undefined;
      return jest.spyOn(password, 'verifyPassword').mockImplementation(async (pin, hash) => {
        // PIN'i değiştiren istek de şubedeki PIN'lerle karşılaştırır: yalnız girişin karşılaştırması bekletilir.
        if (pin === '2468') await (changed ??= change());
        return real(pin, hash);
      });
    };
    const sessions = async () => (await db.query('SELECT count(*)::int AS n FROM pos_access_grants WHERE membership_id = $1', [waiter.membershipId])).rows[0].n;
    afterEach(() => jest.restoreAllMocks());

    it('kişi kilitlenirse doğru PIN oturum açmaz ve kilidi kaldırmaz', async () => {
      const before = await sessions();
      const spy = during(() => db.query(`UPDATE pos_staff_pins SET locked_until = now() + interval '15 minutes' WHERE membership_id = $1`, [waiter.membershipId]));
      const r = await direct('2468');
      expect(spy).toHaveBeenCalled();
      expect([r.status, r.body.code]).toEqual([401, 'POS_PIN_INVALID']);
      expect((await pinRow(waiter)).locked_until.getTime()).toBeGreaterThan(Date.now());
      expect(await sessions()).toBe(before);
    });

    it('PIN değişirse eski PIN oturum açmaz', async () => {
      const setPin = (pin: string) => api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin }).expect(200);
      const before = await sessions();
      const spy = during(async () => { await setPin('7391'); });
      try {
        const r = await direct('2468');
        expect(spy).toHaveBeenCalled();
        expect([r.status, r.body.code]).toEqual([401, 'POS_PIN_INVALID']);
        expect(await sessions()).toBe(before);
      } finally {
        await setPin('2468');
      }
      jest.restoreAllMocks();
      expect((await direct('2468')).status).toBe(200);
    });
  });

  it('doğrudan PIN: 16 paralel yanlış denemede terminal sayacı 10’da kapanır', async () => {
    const res = await Promise.all(Array.from({ length: 16 }, () => terminal(second).post('/pos/session/pin').send({ pin: '9091' })));
    expect(res.filter((r) => r.status === 401)).toHaveLength(9);
    expect(res.filter((r) => r.status === 423 && r.body.code === 'POS_DIRECT_PIN_LOCKED')).toHaveLength(7);
    expect((await terminal(second).post('/pos/session/pin').send({ pin: '1357' })).status).toBe(423);
  });
});
