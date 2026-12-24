import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(600000);

/** Cari eşleşmesinin denetimi: rastgele işlem sırası ve sayımla yarış. */
describe('Cari eşleşmesi denetimi', () => {
  let k: Till, method: string;
  const query = async (sql: string, values: unknown[] = []) => (await k.db.query(sql, values)).rows;
  const post = (path: string, body: object = {}) => k.M().post('/pos/accounts/' + path).send(body);
  const party = async () => {
    const { id } = (await post('', { name: 'Cari ' + randomUUID().slice(0, 8) }).expect(200)).body;
    await query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]);
    return id as string;
  };
  const send = (t: any, body: object) => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const pay = (amount: number, extra: object = {}) => ({ clientRequestId: randomUUID(), amount, method: 'EFT', ...extra });

  beforeAll(async () => {
    k = await tillKit('Cari denetimi', ['FINANCE']);
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    method = (await k.kit.api(k.A).post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
  });
  afterAll(async () => k?.close());

  /** Bakiye, adisyon kalanları ve eşleşme satırları birbirini tutar; hiçbir satır fazladan kullanılmaz. */
  const check = async (id: string, step: string) => {
    const open = (await k.M().get(`/pos/accounts/${id}/open-tickets`).expect(200)).body;
    const [{ balance }] = await query('SELECT coalesce(sum(amount),0)::int AS balance FROM pos_account_entries WHERE party_id=$1 AND reversed_at IS NULL', [id]);
    const over = await query(`SELECT e.id FROM pos_account_entries e JOIN pos_account_allocations a ON a.released_at IS NULL AND e.id IN (a.credit_entry_id, a.charge_entry_id)
      WHERE e.party_id=$1 GROUP BY e.id HAVING sum(a.amount) > abs(e.amount) - CASE WHEN e.kind='CHARGE' THEN coalesce((SELECT sum(b.amount) FROM pos_account_entries b WHERE b.kind='ADJUST' AND b.payment_id=e.payment_id),0) ELSE 0 END
        OR e.reversed_at IS NOT NULL OR EXISTS (SELECT FROM pos_account_entries r WHERE r.reverses_id=e.id)`, [id]);
    expect({ step, balance: open.totals.balance, sum: open.totals.unmatched + open.totals.advance - open.totals.remaining, over, low: open.items.filter((t: any) => t.remaining <= 0 || t.due < 0 || t.paid < 0) })
      .toEqual({ step, balance, sum: balance, over: [], low: [] });
    return open;
  };

  it('kasa sayılırken gelen geri alma, az önce sayılan tahsilatı eski sayımdan silmez', async () => {
    // Kasa açılmadan alınan havale hiçbir kasaya yazılı değildir; sayım onu bağlar.
    const id = await party(), body = pay(5000);
    await post(id + '/collect', body).expect(200);
    const session = (await k.open(0)).id;
    expect(await query('SELECT drawer_session_id AS s FROM pos_account_entries WHERE id=$1', [body.clientRequestId])).toEqual([{ s: null }]);
    const other = new Client({ host: k.db.host, port: k.db.port, user: k.db.user, password: k.db.password as string, database: k.db.database });
    await other.connect();
    let back: Promise<any>;
    try {
      // Sayımın kendisi: kasa kilidini tek başına alır, satırı bağlar, kasayı kapatır.
      await other.query('BEGIN');
      await other.query("SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1::text,0))", [k.A.branchId]);
      back = post(`${id}/collections/${body.clientRequestId}/reverse`, { reason: 'Yarış' }).then((r) => r);
      for (let i = 0; i < 100; i++) {
        if ((await query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted")).length) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await other.query('UPDATE pos_account_entries SET drawer_session_id=$2 WHERE id=$1', [body.clientRequestId, session]);
      await other.query("UPDATE pos_drawer_sessions SET closed_at=now() at time zone 'utc', closed_by='Sayım' WHERE id=$1", [session]);
      await other.query('COMMIT');
    } finally { await other.end(); }
    const r = await back!;
    expect(r.status).toBe(200);
    expect(r.body.entry).toMatchObject({ reversed: false, reversal: { entryId: expect.any(String) } });
    // Bir satırın yürüyen bakiyesi geri alma yanıtında uydurulmaz.
    expect(r.body.entry).not.toHaveProperty('balanceAfter');
    expect(r.body.account.balance).toBe(0);
  });

  it('rastgele satış, tahsilat, indirim, geri alma, iade, eşleştirme ve sayım sırasında hesap her adımda tutar', async () => {
    let seed = 20270301;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    await k.open(1_000_000);
    const id = await party();
    const tickets: any[] = [], collections: string[] = [];
    const log: string[] = [];
    for (let i = 0; i < 60; i++) {
      const op = rnd(9);
      const open = (await k.M().get(`/pos/accounts/${id}/open-tickets`).expect(200)).body;
      const some = open.items.filter(() => rnd(2)).slice(0, 3);
      let r: any, name = '';
      if (op <= 2 || tickets.length < 3) {
        const t = await k.ticketWith(k.M(), [[k.items.kebap, 1 + rnd(3)], [k.items.cay, 1 + rnd(4)]]);
        const part = rnd(3) === 0;
        r = await send(t, { type: 'PAY', paymentMethodId: method, partyId: id, ...(part ? { mode: 'AMOUNT', amount: 1 + rnd(t.total - 1) } : {}) });
        name = 'satış';
        if (r.status === 200) tickets.push(r.body.ticket);
      } else if (op === 3 || op === 4) {
        const amount = 1 + rnd(60000), discount = open.totals.balance < 0 && rnd(3) === 0 ? rnd(Math.min(amount, -open.totals.balance)) : 0;
        const body = pay(amount, { method: rnd(2) ? 'CASH' : 'EFT', ...(discount ? { discount } : {}), ...(rnd(2) ? { tickets: some.map((t: any) => ({ id: t.id, remaining: t.remaining })) } : {}) });
        r = await post(id + '/collect', body);
        name = `tahsilat ${amount}/${discount}`;
        if (r.status === 200) collections.push(body.clientRequestId);
        // İndirimli tahsilat borcu aşamaz.
        else if (r.status === 400 && discount) r = { status: 200 };
      } else if (op === 5 && collections.length) {
        r = await post(`${id}/collections/${collections.splice(rnd(collections.length), 1)[0]}/reverse`, { reason: 'Deneme' });
        name = 'geri alma';
      } else if (op === 6) {
        const at = rnd(tickets.length), t = tickets[at];
        if (t.status === 'OPEN') { r = await send(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' }); name = 'silme'; tickets.splice(at, 1);
          // Kasası sayılmış ödeme silinmez, iade edilir.
          if (r.body.code === 'TILL_CLOSED') { r = await send(t, { type: 'PAYMENT_RETURN', paymentId: t.payments[0].id, reason: 'Hatalı tahsilat' }); name = 'ödeme iadesi'; } }
        else {
          const line = t.lines[rnd(t.lines.length)], whole = rnd(3) === 0;
          r = await send(t, { type: 'REFUND', reason: 'Ürün hatalı', restock: false, ...(whole ? {} : { lines: [{ lineId: line.id, quantity: 1 }] }) });
          name = whole ? 'tam iade' : 'kısmi iade';
          if (r.status === 200 && !whole) tickets[at] = r.body.ticket; else tickets.splice(at, 1);
          if (r.status === 400) r = { status: 200 };
        }
      } else if (op === 7) {
        r = await post(id + '/match', rnd(2) && some.length ? { tickets: some.map((t: any) => t.id) } : {});
        name = 'eşleştirme';
      } else {
        const [{ id: s }] = await query('SELECT id FROM pos_drawer_sessions WHERE branch_id=$1 AND closed_at IS NULL', [k.A.branchId]);
        if (rnd(3)) await query("INSERT INTO pos_account_entries(id,account_id,business_id,branch_id,party_id,kind,amount,method,by_name,business_date) VALUES($1,$2,$3,$4,$5,'COLLECTION',$6,'EFT','Eski',current_date)",
          [randomUUID(), k.A.accountId, k.A.businessId, k.A.branchId, id, 1 + rnd(20000)]);
        else { await k.count(s, { cash: 0, endDay: false, reason: 'Deneme farkı' }); await k.open(1_000_000); }
        r = { status: 200 }; name = 'eski tahsilat ya da sayım';
      }
      if (!r) continue;
      log.push(name);
      expect([i, name, r.status, r.status === 200 ? null : r.body]).toEqual([i, name, 200, null]);
      await check(id, `${i} ${name}`);
    }
    // Ürün dökümü, geri alınmamış satışla kuruşu kuruşuna tutar.
    const all = (await k.kit.api(k.A).get(`/finance/parties/${id}/pos-products`).expect(200)).body;
    const [{ sold }] = await query(`SELECT -sum(amount)::int AS sold FROM pos_account_entries WHERE party_id=$1 AND reversed_at IS NULL AND (kind='CHARGE' OR (kind='ADJUST' AND payment_id IS NOT NULL))`, [id]);
    expect(all.total).toBe(sold);
    expect(new Set(log).size).toBeGreaterThan(6);
    const [{ id: s }] = await query('SELECT id FROM pos_drawer_sessions WHERE branch_id=$1 AND closed_at IS NULL', [k.A.branchId]);
    await k.count(s, { cash: 0, endDay: false, reason: 'Deneme farkı' });
  });
});
