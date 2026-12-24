/**
 * İş günü ve para birimi kuralı bütün okuma yollarında aynıdır: geçmiş aktarımı
 * bağlantının kaydettiği gün sınırıyla çekilir, sadakat raporu işletmenin
 * saatindeki günü, dış özet satışın saklanan birimini kullanır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { zonedInstant } from '../src/common/clock';
import { PosSyncService } from '../src/pos-hub/pos-sync.service';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';
import { istDayAgo } from './saat-kit';

jest.setTimeout(240_000);
const TZ = 'Europe/Istanbul';
const NAMES = ['pos.get-orders-by-date', 'paymenttype.getall', 'tax.get-all'];

describe('gün sınırı ve birim bütün kaynaklarda aynı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let sync: PosSyncService;
  const api = () => as(app, A.token, A.accountId);
  const utc = (at: Date) => at.toISOString().slice(0, 23).replace('T', ' ');
  const insert = async (table: string, row: Record<string, unknown>) => {
    const full = { id: randomUUID(), account_id: A.accountId, ...row };
    const keys = Object.keys(full);
    const marks = keys.map((_, i) => '$' + (i + 1));
    await db.query('INSERT INTO ' + table + ' (' + keys.join(', ') + ') VALUES (' + marks.join(', ') + ')', Object.values(full));
    return full.id;
  };

  beforeAll(async () => {
    app = await createTestApp();
    sync = app.get(PosSyncService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınır Lokantası');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    for (const m of ['SALES', 'POS_HUB', 'POS', 'LOYALTY', 'API_ACCESS']) await api().put('/modules/' + m).send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('geçmiş satış aktarımı', () => {
    const D = istDayAgo(3);
    const asked: { startDate: string; endDate: string }[] = [];
    let saved: PosSyncService['fetchImpl'];
    let store = '';

    beforeAll(async () => {
      saved = sync.fetchImpl;
      await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [A.branchId]);
      sync.fetchImpl = (async (_url: unknown, opts?: RequestInit) => {
        const { startDate, endDate } = JSON.parse(String(opts?.body))[0].parameters;
        asked.push({ startDate, endDate });
        return Response.json({
          success: true,
          storeGoId: store,
          results: {
            [NAMES[0]]: [{
              id: 1, closedAt: new Date(Date.parse(endDate) - 3600_000).toISOString(), status: 'PAID', total: '10.00',
              items: [{ name: 'Çay', quantity: 1, unitPrice: 10, total: 10, taxId: 1 }],
              payments: [{ paymentTypeId: 2, amount: 10 }],
            }],
            [NAMES[1]]: [{ id: 2, name: 'Nakit' }],
            [NAMES[2]]: [{ id: 1, name: 'KDV10', ratePercent: 10 }],
          },
        });
      }) as PosSyncService['fetchImpl'];
    });
    afterAll(async () => {
      sync.fetchImpl = saved;
      await db.query('UPDATE branches SET day_cutoff_hour = NULL WHERE id = $1', [A.branchId]);
    });
    const connect = async (storeGoId: string) => {
      store = storeGoId;
      const r = await api().post('/pos-hub/connections').send({
        businessId: A.businessId, branchId: A.branchId, adapter: 'GOPOS', name: storeGoId,
        config: { storeGoId, startDate: D, endDate: D }, secret: { apiKey: 'synthetic-gopos-token' },
      }).expect(201);
      return r.body.id as string;
    };

    it('gün 04:00 dönen şubede yeni aktarım 04:00-04:00 aralığını çeker; fiş o güne yazılır', async () => {
      const id = await connect('magaza-A');
      expect(await sync.syncSource(A.accountId, id)).toMatchObject({ status: 'OK', created: 1 });
      expect(asked.at(-1)).toEqual({ startDate: zonedInstant(D, 240, TZ).toISOString(), endDate: zonedInstant(D, 1440 + 240, TZ).toISOString() });
      expect((await db.query('SELECT business_date::text d FROM sales WHERE source_id = $1', [id])).rows).toEqual([{ d: D }]);
    });

    it('eski kuralla başlamış aktarım yarıda kalmaz, başladığı sınırla biter', async () => {
      const id = await connect('magaza-B');
      // Önceki sürüm kesim saatini saymıyordu: kayıtlı sınır gece yarısı.
      await db.query('UPDATE sales_sources SET sync_state = $2 WHERE id = $1', [id, JSON.stringify({ adapter: { timeZone: TZ, dayShift: 0 } })]);
      expect(await sync.syncSource(A.accountId, id)).toMatchObject({ status: 'OK', created: 1 });
      expect(asked.at(-1)).toEqual({ startDate: zonedInstant(D, 0, TZ).toISOString(), endDate: zonedInstant(D, 1440, TZ).toISOString() });
    });
  });

  it('sadakat raporu ve hareketleri işletmenin saatindeki günü kullanır', async () => {
    const NY = 'America/New_York';
    await db.query('UPDATE businesses SET timezone = $2 WHERE id = $1', [A.businessId, NY]);
    try {
      const now = utc(new Date());
      const member = await insert('loyalty_members', { business_id: A.businessId, code: 'SINIR1', name: 'Gece Üyesi', consent_at: now, created_by_name: 'x', updated_at: now });
      const D = '2025-07-10';
      // New York 21:00: İstanbul'da ertesi gün 04:00.
      const visits: [Date, number][] = [[zonedInstant(D, 21 * 60, NY), 100], [zonedInstant('2025-07-09', 21 * 60, NY), 900]];
      for (const [at, amount] of visits)
        await insert('loyalty_transactions', { business_id: A.businessId, branch_id: A.branchId, member_id: member, kind: 'EARN', points: 1, amount, created_by_name: 'x', created_at: utc(at) });
      const q = { businessId: A.businessId, from: D, to: D };
      const report = (await api().get('/loyalty/report').query(q).expect(200)).body;
      expect(report).toMatchObject({ visits: 1, memberSpend: 100, daily: [{ day: D, visits: 1 }] });
      expect((await api().get('/loyalty/transactions').query(q).expect(200)).body.items.map((x: { amount: number }) => x.amount)).toEqual([100]);
    } finally {
      await db.query('UPDATE businesses SET timezone = $2 WHERE id = $1', [A.businessId, TZ]);
    }
  });

  it('dış özet satışın saklanan birimini yazar; satış yoksa işletme ayarını', async () => {
    const key = (await api().post('/open-api/branches/' + A.branchId + '/keys').send({ name: 'Rapor', scopes: ['sales:read'], expiresInDays: 30 }).expect(201)).body.key;
    const read = async () => (await request(app.getHttpServer()).get('/external/v1/summary').set('Authorization', 'Bearer ' + key).expect(200)).body;
    await db.query("UPDATE businesses SET currency = 'EUR' WHERE id = $1", [A.businessId]);
    expect(await read()).toMatchObject({ currency: 'EUR', revenue: 0 });
    const now = utc(new Date());
    const source = await insert('sales_sources', { business_id: A.businessId, branch_id: A.branchId, name: 'Satış ekranı', kind: 'POS', updated_at: now });
    const sale = (currency: string, total: number) => insert('sales', { business_id: A.businessId, branch_id: A.branchId, source_id: source, external_id: randomUUID(), sold_at: now, total, currency, updated_at: now });
    await sale('TRY', 5000);
    expect(await read()).toMatchObject({ currency: 'TRY', revenue: 5000 });
    // Gün içinde birim değişmişse toplam tek birimle etiketlenmez.
    await sale('EUR', 700);
    expect(await read()).toMatchObject({ currency: null, revenue: null, currencies: ['EUR', 'TRY'] });
  });
});
