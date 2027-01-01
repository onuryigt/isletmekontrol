/** Dış programdan sipariş ve adisyon: sınır durumları (docs/sozlesme/dis-siparis.md). */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { PrismaService, type Tx } from '../src/db/prisma.service';
import { removeStockOuts } from '../src/pos/stock-out-locks';
import { expireStockOuts } from '../src/pos/stock-out-reopen';
import { as, testEnv } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180_000);

const ALL = ['CUSTOMERS_WRITE', 'ORDERS_WRITE', 'TICKETS_WRITE', 'TICKETS_PAY'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('dış programdan sipariş ve adisyon: sınır durumları', () => {
  let k: Till;
  let made: { id: string; key: string };
  let low: string;
  let high: string;

  const api = () => as(k.app, k.A.token, k.A.accountId);
  const newKey = async (body: object = {}) => (await api().post('/api-access/keys').send({ name: 'Denetim', scope: 'READ_WRITE', dataGroups: ALL, ...body }).expect(201)).body as { id: string; key: string };
  const post = (path: string, body: object | string, op: string = randomUUID(), key = made.key) =>
    request(k.app.getHttpServer()).post('/v1/' + path).set('Authorization', `Bearer ${key}`).set('Idempotency-Key', op).set('Content-Type', 'application/json').send(body);
  const sql = async <T = any>(q: string, args: unknown[] = []) => (await k.db.query(q, args)).rows as T[];
  const line = (menuItemId: string, extra: object = {}) => ({ menuItemId, quantity: 1, ...extra });
  const open = async (items: object[]) => (await post('tickets', { branchId: k.A.branchId, items }).expect(200)).body.ticketId as string;

  beforeAll(async () => {
    k = await tillKit('Dış sipariş denetim', ['API_ACCESS']);
    made = await newKey();
    [low, high] = [k.items.kebap, k.items.tatli].sort();
    for (const id of [low, high]) {
      await sql("INSERT INTO pos_stock_outs (id, account_id, branch_id, menu_item_id, name, remaining, set_by_name) VALUES ($1, $2, $3, $4, 'Sayaçlı', 1000, 'Deneme')", [randomUUID(), k.A.accountId, k.A.branchId, id]);
      await sql('INSERT INTO pos_daily_limits (account_id, branch_id, item_id, limits) VALUES ($1, $2, $3, $4)', [k.A.accountId, k.A.branchId, id, Array(7).fill(1000)]);
    }
  });
  afterAll(async () => {
    await k?.app.get(ApiUsageRecorder).flush();
    await k?.close();
  });

  it('sayaçlı ürünler her yolda aynı sırayla kilitlenir: ters sıralı istekler birbirini düşürmez', async () => {
    const [holder, probe] = [0, 1].map(() => new Client({ connectionString: testEnv().ownerUrl }));
    await Promise.all([holder.connect(), probe.connect()]);
    const { pid } = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0];
    /** Büyük kimlikli satır başkasındayken çağrı beklemeli ve küçüğünü çoktan almış olmalı. */
    const locksLowFirst = async (table: string, column: string, run: () => PromiseLike<{ status: number; body: unknown }>) => {
      const at = (id: string, wait = '') => ({ text: `SELECT 1 FROM ${table} WHERE branch_id = $1 AND ${column} = $2 FOR UPDATE ${wait}`, values: [k.A.branchId, id] });
      await holder.query('BEGIN');
      await holder.query(at(high));
      const done = Promise.resolve(run());
      let taken = false;
      try {
        for (let i = 0; i < 50; i++) {
          await sleep(60);
          if ((await probe.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rowCount) break;
        }
        taken = await probe.query(at(low, 'NOWAIT')).then(() => false, (e: { code: string }) => e.code === '55P03');
      } finally {
        await holder.query('ROLLBACK');
      }
      const res = await done;
      return { status: res.status, taken };
    };
    try {
      const reversed = [line(high), line(low)];
      const id = await open([line(k.items.cay)]);
      for (const [table, column] of [['pos_stock_outs', 'menu_item_id'], ['pos_daily_limits', 'item_id']]) {
        expect(await locksLowFirst(table, column, () => post(`tickets/${id}/items`, { items: reversed }))).toEqual({ status: 200, taken: true });
      }
      const order = { clientOpId: randomUUID(), orderType: 'TAKEAWAY', paymentChannel: 'CASH', items: reversed };
      expect(await locksLowFirst('pos_stock_outs', 'menu_item_id', () => k.M().post('/pos/terminal/delivery/orders').send(order))).toEqual({ status: 201, taken: true });
      const [d] = await sql('SELECT id FROM pos_deliveries WHERE branch_id = $1', [k.A.branchId]);
      expect(await locksLowFirst('pos_stock_outs', 'menu_item_id', () => k.M().post('/pos/terminal/delivery/orders/' + d.id).send({ action: 'reject', reason: 'Müşteri ayrıldı' }))).toEqual({ status: 201, taken: true });
      const t = await k.ticketWith(k.M(), [[high, 1], [low, 1]]);
      expect(await locksLowFirst('pos_stock_outs', 'menu_item_id', () => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }))).toEqual({ status: 200, taken: true });
    } finally {
      await Promise.all([holder.end(), probe.end()]);
    }

    const before = (await sql('SELECT sum(remaining)::int AS n FROM pos_stock_outs WHERE branch_id = $1', [k.A.branchId]))[0].n;
    const ids = await Promise.all([open([line(k.items.cay)]), open([line(k.items.cay)])]);
    for (let i = 0; i < 6; i++) {
      const pair = await Promise.all([post(`tickets/${ids[0]}/items`, { items: [line(low), line(high)] }), post(`tickets/${ids[1]}/items`, { items: [line(high), line(low)] })]);
      expect(pair.map((r) => r.status)).toEqual([200, 200]);
    }
    expect((await sql('SELECT sum(remaining)::int AS n FROM pos_stock_outs WHERE branch_id = $1', [k.A.branchId]))[0].n).toBe(before - 24);
  });

  it('dışarıdan gelen metin fişte satır açamaz ve yazı yönünü çeviremez; kasanın kendi notu değişmez', async () => {
    const { A, items } = k;
    const id = await open([line(items.cay)]);
    const person = { branchId: A.branchId, name: 'Ayşe', phone: '05321112233', address: 'Lale Sokak 5' };
    const order = { branchId: A.branchId, orderType: 'TAKEAWAY', paymentOnDelivery: 'CASH', items: [line(items.cay)] };
    for (const mark of ['\n', '\r', '\t', '\u001b', '\u0085', '\u2028', '\u2029', '\u202e', '\u2066']) {
      const bad = `Az${mark}ÖDENDİ`;
      const calls: [string, object][] = [
        ...['name', 'address', 'neighborhood', 'addressNote'].map((f): [string, object] => ['customers', { ...person, [f]: bad }]),
        ['orders', { ...order, note: bad }], ['orders', { ...order, items: [line(items.cay, { note: bad })] }],
        ['tickets', { branchId: A.branchId, items: [line(items.cay, { note: bad })] }],
        [`tickets/${id}/items`, { items: [line(items.cay, { note: bad })] }], [`tickets/${id}/note`, { note: bad }],
      ];
      // Müşteri uçlarının dakikalık sınırı dolmasın diye her karakter ayrı anahtarla gelir.
      const { key } = await newKey();
      for (const [path, body] of calls) {
        const res = await post(path, body, randomUUID(), key);
        expect([path, JSON.stringify(mark), res.status, res.body.code]).toEqual([path, JSON.stringify(mark), 400, 'VALIDATION']);
      }
    }
    // Türkçe, Arapça ve emoji geçer; kenar boşluğu düşer.
    expect((await post(`tickets/${id}/items`, { items: [line(items.cay, { note: ' Şekersiz قهوة 👩‍🍳 ' })] }).expect(200)).body.total).toBe(40);
    expect(await sql('SELECT note FROM pos_ticket_lines WHERE ticket_id = $1 AND note IS NOT NULL', [id])).toEqual([{ note: 'Şekersiz قهوة 👩‍🍳' }]);
    await k.M().post('/pos/terminal/delivery/orders').send({ clientOpId: randomUUID(), orderType: 'TAKEAWAY', paymentChannel: 'CASH', items: [line(items.cay, { note: 'İki\nsatır' })] }).expect(201);
  });

  it('anahtar yenilenince aynı kimlik ikinci kayıt açmaz; kapsam ve ad yeni anahtarındır', async () => {
    const { A, items } = k;
    const first = await newKey({ name: 'İlk', dataGroups: [...ALL, 'CATALOG_WRITE'] });
    const rotate = async (id: string) => (await api().post(`/api-access/keys/${id}/rotate`).send({}).expect(201)).body as { id: string; key: string };
    const body = { branchId: A.branchId, items: [line(items.cay)] };
    const op = randomUUID();
    const { ticketId } = (await post('tickets', body, op, first.key).expect(200)).body;
    const second = await rotate(first.id);
    const third = await rotate(second.id);
    for (const { key } of [second, third, first]) expect((await post('tickets', body, op, key).expect(200)).body).toMatchObject({ ticketId, replayed: true });
    expect((await post('tickets', { ...body, guestCount: 2 }, op, third.key).expect(409)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    // Eski ve yeni anahtarla aynı anda gelen istek de tek kayıttır.
    const race = randomUUID();
    const pair = await Promise.all([post('tickets', body, race, first.key), post('tickets', body, race, third.key)]);
    expect(pair.map((r) => r.body.replayed).sort()).toEqual([false, true]);
    expect(pair[0].body.ticketId).toBe(pair[1].body.ticketId);
    // Kaydı silinmiş eski kimlik.
    await sql('DELETE FROM api_write_requests WHERE account_id = $1 AND request_id = $2', [A.accountId, op]);
    expect((await post('tickets', body, op, third.key).expect(409)).body.code).toBe('IDEMPOTENCY_EXPIRED');

    // Katalog: aynı kural; yenilenmiş anahtarın kendi adına yazılmış eski kaydı da bulunur.
    const catalog = (key: string, id: string, name = 'Zincir') => post(`catalog/items?businessId=${A.businessId}`, { items: [{ externalId: 'Z-1', name, category: 'Zincir', price: 10 }] }, id, key);
    const write = randomUUID();
    expect((await catalog(first.key, write).expect(200)).body).toMatchObject({ created: 1, replayed: false });
    expect((await catalog(third.key, write).expect(200)).body).toMatchObject({ created: 1, replayed: true });
    expect((await catalog(third.key, write, 'Başka').expect(409)).body.code).toBe('IDEMPOTENCY_CONFLICT');
    await sql('UPDATE api_write_requests SET key_id = $1 WHERE account_id = $2 AND request_id = $3', [second.id, A.accountId, write]);
    for (const { key } of [first, second, third]) expect((await catalog(key, write).expect(200)).body.replayed).toBe(true);
    // Düzeltmeden önce iki anahtar aynı kimliği ayrı işte kullandıysa herkes kendi kaydını görür.
    await sql(`INSERT INTO api_write_requests (id, account_id, key_id, request_id, body_hash, response) SELECT $1, account_id, $2, request_id, 'başka', response FROM api_write_requests WHERE account_id = $3 AND request_id = $4`, [randomUUID(), first.id, A.accountId, write]);
    expect((await catalog(second.key, write).expect(200)).body.replayed).toBe(true);
    expect((await catalog(first.key, write).expect(409)).body.code).toBe('IDEMPOTENCY_CONFLICT');

    // Yeni anahtarın kapsamı daraltılmışsa eski kayıt da görünmez; başka zincir etkilenmez.
    await sql("UPDATE api_keys SET data_groups = ARRAY['CATALOG_WRITE'] WHERE id = $1", [third.id]);
    expect((await post('tickets', body, race, third.key).expect(403)).body.code).toBe('SCOPE');
    const stranger = await newKey();
    expect((await post('tickets', body, race, stranger.key).expect(200)).body.ticketId).not.toBe(pair[0].body.ticketId);
  });

  it('aşırı iç içe gövde ve geçersiz kimlik 400 VALIDATION alır', async () => {
    const deep = (n: number) => '['.repeat(n) + ']'.repeat(n);
    const nested = (n: number) => '{"a":'.repeat(n) + '1' + '}'.repeat(n);
    const out: unknown[] = [];
    for (const v of [deep(50_000), nested(50_000), deep(3_000), nested(3_000)]) {
      const branch = `"branchId":"${k.A.branchId}"`;
      for (const [path, body] of [
        ['orders', `{${branch},"items":${v}}`], ['tickets', `{${branch},"x":${v}}`], [`tickets/${randomUUID()}/items`, `{"items":[${v}]}`],
        [`tickets/${randomUUID()}/note`, `{"note":${v}}`], [`tickets/${randomUUID()}/close`, `{"tendered":${v}}`], ['customers', `{${branch},"name":${v}}`], ['customers/find', `{${branch},"phone":${v}}`],
      ]) {
        const res = await post(path, body);
        out.push([path.split('/').pop(), res.status, res.body.code]);
      }
    }
    expect(out.filter((x) => (x as unknown[])[1] !== 400 || (x as unknown[])[2] !== 'VALIDATION')).toEqual([]);

    const get = (path: string) => request(k.app.getHttpServer()).get('/v1/' + path).set('Authorization', `Bearer ${made.key}`);
    for (const path of ['tickets', 'tickets?branchId=x', 'tickets/options', 'tickets/options?branchId=x', 'tickets/x', `tickets?branchId=${k.A.branchId}&fazla=1`]) {
      expect([path, (await get(path).expect(400)).body.code]).toEqual([path, 'VALIDATION']);
    }
    for (const path of ['items', 'note', 'close']) expect((await post(`tickets/x/${path}`, {}).expect(400)).body.code).toBe('VALIDATION');
  });

  it('müşteri arama sınırı, genel istek sınırı kapatılsa da sürer; yenilenen anahtar yeni hak getirmez', async () => {
    const before = process.env.API_RATE_LIMIT_PER_MIN;
    process.env.API_RATE_LIMIT_PER_MIN = '0';
    try {
      const own = await newKey();
      const find = (key: string, i: number) => post('customers/find', { branchId: k.A.branchId, phone: `0533000${1000 + i}` }, randomUUID(), key);
      const seen: number[] = [];
      for (let i = 0; i < 31; i++) seen.push((await find(own.key, i)).status);
      expect(seen).toEqual([...Array(30).fill(404), 429]);
      const next = (await api().post(`/api-access/keys/${own.id}/rotate`).send({}).expect(201)).body;
      expect((await find(next.key, 40)).status).toBe(429);
    } finally {
      if (before === undefined) delete process.env.API_RATE_LIMIT_PER_MIN;
      else process.env.API_RATE_LIMIT_PER_MIN = before;
    }
  });

  it('toplu temizlik satırları satışla aynı sırada kilitler', async () => {
    const [holder, probe] = [0, 1].map(() => new Client({ connectionString: testEnv().ownerUrl }));
    await Promise.all([holder.connect(), probe.connect()]);
    const db = k.app.get(PrismaService);
    try {
      const clean = {
        toplu: (tx: Tx) => removeStockOuts(tx, k.A.accountId, { branchId: k.A.branchId, remaining: null }, 'day_end'),
        zamanli: async (tx: Tx) => ((await expireStockOuts(tx, k.A.accountId, { branchId: k.A.branchId })).length ? 2 : 0),
      };
      for (const [order, run] of [[high, low], [low, high]].flatMap((o) => Object.values(clean).map((r) => [o, r] as const))) {
        // Yazılma sırası ne olursa olsun: büyük kimlikli satır tutulurken temizlik küçüğünü çoktan almış olmalı.
        await sql('DELETE FROM pos_stock_outs WHERE branch_id = $1', [k.A.branchId]);
        for (const id of order) await sql("INSERT INTO pos_stock_outs (id, account_id, branch_id, menu_item_id, name, set_by_name, reopen_at) VALUES ($1, $2, $3, $4, 'Deneme', 'Deneme', now() - interval '1 day')", [randomUUID(), k.A.accountId, k.A.branchId, id]);
        const { pid } = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0];
        const at = (id: string, wait = '') => ({ text: `SELECT 1 FROM pos_stock_outs WHERE branch_id = $1 AND menu_item_id = $2 FOR UPDATE ${wait}`, values: [k.A.branchId, id] });
        await holder.query('BEGIN');
        await holder.query(at(high));
        const done = db.run({ accountId: k.A.accountId }, run);
        let taken = false;
        try {
          for (let i = 0; i < 50; i++) {
            await sleep(60);
            if ((await probe.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rowCount) break;
          }
          taken = await probe.query(at(low, 'NOWAIT')).then(() => false, (e: { code: string }) => e.code === '55P03');
        } finally {
          await holder.query('ROLLBACK');
        }
        expect([await done, taken]).toEqual([2, true]);
      }
    } finally {
      await Promise.all([holder.end(), probe.end()]);
    }
  });
});
