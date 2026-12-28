/**
 * POS-1: modül kapısı, terminal eşleme, personel PIN'i ve oturumu, hesap
 * ayrımı. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle uçtan uca.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

// Soğuk ts-jest derlemesinde uygulama kurulumu 30 sn'yi aşabiliyor; yarım kurulum Jest'i açık tutmasın.
jest.setTimeout(120_000);

describe('POS-1 terminal ve PIN', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let kadikoyId: string;
  let cashier: Person; // Merkez personeli
  let kadikoyStaff: Person;
  let manager: Person; // Merkez şube müdürü
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'POS Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasa');
    kadikoyStaff = await invite('Personel', [{ branchId: kadikoyId }], 'Kemal Kadıköy');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mehmet Müdür');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('modül kapalıyken panel ve terminal uçları 403 MODULE_DISABLED', async () => {
    await api(A).put('/modules/POS').send({ enabled: false }).expect(200);
    for (const res of [
      await api(A).get('/pos/terminals'),
      await api(A).post('/pos/terminals').send({ branchId: A.branchId, name: 'Kasa' }),
      await api(A).get('/pos/menu').query({ businessId: A.businessId }),
      await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }),
      await api(cashier).put('/pos/me/pin').send({ pin: '2580' }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'POS' });
    }
    // Modül açılıp terminal eşlendikten sonra kapatılırsa terminal de durur.
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    const t = await pairedTerminal(A, A.branchId, 'Geçici');
    await terminal(t.deviceToken).get('/pos/terminal').expect(200);
    await api(A).put('/modules/POS').send({ enabled: false }).expect(200);
    const off = await terminal(t.deviceToken).get('/pos/terminal').expect(403);
    expect(off.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'POS' });
    const tickets = await terminal(t.deviceToken, 'pss_x').post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(403);
    expect(tickets.body.code).toBe('MODULE_DISABLED');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).delete(`/pos/terminals/${t.id}`).expect(200);
  });

  it('modüller sayfasında POS, Satış ve kasaya bağlı ve fiyatıyla görünür', async () => {
    const mods = await api(A).get('/modules').expect(200);
    const pos = (mods.body.items ?? mods.body).find((m: any) => m.key === 'POS');
    expect(pos).toMatchObject({ label: 'Satış ekranı', category: 'sales', requires: ['SALES'] });
    expect(pos.monthlyPerBranchKurus).toBeGreaterThan(0);
  });

  it('eşleme kodu bir kez ve süresinde geçer; kaldırılan terminalin anahtarı düşer', async () => {
    const created = await api(A).post('/pos/terminals').send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    expect(created.body.pairingCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(created.body.terminal).toMatchObject({ status: 'PAIRING', branchName: 'Merkez' });
    await api(A).post('/pos/terminals').send({ branchId: A.branchId, name: 'kasa 1' }).expect(400);
    // Kod yazım biçiminden bağımsız (küçük harf, boşluk).
    const paired = await request(app.getHttpServer()).post('/pos/terminal/pair').send({ code: created.body.pairingCode.toLowerCase().replace('-', ' ') }).expect(200);
    expect(paired.body.deviceToken).toMatch(/^ipt_/);
    await request(app.getHttpServer()).post('/pos/terminal/pair').send({ code: created.body.pairingCode }).expect(400);
    const list = await api(A).get('/pos/terminals').expect(200);
    expect(list.body.find((t: any) => t.id === created.body.terminal.id)).toMatchObject({ status: 'PAIRED', tokenPrefix: paired.body.deviceToken.slice(0, 10) });
    // Anahtar ve kod yalnızca özetiyle saklanır.
    const row = await db.query('SELECT token_hash, pairing_code_hash FROM pos_terminals WHERE id = $1', [created.body.terminal.id]);
    expect(row.rows[0].token_hash).not.toContain(paired.body.deviceToken);
    expect(row.rows[0].pairing_code_hash).toBeNull();
    // Süresi geçmiş kod.
    const other = await api(A).post('/pos/terminals').send({ branchId: A.branchId, name: 'Kasa 2' }).expect(201);
    await db.query(`UPDATE pos_terminals SET pairing_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE id = $1`, [other.body.terminal.id]);
    const expired = await request(app.getHttpServer()).post('/pos/terminal/pair').send({ code: other.body.pairingCode }).expect(400);
    expect(expired.body.code).toBe('POS_PAIRING_INVALID');
    // Kaldırma: anahtar o anda geçersiz.
    await terminal(paired.body.deviceToken).get('/pos/terminal').expect(200);
    await api(A).delete(`/pos/terminals/${created.body.terminal.id}`).expect(200);
    const gone = await terminal(paired.body.deviceToken).get('/pos/terminal').expect(401);
    expect(gone.body.code).toBe('POS_TERMINAL_NOT_PAIRED');
    await terminal('ipt_uydurma').get('/pos/terminal').expect(401);
  });

  it('bu cihazı terminal yap: anahtar yanıtta bir kez döner', async () => {
    const res = await api(A).post('/pos/terminals/pair-here').send({ branchId: kadikoyId, name: 'Kadıköy tablet' }).expect(201);
    expect(res.body.terminal).toMatchObject({ status: 'PAIRED', branchName: 'Kadıköy' });
    const home = await terminal(res.body.deviceToken).get('/pos/terminal').expect(200);
    expect(home.body.terminal).toMatchObject({ name: 'Kadıköy tablet', branchName: 'Kadıköy', businessName: 'POS Kafe', currency: 'TRY' });
  });

  it('şube müdürü yalnızca kendi şubesinin terminalini yönetir', async () => {
    await api(manager).post('/pos/terminals').send({ branchId: kadikoyId, name: 'Olmaz' }).expect(403);
    const mine = await api(manager).post('/pos/terminals').send({ branchId: A.branchId, name: 'Müdür kasası' }).expect(201);
    const list = await api(manager).get('/pos/terminals').expect(200);
    expect(list.body.every((t: any) => t.branchId === A.branchId)).toBe(true);
    await api(manager).patch(`/pos/terminals/${mine.body.terminal.id}`).send({ name: 'Bar kasası' }).expect(200);
    // Personel terminal yönetemez.
    await api(cashier).get('/pos/terminals').expect(403);
  });

  it('PIN kuralları; yönetici ve kişinin kendisi belirler; terminalde yalnız şubenin PIN\'li personeli listelenir', async () => {
    const weak = await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1234' }).expect(400);
    expect(weak.body.code).toBe('POS_PIN_WEAK');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '12' }).expect(400);
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    // Şube müdürü başka şubenin personelinin PIN'ini belirleyemez.
    await api(manager).put(`/pos/staff/${kadikoyStaff.membershipId}/pin`).send({ pin: '7531' }).expect(403);
    await api(kadikoyStaff).put('/pos/me/pin').send({ pin: '7531' }).expect(200);
    expect((await api(kadikoyStaff).get('/pos/me/pin').expect(200)).body).toMatchObject({ hasPin: true, locked: false });
    await api(manager).put('/pos/me/pin').send({ pin: '4826' }).expect(200);
    const staffList = await api(manager).get('/pos/staff').query({ branchId: A.branchId }).expect(200);
    const names = staffList.body.map((s: any) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Ayşe Kasa', 'Mehmet Müdür']));
    expect(names).not.toContain('Kemal Kadıköy');
    expect(staffList.body.find((s: any) => s.name === 'Ayşe Kasa')).toMatchObject({ hasPin: true, initials: 'AK', setByName: 'Hesap Sahibi' });
    // PIN düz metin saklanmaz.
    const row = await db.query('SELECT pin_hash FROM pos_staff_pins WHERE membership_id = $1', [cashier.membershipId]);
    expect(row.rows[0].pin_hash).toMatch(/^scrypt\$/);

    const t = await pairedTerminal(A, A.branchId, 'Kasa PIN');
    const home = await terminal(t.deviceToken).get('/pos/terminal').expect(200);
    expect(home.body.terminal.accountId).toBe(A.accountId);
    const listed = home.body.staff.map((s: any) => s.name);
    expect(listed).toEqual(expect.arrayContaining(['Ayşe Kasa', 'Mehmet Müdür']));
    expect(listed).not.toContain('Kemal Kadıköy');
  });

  it('PIN ile giriş; 5 hatalı denemede kilit; yönetici yenileyince açılır; PIN değişince oturum düşer', async () => {
    const t = await pairedTerminal(A, A.branchId, 'Kasa kilit');
    const tm = terminal(t.deviceToken);
    // Başka şubenin personeli bu terminalde giremez.
    await tm.post('/pos/session').send({ membershipId: kadikoyStaff.membershipId, pin: '7531' }).expect(401);
    const session = await login(t.deviceToken, cashier.membershipId, '2580');
    expect(session).toMatch(/^pss_/);
    const me = await terminal(t.deviceToken, session).get('/pos/session').expect(200);
    expect(me.body.staff).toMatchObject({ membershipId: cashier.membershipId, name: 'Ayşe Kasa' });
    // Cihaz anahtarı ve PIN oturumu kişi oturumu gibi yenilenmez.
    for (const key of [t.deviceToken, session]) {
      const refused = await request(app.getHttpServer()).post('/auth/session/renew').set('Authorization', `Bearer ${key}`).set('X-Pos-Session', session).expect(401);
      expect(refused.body.code).toBeUndefined();
    }
    // Oturum başka terminalde geçmez.
    const t2 = await pairedTerminal(A, A.branchId, 'Kasa öteki');
    await terminal(t2.deviceToken, session).get('/pos/session').expect(401);
    // 4 hata kalan hakkı söyler, 5.si kilitler; doğru PIN bile kilitte girmez.
    for (let i = 1; i <= 4; i += 1) {
      const r = await tm.post('/pos/session').send({ membershipId: cashier.membershipId, pin: '9999' }).expect(401);
      expect(r.body).toMatchObject({ code: 'POS_PIN_INVALID', attemptsLeft: 5 - i });
    }
    const locked = await tm.post('/pos/session').send({ membershipId: cashier.membershipId, pin: '9999' }).expect(423);
    expect(locked.body.code).toBe('POS_PIN_LOCKED');
    await tm.post('/pos/session').send({ membershipId: cashier.membershipId, pin: '2580' }).expect(423);
    expect((await tm.get('/pos/terminal').expect(200)).body.staff.find((s: any) => s.name === 'Ayşe Kasa').locked).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.pin_locked'`, [A.accountId]);
    expect(audit.rows[0].n).toBe(1);
    // Yönetici PIN'i yeniler: kilit açılır, eski oturum düşer.
    await api(manager).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '3691' }).expect(200);
    const dropped = await terminal(t.deviceToken, session).get('/pos/session').expect(401);
    expect(dropped.body.code).toBe('POS_SESSION_REQUIRED');
    await login(t.deviceToken, cashier.membershipId, '3691');
    // Sahte ya da süresi geçmiş oturum.
    await terminal(t.deviceToken, 'pss_e30.uydurma').get('/pos/session').expect(401);
    await terminal(t.deviceToken).get('/pos/menu/terminal').expect(401);
  });

  it('yetkisi alınan kişinin oturumu geçersiz olur', async () => {
    const t = await pairedTerminal(A, A.branchId, 'Kasa yetki');
    const session = await login(t.deviceToken, cashier.membershipId, '3691');
    await terminal(t.deviceToken, session).get('/pos/menu/terminal').expect(200);
    await api(A).put(`/members/${cashier.membershipId}/permission-overrides/POS_SELL`).send({ effect: 'REVOKE', note: 'Deneme' }).expect(200);
    const res = await terminal(t.deviceToken, session).get('/pos/menu/terminal').expect(403);
    expect(res.body.code).toBe('POS_NOT_ALLOWED');
    await api(A).delete(`/members/${cashier.membershipId}/permission-overrides/POS_SELL`).expect(200);
    await terminal(t.deviceToken, session).get('/pos/menu/terminal').expect(200);
  });

  it('panel hesabı başka bir kasaya aitse personel ve ayarlar dönmez, eşleme korunur', async () => {
    const device = await pairedTerminal(A, A.branchId, 'Telefondaki kasa');
    const get = (expected: string) => terminal(device.deviceToken).get('/pos/terminal').set('X-Pos-Account-Id', expected);
    await terminal('ipt_uydurma').get('/pos/terminal').set('X-Pos-Account-Id', B.accountId).expect(401);
    for (const expected of [B.accountId, 'bozuk', A.accountId + ', ' + B.accountId]) {
      const blocked = await get(expected).expect(409);
      expect(blocked.body.code).toBe('POS_ACCOUNT_MISMATCH');
      for (const field of ['terminal', 'staff', 'settings']) expect(blocked.body).not.toHaveProperty(field);
      for (const value of [A.accountId, B.accountId, 'Telefondaki kasa', 'POS Kafe', 'Ayşe Kasa']) {
        expect(blocked.text).not.toContain(value);
      }
    }
    const resumed = await get(A.accountId.toUpperCase()).expect(200);
    expect(resumed.body.terminal).toMatchObject({ accountId: A.accountId, name: 'Telefondaki kasa' });
    expect(resumed.body.staff).toContainEqual(expect.objectContaining({ name: 'Ayşe Kasa' }));
    await terminal(device.deviceToken).get('/pos/terminal').expect(200);
  });

  it('hesap ayrımı: başka hesabın terminali, personeli ve kataloğu görünmez', async () => {
    await api(B, B).put('/modules/SALES').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    const tA = await pairedTerminal(A, A.branchId, 'Kasa ayrım');
    const tB = await pairedTerminal(B, B.branchId, 'B kasası');
    // B'nin sahibi A'nın terminalini göremez, kaldıramaz.
    expect((await api(B, B).get('/pos/terminals').expect(200)).body.some((t: any) => t.id === tA.id)).toBe(false);
    await api(B, B).delete(`/pos/terminals/${tA.id}`).expect(404);
    // A'nın personeli B'nin terminalinde giremez.
    await terminal(tB.deviceToken).post('/pos/session').send({ membershipId: cashier.membershipId, pin: '3691' }).expect(401);
    expect((await terminal(tB.deviceToken).get('/pos/terminal').expect(200)).body.staff).toEqual([]);
    // Uygulama rolüyle B bağlamında A'nın satırları okunmaz (RLS).
    const app_ = new Client({ connectionString: testEnv().appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.account_id', $1, true)`, [B.accountId]);
      const r = await app_.query('SELECT count(*)::int AS n FROM pos_terminals WHERE account_id = $1', [A.accountId]);
      expect(r.rows[0].n).toBe(0);
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });
});
