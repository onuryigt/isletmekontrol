/**
 * Hazır asistan sorularının sınır durumları: çok ürünlü menü, aynı adlı ya da
 * aynı kasa kodlu kişiler, günlerce açık kalan kasa, bir yılı aşan dönem ve çok
 * şubeli iki para birimi. Saat sabittir (21 Aralık 2026 pazartesi, 15:00).
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { AiService } from '../src/ai/ai.service';
import { money } from '../src/ai/business-day';
import { FEE_KEY, FEE_NAME } from '../src/pos/delivery-fee';
import { SalesDepthService } from '../src/sales/sales-depth.service';

const NOW = new Date('2026-12-21T15:00:00+03:00');
const tl = (minor: number) => money(minor, 'TRY');
type Item = [name: string, quantity: number, total: number, key?: string];

describe('hazır asistan sorularının sınır durumları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let second: string;

  const api = () => as(app, A.token, A.accountId);
  const panel = async (path: string, query: Record<string, string> = {}) => (await api().get(path).query(query).expect(200)).body;
  const ask = async (text: string) => {
    const res = await api().post('/ai/ask').send({ text }).expect(200);
    expect(res.body.credits).toBe(0);
    return res.body.messages[1];
  };
  const insert = async (table: string, cols: Record<string, unknown>) => {
    const all = { id: randomUUID() as unknown, ...cols };
    await db.query(`INSERT INTO ${table} (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
    return all.id as string;
  };
  const utc = (at: string) => new Date(`${at}:00+03:00`).toISOString().slice(0, 19);
  const sources = new Map<string, string>();
  async function sale(branchId: string, at: string, items: Item[], o: { staff?: string; ref?: string; status?: string; discount?: number; businessId?: string; currency?: string } = {}) {
    const businessId = o.businessId ?? A.businessId;
    if (!sources.has(businessId)) sources.set(businessId, await insert('sales_sources', { account_id: A.accountId, business_id: businessId, name: 'Kasa', kind: 'FILE', updated_at: new Date() }));
    const id = randomUUID();
    await insert('sales', {
      id, account_id: A.accountId, business_id: businessId, branch_id: branchId, source_id: sources.get(businessId), external_id: id, sold_at: utc(at), type: 'SALE', status: o.status ?? 'COMPLETED',
      total: items.reduce((a, i) => a + i[2], 0) - (o.discount ?? 0), discount_total: o.discount ?? 0, currency: o.currency ?? 'TRY',
      staff_ref: o.ref ?? (o.staff ? `n:${o.staff.toLocaleLowerCase('tr')}` : null), staff_name: o.staff ?? null, updated_at: new Date(),
    });
    for (const [name, quantity, total, key] of items) await insert('sale_items', { account_id: A.accountId, sale_id: id, name, category: 'Yiyecek', quantity, unit_price: Math.round(total / quantity), total, tax_rate_bp: 0, product_key: key ?? null });
  }
  async function worker(name: string) {
    const role = (await api().post('/roles').send({ name: `Rol ${randomUUID().slice(0, 6)}`, permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }] }).expect(201)).body;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('sinir'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    return (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.membershipId as string;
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
    for (const s of [AiService, SalesDepthService]) (app.get(s) as { now: () => Date }).now = () => NOW;
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınır Kafe');
    for (const m of ['AI', 'FINANCE', 'STOCK', 'POS']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    second = (await api().post('/branches').send({ businessId: A.businessId, name: 'Çarşı' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kişinin en çok sattığı ürün, menünün ilk 15 ürünü dışında kalsa da söylenir; personelsiz satış kişi sayılmaz', async () => {
    await sale(A.branchId, '2026-12-10T12:00', Array.from({ length: 16 }, (_, i): Item => [`Ürün ${i + 1}`, 20 - i, 1_000]), { staff: 'Can Aydın' });
    await sale(A.branchId, '2026-12-10T13:00', [['Nadir Tatlı', 3, 9_000], ['Ürün 1', 1, 100]], { staff: 'Veli Kaya' });
    await sale(A.branchId, '2026-12-10T14:00', [['Ürün 2', 2, 200]]);
    const a = await ask('Bu ay hangi personel hangi ürünleri sattı?');
    expect(a.intent).toBe('staff_products');
    expect(a.table.rows.find((r: string[]) => r[0] === 'Veli Kaya')).toEqual(['Veli Kaya', 'Nadir Tatlı (3), Ürün 1 (1)', 4]);
    expect(a.table.rows.map((r: string[]) => r[0])).toEqual(['Can Aydın', 'Veli Kaya']);
    expect(a.content).toContain('2 kişi 204 adet ürün sattı');
    expect(a.content).toContain('2 adet satışta personel bilgisi yok');
  });

  it('kişinin toplamı raporun toplamıdır: teslimat ücreti ürün sayılmaz ama tutardan düşmez', async () => {
    await sale(A.branchId, '2026-10-10T12:00', [['Pide', 2, 20_000], [FEE_NAME, 1, 3_000, FEE_KEY]], { staff: 'Ece Tan' });
    const a = await ask('Ekim ayında Ece hangi ürünleri sattı');
    const r = await panel('/sales-reports/sell-counts', { from: '2026-10-01', to: '2026-10-31', groupBy: 'product', staffs: encodeURIComponent('n:ece tan') });
    expect(r.totals.revenue).toBe(23_000);
    expect(a.table.rows).toEqual([['Ece Tan', 'Pide', 2, tl(20_000)]]);
    expect(a.content).toContain(`1 ürün sattı: 2 adet, ${tl(23_000)}`);
  });

  it('adın başka yazımı aynı kişidir; aynı kasa kodu iki ada yazılmışsa satışlar karıştırılmaz', async () => {
    await sale(A.branchId, '2026-09-10T12:00', [['Çay', 4, 4_000]], { staff: 'Işıl Ak', ref: 'i:7' });
    await sale(A.branchId, '2026-09-11T12:00', [['Çay', 1, 1_000]], { staff: 'IŞIL AK', ref: 'n:ışıl ak' });
    await sale(second, '2026-09-12T12:00', [['Kahve', 9, 90_000]], { staff: 'Okan Er', ref: 'i:12' });
    await sale(A.branchId, '2026-09-12T12:00', [['Ayran', 5, 5_000]], { staff: 'Sude Gül', ref: 'i:12' });
    expect((await ask('Eylül ayında Işıl hangi ürünleri sattı')).table.rows).toEqual([[expect.any(String), 'Çay', 5, tl(5_000)]]);
    const mixed = await ask('Eylül ayında Sude hangi ürünleri sattı');
    expect(mixed.table ?? null).toBeNull();
    expect(mixed.content).not.toContain(tl(95_000));
    expect(mixed.content).toContain('Şubenin adını');
    expect((await ask('Eylül ayında Çarşı şubesinde Okan hangi ürünleri sattı')).table.rows).toEqual([['Okan Er', 'Kahve', 9, tl(90_000)]]);
  });

  it('tam adı aynı iki kişinin saati ayrı satırlarda verilir; soyadı yeniden istenmez', async () => {
    const clock = (membershipId: string, start: string, end: string) => insert('attendance_records', { account_id: A.accountId, branch_id: A.branchId, membership_id: membershipId, clock_in_at: utc(`2026-12-21T${start}`), clock_out_at: utc(`2026-12-21T${end}`), updated_at: new Date() });
    await clock(await worker('Deniz Su'), '08:00', '12:00');
    await clock(await worker('Deniz Su'), '09:00', '11:00');
    const a = await ask('Deniz Su bu hafta kaç saat çalıştı');
    expect(a.table.rows.map((r: string[]) => [r[0], r[2]])).toEqual([['Deniz Su', '4 saat'], ['Deniz Su', '2 saat']]);
    expect(a.content).toContain('2 kişi toplam 6 saat');
  });

  it('günlerce kapanmayan kasadan çıkan para, kasanın iş gününde sayılır; hiçbir dönemden düşmez', async () => {
    const drawer = await insert('pos_drawers', { account_id: A.accountId, branch_id: A.branchId });
    const [{ id: owner }] = (await db.query('SELECT id FROM memberships WHERE account_id = $1 ORDER BY created_at LIMIT 1', [A.accountId])).rows;
    const session = await insert('pos_drawer_sessions', { account_id: A.accountId, branch_id: A.branchId, drawer_id: drawer, terminal_id: randomUUID(), business_date: '2026-08-30', cashier_id: owner, cashier: 'Test', opened_by: 'Test', opening: 0, opened_at: utc('2026-08-30T09:00') });
    await insert('pos_cash_movements', { account_id: A.accountId, branch_id: A.branchId, member_id: owner, actor: 'Test', kind: 'OUT', amount: 6_000, created_at: utc('2026-09-08T12:00'), session_id: session });
    expect((await ask('Ağustos ayında kasadan çıkan para')).content).toContain(`Kasadan çıkan para ${tl(6_000)}`);
    expect((await ask('Eylül ayında kasadan çıkan para')).content).toContain('kaydı yok');
  });

  it('raporun okuyamadığı uzunlukta dönem hata değil açıklama alır', async () => {
    const a = await ask('Son 366 günde ne kadar indirim yapıldı');
    expect(a.table ?? null).toBeNull();
    expect(a.content).toContain('en fazla 365 günlük');
    expect((await ask('Son 365 günde ne kadar indirim yapıldı')).intent).toBe('discounts');
  });

  it('iptal edilen fişteki teslimat ücreti ürün diye sayılmaz', async () => {
    await sale(A.branchId, '2026-07-10T12:00', [['Pide', 2, 20_000], [FEE_NAME, 1, 3_000, FEE_KEY]], { status: 'CANCELLED' });
    expect((await ask('Temmuz ayında kaç fiş iptal edildi')).content).toContain('İptal edilen fişlerdeki ürünler: Pide (2).');
  });

  it('iki para birimi ve çok şubede bir yanıt en çok 20 şubenin dökümünü okur, kalanını söyler', async () => {
    const abroad = await insert('businesses', { account_id: A.accountId, name: 'Sınır Berlin', currency: 'EUR', updated_at: new Date() });
    for (const [businessId, currency] of [[A.businessId, 'TRY'], [abroad, 'EUR']]) {
      for (let i = 0; i < 13; i++) {
        const branch = await insert('branches', { account_id: A.accountId, business_id: businessId, name: `${currency} ${i}`, updated_at: new Date() });
        await sale(branch, '2026-06-10T12:00', [['Çay', i + 1, 1_000 * (i + 1)]], { businessId, currency });
      }
    }
    const run = jest.spyOn(app.get(SalesDepthService), 'run');
    const a = await ask('Haziran ayında şubelerin en çok satan ürünleri');
    const read = run.mock.calls.filter((c) => c[1] === 'sell-counts').length;
    run.mockRestore();
    expect(a.intent).toBe('branch_top_products');
    expect(read).toBe(20);
    expect(a.table.rows).toHaveLength(20);
    expect(a.content).toContain('6 şube için adını yazın');
  });
});
