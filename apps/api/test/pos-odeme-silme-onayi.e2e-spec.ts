/**
 * Alınmış ödemeyi silmede ikinci onay: kapanmış satışı yeniden açıp ödemeyi
 * silmek de parayı kasadan çıkarır. İade sınırıyla aynı tutar ve aynı günlük
 * toplam geçerlidir; onay yalnız silmede ve bir kez istenir.
 */
import { randomUUID } from 'node:crypto';

import { Person } from './pos-helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

const REOPEN = { type: 'REOPEN', reason: 'Ödeme düzeltme' };
const REFUND = { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false };

describe('ödeme silmede ikinci onay', () => {
  let k: Pos5;
  let ownerId: string;
  let boss: Person;
  let sessionOwner: string;
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const owner = () => k.kit.api(k.A);
  const OWNER = () => k.kit.terminal(k.deviceToken, sessionOwner);
  const put = (p: { token: string }, body: object) => k.kit.api(p).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [], ...body });
  const rule = (threshold: number, enabled = true) => ({ rules: [{ action: 'REFUND', enabled, threshold }] });
  const byBoss = { approval: { membershipId: '', pin: '9753' } };
  const del = (t: any, n = 0) => ({ type: 'PAYMENT_VOID', paymentId: t.payments[n].id, reason: 'Yanlış tutar' });
  const approvals = async (id: string) => (await k.db.query(`SELECT action, amount, approver_membership_id AS ok FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED' ORDER BY created_at`, [id])).rows;
  /** Ödemenin alındığı anı geriye alır. */
  const age = (id: string, minutes: number) => k.db.query(`UPDATE pos_ticket_payments SET created_at = created_at - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);

  /** Verilen tutarlarla nakit ödenmiş adisyon; ödemeler toplamı tutarsa kapanır. */
  async function paid(items: [string, number][], parts?: number[]) {
    let t = await k.ticketWith(k.M(), items);
    for (const amount of parts ?? [undefined]) {
      t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...(amount ? { mode: 'AMOUNT', amount } : {}) })).ticket;
    }
    return t;
  }
  const reopened = async (items: [string, number][], parts?: number[]) => (await cmd(k.M(), await paid(items, parts), REOPEN)).ticket;

  beforeAll(async () => {
    k = await pos5Setup('Ödeme Silme Lokantası');
    ownerId = (await k.db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [k.A.accountId, k.A.userId])).rows[0].id;
    boss = await k.kit.invite('İşletme Yöneticisi', [{ businessId: k.A.businessId }], 'Banu Yönetici');
    byBoss.approval.membershipId = boss.membershipId;
    await put(k.A, rule(50_000)).expect(200);
  });
  afterAll(async () => k?.close());

  it('şubede başka onaycı yoksa hesap sahibi uzaktan onaylar; seçili kişi yalnız müdürse de', async () => {
    await owner().put('/pos/approvals/settings/' + k.A.branchId).send({ minutes: 5, timeout: 'WAIT', roles: [], people: [{ membershipId: k.manager.membershipId }], rules: [] }).expect(200);
    const t = await reopened([[k.items.buyuk, 1]]);
    const need = await cmd(k.M(), t, del(t), 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE', approvers: [] });
    expect(need.details.join(' ')).toMatch(/Uzaktan onay isteyin/);
    const { id } = (await k.M().post('/pos/terminal/approvals/ticket/' + t.id).send({ ...del(t), clientOpId: randomUUID(), version: t.version }).expect(201)).body;
    expect((await k.db.query(`SELECT recipients FROM pos_approval_requests WHERE id = $1`, [id])).rows[0].recipients).toEqual([ownerId]);
    expect((await owner().get('/pos/approvals').expect(200)).body.rows.find((r: any) => r.id === id).canDecide).toBe(true);
    expect((await owner().post(`/pos/approvals/${id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    expect(await approvals(t.id)).toEqual([{ action: 'PAYMENT_DELETE', amount: 100_000, ok: ownerId }]);
    await k.db.query(`DELETE FROM pos_remote_policies WHERE branch_id = $1`, [k.A.branchId]);
  });

  it('müdür kapanmış satışı onaysız açar, ödemeyi silerken bir kez başka yetkilinin onayını bekler; sahip beklemez', async () => {
    await owner().put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    await owner().put(`/pos/staff/${ownerId}/pin`).send({ pin: '7531' }).expect(200);
    sessionOwner = await k.kit.login(k.deviceToken, ownerId, '7531');

    let t = await reopened([[k.items.buyuk, 1]]);
    const need = await cmd(k.M(), t, del(t), 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE', actionLabel: 'Ödeme silme', amount: 100_000, reasons: ['RULE'] });
    expect(need.details.join(' ')).toMatch(/500,00 ₺ ve üstü/);
    expect((await cmd(k.M(), t, { ...del(t), ...k.approve() }, 400)).code).toBe('POS_APPROVER_SELF');
    t = (await cmd(k.M(), t, { ...del(t), ...byBoss })).ticket;
    expect(t.paidTotal).toBe(0);
    expect(await approvals(t.id)).toEqual([{ action: 'PAYMENT_DELETE', amount: 100_000, ok: boss.membershipId }]);
    // Yeniden alıp kapatmak onay istemez.
    expect((await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket.status).toBe('PAID');

    const own = await reopened([[k.items.buyuk, 1]]);
    await k.M().post(`/pos/tickets/${own.id}/unlock`).expect(200);
    expect((await cmd(OWNER(), own, del(own))).ticket.paidTotal).toBe(0);
  });

  it('günlük düzeltme onaysız: sınır altı, yöntem düzeltme, yeni girilen ödeme; eski ödeme açık adisyonda da onay ister', async () => {
    const small = await reopened([[k.items.kebap, 1]]);
    expect((await cmd(k.M(), small, del(small))).ticket.paidTotal).toBe(0);

    const wrong = await paid([[k.items.buyuk, 1]]);
    const edited = (await cmd(k.M(), wrong, { type: 'PAYMENT_EDIT', paymentId: wrong.payments[0].id, paymentMethodId: k.methods.meal.id })).ticket;
    expect(edited).toMatchObject({ status: 'PAID', paidTotal: 100_000 });

    // Henüz kapanmamış adisyonda az önce yanlış girilen tutar.
    let t = await paid([[k.items.buyuk, 2]], [100_000]);
    t = (await cmd(k.M(), t, del(t))).ticket;
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 90_000 })).ticket;
    const last = t.payments.length - 1;
    await age(t.payments[last].id, 16);
    expect((await cmd(k.M(), t, del(t, last), 403)).code).toBe('POS_APPROVAL_REQUIRED');

    // Yeniden açılan satışta sonradan girilen ödeme de hemen düzeltilir; satışla alınan düzeltilmez.
    let r = await reopened([[k.items.buyuk, 1]]);
    r = (await cmd(k.M(), r, { type: 'ADD_ITEM', menuItemId: k.items.buyuk, quantity: 1 })).ticket;
    r = (await cmd(k.M(), r, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 80_000 })).ticket;
    r = (await cmd(k.M(), r, del(r, 1))).ticket;
    expect((await cmd(k.M(), r, del(r, 0), 403)).code).toBe('POS_APPROVAL_REQUIRED');
  });

  it('tahsil edilmeyen "Ödenmez" kaydını silmek para çıkarmaz, onay istemez', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
    t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.unpaid.id, reason: 'İşletme hesabı' })).ticket;
    t = (await cmd(k.M(), t, REOPEN)).ticket;
    expect((await cmd(k.M(), t, del(t))).ticket.paidTotal).toBe(0);
  });

  it('günlük toplam iade ile silinen ödemeyi birlikte sayar; yeni girilen ödemenin düzeltilmesi sayılmaz', async () => {
    let t = await reopened([[k.items.kebap, 2]], [30_000, 30_000]);
    t = (await cmd(k.M(), t, del(t, 0))).ticket;
    const need = await cmd(k.M(), t, del(t, 1), 403);
    expect(need).toMatchObject({ amount: 30_000, reasons: ['RULE'] });
    expect(need.details.join(' ')).toMatch(/600,00 ₺/);
    // Bir kebap iptal edilip satış kapanır; kalan 300 liranın iadesi de toplama girer.
    t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Yanlış giriş' })).ticket;
    t = (await cmd(k.M(), t, { type: 'CLOSE' })).ticket;
    const refund = await cmd(k.M(), t, REFUND, 403);
    expect(refund).toMatchObject({ action: 'REFUND', amount: 30_000 });
    expect(refund.details.join(' ')).toMatch(/600,00 ₺/);

    // Kapanmadan önce düzeltilen ödeme sayılmaz.
    let f = await paid([[k.items.kebap, 2]], [30_000]);
    f = (await cmd(k.M(), f, del(f))).ticket;
    f = (await cmd(k.M(), f, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const one = { ...REFUND, lines: [{ lineId: f.lines[0].id, quantity: 1 }] };
    expect((await cmd(k.M(), f, one)).ticket.refundedTotal).toBe(30_000);
  });

  it('onay yetkisi olmayan ama ödeme silebilen kişi müdürden serbest değildir', async () => {
    await owner().post('/roles').send({ name: 'Kasa Sorumlusu', permissions: ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_TAKE_PAYMENT', 'POS_PAYMENT_VOID', 'POS_REOPEN'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const p = await k.kit.invite('Kasa Sorumlusu', [{ branchId: k.A.branchId }], 'Can Sorumlu');
    await owner().put(`/pos/staff/${p.membershipId}/pin`).send({ pin: '1597' }).expect(200);
    const P = k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, p.membershipId, '1597'));
    const t = await reopened([[k.items.buyuk, 1]]);
    await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect((await cmd(P, t, del(t), 403)).reasons).toEqual(['RULE']);
  });

  it('panelden silmek de aynı onaya uyar; başka yetkili PIN\'iyle onaylar', async () => {
    const t = await reopened([[k.items.buyuk, 1]]);
    const send = (body: object = {}) => k.kit.api(k.manager).post(`/pos-admin/tickets/${t.id}/payments/${t.payments[0].id}/void`).send({ reason: 'Yanlış tutar', ...body });
    expect((await send().expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'PAYMENT_DELETE', amount: 100_000 });
    expect((await send({ approval: { membershipId: boss.membershipId, pin: '1111' } }).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect((await send(byBoss).expect(200)).body.ticket.paidTotal).toBe(0);
    expect(await approvals(t.id)).toHaveLength(1);
  });

  it('ödemeyle birlikte silinen bahşiş de çıkan paradır: sınıra ve günlük toplama girer', async () => {
    await k.putSettings({ tipsEnabled: true });
    const tipped = async (parts: [amount: number, tip: number][]) => {
      let t = await k.ticketWith(k.M(), [[k.items.kebap, 2]]);
      for (const [amount, tip] of parts) t = (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount, tip, tendered: amount + tip })).ticket;
      return (await cmd(k.M(), t, REOPEN)).ticket;
    };
    const big = await tipped([[30_000, 20_000], [30_000, 0]]);
    const need = await cmd(k.M(), big, del(big), 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 30_000, reasons: ['RULE'] });
    expect(need.details).toContain('Ödemeyle birlikte 200,00 ₺ bahşiş de geri verilir.');
    expect((await cmd(k.M(), big, { ...del(big), ...byBoss })).ticket.paidTotal).toBe(30_000);

    // 100 ve 150 bahşiş sınırın altında; ardından gelen 300 ile toplam 550 olur.
    let t = await tipped([[10_000, 15_000], [30_000, 0], [20_000, 0]]);
    t = (await cmd(k.M(), t, del(t, 0))).ticket;
    expect((await cmd(k.M(), t, del(t, 1), 403)).details.join(' ')).toMatch(/550,00 ₺/);
  });

  it('cihazda iptali gerçekleşmeyen ödeme toplama girmez', async () => {
    let t = await reopened([[k.items.kebap, 2]], [30_000, 30_000]);
    await k.db.query(`UPDATE pos_ticket_payments SET source = 'TERMINAL' WHERE id = $1`, [t.payments[0].id]);
    k.fake.queue('DECLINED');
    expect((await cmd(k.M(), t, del(t, 0), 409)).code).toBe('PAYMENT_VOID_FAILED');
    t = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    t = t.ticket ?? t;
    // İptal olmayınca adisyon yeniden kapanır; ikinci düzeltme için yine açılır.
    t = (await cmd(k.M(), t, REOPEN)).ticket;
    expect((await cmd(k.M(), t, del(t, 1))).ticket.paidTotal).toBe(30_000);
  });

  it('ayar varsayılan açık; yalnız hesap sahibi kapatır, iade kuralı da onunla korunur; değişiklik geçmişte', async () => {
    const get = async (p: { token: string }) => (await k.kit.api(p).get('/pos/ops').query({ businessId: k.A.businessId }).expect(200)).body.paymentVoidApproval;
    expect(await get(k.A)).toEqual({ enabled: true, canTurnOff: true });
    expect(await get(boss)).toEqual({ enabled: true, canTurnOff: false });
    const refuse = async (r: PromiseLike<{ body: any }>) => expect((await r).body).toMatchObject({ statusCode: 403, code: 'POS_REFUND_RULE_OWNER' });
    await refuse(put(boss, { paymentVoidApproval: false }));
    await put(k.A, { branchId: k.A.branchId, paymentVoidApproval: false }).expect(400);
    // İade onayı kapalıyken de ortak sınırı ve onay verenin PIN'ini müdür değiştiremez.
    await put(k.A, { refundSecondApproval: false }).expect(200);
    await refuse(put(boss, rule(60_000)));
    const other = await k.kit.invite('Şube Müdürü', [{ branchId: k.A.branchId }], 'Nil Müdür');
    const pin = () => k.kit.api(boss).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '4682' });
    expect((await pin().expect(403)).body.code).toBe('POS_APPROVER_PIN_OWNER');
    const t = await reopened([[k.items.buyuk, 1]]);
    expect((await cmd(k.M(), t, del(t), 403)).code).toBe('POS_APPROVAL_REQUIRED');

    await put(k.A, { paymentVoidApproval: false }).expect(200);
    expect((await cmd(k.M(), t, del(t))).ticket.paidTotal).toBe(0);
    await put(boss, rule(60_000)).expect(200);
    await pin().expect(200);
    const log = (await k.db.query(`SELECT meta, actor_user_id FROM audit_logs WHERE account_id = $1 AND action = 'pos.payment_void_approval_off'`, [k.A.accountId])).rows;
    expect(log).toEqual([{ actor_user_id: k.A.userId, meta: { from: true, to: false } }]);
  });

  it('ayar kapalıyken silinen ödeme iade toplamına girmez; iade kuralı kapalıyken silme onay istemez', async () => {
    await put(k.A, { ...rule(50_000), refundSecondApproval: true }).expect(200);
    let t = await reopened([[k.items.kebap, 2]], [30_000, 30_000]);
    t = (await cmd(k.M(), t, del(t, 0))).ticket;
    t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Yanlış giriş' })).ticket;
    t = (await cmd(k.M(), t, { type: 'CLOSE' })).ticket;
    expect((await cmd(k.M(), t, REFUND)).ticket.refundedTotal).toBe(30_000);

    await put(k.A, { ...rule(0, false), paymentVoidApproval: true }).expect(200);
    const free = await reopened([[k.items.buyuk, 1]]);
    expect((await cmd(k.M(), free, del(free))).ticket.paidTotal).toBe(0);
  });
});
