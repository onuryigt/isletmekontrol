import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
jest.setTimeout(280000);
let seed = Number(process.env.TOHUM ?? 5);
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)); const pick = <T,>(a: T[]) => a[int(0, a.length - 1)];
const day = () => new Date(Date.UTC(2026, 8, 1) + int(0, 121) * 864e5).toISOString().slice(0, 10);
it('ZZ', async () => {
  const app: INestApplication = await createTestApp(); const db = new Client({ connectionString: testEnv().ownerUrl }); await db.connect();
  try {
    const A: SignedUp = await signup(app, 'Kâr Tarama'); const api = () => as(app, A.token, A.accountId);
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const B = [A.branchId]; for (const n of ['İki', 'Üç', 'Dört']) B.push((await api().post('/branches').send({ businessId: A.businessId, name: n }).expect(201)).body.id);
    const ins = async (table: string, cols: Record<string, unknown>, biz = true) => { const all: Record<string, unknown> = { id: randomUUID(), account_id: A.accountId, ...(biz ? { business_id: A.businessId } : {}), updated_at: new Date(), ...cols }; await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => '$' + (i + 1)).join(', ')})`, Object.values(all)); return all.id as string; };
    const me = (await db.query('SELECT id FROM memberships WHERE account_id=$1', [A.accountId])).rows[0].id;
    const role = (await api().post('/roles').send({ name: 'Garson R', permissions: [{ permission: 'ATTENDANCE_SELF', scope: 'OWN' }] })).body;
    const inv = await api().post('/invitations').send({ email: uniqueEmail(), roleId: role.id, units: [{ branchId: B[1] }] }); let other: string | null = null;
    if (inv.status === 201) { const tk = inv.body.token ?? inv.body.acceptUrl?.split('=').pop() ?? inv.body.url?.split(/[=/]/).pop(); const r = await request(app.getHttpServer()).post('/invitations/accept').send({ token: tk, fullName: 'Ücretsiz Kişi', password: 'Parola-12345-uzun', acceptTerms: true, acceptPrivacyNotice: true }); other = (await db.query('SELECT id FROM memberships WHERE account_id=$1 AND id<>$2', [A.accountId, me])).rows[0]?.id ?? null; console.log('ZZ kişi', inv.status, r.status, !!other); } else console.log('ZZ davet', inv.status, JSON.stringify(role).slice(0, 200), JSON.stringify(inv.body).slice(0, 200));
    await ins('member_pay_rates', { membership_id: me, pay_type: 'HOURLY', amount: 13333, effective_from: '2026-01-01' }, false);
    const src = await ins('sales_sources', { name: 'Kasa', kind: 'FILE' });
    for (let i = 0; i < 250; i++) { const d = day(), id = randomUUID(); await ins('sales', { id, branch_id: pick(B.slice(0, 3)), source_id: src, external_id: id, sold_at: `${d}T09:00:00`, type: rnd() < 0.05 ? 'RETURN' : 'SALE', status: 'COMPLETED', total: int(1000, 90000) }).catch(async (e) => { if (i < 3) console.log('ZZ sale', e.message); }); }
    const cats = []; for (let i = 0; i < 9; i++) cats.push(await ins('expense_categories', { name: 'Tür ' + i }));
    const ex = (branch_id: string, d: string, amount: number, category_id = pick(cats)) => ins('expenses', { branch_id, category_id, business_date: d, amount, payment_method: 'CASH', created_by_name: 'T', ...(rnd() < 0.1 ? { deleted_at: new Date() } : {}) });
    for (let i = 0; i < 200; i++) await ex(pick([B[0], B[1], B[3]]), day(), int(500, 40000));
    for (let c = 0; c < 9; c++) { const b = pick(B), sch = pick(['MONTHLY', 'DAILY', 'YEARLY']); const rc = await ins('recurring_costs', { branch_id: b, category_id: pick(cats), name: 'Sabit ' + c, amount: 100000, schedule: sch, month_days: [1], start_date: '2026-01-01', created_by_name: 'T' });
      const seen = new Set<string>(); for (let i = 0; i < 8; i++) { const d = day(); if (seen.has(d)) continue; seen.add(d); const st = pick(['PENDING', 'PAID', 'SKIPPED']); await ins('recurring_cost_occurrences', { branch_id: b, recurring_cost_id: rc, due_date: d, amount: int(1000, 99999), status: st, ...(st === 'PAID' ? { expense_id: await ex(b, d, int(1000, 99999)) } : {}) }); } }
    for (let i = 0; i < 40; i++) await ins('other_payments', { branch_id: pick(B), direction: pick(['PAYMENT', 'COLLECTION']), business_date: day(), description: 'x', payment_method: 'CASH', amount: int(100, 9000), status: pick(['APPROVED', 'APPROVED', 'PENDING']), created_by_name: 'T' });
    for (let i = 0; i < 60; i++) { const d = day(), b = pick(B), h = int(1, 9); await ins('attendance_records', { branch_id: b, membership_id: other && b === B[1] && rnd() < 0.5 ? other : me, clock_in_at: `${d}T0${int(4, 9)}:1${int(0, 9)}:00Z`, clock_out_at: `${d}T${10 + h}:0${int(0, 9)}:00Z` }, false); }
    await db.query("UPDATE branches SET archived_at='2026-12-20' WHERE id=$1", [B[3]]).catch((e) => console.log('ZZ arşiv', e.message));
    const get = async (p: string) => { const r = await api().get('/finance/reports/' + p); if (r.status !== 200) throw new Error(p + ' ' + r.status + JSON.stringify(r.body)); return r.body; };
    let n = 0, bad = 0, prev = 0, ileri = 0; const fark = (w: string, a: unknown, b: unknown, q: string) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { if (bad++ < 12) console.log('ZZ FARK', w, q, JSON.stringify(a), JSON.stringify(b)); } };
    for (let i = 0; i < 45; i++) {
      let [from, to] = [day(), day()].sort(); if (rnd() < 0.4) from = from.slice(0, 8) + '01'; if (Date.parse(to) - Date.parse(from) > 60 * 864e5) continue; const one = rnd() < 0.3 ? '&branchId=' + pick(B) : ''; const sp = rnd() < 0.5 ? '&spread=true' : ''; const q = `from=${from}&to=${to}${one}${sp}`;
      const [d, b, w] = [await get('profit?' + q), await get('profit?groupBy=branch&' + q), await get('profit-why?' + q)];
      const K = ['revenue', 'expenses', 'fixedCosts', 'otherPayments', 'otherCollections', 'staffCost', 'profit'] as const;
      fark('toplam', d.total, b.total, q); for (const k of K) { fark('şube ' + k, b.rows.reduce((x: number, r: any) => x + (r[k] ?? 0), 0), d.total[k] ?? 0, q); fark('gün ' + k, d.rows.reduce((x: number, r: any) => x + (r[k] ?? 0), 0), d.total[k] ?? 0, q); }
      const old = await get(`profit?from=${w.previous.from}&to=${w.previous.to}${one}${sp}`); fark('kıyas dönemi', b.previous, w.previous, q);
      if (!w.result) { console.log('ZZ sonuç yok', q); continue; } const r = w.result;
      fark('önce', r.before.profit, old.total.profit, q); fark('şimdi', r.after.profit, d.total.profit, q); fark('etki', r.effects.reduce((x: number, e: any) => x + e.effect, 0), r.diff, q);
      const eff = (k: string) => -(r.effects.find((e: any) => e.key === k)?.effect ?? 0); const sum = (x: any) => x.items.reduce((p: number, e: any) => p + e.diff, 0) + x.rest.diff;
      fark('gider türü', sum(r.categories), eff('expenses'), q); fark('sabit', sum(r.fixedCosts), eff('fixedCosts'), q);
      for (const row of b.rows) { ileri++; const pw = await get(`profit-why?from=${from}&to=${to}&branchId=${row.key}${sp}`); fark('şube şimdi', pw.result?.after.profit, row.profit, q + row.label); if (row.previousProfit !== null) { prev++; fark('şube farkı', pw.result?.diff, row.profit - row.previousProfit, q + row.label + ' ' + row.staffStatus); } }
    }
    console.log('ZZ TAMAM', { n, bad, ileri, prev });
  } finally { await db.end(); await app.close(); }
});
