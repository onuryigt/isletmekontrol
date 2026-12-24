/**
 * Etiket süzgeci: etiketi 33 bin kayıt taşırken kimlik listesi PostgreSQL'in
 * bir sorguda aldığı 32.767 değere sığmıyor, liste ve dosya 500 dönüyordu.
 * Gider, cari, düzenli gider ve fatura kalemleri aynı veriyle sınanır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(240_000);

const N = 33_000;
const TABLES = ['ledger_tag_links', 'recurring_cost_occurrences', 'expenses', 'recurring_costs', 'ledger_invoice_lines', 'ledger_invoices', 'ledger_parties'];

describe('etiketi 33 bin kayıt taşırken süzgeçler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let tag: string;
  let rare: string;
  let category: string;
  const times: string[] = [];
  const get = (path: string, q: object = {}) => as(app, A.token, A.accountId).get('/finance/' + path).query({ businessId: A.businessId, ...q });
  const read = async (path: string, q: object = {}) => {
    const start = Date.now();
    const { body } = await get(path, q).expect(200);
    times.push(`${path}: ${Date.now() - start} ms`);
    return body;
  };
  const csv = async (path: string, q: object = {}) => (await get(path, { format: 'csv', ...q }).expect(200)).text.trim().split(/\r?\n/);
  const newTag = async (name: string) => (await as(app, A.token, A.accountId).post('/finance/tags').send({ businessId: A.businessId, name }).expect(201)).body.id as string;
  const link = (tagId: string, owner: string, from: string) =>
    db.query(`INSERT INTO ledger_tag_links (id, account_id, tag_id, owner_type, owner_id) SELECT gen_random_uuid(), $1::uuid, $2::uuid, '${owner}'::"LedgerTagOwner", id FROM ${from}`, [A.accountId, tagId]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Çok Etiketli');
    await as(app, A.token, A.accountId).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    category = (await read('categories')).items[0].id;
    [tag, rare] = [await newTag('Hammadde'), await newTag('Seyrek')];
    const who = [A.accountId, A.businessId, A.branchId];
    // 0 numaralı kayıt etiketsizdir; sonuncusu "Seyrek" etiketini de taşır.
    await db.query(`INSERT INTO ledger_parties (id, account_id, business_id, name, is_supplier, created_by_name, updated_at)
      SELECT gen_random_uuid(), $1, $2, 'Cari ' || lpad(n::text, 5, '0'), true, 'Test', now() FROM generate_series(0, $3::int) n`, [A.accountId, A.businessId, N]);
    await db.query(`INSERT INTO recurring_costs (id, account_id, business_id, branch_id, category_id, name, amount, schedule, start_date, created_by_name, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, $4, 'Sabit ' || lpad(n::text, 5, '0'), 3000, 'DAILY', '2026-01-01', 'Test', now() FROM generate_series(0, $5::int) n`, [...who, category, N]);
    await db.query(`INSERT INTO recurring_cost_occurrences (id, account_id, business_id, branch_id, recurring_cost_id, due_date, amount, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, id, '2026-05-05', amount, now() FROM recurring_costs WHERE account_id = $1`, [A.accountId]);
    await db.query(`INSERT INTO expenses (id, account_id, business_id, branch_id, category_id, business_date, description, amount, payment_method, created_by_name, created_at, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, $4, '2026-05-01'::date + n / 2000, 'Gider ' || n, 100, CASE WHEN n % 2 = 0 THEN 'CASH' ELSE 'CARD' END::"ExpensePaymentMethod", 'Test', '2026-05-01'::timestamp + n * interval '1 second', now()
      FROM generate_series(0, $5::int) n`, [...who, category, N]);
    await db.query(`INSERT INTO ledger_invoices (id, account_id, business_id, branch_id, kind, party_type, document_no, document_date, status, is_return, grand_total, vat_total, created_by_name, created_at, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 'PURCHASE', 'SUPPLIER', 'K' || n, '2026-05-01'::date + n / 2000, 'APPROVED', n = 1, 120, 20, 'Test', '2026-05-01'::timestamp + n * interval '1 second', now() FROM generate_series(0, $4::int) n`, [...who, N]);
    await db.query(`INSERT INTO ledger_invoice_lines (id, account_id, invoice_id, product_name, quantity, unit, unit_price, vat_rate, gross, net, base, vat, total)
      SELECT gen_random_uuid(), account_id, id, 'Un', 1, 'Adet', 100, 20, 100, 100, 100, 20, 120 FROM ledger_invoices WHERE account_id = $1`, [A.accountId]);
    for (const [owner, table, no] of [['EXPENSE', 'expenses', 'description'], ['PARTY', 'ledger_parties', 'name'], ['RECURRING_COST', 'recurring_costs', 'name']]) {
      const n = `substring(${no} from '\\d+$')::int`;
      await link(tag, owner, `${table} WHERE account_id = $1 AND ${n} > 0`);
      await link(rare, owner, `${table} WHERE account_id = $1 AND ${n} = ${N}`);
    }
    // Etiket ilk belgede (iade) belgenin kendisinde, ötekilerde kalemdedir.
    const line = 'ledger_invoice_lines l WHERE account_id = $1 AND EXISTS (SELECT 1 FROM ledger_invoices i WHERE i.id = l.invoice_id AND i.document_no';
    await link(tag, 'INVOICE_LINE', `${line} NOT IN ('K0', 'K1'))`);
    await link(tag, 'INVOICE', `ledger_invoices WHERE account_id = $1 AND document_no = 'K1'`);
    await link(rare, 'INVOICE_LINE', `${line} = 'K${N}')`);
    await db.query(`ANALYZE ${TABLES.join(', ')}`);
  });

  afterAll(async () => {
    console.log(times.join('\n'));
    for (const t of TABLES) await db?.query(`DELETE FROM ${t} WHERE account_id = $1`, [A.accountId]);
    await db?.end();
    await app?.close();
  });

  const range = { from: '2026-05-01', to: '2026-06-30' };

  it('gider listesi, toplamları ve dosyası', async () => {
    const all = await read('expenses', { ...range, tagId: tag });
    expect(all).toMatchObject({ truncated: true, total: { amount: N * 100, count: N } });
    expect(all.items).toHaveLength(1_000);
    expect([all.items[0].description, all.items[999].description]).toEqual([`Gider ${N}`, `Gider ${N - 999}`]);
    expect(all.items[0].tags.map((x: any) => x.name).sort()).toEqual(['Hammadde', 'Seyrek']);
    expect(all.byCategory).toEqual([expect.objectContaining({ categoryId: category, amount: N * 100, count: N, sharePct: 100 })]);
    expect(all.byMethod.map((m: any) => [m.method, m.count]).sort()).toEqual([['CARD', N / 2], ['CASH', N / 2]]);
    // Öteki süzgeçler etiketle birlikte geçerlidir: ilk gün 0-1999, 0 etiketsiz.
    expect((await read('expenses', { from: '2026-05-01', to: '2026-05-01', tagId: tag })).total.count).toBe(1_999);
    expect((await read('expenses', { ...range, tagId: tag, paymentMethod: 'CARD' })).total.count).toBe(N / 2);
    expect((await read('expenses', { ...range, tagId: rare })).items.map((e: any) => e.description)).toEqual([`Gider ${N}`]);
    expect((await read('expenses', range)).total.count).toBe(N + 1);

    const file = await csv('expenses/export', { ...range, tagId: tag });
    expect([file.length, file[1].includes('Gider 1;'), file[20_000].includes('Gider 20000;')]).toEqual([20_001, true, true]);
    expect(await csv('expenses/export', range)).toHaveLength(20_001);
  });

  it('cari listesi ve dosyası', async () => {
    const all = await read('parties', { tagId: tag });
    expect(all).toMatchObject({ truncated: true, totals: { count: 2_000 } });
    expect([all.items[0].name, all.items[1_999].name]).toEqual(['Cari 00001', 'Cari 02000']);
    expect((await read('parties', { tagId: tag, q: 'Cari 3299' })).items.map((p: any) => p.name)).toHaveLength(10);
    expect((await read('parties', { tagId: rare })).items.map((p: any) => p.name)).toEqual([`Cari ${N}`]);
    expect(await csv('parties/export', { tagId: tag })).toHaveLength(2_001);
  });

  it('düzenli gider listesi', async () => {
    const all = await read('recurring-costs', { tagId: tag });
    expect(all.items).toHaveLength(N);
    expect(all.items[0]).toMatchObject({ name: 'Sabit 00001', nextDue: '2026-05-05', tags: [{ name: 'Hammadde' }] });
    expect(all.items[N - 1].tags).toHaveLength(2);
    expect((await read('recurring-costs', { tagId: rare })).items.map((c: any) => c.name)).toEqual([`Sabit ${N}`]);
  });

  it('fatura kalemleri: etiket kalemde ya da belgede, iade toplamdan düşer', async () => {
    const all = await read('invoice-lines', { tagId: tag });
    expect(all).toMatchObject({ truncated: true, totals: { count: N, base: (N - 2) * 100, vat: (N - 2) * 20, total: (N - 2) * 120 } });
    expect([all.items.length, all.items[0].documentNo, all.items[999].documentNo]).toEqual([1_000, `K${N}`, `K${N - 999}`]);
    const first = await read('invoice-lines', { tagId: tag, to: '2026-05-01' });
    expect(first.totals.count).toBe(1_999);
    // K1, K10-K19, K100-K199, K1000-K1999: etiketi belgesinde olan K1 iadedir, toplamdan düşer.
    expect((await read('invoice-lines', { tagId: tag, q: 'K1', to: '2026-05-01' })).totals).toMatchObject({ count: 1_111, base: 1_109 * 100 });
    expect((await read('invoice-lines', { tagId: rare })).items.map((l: any) => l.documentNo)).toEqual([`K${N}`]);
    const file = await csv('invoice-lines/export', { tagId: tag });
    expect(file.findIndex((l) => l.includes(`;K${N - 19_999};`))).toBe(20_000);
  });
});
