/**
 * Birden çok kalemi seçip toplu ikram, iptal, zayi ve indirim: ya hepsi ya hiçbiri;
 * onay toplam tutarla bir kez istenir; her kalem kendi olayını alır; birlikte geri alınır.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('toplu kalem işlemi', () => {
  let k: Pos5;
  const cmd = (who: ReturnType<Pos5['W']>, t: any, body: object, status = 200) => k.kit.cmd(who, t, body as Record<string, unknown>, status);
  const get = async (t: any) => (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
  const ids = (t: any, ...names: string[]) => names.map((n) => t.lines.find((l: any) => l.name === n).id);
  const events = async (t: any, type: string) =>
    (await k.db.query('SELECT id, payload, amount, approval_id, client_op_id, version_after FROM pos_ticket_events WHERE ticket_id = $1 AND type = $2 ORDER BY created_at, client_op_id NULLS LAST', [t.id, type])).rows;
  const three = () => k.ticketWith(k.M(), [[k.items.cay, 2], [k.items.kebap, 1], [k.items.tatli, 1]]);

  beforeAll(async () => { k = await pos5Setup('Toplu Kalem Kafe'); });
  afterAll(async () => k?.close());

  it('ikram: seçilen kalemler tek komutla ikram olur, her kalemin olayı ayrıdır; birlikte kaldırılır', async () => {
    const t = await three();
    const lineIds = ids(t, 'Çay', 'Tatlı');
    const r = await cmd(k.M(), t, { type: 'TREAT', lineIds: [...lineIds, lineIds[0]], reason: 'Sadık müşteri' });
    expect(r.ticket).toMatchObject({ version: t.version + 1, total: 30_000, treatTotal: 14_000 });
    expect(r.result.bulk).toEqual({ count: 2, amount: 14_000 });
    const rows = await events(t, 'TREAT');
    expect(rows.map((e) => e.amount).sort((a, b) => a - b)).toEqual([4_000, 10_000]);
    expect(rows.map((e) => e.version_after)).toEqual([t.version + 1, t.version + 1]);
    expect(rows.filter((e) => e.client_op_id)).toHaveLength(1);
    expect((await cmd(k.M(), r.ticket, { type: 'UNTREAT', lineIds })).ticket.total).toBe(44_000);
  });

  it('biri uygun değilse hiçbiri yazılmaz', async () => {
    const t = await three();
    const first = await cmd(k.M(), t, { type: 'TREAT', lineIds: ids(t, 'Tatlı'), reason: 'Sadık müşteri' });
    const e = await cmd(k.M(), first.ticket, { type: 'TREAT', lineIds: ids(t, 'Çay', 'Tatlı'), reason: 'Sadık müşteri' }, 400);
    expect(e.code).toBe('POS_ALREADY_TREAT');
    expect((await get(t)).lines.find((l: any) => l.name === 'Çay').treat).toBeNull();
    expect(await events(t, 'TREAT')).toHaveLength(1);
    await cmd(k.M(), first.ticket, { type: 'VOID_LINE', lineIds: ids(t, 'Çay', 'Kebap'), quantity: 1, reason: 'Yanlış giriş' }, 400);
  });

  it('iptal: tek onayla toplam tutar tartılır, günlük sınır kalem sayısıyla dolar; tek geri alma hepsini döndürür', async () => {
    const roleId = (await k.db.query('SELECT role_id FROM memberships WHERE id = $1', [k.cashier.membershipId])).rows[0].role_id;
    await k.kit.api(k.A).put('/pos/ops/limits').send({ businessId: k.A.businessId, limits: [{ roleId, maxVoidCountDaily: 1 }] }).expect(200);
    const t = await k.ticketWith(k.W(), [[k.items.cay, 2], [k.items.kebap, 1], [k.items.tatli, 1]]);
    const body = { type: 'VOID_LINE', lineIds: ids(t, 'Çay', 'Kebap'), reason: 'Yanlış giriş' };
    const need = await cmd(k.W(), t, body, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', amount: 34_000 });
    expect(need.reasons).toContain('LIMIT');
    expect(need.summary).toContain('2 kalem');
    const r = await cmd(k.W(), t, { ...body, ...k.approve() });
    expect(r.ticket.total).toBe(10_000);
    const rows = await events(t, 'VOID_LINE');
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((e) => e.approval_id)).size).toBe(1);
    expect((await k.db.query('SELECT amount FROM pos_approvals WHERE ticket_id = $1 AND status = $2', [t.id, 'APPROVED'])).rows).toEqual([{ amount: 34_000 }]);

    const back = await cmd(k.W(), r.ticket, { type: 'UNDO_REMOVE', eventId: r.undo.eventId });
    expect(back.ticket.total).toBe(44_000);
    expect((await events(t, 'UNDO_REMOVE')).map((e) => e.payload.eventId).sort()).toEqual(rows.map((e) => e.id).sort());
    expect((await cmd(k.W(), back.ticket, { type: 'UNDO_REMOVE', eventId: r.undo.eventId }, 400)).code).toBe('POS_UNDO_INVALID');
  });

  it('zayi satış kaydına kalem kalem geçer; yüzde indirim her kaleme uygulanıp birlikte kaldırılır', async () => {
    const t = await three();
    const reason = (await k.M().get('/pos/terminal/ops').expect(200)).body.reasons.WASTE.find((x: any) => !x.needsNote).name;
    const w = await cmd(k.M(), t, { type: 'WASTE_LINE', lineIds: ids(t, 'Kebap', 'Tatlı'), reason });
    expect(w.ticket.total).toBe(4_000);
    const removed = await k.db.query('SELECT name, waste FROM sale_removed_items WHERE sale_id = $1 ORDER BY name', [(await k.saleOf(t.id)).id]);
    expect(removed.rows).toEqual([{ name: 'Kebap', waste: true }, { name: 'Tatlı', waste: true }]);

    const d = await three();
    const lineIds = ids(d, 'Çay', 'Kebap');
    const cut = await cmd(k.M(), d, { type: 'DISCOUNT', lineIds, discountType: 'PERCENT', discountValue: 1_000, reason: 'Sadık müşteri' });
    expect(cut.ticket.total).toBe(44_000 - 3_400);
    expect((await events(d, 'DISCOUNT')).map((e) => e.amount).sort((a, b) => a - b)).toEqual([400, 3_000]);
    expect((await cmd(k.M(), cut.ticket, { type: 'REMOVE_DISCOUNT', lineIds })).ticket.total).toBe(44_000);
  });

  it('aynı istek tekrar gelirse ikinci kez uygulanmaz', async () => {
    const t = await three();
    const body = { type: 'VOID_LINE', lineIds: ids(t, 'Çay', 'Kebap'), reason: 'Yanlış giriş', clientOpId: '7d0f6b1e-2f8c-4a55-9d0e-5a0b1c2d3e4f' };
    await cmd(k.M(), t, body);
    expect(await cmd(k.M(), t, body)).toMatchObject({ duplicate: true, ticket: { total: 10_000 } });
    expect(await events(t, 'VOID_LINE')).toHaveLength(2);
  });
});
