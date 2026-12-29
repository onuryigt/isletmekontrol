/**
 * İndirilen CSV ve Excel dosyalarındaki saatler: UTC değil, işletmenin (birden
 * çok şubeli satış dosyasında satırın şubesinin) saatidir. Bütün kayıtlar
 * 27 Aralık 21.30 UTC'ye alınır; İstanbul'da bu an yeni günün 00.30'udur.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

const AT = '2026-12-27T21:30:05Z';
const LOCAL = '2026-12-28 00:30';

describe('indirilen dosyalarda saat', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let berlin: string;
  const api = () => as(app, A.token, A.accountId);
  const range = { from: '2026-12-27', to: '2026-12-28' };

  /** Dosyanın iki biçimi de okunur; UTC damgası ikisinde de bulunmamalı. */
  async function both(path: string, query: object) {
    const csv = (await api().get(path).query({ ...query, format: 'csv' }).expect(200)).text;
    const file = await api().get(path).query({ ...query, format: 'xlsx' }).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const xlsx = Buffer.from(unzipSync(new Uint8Array(file.body as Buffer))['xl/worksheets/sheet1.xml']).toString('utf8');
    for (const text of [csv, xlsx]) {
      expect(text).toContain(LOCAL);
      expect(text).not.toMatch(/2026-12-27[T ]21:30/);
    }
    return { csv, xlsx };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Saat Kafe');
    for (const m of ['POS', 'LOYALTY', 'STOCK', 'AI']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    berlin = (await api().post('/branches').send({ businessId: A.businessId, name: 'Berlin' }).expect(201)).body.id;
    await db.query(`UPDATE branches SET timezone = 'Europe/Berlin' WHERE id = $1`, [berlin]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ödeme ve ödenmez dosyalarında her satır kendi şubesinin saatiyle yazılır', async () => {
    for (const [branchId, no] of [[A.branchId, 1], [berlin, 2]] as const) {
      const ticket = randomUUID();
      await db.query(`INSERT INTO pos_tickets (id,account_id,business_id,branch_id,number,status,business_date,opened_by_name,updated_at,closed_at,total)
        VALUES ($1,$2,$3,$4,$5,'PAID','2026-12-27','Görevli',$6,$6,500)`, [ticket, A.accountId, A.businessId, branchId, no, AT]);
      for (const kind of ['LOYALTY', 'UNPAID']) {
        await db.query(`INSERT INTO pos_ticket_payments (id,account_id,ticket_id,name,kind,amount,status,taken_by_name,created_at)
          VALUES ($1,$2,$3,'Deneme',$4,100,'SUCCESS','Görevli',$5)`, [randomUUID(), A.accountId, ticket, kind, AT]);
      }
    }
    for (const report of ['payments', 'unpaid', 'mismatch-count']) {
      const { csv, xlsx } = await both(`/pos-admin/reports/${report}`, { ...range, businessId: A.businessId });
      for (const text of [csv, xlsx]) expect(text).toContain('2026-12-27 22:30');
      expect(csv.split('\r\n').find((l) => l.includes(LOCAL))).not.toContain('Berlin');
    }
  });

  it('sadakat kartı ve hareket dosyaları işletme saatini yazar', async () => {
    const member = randomUUID();
    await db.query(`INSERT INTO loyalty_members (id,account_id,business_id,code,name,phone,consent_at,created_by_name,created_at,last_visit_at,updated_at)
      VALUES ($1,$2,$3,'00000099','Kart sahibi','000000000099',$4,'Görevli',$4,$4,$4)`, [member, A.accountId, A.businessId, AT]);
    await db.query(`INSERT INTO loyalty_transactions (id,account_id,business_id,member_id,branch_id,kind,points,amount,created_by_name,created_at)
      VALUES ($1,$2,$3,$4,$5,'EARN',10,100,'Görevli',$6)`, [randomUUID(), A.accountId, A.businessId, member, A.branchId, AT]);
    for (const view of ['cards', 'history']) await both('/pos-admin/loyalty/records/export', { businessId: A.businessId, view });
  });

  it('işlem geçmişi, asistan kredisi ve asistan işlemleri işletme saatini yazar', async () => {
    await db.query(`UPDATE audit_logs SET created_at = $2 WHERE account_id = $1`, [A.accountId, AT]);
    await both('/audit-trail/export', { action: 'branch.' });
    await db.query(`INSERT INTO ai_credit_entries (id,account_id,kind,amount,period,created_at) VALUES ($1,$2,'MONTHLY_GRANT',10,'2026-12',$3)`, [randomUUID(), A.accountId, AT]);
    await both('/ai/usage/export', range);
    await db.query(`INSERT INTO ai_write_actions (id,account_id,membership_id,source,tool,kind,status,summary,payload,created_at)
      SELECT $1,$2,id,'ASSISTANT','x','PARTY_CREATE','REJECTED','Deneme','{}',$3 FROM memberships WHERE account_id=$2 LIMIT 1`, [randomUUID(), A.accountId, AT]);
    await both('/ai/write-actions/export', { all: 'true' });
  });

  it('stok hareketinin kayıt zamanı şubenin saatidir; ürün talebinin günü yeni gündür', async () => {
    const units = (await api().get('/stock/units').expect(200)).body;
    const unitId = (units.items ?? units).find((u: { abbreviation: string }) => u.abbreviation === 'kg').id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const productId = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId, type: 'RAW', requestable: true }).expect(201)).body.id;
    const depots = (await api().get('/stock/warehouses').expect(200)).body;
    const list = depots.items ?? depots;
    const warehouseId = list.find((w: { branchId: string }) => w.branchId === A.branchId).id;
    await api().post('/stock/entries').send({ warehouseId, entryDate: '2026-12-27', lines: [{ productId, unitId, quantity: 2, unitPrice: 100 }] }).expect(201);
    await db.query(`UPDATE stock_movements SET created_at = $2, business_date = '2026-12-27' WHERE account_id = $1`, [A.accountId, AT]);
    await both('/stock/movements/export', range);

    // 00.30'da açılan talep yeni günün talebidir: listede de dosyada da o günde görünür.
    const from = list.find((w: { branchId: string }) => w.branchId === berlin).id;
    await api().post('/stock/product-requests').send({ warehouseId, supplyWarehouseId: from, lines: [{ productId, quantity: 1, unitId }] }).expect(201);
    await db.query(`UPDATE stock_product_requests SET created_at = $2 WHERE account_id = $1`, [A.accountId, AT]);
    const on = async (day: string) => (await api().get('/stock/product-requests/export').query({ from: day, to: day, format: 'csv' }).expect(200)).text;
    expect((await on('2026-12-28')).split('\r\n')[1]).toMatch(/^2026-12-28;/);
    expect((await on('2026-12-27')).trim().split('\r\n')).toHaveLength(1);
  });
});
