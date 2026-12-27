/**
 * Hesaptan çıkarılmış (üyeliği silinmiş) kişinin açtığı adisyon: ödeme, bahşiş, silme, iade, iptal,
 * birleştirme ve taşıma sürer; satış kaydında kişinin bağı boş, adı ve tutarlar yerindedir.
 */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { testEnv } from './helpers';
import { tillKit, Till } from './pos-kasa-gun-kit';

jest.setTimeout(240_000);

describe('Üyeliği silinen kişinin adisyonu', () => {
  let k: Till;
  let n = 0;
  const rows = async (sql: string, ...args: unknown[]) => (await k.db.query(sql, args)).rows;
  /** E-postayla davet edilmiş personel; PIN'iyle kasaya girer. */
  const person = async (name = `Giden ${++n}`) => {
    const who = await k.kit.invite('Personel', [{ branchId: k.A.branchId }], name);
    const pin = String(4100 + ++n);
    await k.kit.api(k.A).put(`/pos/staff/${who.membershipId}/pin`).send({ pin }).expect(200);
    return { ...who, c: k.kit.terminal(k.deviceToken, await k.kit.login(k.deviceToken, who.membershipId, pin)) };
  };
  const remove = (who: { membershipId: string }) => k.kit.api(k.A).delete(`/members/${who.membershipId}`);
  /** Kişi adisyonu açar, sonra hesaptan çıkarılır. */
  const orphan = async (items: [string, number][] = [[k.items.cay, 2]]) => {
    const who = await person();
    const t = await k.ticketWith(who.c, items);
    await remove(who).expect(200);
    return { who, t };
  };
  const sale = async (id: string) => (await rows('SELECT total, tip_total, status, staff_name, staff_membership_id FROM sales WHERE external_id = $1', id))[0];
  const waitBlocked = async () => {
    for (let i = 0; ; i++) {
      if ((await rows('SELECT count(*)::int n FROM pg_locks WHERE NOT granted'))[0].n) return;
      if (i > 100) throw new Error('İstek kilide ulaşmadı');
      await new Promise((r) => setTimeout(r, 30));
    }
  };

  beforeAll(async () => { k = await tillKit('Ayrılan Lokantası'); await k.open(); });
  afterAll(async () => { await k?.close(); });

  it('üyeliklere yabancı anahtarla bağlı satış alanları bunlardır; yenisi eklenirse bu testler genişletilir', async () => {
    const fks = await rows(`SELECT conrelid::regclass::text || '.' || (SELECT string_agg(a.attname, ',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) AND a.attname <> 'account_id') AS col
      FROM pg_constraint c WHERE contype = 'f' AND confrelid = 'memberships'::regclass AND conrelid::regclass::text ~ '^(pos|sale|loyalty|courier)' ORDER BY 1`);
    expect(fks.map((x) => x.col)).toEqual(['pos_mappings.membership_id', 'pos_staff_pins.membership_id', 'sale_items.staff_membership_id', 'sale_removed_items.removed_by_membership_id', 'sale_reviews.reviewed_by_id', 'sales.staff_membership_id']);
  });

  it('nakit, bahşişli ve parçalı ödeme alınır; ad kalır, bağ boştur, tutar değişmez', async () => {
    const { who, t } = await orphan();
    let cur = await k.pay(t, k.methods.cash, { mode: 'AMOUNT', amount: 1_000, tip: 300, tendered: 2_000 });
    cur = await k.pay(cur, k.methods.card);
    expect(cur).toMatchObject({ status: 'PAID', total: 4_000, remaining: 0 });
    expect(await sale(t.id)).toEqual({ total: 4_000, tip_total: 300, status: 'COMPLETED', staff_name: who.name, staff_membership_id: null });
    expect(await rows('SELECT DISTINCT staff_name, staff_membership_id FROM sale_items WHERE sale_id = (SELECT id FROM sales WHERE external_id = $1)', t.id)).toEqual([{ staff_name: who.name, staff_membership_id: null }]);
    expect(await rows(`SELECT external_label, membership_id FROM pos_mappings WHERE kind = 'STAFF' AND external_label = $1 AND account_id = $2`, who.name, k.A.accountId)).toEqual([{ external_label: who.name, membership_id: null }]);
    // Etkin personelin bağı sürer.
    expect(await rows(`SELECT membership_id FROM pos_mappings WHERE kind = 'STAFF' AND external_label = 'Mine Müdür' AND account_id = $1`, k.A.accountId)).toEqual([{ membership_id: k.manager.membershipId }]);
  });

  it('silinen kişinin kasa adı elle başka üyeye bağlandıysa sonraki ödeme bu bağı bozmaz', async () => {
    const { who, t } = await orphan();
    await rows(`UPDATE pos_mappings SET membership_id = $1, auto = false WHERE kind = 'STAFF' AND external_label = $2 AND account_id = $3`, k.cashier.membershipId, who.name, k.A.accountId);
    await k.pay(t, k.methods.cash);
    expect(await sale(t.id)).toMatchObject({ staff_name: who.name, staff_membership_id: k.cashier.membershipId });
  });

  it('ödemeyi silme, iade, iptal, kalem silme, birleştirme ve kalem taşıma çalışır', async () => {
    const cmd = (t: any, body: Record<string, unknown>) => k.kit.cmd(k.M(), t, body).then((r) => r.ticket);
    let { t } = await orphan();
    t = await k.pay(t, k.methods.cash);
    t = await cmd(t, { type: 'REOPEN', reason: 'Yanlış kapatıldı' });
    t = await cmd(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' });
    t = await k.pay(t, k.methods.cash);
    t = await cmd(t, { type: 'REFUND', lines: [{ lineId: t.lines[0].id, quantity: 1 }], reason: 'Ürün hatalı' });
    expect(t.refundedTotal).toBe(2_000);

    const cancelled = await orphan();
    expect(await cmd(cancelled.t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).toMatchObject({ status: 'CANCELLED' });

    const lines = await orphan([[k.items.cay, 1], [k.items.kebap, 1]]);
    expect(await cmd(lines.t, { type: 'VOID_LINE', lineId: lines.t.lines[0].id, reason: 'Yanlış giriş' })).toMatchObject({ total: 30_000 });

    const from = await orphan();
    const into = await orphan([[k.items.kebap, 1]]);
    await cmd(from.t, { type: 'MERGE', targetTicketId: into.t.id });
    const both = (await k.M().get(`/pos/tickets/${into.t.id}`).expect(200)).body;
    expect(both.total).toBe(34_000);
    const moved = await k.ticketWith(k.W(), [[k.items.tatli, 1]]);
    await cmd(both, { type: 'MOVE_LINES', targetTicketId: moved.id, lines: [{ lineId: both.lines[0].id }] });
    for (const id of [into.t.id, moved.id]) await k.pay((await k.M().get(`/pos/tickets/${id}`).expect(200)).body, k.methods.cash);
  });

  it('garsonu silinmiş adisyon ödenir', async () => {
    const who = await person();
    let t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    t = (await k.kit.cmd(k.M(), t, { type: 'SET_WAITER', membershipId: who.membershipId })).ticket;
    await remove(who).expect(200);
    await k.pay(t, k.methods.cash);
    expect(await sale(t.id)).toMatchObject({ status: 'COMPLETED', staff_name: who.name, staff_membership_id: null });
  });

  it('ödeme sürerken üyelik silinirse ödeme beklemenin ardından yine işlenir', async () => {
    const gone = new Client({ connectionString: testEnv().ownerUrl });
    await gone.connect();
    try {
      // Adisyonu açan ve yalnız ödeme bildirimi alacak yönetici.
      const opener = await person();
      const boss = await k.kit.invite('Şube Müdürü', [{ branchId: k.A.branchId }], 'Giden Müdür');
      for (const [i, who] of [opener, boss].entries()) {
        const t = await k.ticketWith(i ? k.W() : opener.c, [[k.items.cay, 1]]);
        await gone.query('BEGIN');
        await gone.query('DELETE FROM memberships WHERE id = $1', [who.membershipId]);
        const paying = k.pay(t, k.methods.cash);
        await waitBlocked();
        await gone.query('COMMIT');
        expect(await paying).toMatchObject({ status: 'PAID' });
      }
    } finally {
      await gone.end();
    }
    for (let i = 0; i < 8; i++) {
      const who = await person();
      const t = await k.ticketWith(who.c, [[k.items.cay, 1]]);
      const [paid, del] = await Promise.all([k.pay(t, k.methods.cash), new Promise((r) => setTimeout(r, i * 8)).then(() => remove(who))]);
      expect([paid.status, del.status]).toEqual(['PAID', 200]);
      expect(await sale(t.id)).toMatchObject({ staff_name: who.name, staff_membership_id: null });
    }
  });

  it('silinen kişinin adisyonu kapanınca gün sonu alınır', async () => {
    const { t } = await orphan();
    await k.pay(t, k.methods.cash);
    for (const x of await rows(`SELECT id FROM pos_tickets WHERE branch_id = $1 AND status = 'OPEN'`, k.A.branchId)) await k.pay((await k.M().get(`/pos/tickets/${x.id}`).expect(200)).body, k.methods.cash);
    const st = await k.state();
    await k.count(st.session.id, { reason: 'deneme' });
    expect(await rows('SELECT 1 FROM pos_day_closes WHERE branch_id = $1', k.A.branchId)).toHaveLength(1);
  });
});
