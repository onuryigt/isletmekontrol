/**
 * Gün, sunucunun (UTC) günü değildir. İstanbul'da 00:00-03:00 arası UTC'de hâlâ
 * dündür: bu saatlerdeki satış, alış, izin ve rapor şubenin kendi gününe düşmelidir.
 * Uygulamanın saati dün 01:30 İstanbul'a sabitlenir (UTC'de önceki gün 22:30).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import type { Access } from '../src/access/access';
import { AccessService } from '../src/access/access.service';
import { PrismaService } from '../src/db/prisma.service';
import { MobileExtrasService } from '../src/mobile-app/mobile-extras.service';
import { mobileFigures } from '../src/report-delivery/mobile-digest';
import { StockSalesService } from '../src/stock/stock-sales.service';
import type { BackfillDto } from '../src/stock/stock2.dto';
import { ChequesService } from '../src/treasury/cheques.service';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { during, istAt, istDayAgo } from './saat-kit';

jest.setTimeout(240_000);

describe('gün şubenin saatine göre döner', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let access: Access;
  let newYork: string;
  let v1Key: string;
  let saleKey: string;
  let staff: { membershipId: string; token: string };
  /** Dün 01:30 İstanbul; o anın İstanbul günü D, UTC günü ve New York günü D'den bir önce. */
  const NOW = istAt(1, 1.5);
  const D = istDayAgo(1);
  const BEFORE = istDayAgo(2);
  const AFTER = istDayAgo(0);
  const api = (token = A.token) => as(app, token, A.accountId);
  const http = () => request(app.getHttpServer());
  const v1 = (path: string, q: object) => http().get(`/v1${path}`).set('Authorization', `Bearer ${v1Key}`).query(q);
  const cutoff = (hour: number | null) => db.query('UPDATE branches SET day_cutoff_hour = $2 WHERE id = $1', [A.branchId, hour]);
  const insert = (table: string, row: Record<string, unknown>) => {
    const full = { id: randomUUID(), account_id: A.accountId, ...row };
    const keys = Object.keys(full);
    return db.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(full)).then(() => full.id);
  };
  const utc = (at: Date) => at.toISOString().slice(0, 23).replace('T', ' ');

  beforeAll(async () => {
    expect(NOW.toISOString().slice(0, 10)).toBe(BEFORE);
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Gece Lokantası');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    for (const m of ['SALES', 'POS_HUB', 'STOCK', 'FINANCE', 'API_ACCESS', 'PURCHASING', 'TREASURY', 'POS', 'LOYALTY']) await api().put(`/modules/${m}`).send({ enabled: true });
    newYork = (await api().post('/branches').send({ businessId: A.businessId, name: 'New York' }).expect(201)).body.id;
    await db.query("UPDATE branches SET timezone = 'America/New_York' WHERE id = $1", [newYork]);
    await cutoff(0);
    const src = await api().post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    saleKey = (await api().post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
    v1Key = (await api().post('/api-access/keys').send({ name: 'Muhasebe', scope: 'READ' }).expect(201)).body.key;
    const role = (await api().get('/roles').expect(200)).body.find((r: { name: string }) => r.name === 'Personel').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('gun'), roleId: role, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await http().post('/invitations/accept').send({ token: inv.body.token, fullName: 'Gece Personeli', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    staff = { membershipId: acc.body.membershipId, token: acc.body.accessToken };
    await http().post('/integrations/sales').set('Authorization', `Bearer ${saleKey}`).send({
      sales: [
        // Satırı ve ödemesi toplamı tutmayan fişler: uyuşmazlık listesi de aynı günü kullanır.
        { externalId: 'aksam', receiptNo: 'GUN-1', soldAt: istAt(2, 20).toISOString(), total: 100, payments: [{ method: 'CASH', amount: 50 }] },
        { externalId: 'gece', receiptNo: 'GUN-2', soldAt: istAt(1, 1).toISOString(), total: 200, payments: [{ method: 'CASH', amount: 50 }] },
        { externalId: 'ogle', receiptNo: 'GUN-3', soldAt: istAt(1, 13).toISOString(), total: 300, payments: [{ method: 'CASH', amount: 50 }] },
      ],
    }).expect(200);
    const loaded = await app.get(AccessService).load(A.userId, A.accountId);
    access = ((loaded as any).access ?? loaded) as Access;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe("veri API'si", () => {
    const receipts = async (day: string) => (await v1('/sales/receipts', { from: day, to: day }).expect(200)).body.items.map((r: { receiptNo: string }) => r.receiptNo);

    it('gece 01:00 fişi İstanbul gününde listelenir; özetle aynı fişler', async () => {
      expect(await receipts(D)).toEqual(['GUN-2', 'GUN-3']);
      expect(await receipts(BEFORE)).toEqual(['GUN-1']);
      const sum = (await v1('/sales/summary', { from: D, to: D }).expect(200)).body;
      expect(sum.items).toEqual([expect.objectContaining({ businessDate: D, receipts: 2, grossTotal: 500 })]);
    });

    it('gün 04:00 dönen şubede gece fişi önceki iş günündedir', async () => {
      const id = (await db.query("SELECT id FROM sales WHERE account_id = $1 AND external_id = 'gece'", [A.accountId])).rows[0].id;
      await db.query('UPDATE sales SET business_date = $2 WHERE id = $1', [id, BEFORE]);
      try {
        expect(await receipts(BEFORE)).toEqual(['GUN-1', 'GUN-2']);
        expect(await receipts(D)).toEqual(['GUN-3']);
      } finally {
        await db.query('UPDATE sales SET business_date = $2 WHERE id = $1', [id, D]);
      }
    });

    it('sayfalama gün süzgeciyle fiş atlamaz', async () => {
      const first = (await v1('/sales/receipts', { from: BEFORE, to: D, limit: 2 }).expect(200)).body;
      const rest = (await v1('/sales/receipts', { from: BEFORE, to: D, limit: 2, cursor: first.nextCursor }).expect(200)).body;
      expect([...first.items, ...rest.items].map((r: { receiptNo: string }) => r.receiptNo)).toEqual(['GUN-1', 'GUN-2', 'GUN-3']);
      expect(rest.nextCursor).toBeNull();
    });

    it('vardiya ve giriş kaydı her şubenin kendi saatindeki güne yazılır', async () => {
      const shift = (branch: string, at: Date) => insert('shifts', { branch_id: branch, membership_id: staff.membershipId, starts_at: utc(at), ends_at: utc(new Date(at.getTime() + 4 * 3600_000)), created_by_id: A.userId, updated_at: utc(NOW) });
      const clock = (branch: string, at: Date) => insert('attendance_records', { branch_id: branch, membership_id: staff.membershipId, clock_in_at: utc(at), clock_out_at: utc(new Date(at.getTime() + 3600_000)), updated_at: utc(NOW) });
      const ids = {
        shiftIst: await shift(A.branchId, istAt(1, 1)), shiftNy: await shift(newYork, istAt(1, 1)),
        clockIst: await clock(A.branchId, istAt(1, 1)), clockNy: await clock(newYork, istAt(1, 1)),
      };
      const list = async (path: string, day: string) => (await v1(path, { from: day, to: day }).expect(200)).body.items.map((x: { id: string }) => x.id);
      // Aynı an: İstanbul'da D, New York'ta önceki gün.
      expect(await list('/shifts', D)).toEqual([ids.shiftIst]);
      expect(await list('/shifts', BEFORE)).toEqual([ids.shiftNy]);
      expect(await list('/attendance', D)).toEqual([ids.clockIst]);
      expect(await list('/attendance', BEFORE)).toEqual([ids.clockNy]);
      await db.query('DELETE FROM shifts WHERE account_id = $1', [A.accountId]);
      await db.query('DELETE FROM attendance_records WHERE account_id = $1', [A.accountId]);
    });
  });

  describe('gün sonu (Z) raporu', () => {
    const push = (businessDate: string) => http().post('/integrations/sales/z-reports').set('Authorization', `Bearer ${saleKey}`).send({ zReports: [{ businessDate, zNo: '1', total: 10 }] });

    it('kasa bugünün raporunu gece de gönderir, yarınınki geri çevrilir', async () => {
      await during(NOW, async () => {
        await push(D).expect(200);
        expect((await push(AFTER).expect(400)).body.code).toBe('BAD_DATE');
      });
      // Öğleden sonra UTC günü de aynıdır; yarın yine kabul edilmez.
      await during(istAt(1, 15), async () => {
        await push(AFTER).expect(400);
        await push(D).expect(200);
      });
      // Kasanın saati birkaç dakika ileride olabilir.
      await during(istAt(1, 23.95), async () => { await push(AFTER).expect(200); });
    });

    it('elle girişte de yarının tarihi geri çevrilir', async () => {
      const save = (businessDate: string) => api().post('/pos-hub/day-closes').send({ branchId: A.branchId, businessDate, total: 10 });
      await during(istAt(1, 15), async () => {
        const r = await save(AFTER);
        expect(r.status).toBe(400);
        expect((await save(D)).status).toBeLessThan(300);
      });
    });

    it('uyuşmayan fişler satışın iş gününe göre süzülür', async () => {
      const flagged = async (day: string) => (await api().get('/pos-hub/flagged').query({ from: day, to: day }).expect(200)).body.items.map((r: { receiptNo: string }) => r.receiptNo).sort();
      expect(await flagged(D)).toEqual(['GUN-2', 'GUN-3']);
      await db.query("UPDATE sales SET business_date = $2 WHERE account_id = $1 AND external_id = 'gece'", [A.accountId, BEFORE]);
      expect(await flagged(BEFORE)).toEqual(['GUN-1', 'GUN-2']);
      await db.query("UPDATE sales SET business_date = $2 WHERE account_id = $1 AND external_id = 'gece'", [A.accountId, D]);
    });
  });

  it('stok düşümünü tarihsiz yeniden çalıştırmak süren iş gününü alır', async () => {
    await db.query('INSERT INTO stock_settings (id, account_id, business_id, sale_deduction, updated_at) VALUES (gen_random_uuid(), $1, $2, true, now()) ON CONFLICT (business_id) DO UPDATE SET sale_deduction = true', [A.accountId, A.businessId]);
    const run = () => during(NOW, () => app.get(StockSalesService).backfill(access, { businessId: A.businessId, branchId: A.branchId, dryRun: true } as BackfillDto));
    expect(await run()).toMatchObject({ from: D, to: D, saleCount: 2 });
    await cutoff(4);
    try {
      expect(await run()).toMatchObject({ from: BEFORE, to: BEFORE });
    } finally {
      await cutoff(0);
    }
  });

  it('geciken sipariş her şubenin kendi gününe göre sayılır', async () => {
    const supplier = await insert('ledger_parties', { business_id: A.businessId, name: 'Gece Tedarik', is_supplier: true, created_by_name: 'x', updated_at: utc(NOW) });
    const order = async (branch: string, number: number) => {
      const warehouse = await insert('stock_warehouses', { business_id: A.businessId, branch_id: branch, name: `Depo ${number}`, updated_at: utc(NOW) });
      return insert('purchase_orders', { business_id: A.businessId, branch_id: branch, warehouse_id: warehouse, number, supplier_id: supplier, status: 'SENT', approved_at: utc(istAt(3, 12)), order_date: BEFORE, expected_date: BEFORE, created_by_name: 'x', updated_at: utc(NOW) });
    };
    const ist = await order(A.branchId, 9001);
    await order(newYork, 9002);
    await during(NOW, async () => {
      // İstanbul'da beklenen gün geçti; New York'ta o gün sürüyor.
      const late = (await api().get('/purchasing/orders').query({ status: 'OVERDUE' }).expect(200)).body;
      expect(late.items.map((o: { id: string }) => o.id)).toEqual([ist]);
      expect(late.counts.overdue).toBe(1);
    });
  });

  it('muhasebe aktarımı ayarı şubenin bugününden başlar', async () => {
    const url = `/pos/accounting/${A.branchId}`;
    await during(NOW, async () => {
      expect((await api().get(url).expect(200)).body.settings.transferFrom).toBe(D);
      expect((await api().get(`/pos/accounting/${newYork}`).expect(200)).body.settings.transferFrom).toBe(BEFORE);
    });
  });

  it('şube kâr payı oranı şubenin bugününde değişir', async () => {
    for (const branch of [A.branchId, newYork]) {
      await insert('branch_royalty_rates', { branch_id: branch, rate_bp: 500, valid_from: '2000-01-01', updated_at: utc(NOW) });
      await insert('branch_royalty_rates', { branch_id: branch, rate_bp: 800, valid_from: D, updated_at: utc(NOW) });
    }
    await during(NOW, async () => {
      const rows = (await api().get('/sales-reports-network/royalty-rates').expect(200)).body;
      const of = (id: string) => (rows.items ?? rows).find((r: { branchId: string }) => r.branchId === id).percent;
      expect(of(A.branchId)).toBe(8);
      expect(of(newYork)).toBe(5);
    });
  });

  it('izin talebinde çakışan vardiya şubenin gününe göre bulunur', async () => {
    const leave = await insert('leave_requests', { membership_id: staff.membershipId, type: 'UNPAID', start_date: AFTER, end_date: AFTER, updated_at: utc(NOW) });
    const conflicts = async (at: Date) => {
      await insert('shifts', { branch_id: A.branchId, membership_id: staff.membershipId, starts_at: utc(at), ends_at: utc(new Date(at.getTime() + 3600_000)), created_by_id: A.userId, updated_at: utc(NOW) });
      const rows = (await api().get('/leaves').expect(200)).body;
      await db.query('DELETE FROM shifts WHERE account_id = $1', [A.accountId]);
      return (rows.items ?? rows).find((r: { id: string }) => r.id === leave).shiftConflicts;
    };
    // İzin günü 01:00-02:00 (UTC'de önceki gün) çakışır; ertesi gece 01:00-02:00 çakışmaz.
    expect(await conflicts(istAt(0, 1))).toBe(1);
    expect(await conflicts(istAt(-1, 1))).toBe(0);
  });

  it('cari ekstresinde gece hareketi doğru güne düşer', async () => {
    const party = await insert('ledger_parties', { business_id: A.businessId, name: 'Gece Müşterisi', is_customer: true, created_by_name: 'x', updated_at: utc(NOW) });
    const entry = (amount: number, at: Date, day: string | null) => insert('pos_account_entries', { business_id: A.businessId, party_id: party, branch_id: A.branchId, kind: 'CHARGE', amount, by_name: 'x', created_at: utc(at), business_date: day });
    await entry(100, istAt(2, 20), BEFORE);
    await entry(200, istAt(1, 1), null);
    // Gün 04:00 dönerken yazılmış: gece 01:30 ama önceki iş günü.
    await entry(400, istAt(1, 1.5), BEFORE);
    const st = async (from: string, to: string) => (await api().get(`/finance/parties/${party}/statement`).query({ from, to }).expect(200)).body;
    const night = await st(D, D);
    const rows = (s: any) => (s.posAccount ?? s.pos).rows.map((r: { date: string; credit: number }) => [r.date, r.credit]);
    expect(rows(night)).toEqual([[D, 200]]);
    expect((night.posAccount ?? night.pos).opening).toBe(500);
    expect(rows(await st(BEFORE, BEFORE))).toEqual([[BEFORE, 100], [BEFORE, 400]]);
  });

  it('fiş araması fişin iş gününü açar', async () => {
    const hits = (await api().get('/search').query({ q: 'GUN-2' }).expect(200)).body;
    const hit = JSON.stringify(hits);
    expect(hit).toContain(`bas=${D}&bit=${D}`);
  });

  it('banka eşlemesi geri alınan çekin olayı şubenin gününe yazılır', async () => {
    const party = await insert('ledger_parties', { business_id: A.businessId, name: 'Çekli', is_customer: true, created_by_name: 'x', updated_at: utc(NOW) });
    const cheque = await insert('cheques', { business_id: A.businessId, branch_id: A.branchId, direction: 'RECEIVED', instrument: 'CHEQUE', status: 'COLLECTED', party_id: party, serial_no: 'G1', amount: 100, issue_date: BEFORE, due_date: BEFORE, created_by_name: 'x', updated_at: utc(NOW) });
    await during(NOW, () => app.get(PrismaService).run(access, (tx) => app.get(ChequesService).undoSettlement(tx, access, cheque, 'yanlış')));
    expect((await db.query('SELECT event_date::text d FROM cheque_events WHERE cheque_id = $1', [cheque])).rows).toEqual([{ d: D }]);
  });

  it('müşteri uygulaması raporu işletmenin gününü kullanır', async () => {
    const member = await insert('loyalty_members', { business_id: A.businessId, code: 'GUN1', name: 'Gece Üyesi', consent_at: utc(NOW), created_by_name: 'x', updated_at: utc(NOW) });
    for (const at of [istAt(1, 1), istAt(0, 1)]) await insert('mobile_ratings', { business_id: A.businessId, branch_id: A.branchId, member_id: member, kind: 'ORDER', ref_id: randomUUID(), stars: 5, created_at: utc(at) });
    const run = (from: string, to: string) => app.get(PrismaService).run({ accountId: A.accountId }, (tx) => mobileFigures(tx, A.businessId!, new Date(from), new Date(to), 'Europe/Istanbul'));
    // 01:00'daki puan o gündedir; ertesi gece 01:00'daki değildir.
    expect((await run(D, AFTER)).ratingAvg).toBe(5);
    expect((await run(BEFORE, D)).ratingAvg).toBeNull();
    const report = await during(NOW, () => app.get(MobileExtrasService).reports(access, { businessId: A.businessId!, days: 7 }));
    expect(report.daily.at(-1)!.day).toBe(D);
    expect(report.current.ratings).toBe(1);
  });

  it('geciken denetim şubenin gününe göre süzülür', async () => {
    await api().put('/modules/INSPECTION').send({ enabled: true });
    const formId = await insert('inspection_forms', { name: 'Kapanış', created_by_id: A.userId, updated_at: utc(NOW) });
    const plan = (branch: string) => insert('inspections', { branch_id: branch, form_id: formId, form_name: 'Kapanış', planned_day: BEFORE, pass_pct: 80, created_by_id: A.userId, updated_at: utc(NOW) });
    const ist = await plan(A.branchId);
    await plan(newYork);
    await during(NOW, async () => {
      const r = (await api().get('/inspections').query({ status: 'OVERDUE' }).expect(200)).body;
      expect(r.items.map((x: { id: string }) => x.id)).toEqual([ist]);
      const all = (await api().get('/inspections').expect(200)).body;
      expect(all.totals).toMatchObject({ count: 2, overdue: 1 });
    });
  });
});
