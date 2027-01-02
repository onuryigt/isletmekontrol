/** Mesaiden çıkan garsonun açık adisyonları masa planında devretme uyarısı verir. */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('çıkan garsonun açık adisyonları', () => {
  let k: Pos5;
  let record: string;
  let ticket: { id: string };
  const left = async (who = k.M()) => (await who.get('/pos/floor').expect(200)).body.leftWaiters;
  const set = (column: 'clock_in_at' | 'clock_out_at', ago: string | null) =>
    k.db.query(`UPDATE attendance_records SET ${column} = now() - $2::interval WHERE id = $1`, [record, ago]);

  beforeAll(async () => {
    k = await pos5Setup('Çıkan Garson');
    ticket = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    await k.db.query(`UPDATE pos_tickets SET waiter_membership_id = $2, waiter_name = 'Garson', opened_at = now() - interval '3 hours', last_order_at = now() - interval '3 hours' WHERE id = $1`, [ticket.id, k.cashier.membershipId]);
    await k.db.query(`UPDATE pos_ticket_lines SET created_at = now() - interval '3 hours' WHERE ticket_id = $1`, [ticket.id]);
  });
  afterAll(async () => k?.close());

  it('mesai kaydı olmayan ya da hâlâ çalışan garson için uyarı yok', async () => {
    expect(await left()).toEqual([]);
    const { rows } = await k.db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '5 hours', now()) RETURNING id`,
      [k.A.accountId, k.A.branchId, k.cashier.membershipId]);
    record = rows[0].id;
    expect(await left()).toEqual([]);
  });

  it('çıkınca kişi ve çıkış saati gelir; devredemeyen kasiyere yazılmaz', async () => {
    await set('clock_out_at', '1 hour');
    expect(await left()).toEqual([{ membershipId: k.cashier.membershipId, at: expect.any(String) }]);
    expect((await k.W().get('/pos/floor').expect(200)).body).not.toHaveProperty('leftWaiters');
  });

  it('çıkıştan sonra açtığı ya da sipariş aldığı adisyon varsa çalışıyor sayılır', async () => {
    const line = (ago: string) => k.db.query(`UPDATE pos_ticket_lines SET created_at = now() - $2::interval WHERE ticket_id = $1`, [ticket.id, ago]);
    await line('1 minute');
    expect(await left()).toEqual([]);
    await line('3 hours');
    expect(await left()).toHaveLength(1);
    await k.db.query(`UPDATE pos_tickets SET opened_at = now() WHERE id = $1`, [ticket.id]);
    expect(await left()).toEqual([]);
    await k.db.query(`UPDATE pos_tickets SET opened_at = now() - interval '3 hours' WHERE id = $1`, [ticket.id]);
  });

  it('masasına başkası sipariş girince uyarı kalkmaz', async () => {
    await k.db.query(`UPDATE pos_tickets SET lock_membership_id = NULL, lock_expires_at = NULL WHERE id = $1`, [ticket.id]);
    const t = (await k.M().get(`/pos/tickets/${ticket.id}`).expect(200)).body;
    await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay });
    await k.M().post(`/pos/tickets/${ticket.id}/unlock`);
    expect(await left()).toHaveLength(1);
  });

  it('çıkışı sistemin yazdığı, yeniden giren ve eski kayıt uyarı vermez', async () => {
    await k.db.query(`UPDATE attendance_records SET clock_out_missing = true WHERE id = $1`, [record]);
    expect(await left()).toEqual([]);
    await k.db.query(`UPDATE attendance_records SET clock_out_missing = false WHERE id = $1`, [record]);
    await k.db.query(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '30 minutes', now())`, [k.A.accountId, k.A.branchId, k.cashier.membershipId]);
    expect(await left()).toEqual([]);
    await k.db.query(`DELETE FROM attendance_records WHERE membership_id = $1 AND id <> $2`, [k.cashier.membershipId, record]);
    await set('clock_in_at', '50 hours');
    expect(await left()).toEqual([]);
    await set('clock_in_at', '5 hours');
  });

  it('adisyon devredilince uyarı kalkar', async () => {
    await k.db.query(`UPDATE pos_tickets SET lock_membership_id = NULL, lock_expires_at = NULL WHERE id = $1`, [ticket.id]);
    expect(await left()).toHaveLength(1);
    const t = (await k.M().get('/pos/floor').expect(200)).body.quickTickets.find((x: any) => x.id === ticket.id);
    const to = (await k.M().get('/pos/terminal').expect(200)).body.staff.find((s: any) => s.membershipId !== k.cashier.membershipId);
    await k.kit.cmd(k.M(), t, { type: 'SET_WAITER_HANDOVER', membershipId: to.membershipId });
    expect(await left()).toEqual([]);
  });
});
