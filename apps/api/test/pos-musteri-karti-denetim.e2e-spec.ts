/**
 * Müşteri kartının sınır durumları: tür kaldırılırken gelen kayıt, borcu başka
 * cariye yazılmış adisyonun faturası, ortak üyeliği kullanan iki kart, uygulamada
 * türe özel kampanya ve önceki kasadan alınan kayıtların türü.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp, until } from './pos6-kit';

jest.setTimeout(180_000);
const TAX = '1234567000', OTHER_TAX = '2222222224';

describe('Müşteri kartı denetimi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit;
  const query = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;
  const add = async (phone: string, extra: object = {}) =>
    (await a.post('/customer', { name: 'Denetim ' + phone.slice(-2), kind: 'Bireysel', phone, ...extra })).body.ids[0] as string;
  const type = async (name: string) => (await a.api.post('/pos/customer-types').send({ businessId: a.businessId, name }).expect(201)).body.id as string;
  const link = (id: string, body: object) => a.t.put(`${a.root}/customers/${id}`).send(body).expect(200);
  const card = async (id: string) => (await a.t.get(`${a.root}/customers/${id}`).expect(200)).body;
  const party = async (name: string, extra: object = {}) =>
    (await a.api.post('/finance/parties').send({ businessId: a.businessId, name, isCustomer: true, posAccount: true, ...extra }).expect(201)).body.id as string;
  const open = async (phone: string) => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    return (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: phone })).ticket;
  };
  /** Başka bağlantı `sql` satırlarını tutarken `work` başlatılır, kilide takılınca `during` çalışır. */
  const blocked = async (sql: string, values: unknown[], work: () => Promise<unknown>, during: () => Promise<unknown>) => {
    const other = new Client({ host: db.host, port: db.port, user: db.user, password: db.password as string, database: db.database });
    await other.connect();
    const waiting = async (n: number) => until(() => query('SELECT 1 FROM pg_locks l JOIN pg_database d ON d.oid=l.database WHERE NOT l.granted AND d.datname=current_database()'), (r) => r.length >= n, 1500).catch(() => null);
    try {
      await other.query('BEGIN');
      await other.query(sql, values);
      const first = work().then((r) => r);
      await waiting(1);
      const second = during().then((r) => r);
      await Promise.race([second, waiting(2)]);
      await other.query('COMMIT');
      return await Promise.all([first, second]);
    } finally { await other.end(); }
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kart denetimi');
    for (const m of ['FINANCE', 'LOYALTY']) await a.api.put('/modules/' + m).send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('tür kaldırılırken kaydedilen müşteri kaldırılmış türe bağlı kalmaz', async () => {
    const id = await add('05330000001'), vip = await type('Yarış türü');
    const [saved, removed] = await blocked('SELECT 1 FROM pos_customers WHERE id=$1 FOR UPDATE', [id],
      () => a.t.put(`${a.root}/customers/${id}`).send({ typeId: vip }), () => a.api.delete('/pos/customer-types/' + vip)) as { status: number }[];
    expect([saved.status, removed.status]).toEqual([200, 200]);
    expect(await query('SELECT type_id, kind FROM pos_customers WHERE id=$1', [id])).toEqual([{ type_id: null, kind: 'Yarış türü' }]);
  });

  it('borcu başka cariye yazılmış adisyonda alıcı o caridir', async () => {
    await a.api.put('/pos/ops/policy').send({ businessId: a.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'],
      allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const method = (await a.api.post('/pos/payment-methods').send({ businessId: a.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    const phone = '05330000002';
    const kendi = await party('Kartın carisi', { taxId: TAX }), baska = await party('Borçlu cari', { taxId: OTHER_TAX }), vergisiz = await party('Vergisiz cari');
    await query('UPDATE ledger_parties SET allow_negative=true WHERE id = ANY($1)', [[kendi, baska, vergisiz]]);
    await link(await add(phone), { tax: { taxId: TAX, title: 'Kart Unvanı', address: 'Kart adresi' }, partyId: kendi });
    const buyer = async (partyId?: string) => {
      const t = await open(phone);
      if (partyId) await a.kit.cmd(a.t, t, { type: 'PAY', paymentMethodId: method, partyId });
      return { id: t.id as string, buyer: (await a.t.get('/pos/terminal/fiscal/' + t.id).expect(200)).body.buyer };
    };
    expect((await buyer()).buyer).toMatchObject({ source: 'CUSTOMER', taxId: TAX, title: 'Kart Unvanı' });
    expect((await buyer(kendi)).buyer).toMatchObject({ source: 'CUSTOMER', taxId: TAX, address: 'Kart adresi' });
    const owed = await buyer(baska);
    expect(owed.buyer).toMatchObject({ source: 'PARTY', taxId: OTHER_TAX, title: 'Borçlu cari' });
    expect((await buyer(vergisiz)).buyer).toBeNull();
    // Fatura karttaki alıcıya kesilemez, önerilen alıcıya kesilir.
    const url = '/pos/terminal/fiscal/document/' + owed.id;
    await a.t.post(url).send({ kind: 'ARCHIVE', taxId: TAX, title: 'Kart Unvanı' }).expect(409);
    await a.t.post(url).send({ kind: 'ARCHIVE', taxId: owed.buyer.taxId, title: owed.buyer.title }).expect(201);
    // Karttan gelen cari, ödemesi cariye yazılmayan paket siparişinin faturasını kilitlemez.
    const order = (await a.post('/orders', a.order({ customerId: (await a.post('/customers', { query: phone })).body[0].id }))).body;
    for (const step of ['approve', 'prepared', 'deliver']) await a.act(order.id, step, step === 'approve' ? { minutes: 15 } : {});
    await a.t.post('/pos/terminal/fiscal/document/' + order.ticketId).send({ kind: 'ARCHIVE', taxId: OTHER_TAX, title: 'Başka alıcı' }).expect(201);
  });

  it('ortak üyelikte her adisyon tek kartta sayılır', async () => {
    const sahibi = await add('05330000010'), esi = await add('05330000011');
    const uye = (await a.api.post('/loyalty/members').send({ businessId: a.businessId, name: 'Ortak üye', phone: '05330000010', consent: true }).expect(201)).body;
    // Tek kart üyeye bağlıyken kart koduyla açılan adisyon onundur.
    await open(uye.code);
    expect((await card(sahibi)).history.count).toBe(1);
    // Üyenin telefonu sahibinin kartında: eş bağlansa da kasadaki adisyonlar sahibinindir.
    await link(esi, { memberId: uye.id });
    await open('05330000010');
    await open('05330000011');
    // Paket siparişi puanı ortak üyeye yazar ama siparişi veren kartta görünür.
    await a.post('/orders', a.order({ customerId: esi }));
    expect((await card(sahibi)).history.count).toBe(2);
    expect((await card(esi)).history.count).toBe(2);
  });

  it('türe özel kampanya uygulamada herkese duyurulmaz', async () => {
    const vip = await type('Uygulama türü');
    const save = (name: string, customerTypeIds: string[]) => a.api.post('/pos/ops/promotions').send({ businessId: a.businessId, name, effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', active: true, applyMode: 'MANUAL', customerTypeIds }).expect(201);
    await save('Herkese', []);
    await save('Yalnız tür', [vip]);
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    const { appToken } = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    const home = (await request(app.getHttpServer()).get('/mobile-app/home').set({ 'x-app-token': appToken }).expect(200)).body;
    expect(home.campaigns.map((c: { name: string }) => c.name)).toEqual(['Herkese']);
  });

  it('önceki kasadan alınan kayıt tanımlı türe bağlanır, tanımsız tip metin kalır', async () => {
    const toptan = await type('Toptancı');
    const data = { source: 'GOPOS', rows: [{ name: 'Eski Bir', phone: '05330000020', kind: 'TOPTANCI' }, { name: 'Eski İki', phone: '05330000021', kind: 'Mahalle' }] };
    const load = async () => {
      const preview = (await a.save('/legacy/preview', data)).body;
      if (preview.token) await a.save('/legacy/commit', { ...data, token: preview.token });
      return preview;
    };
    expect(await load()).toMatchObject({ newCustomers: 2, issues: [] });
    // Aynı dosya yeniden yüklenince tipin yazılışı ayrı tip sayılmaz.
    expect(await load()).toMatchObject({ newCustomers: 0, duplicates: 2, issues: [] });
    expect(await query("SELECT name, kind, type_id FROM pos_customers WHERE branch_id=$1 AND name LIKE 'Eski %' ORDER BY name COLLATE \"C\"", [a.branchId]))
      .toEqual([{ name: 'Eski Bir', kind: 'Toptancı', type_id: toptan }, { name: 'Eski İki', kind: 'Mahalle', type_id: null }]);
  });

  it('int4 sınırını aşan geçmiş toplanır; ortalama kuruşa yuvarlanır', async () => {
    const id = await add('05330000030'), tickets: string[] = [];
    for (let i = 0; i < 3; i++) tickets.push((await a.post('/orders', a.order({ customerId: id }))).body.ticketId);
    await query("UPDATE pos_tickets SET status='PAID', total=2000000000, refunded_total=0, closed_at=now() WHERE id = ANY($1)", [tickets]);
    await query('UPDATE pos_tickets SET refunded_total=1 WHERE id=$1', [tickets[0]]);
    expect((await card(id)).stats).toMatchObject({ orders: 3, total: 5_999_999_999, refunded: 1, average: 2_000_000_000 });
  });

  it('kart ve geçmiş büyük şubede dizinden okunur', async () => {
    const id = await add('05330000040');
    const [{ ref }] = await query("SELECT 'p:' || phone_hash AS ref FROM pos_customers WHERE id=$1", [id]);
    await query('BEGIN');
    try {
      // Şubenin 5.000 adisyonu ve paketi, 500 müşterisi varmış gibi: az satırda her dizin aynı hızdadır, seçim bir şey göstermez.
      await query('SET LOCAL session_replication_role = replica');
      const fill = (table: string, fields: string) => query(`INSERT INTO ${table} SELECT n.* FROM (SELECT to_jsonb(r) AS row FROM ${table} r WHERE branch_id=$1 LIMIT 1) one,
        generate_series(1, 5000) i, jsonb_populate_record(NULL::${table}, one.row || jsonb_build_object('id', gen_random_uuid(), 'client_op_id', gen_random_uuid(), ${fields})) n`, [a.branchId]);
      await fill('pos_tickets', "'number', 100000 + i, 'sale_id', NULL, 'customer_ref', 'p:dolgu' || i % 500");
      await fill('pos_deliveries', "'ticket_id', gen_random_uuid(), 'customer_id', md5((i % 500)::text)::uuid");
      await query('ANALYZE pos_tickets, pos_deliveries');
      const plan = JSON.stringify(await query('EXPLAIN SELECT id FROM pos_tickets WHERE branch_id=$1 AND customer_ref = ANY($2)', [a.branchId, [ref]]))
        + JSON.stringify(await query('EXPLAIN SELECT ticket_id FROM pos_deliveries WHERE branch_id=$1 AND customer_id=$2', [a.branchId, id]));
      expect(plan).toContain('pos_tickets_branch_id_customer_ref_idx');
      expect(plan).toContain('pos_deliveries_branch_id_customer_id_idx');
    } finally { await query('ROLLBACK'); }
  });
});
