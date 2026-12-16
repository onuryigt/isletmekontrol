import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

describe('Uzaktan onayın ödeme ve adisyon hedefleri', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Onay denemesi'); });
  beforeEach(() => k.fake.reset());
  afterAll(async () => k?.close());

  const open = () => k.ticketWith(k.W(), [[k.items.cay, 2]]);
  async function paid(kind: 'cash' | 'card', amount?: number) {
    return (await k.kit.cmd(k.W(), await open(), { type: 'PAY', paymentMethodId: k.methods[kind].id,
      ...(amount ? { mode: 'AMOUNT', amount } : { mode: 'FULL' }) })).ticket;
  }
  const read = async (id: string) => (await k.W().get('/pos/tickets/' + id).expect(200)).body;
  const request = async (t: { id: string; version: number }, body: object, status = 201) =>
    (await k.W().post('/pos/terminal/approvals/ticket/' + t.id).send({ version: t.version, clientOpId: randomUUID(), ...body }).expect(status)).body.id;
  const decide = (id: string) => k.kit.api(k.manager).post('/pos/approvals/' + id + '/decision').send({ decision: 'APPROVED' });
  const result = async (id: string) => (await k.db.query('SELECT * FROM pos_approval_requests WHERE account_id=$1 AND id=$2', [k.A.accountId, id])).rows[0];

  async function unchanged(id: string, code: string, ...tickets: { id: string; version: number }[]) {
    await decide(id).expect(200);
    expect(await result(id)).toMatchObject({ decision: 'APPROVED', result: 'FAILED', failure_code: code });
    for (const t of tickets) expect((await read(t.id)).version).toBe(t.version);
    expect((await k.db.query('SELECT id FROM pos_approvals WHERE id=$1 AND account_id=$2 UNION ALL SELECT id FROM pos_ticket_events WHERE approval_id=$1 AND account_id=$2 UNION ALL SELECT id FROM pos_refunds WHERE approval_id=$1 AND account_id=$2', [id, k.A.accountId])).rows).toEqual([]);
    expect(k.fake.calls.filter(c => ['void', 'refund'].includes(c.op))).toEqual([]);
  }

  it('kısmi ödeme altına düşen ikramda onay ve satış işlemi birlikte geri alınır', async () => {
    const t = await paid('cash', 2500);
    const id = await request(t, { type: 'TREAT', quantity: 1, lineId: t.lines[0].id, reason: 'İşletme ikramı' });
    await unchanged(id, 'paid_amount_exceeded', t);
    expect(await read(t.id)).toMatchObject({ total: 4000, paidTotal: 2500, treatTotal: 0 });
  });

  it.each(['cash', 'card'] as const)('%s ödeme silme tek kararla bir kez uygulanır', async kind => {
    const t = await paid(kind, 1000);
    const id = await request(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' });
    expect((await result(id)).snapshot.payments[0]).toMatchObject({ status: 'SUCCESS', selected: true, amount: 1000 });
    expect((await decide(id).expect(200)).body.result).toBe('APPLIED');
    await decide(id).expect(409);
    expect((await read(t.id)).payments[0].status).toBe('VOIDED');
    expect(k.fake.calls.filter(c => c.op === 'void')).toHaveLength(kind === 'card' ? 1 : 0);
  });

  it('cihaz iptali reddederse başarı gösterilmez', async () => {
    const t = await paid('card', 1200);
    const id = await request(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' });
    k.fake.queue('DECLINED');
    await decide(id).expect(200);
    expect(await result(id)).toMatchObject({ result: 'FAILED', failure_code: 'payment_removal_failed' });
    expect((await read(t.id)).payments[0].status).toBe('SUCCESS');
  });

  it('sürüm aynı kalsa da seçilen ödeme değiştiyse cihaza gidilmez', async () => {
    const t = await paid('card', 1500);
    const id = await request(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' });
    await k.db.query("UPDATE pos_ticket_payments SET status='PENDING_DEVICE_VOID' WHERE id=$1 AND account_id=$2", [t.payments[0].id, k.A.accountId]);
    await unchanged(id, 'targets_changed', t);
  });

  it('kapalı adisyonda kısmi iade kalan tahsilatı düşürür, eski tam iade geçersizleşir', async () => {
    const t = await paid('card');
    const cmd = { type: 'REFUND', reason: 'Hatalı tahsilat', restock: false };
    const first = await request(t, cmd);
    const second = await request(t, { ...cmd, lines: [{ lineId: t.lines[0].id, quantity: 1 }] });
    expect((await decide(second).expect(200)).body.result).toBe('APPLIED');
    expect(k.fake.calls.filter(c => c.op === 'refund')).toHaveLength(1);
    const current = await read(t.id);
    expect(current).toMatchObject({ refundedTotal: 2000, refundableTotal: 2000 });
    k.fake.reset();
    await unchanged(first, 'targets_changed', current);
    expect((await read(t.id)).refunds).toHaveLength(1);
  });

  it('cihaz iadesi reddedilince belge korunur ve sonuç başarılı gösterilmez', async () => {
    const t = await paid('card');
    const id = await request(t, { type: 'REFUND', reason: 'Ürün hatalı' });
    expect((await result(id)).snapshot.payments[0]).toMatchObject({ selected: true, requestedRefund: 4000 });
    k.fake.queue('DECLINED');
    await decide(id).expect(200);
    expect(await result(id)).toMatchObject({ result: 'FAILED', failure_code: 'refund_device_failed' });
    expect(await read(t.id)).toMatchObject({
      refundedTotal: 0, refundableTotal: 4000, refunds: [],
      refundAttempts: [expect.objectContaining({ status: 'FAILED', amount: 4000 })],
    });
    expect(k.fake.calls.filter(c => c.op === 'refund')).toHaveLength(1);
  });

  it('yöntem düzeltme ve yeniden açma kapalı adisyonun kendi sürümünü kullanır', async () => {
    const t = await paid('cash');
    const edit = await request(t, { type: 'PAYMENT_EDIT', paymentId: t.payments[0].id, paymentMethodId: k.methods.meal.id, reason: 'Yanlış yöntem' });
    expect((await decide(edit).expect(200)).body.result).toBe('APPLIED');
    const current = await read(t.id);
    expect(current.payments[0].kind).toBe('MEAL_CARD');
    const id = await request(current, { type: 'REOPEN', reason: 'Yanlış kapatıldı' });
    expect((await decide(id).expect(200)).body.result).toBe('APPLIED');
    expect((await read(t.id)).status).toBe('OPEN');
  });

  it.each(['değişti', 'kilitlendi'])('hedef %s, iki adisyonda da taşıma izi yok', async mode => {
    const a = await open();
    let b = await open();
    const id = await request(a, { type: 'MOVE_LINES', targetTicketId: b.id, lines: [{ lineId: a.lines[0].id }] });
    if (mode === 'değişti') b = (await k.kit.cmd(k.W(), b, { type: 'ADD_ITEM', menuItemId: k.items.tatli })).ticket;
    else await k.db.query(`INSERT INTO pos_fiscal_tickets(account_id,branch_id,ticket_id,state,updated_at)
      VALUES ($1,$2,$3,'PARTIAL',now() AT TIME ZONE 'UTC')`, [k.A.accountId, k.A.branchId, b.id]);
    await unchanged(id, mode === 'değişti' ? 'targets_changed' : 'receipt_locked', a, b);
    expect((await read(a.id)).lines[0].id).toBe(a.lines[0].id);
  });

  it('boş masaya sonradan açılan adisyona izinsiz ürün aktarılmaz', async () => {
    const area = (await k.kit.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name: 'Onay salonu' }).expect(201)).body;
    const layout = await k.kit.api(k.A).put('/pos/areas/' + area.id + '/layout').send({ layoutVersion: 1,
      tables: [{ name: 'Hedef', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    const tableId = layout.body.tables[0].id;
    const a = await open();
    const move = { type: 'MOVE_LINES', tableId, lines: [{ lineId: a.lines[0].id, quantity: 1 }] };
    const id = await request(a, move);
    const b = (await k.W().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId }).expect(200)).body.ticket;
    await unchanged(id, 'targets_changed', a, b);
    expect((await read(b.id)).lines).toHaveLength(0);
    const next = await request(a, move);
    expect((await result(next)).snapshot).toMatchObject({ targetNumber: b.number, targetVersion: b.version });
    await k.db.query(`INSERT INTO pos_fiscal_tickets(account_id,branch_id,ticket_id,state,updated_at)
      VALUES ($1,$2,$3,'BUSY',now() AT TIME ZONE 'UTC')`, [k.A.accountId, k.A.branchId, b.id]);
    await unchanged(next, 'receipt_locked', a, b);
  });

  it('başka hesabın hedefi, ödeme kimliği ve kaynak adisyonu kullanılamaz', async () => {
    const b = await signup(k.app, 'İkinci deneme');
    await k.kit.api(b, b).put('/modules/POS').send({ enabled: true }).expect(200);
    const t = await paid('cash', 1000);
    const d = await k.kit.pairedTerminal(b, b.branchId);
    const m = await k.kit.invite('Şube Müdürü', [{ branchId: b.branchId }], 'Deneme Yetkilisi', b);
    await k.kit.api(b, b).put('/pos/staff/' + m.membershipId + '/pin').send({ pin: '2864' }).expect(200);
    const other = k.kit.terminal(d.deviceToken, await k.kit.login(d.deviceToken, m.membershipId, '2864'));
    const foreign = (await other.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await request(t, { type: 'MERGE', targetTicketId: foreign.id }, 404);
    await request(foreign, { type: 'REOPEN' }, 404);
    await other.post('/pos/terminal/approvals/ticket/' + foreign.id).send({ type: 'PAYMENT_VOID', version: foreign.version,
      clientOpId: randomUUID(), paymentId: t.payments[0].id, reason: 'Yanlış tutar' }).expect(404);
    expect((await read(t.id)).payments[0].status).toBe('SUCCESS');
  });
});
