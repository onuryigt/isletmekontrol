/**
 * Reçete maliyeti yalnız stok değerini görebilene döner: ikram raporu (ekran,
 * CSV, Excel, arka plan dosyası), personel tüketimi, adisyon geçmişi, işlem
 * günlüğü, kasa raporu, satış ekranının fiş ayrıntısı ve ikram yanıtı,
 * katalog, seçim grupları ve paket kanal kârı. Satış bölümü açık kalır;
 * hesap sahibi ve stok yetkisi olan kişi her şeyi eskisi gibi görür.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { ReportFilesService } from '../src/report-delivery/report-files.service';
import { createTestApp, signup, SignedUp, testEnv, secretScan } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const NOTE = 'Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';

describe('maliyet yalnız stok değeri yetkisiyle görünür', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  /** Satış ve satış ekranı yetkileri var, stok yetkisi yok. */
  let seller: Person;
  /** İki şubenin satışını görür, stok değerini yalnız birinci şubede. */
  let partial: Person;
  /** Stok değerini bütün şubelerde görür. */
  let viewer: Person;
  /** Stoku yönetir, "gör" izni yoktur. */
  let stockManager: Person;
  let secondBranch: string;
  let deviceToken: string;
  let session: string;
  let ownSession: string;
  let treated: any;
  let treatResult: any;
  let paid: string;
  let kebap: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const S = () => terminal(deviceToken, session);

  const treats = async (who: { token: string }, q: Record<string, string> = {}) => (await api(who).get('/sales-reports/treats').query(q).expect(200)).body;
  const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  const sheet = (body: Buffer) =>
    Object.entries(unzipSync(new Uint8Array(body)))
      .filter(([n]) => /sheet\d+\.xml$|sharedStrings\.xml$/.test(n))
      .map(([, data]) => Buffer.from(data).toString('utf8'))
      .join('\n');

  async function sale(t: ReturnType<typeof terminal>, treat: boolean) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: kebap, quantity: 2 })).ticket;
    tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    let result = null;
    if (treat) {
      const r = await cmd(t, tk, { type: 'TREAT', lineId: tk.lines[0].id, quantity: 1, reason: 'İşletme ikramı' });
      result = r.result;
      tk = r.ticket;
    }
    return { tk, result };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Maliyetli Lokanta');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    secondBranch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const base = ['SALES_VIEW', 'POS_MANAGE', 'POS_REPORTS_VIEW', 'POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_TREAT', 'POS_TAKE_PAYMENT', 'POS_REOPEN'].map((permission) => ({ permission, scope: 'BUSINESS' }));
    const role = (name: string, extra: object[]) => api(A).post('/roles').send({ name, permissions: [...base, ...extra] }).expect(201);
    await role('Satışçı', []);
    await role('Kısmi stok', [{ permission: 'STOCK_VIEW', scope: 'BRANCH' }]);
    await role('Stok gören', [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }]);
    await role('Stok yöneten', [{ permission: 'STOCK_MANAGE', scope: 'BUSINESS' }]);
    seller = await invite('Satışçı', [{ businessId: A.businessId }], 'Sena Satış');
    partial = await invite('Kısmi stok', [{ branchId: A.branchId }], 'Kaan Kısmi');
    viewer = await invite('Stok gören', [{ businessId: A.businessId }], 'Gül Gören');
    stockManager = await invite('Stok yöneten', [{ businessId: A.businessId }], 'Yusuf Yöneten');
    await api(A).put(`/pos/staff/${seller.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${viewer.membershipId}/pin`).send({ pin: '8642' }).expect(200);

    kebap = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    const adet = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const et = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Et', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    await api(A).post(`/stock/products/${et}/costs`).send({ unitId: adet, unitCost: 3_917 }).expect(201);
    const key = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === kebap).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Kebap', lines: [{ productId: et, quantity: 1, unitId: adet }],
      groups: [{ name: 'Ek', required: false, options: [{ name: 'Çift et', lines: [{ productId: et, quantity: 1, unitId: adet }] }] }] }).expect(201);

    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(deviceToken, seller.membershipId, '1357');
    ownSession = await login(deviceToken, viewer.membershipId, '8642');
    const cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;

    // İkramlı ve ödenmiş adisyon.
    const first = await sale(S(), true);
    treated = first.tk;
    treatResult = first.result;
    const closed = await cmd(S(), treated, { type: 'PAY', paymentMethodId: cash, mode: 'FULL', amount: treated.total });
    paid = closed.ticket.id;
    expect(closed.ticket.status).toBe('PAID');

    // Personel tüketimi: cüzdan hareketi kaynak kayıttır.
    await db.query(
      `INSERT INTO pos_staff_point_txs (id, account_id, business_id, branch_id, membership_id, staff_name, kind, points, items, by_name)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'Sena Satış', 'SPEND', -10, $5::jsonb, 'Sena Satış')`,
      [A.accountId, A.businessId, A.branchId, seller.membershipId, JSON.stringify([{ menuItemId: kebap, name: 'Kebap', quantity: 1, points: 10, amount: 30_000, listValue: 30_000 }])],
    );
    // Teslim edilmiş paket: maliyeti sipariş anında saklanır.
    await db.query(
      `INSERT INTO pos_deliveries (id, account_id, branch_id, ticket_id, client_op_id, channel, courier, status, payment_channel, collected, items, note, timeline, commission_bp, cost, completed_at)
       VALUES (gen_random_uuid(), $1, $2, $3, gen_random_uuid(), 'PHONE', 'OWN', 'DELIVERED', 'CASH', true, '[]', '', '[]', 0, 3917, now())`,
      [A.accountId, A.branchId, paid],
    );
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  const keys = (r: any) => r.columns.map((c: any) => c.key);

  it('ikram raporu: yetkisiz kişide maliyet sütunu, toplamı, kartı, grafiği ve reçete bağı yok; satış bölümü açık', async () => {
    const full = await treats(A);
    expect(keys(full)).toEqual(expect.arrayContaining(['cost', 'coverage']));
    expect(full.totals).toMatchObject({ value: 30_000, cost: 3_917, coverage: '1/1' });
    expect(full.notes).not.toContain(NOTE);
    for (const who of [viewer, stockManager]) expect(await treats(who)).toMatchObject({ totals: full.totals, cards: full.cards, rows: full.rows, notes: full.notes });

    for (const q of [{}, { groupBy: 'staff' }, { groupBy: 'day' }] as Record<string, string>[]) {
      const r = await treats(seller, q);
      expect(keys(r)).toEqual(['label', 'quantity', 'value', 'receipts', 'share']);
      expect(r.totals).toMatchObject({ quantity: 1, value: 30_000 });
      expect(r.rows).toHaveLength(1);
      expect(r.notes).toContain(NOTE);
      expect(secretScan(r)).not.toMatch(/3917|"cost"|coverage|_recipe/);
      expect(r.chart.series).toHaveLength(1);
    }
  });

  it('şubelerin bir bölümünde yetkili olan maliyeti yalnız o şubenin raporunda görür', async () => {
    // Kısmi kişi yalnız kendi şubesine bağlıdır; ikinci şube satış için işletme kapsamından gelir.
    const all = await treats(partial);
    expect(all.branchCount).toBe(2);
    expect(keys(all)).not.toContain('cost');
    expect(all.notes).toContain(NOTE);
    expect((await treats(partial, { branchId: A.branchId })).totals.cost).toBe(3_917);
    expect(keys(await treats(partial, { branchId: secondBranch }))).not.toContain('cost');
  });

  it('CSV, Excel ve arka plan dosyası isteyenin güncel yetkisini kullanır', async () => {
    const csv = async (who: { token: string }) => (await api(who).get('/sales-reports/treats/export').query({ format: 'csv' }).expect(200)).text;
    const xlsx = async (who: { token: string }) => sheet((await binary(api(who).get('/sales-reports/treats/export').query({ format: 'xlsx' })).expect(200)).body as Buffer);
    expect(await csv(A)).toMatch(/Reçete maliyeti[\s\S]*39[.,]17/);
    expect(await xlsx(A)).toMatch(/39\.17/);
    for (const text of [await csv(seller), await xlsx(seller)]) {
      expect(text).toContain('Kebap');
      expect(text).not.toMatch(/39[.,]17|Maliyeti bilinen kalem/);
    }

    const files = app.get(ReportFilesService);
    files.autoStart = false;
    const file = async (who: { token: string }, change?: () => Promise<unknown>) => {
      const id = (await api(who).post('/report-files').send({ slug: 'treats', format: 'csv', params: {} }).expect(201)).body.id;
      await change?.();
      expect(await files.process(A.accountId, id)).toBe(true);
      return (await binary(api(who).get(`/report-files/${id}/download`)).expect(200)).body.toString('utf8') as string;
    };
    expect(await file(viewer)).toMatch(/39[.,]17/);
    expect(await file(seller)).not.toMatch(/39[.,]17|Maliyeti bilinen kalem/);
    // İstekten sonra yetkisi kalkan kişinin dosyasında maliyet olmaz.
    const drop = () => db.query(`DELETE FROM role_permissions WHERE permission = 'STOCK_MANAGE' AND role_id = (SELECT id FROM roles WHERE account_id = $1 AND name = 'Stok yöneten')`, [A.accountId]);
    expect(await file(stockManager, drop)).not.toMatch(/39[.,]17|Maliyeti bilinen kalem/);
  });

  it('personel tüketimi: yetkisiz kişide maliyet boş, dosyada maliyet sütunu yok', async () => {
    const get = async (who: { token: string }, q: object = {}) => (await api(who).get('/pos-admin/reports/staff-consumption').query({ businessId: A.businessId, ...q }).expect(200));
    expect((await get(A)).body).toMatchObject({ costAvailable: true, note: null, totals: { cost: 3_917, listValue: 30_000 }, rows: [{ cost: 3_917 }], detail: [{ cost: 3_917 }] });
    expect((await get(viewer)).body.totals.cost).toBe(3_917);
    for (const groupBy of ['STAFF', 'ITEM', 'DAY']) {
      const r = (await get(seller, { groupBy })).body;
      expect(r).toMatchObject({ costAvailable: false, note: NOTE, totals: { cost: null, listValue: 30_000 }, rows: [{ cost: null, costIncomplete: false }], detail: [{ cost: null }] });
    }
    expect((await get(partial)).body.totals.cost).toBeNull();
    expect((await get(partial, { branchId: A.branchId })).body.totals.cost).toBe(3_917);
    expect((await get(A, { format: 'csv' })).text).toMatch(/Maliyet \(TL\)/);
    const csv = (await get(seller, { format: 'csv' })).text;
    expect(csv).toContain('Liste değeri');
    expect(csv).not.toContain('Maliyet');
  });

  it('saklanan ikram maliyeti: komut yanıtı, adisyon geçmişi, fiş, işlem günlüğü ve kasa raporu', async () => {
    // Satışçının kendi ikram yanıtında maliyet yok, kayıtta var.
    expect(treatResult).toMatchObject({ name: 'Kebap', quantity: 1 });
    expect(treatResult).not.toHaveProperty('cost');
    const stored = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'TREAT'`, [paid])).rows[0].payload;
    expect(stored.cost).toBe(3_917);

    const views: [string, (who: Person | SignedUp) => Promise<any>][] = [
      ['adisyon geçmişi', async (who) => (await api(who).get(`/pos-admin/tickets/${paid}`).expect(200)).body.events.find((e: any) => e.type === 'TREAT').payload],
      ['işlem günlüğü', async (who) => {
        const e = (await api(who).get('/pos/ops/log').query({ businessId: A.businessId }).expect(200)).body.events.find((x: any) => x.type === 'TREAT');
        expect('cost' in e).toBe('cost' in e.detail);
        expect('costNote' in e).toBe('cost' in e.detail);
        return e.detail;
      }],
    ];
    for (const [, view] of views) {
      expect(await view(A)).toMatchObject({ cost: 3_917 });
      expect(await view(viewer)).toMatchObject({ cost: 3_917 });
      const hidden = await view(seller);
      expect(hidden).toMatchObject({ name: 'Kebap', reason: 'İşletme ikramı' });
      expect(hidden).not.toHaveProperty('cost');
    }
    const receipt = async (s: string) => (await terminal(deviceToken, s).get(`/pos/receipts/${paid}`).expect(200)).body;
    expect(secretScan(await receipt(ownSession))).toContain('3917');
    expect(secretScan(await receipt(session))).not.toContain('3917');

    const operation = (r: any) => r.operations.find((o: any) => o.type === 'TREAT');
    const drawer = async (who: { token: string }) => operation((await api(who).get(`/pos-admin/drawers/${A.branchId}`).expect(200)).body.stats);
    expect(await drawer(A)).toMatchObject({ total: 30_000, cost: 3_917 });
    expect(await drawer(seller)).toMatchObject({ total: 30_000, cost: null });
    const x = async (s: string) => operation((await terminal(deviceToken, s).get('/pos/reports/x').query({ scope: 'branch' }).expect(200)).body);
    expect((await x(ownSession)).cost).toBe(3_917);
    expect((await x(session)).cost).toBeNull();
  });

  it('ikramı kaldırma yanıtı ve geçmişi de eski maliyeti yetkisize göstermez', async () => {
    const { tk } = await sale(S(), true);
    const line = tk.lines.find((l: any) => l.treat);
    const r = await cmd(S(), tk, { type: 'UNTREAT', lineId: line.id });
    expect(r.result.from).toMatchObject({ reason: 'İşletme ikramı' });
    expect(r.result.from).not.toHaveProperty('cost');
    const from = async (who: { token: string }) => (await api(who).get(`/pos-admin/tickets/${tk.id}`).expect(200)).body.events.find((e: any) => e.type === 'UNTREAT').payload.from;
    expect(await from(A)).toMatchObject({ cost: 3_917 });
    expect(await from(seller)).not.toHaveProperty('cost');
  });

  it('katalog, seçim grubu stok bağları ve paket kanal kârı', async () => {
    const item = async (who: { token: string }) => (await api(who).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === kebap);
    for (const who of [A, viewer, partial]) {
      const i = await item(who);
      expect(i.recipe).toMatchObject({ name: 'Kebap', cost: 3_917 });
      expect(i.marginBp).toEqual(expect.any(Number));
      expect(i.grossProfit).toEqual(expect.any(Number));
    }
    const hidden = await item(seller);
    expect(hidden).toMatchObject({ price: 30_000, marginBp: null, grossProfit: null, setCost: null, recipe: { name: 'Kebap', cost: null } });
    expect(hidden.branchPrices.every((p: any) => p.marginBp === null)).toBe(true);

    const options = async (who: { token: string }) => (await api(who).get('/pos/option-groups/stock-options').query({ businessId: A.businessId }).expect(200)).body.options;
    expect((await options(A))[0].cost).toEqual(expect.any(Number));
    expect((await options(seller))[0]).toMatchObject({ label: expect.stringContaining('Çift et'), cost: null });

    // Reçete seçeneğine bağlı seçim grubu: bağ görünür, maliyeti yalnız yetkiliye.
    const linked = (await options(A))[0];
    await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ek', options: [{ name: 'Çift et', stockOptionId: linked.id }] }).expect(201);
    const stock = async (who: { token: string }) => (await api(who).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((g: any) => g.name === 'Ek').options[0].stock;
    for (const who of [A, viewer]) expect(await stock(who)).toMatchObject({ label: linked.label, cost: linked.cost });
    expect(await stock(seller)).toEqual({ ...(await stock(A)), cost: null });

    const channel = async (who: { token: string }) => (await api(who).get(`/pos/delivery/${A.branchId}/orders`).expect(200)).body.channels[0];
    expect((await channel(A)).profit).toEqual(expect.any(Number));
    expect(await channel(seller)).toMatchObject({ count: 1, gross: 30_000, profit: null });
    const csv = async (who: { token: string }) => (await binary(api(who).get(`/pos/delivery/${A.branchId}/orders/export`)).expect(200)).body.toString('utf8') as string;
    const profit = String((await channel(A)).profit);
    expect(await csv(A)).toContain(profit);
    expect(await csv(seller)).not.toContain(profit);
  });
});
