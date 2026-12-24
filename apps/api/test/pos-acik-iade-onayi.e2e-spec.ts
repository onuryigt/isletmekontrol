/**
 * Açık adisyonda ödeme iadesi (PAYMENT_RETURN) büyük iadede ikinci onaya uyar:
 * sınır, aynı satışın günlük toplamı, panel, uzaktan onay ve kapalı ayarlar.
 */
import { randomUUID } from 'node:crypto';

import { Person } from './pos-helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240_000);

describe('açık adisyon iadesinde ikinci onay', () => {
  let k: Till;
  let boss: Person;
  let ownerId: string;
  const byBoss = () => ({ approval: { membershipId: boss.membershipId, pin: '9753' } });
  const rules = (body: object) => k.kit.api(k.A).put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [], ...body }).expect(200);
  const limit = (threshold: number, enabled = true) => ({ rules: [{ action: 'REFUND', enabled, threshold }] });
  const get = async (id: string) => (await k.M().get('/pos/tickets/' + id).expect(200)).body;
  const body = (t: any, n: number) => ({ type: 'PAYMENT_RETURN', paymentId: t.payments[n].id, reason: 'Müşteri iade etti' });
  const back = (t: any, n: number, status = 200, extra: object = {}, by = k.M()) => k.kit.cmd(by, t, { ...body(t, n), ...extra }, status);
  const free = (id: string) => k.M().post(`/pos/tickets/${id}/unlock`).expect(200);
  const approvals = async (id: string) => (await k.db.query(`SELECT action, amount, approver_membership_id AS ok FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED' ORDER BY created_at`, [id])).rows;
  /** 2.000 liralık açık adisyon, verilen parçalarla kısmen ödenmiş. */
  async function partly(parts: number[], method = k.methods.cash) {
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 2]]);
    for (const amount of parts) t = await k.pay(t, method, { mode: 'AMOUNT', amount });
    return t;
  }
  /** Kasayı sayar ve yenisini başlatır: önceki ödemeler artık silinmez, iade edilir. */
  async function recount(sessionId: string) {
    const banks = (await k.db.query(`SELECT COALESCE(sum(amount), 0)::int AS n FROM pos_ticket_payments WHERE drawer_session_id = $1 AND kind = 'CARD'`, [sessionId])).rows[0].n;
    await k.count(sessionId, { cash: 0, banks: [{ name: 'Banka', amount: banks }], reason: 'Deneme sayımı', endDay: false });
    return k.open(1_000_000);
  }

  beforeEach(async () => {
    k = await tillKit('Açık İade Onayı', ['LOYALTY']);
    ownerId = (await k.db.query(`SELECT id FROM memberships WHERE account_id = $1 AND user_id = $2`, [k.A.accountId, k.A.userId])).rows[0].id;
    boss = await k.kit.invite('İşletme Yöneticisi', [{ businessId: k.A.businessId }], 'Banu Yönetici');
    await k.kit.api(k.A).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    await rules(limit(50_000));
  });
  afterEach(async () => { await k?.close(); });

  it('müdür sınırdaki ödemeyi başka yetkilinin onayı olmadan iade edemez; peş peşe iadeler ve silinen ödeme toplanır', async () => {
    const first = await k.open();
    const big = await partly([60_000]);
    const split = await partly([30_000, 30_000, 5_000]);
    await recount(first.id);

    let t = await get(big.id);
    const need = await back(t, 0, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 60_000, reasons: ['RULE'] });
    expect((await back(t, 0, 400, k.approve())).code).toBe('POS_APPROVER_SELF');
    expect((await get(t.id)).payments[0]).toMatchObject({ status: 'SUCCESS' });
    t = (await back(t, 0, 200, byBoss())).ticket;
    expect(t).toMatchObject({ status: 'OPEN', paidTotal: 0 });
    expect(await approvals(t.id)).toEqual([{ action: 'REFUND', amount: 60_000, ok: boss.membershipId }]);
    expect((await k.db.query(`SELECT approval_id IS NOT NULL AS ok FROM pos_refunds WHERE ticket_id = $1`, [t.id])).rows).toEqual([{ ok: true }]);

    // Parçalı: ilki sınırın altında, ikincisi aynı satışın bugünkü toplamıyla sınırı aşar. Başka satışın iadesi sayılmaz.
    let s = (await back(await get(split.id), 0)).ticket;
    const more = await back(s, 1, 403);
    expect(more).toMatchObject({ action: 'REFUND', amount: 30_000, reasons: ['RULE'] });
    expect(more.details.join(' ')).toMatch(/bugün.*600,00 ₺/i);

    // Panel aynı kurala uyar ve onayı kabul eder.
    await free(s.id);
    const send = (extra: object = {}, who: { token: string } = k.manager, n = 1) => k.kit.api(who).post(`/pos-admin/tickets/${s.id}/payments/${s.payments[n].id}/return`).send({ reason: 'Müşteri iade etti', ...extra });
    expect((await send().expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'REFUND', amount: 30_000 });
    expect((await send({ approval: { membershipId: boss.membershipId, pin: '1111' } }).expect(403)).body.code).toBe('POS_APPROVER_PIN_INVALID');
    expect((await send(byBoss()).expect(200)).body.ticket.paidTotal).toBe(5_000);
    expect(await approvals(s.id)).toHaveLength(1);
    // Küçük kalan da artık toplamla tartılır; hesap sahibi beklemez.
    expect((await send({}, k.manager, 2).expect(403)).body.details.join(' ')).toMatch(/650,00 ₺/);
    expect((await send({}, k.A, 2).expect(200)).body.ticket.paidTotal).toBe(0);

    // Açık adisyon iadeleri, alınmış ödemeyi silmenin toplamına da girer.
    s = await k.pay(await get(s.id), k.methods.cash, { mode: 'AMOUNT', amount: 1_000 });
    await k.db.query(`UPDATE pos_ticket_payments SET created_at = created_at - interval '16 minutes' WHERE id = $1`, [s.payments[3].id]);
    const del = await k.kit.cmd(k.M(), s, { type: 'PAYMENT_VOID', paymentId: s.payments[3].id, reason: 'Yanlış tutar' }, 403);
    expect(del.details.join(' ')).toMatch(/660,00 ₺/);
  });

  it('kapanan adisyonun iadesi önceki açık iadeyle toplanır; cihazın reddettiği iade sayılmaz', async () => {
    const first = await k.open();
    const a = await partly([30_000]);
    const b = await partly([30_000, 30_000], k.methods.card);
    await recount(first.id);
    let t = (await back(await get(a.id), 0)).ticket;
    t = await k.pay(t, k.methods.cash);
    expect(t.status).toBe('PAID');
    const refund = await k.kit.cmd(k.M(), t, { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false }, 403);
    expect(refund.details.join(' ')).toMatch(/2\.300,00 ₺/);

    k.fake.queue('DECLINED');
    let c = await get(b.id);
    expect((await back(c, 0, 409)).code).toBe('POS_REFUND_FAILED');
    k.fake.reset();
    c = (await back(await get(b.id), 0)).ticket;
    expect(c.paidTotal).toBe(30_000);
    expect((await back(c, 1, 403)).details.join(' ')).toMatch(/600,00 ₺/);
  });

  it('puanla ödenen pay da toplanır; tahsil edilmeyen "Ödenmez" onay istemez ve sayılmaz', async () => {
    const api = k.kit.api(k.A);
    const loyalty = (await api.post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'LOYALTY', name: 'Sadakat' }).expect(201)).body;
    await api.put('/loyalty/program').send({ businessId: k.A.businessId, type: 'POINTS', name: 'Puan', active: true, earnRateBp: 1000 }).expect(200);
    const member = (await api.post('/loyalty/members').send({ businessId: k.A.businessId, name: 'Ayşe', phone: '05321112233', consent: true }).expect(201)).body;
    await api.post(`/loyalty/members/${member.id}/adjust`).send({ points: 50_000, note: 'açılış' }).expect(201);
    const first = await k.open();
    let t = await k.ticketWith(k.M(), [[k.items.buyuk, 2]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: '05321112233' })).ticket;
    t = await k.pay(t, loyalty, { mode: 'AMOUNT', amount: 30_000 });
    t = await k.pay(t, k.methods.cash, { mode: 'AMOUNT', amount: 30_000 });
    t = await k.pay(t, k.methods.unpaid, { mode: 'AMOUNT', amount: 60_000, reason: 'İşletme hesabı' });
    await recount(first.id);
    t = await get(t.id);
    t = (await back(t, 2)).ticket;
    t = (await back(t, 0)).ticket;
    expect(t.paidTotal).toBe(30_000);
    expect((await back(t, 1, 403)).details.join(' ')).toMatch(/600,00 ₺/);
  });

  it('uzaktan onay: istek doğru ödemeyi gösterir, hesap sahibi onaylayınca iade bir kez yapılır', async () => {
    const first = await k.open();
    const p = await partly([10_000, 60_000]);
    await recount(first.id);
    const t = await get(p.id);
    const { id } = (await k.M().post('/pos/terminal/approvals/ticket/' + t.id).send({ ...body(t, 1), clientOpId: randomUUID(), version: t.version }).expect(201)).body;
    const row = (await k.kit.api(k.A).get('/pos/approvals').expect(200)).body.rows.find((r: any) => r.id === id);
    expect(row).toMatchObject({ action: 'REFUND', amount: 60_000, canDecide: true });
    expect(row.snapshot.payments.filter((x: any) => x.selected).map((x: any) => x.amount)).toEqual([60_000]);
    expect((await k.kit.api(k.A).post(`/pos/approvals/${id}/decision`).send({ decision: 'APPROVED' }).expect(200)).body.result).toBe('APPLIED');
    expect((await get(t.id)).payments.map((x: any) => x.status)).toEqual(['SUCCESS', 'RETURNED']);
    expect(await approvals(t.id)).toEqual([{ action: 'REFUND', amount: 60_000, ok: ownerId }]);
  });

  it('ayar ya da kural kapalıyken müdür eskisi gibi onaysız iade eder; yetkisiz kişi yine onay ister', async () => {
    const first = await k.open();
    const p = await partly([60_000, 60_000]);
    await recount(first.id);
    await rules({ refundSecondApproval: false });
    let t = await get(p.id);
    await free(t.id);
    expect((await back(t, 0, 403, {}, k.W())).reasons).toEqual(['PERMISSION', 'RULE']);
    t = (await back(t, 0)).ticket;
    expect(t.paidTotal).toBe(60_000);
    await rules({ ...limit(0, false), refundSecondApproval: true });
    expect((await back(t, 1)).ticket.paidTotal).toBe(0);
    expect(await approvals(t.id)).toEqual([]);
  });

  it('onaylı iade aynı kimlikle ya da aynı anda yinelenince para ve onay bir kez yazılır; aynı anda iki parça sınırı aşamaz', async () => {
    const first = await k.open();
    const big = await partly([60_000]);
    const split = await partly([30_000, 30_000]);
    await recount(first.id);
    const send = (t: any, n: number, extra: object = {}) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ ...body(t, n), clientOpId: randomUUID(), version: t.version, ...extra });
    const docs = async (id: string) => (await k.db.query(`SELECT amount FROM pos_refunds WHERE ticket_id = $1`, [id])).rows.map((r) => r.amount);

    const t = await get(big.id);
    const same = { clientOpId: randomUUID(), ...byBoss() };
    // Onaysız reddedilen deneme aynı kimlikle onaylı gönderilebilir; yanıtı kaybolan tekrar yeni iade açmaz.
    await send(t, 0, { clientOpId: same.clientOpId }).expect(403);
    expect((await Promise.all([send(t, 0, same), send(t, 0, same)])).map((r) => r.status)).toEqual([200, 200]);
    await send(t, 0, same).expect(200);
    expect(await docs(t.id)).toEqual([60_000]);
    expect(await approvals(t.id)).toHaveLength(1);
    expect((await get(t.id)).paidTotal).toBe(0);

    const s = await get(split.id);
    expect((await Promise.all([send(s, 0), send(s, 1)])).map((r) => r.status).sort()).toEqual([200, 409]);
    const left = (await get(s.id)).payments.findIndex((p: any) => p.status === 'SUCCESS');
    // Uzun yoldan da geçilmez: kapat, yeniden aç, sonra iade et.
    let r = await k.pay(await get(s.id), k.methods.cash);
    expect(r.status).toBe('PAID');
    r = (await k.kit.cmd(k.M(), r, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    expect((await back(r, left, 403)).details.join(' ')).toMatch(/600,00 ₺/);
    // Dün yapılan iade bugünün toplamına girmez.
    await k.db.query('SET session_replication_role = replica');
    await k.db.query(`UPDATE pos_refunds SET created_at = created_at - interval '1 day' WHERE ticket_id = $1`, [s.id]);
    await k.db.query('SET session_replication_role = DEFAULT');
    await back(await get(s.id), left);
    expect(await docs(s.id)).toEqual([30_000, 30_000]);
  });

  it('cihaz yanıtı beklenen iade toplamda sayılır; yanıt gelmeden başka ödeme iade edilmez ve silinmez', async () => {
    const first = await k.open();
    const b = await partly([30_000, 30_000], k.methods.card);
    await recount(first.id);
    k.fake.queue('TIMEOUT');
    expect((await back(await get(b.id), 0, 409)).code).toBe('POS_REFUND_PENDING');
    k.fake.reset();
    const t = await get(b.id);
    expect((await back(t, 1, 409, byBoss())).code).toBe('POS_REFUND_PENDING');
    expect((await k.kit.cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: t.payments[1].id, reason: 'Yanlış tutar' }, 409)).code).toBe('POS_REFUND_PENDING');
    expect((await get(b.id)).payments.map((p: any) => p.status)).toEqual(['SUCCESS', 'SUCCESS']);
  });
});
