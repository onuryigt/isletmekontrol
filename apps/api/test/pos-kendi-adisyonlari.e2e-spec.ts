/** Başkasının adisyonunu görme izni: kapalı kişi yalnız kendi adisyonlarını görür, açar ve değiştirir. */
import { randomUUID } from 'node:crypto';

import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('yalnız kendi adisyonları', () => {
  let k: Pos5;
  let tables: string[];
  const api = () => as(k.app, k.A.token, k.A.accountId);
  let mine: any, other: any, quick: any;
  const deny = (membershipId: string) => api().put(`/members/${membershipId}/permission-overrides/POS_VIEW_ALL_TICKETS`).send({ effect: 'REVOKE', note: 'Yalnız kendi masaları' }).expect(200);
  const floorTickets = async (t = k.W()) => {
    const f = (await t.get('/pos/floor').expect(200)).body;
    return { f, all: [...f.areas.flatMap((a: any) => a.tables.flatMap((x: any) => x.tickets)), ...f.quickTickets] as any[] };
  };
  const at = async (t: ReturnType<Pos5['W']>, tableId: string, item: string) => {
    const opened = (await t.post('/pos/tickets').send({ clientOpId: randomUUID(), tableId }).expect(200)).body.ticket;
    return (await k.kit.cmd(t, opened, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Kendi Kafe');
    const area = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    await api().post(`/pos/areas/${area.id}/tables`).send({ count: 3 }).expect(201);
    tables = (await floorTickets()).f.areas.find((x: any) => x.id === area.id).tables.map((t: any) => t.id);
    mine = await at(k.W(), tables[0], k.items.cay);
    other = await at(k.M(), tables[1], k.items.kebap);
    quick = await k.ticketWith(k.M(), [[k.items.tatli, 1]]);
    await k.db.query(`UPDATE pos_tickets SET customer_name = 'Gizli Müşteri', lock_expires_at = NULL WHERE id = ANY($1::uuid[])`, [[other.id, quick.id]]);
  });
  afterAll(async () => k?.close());

  it('izin varsayılan açık: herkes bütün adisyonları görür', async () => {
    const { all } = await floorTickets();
    expect(all.map((t) => t.id).sort()).toEqual([mine.id, other.id, quick.id].sort());
    expect(all.some((t) => t.hidden)).toBe(false);
    expect(mine.ownerMembershipId).toBe(k.cashier.membershipId);
    expect(all.find((t) => t.id === other.id).ownerMembershipId).toBe(k.manager.membershipId);
    expect((await k.W().get('/pos/terminal/ops').expect(200)).body.can.viewAllTickets).toBe(true);
    await k.W().get(`/pos/tickets/${other.id}`).expect(200);
  });

  it('kapatılınca masa dolu görünür ama tutar, ürün sayısı ve müşteri gelmez; listeler yalnız kendisininkini verir', async () => {
    await deny(k.cashier.membershipId);
    expect((await k.W().get('/pos/terminal/ops').expect(200)).body.can.viewAllTickets).toBe(false);
    const { f, all } = await floorTickets();
    expect(all.map((t) => t.id).sort()).toEqual([mine.id, other.id].sort());
    expect(all.find((t) => t.id === other.id)).toMatchObject({ hidden: true, total: 0, itemCount: 0, customerName: null, waiterName: k.manager.name, ownerMembershipId: k.manager.membershipId });
    expect(all.find((t) => t.id === mine.id)).toMatchObject({ total: mine.total, itemCount: 1 });
    expect(f.areas.flatMap((a: any) => a.tables).find((t: any) => t.id === tables[1]).state).not.toBe('EMPTY');
    expect((await k.W().get('/pos/tickets').query({ view: 'OPEN' }).expect(200)).body.map((t: any) => t.id)).toEqual([mine.id]);
    expect((await k.W().get('/pos/tickets/count').expect(200)).body).toEqual({ count: 1 });
    expect((await k.W().get('/pos/tickets').query({ view: 'OPEN', q: 'gizli' }).expect(200)).body).toEqual([]);
    expect((await floorTickets(k.M())).all).toHaveLength(3);
  });

  it('kasa durumunda ve bekleyen onayda başkasının tutarı gelmez', async () => {
    const rows = (await k.W().get('/pos/day-end').expect(200)).body.control.open;
    expect(rows).toHaveLength(3);
    expect(rows.find((t: any) => t.id === other.id)).toMatchObject({ hidden: true, total: 0, unpaid: 0, memberId: null });
    expect(rows.find((t: any) => t.id === mine.id)).toMatchObject({ total: mine.total, unpaid: mine.total });
    expect((await k.M().get('/pos/day-end').expect(200)).body.control.open.find((t: any) => t.id === other.id).total).toBe(other.total);
    const twice = await k.W().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: tables[1] }).expect(409);
    expect(twice.body.tickets).toEqual([{ id: other.id, number: other.number, hidden: true }]);
  });

  it('başkasının tutarlı fişini yeniden bastıramaz; mutfak fişi beklemez', async () => {
    const add = async (kind: string) => (await k.db.query(
      `INSERT INTO pos_print_jobs (id, account_id, branch_id, printer_id, kind, ticket_id, content, document, status, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, '', '{}', 'FAILED', now()) RETURNING id`, [randomUUID(), k.A.accountId, k.A.branchId, randomUUID(), kind, other.id])).rows[0].id as string;
    const retry = async (kind: string) => (await k.W().post(`/pos/print/jobs/${await add(kind)}/retry`).send({ expectedRevision: '0' })).body.code;
    expect(await retry('BILL')).toBe('POS_TICKET_NOT_YOURS');
    expect(await retry('RECEIPT')).toBe('POS_TICKET_NOT_YOURS');
    expect(await retry('KITCHEN')).toBe('POS_PRINT_CHANGED');
    await k.db.query('DELETE FROM pos_print_jobs WHERE ticket_id = $1', [other.id]);
  });

  it('başkasının adisyonunu açamaz, değiştiremez, ona ürün taşıyamaz ve yazdıramaz', async () => {
    const no = async (r: any) => expect((await r.expect(403)).body.code).toBe('POS_TICKET_NOT_YOURS');
    const cmd = (body: object, id = other.id, version = other.version) => k.W().post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version, ...body });
    await no(k.W().get(`/pos/tickets/${other.id}`));
    await no(k.W().post(`/pos/tickets/${other.id}/lock`).send({}));
    await no(cmd({ type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 }));
    await no(cmd({ type: 'PAY', paymentMethodId: k.methods.cash.id }));
    await no(k.W().post(`/pos/tickets/${other.id}/mobile-gift`).send({ code: '123456' }));
    await no(k.W().get(`/pos/kitchen/tickets/${other.id}`));
    await no(k.W().get(`/pos/tickets/${other.id}/loyalty`));
    await no(k.W().get('/pos/terminal/promotions').query({ ticketId: other.id }));
    await no(k.W().post(`/pos/terminal/approvals/ticket/${other.id}`).send({ clientOpId: randomUUID(), version: other.version, type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }));
    const line = mine.lines[0].id;
    await no(cmd({ type: 'MOVE_LINES', targetTicketId: other.id, lines: [{ lineId: line }] }, mine.id, mine.version));
    await no(cmd({ type: 'MOVE_LINES', tableId: tables[1], lines: [{ lineId: line }] }, mine.id, mine.version));
    await no(cmd({ type: 'MERGE', targetTicketId: other.id }, mine.id, mine.version));
    await api().put(`/members/${k.cashier.membershipId}/permission-overrides/POS_MOVE_TABLE`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    const occupied = (await cmd({ type: 'MOVE_TABLE', tableId: tables[1] }, mine.id, mine.version).expect(409)).body;
    expect(occupied.tickets).toEqual([{ id: other.id, number: other.number, hidden: true }]);
    expect((await k.M().get(`/pos/tickets/${other.id}`).expect(200)).body.version).toBe(other.version);
  });

  it('kendi adisyonunu devredince yinelenen komut yanıtını alır, sonra adisyon kapanır; geçmişte yalnız kendisininki çıkar', async () => {
    const op = randomUUID();
    await api().put(`/members/${k.cashier.membershipId}/permission-overrides/POS_ASSIGN_WAITER`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    const own = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    const body = { clientOpId: op, version: own.version, type: 'SET_WAITER', membershipId: k.manager.membershipId };
    await k.W().post(`/pos/tickets/${own.id}/commands`).send(body).expect(200);
    expect((await k.W().post(`/pos/tickets/${own.id}/commands`).send(body).expect(200)).body.duplicate).toBe(true);
    await k.W().get(`/pos/tickets/${own.id}`).expect(403);

    let paid = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    paid = (await k.kit.cmd(k.W(), paid, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const theirs = (await k.kit.cmd(k.M(), (await k.M().get(`/pos/tickets/${quick.id}`)).body, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    const history = (await k.W().get('/pos/receipts').expect(200)).body;
    expect(history.rows.map((r: any) => r.id)).toEqual([paid.id]);
    expect(history.summary).toMatchObject({ paidCount: 1, total: paid.total });
    await k.W().get(`/pos/receipts/${paid.id}`).expect(200);
    await k.W().get(`/pos/receipts/${theirs.id}`).expect(403);
    expect((await k.W().get('/pos/tickets').query({ view: 'RECENT' }).expect(200)).body.map((t: any) => t.id)).toEqual([paid.id]);
    expect((await k.M().get('/pos/receipts').expect(200)).body.rows).toHaveLength(2);
  });

  it('kesintide yapılan işlem, adisyon bu arada başkasına geçse de kaydedilir: tek tek de toplu da', async () => {
    const handed = async () => {
      const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
      const next = (await k.kit.cmd(k.M(), t, { type: 'SET_WAITER', membershipId: k.manager.membershipId })).ticket;
      // Yöneticinin düzenleme kilidi dolmuş olsun; kilit bu kuralın konusu değil.
      await k.db.query('UPDATE pos_tickets SET lock_expires_at = NULL WHERE id = $1', [t.id]);
      return next;
    };
    const add = (version: number, extra = {}) => ({ clientOpId: randomUUID(), version, type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1, ...extra });
    const t = await handed();
    await k.W().post(`/pos/tickets/${t.id}/commands`).send(add(t.version)).expect(403);
    await k.W().get(`/pos/tickets/${t.id}`).expect(403);
    const now = (await k.W().get(`/pos/tickets/${t.id}`).query({ offline: 1 }).expect(200)).body;
    const off = { offline: true, clientAt: new Date().toISOString() };
    const added = (await k.W().post(`/pos/tickets/${t.id}/commands`).send(add(now.version, off)).expect(200)).body.ticket;
    const paid = (await k.W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: added.version, type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: added.total, expectedRemaining: added.total, ...off }).expect(200)).body.ticket;
    expect(paid).toMatchObject({ status: 'PAID', total: 2 * t.total });

    const u = await handed();
    const { results } = (await k.W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: u.id, body: add(u.version, off) }] }).expect(200)).body;
    expect(results[0].status).toBe('ok');
    expect((await k.M().get(`/pos/tickets/${u.id}`).expect(200)).body.total).toBe(2 * u.total);
  });

  it('taşınan ürünü, hedef adisyon başkasınınsa geri alamaz', async () => {
    const [from, to] = [await k.ticketWith(k.W(), [[k.items.cay, 2]]), await k.ticketWith(k.W(), [[k.items.tatli, 1]])];
    await api().put(`/members/${k.cashier.membershipId}/permission-overrides/POS_MOVE_LINES`).send({ effect: 'GRANT', scope: 'BRANCH' }).expect(200);
    const moved = await k.kit.cmd(k.W(), from, { type: 'MOVE_LINES', targetTicketId: to.id, lines: [{ lineId: from.lines[0].id, quantity: 1 }] });
    const target = (await k.M().get(`/pos/tickets/${to.id}`)).body;
    await k.kit.cmd(k.M(), target, { type: 'SET_WAITER', membershipId: k.manager.membershipId });
    const { rows } = await k.db.query(`SELECT id FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'MOVE_LINES'`, [from.id]);
    const res = await k.W().post(`/pos/tickets/${from.id}/commands`).send({ clientOpId: randomUUID(), version: moved.ticket.version, type: 'UNDO_MOVE', eventId: rows[0].id }).expect(403);
    expect(res.body.code).toBe('POS_TICKET_NOT_YOURS');
  });

  it('devredilen adisyondaki ödemenin sonucu söylenir, adisyonun içeriği gelmez', async () => {
    await deny(k.cashier.membershipId);
    const cash = k.methods.cash.id;
    const t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    const paid = randomUUID(), lost = randomUUID();
    await k.W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: paid, version: t.version, type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 1_000 }).expect(200);
    const own = (await k.W().get(`/pos/ops/${paid}`).expect(200)).body;
    expect(own).toMatchObject({ applied: true, ticket: { id: t.id } });
    expect(own.hidden).toBeUndefined();
    expect(own.payment).not.toHaveProperty('originalPaymentMethodId');
    await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    await k.db.query('UPDATE pos_tickets SET waiter_membership_id = $2 WHERE id = $1', [t.id, k.manager.membershipId]);
    await k.W().get(`/pos/tickets/${t.id}`).expect(403);
    expect((await k.W().get(`/pos/ops/${paid}`).expect(200)).body).toMatchObject({ applied: true, ticket: null, hidden: true, payment: { status: 'SUCCESS', paymentMethodId: cash, amount: 1_000, tip: 0 } });
    // Yöntemi sonradan düzeltilen ödemede ilk yöntem de söylenir; düzeltmenin öteki bilgisi gelmez.
    const now = (await k.M().get(`/pos/tickets/${t.id}`).expect(200)).body;
    await k.kit.cmd(k.M(), now, { type: 'PAYMENT_EDIT', paymentId: now.payments[0].id, paymentMethodId: k.methods.meal.id });
    const edited = (await k.W().get(`/pos/ops/${paid}`).expect(200)).body;
    expect(edited).toMatchObject({ hidden: true, payment: { paymentMethodId: k.methods.meal.id, originalPaymentMethodId: cash, amount: 1_000 } });
    expect(edited.payment.edits).toBeUndefined();
    const closed = (await k.W().post(`/pos/ops/${lost}/abandon`).send({ ticketId: t.id, startedByMembershipId: k.cashier.membershipId, amount: 500 }).expect(200)).body;
    expect(closed).toMatchObject({ applied: false, abandoned: {}, ticket: null, hidden: true });
    expect((await k.M().get(`/pos/ops/${paid}`).expect(200)).body).toMatchObject({ applied: true, ticket: { id: t.id } });
  });

  it('devredilen adisyonda kira bırakılır ama adisyonun içeriği gelmez', async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    await k.W().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200);
    await k.db.query('UPDATE pos_tickets SET waiter_membership_id = $2 WHERE id = $1', [t.id, k.manager.membershipId]);
    const unlock = async (x = k.W()) => (await x.post(`/pos/tickets/${t.id}/unlock`).expect(200)).body;
    expect(await unlock()).toEqual({ ticket: null, hidden: true, released: true, discarded: false });
    expect((await k.db.query('SELECT lock_membership_id FROM pos_tickets WHERE id = $1', [t.id])).rows[0].lock_membership_id).toBeNull();
    expect(await unlock()).toEqual({ ticket: null, hidden: true, released: false, discarded: false });
    const seen = await unlock(k.M());
    expect(seen).toMatchObject({ ticket: { id: t.id }, released: false });
    expect(seen).not.toHaveProperty('hidden');
  });

  it('yemek kartı sorgusu başkasının adisyonunun kalan tutarını söylemez', async () => {
    await deny(k.cashier.membershipId);
    const ask = (ticketId: string, status: number) => k.W().post('/pos/corporate/lookup').send({ code: 'YOK-1', ticketId }).expect(status);
    expect((await ask(other.id, 403)).body.code).toBe('POS_TICKET_NOT_YOURS');
    expect((await ask(mine.id, 404)).body.code).toBe('CORPORATE_EMPLOYEE_NOT_FOUND');
  });
});
