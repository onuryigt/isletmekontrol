import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/db/prisma.service';
import { deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';
jest.setTimeout(280_000);
const L: string[] = []; const say = (s: string) => { L.push(s); require('fs').appendFileSync('/tmp/genis.txt', s + '\n'); };
describe('ZZ', () => {
  let app: any, db: any, k: any, raw: PrismaClient;
  beforeAll(async () => {
    require('fs').writeFileSync('/tmp/genis.txt', '');
    ({ app, db } = await kitchenApp()); k = await deliveryKit(app, 'Genis');
    raw = new PrismaClient({ datasourceUrl: require('./helpers').testEnv().ownerUrl });
    const ids = [k.accountId, k.businessId, k.branchId];
    await db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, order_type, opened_by_name, opened_at, closed_at, business_date, total, subtotal, paid_total, tip_total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 100000 + n, 'PAID', CASE WHEN n%3=0 THEN 'DELIVERY' ELSE 'TAKEAWAY' END, 'D' || n%7, now() - make_interval(mins => n % 50), CASE WHEN n%5=0 THEN NULL ELSE now() - make_interval(mins => n % 40) END, current_date - n%9, n%100, 10000, 10000, 500, now() FROM generate_series(1, 5000) n`, ids);
    const item = (await db.query('SELECT id FROM pos_menu_items WHERE account_id=$1 LIMIT 1', [k.accountId])).rows[0]?.id;
    say('ürün ' + !!item);
    const cols = (await db.query(`SELECT column_name, is_nullable, column_default, data_type FROM information_schema.columns WHERE table_name='pos_ticket_lines' AND is_nullable='NO' AND column_default IS NULL`)).rows.map((r: any) => r.column_name + ':' + r.data_type);
    say('satır kolonları ' + cols.join(' '));
    try { await db.query(`INSERT INTO pos_ticket_lines (id, account_id, ticket_id, menu_item_id, name, product_key, tax_rate_bp, unit_price, quantity, total, added_by_name, updated_at) SELECT gen_random_uuid(), account_id, t.id, $2, 'Ü', 'n:u', 1000, 100, 1, 100, 'D', now() FROM pos_tickets t, generate_series(1,5) g WHERE account_id=$1 AND number>100000`, [k.accountId, item]); } catch (e: any) { say('satır ekleme ' + e.message); }
  });
  afterAll(async () => { await raw?.$disconnect(); await db?.end(); await app?.close(); });
  it('fark', async () => {
    const svc = app.get(PrismaService), T = (f: any) => svc.run({ accountId: k.accountId }, f, { timeoutMs: 90_000 });
    const W = { accountId: k.accountId }; const sel = { number: true, lines: { select: { quantity: true } } };
    const first = await raw.posTicket.findFirst({ where: W, orderBy: [{ number: 'asc' }], skip: 777 });
    const cases: [string, any][] = [
      ['sıra+null', { orderBy: [{ closedAt: 'asc' }, { number: 'desc' }], select: sel }],
      ['null last', { orderBy: [{ closedAt: { sort: 'desc', nulls: 'last' } }, { number: 'asc' }], select: sel }],
      ['skip/take', { orderBy: [{ total: 'asc' }, { number: 'asc' }], skip: 300, take: 3000, select: sel }],
      ['take eksi', { orderBy: [{ total: 'asc' }, { number: 'asc' }], take: -3000, select: sel }],
      ['cursor', { orderBy: { number: 'asc' }, cursor: { id: first!.id }, skip: 1, take: 2500, select: sel }],
      ['distinct', { orderBy: [{ number: 'asc' }], distinct: ['openedByName'], select: { ...sel, openedByName: true } }],
      ['distinct2', { orderBy: [{ number: 'desc' }], distinct: ['openedByName', 'total'], select: { ...sel, openedByName: true, total: true } }],
      ['ilişki sıra', { orderBy: [{ branch: { name: 'asc' } }, { number: 'asc' }], select: sel }],
      ['ilişki sayı sıra', { orderBy: [{ lines: { _count: 'desc' } }, { number: 'asc' }], select: { ...sel, _count: { select: { lines: true } } } }],
      ['include', { orderBy: { number: 'asc' }, include: { lines: { orderBy: { id: 'asc' } } } }],
      ['omit', { orderBy: { number: 'asc' }, omit: { openedByName: true }, include: { lines: { orderBy: { id: 'asc' } } } }],
      ['boş', { where: { number: -1 }, select: sel }],
      ['id:false', { orderBy: { number: 'asc' }, select: { ...sel, id: false } }],
    ];
    for (const [n, a] of cases) {
      const args = { ...a, where: { ...W, ...(a.where ?? {}) } };
      try {
        const r = await raw.posTicket.findMany(args as any); const t0 = performance.now(); const w = await T((tx: any) => tx.posTicket.findMany(args)); const t1 = performance.now();
        say(`${n}: ${JSON.stringify(r) === JSON.stringify(w) ? 'AYNI' : 'FARKLI'} ${r.length}/${w.length} ${Math.round(t1 - t0)} ms`);
      } catch (e: any) { say(`${n}: HATA ${String(e.message).split('\n').filter(Boolean).pop()!.slice(0, 200)}`); }
    }
    for (const [n, a] of [['iç içe satır ilişkisi', { select: { number: true, lines: { select: { ticket: { select: { number: true } } } } } }]] as [string, any][]) {
      try { const w: any = await T((tx: any) => tx.posTicket.findMany({ where: W, ...a })); say(`${n}: ${w.length} tamam`); } catch (e: any) { say(`${n}: HATA ${String(e.message).split('\n').filter(Boolean).pop()!.slice(0, 250)}`); }
    }
    // küçük okumanın bedeli
    const few = { where: { ...W, number: { lte: 100030 } }, select: sel };
    for (const [ad, c] of [['ham', (f: any) => (raw as any).$transaction((tx: any) => f(tx))], ['eski yol', T], ['yeni', T]] as [string, any][]) {
      const ts: number[] = []; for (let i = 0; i < 60; i++) { await c(async (tx: any) => { const t0 = performance.now(); await tx.posTicket.findMany(ad === 'eski yol' ? { ...few, take: 2000 } : few); ts.push(performance.now() - t0); }); } ts.sort((a, b) => a - b); say(`${ad} 30 kayıt ortanca ${ts[30].toFixed(1)} ms`);
    }
  });
});
