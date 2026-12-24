/**
 * Bahşiş havuzu ve işlem kaydının sınırları: aynı anda gelen istekler, çok
 * büyük tutar, uzun kayıt ve yetkisize gitmeyen itiraz tutarı.
 */
import { randomUUID } from 'node:crypto';

import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

describe('bahşiş havuzu ve işlem kaydı sınırları', () => {
  let k: Pos5;
  let branch2: string;
  let seed: string;
  const api = () => k.kit.api(k.A);
  const base = (from: string, to: string, extra: object = {}) => ({ businessId: k.A.businessId, branchId: k.A.branchId, name: 'Bahşiş', periodStart: from, periodEnd: to, method: 'EQUAL', tipPool: true, ...extra });
  const create = async (body: object) => (await api().post('/bonus/shares').send(body).expect(201)).body;
  const claimed = async (id: string) => (await k.db.query('SELECT count(*)::int n FROM bonus_share_tip_days WHERE share_id = $1', [id])).rows[0].n;

  async function tip(ago: number, amount: number, branchId = k.A.branchId) {
    const id = randomUUID();
    await k.db.query(
      `INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_membership_id, opened_by_name, opened_at, closed_at, business_date, total, paid_total, updated_at)
       SELECT $1, account_id, business_id, $4, 600000 + (random() * 1e6)::int, 'PAID', opened_by_membership_id, opened_by_name, $3::date + interval '12 hours', $3::date + interval '12 hours', $3::date, 1000, 1000, now() FROM pos_tickets WHERE id = $2`,
      [id, seed, istDay(ago), branchId],
    );
    await k.db.query(
      `INSERT INTO pos_ticket_payments (id, account_id, ticket_id, kind, name, amount, tip, status, source, taken_by_name, created_at)
       VALUES (gen_random_uuid(), $1, $2, 'CARD', 'Kart', 1000, $3, 'SUCCESS', 'PANEL', 'Ali Kasa', $4::date + interval '12 hours')`,
      [k.A.accountId, id, amount, istDay(ago)],
    );
  }

  beforeAll(async () => {
    k = await pos5Setup('Sınır Kafe', ['BONUS', 'FINANCE']);
    branch2 = (await api().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    seed = (await k.ticketWith(k.W(), [[k.items.cay, 1]])).id;
    for (const d of [10, 11, 12, 13]) await tip(d, 1001);
  });
  afterAll(() => k.close());

  it('aynı anda üç aktarım: defter bir kez yazılır; aktarım ile kaldırma ve hesaplama ile kaldırma yarışır', async () => {
    const s = await create(base(istDay(10), istDay(10)));
    const rs = await Promise.all([1, 2, 3].map(() => api().post(`/bonus/shares/${s.id}/finalize`)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const sum = async (id: string) => Number((await k.db.query(`SELECT coalesce(sum(amount),0) n FROM staff_ledger_entries WHERE source_key LIKE $1 AND deleted_at IS NULL`, [`bshare:${id}:%`])).rows[0].n);
    expect(await sum(s.id)).toBe(1001);
    for (let i = 0; i < 4; i++) {
      const x = await create(base(istDay(11), istDay(11)));
      const [c, d] = await Promise.all([api().post(`/bonus/shares/${x.id}/${i % 2 ? 'calculate' : 'finalize'}`), api().delete(`/bonus/shares/${x.id}`)]);
      if (d.status === 200) {
        expect(await claimed(x.id)).toBe(0);
        expect(await sum(x.id)).toBe(0);
      } else {
        expect([c.status, d.status, await claimed(x.id), await sum(x.id)]).toEqual([200, 409, 1, 1001]);
        await api().post(`/bonus/shares/${x.id}/reopen`).expect(200);
        await api().delete(`/bonus/shares/${x.id}`).expect(200);
      }
    }
  });

  it('iki havuz günlerini aynı anda değiştokuş etmek isterse hiçbir gün iki havuza girmez, 500 dönmez', async () => {
    const a = await create(base(istDay(12), istDay(12)));
    const b = await create(base(istDay(13), istDay(13)));
    for (let i = 0; i < 6; i++) {
      const [pa, pb] = i % 2 ? [12, 13] : [13, 12];
      const rs = await Promise.all([
        api().put(`/bonus/shares/${a.id}`).send({ periodStart: istDay(pa), periodEnd: istDay(pa) }),
        api().put(`/bonus/shares/${b.id}`).send({ periodStart: istDay(pb), periodEnd: istDay(pb) }),
      ]);
      for (const r of rs) expect([200, 409, 503]).toContain(r.status);
    }
    for (const x of [a, b]) {
      expect(await claimed(x.id)).toBe(1);
      const d = (await api().get(`/bonus/shares/${x.id}`).expect(200)).body;
      expect(d.tips.days[0].businessDate).toBe(d.periodStart);
      await api().delete(`/bonus/shares/${x.id}`).expect(200);
    }
  });

  it('geri alınan paylaşımın dönemi değişince defterdeki dönem de değişir', async () => {
    const s = await create(base(istDay(12), istDay(12)));
    await api().post(`/bonus/shares/${s.id}/finalize`).expect(200);
    await api().post(`/bonus/shares/${s.id}/reopen`).expect(200);
    await api().put(`/bonus/shares/${s.id}`).send({ periodStart: istDay(13), periodEnd: istDay(13) }).expect(200);
    await api().post(`/bonus/shares/${s.id}/finalize`).expect(200);
    const rows = (await k.db.query(`SELECT DISTINCT period_start::text a, period_end::text b FROM staff_ledger_entries WHERE source_key LIKE $1 AND deleted_at IS NULL`, [`bshare:${s.id}:%`])).rows;
    expect(rows).toEqual([{ a: istDay(13), b: istDay(13) }]);
    await api().post(`/bonus/shares/${s.id}/reopen`).expect(200);
    await api().delete(`/bonus/shares/${s.id}`).expect(200);
  });

  it('bir havuza sığmayan tutar 500 vermez: açık hata, öneri yine gelir', async () => {
    await tip(20, 1_500_000_000);
    await tip(20, 1_500_000_000, branch2);
    const all = base(istDay(20), istDay(20), { branchId: null });
    const q = { businessId: k.A.businessId, periodStart: istDay(20), periodEnd: istDay(20) };
    expect((await api().get('/bonus/shares/tip-pool').query(q).expect(200)).body.amount).toBe(3_000_000_000);
    expect((await api().post('/bonus/shares').send(all).expect(400)).body.code).toBe('TIP_POOL_TOO_LARGE');
    await api().post('/bonus/shares').send({ ...all, tipPool: undefined, poolAmount: 3_000_000_000 }).expect(400);
    const one = await create({ ...all, branchId: k.A.branchId });
    expect(one.poolAmount).toBe(1_500_000_000);
    await api().put(`/bonus/shares/${one.id}`).send({ branchId: null }).expect(400);
    // Taslağın günleri büyürken okumak ve yenilemek de 500 vermez.
    await tip(20, 1_500_000_000);
    expect((await api().get(`/bonus/shares/${one.id}`).expect(200)).body.tips.collected).toBe(3_000_000_000);
    await api().post(`/bonus/shares/${one.id}/calculate`).expect(400);
    await api().delete(`/bonus/shares/${one.id}`).expect(200);
  });

  it('işlem kaydı: gösterilmeyen satır sayısı doğru; onay sınırı para; uzun ayrıntı Excel hücresine sığar', async () => {
    const changeRows = Array.from({ length: 200 }, (_, i) => ({ item: `${'Uzun adlı ürün '.repeat(8)}${i}`, branchId: k.A.branchId, field: 'price', before: i, after: i + 1 }));
    const id = randomUUID();
    await k.db.query(`INSERT INTO audit_logs (id, account_id, action, entity_type, entity_id, meta, created_at) VALUES ($1::uuid, $2::uuid, 'ledger.invoice_updated', 'INVOICE', $1::text, $3::jsonb, now())`,
      [id, k.A.accountId, JSON.stringify({ kind: 'SALES', before: { documentNo: 'A', grandTotal: 1 }, after: { documentNo: 'B', grandTotal: 2 }, changeRows, changeRowsTotal: 260 })]);
    const row = (await api().get('/audit-trail').query({ entityId: id }).expect(200)).body.items[0];
    expect(row.changes).toHaveLength(202);
    expect(row.changesTotal).toBe(262);
    const file = await api().get('/audit-trail/export').query({ entityId: id, format: 'xlsx' }).buffer().parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    const longest = Math.max(...[...(file.body as Buffer).toString('utf8').matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1].replace(/&quot;/g, '"').length));
    expect(longest).toBeLessThanOrEqual(32_767);

    for (const threshold of [5_000, 8_000]) await api().put('/pos/ops/rules').send({ businessId: k.A.businessId, rules: [{ action: 'DISCOUNT', enabled: true, threshold }] }).expect(200);
    expect((await api().get('/audit-trail').query({ action: 'pos.approval_rules_updated', limit: 1 }).expect(200)).body.items[0].changes).toMatchObject([{ field: 'threshold', kind: 'money', from: 5_000, to: 8_000 }]);
  });

  it('alış faturasına itirazın tutarı maliyeti göremeyene gitmez; satış faturasınınki gider', async () => {
    await api().post('/roles').send({ name: 'Kayıt gören', permissions: [{ permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }] }).expect(201);
    const viewer = k.kit.api(await k.kit.invite('Kayıt gören', [{ businessId: k.A.businessId }], 'Kayıt Gören'));
    const partyId = (await api().post('/finance/parties').send({ businessId: k.A.businessId, name: 'Un AŞ', isSupplier: true, isCustomer: true }).expect(201)).body.id;
    const last = async (action: string, who = viewer) => (await who.get('/audit-trail').query({ action, limit: 1 }).expect(200)).body.items[0].meta;
    for (const [kind, partyType] of [['PURCHASE', 'SUPPLIER'], ['SALES', 'CUSTOMER']]) {
      const inv = (await api().post('/finance/invoices').send({ branchId: k.A.branchId, kind, partyType, partyId, documentNo: `IT-${kind}`, documentDate: istDay(1), submit: true, lines: [{ productName: 'Un', quantity: 1, unit: 'Çuval', unitPrice: 54_321, vatRate: 0 }] }).expect(201)).body.id;
      await api().post(`/finance/invoices/${inv}/approve`).send({});
      const d = (await api().post(`/finance/invoices/${inv}/disputes`).send({ raisedBy: 'US', reason: 'Eksik geldi', amount: 12_345 }).expect(201)).body.id;
      const opened = await last('ledger.invoice_dispute_opened');
      await api().post(`/finance/invoice-disputes/${d}/resolve`).send({ outcome: 'ACCEPTED', note: 'Anlaşıldı' }).expect(200);
      const resolved = await last('ledger.invoice_dispute_resolved');
      expect(await last('ledger.invoice_dispute_opened', api())).toMatchObject({ amount: 12_345, invoiceTotal: 54_321 });
      const text = JSON.stringify([opened, resolved]);
      if (kind === 'PURCHASE') expect(text).not.toMatch(/12345|54321/);
      else expect([opened.amount, opened.invoiceTotal, resolved.amount]).toEqual([12_345, 54_321, 12_345]);
    }
  });
});
