/**
 * Hazır asistan soruları ve veri araçları (P43): şubeler, ürünler, gelir ve
 * gider, personel, operasyon, veri alanları ve menü önerisi. Her yanıt aynı
 * dönem ve şubelerle açılan panel raporunun uç noktasıyla karşılaştırılır.
 * Saat sabittir (21 Aralık 2026 pazartesi, 15:00); yapay zekâ sağlayıcısı sahtedir.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, secretScan, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { AiConnectionsService } from '../src/ai/connections.service';
import { AiService } from '../src/ai/ai.service';
import { money } from '../src/ai/business-day';
import { FinanceReportsService } from '../src/finance/finance-reports.service';
import { SalesDepthService } from '../src/sales/sales-depth.service';

const NOW = new Date('2026-12-21T15:00:00+03:00');
const DECEMBER = { from: '2026-12-01', to: '2026-12-21' };
const NOVEMBER = { from: '2026-11-01', to: '2026-11-21' };
const LAST_WEEK = { from: '2026-12-14', to: '2026-12-20' };
const SEVEN = { from: '2026-12-15', to: '2026-12-21' };
const TODAY = { from: '2026-12-21', to: '2026-12-21' };

const tl = (minor: number) => money(minor, 'TRY');
const pct = (v: number) => `%${v.toLocaleString('tr-TR')}`;

type Item = [name: string, category: string, quantity: number, total: number];
interface SaleOpts {
  type?: string; status?: string; staff?: string; table?: string; guests?: number; minutes?: number; orderType?: string; channel?: string;
  discount?: [amount: number, name: string | null, reason: string | null];
  removed?: { name: string; quantity: number; total: number; waste: boolean }[];
}

describe('hazır asistan soruları ve veri araçları', () => {
  let app: INestApplication;
  let db: Client;
  /** Üç şubeli hesap: Merkez, Kadıköy ve hiç satışı olmayan Moda. */
  let A: SignedUp;
  /** Tek şubeli, kaydı olmayan hesap. */
  let B: SignedUp;
  let kadikoy: string;
  let moda: string;
  /** Hesap çapında raporları görür, asistanı yalnız Merkez'de kullanır. */
  let narrow: string;
  /** Yalnız asistan izni. */
  let bare: string;

  const api = (token = A.token, account = A) => as(app, token, account.accountId);
  const panel = async (path: string, query: Record<string, string> = {}, token = A.token, account = A) => (await api(token, account).get(path).query(query).expect(200)).body;
  const ask = async (body: string | Record<string, unknown>, token = A.token, account = A) => {
    const res = await api(token, account).post('/ai/ask').send(typeof body === 'string' ? { text: body } : body).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };

  async function member(name: string, permissions: { permission: string; scope: string }[], branchId: string, account = A) {
    const role = (await api(account.token, account).post('/roles').send({ name: `Rol ${name}`, permissions }).expect(201)).body;
    const inv = await api(account.token, account).post('/invitations').send({ email: uniqueEmail('hazir'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken as string, membershipId: acc.body.membershipId as string };
  }

  const insert = async (table: string, cols: Record<string, unknown>) => {
    const id = (cols.id as string | undefined) ?? randomUUID();
    const all = { ...cols, id };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return id;
  };
  const utc = (at: string) => new Date(`${at}:00+03:00`).toISOString().slice(0, 19);

  const sources = new Map<string, string>();
  async function sale(account: SignedUp, businessId: string, branchId: string, at: string, items: Item[], o: SaleOpts = {}) {
    if (!sources.has(businessId)) sources.set(businessId, await insert('sales_sources', { account_id: account.accountId, business_id: businessId, name: 'Kasa', kind: 'FILE', updated_at: new Date() }));
    const id = randomUUID();
    const gross = items.reduce((a, i) => a + i[3], 0);
    const closed = new Date(`${at}:00+03:00`);
    await insert('sales', {
      id, account_id: account.accountId, business_id: businessId, branch_id: branchId, source_id: sources.get(businessId), external_id: id, receipt_no: `F-${id.slice(0, 6)}`, sold_at: utc(at),
      type: o.type ?? 'SALE', status: o.status ?? 'COMPLETED', total: gross - (o.discount?.[0] ?? 0), discount_total: o.discount?.[0] ?? 0, discount_name: o.discount?.[1] ?? null, discount_reason: o.discount?.[2] ?? null,
      staff_ref: o.staff ? `n:${o.staff}` : null, staff_name: o.staff ?? null, order_type: o.orderType ?? null, channel: o.channel ?? null, guest_count: o.guests ?? null,
      table_name: o.table ?? null, table_key: o.table ? `n:${o.table}` : null, ...(o.minutes ? { opened_at: new Date(closed.getTime() - o.minutes * 60_000).toISOString().slice(0, 19), closed_at: utc(at) } : {}), updated_at: new Date(),
    });
    for (const [name, category, quantity, total] of items) await insert('sale_items', { account_id: account.accountId, sale_id: id, name, category, quantity, unit_price: Math.round(total / quantity), total, tax_rate_bp: 0 });
    for (const r of o.removed ?? []) await insert('sale_removed_items', { account_id: account.accountId, sale_id: id, name: r.name, quantity: r.quantity, unit_price: Math.round(r.total / r.quantity), total: r.total, waste: r.waste });
    return id;
  }

  beforeAll(async () => {
    const previous = process.env.AI_DRIVER;
    process.env.AI_DRIVER = 'fake';
    try {
      app = await createTestApp();
    } finally {
      if (previous === undefined) delete process.env.AI_DRIVER;
      else process.env.AI_DRIVER = previous;
    }
    for (const s of [AiService, AiConnectionsService, SalesDepthService, FinanceReportsService]) (app.get(s) as { now: () => Date }).now = () => NOW;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Hazır Soru Kafe');
    B = await signup(app, 'Tek Şube Lokanta');
    for (const x of [A, B]) for (const m of ['AI', 'FINANCE', 'STOCK', 'POS', 'LOYALTY']) await api(x.token, x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    moda = (await api().post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;

    const wide = ['SALES_VIEW', 'FINANCE_VIEW', 'REPORT_VIEW', 'POS_REPORTS_VIEW', 'LOYALTY_MANAGE'].map((permission) => ({ permission, scope: 'ACCOUNT' }));
    narrow = (await member('Dar Yönetici', [...wide, { permission: 'AI_USE', scope: 'BRANCH' }], A.branchId)).token;
    bare = (await member('Yalnız Asistan', [{ permission: 'AI_USE', scope: 'BRANCH' }], A.branchId)).token;

    const m = (at: string, items: Item[], o: SaleOpts = {}) => sale(A, A.businessId, A.branchId, at, items, o);
    const k = (at: string, items: Item[], o: SaleOpts = {}) => sale(A, A.businessId, kadikoy, at, items, o);
    await m('2026-11-10T12:00', [['Tost', 'Yiyecek', 4, 40_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-08T12:30', [['Tost', 'Yiyecek', 5, 50_000], ['Çay', 'İçecek', 2, 4_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-15T12:30', [['Tost', 'Yiyecek', 3, 30_000], ['Çay', 'İçecek', 10, 20_000]], { staff: 'Ali Yılmaz', table: 'Bahçe 1', guests: 4, minutes: 60, discount: [5_000, 'Öğrenci', 'Kampanya'] });
    await k('2026-12-17T13:00', [['Kahve', 'İçecek', 4, 40_000]], { staff: 'Ayşe Demir', table: 'Salon 2', guests: 2, minutes: 30, discount: [2_000, null, 'Gecikme'] });
    await m('2026-12-19T19:00', [['Çay', 'İçecek', 6, 12_000]], { staff: 'Ayşe Kara', orderType: 'DELIVERY', channel: 'Telefon', removed: [{ name: 'Tost', quantity: 1, total: 10_000, waste: false }, { name: 'Çay', quantity: 2, total: 4_000, waste: true }] });
    await k('2026-12-20T11:00', [['Kahve', 'İçecek', 1, 10_000], ['Çay', 'İçecek', 2, 4_000]], { staff: 'Ali Yılmaz' });
    await m('2026-12-18T20:00', [['Lahmacun', 'Yiyecek', 7, 70_000]], { status: 'CANCELLED', staff: 'Ali Yılmaz' });
    await m('2026-12-21T10:00', [['Kahve', 'İçecek', 2, 20_000]], { staff: 'Ayşe Demir' });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('şubeler grubu', () => {
    const start = async (token = A.token, account = A) => await panel('/ai', {}, token, account);

    it('birden çok şubesi olan hesapta hazır sorularda "Şubeler" grubu gelir', async () => {
      const o = await start();
      expect(o.categories).toContainEqual({ key: 'BRANCHES', label: 'Şubeler' });
      expect(o.categories.map((c: any) => c.key)).toEqual(['SALES', 'BRANCHES', 'FINANCE', 'STAFF', 'OPERATIONS']);
      const group = o.presets.filter((p: any) => p.category === 'BRANCHES');
      expect(group.map((p: any) => p.key)).toContain('branch_change');
      for (const p of group) expect(p.categoryLabel).toBe('Şubeler');
    });

    it('tek şubelide ve yalnız bir şubede asistan kullanan kişide gelmez', async () => {
      for (const o of [await start(B.token, B), await start(narrow)]) {
        expect(o.categories.map((c: any) => c.key)).toEqual(['SALES', 'FINANCE', 'STAFF', 'OPERATIONS']);
        expect(o.presets.filter((p: any) => p.category === 'BRANCHES')).toEqual([]);
        expect(o.presets.find((p: any) => p.key === 'branch_change')).toMatchObject({ category: 'SALES', categoryLabel: 'Satış ve ürünler' });
      }
    });

    it('arşivdeki şube sayılmaz; grup kalan şubeye göre kapanır', async () => {
      const x = await signup(app, 'Arşivli Hesap');
      await api(x.token, x).put('/modules/AI').send({ enabled: true }).expect(200);
      const second = (await api(x.token, x).post('/branches').send({ businessId: x.businessId, name: 'İkinci' }).expect(201)).body.id;
      expect((await start(x.token, x)).categories.map((c: any) => c.key)).toContain('BRANCHES');
      await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [second]);
      expect((await start(x.token, x)).categories.map((c: any) => c.key)).not.toContain('BRANCHES');
    });
  });

  // -- sonraki satırlar --
});
