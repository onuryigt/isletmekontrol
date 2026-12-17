/**
 * Kasa bağlantı merkezi (34. aşama): modül kilidi, kasadan gelen değerlerin
 * keşfi ve eşlenmesi (kategori, KDV, ödeme, garson), garson eşlemesiyle
 * primin satışı yapana yazılması, gün sonu (Z) mutabakatı, tutarı hatalı
 * fişler, tazelik uyarısı, Kardo çekme bağlantısı (sahte sunucuyla), yetki
 * kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { PosSyncService } from '../src/pos-hub/pos-sync.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
/** Üç gün önce (UTC gece yarısı). */
const base = (() => {
  const d = new Date(Date.now() - 3 * DAY);
  d.setUTCHours(0, 0, 0, 0);
  return d;
})();
const dayStr = base.toISOString().slice(0, 10);
/** O gün, UTC saat (İstanbul = UTC+3). */
const at = (hour: number, minute = 0) => new Date(base.getTime() + hour * 3_600_000 + minute * 60_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('kasa bağlantı merkezi', () => {
  let app: INestApplication;
  let sync: PosSyncService;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person;
  let ayse: Person;
  let mgr: Person;
  let kadikoyMgr: Person;
  let sourceId: string;
  let apiKey: string;
  let n = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kasa'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const push = (sales: object[], key = apiKey) =>
    request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({ sales: sales.map((s) => ({ externalId: `f${++n}`, ...s })) });

  const mappings = async (kind?: string) =>
    (await api(A).get(`/pos-hub/sources/${sourceId}/mappings${kind ? `?kind=${kind}` : ''}`).expect(200)).body;
  /** Kasadaki değer: anahtarıyla (büyük/küçük harf ve boşluk farkı bir sayılır). */
  const find = (body: any, kind: string, key: string) => body.items.find((i: any) => i.kind === kind && i.externalKey === key);
  const notes = async (p: { token: string }, kind: string) =>
    (await api(p).get('/notifications?limit=100').expect(200)).body.items.filter((x: any) => x.kind === kind);

  beforeAll(async () => {
    app = await createTestApp();
    sync = app.get(PosSyncService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kasa Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Yılmaz');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Demir');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kadikoyMgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');

    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Merkez kasa', kind: 'API' }).expect(201);
    sourceId = src.body.id;
    apiKey = (await api(A).post(`/sales-sources/${sourceId}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('modül kapalıyken uçlar ve Z gönderimi kapalı; açılınca çalışır', async () => {
    const res = await api(A).get('/pos-hub');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'POS_HUB' });
    const z = await request(app.getHttpServer())
      .post('/integrations/sales/z-reports')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ zReports: [{ businessDate: dayStr, total: 10 }] });
    expect(z.status).toBe(403);
    expect(z.body).toMatchObject({ module: 'POS_HUB' });
    await api(A).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    const ov = await api(A).get('/pos-hub').expect(200);
    expect(ov.body.adapters.map((a: any) => a.key)).toContain('KARDO');
    expect(ov.body.sources).toEqual([expect.objectContaining({ id: sourceId, kind: 'API', lastDataAt: null, salesCount: 0 })]);
  });

  it('personel giremez; şube müdürü yalnızca kendi şubesini görür', async () => {
    await api(ali).get('/pos-hub').expect(403);
    // İşletmenin tamamına ait kaynak şube müdürüne görünmez.
    expect((await api(mgr).get('/pos-hub').expect(200)).body.sources).toEqual([]);
    await api(mgr).get(`/pos-hub/sources/${sourceId}/mappings`).expect(403);
  });

  it('gelen satışta kategori, KDV, ödeme ve garson değerleri keşfedilir; tanınanlar kendiliğinden eşlenir', async () => {
    await push([
      {
        soldAt: at(7),
        total: 250,
        items: [
          { name: 'Latte', quantity: 2, unitPrice: 80, category: 'Sıcak İçecek', taxRate: 10, code: 'LT1' },
          { name: 'Tost', quantity: 1, unitPrice: 90, category: 'Yiyecek', taxLabel: 'KDV1' },
        ],
        payments: [{ method: 'Multinet', amount: 150 }, { method: 'Cari Hesap', amount: 100 }],
        staff: { id: 'g7', name: 'Ali' },
      },
      { soldAt: at(8), total: 100, items: [{ name: 'Latte', quantity: 1, unitPrice: 100, category: 'sıcak içecek', taxRate: 10, code: 'LT1' }], staff: { id: 'g8', name: 'Ayşe' } },
    ]).expect(200);

    const m = await mappings();
    expect(m.source).toMatchObject({ id: sourceId, name: 'Merkez kasa' });
    expect(find(m, 'PRODUCT', 'c:lt1')).toMatchObject({ seenCount: 2, mapped: false });
    expect(find(m, 'CATEGORY', 'sıcak içecek')).toMatchObject({ seenCount: 2, mapped: false });
    expect(find(m, 'TAX', '%10')).toMatchObject({ mapped: true, auto: true, taxRate: 10 });
    expect(find(m, 'TAX', 'kdv1')).toMatchObject({ mapped: false });
    expect(find(m, 'PAYMENT', 'multinet')).toMatchObject({ mapped: true, auto: true, paymentMethod: 'MEAL_CARD' });
    expect(find(m, 'PAYMENT', 'cari hesap')).toMatchObject({ mapped: false });
    // Garson asla kendiliğinden eşlenmez; adı tutan tek kişi öneri olarak gelir.
    expect(find(m, 'STAFF', 'i:g7')).toMatchObject({ mapped: false, suggestion: { id: ali.membershipId, name: 'Ali Yılmaz' } });
    expect(m.members.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Ali Yılmaz', 'Ayşe Demir', 'Müdür Merkez']));

    const ov = (await api(A).get('/pos-hub').expect(200)).body.sources[0];
    expect(ov.lastDataAt).not.toBeNull();
    expect(ov.unmapped).toMatchObject({ CATEGORY: 2, TAX: 1, PAYMENT: 1, STAFF: 2 });
    expect(ov.uncategorizedItems30d).toBe(3);
  });

  it('kategori oluşturulunca aynı adlı kasa kategorisi bağlanır; ürün ve KDV eşlemesi geçmiş satırlara uygulanır', async () => {
    const cat = await api(A).post('/pos-hub/categories').send({ businessId: A.businessId, name: 'sıcak  içecek' }).expect(201);
    expect(cat.body).toMatchObject({ name: 'sıcak içecek', autoLinked: 1 });
    await api(A).post('/pos-hub/categories').send({ businessId: A.businessId, name: 'Sıcak içecek' }).expect(400);
    const food = await api(A).post('/pos-hub/categories').send({ businessId: A.businessId, name: 'Yemek' }).expect(201);

    let m = await mappings();
    expect(find(m, 'CATEGORY', 'sıcak içecek')).toMatchObject({ mapped: true, categoryId: cat.body.id });
    // Latte ürünü kategorisini kasadaki kategorisinden alır.
    expect(find(m, 'PRODUCT', 'c:lt1')).toMatchObject({ mapped: true, target: { label: 'sıcak içecek', via: expect.stringMatching(/^s[ıI]cak/i) } });

    const tost = find(m, 'PRODUCT', 'n:tost');
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${tost.id}`).send({ taxRate: 8 }).expect(400);
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${tost.id}`).send({ categoryId: food.body.id }).expect(200);
    const kdv1 = find(m, 'TAX', 'kdv1');
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${kdv1.id}`).send({ taxRate: 10 }).expect(200);
    const cari = find(m, 'PAYMENT', 'cari hesap');
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${cari.id}`).send({ paymentMethod: 'OTHER' }).expect(200);

    const rows = await db.query(
      `SELECT si.name, pc.name AS cat, si.tax_rate_bp FROM sale_items si JOIN sales s ON s.id = si.sale_id
       LEFT JOIN product_categories pc ON pc.id = si.category_id WHERE s.source_id = $1 ORDER BY si.name, s.sold_at`,
      [sourceId],
    );
    expect(rows.rows).toEqual([
      { name: 'Latte', cat: 'sıcak içecek', tax_rate_bp: 1000 },
      { name: 'Latte', cat: 'sıcak içecek', tax_rate_bp: 1000 },
      { name: 'Tost', cat: 'Yemek', tax_rate_bp: 1000 },
    ]);
    m = await mappings();
    expect(find(m, 'TAX', 'kdv1')).toMatchObject({ mapped: true, auto: false });
    const ov = (await api(A).get('/pos-hub').expect(200)).body.sources[0];
    expect(ov.uncategorizedItems30d).toBe(0);
    expect(ov.unmapped.TAX ?? 0).toBe(0);

    const audit = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.%' ORDER BY created_at`, [A.accountId]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['pos.category_created', 'pos.mapping_changed']));
  });

  it('garson eşlenince prim satışı yapana yazılır; eşlenmemiş satış mesaidekilere kalır', async () => {
    const staffRoleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    const plan = await api(A)
      .post('/bonus/plans')
      .send({
        businessId: A.businessId,
        branchId: A.branchId,
        name: 'Ciro primi',
        kind: 'TARGET',
        period: 'WEEKLY',
        metric: 'REVENUE',
        attribution: 'SHIFT',
        roleIds: [staffRoleId],
        tiers: [{ min: 100, rate: 1 }],
      })
      .expect(201);
    const results = async () => (await api(A).get(`/bonus/plans/${plan.body.id}/results?day=${dayStr}`).expect(200)).body;
    // Kimse mesaide değildi: iki fiş de kimseye yazılmaz.
    let r = await results();
    expect(r.unattributed).toBe(350);

    const m = await mappings('STAFF');
    await api(A)
      .patch(`/pos-hub/sources/${sourceId}/mappings/${find(m, 'STAFF', 'i:g7').id}`)
      .send({ membershipId: (await db.query('SELECT id FROM memberships WHERE account_id = $1', [B.accountId])).rows[0].id })
      .expect(400);
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${find(m, 'STAFF', 'i:g7').id}`).send({ membershipId: ali.membershipId }).expect(200);
    r = await results();
    expect(r.members.find((x: any) => x.membershipId === ali.membershipId)).toMatchObject({ value: 250 });
    expect(r.unattributed).toBe(100);

    // Yeni gelen satış da hemen eşlenir.
    await push([{ soldAt: at(9), total: 50, staff: { id: 'g7', name: 'Ali Y.' } }]).expect(200);
    r = await results();
    expect(r.members.find((x: any) => x.membershipId === ali.membershipId)).toMatchObject({ value: 300 });

    // Eşleme kaldırılınca geri döner.
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${find(m, 'STAFF', 'i:g7').id}`).send({ membershipId: null }).expect(200);
    expect((await results()).unattributed).toBe(400);
    await api(A).patch(`/pos-hub/sources/${sourceId}/mappings/${find(m, 'STAFF', 'i:g7').id}`).send({ membershipId: ali.membershipId }).expect(200);
  });

  it('eski satırlar yeniden taranınca anahtarları dolar', async () => {
    await db.query(`UPDATE sale_items SET product_key = NULL, category_key = NULL, tax_key = NULL, category_id = NULL WHERE sale_id IN (SELECT id FROM sales WHERE source_id = $1)`, [sourceId]);
    const res = await api(A).post(`/pos-hub/sources/${sourceId}/rescan`).expect(200);
    expect(res.body).toMatchObject({ filledRows: 3, remaining: false, newValues: 0 });
    const left = await db.query(`SELECT count(*)::int AS n FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.source_id = $1 AND (si.product_key IS NULL OR si.category_id IS NULL)`, [sourceId]);
    expect(left.rows[0].n).toBe(0);
  });

  describe('gün sonu (Z) mutabakatı', () => {
    it('elle girilen Z raporu bizdeki satışla karşılaştırılır', async () => {
      // O gün bu kaynağın net satışı: 250 + 100 + 50 = 400 TL.
      const res = await api(A).post('/pos-hub/day-closes').send({ branchId: A.branchId, sourceId, businessDate: dayStr, zNo: '0042', total: 450, receiptCount: 3 }).expect(201);
      expect(res.body).toMatchObject({ zTotal: 450, ourTotal: 400, ourReceipts: 3, diff: -50, status: 'MISMATCH' });
      // Aynı Z no tekrar girilince güncellenir, çoğalmaz.
      const again = await api(A).post('/pos-hub/day-closes').send({ branchId: A.branchId, sourceId, businessDate: dayStr, zNo: '0042', total: 400.5 }).expect(201);
      expect(again.body).toMatchObject({ status: 'OK', diff: -0.5 });
      const list = await api(A).get(`/pos-hub/day-closes?from=${dayStr}&to=${dayStr}`).expect(200);
      expect(list.body.groups).toEqual([expect.objectContaining({ branchId: A.branchId, sourceId, zTotal: 400.5, ourTotal: 400, status: 'OK' })]);
      expect(list.body.groups[0].closes).toHaveLength(1);
      await api(kadikoyMgr).post('/pos-hub/day-closes').send({ branchId: A.branchId, businessDate: dayStr, total: 1 }).expect(403);
      await api(A).get(`/pos-hub/day-closes?from=2026-01-01&to=2026-06-01`).expect(400);
    });

    it('kasanın gönderdiği Z raporu bir saat sonra kontrol edilir; tutmazsa bir kez haber verilir', async () => {
      const day2 = new Date(base.getTime() + DAY).toISOString().slice(0, 10);
      await push([{ soldAt: new Date(base.getTime() + DAY + 9 * 3_600_000).toISOString(), total: 1000 }]).expect(200);
      const z = await request(app.getHttpServer())
        .post('/integrations/sales/z-reports')
        .set('Authorization', `Bearer ${apiKey}`)
        .send({ zReports: [{ businessDate: day2, zNo: '43', total: 1200, cashTotal: 200, cardTotal: 1000 }] })
        .expect(200);
      expect(z.body).toEqual({ received: 1, saved: 1 });
      expect((await sync.checkAccount(A.accountId, new Date())).zMismatches).toBe(0);
      const later = new Date(Date.now() + 2 * 3_600_000);
      expect((await sync.checkAccount(A.accountId, later)).zMismatches).toBe(1);
      expect((await sync.checkAccount(A.accountId, later)).zMismatches).toBe(0);
      const own = await notes(A, 'SALES_Z_MISMATCH');
      expect(own).toHaveLength(1);
      expect(own[0].title).toContain('gün sonu tutmuyor');
      expect(own[0].body).toContain('fark');
      expect(await notes(mgr, 'SALES_Z_MISMATCH')).toHaveLength(1);
      expect(await notes(kadikoyMgr, 'SALES_Z_MISMATCH')).toHaveLength(0);
      expect(await notes(ali, 'SALES_Z_MISMATCH')).toHaveLength(0);
    });

    it('ödemesi ya da satırları tutmayan fişler listelenir', async () => {
      await push([
        { soldAt: at(10), total: 100, receiptNo: 'HATALI-1', payments: [{ method: 'CASH', amount: 80 }] },
        { soldAt: at(10, 30), total: 100, receiptNo: 'HATALI-2', items: [{ name: 'Su', quantity: 1, unitPrice: 150 }] },
        { soldAt: at(11), total: 100, receiptNo: 'DOGRU', discountTotal: 20, items: [{ name: 'Su', quantity: 1, unitPrice: 120 }], payments: [{ method: 'CARD', amount: 100 }] },
      ]).expect(200);
      const res = await api(A).get(`/pos-hub/flagged?from=${dayStr}&to=${dayStr}`).expect(200);
      expect(res.body.items.map((i: any) => [i.receiptNo, i.issues.map((x: any) => x.code)])).toEqual([
        ['HATALI-2', ['ITEMS']],
        ['HATALI-1', ['PAYMENTS']],
      ]);
      expect((await api(kadikoyMgr).get(`/pos-hub/flagged?from=${dayStr}&to=${dayStr}`).expect(200)).body.items).toEqual([]);
    });
  });

  it('kaynaktan uzun süre veri gelmezse bir kez haber verilir; veri gelince yeniden kurulur', async () => {
    await api(A).patch(`/pos-hub/sources/${sourceId}`).send({ staleAfterMinutes: 10 }).expect(400);
    await api(A).patch(`/pos-hub/sources/${sourceId}`).send({ staleAfterMinutes: 60, reconcileToleranceTl: 2 }).expect(200);
    const later = new Date(Date.now() + 3 * 3_600_000);
    expect((await sync.checkAccount(A.accountId, later)).stale).toBe(1);
    expect((await sync.checkAccount(A.accountId, later)).stale).toBe(0);
    expect(await notes(A, 'SALES_POS_STALE')).toHaveLength(1);
    let ov = (await api(A).get('/pos-hub').expect(200)).body.sources[0];
    expect(ov).toMatchObject({ staleAfterMinutes: 60, reconcileToleranceTl: 2, stale: false });
    await push([{ soldAt: at(12), total: 10 }]).expect(200);
    const row = await db.query('SELECT stale_notified_at FROM sales_sources WHERE id = $1', [sourceId]);
    expect(row.rows[0].stale_notified_at).toBeNull();
    ov = (await api(A).get('/pos-hub').expect(200)).body.sources[0];
    expect(ov.stale).toBe(false);
  });

  describe('Kardo çekme bağlantısı', () => {
    let pullId: string;
    let status = 200;
    const receipts = [
      {
        id: 'k-1',
        status: 'closed',
        check_no: 1,
        closed_at: at(13),
        updated_at: at(13),
        total_amount: 120,
        items: [{ product_id: 5, name: 'Çay', amount: 4, unit_price: 30, vat_rate: 10, staff: { id: 99, name: 'Ayşe' } }],
        payments: [{ amount: 120, status: 'success', payment_method: { name: { tr: 'Nakit' }, system_type: 'cash' } }],
      },
    ];
    const requests: string[] = [];

    beforeAll(() => {
      sync.fetchImpl = (async (input: string | URL) => {
        const url = new URL(String(input));
        requests.push(url.pathname);
        const json = (body: unknown, st = status) => new Response(JSON.stringify(body), { status: st });
        if (status !== 200) return json({ error: { code: 'unauthorized' } });
        if (url.host !== 'api.kardoapp.com') return json({}, 404);
        if (url.pathname === '/v1/branches') return json({ data: [{ id: 'b1', name: { tr: 'Moda' } }] });
        if (url.pathname === '/v1/categories') return json({ data: [{ id: 1, name: { tr: 'Sıcak İçecek' } }], meta: { has_more: false } });
        if (url.pathname === '/v1/products') return json({ data: [{ id: 5, category_id: 1 }], meta: { has_more: false } });
        if (url.pathname === '/v1/receipts') return json({ data: receipts, meta: { has_more: false } });
        const id = url.pathname.split('/').pop();
        return json({ data: receipts.find((r) => r.id === id) });
      }) as typeof fetch;
    });

    it('bağlantı kaydetmeden denenir; anahtar şifreli saklanır ve geri dönmez', async () => {
      const secret = { apiKey: 'kardo_live_abcdefghijklmnop' };
      const test = await api(A).post('/pos-hub/connections/test').send({ businessId: A.businessId, branchId: kadikoyId, adapter: 'KARDO', secret }).expect(200);
      expect(test.body).toMatchObject({ branches: [{ id: 'b1', name: 'Moda' }] });
      await api(A).post('/pos-hub/connections/test').send({ businessId: A.businessId, branchId: kadikoyId, adapter: 'KARDO', secret, config: { baseUrl: 'https://kotu.example.com' } }).expect(400);
      await api(mgr).post('/pos-hub/connections').send({ businessId: A.businessId, branchId: kadikoyId, name: 'Kardo', adapter: 'KARDO', secret }).expect(403);
      const created = await api(kadikoyMgr)
        .post('/pos-hub/connections')
        .send({ businessId: A.businessId, branchId: kadikoyId, name: 'Kardo Moda', adapter: 'KARDO', secret, config: { startFrom: at(0) } })
        .expect(201);
      pullId = created.body.id;
      const row = await db.query('SELECT secret_enc, kind, stale_after_minutes FROM sales_sources WHERE id = $1', [pullId]);
      expect(row.rows[0]).toMatchObject({ kind: 'PULL', stale_after_minutes: 180 });
      expect(row.rows[0].secret_enc).not.toContain('abcdefghijklmnop');
      const ov = (await api(kadikoyMgr).get('/pos-hub').expect(200)).body;
      expect(ov.sources).toHaveLength(1);
      expect(ov.sources[0]).toMatchObject({ id: pullId, kind: 'PULL', adapter: 'KARDO', sync: { secretHint: '••••mnop', paused: false } });
      expect(JSON.stringify(ov)).not.toContain('abcdefghijklmnop');
    });

    it('şimdi çek: satış ve ayrıntıları gelir, tekrar çekmede çoğalmaz', async () => {
      const res = await api(kadikoyMgr).post(`/pos-hub/sources/${pullId}/sync`).expect(200);
      // Başlangıçtan bu yana 24 saatten uzun: ilk çalışmada bir günlük pencere çekilir.
      expect(res.body).toMatchObject({ status: 'OK', created: 1, updated: 0, done: false });
      const sale = await db.query('SELECT s.total, s.staff_name, si.category, si.tax_rate_bp FROM sales s JOIN sale_items si ON si.sale_id = s.id WHERE s.source_id = $1', [pullId]);
      expect(sale.rows).toEqual([{ total: 12000, staff_name: 'Ayşe', category: 'Sıcak İçecek', tax_rate_bp: 1000 }]);
      const before = requests.filter((p) => p.startsWith('/v1/receipts/')).length;
      for (let i = 0; i < 5; i++) expect((await sync.syncSource(A.accountId, pullId)).created).toBe(0);
      // Değişmemiş adisyonun ayrıntısı yeniden istenmez.
      expect(requests.filter((p) => p.startsWith('/v1/receipts/')).length).toBe(before);
      const ov = (await api(kadikoyMgr).get('/pos-hub').expect(200)).body.sources[0];
      expect(ov.sync).toMatchObject({ failures: 0, lastError: null, lastRun: expect.objectContaining({ ok: true }) });
    });

    it('zamanlayıcı yalnızca zamanı gelen ve duraklatılmamış bağlantıyı çalıştırır', async () => {
      await api(kadikoyMgr).patch(`/pos-hub/sources/${pullId}`).send({ paused: true }).expect(200);
      let out = await sync.runDue(new Date(Date.now() + DAY));
      expect(out.synced.find((s) => s.sourceId === pullId)).toBeUndefined();
      await api(kadikoyMgr).patch(`/pos-hub/sources/${pullId}`).send({ paused: false }).expect(200);
      out = await sync.runDue(new Date(Date.now() + DAY));
      expect(out.synced.find((s) => s.sourceId === pullId)).toMatchObject({ status: 'OK' });
    });

    it('anahtar reddedilince hata kaydedilir ve ilk seferde haber verilir', async () => {
      status = 401;
      const res = await api(kadikoyMgr).post(`/pos-hub/sources/${pullId}/sync`).expect(200);
      expect(res.body).toMatchObject({ status: 'FAILED' });
      const ov = (await api(kadikoyMgr).get('/pos-hub').expect(200)).body.sources[0];
      expect(ov.sync).toMatchObject({ failures: 1, lastError: expect.stringContaining('kabul edilmedi') });
      expect(new Date(ov.sync.nextAt).getTime()).toBeGreaterThan(Date.now() + 20 * 60_000);
      expect(await notes(kadikoyMgr, 'SALES_POS_SYNC_FAILED')).toHaveLength(1);
      expect(await notes(mgr, 'SALES_POS_SYNC_FAILED')).toHaveLength(0);
      const t = await api(kadikoyMgr).post(`/pos-hub/sources/${pullId}/test`);
      expect(t.status).toBe(400);
      expect(t.body).toMatchObject({ code: 'POS_AUTH' });
      // Yeni anahtar girilince hemen yeniden denenir.
      status = 200;
      await api(kadikoyMgr).patch(`/pos-hub/sources/${pullId}`).send({ secret: { apiKey: 'kardo_live_yeni-anahtar-0001' } }).expect(200);
      const after = (await api(kadikoyMgr).get('/pos-hub').expect(200)).body.sources[0];
      expect(after.sync).toMatchObject({ failures: 0, lastError: null, secretHint: '••••0001' });
      expect(new Date(after.sync.nextAt).getTime()).toBeLessThanOrEqual(Date.now());
    });
  });

  it('başka hesap kaynağı, eşlemeyi ve Z raporunu göremez', async () => {
    await api(B, B).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    expect((await api(B, B).get('/pos-hub').expect(200)).body.sources).toEqual([]);
    await api(B, B).get(`/pos-hub/sources/${sourceId}/mappings`).expect(404);
    await api(B, B).post('/pos-hub/day-closes').send({ branchId: A.branchId, businessDate: dayStr, total: 1 }).expect(404);
    expect((await api(B, B).get(`/pos-hub/day-closes?from=${dayStr}&to=${dayStr}`).expect(200)).body.groups).toEqual([]);
    await api(B, B).get(`/pos-hub/categories?businessId=${A.businessId}`).expect(404);
  });

  it('satış modülü kapalıyken kasa merkezi de kapalı', async () => {
    await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
    try {
      const res = await api(A).get('/pos-hub');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('MODULE_DISABLED');
    } finally {
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    }
  });

  it('GoPOS tek gün aktarımı şube ve tarih çakışmasını engeller, satış bir kez yazılır ve çekme durur', async () => {
    await api(A).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    const previous = sync.fetchImpl;
    const config = { storeGoId: 'demo-branch', startDate: dayStr, endDate: dayStr };
    const draft = { businessId: A.businessId, branchId: kadikoyId, adapter: 'GOPOS', config, secret: { apiKey: 'synthetic-gopos-token' } };
    const names = ['pos.get-orders-by-date', 'paymenttype.getall', 'tax.get-all'];
    const fetchMock = jest.fn(async (_url: unknown, opts?: RequestInit) => {
      if (opts?.body === '[]') return Response.json({ success: true, catalog: names.map(name => ({ name })) });
      return Response.json({
        success: true, storeGoId: config.storeGoId,
        results: {
          [names[0]]: [{
            id: 51, closedAt: at(10), status: 'PAID', total: '149.50',
            items: [{ name: 'Pide', quantity: 1, unitPrice: 149.5, total: 149.5, taxId: 1 }],
            payments: [{ paymentTypeId: 2, amount: 149.5 }],
          }],
          [names[1]]: [{ id: 2, name: 'Nakit' }],
          [names[2]]: [{ id: 1, name: 'KDV10', ratePercent: 10 }],
        },
      });
    });
    sync.fetchImpl = fetchMock;
    try {
      const preview = await api(A).post('/pos-hub/connections/test').send(draft).expect(200);
      expect(preview.body.message).toContain('149.50 TL');
      const created = await api(A).post('/pos-hub/connections').send({ ...draft, name: 'GoPOS deneme' }).expect(201);
      const id = created.body.id;
      await api(A).post('/pos-hub/connections').send({
        ...draft, name: 'Çakışan aralık', config: { ...config, startDate: new Date(+base - DAY).toISOString().slice(0, 10) },
      }).expect(400);
      await api(A).patch(`/pos-hub/sources/${id}`).send({ config: { storeGoId: 'changed' } }).expect(400);
      const first = await api(A).post(`/pos-hub/sources/${id}/sync`).expect(200);
      expect(first.body).toMatchObject({ status: 'OK', created: 1, done: true });
      expect(await sync.syncSource(A.accountId, id)).toMatchObject({ status: 'SKIPPED' });
      const replay = await api(A).post(`/pos-hub/sources/${id}/sync`).expect(200);
      expect(replay.body).toMatchObject({ status: 'OK', created: 0, done: true, requests: 0 });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const source = await db.query('SELECT sync_state, next_sync_at FROM sales_sources WHERE id = $1', [id]);
      expect(source.rows[0]).toMatchObject({ next_sync_at: null, sync_state: { paused: true, adapter: { complete: true } } });
      const stored = await db.query(
        'SELECT s.total, s.branch_id, i.name, i.tax_rate_bp, p.method, p.amount FROM sales s ' +
        'JOIN sale_items i ON i.sale_id = s.id JOIN sale_payments p ON p.sale_id = s.id WHERE s.source_id = $1', [id]);
      expect(stored.rows).toEqual([{ total: 14950, branch_id: kadikoyId, name: 'Pide', tax_rate_bp: 1000, method: 'CASH', amount: 14950 }]);
    } finally {
      sync.fetchImpl = previous;
    }
  });
});
