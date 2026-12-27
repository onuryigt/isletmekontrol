/**
 * Kasaya yalnız QR ile giriş: işaretli kişinin PIN'i hiçbir yerde geçmez,
 * telefonundan onayla girer. Kesintide de istisna yoktur: kasanın kişi listesi
 * işaretliyi söyler, sunucu PIN'e bağlı hiçbir yolu açmaz.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('kasaya yalnız QR ile giriş', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let cashier: Person;
  let waiter: Person;
  let manager: Person;
  let deviceToken: string;
  let terminalId: string;
  let session: string;
  let staffMethod: string;
  let tost: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => A);
  const setQr = (p: { membershipId: string }, enabled: boolean, by: { token: string } = A) => api(by).put(`/pos/staff/${p.membershipId}/qr-only`).send({ enabled });
  const setPin = (p: Person, pin: string) => api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin });
  const byName = (p: Person, pin: string) => terminal(deviceToken).post('/pos/session').send({ membershipId: p.membershipId, pin });
  const byQr = async (p: { token: string }) => {
    const { token } = (await terminal(deviceToken).post('/pos/terminal/qr').expect(201)).body;
    await api(p).post('/pos/terminal/qr/confirm').send({ token }).expect(200);
    return (await terminal(deviceToken).post('/pos/terminal/qr/session').send({ token }).expect(200)).body.sessionToken as string;
  };
  const onTill = async (p: Person) => (await terminal(deviceToken).get('/pos/terminal').expect(200)).body.staff.find((s: any) => s.membershipId === p.membershipId);
  const inPanel = async (p: Person) => (await api(A).get('/pos/staff').query({ branchId: A.branchId }).expect(200)).body.find((s: any) => s.membershipId === p.membershipId);
  const proofs = async (p: Person) => (await db.query('SELECT count(*)::int AS n FROM pos_staff_logins WHERE membership_id = $1 AND terminal_id = $2', [p.membershipId, terminalId])).rows[0].n;
  const ticket = async () => {
    const t = terminal(deviceToken, session);
    const tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: tost, quantity: 1 });
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  };
  const send = (t: any, body: object) => terminal(deviceToken, session).post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'QR Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Can Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    for (const [p, pin] of [[cashier, '1357'], [waiter, '2468'], [manager, '8642']] as const) await setPin(p, pin).expect(200);
    tost = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(A).put(`/pos-admin/staff-points/items/${tost}`).send({ staffAllowed: true, staffPoints: 1 }).expect(200);
    await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 500 }).expect(200);
    staffMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'STAFF_POINTS', name: 'Personel puanı' }).expect(201)).body.id;
    ({ deviceToken, id: terminalId } = await pairedTerminal(A, A.branchId, 'Kasa'));
    session = await login(deviceToken, cashier.membershipId, '1357');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('varsayılan kapalıdır: kimse işaretli değil, PIN çalışır, QR onayı PIN kanıtı yazmaz', async () => {
    expect(await onTill(waiter)).toMatchObject({ qrOnly: false, pinLength: 4 });
    expect(await inPanel(waiter)).toMatchObject({ qrOnly: false, hasPin: true });
    await byQr(waiter);
    expect(await proofs(waiter)).toBe(0);
    await byName(waiter, '2468').expect(200);
    expect(await proofs(waiter)).toBe(1);
  });

  it('işaretlenince açık kasa oturumu biter, PIN ne adla ne doğrudan geçer; QR onayıyla girilir', async () => {
    const open = (await byName(waiter, '2468').expect(200)).body.sessionToken;
    expect((await setQr(waiter, true, manager).expect(200)).body).toEqual({ qrOnly: true });
    expect((await terminal(deviceToken, open).get('/pos/session').expect(401)).body.code).toBe('POS_SESSION_REQUIRED');
    for (let i = 0; i < 6; i += 1) {
      const r = await byName(waiter, i ? '9091' : '2468');
      expect([r.status, r.body.code]).toEqual([403, 'POS_QR_ONLY']);
    }
    expect((await terminal(deviceToken).post('/pos/session/pin').send({ pin: '2468' }).expect(401)).body.code).toBe('POS_PIN_INVALID');
    // Hatalı PIN denemeleri QR girişini kilitlemez.
    const s = await byQr(waiter);
    await terminal(deviceToken, s).get('/pos/session').expect(200);
    // Eski PIN'in özeti de kalmaz.
    expect((await db.query('SELECT pin_hash, pin_length FROM pos_staff_pins WHERE membership_id = $1', [waiter.membershipId])).rows[0]).toEqual({ pin_hash: expect.stringMatching(/^!qr-/), pin_length: null });
    // Yineleme ikinci kez iş yapmaz: açık oturum düşmez.
    await setQr(waiter, true).expect(200);
    await terminal(deviceToken, s).get('/pos/session').expect(200);
    const logs = (await db.query("SELECT meta FROM audit_logs WHERE action = 'pos.qr_only_set' AND entity_id = $1", [waiter.membershipId])).rows;
    expect(logs).toEqual([{ meta: { enabled: true } }]);
    expect((await db.query("SELECT 1 FROM notifications WHERE kind = 'POS_QR_ONLY' AND membership_id = $1", [waiter.membershipId])).rowCount).toBe(1);
  });

  it('kasanın kişi listesi işareti söyler (yerel PIN kaydı buna göre silinir); QR onayı yerel merkez kanıtıdır', async () => {
    expect(await onTill(waiter)).toMatchObject({ qrOnly: true, pinLength: null, locked: false });
    expect(await inPanel(waiter)).toMatchObject({ qrOnly: true, hasPin: false });
    expect((await api(waiter).get('/pos/me/pin').expect(200)).body).toMatchObject({ qrOnly: true, hasPin: false });
    await db.query('DELETE FROM pos_staff_logins WHERE membership_id = $1', [waiter.membershipId]);
    await byQr(waiter);
    expect(await proofs(waiter)).toBe(1);
  });

  it('işaretliye PIN verilemez, kişi kendisi de belirleyemez; yetkisi artınca da QR girişi durur', async () => {
    for (const r of [await setPin(waiter, '7391'), await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ generate: true }), await api(waiter).put('/pos/me/pin').send({ pin: '7391' }), await api(A).delete(`/pos/staff/${waiter.membershipId}/pin`)]) {
      expect([r.status, r.body.code]).toEqual([409, 'POS_QR_ONLY']);
    }
    const roles = (await api(A).get('/roles').expect(200)).body as { id: string; name: string }[];
    const role = (name: string) => roles.find((r) => r.name === name)!.id;
    await api(A).patch('/members/' + waiter.membershipId).send({ roleId: role('Şube Müdürü') }).expect(200);
    await byQr(waiter);
    expect((await inPanel(waiter)).qrOnly).toBe(true);
    await api(A).patch('/members/' + waiter.membershipId).send({ roleId: role('Personel') }).expect(200);
  });

  it('personel puanı ödemesinde ve yönetici onayında da PIN geçmez; işaretli yönetici kasadaki onaycı listesinde değildir', async () => {
    const paid = await send(await ticket(), { type: 'PAY', paymentMethodId: staffMethod, mode: 'FULL', staffMembershipId: waiter.membershipId, staffPin: '2468' });
    expect([paid.status, paid.body.code]).toEqual([403, 'POS_QR_ONLY']);

    const t = await ticket();
    const cancel = (over: object = {}) => send(t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı', ...over });
    await db.query('UPDATE pos_staff_pins SET temporary = false WHERE membership_id = $1', [manager.membershipId]);
    expect((await cancel()).body.approvers).toContainEqual(expect.objectContaining({ membershipId: manager.membershipId }));
    await setQr(manager, true).expect(200);
    const need = (await cancel()).body;
    expect(need.approvers ?? []).not.toContainEqual(expect.objectContaining({ membershipId: manager.membershipId }));
    const r = await cancel({ approval: { membershipId: manager.membershipId, pin: '8642' } });
    expect([r.status, r.body.code]).toEqual([403, 'POS_QR_ONLY']);
    // İşareti kendisi kaldıramaz; hesap sahibi kaldırır ve yeni PIN verilir.
    expect((await setQr(manager, false, manager).expect(403)).body.code).toBe('POS_QR_ONLY_SELF');
    await setQr(manager, false).expect(200);
    expect((await byName(manager, '8642')).body.code).toBe('POS_PIN_INVALID');
    await setPin(manager, '8642').expect(200);
    await cancel({ approval: { membershipId: manager.membershipId, pin: '8642' } }).expect(200);
  });

  it('tek onaycı yalnız QR ile giriyorsa iş durmaz: kasa uzaktan onaya yönlendirir, onay telefondan verilir, kurallar kaydedilir', async () => {
    const remote = `/pos/approvals/settings/${A.branchId}`;
    const putRules = (threshold: number) => api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'DISCOUNT', enabled: true, threshold }] });
    const count = async () => (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body.branches.find((b: any) => b.id === A.branchId).approverCount;
    await putRules(1_000).expect(200);
    const before = await count();
    await setQr(manager, true).expect(200);
    expect(await count()).toBe(before);
    await putRules(2_000).expect(200);
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, branchId: A.branchId, rules: [{ action: 'DISCOUNT', enabled: true, threshold: 2_000 }] }).expect(200);

    const t = await ticket();
    const cancel = { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' };
    const need = await send(t, cancel).set('Accept-Language', 'en').expect(403);
    expect(need.body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', approvers: [] });
    expect(need.body.details).toContainEqual('No one can approve at the till. Request remote approval. Can approve: Mine Müdür.');
    const asked = (await terminal(deviceToken, session).post(`/pos/terminal/approvals/ticket/${t.id}`).send({ clientOpId: randomUUID(), version: t.version, ...cancel }).expect(201)).body;
    expect((await api(manager).post(`/pos/approvals/${asked.id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body).toMatchObject({ decision: 'APPROVED', result: 'APPLIED' });

    // Uzaktan onaycı olarak başkası seçiliyse işaretli müdür onaycı sayılmaz.
    const other = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Naz Müdür');
    await api(A).put(remote).send({ minutes: 5, timeout: 'WAIT', roles: [], rules: [], people: [{ membershipId: other.membershipId }] }).expect(200);
    expect(await count()).toBe(before - 1);
    await api(A).patch('/members/' + other.membershipId).send({ status: 'DISABLED' }).expect(200);
    expect((await send(await ticket(), cancel).expect(403)).body.code).toBe('POS_NO_APPROVER');
    const refused = await putRules(3_000).expect(422);
    expect(refused.body).toMatchObject({ code: 'APPROVER_REQUIRED', actions: ['DISCOUNT'] });
    expect(refused.body.message).toContain("satış ekranı PIN'i ya da yalnız QR ile giriş");
    await db.query('DELETE FROM pos_remote_policies WHERE branch_id = $1', [A.branchId]);
    await setQr(manager, false).expect(200);
  });

  it('yetki: kapsam dışı ve geniş yetkili kişi işaretlenemez; telefonu olmayan kasa personeli önce bağlanır', async () => {
    const branch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak' }).expect(201)).body.id;
    const far = await invite('Personel', [{ branchId: branch }], 'Uzak Kişi');
    await setQr(far, true, manager).expect(403);
    const owner = (await api(A).get('/members').expect(200)).body.find((m: any) => m.role.isOwner);
    await setQr({ membershipId: owner.id }, true, manager).expect(403);
    await setQr(waiter, true, cashier).expect(403);
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    const till = (await api(A).post('/members/till').send({ id: randomUUID(), fullName: 'Kasa Kişi', roleId, branchIds: [A.branchId], shiftEnabled: true }).expect(201)).body.member;
    expect((await setQr({ membershipId: till.id }, true).expect(409)).body.code).toBe('POS_QR_ONLY_NEEDS_PHONE');
  });

  it('işten çıkıp yeniden işe alınan kişide işaret kalmaz', async () => {
    const p = await invite('Personel', [{ branchId: A.branchId }], 'Giden Kişi');
    await setQr(p, true).expect(200);
    expect((await inPanel(p)).qrOnly).toBe(true);
    await api(A).post(`/personnel/people/${p.membershipId}/departure`).send({ leftOn: new Date().toISOString().slice(0, 10), reason: 'RESIGNED' }).expect(200);
    expect((await db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [p.membershipId])).rowCount).toBe(0);
  });

  it('kasa listesi PIN olup olmadığını ve PIN sürümünü söyler: yalnız PIN değişince değişir, giriş yanıtında da gelir, özet sızmaz', async () => {
    const person = await invite('Personel', [{ branchId: A.branchId }], 'Sürüm Kişisi');
    const loginBody = async (pin: string) => (await byName(person, pin).expect(200)).body;
    await setPin(person, '7391').expect(200);
    const first = await onTill(person);
    expect(first).toMatchObject({ hasPin: true, qrOnly: false, pinVersion: expect.stringMatching(/^[\w-]{10}$/) });
    expect((await loginBody('7391')).staff).toMatchObject({ membershipId: person.membershipId, pinVersion: first.pinVersion });
    expect((await terminal(deviceToken).post('/pos/session/pin').send({ pin: '7391' }).expect(200)).body.staff.pinVersion).toBe(first.pinVersion);
    // Hatalı deneme ve kilit sürümü değiştirmez.
    for (let i = 0; i < 5; i += 1) await byName(person, '9091');
    expect(await onTill(person)).toMatchObject({ locked: true, hasPin: true, pinVersion: first.pinVersion });
    // Aynı PIN yeniden verilse de kayıt yenilenir.
    await setPin(person, '7391').expect(200);
    const second = await onTill(person);
    expect(second.pinVersion).not.toBe(first.pinVersion);
    expect((await loginBody('7391')).staff.pinVersion).toBe(second.pinVersion);
    // Yalnız QR: PIN yok, sürüm yok; QR girişinin yanıtı da sürüm vermez.
    await setQr(person, true).expect(200);
    expect(await onTill(person)).toMatchObject({ hasPin: false, pinVersion: null, qrOnly: true });
    const { token } = (await terminal(deviceToken).post('/pos/terminal/qr').expect(201)).body;
    await api(person).post('/pos/terminal/qr/confirm').send({ token }).expect(200);
    expect((await terminal(deviceToken).post('/pos/terminal/qr/session').send({ token }).expect(200)).body.staff.pinVersion).toBeNull();
    // İşaret kalkınca kişinin PIN'i yoktur: listeden düşer; yeni PIN yeni sürümdür.
    await setQr(person, false).expect(200);
    expect(await onTill(person)).toBeUndefined();
    await setPin(person, '7391').expect(200);
    const third = await onTill(person);
    expect(third.hasPin).toBe(true);
    expect([first.pinVersion, second.pinVersion]).not.toContain(third.pinVersion);
    const { pin_hash: hash } = (await db.query('SELECT pin_hash FROM pos_staff_pins WHERE membership_id = $1', [person.membershipId])).rows[0];
    const raw = JSON.stringify([(await terminal(deviceToken).get('/pos/terminal').expect(200)).body, await loginBody('7391')]);
    expect(raw).not.toContain('pinHash');
    expect(raw).not.toContain(hash);
  });
});
