/**
 * Büyük iadede ikinci onay: işletmenin iade kuralı onay yetkisi olan kişiye de
 * uygulanır. Ayar, bölünmüş iade, hesap sahibi, onaycısız şube ve uzaktan onay.
 */
import { randomUUID } from 'node:crypto';

import { Person } from './pos-helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

const APPROVALS = '/pos/terminal/approvals/ticket/';

describe('iadede ikinci onay', () => {
  let k: Pos5;
  let ownerId: string;
  /** İşletme Yöneticisi: işlem kurallarını değiştirebilir, onay da verir. */
  let boss: Person;
  let sessionOwner: string, sessionBoss: string;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const owner = () => k.kit.api(k.A);
  const terminal = (session: string) => k.kit.terminal(k.deviceToken, session);
  const ops = async () => (await owner().get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body;
  const put = (p: { token: string }, body: object) => k.kit.api(p).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [], ...body });
  const rule = (threshold: number, enabled = true) => ({ rules: [{ action: 'REFUND', enabled, threshold }] });
  const remote = (p: { token: string }, body: object) => k.kit.api(p).put('/pos/approvals/settings/' + k.A.branchId).send({ minutes: 5, timeout: 'WAIT', roles: [], people: [{ membershipId: k.manager.membershipId }], rules: [], ...body });
  const REFUND = { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false };
  const lineOf = (t: any, item: string) => t.lines.find((l: any) => l.menuItemId === item).id;

  async function paid(items: [string, number][]) {
    const t = await k.ticketWith(k.M(), items);
    return (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  }

  beforeAll(async () => {
    k = await pos5Setup('İkinci Onay Lokantası');
    ownerId = (await k.db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [k.A.accountId, k.A.userId])).rows[0].id;
    boss = await k.kit.invite('İşletme Yöneticisi', [{ businessId: k.A.businessId }], 'Banu Yönetici');
    await put(k.A, rule(50_000)).expect(200);
  });
  afterAll(async () => k?.close());

  it('şubede başka onaycı yoksa müdüre ne olacağını söyler; hesap sahibi uzaktan onaylar', async () => {
    let t = await paid([[k.items.buyuk, 1]]);
    const need = await cmd(k.M(), t, REFUND, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', actionLabel: 'İade', amount: 100_000, reasons: ['RULE'], approvers: [] });
    expect(need.details.join(' ')).toMatch(/500,00 ₺ ve üstü onay ister.*Uzaktan onay isteyin/);
    // Kendi PIN'i ile olmaz.
    expect((await cmd(k.M(), t, { ...REFUND, ...k.approve() }, 400)).code).toBe('POS_APPROVER_SELF');

    const { id } = (await k.M().post(APPROVALS + t.id).send({ ...REFUND, clientOpId: randomUUID(), version: t.version }).expect(201)).body;
    const row = (await k.db.query(`SELECT recipients FROM pos_approval_requests WHERE id = $1`, [id])).rows[0];
    expect(row.recipients.sort()).toEqual([ownerId, boss.membershipId].sort());
    expect((await owner().post(`/pos/approvals/${id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect((t.ticket ?? t).refundedTotal).toBe(100_000);
  });

  it('uzaktan onayda yalnız iadeyi isteyen müdür seçiliyse talep hesap sahibine gider', async () => {
    await remote(k.A, {}).expect(200);
    const t = await paid([[k.items.buyuk, 1]]);
    expect((await cmd(k.M(), t, REFUND, 403)).code).toBe('POS_APPROVAL_REQUIRED');
    const { id } = (await k.M().post(APPROVALS + t.id).send({ ...REFUND, clientOpId: randomUUID(), version: t.version }).expect(201)).body;
    expect((await k.db.query(`SELECT recipients FROM pos_approval_requests WHERE id = $1`, [id])).rows[0].recipients).toEqual([ownerId]);
    const list = (await owner().get('/pos/approvals').expect(200)).body.rows;
    expect(list.find((r: any) => r.id === id).canDecide).toBe(true);
    expect((await owner().post(`/pos/approvals/${id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    await k.db.query(`DELETE FROM pos_remote_policies WHERE branch_id = $1`, [k.A.branchId]);
  });

  it('kasada başka yetkilinin PIN\'i ile onaylanır; hesap sahibi kendi iadesinde beklemez; eşik altı değişmez', async () => {
    await owner().put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    await owner().put(`/pos/staff/${ownerId}/pin`).send({ pin: '7531' }).expect(200);
    sessionBoss = await k.kit.login(k.deviceToken, boss.membershipId, '9753');
    sessionOwner = await k.kit.login(k.deviceToken, ownerId, '7531');

    let t = await paid([[k.items.buyuk, 1]]);
    const need = await cmd(k.M(), t, REFUND, 403);
    expect(need.approvers.map((a: any) => a.membershipId).sort()).toEqual([boss.membershipId, ownerId].sort());
    t = (await cmd(k.M(), t, { ...REFUND, approval: { membershipId: boss.membershipId, pin: '9753' } })).ticket;
    expect(t.refundedTotal).toBe(100_000);
    const a = (await k.db.query(`SELECT requested_by_membership_id AS by, approver_membership_id AS ok, amount, reasons FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'`, [t.id])).rows;
    expect(a).toEqual([{ by: k.manager.membershipId, ok: boss.membershipId, amount: 100_000, reasons: ['RULE'] }]);

    const own = await paid([[k.items.buyuk, 1]]);
    expect((await cmd(terminal(sessionOwner), own, REFUND)).ticket.refundedTotal).toBe(100_000);
    const small = await paid([[k.items.kebap, 1]]);
    expect((await cmd(k.M(), small, REFUND)).ticket.refundedTotal).toBe(30_000);
  });

  it('aynı satışın bugünkü iadeleri toplanır; dünkü iade ve başka satış sayılmaz', async () => {
    const one = (t: any) => ({ ...REFUND, lines: [{ lineId: lineOf(t, k.items.kebap), quantity: 1 }] });
    let t = await paid([[k.items.kebap, 3]]);
    t = (await cmd(k.M(), t, one(t))).ticket;
    expect(t.refundedTotal).toBe(30_000);
    const need = await cmd(k.M(), t, one(t), 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 30_000, reasons: ['RULE'] });
    expect(need.details.join(' ')).toMatch(/bugün.*600,00 ₺/i);
    // Başka satışın iadesi etkilenmez.
    const other = await paid([[k.items.kebap, 1]]);
    expect((await cmd(k.M(), other, one(other))).ticket.refundedTotal).toBe(30_000);
    // İlk iade dün yapılmış olsaydı bugünkü toplam eşiğin altında kalırdı.
    await k.db.query(`SET session_replication_role = replica`);
    await k.db.query(`UPDATE pos_refunds SET created_at = created_at - INTERVAL '1 day' WHERE ticket_id = $1`, [t.id]);
    await k.db.query(`SET session_replication_role = origin`);
    expect((await cmd(k.M(), t, one(t))).ticket.refundedTotal).toBe(60_000);
  });

  it('onayı müdür kendisi gevşetemez: ayar, eşik, kural, şube kuralı ve uzaktan onay ayarı', async () => {
    expect((await ops()).refundSecondApproval).toEqual({ enabled: true, canTurnOff: true });
    expect((await k.kit.api(boss).get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.refundSecondApproval).toEqual({ enabled: true, canTurnOff: false });
    const refuse = async (r: PromiseLike<{ body: any }>) => expect((await r).body).toMatchObject({ statusCode: 403, code: 'POS_REFUND_RULE_OWNER' });
    await refuse(put(boss, { refundSecondApproval: false }));
    await refuse(put(boss, rule(60_000)));
    await refuse(put(boss, rule(0, false)));
    await refuse(put(boss, { branchId: k.A.branchId, ...rule(0, false) }));
    // Şube müdürü şubenin uzaktan onay ayarını değiştirebilir, iade kuralını gevşetemez.
    await refuse(remote(k.manager, { rules: [{ action: 'REFUND', enabled: false, threshold: 0 }] }));
    // Sıkılaştırma, aynı değer ve öteki kurallar serbest.
    await put(boss, { rules: [{ action: 'REFUND', enabled: true, threshold: 40_000 }, { action: 'TREAT', enabled: false, threshold: 0 }], refundSecondApproval: true }).expect(200);
    await remote(k.manager, { rules: [{ action: 'REFUND', enabled: true, threshold: 30_000 }] }).expect(200);
    // Şubedeki sıkı değeri kaldırmak da gevşetmedir.
    await refuse(remote(k.manager, {}));
    await remote(k.A, {}).expect(200);
    await k.db.query(`DELETE FROM pos_remote_policies WHERE branch_id = $1`, [k.A.branchId]);
    // İşletmenin ayarıdır; şubeye özel gönderilemez.
    await put(k.A, { branchId: k.A.branchId, refundSecondApproval: false }).expect(400);
    await put(k.cashier, { refundSecondApproval: true }).expect(403);
  });

  it('sahip ayarı kapatınca müdür onaysız iade yapar; kural kasiyere sürer; değişiklik geçmişte', async () => {
    await put(k.A, { refundSecondApproval: false }).expect(200);
    const log = (await k.db.query(`SELECT meta, actor_user_id FROM audit_logs WHERE account_id = $1 AND action = 'pos.refund_second_approval_off'`, [k.A.accountId])).rows;
    expect(log).toEqual([{ actor_user_id: k.A.userId, meta: { from: true, to: false } }]);
    const t = await paid([[k.items.buyuk, 1]]);
    expect((await cmd(k.W(), t, REFUND, 403)).reasons).toEqual(['PERMISSION', 'RULE']);
    expect((await cmd(k.M(), t, REFUND)).ticket.refundedTotal).toBe(100_000);
    // Aynı sınırı kullanan ödeme silme onayı açıkken kuralı yine yalnız sahip gevşetir; ikisi de kapalıyken eskisi gibi değiştirilir.
    expect((await put(boss, rule(70_000)).expect(403)).body.code).toBe('POS_REFUND_RULE_OWNER');
    await put(k.A, { paymentVoidApproval: false }).expect(200);
    await put(boss, rule(70_000)).expect(200);
    await put(boss, { refundSecondApproval: true }).expect(200);
    expect((await k.db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.refund_second_approval_on'`, [k.A.accountId])).rows[0].n).toBe(1);
  });

  it('iade kuralı kapalıyken müdür onaysız iade yapar; öteki işlemlerde onaycı bugünkü gibi beklemez', async () => {
    const t = await paid([[k.items.buyuk, 1]]);
    expect((await cmd(terminal(sessionBoss), t, REFUND, 403)).code).toBe('POS_APPROVAL_REQUIRED');
    await put(k.A, { rules: [{ action: 'REFUND', enabled: false, threshold: 0 }, { action: 'TREAT', enabled: true, threshold: 0 }] }).expect(200);
    expect((await cmd(terminal(sessionBoss), t, REFUND)).ticket.refundedTotal).toBe(100_000);
    const open = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    await cmd(k.M(), open, { type: 'TREAT', lineId: open.lines[0].id, reason: 'İşletme ikramı' });
  });

  it('müdür iade onayı verenin PIN\'ini belirleyip onun adına onaylayamaz; kendi PIN\'i, kasiyerinki ve sahibin yetkisi değişmez', async () => {
    const pin = (p: { token: string }, membershipId: string, value: string) => k.kit.api(p).put(`/pos/staff/${membershipId}/pin`).send({ pin: value });
    await put(k.A, rule(40_000)).expect(200);
    const roles = (await owner().get('/roles').expect(200)).body;
    const invite = (p: { token: string }, role: string, value: string) => k.kit.api(p).post('/invitations')
      .send({ email: `davet-${randomUUID()}@ornek.com`, roleId: roles.find((r: any) => r.name === role).id, units: [{ branchId: k.A.branchId }], posPin: value });
    expect((await invite(boss, 'Şube Müdürü', '4682').expect(403)).body.code).toBe('POS_APPROVER_PIN_OWNER');
    await invite(boss, 'Personel', '4682').expect(201);
    await invite(k.A, 'Şube Müdürü', '5791').expect(201);
    for (const [who, target] of [[k.manager, ownerId], [boss, ownerId], [k.manager, boss.membershipId], [boss, k.manager.membershipId]] as const) {
      expect((await pin(who, target, '4682').expect(403)).body.code).toBe('POS_APPROVER_PIN_OWNER');
      // Sistemin ürettiği PIN de müdüre gösterileceği için aynı kurala uyar.
      expect((await k.kit.api(who).put(`/pos/staff/${target}/pin`).send({ generate: true }).expect(403)).body.code).toBe('POS_APPROVER_PIN_OWNER');
    }
    const t = await paid([[k.items.buyuk, 1]]);
    expect((await cmd(k.M(), t, { ...REFUND, approval: { membershipId: ownerId, pin: '4682' } }, 403)).code).toBe('POS_APPROVER_PIN_INVALID');
    // PIN kaldırılıp yeniden belirlenerek de aşılamaz: müdür sahibin PIN'ini kaldıramaz, sahip kaldırsa da belirleyemez.
    expect((await k.kit.api(k.manager).delete(`/pos/staff/${ownerId}/pin`).expect(403)).body.code).toBe('POS_PIN_WIDER_RIGHTS');
    await k.kit.api(k.A).delete(`/pos/staff/${ownerId}/pin`).expect(200);
    await pin(k.manager, ownerId, '4682').expect(403);
    await pin(k.A, ownerId, '7531').expect(200);
    const waiter = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], 'Ece Kasa');
    await pin(k.manager, waiter.membershipId, '1597').expect(200);
    await pin(boss, boss.membershipId, '9753').expect(200);
    // Kural kapalıyken ya da ikinci onayların ikisi de kapalıyken yetkisi yeten belirler; kendinden geniş yetkilininkini yine belirleyemez.
    await put(k.A, rule(40_000, false)).expect(200);
    await pin(boss, k.manager.membershipId, '8642').expect(200);
    expect((await pin(k.manager, boss.membershipId, '4682').expect(403)).body.code).toBe('POS_PIN_WIDER_RIGHTS');
    await put(k.A, { ...rule(40_000), refundSecondApproval: false, paymentVoidApproval: false }).expect(200);
    await pin(boss, k.manager.membershipId, '8642').expect(200);
    expect((await pin(k.manager, boss.membershipId, '4682').expect(403)).body.code).toBe('POS_PIN_WIDER_RIGHTS');
  });

  it('müdür PIN\'ini bildiği onaycıya sonradan iade yetkisi vererek kendi iadesini onaylayamaz', async () => {
    await put(k.A, { ...rule(40_000), refundSecondApproval: true, paymentVoidApproval: true }).expect(200);
    const manager = (await owner().get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü');
    const role = async (name: string, without: string[]) => (await owner().post('/roles').send({ name, permissions: manager.permissions.filter((p: any) => !without.includes(p.permission)).map(({ permission, scope }: any) => ({ permission, scope })) }).expect(201)).body.id;
    const approver = await role('Onaycı', ['POS_MANAGE', 'POS_REFUND', 'POS_PAYMENT_VOID']);
    const refunder = await role('İade Onaycısı', ['POS_MANAGE']);
    const p = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], 'Can Onaycı');
    await owner().patch(`/members/${p.membershipId}`).send({ roleId: approver }).expect(200);
    await k.kit.api(boss).put(`/pos/staff/${p.membershipId}/pin`).send({ pin: '8461' }).expect(200);
    expect((await k.kit.api(boss).patch(`/members/${p.membershipId}`).send({ roleId: refunder }).expect(200)).body.pinRemoved).toBe(true);

    await k.kit.api(boss).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const mine = terminal(await k.kit.login(k.deviceToken, boss.membershipId, '9753'));
    const t = (await cmd(mine, await k.ticketWith(mine, [[k.items.buyuk, 1]]), { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    await cmd(mine, t, { ...REFUND, approval: { membershipId: p.membershipId, pin: '8461' } }, 403);
    // Kişinin kendi belirlediği PIN'le onay verilir.
    await k.kit.api(p).put('/pos/me/pin').send({ pin: '6284' }).expect(200);
    expect((await cmd(mine, t, { ...REFUND, approval: { membershipId: p.membershipId, pin: '6284' } })).ticket.refundedTotal).toBe(100_000);
  });

  it('iade ya da onay izni süreyle geri alınmış kişinin PIN\'ini de müdür belirleyemez; kalıcı geri almada belirler', async () => {
    await put(k.A, { ...rule(40_000), refundSecondApproval: true, paymentVoidApproval: true }).expect(200);
    const pin = (p: { token: string }, membershipId: string, value: string) => k.kit.api(p).put(`/pos/staff/${membershipId}/pin`).send({ pin: value });
    const revoke = (id: string, permission: string, expiresAt?: string) => owner().put(`/members/${id}/permission-overrides/${permission}`).send({ effect: 'REVOKE', expiresAt }).expect(200);
    const later = () => new Date(Date.now() + 3_600_000).toISOString();
    const hasPin = async (id: string) => (await k.db.query('SELECT 1 FROM pos_staff_pins WHERE membership_id = $1', [id])).rows.length > 0;
    const person = (name: string) => k.kit.invite('Şube Müdürü', [{ branchId: k.A.branchId }], name);
    for (const permissions of [['POS_REFUND', 'POS_PAYMENT_VOID'], ['POS_APPROVE']]) {
      const p = await person('Süreli ' + permissions[0]);
      await pin(k.A, p.membershipId, '8472').expect(200);
      // Süreli geri almayı eklemek ve kaldırmak kalıcı yetkiyi değiştirmez: PIN durur.
      for (const x of permissions) expect((await revoke(p.membershipId, x, later())).body.pinRemoved).toBeUndefined();
      expect((await pin(boss, p.membershipId, '8473').expect(403)).body.code).toBe('POS_APPROVER_PIN_OWNER');
      const row = (await k.kit.api(boss).get('/pos/staff').query({ branchId: k.A.branchId }).expect(200)).body.find((m: any) => m.membershipId === p.membershipId);
      expect(row).toMatchObject({ hasPin: true, canManage: true });
      for (const x of permissions) expect((await owner().delete(`/members/${p.membershipId}/permission-overrides/${x}`).expect(200)).body.pinRemoved).toBeUndefined();
      expect(await hasPin(p.membershipId)).toBe(true);
      for (const x of permissions) await revoke(p.membershipId, x, later());
      await pin(k.A, p.membershipId, '8474').expect(200);
      await k.kit.api(p).put('/pos/me/pin').send({ pin: '8475' }).expect(200);
      // Kalıcı geri alınınca onaycı değildir; geri almaya süre konunca yetki geri gelecek demektir, verilen PIN kalkar.
      for (const x of permissions) await revoke(p.membershipId, x);
      await pin(boss, p.membershipId, '8476').expect(200);
      expect((await revoke(p.membershipId, permissions[0], later())).body.pinRemoved).toBe(true);
      expect(await hasPin(p.membershipId)).toBe(false);
    }
  });
});
