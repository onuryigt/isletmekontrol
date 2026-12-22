import { INestApplication } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { verifyPassword } from '../src/auth/password';
import { PrismaService } from '../src/db/prisma.service';
import { DEMO_OWNER_EMAIL, DEMO_OWNER_PHONE, DEMO_PASSWORD, MENU } from '../src/demo/demo-data';
import { RECIPES } from '../src/demo/demo-ornek-mal';
import { demoInternals, demoState, removeDemo, runDemoSeed } from '../src/demo/demo-seed';
import { pinProblem } from '../src/pos/pin';
import { as, createTestApp } from './helpers';

/**
 * Demo verisi: panelin ana ekranlarının dolu döndüğü, ikinci çalıştırmanın
 * hiçbir şey yapmadığı ve sıfırlamanın baştan kurduğu denenir. Testte veri
 * küçük tutulur (10 gün, düşük fiş sayısı).
 */
describe('Demo verisi', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: PrismaService;
  // Uçlar gerçek saati kullanır (ör. sayım yalnızca bugün/dün): demo da gerçek saatle kurulur.
  const now = new Date();
  const today = demoInternals.localDay(now);

  const uploadDir = mkdtempSync(join(tmpdir(), 'demo-gorsel-'));
  const previousUploadDir = process.env.UPLOAD_DIR;

  beforeAll(async () => {
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get(PrismaService);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousUploadDir;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  let token = '';
  let accountId = '';

  it('hesabı kurar ve ekranlar dolu döner', async () => {
    const lines: string[] = [];
    const res = await runDemoSeed({ baseUrl, db, now, days: 10, scale: 0.15, log: (l) => lines.push(l) });
    expect(res.created).toBe(true);
    expect(res.counts['kişi']).toBe(19);
    expect(res.counts['şube']).toBe(3);
    expect(res.counts['fiş']).toBeGreaterThan(150);
    expect(res.counts['garson eşleme']).toBeGreaterThanOrEqual(12);

    const login = await as(app, '').post('/auth/login').send({ email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD }).expect(200);
    token = login.body.accessToken;
    accountId = res.accountId;
    const api = as(app, token, accountId);

    expect((await api.get('/pos/me/pin').expect(200)).body.hasPin).toBe(true);
    const [branch] = (await api.get('/me/branches?permission=POS_MANAGE').expect(200)).body;
    const ops = (await api.get('/pos/ops').query({ businessId: branch.businessId }).expect(200)).body;
    expect(ops.approverCount).toBeGreaterThan(0);
    expect(ops.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'LINE_VOID', enabled: true, threshold: 25_000 }),
      expect.objectContaining({ action: 'WASTE', enabled: true, threshold: 25_000 }),
      expect.objectContaining({ action: 'TICKET_CANCEL', enabled: true, threshold: 0 }),
    ]));

    const members = await api.get('/members').expect(200);
    expect(members.body.length ?? members.body.items?.length).toBeGreaterThanOrEqual(20);

    const overview = await api.get('/overview/today').expect(200);
    expect(JSON.stringify(overview.body).length).toBeGreaterThan(500);
    // Genel bakıştaki "Günün ekibi": dünün vardiyaları durumlarıyla, görevlerle dolu.
    const team = await api.get(`/overview/team?day=${demoInternals.addDays(today, -1)}`).expect(200);
    expect(team.body.shifts.length).toBeGreaterThan(3);
    expect(team.body.shifts.some((s: { state: string }) => s.state === 'DONE')).toBe(true);
    expect(team.body.tasks.total).toBeGreaterThan(0);

    const from = demoInternals.addDays(today, -7);
    const to = demoInternals.addDays(today, 1);
    const summary = await api.get(`/sales/summary?from=${from}&to=${today}`).expect(200);
    expect(JSON.stringify(summary.body)).toMatch(/\d{4,}/);

    const attendance = await api.get(`/attendance?from=${from}T00:00:00Z&to=${to}T00:00:00Z`).expect(200);
    expect(attendance.body.length).toBeGreaterThan(40);
    for (const { clockInAt, clockOutAt } of attendance.body) {
      expect(Date.parse(clockInAt)).toBeLessThanOrEqual(now.getTime());
      if (clockOutAt !== null) expect(Date.parse(clockOutAt)).toBeLessThanOrEqual(now.getTime());
    }

    const counts = await api.get(`/counts?from=${from}&to=${today}`).expect(200);
    expect(JSON.stringify(counts.body)).toContain('Kasa (nakit)');

    const tasks = await api.get('/tasks').expect(200);
    expect((tasks.body.items ?? tasks.body).length).toBeGreaterThan(5);

    const plans = await api.get('/bonus/plans').expect(200);
    expect(plans.body.length).toBe(2);
    const results = await api.get(`/bonus/plans/${plans.body[0].id}/results?day=${demoInternals.addDays(today, -1)}`).expect(200);
    expect(JSON.stringify(results.body).length).toBeGreaterThan(200);

    // Kasa (Z) karşılaştırması: geçmiş günler dolu.
    const closes = await api.get(`/pos-hub/day-closes?from=${from}&to=${today}`).expect(200);
    expect(closes.body.groups.length).toBeGreaterThan(10);
    // Her şubede tutmayan birer gün (kasada eksik fiş) var.
    expect(closes.body.groups.filter((g: any) => g.status !== 'OK').length).toBeGreaterThanOrEqual(3);

    // Personel dosyası (39. aşama): kıdem, belge takibi ve onay bekleyen düzeltme dolu.
    const people = await api.get('/personnel/people').expect(200);
    expect(people.body.people.filter((p: any) => p.hiredOn && p.seniority).length).toBeGreaterThanOrEqual(19);
    const tracking = await api.get('/personnel/documents/tracking?status=ALL').expect(200);
    expect(tracking.body.summary).toMatchObject({ expired: 1, expiring: 1 });
    expect(tracking.body.summary.missing).toBeGreaterThanOrEqual(1);
    expect(tracking.body.summary.valid).toBeGreaterThan(15);
    const pending = await api.get('/personnel/change-requests?status=PENDING').expect(200);
    expect(pending.body.changes).toHaveLength(1);

    // Görev derinliği (43. aşama): şablonlar, havuz, çoklu günlük ve aylık kurallar, puanlanmış görevler, acil görev.
    const templates = await api.get('/task-templates').expect(200);
    expect(templates.body.map((t: any) => t.name).sort()).toEqual(['Açılış kontrolü', 'Kapanış ve hijyen']);
    expect(templates.body.reduce((a: number, t: any) => a + t.usedByTasks, 0)).toBe(3);
    expect((await api.get('/task-pool-items').expect(200)).body).toHaveLength(9);
    const rules = await api.get('/task-recurrences').expect(200);
    expect(rules.body.filter((x: any) => x.frequency === 'MULTI_DAILY' && x.times.length === 4)).toHaveLength(3);
    expect(rules.body.filter((x: any) => x.frequency === 'MONTHLY' && x.targetKind === 'ROLE')).toHaveLength(3);
    const report = await api.get('/task-reports/general').expect(200);
    expect(report.body.totals.reviewed).toBeGreaterThanOrEqual(3);
    expect(report.body.reviewers).toHaveLength(1);
    const dayTasks = await api.get('/tasks/day').expect(200);
    expect(dayTasks.body.summary.urgent).toBe(1);
    // Stok (49. aşama): depolar, ürün kartları, girişler, zayi ve kritik ürünler.
    expect(res.counts['stok ürünü']).toBeGreaterThanOrEqual(40);
    expect(res.counts['depo']).toBe(4);
    const stock = await api.get('/stock/overview').expect(200);
    expect(JSON.stringify(stock.body).length).toBeGreaterThan(500);
    const levels = await api.get('/stock/levels?critical=true').expect(200);
    expect(JSON.stringify(levels.body)).toContain('Yulaf sütü');
    const wastes = await api.get(`/stock/wastes?from=${demoInternals.addDays(today, -7)}&to=${today}`).expect(200);
    expect(JSON.stringify(wastes.body)).toContain('Simit');
    const bell = await api.get('/notifications').expect(200);
    expect(JSON.stringify(bell.body)).toContain('STOCK_CRITICAL');
  }, 600_000);

  it('örnek işletme: her alan dolu ve sayılar birbirini tutar', async () => {
    const api = as(app, token, accountId);
    const get = async (path: string) => (await api.get(path).expect(200)).body;
    const branches: { id: string; name: string; businessId: string }[] = await get('/me/branches?permission=POS_MANAGE');
    const businessId = branches[0].businessId;
    const alsancak = branches.find((b) => b.name.includes('Alsancak'))!;
    const week = demoInternals.addDays(today, -6);
    const sum = (list: number[]) => list.reduce((a, n) => a + n, 0);

    // ---- Satış, ödeme türü ve gider raporu gün gün aynı ciroyu gösterir -------
    for (const branch of branches) {
      for (const day of [today, demoInternals.addDays(today, -1), demoInternals.addDays(today, -3)]) {
        const sales = await get(`/sales/summary?from=${day}&to=${day}&branchId=${branch.id}`);
        expect(sales.totals.net).toBeGreaterThan(0);
        expect(sum(sales.payments.map((p: any) => p.amount))).toBe(sales.totals.net);
        const finance = await get(`/finance/reports/daily/day?branchId=${branch.id}&businessDate=${day}`);
        expect(finance.revenue.net).toBe(sales.totals.net);
      }
    }

    // ---- Kasa kapanışları: sistem tutarı cirodur, dünkü onay bekler ------------
    const closings = await get(`/finance/closings?businessId=${businessId}&from=${week}&to=${demoInternals.addDays(today, -1)}`);
    const entered = closings.items.filter((c: any) => c.closingId);
    expect(entered).toHaveLength(18);
    expect(entered.filter((c: any) => c.status === 'APPROVED')).toHaveLength(15);
    for (const c of entered) {
      const sales = await get(`/sales/summary?from=${c.businessDate}&to=${c.businessDate}&branchId=${c.branchId}`);
      expect(c.systemTotal).toBe(sales.totals.net);
    }

    // ---- Stok: düşüm, satılan adet × reçetedir; kritik uyarılar yerinde ---------
    const recipes = await get(`/stock/recipes?businessId=${businessId}`);
    expect(recipes.total).toMatchObject({ count: 20, withRecipe: 20, missing: 0 });
    expect((await get(`/stock/costs?businessId=${businessId}`)).total).toMatchObject({ count: 20, incomplete: 0 });
    const products = await get(`/stock/products?businessId=${businessId}`);
    const nameOf = new Map<string, string>(products.items.map((p: any) => [p.id, p.name]));
    const { sold, moved } = await db.run({ accountId }, async (tx) => ({
      sold: await tx.saleItem.findMany({ where: { sale: { businessId, status: 'COMPLETED', source: { kind: 'API' }, businessDate: { gte: new Date(`${week}T00:00:00Z`) } } }, select: { productCode: true, quantity: true, sale: { select: { type: true } } } }),
      moved: await tx.$queryRaw<{ product_id: string; quantity: number }[]>`
        SELECT m.product_id, sum(m.quantity)::float8 AS quantity FROM stock_movements m
        JOIN sales s ON s.id::text = m.source_id::text JOIN sales_sources src ON src.id = s.source_id
        WHERE m.source_type = 'SALE' AND src.kind = 'API' GROUP BY 1`,
    }));
    const wanted = new Map<string, number>();
    for (const i of sold) for (const [name, q] of RECIPES[i.productCode!] ?? []) wanted.set(name, (wanted.get(name) ?? 0) + (i.sale.type === 'RETURN' ? -1 : 1) * q * Number(i.quantity)); // iade stoğa döner
    expect(wanted.size).toBeGreaterThan(25);
    for (const [name, q] of wanted) expect(-(moved.find((m) => nameOf.get(m.product_id) === name)?.quantity ?? 0)).toBeCloseTo(q, 2);
    const critical = await get(`/stock/levels/critical?businessId=${businessId}`);
    expect(critical.items.map((i: any) => i.productName ?? i.name)).toEqual(expect.arrayContaining(['Yulaf sütü', 'Karton bardak 12 oz', 'Espresso çekirdeği', 'Portakal']));
    expect((await get(`/stock/levels?businessId=${businessId}`)).total).toMatchObject({ negativeCount: 0 });

    // ---- Satın alma ve cari -----------------------------------------------------
    const orders = await get(`/purchasing/orders?businessId=${businessId}`);
    expect(new Set(orders.items.map((o: any) => o.status))).toEqual(new Set(['DRAFT', 'APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CANCELLED']));
    const invoices = await get(`/finance/invoices/summary?businessId=${businessId}`);
    expect(invoices.awaitingApproval).toBe(1);
    expect(invoices.payable).toBeGreaterThan(0);
    expect(invoices.receivable).toBe(360_000);
    // Vadesi gelenler ödendi; geciken yalnız manavın şube başına son faturası.
    const paid = await get(`/finance/invoices?businessId=${businessId}&kind=PAYMENT`);
    expect(paid.items.length).toBeGreaterThanOrEqual(3);
    expect(invoices.overduePayable.count).toBe(3);
    const parties = await get(`/finance/parties?businessId=${businessId}`);
    expect(parties.totals.payable).toBe(invoices.payable);
    const profit = await get(`/finance/reports/profit?businessId=${businessId}&from=${week}&to=${today}`);
    expect(profit.total.revenue).toBe((await get(`/sales/summary?from=${week}&to=${today}&businessId=${businessId}`)).totals.net);
    expect(profit.total.expenses).toBeGreaterThan(0);
    expect(profit.total.staffCost).toBeGreaterThan(0);
    const { items: spent } = await get(`/finance/expenses?businessId=${businessId}&from=${week}&to=${today}`);
    expect(spent.some((e: any) => /maaş/i.test(e.description ?? ''))).toBe(false);

    // ---- Sadakat ------------------------------------------------------------------
    expect((await get(`/loyalty/members?businessId=${businessId}`)).total).toBe(12);
    const history = await get(`/loyalty/transactions?businessId=${businessId}`);
    expect(history.items.some((t: any) => t.kind === 'REDEEM')).toBe(true);
    expect(history.items.some((t: any) => String(t.createdAt).slice(0, 10) < today)).toBe(true);

    // ---- QR menü yayında, görseller açılır ------------------------------------------
    const menu = (await request(app.getHttpServer()).get('/pos/qr/m/kiyi-kahve-alsancak').expect(200)).body;
    expect(menu.style).toMatchObject({ published: true, orders: false });
    expect(menu.items.length).toBeGreaterThanOrEqual(20);
    for (const item of menu.items) expect(item.imageUrl).toMatch(/\.webp$/);
    await request(app.getHttpServer()).get(menu.items[0].imageUrl).expect(200).expect('Content-Type', /webp/);

    // ---- Paket: kendi siparişlerimiz, platform bağlantısı yok --------------------------
    const delivery = await get(`/pos/delivery/${alsancak.id}/orders`);
    expect(delivery.counts).toMatchObject({ PENDING: 1, ROAD: 1, DONE: 3, CANCELLED: 1 });
    expect(delivery.counts.PREPARING).toBeGreaterThanOrEqual(2);
    expect(delivery.bridgePlatforms).toEqual([]);

    // ---- Satış ekranı: sonradan eşlenen terminalde açık kasa, masalar, mutfak ve iade --------
    const boss = (await get(`/pos/staff?branchId=${alsancak.id}`)).find((m: any) => m.name === 'Mert Yılmaz');
    let pin = '';
    do pin = String(randomInt(100_000, 1_000_000));
    while (pinProblem(pin));
    await api.put(`/pos/staff/${boss.membershipId}/pin`).send({ pin }).expect(200);
    expect((await get(`/pos/terminals?branchId=${alsancak.id}`)).filter((t: any) => /kurulum/.test(t.name) && !t.archivedAt && !t.revokedAt)).toHaveLength(0);
    const paired = (await api.post('/pos/terminals/pair-here').send({ branchId: alsancak.id, name: 'Deneme' }).expect(201)).body;
    const device = { authorization: `Bearer ${paired.deviceToken}` };
    const session = (await request(app.getHttpServer()).post('/pos/session').set(device).send({ membershipId: boss.membershipId, pin })).body.sessionToken;
    const till = async (path: string) => (await request(app.getHttpServer()).get(path).set({ ...device, 'x-pos-session': session }).expect(200)).body;

    expect((await till('/pos/drawers')).session).toMatchObject({ opening: 200_000, closedAt: null });
    const floor = await till('/pos/floor');
    const tables: any[] = floor.areas.flatMap((a: any) => a.tables ?? []).concat(floor.tables ?? []);
    expect(tables.filter((t) => t.tickets.length)).toHaveLength(4);
    expect(tables.filter((t) => !t.tickets.length).length).toBeGreaterThanOrEqual(8);
    const x = await till('/pos/reports/x?scope=branch');
    const own = await db.run({ accountId }, (tx) => tx.sale.findMany({ where: { branchId: alsancak.id, source: { kind: 'POS' }, status: 'COMPLETED' }, select: { total: true } }));
    expect(own.length).toBeGreaterThanOrEqual(6);
    expect(x.revenue).toBe(sum(own.map((s) => s.total)));
    expect(sum(x.payments.map((p: any) => p.amount))).toBe(x.revenue);
    const kitchen = await db.run({ accountId }, (tx) => tx.$queryRaw<{ status: string }[]>`
      SELECT DISTINCT i.status::text AS status FROM pos_kitchen_items i JOIN pos_kitchen_orders o ON o.id = i.order_id WHERE o.branch_id = ${alsancak.id}::uuid`);
    expect(kitchen.map((k) => k.status)).toEqual(expect.arrayContaining(['SENT', 'PREPARING', 'READY', 'SERVED']));
    // Mutfakta yalnız sürmekte olan iş bekler: ödenen adisyon ve hazırlanıp çıkan paket kuyrukta kalmaz.
    const stale = await db.run({ accountId }, (tx) => tx.$queryRaw<{ number: number }[]>`
      SELECT DISTINCT t.number FROM pos_kitchen_items i JOIN pos_tickets t ON t.id = i.ticket_id LEFT JOIN pos_deliveries d ON d.ticket_id = t.id
      WHERE i.status IN ('SENT', 'PREPARING') AND (t.status = 'PAID' OR d.status IN ('READY', 'CALLED', 'HANDOVER', 'DELIVERED'))`);
    expect(stale).toEqual([]);

    // Bugün kartla kapanan satış iade edilebilir; iade ciroyu o kadar düşürür.
    const card = await db.run({ accountId }, (tx) => tx.posTicket.findFirstOrThrow({ where: { branchId: alsancak.id, status: 'PAID', tableId: { not: null }, payments: { every: { kind: 'CARD' } } }, select: { id: true, version: true, total: true } }));
    const netOf = async () => (await get(`/sales/summary?from=${today}&to=${today}&branchId=${alsancak.id}`)).totals.net;
    const before = await netOf();
    const refund = await request(app.getHttpServer()).post(`/pos/tickets/${card.id}/commands`).set({ ...device, 'x-pos-session': session }).send({ clientOpId: randomUUID(), version: card.version, type: 'REFUND', reason: 'Müşteri iade etti' });
    expect({ status: refund.status, code: refund.body.code, message: refund.body.message }).toEqual({ status: 200, code: undefined, message: undefined });
    expect(await netOf()).toBe(before - card.total);
    await api.delete(`/pos/terminals/${paired.terminal.id}`).expect(200);
  }, 300_000);

  it('ikinci çalıştırma hesaba ve sahibinin eklediklerine dokunmaz', async () => {
    const api = as(app, token, accountId);
    const [branch] = (await api.get('/me/branches?permission=POS_MANAGE').expect(200)).body;
    // Hesap sahibinin kendi kayıtları: yeni cari kart ve değiştirdiği ürün fiyatı.
    await api.post('/finance/parties').send({ businessId: branch.businessId, name: 'Sahibinin Tedarikçisi', isSupplier: true, isCustomer: false }).expect(201);
    const menu = (await api.get(`/pos/menu?businessId=${branch.businessId}`).expect(200)).body;
    const tea = menu.items.find((i: any) => i.name === 'Çay');
    await api.patch(`/pos/menu/items/${tea.id}`).send({ price: tea.price + 500 }).expect(200);

    // Hesabın bütün tabloları satır satır özetlenir: tek bir satır bile değişmemeli.
    const fingerprint = () =>
      db.run({ accountId }, async (tx) => {
        const tables = await tx.$queryRaw<{ name: string }[]>`
          SELECT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
          WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attname = 'account_id' AND has_table_privilege(c.oid, 'SELECT') ORDER BY 1`;
        const out: Record<string, string> = {};
        for (const { name } of tables) {
          const [row] = await tx.$queryRawUnsafe<{ n: number; h: string | null }[]>(`SELECT count(*)::int AS n, md5(string_agg(x, '|' ORDER BY x)) AS h FROM (SELECT t::text AS x FROM "${name}" t) y`);
          out[name] = `${row.n} ${row.h ?? ''}`;
        }
        return out;
      }, { timeoutMs: 120_000 });
    const before = await fingerprint();
    expect(Object.values(before).filter((x) => !x.startsWith('0 ')).length).toBeGreaterThan(80);
    const res = await runDemoSeed({ baseUrl, db, now, days: 10, scale: 0.15 });
    expect(res.created).toBe(false);
    expect(res.accountId).toBe(accountId);
    expect(await fingerprint()).toEqual(before);
    const parties = (await api.get(`/finance/parties?businessId=${branch.businessId}`).expect(200)).body;
    expect(parties.items.filter((p: any) => p.name === 'Sahibinin Tedarikçisi')).toHaveLength(1);
  }, 300_000);

  it('sıfırlama eski hesabı silip baştan kurar', async () => {
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true });
    expect(res.created).toBe(true);
    expect(res.accountId).not.toBe(accountId);
    const login = await as(app, '').post('/auth/login').send({ email: DEMO_OWNER_EMAIL, password: DEMO_PASSWORD }).expect(200);
    expect(login.body.accessToken).toBeTruthy();
    // Az fişli kurulumda da satış ekranında her ürün vardır (menü satılmış ürünlerden kurulur).
    const api = as(app, login.body.accessToken, res.accountId);
    const [branch] = (await api.get('/me/branches?permission=POS_MANAGE').expect(200)).body;
    const menu = (await api.get(`/pos/menu?businessId=${branch.businessId}`).expect(200)).body;
    expect(menu.items.map((i: { name: string }) => i.name)).toEqual(expect.arrayContaining(MENU.map((m) => m.name)));
    expect((await demoState(db)).kind).toBe('complete');
  }, 600_000);

  it('verilen parolalarla kurulunca belgelerdeki örnek parola hiçbir hesapta çalışmaz', async () => {
    const passwords = { owner: 'mavi kapı 4412', staff: 'sarı pencere 87' };
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true, passwords });
    expect(res).toMatchObject({ created: true, password: passwords.owner });
    const rows = await db.run({}, (tx) => tx.$queryRaw<{ email: string; hash: string }[]>`SELECT email, password_hash AS hash FROM users WHERE email LIKE '%@kiyikahve.test'`);
    expect(rows).toHaveLength(20);
    for (const { email, hash } of rows) {
      expect(await verifyPassword(DEMO_PASSWORD, hash)).toBe(false);
      expect(await verifyPassword(email === DEMO_OWNER_EMAIL ? passwords.owner : passwords.staff, hash)).toBe(true);
    }
  }, 600_000);

  it('yarıda kalan kurulumu algılar, silip baştan kurar', async () => {
    await removeDemo(db);
    expect((await demoState(db)).kind).toBe('none');
    // Önceki kurulum hesabı açıp durmuş gibi: yalnızca kayıt var, bitti kaydı yok.
    await as(app, '')
      .post('/auth/signup')
      .send({ fullName: 'Yarım Demo', email: DEMO_OWNER_EMAIL, phone: DEMO_OWNER_PHONE, password: DEMO_PASSWORD, businessName: 'Yarım', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201);
    expect((await demoState(db)).kind).toBe('partial');
    const lines: string[] = [];
    const res = await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, log: (l) => lines.push(l) });
    expect(res.created).toBe(true);
    expect(lines.join('\n')).toMatch(/yarıda kalmış/);
    expect(await demoState(db)).toEqual({ kind: 'complete', accountId: res.accountId });
  }, 600_000);

  it('gece yarısını aşan kurulum tamamlanır; sahip e-postasını değiştirse de hesaba dokunulmaz', async () => {
    await removeDemo(db);
    // Kurulum dün başlamış, saat bugünü gösteriyor: gece yarısını aşan kurulumun aynısı.
    const res = await runDemoSeed({ baseUrl, db, now: new Date(now.getTime() - 86_400_000), days: 3, scale: 0.05 });
    expect(res.created).toBe(true);

    // Demo sahibi gerçek bir hesaba da davet edilmiş: sıfırlama hiçbir şey silmez.
    const other = (await as(app, '').post('/auth/signup')
      .send({ fullName: 'Başka Sahip', email: 'baska.sahip@ornek.test', phone: '05000000199', password: DEMO_PASSWORD, businessName: 'Başka İşletme', branchName: 'Merkez', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(201)).body;
    const demoOwner = (await db.run({}, (tx) => tx.user.findUniqueOrThrow({ where: { email: DEMO_OWNER_EMAIL }, select: { id: true } }))).id;
    const guest = await db.run({ accountId: other.account.id }, async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { accountId: other.account.id, templateKey: 'STAFF' }, select: { id: true } });
      return tx.membership.create({ data: { accountId: other.account.id, userId: demoOwner, roleId: role.id }, select: { id: true } });
    });
    await expect(runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05, reset: true })).rejects.toThrow(/başka bir hesapta da üye/);
    expect(await db.run({ accountId: other.account.id }, (tx) => tx.account.count({ where: { id: other.account.id } }))).toBe(1);
    expect(await demoState(db)).toEqual({ kind: 'complete', accountId: res.accountId });
    await db.run({ accountId: other.account.id }, (tx) => tx.membership.delete({ where: { id: guest.id } }));

    // Sahip giriş e-postasını değiştirir (paneldeki olağan işlem). Komut yeniden çalışınca kişiler silinmemeli.
    await db.run({ userId: demoOwner }, (tx) => tx.user.update({ where: { id: demoOwner }, data: { email: 'yeni.sahip@ornek.test' } }));
    const people = () => db.run({ accountId: res.accountId }, (tx) => tx.membership.count({ where: { accountId: res.accountId } }));
    const before = await people();
    expect(before).toBe(20);
    expect((await runDemoSeed({ baseUrl, db, now, days: 3, scale: 0.05 })).created).toBe(false);
    expect(await people()).toBe(before);

    // Açıkça istenen silme değişen e-postayla da hesabı bulur, demo telefonunu bırakır, öteki hesaba dokunmaz.
    await removeDemo(db);
    expect((await demoState(db)).kind).toBe('none');
    expect(await db.run({}, (tx) => tx.user.count({ where: { phone: DEMO_OWNER_PHONE } }))).toBe(0);
    expect(await db.run({ accountId: other.account.id }, (tx) => tx.account.count({ where: { id: other.account.id } }))).toBe(1);
  }, 900_000);
});
