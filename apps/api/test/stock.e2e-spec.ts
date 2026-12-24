/**
 * 49. aşama: stok (STOCK modülü).
 *
 * Modül kapalıyken ve satın alınmamışken uçlar çalışmaz. Depolar (şubede tek
 * satış deposu), birimler, kategoriler, ürün kartı; hareket defteri (birim
 * çevirisi, eşzamanlı yazım, elle düzeltme, sıfırlama), stok girişi, stok
 * durumu, zayi, kritik stok bildirimi, içe ve dışa aktarma. Şube kapsamı ve
 * hesaplar arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniqueVkn } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface Person {
  token: string;
  membershipId: string;
}

describe('stok', () => {
  let app: INestApplication;
  let db: Client;
  let uploadDir: string;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü
  let kmgr: Person; // Kadıköy şube müdürü
  let sl: Person; // Merkez vardiya sorumlusu
  let staff: Person; // Merkez personeli
  let unit: Record<string, string>; // kısaltma -> kimlik
  let merkezDepo: string;
  let sogukDepo: string;
  let kadikoyDepo: string;
  let catKuru: string;
  let catIcecek: string;
  let un: string; // stok birimi g
  let sut: string; // stok birimi L, gösterim ml
  let bardak: string; // stok birimi adet
  let reason: Record<string, string>;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D0 = istDay(0);
  const D1 = istDay(1);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('stok'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const allNotes = async (p: { token: string }, kind = 'STOCK_CRITICAL') => ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };
  const enter = (p: { token: string }, warehouseId: string, lines: object[], extra: object = {}) => api(p).post('/stock/entries').send({ warehouseId, lines, ...extra });
  const waste = (p: { token: string }, warehouseId: string, lines: object[], extra: object = {}) => api(p).post('/stock/wastes').send({ warehouseId, lines, ...extra });

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'stok-foto-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Stok Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    sl = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('modül', () => {
    it('varsayılan kapalıdır: uçlar 403 MODULE_DISABLED döner ve hiçbir şey yazılmaz', async () => {
      const me = await api(A).get('/me/access').expect(200);
      expect(me.body.modules.STOCK).toBe(false);
      for (const res of [
        await api(A).get('/stock/meta'),
        await api(A).get('/stock/overview'),
        await api(A).get('/stock/units'),
        await api(A).get('/stock/warehouses'),
        await api(A).get('/stock/products').query({ businessId: A.businessId }),
        await api(A).get('/stock/levels'),
        await api(A).get('/stock/movements'),
        await api(A).get('/stock/entries/export').query({ format: 'csv' }),
        await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: A.businessId, name: 'Deneme', unitId: A.businessId }),
        await api(bm).post('/stock/entries').send({ warehouseId: A.businessId, lines: [{ productId: A.businessId, quantity: 1, unitId: A.businessId }] }),
        await api(sl).post('/stock/wastes').send({ warehouseId: A.businessId, lines: [{ productId: A.businessId, quantity: 1, unitId: A.businessId, reasonId: A.businessId }] }),
        await api(A).post('/stock/reset').send({ warehouseId: A.businessId, confirm: 'SIFIRLA', reason: 'deneme amaçlı' }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
      }
      // İzni hiç olmayan personel: modülden bağımsız 403.
      const none = await api(staff).get('/stock/levels').expect(403);
      expect(none.body.code).toBeUndefined();
      for (const table of ['stock_units', 'stock_warehouses', 'stock_waste_reasons']) {
        const rows = await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE account_id = $1`, [A.accountId]);
        expect({ table, n: rows.rows[0].n }).toEqual({ table, n: 0 });
      }
      // Modülü olmayan kişinin bildirim tercihlerinde stok kategorisi görünmez.
      const prefs = await api(A).get('/notifications/preferences').expect(200);
      expect(prefs.body.categories.map((c: any) => c.code)).not.toContain('STOCK');
    });

    it('denemede açılır; modül listesinde adı ve şube başı ücretiyle görünür', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const me = await api(A).get('/me/access').expect(200);
      expect(me.body.modules.STOCK).toBe(true);
      const list = await api(A).get('/modules').expect(200);
      expect(list.body.find((m: any) => m.key === 'STOCK')).toMatchObject({ label: 'Stok', enabled: true, defaultEnabled: false, monthlyPerBranchKurus: 36_000 });
      const plans = await request(app.getHttpServer()).get('/billing/plans').expect(200);
      expect(plans.body.modules.find((m: any) => m.key === 'STOCK')).toMatchObject({ monthlyPerBranchKurus: 36_000, requires: [] });
      const meta = await api(A).get('/stock/meta').expect(200);
      // 50. aşamadan sonra ayrılmış hareket türü kalmadı (satış, sayım düzeltmesi ve transfer çalışıyor).
      expect(meta.body.movementTypes.filter((t: any) => t.reserved).map((t: any) => t.key)).toEqual([]);
      expect(meta.body.resetConfirmWord).toBe('SIFIRLA');
      const prefs = await api(A).get('/notifications/preferences').expect(200);
      expect(prefs.body.categories.find((c: any) => c.code === 'STOCK')).toMatchObject({ label: 'Stok' });
    });

    it('izinler rollere dağılmıştır', async () => {
      // Personel hiçbir stok ucuna giremez.
      await api(staff).get('/stock/levels').expect(403);
      await api(staff).get('/stock/wastes').expect(403);
      await api(staff).get('/stock/products/lookup').query({ businessId: A.businessId }).expect(403);
      // Vardiya sorumlusu yalnızca zayi girer ve zayi listesini görür.
      await api(sl).get('/stock/levels').expect(403);
      await api(sl).get('/stock/movements').expect(403);
      await api(sl).get('/stock/entries').expect(403);
      await api(sl).get('/stock/overview').expect(403);
      await api(sl).get('/stock/wastes').expect(200);
      await api(sl).get('/stock/products/lookup').query({ businessId: A.businessId }).expect(200);
      // Şube müdürü görür, giriş ve zayi yapar; kart tanımlayamaz, düzeltemez.
      await api(bm).get('/stock/levels').expect(200);
      await api(bm).get('/stock/overview').expect(200);
      await api(bm).post('/stock/categories').send({ businessId: A.businessId, name: 'Olmaz' }).expect(403);
      await api(bm).post('/stock/adjustments').send({ warehouseId: A.branchId, productId: A.branchId, newQuantity: 1, reasonCode: 'COUNT_DIFF' }).expect(403);
      const prefs = await api(sl).get('/notifications/preferences').expect(200);
      expect(prefs.body.categories.map((c: any) => c.code)).not.toContain('STOCK');
    });
  });

  // -------------------------------------------------------------------------
  describe('satın alınmamış modül', () => {
    let paidApp: INestApplication;
    afterAll(() => paidApp?.close());

    it('ücretli abonelikte satın alınmadıysa açılamaz (402) ve uçlar çalışmaz', async () => {
      paidApp = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
      const u = await signup(paidApp, 'Abone Stok', undefined, { salesModule: false });
      const pa = () => as(paidApp, u.token, u.accountId);
      await pa()
        .put('/billing/profile')
        .send({ partyType: 'CORPORATE', name: 'Stok Gıda Ltd. Şti.', taxOffice: 'Konak', address: 'Örnek Mah. Deneme Sok. No: 1', city: 'İzmir', email: 'fatura@ornek.test', taxId: uniqueVkn() })
        .expect(200);
      await pa().put('/modules/STOCK').send({ enabled: true }).expect(200);
      await pa().get('/stock/levels').expect(200);
      // Yalnızca satış modülüyle abone olunca stok durur.
      await pa().post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: ['SALES'] }).expect(200);
      const off = await pa().get('/stock/levels');
      expect(off.status).toBe(403);
      expect(off.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
      await pa().put('/modules/STOCK').send({ enabled: false }).expect(200);
      const res = await pa().put('/modules/STOCK').send({ enabled: true }).expect(402);
      expect(res.body).toMatchObject({ code: 'MODULE_NOT_PURCHASED', module: 'STOCK' });
      // Satın alınınca farkı çekilir ve açılır: 360 TL + KDV.
      const add = await pa().post('/billing/modules').send({ modules: ['SALES', 'STOCK'] }).expect(200);
      expect(add.body).toMatchObject({ status: 'UPDATED', added: ['STOCK'] });
      expect(add.body.chargedKurus).toBe(36_000 * 1.2);
      await pa().get('/stock/levels').expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('tanımlar', () => {
    it('A·P-58/45 ve /51 özel birimlerle çakışınca oranlar korunur, kısaltma boşa çıkınca hazır birim gelir', async () => {
      const c = await signup(app, 'Ölçü denemesi');
      await api(c, c).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const list = async () => (await api(c, c).get('/stock/units').expect(200)).body.items;
      await list();
      // Yükseltme öncesindeki özel kayıtlar. Başka bir hesabın birimlerine dokunulmaz.
      await db.query(`UPDATE stock_units SET system_key = NULL, name = 'Özel ' || abbreviation, ratio = 2
        WHERE account_id = $1 AND system_key IN ('MG', 'MM')`, [c.accountId]);
      const existing = await list();
      expect(existing).toHaveLength(12);
      for (const abbreviation of ['mg', 'mm']) {
        expect(existing).toContainEqual(expect.objectContaining({ abbreviation, builtin: false, ratio: 2 }));
      }
      const old = existing.find((u: { abbreviation: string }) => u.abbreviation === 'mg');
      await api(c, c).post('/stock/units/' + old.id + '/archive').expect(200);
      expect(await list()).toContainEqual(expect.objectContaining({ abbreviation: 'mg', builtin: true, ratio: 0.001 }));
      await api(c, c).post('/stock/units/' + old.id + '/restore').expect(409);
    });

    it('on iki hazır birim bir kez oluşur; özel birim eklenir, hazır birimin oranı değişmez', async () => {
      const first = await api(A).get('/stock/units').expect(200);
      expect(first.body.canManage).toBe(true);
      expect(first.body.items).toHaveLength(12);
      expect(first.body.items.every((u: any) => u.builtin)).toBe(true);
      expect(first.body.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ abbreviation: 'mg', family: 'WEIGHT', ratio: 0.001 }),
        expect.objectContaining({ abbreviation: 'mm', family: 'LENGTH', ratio: 0.1 }),
      ]));
      await api(A).post('/stock/units').send({ name: 'Deneme', abbreviation: 'MG', family: 'PIECE', ratio: 3 }).expect(409);
      const again = await api(A).get('/stock/units').expect(200);
      expect(again.body.items.map((u: any) => u.id)).toEqual(first.body.items.map((u: any) => u.id));
      unit = Object.fromEntries(first.body.items.map((u: any) => [u.abbreviation, u.id]));
      expect(Object.keys(unit)).toEqual(expect.arrayContaining(['g', 'kg', 'ml', 'cl', 'lt', 'adet', 'cm', 'm']));

      const koli = await api(A).post('/stock/units').send({ name: 'Koli', abbreviation: 'koli', family: 'PIECE', ratio: 24 }).expect(201);
      expect(koli.body).toMatchObject({ name: 'Koli', builtin: false, ratio: 24, example: '1 koli = 24 adet' });
      unit.koli = koli.body.id;
      await api(A).post('/stock/units').send({ name: 'koli', abbreviation: 'kl', family: 'PIECE', ratio: 12 }).expect(409);
      await api(A).post('/stock/units').send({ name: 'Sıfır', abbreviation: 'sf', family: 'PIECE', ratio: 0 }).expect(400);
      await api(A).patch(`/stock/units/${unit.kg}`).send({ ratio: 999 }).expect(400);
      await api(A).post(`/stock/units/${unit.kg}/archive`).expect(400);
      // Şube müdürü birimleri görür ama değiştiremez.
      const seen = await api(bm).get('/stock/units').expect(200);
      expect(seen.body.canManage).toBe(false);
      await api(bm).post('/stock/units').send({ name: 'Paket', abbreviation: 'pk', family: 'PIECE', ratio: 6 }).expect(403);
    });

    it('her şubeye bir satış deposu açılır; şubede her zaman tek satış deposu olur', async () => {
      const list = await api(A).get('/stock/warehouses').expect(200);
      expect(list.body.items).toHaveLength(2);
      expect(list.body.items.every((w: any) => w.name === 'Ana Depo' && w.isSales)).toBe(true);
      merkezDepo = list.body.items.find((w: any) => w.branchId === A.branchId).id;
      kadikoyDepo = list.body.items.find((w: any) => w.branchId === kadikoyId).id;

      const soguk = await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Depo' }).expect(201);
      expect(soguk.body.isSales).toBe(false);
      sogukDepo = soguk.body.id;
      await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'soğuk depo' }).expect(409);
      // Satış deposu taşınır: eskisi kendiliğinden kapanır.
      await api(A).patch(`/stock/warehouses/${sogukDepo}`).send({ isSales: true }).expect(200);
      let rows = await db.query(`SELECT id FROM stock_warehouses WHERE branch_id = $1 AND is_sales`, [A.branchId]);
      expect(rows.rows.map((r) => r.id)).toEqual([sogukDepo]);
      // Satış deposu kapatılamaz ve arşivlenemez.
      await api(A).patch(`/stock/warehouses/${sogukDepo}`).send({ isSales: false }).expect(400);
      await api(A).post(`/stock/warehouses/${sogukDepo}/archive`).expect(400);
      await api(A).patch(`/stock/warehouses/${merkezDepo}`).send({ isSales: true }).expect(200);
      rows = await db.query(`SELECT id FROM stock_warehouses WHERE branch_id = $1 AND is_sales`, [A.branchId]);
      expect(rows.rows.map((r) => r.id)).toEqual([merkezDepo]);
      // Veritabanı da ikinci satış deposuna izin vermez.
      await expect(db.query(`UPDATE stock_warehouses SET is_sales = true WHERE id = $1`, [sogukDepo])).rejects.toThrow(/stock_warehouses_one_sales_per_branch/);
      // Arşivle ve geri al.
      const temp = await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Geçici' }).expect(201);
      await api(A).post(`/stock/warehouses/${temp.body.id}/archive`).expect(200);
      expect((await api(A).get('/stock/warehouses').expect(200)).body.items.map((w: any) => w.name)).not.toContain('Geçici');
      expect((await api(A).get('/stock/warehouses').query({ includeArchived: true }).expect(200)).body.items.map((w: any) => w.name)).toContain('Geçici');
      await api(A).post(`/stock/warehouses/${temp.body.id}/restore`).expect(200);
      await api(A).post(`/stock/warehouses/${temp.body.id}/archive`).expect(200);
      expect((await auditActions('stock.warehouse_saved')).length).toBeGreaterThanOrEqual(4);
    });

    it('şube müdürü yalnızca kendi şubesinin depolarını görür ve depo açamaz', async () => {
      const mine = await api(bm).get('/stock/warehouses').expect(200);
      expect(mine.body.items.map((w: any) => w.id).sort()).toEqual([merkezDepo, sogukDepo].sort());
      expect(mine.body.branches).toEqual([expect.objectContaining({ id: A.branchId, canManage: false })]);
      const other = await api(kmgr).get('/stock/warehouses').expect(200);
      expect(other.body.items.map((w: any) => w.id)).toEqual([kadikoyDepo]);
      await api(bm).get('/stock/warehouses').query({ branchId: kadikoyId }).expect(403);
      await api(bm).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Bar' }).expect(403);
    });

    it('kategoriler ve zayi nedenleri yönetilir', async () => {
      catKuru = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: '  Kuru   gıda ' }).expect(201)).body.id;
      catIcecek = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'İçecek' }).expect(201)).body.id;
      await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'kuru gıda' }).expect(409);
      await api(A).patch(`/stock/categories/${catKuru}`).send({ name: 'Kuru Gıda' }).expect(200);
      await api(A).post('/stock/categories/reorder').send({ businessId: A.businessId, ids: [catIcecek, catKuru] }).expect(200);
      const cats = await api(A).get('/stock/categories').query({ businessId: A.businessId }).expect(200);
      expect(cats.body.items.map((c: any) => c.name)).toEqual(['İçecek', 'Kuru Gıda']);
      const bos = await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Boş' }).expect(201);
      await api(A).post(`/stock/categories/${bos.body.id}/archive`).expect(200);
      await api(A).post(`/stock/categories/${bos.body.id}/restore`).expect(200);
      await api(A).post(`/stock/categories/${bos.body.id}/archive`).expect(200);

      const reasons = await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200);
      expect(reasons.body.items).toHaveLength(6);
      reason = Object.fromEntries(reasons.body.items.map((r: any) => [r.name, r.id]));
      const made = await api(A).post('/stock/waste-reasons').send({ businessId: A.businessId, name: 'Personel yemeği' }).expect(201);
      reason['Personel yemeği'] = made.body.id;
      await api(A).post('/stock/waste-reasons').send({ businessId: A.businessId, name: 'personel yemeği' }).expect(409);
      await api(bm).post('/stock/waste-reasons').send({ businessId: A.businessId, name: 'Olmaz' }).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('ürün kartı', () => {
    it('eklenir: stok kodu kendiliğinden verilir, ad ve barkod tekildir', async () => {
      const made = await api(A)
        .post('/stock/products')
        .send({ businessId: A.businessId, categoryId: catKuru, name: '  Un   (tip 1) ', unitId: unit.g, displayUnitId: unit.kg, criticalLevel: 5000, listPrice: 2, barcodes: ['8690000000017', ' 8690000000024 '], brand: 'Söke', notes: 'Kuru yerde saklanır.' })
        .expect(201);
      expect(made.body).toMatchObject({ name: 'Un (tip 1)', code: 'ST000001', type: 'RAW', typeLabel: 'Hammadde', criticalLevel: 5000, barcodes: ['8690000000017', '8690000000024'], brand: 'Söke', lastCost: null });
      expect(made.body.unit.abbreviation).toBe('g');
      expect(made.body.displayUnit.abbreviation).toBe('kg');
      un = made.body.id;
      sut = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catIcecek, name: 'Süt', unitId: unit.lt, displayUnitId: unit.ml, code: 'sut-01', type: 'RAW' }).expect(201)).body.id;
      const b = await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Karton bardak', unitId: unit.adet, type: 'FINISHED', criticalLevel: 100 }).expect(201);
      expect(b.body.code).toBe('ST000002');
      bardak = b.body.id;

      await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'un (TİP 1)', unitId: unit.g }).expect(409);
      await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Şeker', unitId: unit.g, barcodes: ['8690000000017'] }).expect(409);
      await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Şeker', unitId: unit.g, code: 'SUT-01' }).expect(409);
      // Gösterim birimi stok birimiyle aynı aileden olmalı.
      await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Şeker', unitId: unit.g, displayUnitId: unit.lt }).expect(400);
      await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Şeker', unitId: unit.g, criticalLevel: 10, maxLevel: 5 }).expect(400);
      await api(bm).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Şeker', unitId: unit.g }).expect(403);
      expect((await auditActions('stock.product_created')).length).toBe(3);
    });

    it('listelenir, aranır (barkodla da), düzeltilir, arşivlenir ve geri alınır', async () => {
      const list = await api(A).get('/stock/products').query({ businessId: A.businessId }).expect(200);
      expect(list.body.items.map((p: any) => p.name)).toEqual(['Süt', 'Karton bardak', 'Un (tip 1)']);
      expect(list.body.total).toMatchObject({ count: 3, archivedCount: 0 });
      // Hiç hareket görmemiş ürün kritik sayılmaz (şube o ürünü henüz taşımıyor).
      expect(list.body.items.find((p: any) => p.id === un)).toMatchObject({ quantity: 0, critical: false });
      expect(list.body.items.find((p: any) => p.id === sut)).toMatchObject({ critical: false });
      const byBarcode = await api(A).get('/stock/products').query({ businessId: A.businessId, q: '8690000000024' }).expect(200);
      expect(byBarcode.body.items.map((p: any) => p.id)).toEqual([un]);
      const byType = await api(A).get('/stock/products').query({ businessId: A.businessId, type: 'FINISHED' }).expect(200);
      expect(byType.body.items.map((p: any) => p.id)).toEqual([bardak]);

      const upd = await api(A).patch(`/stock/products/${sut}`).send({ name: 'Süt (tam yağlı)', criticalLevel: 10, barcodes: ['8690000000031'], listPrice: 4500 }).expect(200);
      expect(upd.body).toMatchObject({ name: 'Süt (tam yağlı)', code: 'SUT-01', criticalLevel: 10, barcodes: ['8690000000031'], listPrice: 4500 });
      await api(A).patch(`/stock/products/${sut}`).send({ name: 'Un (tip 1)' }).expect(409);

      const lookup = await api(sl).get('/stock/products/lookup').query({ businessId: A.businessId }).expect(200);
      expect(lookup.body.items.find((p: any) => p.id === un)).toMatchObject({ code: 'ST000001', barcodes: ['8690000000017', '8690000000024'], family: 'WEIGHT', lastCost: null });

      const temp = await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name: 'Geçici ürün', unitId: unit.adet }).expect(201);
      // Barkodlar yazıldığı sırada kalır; eklenen ya da yeri değişen de.
      const kept = async () => (await api(A).get('/stock/products').query({ businessId: A.businessId, q: 'Geçici ürün' }).expect(200)).body.items[0].barcodes;
      const typed = Array.from({ length: 10 }, (_, i) => `88${(i * 7) % 10}00${i}`);
      for (const barcodes of [typed.slice(2), typed, [...typed].reverse()]) {
        await api(A).patch(`/stock/products/${temp.body.id}`).send({ barcodes }).expect(200);
        expect(await kept()).toEqual(barcodes);
      }
      // Eski kayıtlarda ekleme anı aynıdır: sıra barkoda göredir, okumadan okumaya değişmez.
      await db.query('UPDATE stock_product_barcodes SET created_at = now() WHERE product_id = $1', [temp.body.id]);
      expect(await kept()).toEqual([...typed].sort());
      await api(A).patch(`/stock/products/${temp.body.id}`).send({ barcodes: [] }).expect(200);
      await api(A).post(`/stock/products/${temp.body.id}/archive`).expect(200);
      expect((await api(A).get('/stock/products').query({ businessId: A.businessId }).expect(200)).body.items).toHaveLength(3);
      const arch = await api(A).get('/stock/products').query({ businessId: A.businessId, archived: true }).expect(200);
      expect(arch.body.items.map((p: any) => p.name)).toEqual(['Geçici ürün']);
      await api(A).post(`/stock/products/${temp.body.id}/restore`).expect(200);
      await api(A).post(`/stock/products/${temp.body.id}/archive`).expect(200);
      // Kategorisinde ürün olan kategori arşivlenemez.
      await api(A).post(`/stock/categories/${catKuru}/archive`).expect(409);
    });
  });

  // -------------------------------------------------------------------------
  describe('stok girişi ve hareket defteri', () => {
    let entryId: string;

    it('giriş birim çevirisiyle stoka yazılır; son alış fiyatı stok birimine çevrilir', async () => {
      // 25 kg un, kilosu 18,00 TL: stokta 25.000 g; gram fiyatı 1,8 kuruş.
      const res = await enter(bm, merkezDepo, [
        { productId: un, quantity: 25, unitId: unit.kg, unitPrice: 1800 },
        { productId: sut, quantity: 12000, unitId: unit.ml, unitPrice: 4 },
        { productId: bardak, quantity: 2, unitId: unit.koli },
      ], { entryDate: D1, supplierName: '  Bereket   Toptan ', invoiceNo: 'BT2026000123', note: 'Haftalık sipariş' }).expect(201);
      entryId = res.body.id;
      expect(res.body).toMatchObject({ entryDate: D1, supplierName: 'Bereket Toptan', invoiceNo: 'BT2026000123', status: 'ACTIVE', totalAmount: 25 * 1800 + 12000 * 4, canCancel: true });
      expect(res.body.lines.map((l: any) => [l.productName, l.quantity, l.unit, l.baseQuantity, l.baseUnit, l.lineTotal, l.baseCost, l.previousCost])).toEqual([
        ['Un (tip 1)', 25, 'kg', 25000, 'g', 45000, 1.8, null],
        ['Süt (tam yağlı)', 12000, 'ml', 12, 'lt', 48000, 4000, null],
        ['Karton bardak', 2, 'koli', 48, 'adet', null, null, null],
      ]);
      expect(await level(merkezDepo, un)).toBe(25000);
      expect(await level(merkezDepo, sut)).toBe(12);
      expect(await level(merkezDepo, bardak)).toBe(48);
      const card = await api(A).get(`/stock/products/${un}`).expect(200);
      expect(card.body.product).toMatchObject({ lastCost: 1.8, lastCostAt: D1 });
      expect(card.body.summary).toMatchObject({ quantity: 25000, stockValue: 45000, critical: false, movementCount: 1, entryCount: 1 });
      expect(card.body.summary.lastEntry).toMatchObject({ entryId, supplierName: 'Bereket Toptan', quantity: 25, unit: 'kg', unitPrice: 1800 });
      expect(card.body.levels.find((l: any) => l.warehouseId === merkezDepo)).toMatchObject({ quantity: 25000, isSales: true });
      expect((await auditActions('stock.entry_created'))[0].meta).toMatchObject({ lineCount: 3, supplierName: 'Bereket Toptan' });
    });

    it('geçersiz girişler reddedilir', async () => {
      // Aile uyuşmazlığı: un litreyle girilemez.
      await enter(bm, merkezDepo, [{ productId: un, quantity: 1, unitId: unit.lt }]).expect(400);
      await enter(bm, merkezDepo, [{ productId: un, quantity: 0, unitId: unit.kg }]).expect(400);
      await enter(bm, merkezDepo, [{ productId: un, quantity: -1, unitId: unit.kg }]).expect(400);
      await enter(bm, merkezDepo, []).expect(400);
      await enter(bm, merkezDepo, [{ productId: un, quantity: 1, unitId: unit.kg }], { entryDate: istDay(-2) }).expect(400);
      // Başka şubenin deposu ve yetkisiz roller.
      await enter(bm, kadikoyDepo, [{ productId: un, quantity: 1, unitId: unit.kg }]).expect(403);
      await enter(sl, merkezDepo, [{ productId: un, quantity: 1, unitId: unit.kg }]).expect(403);
      expect(await level(merkezDepo, un)).toBe(25000);
    });

    it('giriş listesi süzülür, toplam verir ve Excel ile CSV olarak iner', async () => {
      await enter(A, kadikoyDepo, [{ productId: un, quantity: 10, unitId: unit.kg, unitPrice: 1750 }], { supplierName: 'Anadolu Gıda' }).expect(201);
      const all = await api(A).get('/stock/entries').expect(200);
      expect(all.body.count).toBe(4);
      expect(all.body.total).toEqual({ lineCount: 4, entryCount: 2, amount: 45000 + 48000 + 17500, unpricedCount: 1 });
      expect(all.body.suppliers).toEqual(['Anadolu Gıda', 'Bereket Toptan']);
      const mine = await api(bm).get('/stock/entries').expect(200);
      expect(mine.body.count).toBe(3);
      const filtered = await api(A).get('/stock/entries').query({ supplier: 'bereket', productId: un }).expect(200);
      expect(filtered.body.items).toEqual([expect.objectContaining({ productName: 'Un (tip 1)', quantity: 25, unit: 'kg', unitPrice: 1800, lineTotal: 45000, invoiceNo: 'BT2026000123', branchId: A.branchId })]);
      const byInvoice = await api(A).get('/stock/entries').query({ q: 'bt2026' }).expect(200);
      expect(byInvoice.body.count).toBe(3);
      const day = await api(A).get('/stock/entries').query({ from: D0, to: D0 }).expect(200);
      expect(day.body.count).toBe(1);
      await api(A).get('/stock/entries').query({ from: D0, to: D1 }).expect(400);

      const csv = await api(A).get('/stock/entries/export').query({ format: 'csv' }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('Tedarikçi');
      expect(csv.text).toContain('Bereket Toptan');
      const xlsx = await api(A).get('/stock/entries/export').query({ format: 'xlsx' }).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect((await auditActions('report.exported')).some((a) => a.entityId === 'stock-entries')).toBe(true);
    });

    it('elle düzeltme bakiyenin üzerine yazmaz: gerekçeli ayrı bir hareket yazar', async () => {
      // Gerekçe zorunlu; "Diğer" açıklama ister.
      await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: 45 }).expect(400);
      await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: 45, reasonCode: 'OTHER' }).expect(400);
      await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: -1, reasonCode: 'COUNT_DIFF' }).expect(400);
      const res = await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: 45, reasonCode: 'COUNT_DIFF', note: 'Raf sayımı' }).expect(200);
      expect(res.body).toMatchObject({ changed: true, quantity: 45, difference: -3 });
      expect(await level(merkezDepo, bardak)).toBe(45);
      // Başka birimle: 2 koli = 48 adet.
      const up = await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: 2, unitId: unit.koli, reasonCode: 'WRONG_ENTRY' }).expect(200);
      expect(up.body).toMatchObject({ changed: true, quantity: 48, difference: 3 });
      // Fark yoksa hareket yazılmaz.
      const same = await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: bardak, newQuantity: 48, reasonCode: 'COUNT_DIFF' }).expect(200);
      expect(same.body).toMatchObject({ changed: false });
      const moves = await api(A).get('/stock/movements').query({ productId: bardak }).expect(200);
      expect(moves.body.items.map((m: any) => [m.type, m.quantity, m.balanceAfter, m.reasonLabel])).toEqual([
        ['ADJUSTMENT', 3, 48, 'Hatalı giriş'],
        ['ADJUSTMENT', -3, 45, 'Sayım farkı'],
        ['PURCHASE', 48, 48, null],
      ]);
      expect(moves.body.items[1]).toMatchObject({ note: 'Raf sayımı', createdByName: 'Hesap Sahibi', typeLabel: 'Elle düzeltme' });
      expect(moves.body.byType.find((t: any) => t.type === 'ADJUSTMENT')).toMatchObject({ count: 2, quantity: 0 });
      expect((await auditActions('stock.adjusted')).map((a) => a.meta.difference).sort()).toEqual([-3, 3]);
      // Veritabanı da gerekçesiz düzeltme hareketine izin vermez.
      await expect(
        db.query(
          `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'ADJUSTMENT', 1, 49, 1, $6, now(), 'ADJUSTMENT', 'x')`,
          [A.accountId, A.businessId, A.branchId, merkezDepo, bardak, unit.adet],
        ),
      ).rejects.toThrow(/stock_movements_reason_check/);
    });

    it('uygulama rolü hareket satırını değiştiremez ve silemez', async () => {
      const appDb = new Client({ connectionString: testEnv().appUrl });
      await appDb.connect();
      try {
        await appDb.query(`SELECT set_config('app.account_id', $1, false)`, [A.accountId]).catch(() => undefined);
        await expect(appDb.query(`UPDATE stock_movements SET quantity = 1`)).rejects.toThrow(/permission denied/);
        await expect(appDb.query(`DELETE FROM stock_movements`)).rejects.toThrow(/permission denied/);
      } finally {
        await appDb.end();
      }
    });

    it('aynı ürüne aynı anda yazılan hareketler bakiyeyi bozmaz', async () => {
      const before = await level(merkezDepo, un);
      const jobs = [
        ...Array.from({ length: 12 }, () => waste(sl, merkezDepo, [{ productId: un, quantity: 100, unitId: unit.g, reasonId: reason['Bozuldu'] ?? Object.values(reason)[0] }])),
        ...Array.from({ length: 6 }, () => enter(bm, merkezDepo, [{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 1800 }])),
        ...Array.from({ length: 4 }, (_, i) => api(A).post('/stock/adjustments').send({ warehouseId: sogukDepo, productId: un, newQuantity: 500 + i, reasonCode: 'COUNT_DIFF' })),
      ];
      const results = await Promise.all(jobs);
      expect(results.map((r) => r.status).filter((s) => s >= 400)).toEqual([]);
      expect(await level(merkezDepo, un)).toBe(before - 12 * 100 + 6 * 1000);
      // Her depoda: bakiye = hareketlerin toplamı; her hareketin "sonraki bakiye"si kendinden öncekilerin toplamı.
      const check = await db.query(
        `SELECT m.warehouse_id, m.product_id, m.balance_after::float8 AS after,
                sum(m.quantity) OVER (PARTITION BY m.warehouse_id, m.product_id ORDER BY m.created_at, m.id)::float8 AS running
         FROM stock_movements m WHERE m.account_id = $1`,
        [A.accountId],
      );
      expect(check.rows.length).toBeGreaterThan(20);
      expect(check.rows.filter((r) => r.after !== r.running)).toEqual([]);
      const totals = await db.query(
        `SELECT l.warehouse_id, l.product_id, l.quantity::float8 AS q, coalesce((SELECT sum(quantity) FROM stock_movements m WHERE m.warehouse_id = l.warehouse_id AND m.product_id = l.product_id), 0)::float8 AS s
         FROM stock_levels l WHERE l.account_id = $1`,
        [A.accountId],
      );
      expect(totals.rows.filter((r) => r.q !== r.s)).toEqual([]);
    });

    it('giriş iptal edilince ters hareket yazılır ve son alış fiyatı geri döner', async () => {
      // Daha pahalı yeni bir giriş: gram fiyatı 2,1 kuruş olur.
      const pricey = await enter(bm, merkezDepo, [{ productId: un, quantity: 5, unitId: unit.kg, unitPrice: 2100 }]).expect(201);
      expect(pricey.body.lines[0]).toMatchObject({ baseCost: 2.1, previousCost: 1.8 });
      expect((await api(A).get(`/stock/products/${un}`).expect(200)).body.product.lastCost).toBe(2.1);
      const before = await level(merkezDepo, un);
      await api(bm).post(`/stock/entries/${pricey.body.id}/cancel`).send({ reason: 'x' }).expect(400);
      await api(kmgr).post(`/stock/entries/${pricey.body.id}/cancel`).send({ reason: 'Yanlış depo' }).expect(403);
      const cancelled = await api(bm).post(`/stock/entries/${pricey.body.id}/cancel`).send({ reason: 'Yanlış fatura girildi' }).expect(200);
      expect(cancelled.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Yanlış fatura girildi', cancelledByName: 'Müdür Merkez', canCancel: false });
      await api(bm).post(`/stock/entries/${pricey.body.id}/cancel`).send({ reason: 'Yine' }).expect(409);
      expect(await level(merkezDepo, un)).toBe(before - 5000);
      expect((await api(A).get(`/stock/products/${un}`).expect(200)).body.product.lastCost).toBe(1.8);
      const moves = await api(A).get('/stock/movements').query({ productId: un, types: 'PURCHASE_REVERSAL' }).expect(200);
      expect(moves.body.items).toEqual([expect.objectContaining({ quantity: -5000, typeLabel: 'Stok girişi iptali', sourceId: pricey.body.id, note: 'Yanlış fatura girildi' })]);
      // İptal edilen giriş toplamlara girmez, listede iptal olarak görünür.
      const list = await api(A).get('/stock/entries').query({ status: 'CANCELLED' }).expect(200);
      expect(list.body.items.map((l: any) => l.entryId)).toEqual([pricey.body.id]);
    });
  });

  // -------------------------------------------------------------------------
  describe('stok durumu', () => {
    it('depo depo bakiye, kritik işareti ve son alış fiyatıyla değer verir', async () => {
      const res = await api(A).get('/stock/levels').query({ branchId: A.branchId }).expect(200);
      expect(res.body.warehouses.map((w: any) => w.name)).toEqual(['Ana Depo', 'Soğuk Depo']);
      expect(res.body.branches).toEqual([expect.objectContaining({ id: A.branchId, canAdjust: true })]);
      const row = res.body.items.find((r: any) => r.productId === un);
      const main = await level(merkezDepo, un);
      const cold = await level(sogukDepo, un);
      expect(row.byWarehouse).toEqual([{ warehouseId: merkezDepo, quantity: main }, { warehouseId: sogukDepo, quantity: cold }]);
      expect(row).toMatchObject({ quantity: main + cold, lastCost: 1.8, stockValue: Math.round((main + cold) * 1.8), critical: false });
      const sutRow = res.body.items.find((r: any) => r.productId === sut);
      expect(sutRow).toMatchObject({ quantity: 12, stockValue: 48000 });
      // Fiyatı girilmemiş ürün değere girmez, ayrıca sayılır.
      expect(res.body.items.find((r: any) => r.productId === bardak)).toMatchObject({ quantity: 48, stockValue: null, critical: true });
      expect(res.body.total).toMatchObject({ count: 3, criticalCount: 1, unpricedCount: 1, stockValue: row.stockValue + 48000 });
      const crit = await api(A).get('/stock/levels').query({ branchId: A.branchId, critical: true }).expect(200);
      expect(crit.body.items.map((r: any) => r.productId)).toEqual([bardak]);
      const one = await api(A).get('/stock/levels').query({ warehouseId: sogukDepo, hideZero: true }).expect(200);
      expect(one.body.items.map((r: any) => r.productId)).toEqual([un]);
      const search = await api(A).get('/stock/levels').query({ q: 'sut-01' }).expect(200);
      expect(search.body.items.map((r: any) => r.productId)).toEqual([sut]);
      const csv = await api(A).get('/stock/levels/export').query({ branchId: A.branchId, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Soğuk Depo');
      expect(csv.text).toContain('Stok değeri (TL)');
    });

    it('şube müdürü yalnızca kendi şubesinin bakiyesini görür ve düzeltemez', async () => {
      const mine = await api(bm).get('/stock/levels').expect(200);
      expect(mine.body.warehouses.map((w: any) => w.id).sort()).toEqual([merkezDepo, sogukDepo].sort());
      expect(mine.body.branches).toEqual([expect.objectContaining({ id: A.branchId, canAdjust: false })]);
      const other = await api(kmgr).get('/stock/levels').expect(200);
      expect(other.body.warehouses.map((w: any) => w.id)).toEqual([kadikoyDepo]);
      expect(other.body.items.find((r: any) => r.productId === un).quantity).toBe(10000);
      await api(bm).get('/stock/levels').query({ branchId: kadikoyId }).expect(403);
      await api(bm).get('/stock/levels').query({ warehouseId: kadikoyDepo }).expect(400);
      const moves = await api(kmgr).get('/stock/movements').expect(200);
      expect(moves.body.items.every((m: any) => m.branchId === kadikoyId)).toBe(true);
      expect(moves.body.count).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  describe('zayi', () => {
    let wasteId: string;

    it('zayi stoktan düşer; tutar o andaki son alış fiyatıyla hesaplanır', async () => {
      const before = await level(merkezDepo, sut);
      const res = await waste(sl, merkezDepo, [
        { productId: sut, quantity: 1500, unitId: unit.ml, reasonId: reason['Personel yemeği'], note: 'Öğle servisi' },
        { productId: bardak, quantity: 3, unitId: unit.adet, reasonId: Object.values(reason)[0] },
      ], { wasteDate: D0 }).expect(201);
      expect(res.body.items).toHaveLength(2);
      wasteId = res.body.items.find((w: any) => w.productId === sut).id;
      // Vardiya sorumlusu stok görme yetkisi olmadığı için tutarı görmez.
      expect(res.body.items.every((w: any) => w.costAmount === null)).toBe(true);
      expect(res.body.items[0].batchId).toBe(res.body.items[1].batchId);
      expect(await level(merkezDepo, sut)).toBe(before - 1.5);
      const list = await api(A).get('/stock/wastes').query({ productId: sut }).expect(200);
      expect(list.body.items).toEqual([expect.objectContaining({ id: wasteId, quantity: 1500, unit: 'ml', baseQuantity: 1.5, baseUnit: 'lt', costAmount: 6000, reasonName: 'Personel yemeği', note: 'Öğle servisi', createdByName: 'Sorumlu Merkez', hasPhoto: false })]);
    });

    it('depodakinden fazlası 409 döner; zorlanırsa kaydedilir ve bakiye eksiye düşer', async () => {
      const short = await waste(sl, sogukDepo, [{ productId: sut, quantity: 2, unitId: unit.lt, reasonId: reason['Personel yemeği'] }]);
      expect(short.status).toBe(409);
      expect(short.body).toMatchObject({ code: 'INSUFFICIENT_STOCK', productId: sut, warehouseId: sogukDepo, available: 0 });
      await waste(sl, sogukDepo, [{ productId: sut, quantity: 2, unitId: unit.lt, reasonId: reason['Personel yemeği'] }], { force: true }).expect(201);
      expect(await level(sogukDepo, sut)).toBe(-2);
      const status = await api(A).get('/stock/levels').query({ branchId: A.branchId }).expect(200);
      expect(status.body.total.negativeCount).toBe(1);
      // Geçersizler.
      await waste(sl, merkezDepo, [{ productId: sut, quantity: 1, unitId: unit.kg, reasonId: reason['Personel yemeği'] }]).expect(400);
      await waste(sl, kadikoyDepo, [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId: reason['Personel yemeği'] }]).expect(403);
      await waste(staff, merkezDepo, [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId: reason['Personel yemeği'] }]).expect(403);
      await waste(sl, merkezDepo, [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId: un }]).expect(400);
    });

    it('nedene, ürüne ve güne göre toplanır; dosya olarak iner', async () => {
      const byReason = await api(A).get('/stock/wastes').query({ branchId: A.branchId }).expect(200);
      expect(byReason.body.groupBy).toBe('reason');
      expect(byReason.body.seesCost).toBe(true);
      const all = byReason.body.items.filter((w: any) => w.status === 'ACTIVE');
      expect(byReason.body.total.count).toBe(all.length);
      expect(byReason.body.total.cost).toBe(all.reduce((s: number, w: any) => s + (w.costAmount ?? 0), 0));
      expect(byReason.body.groups.reduce((s: number, g: any) => s + g.count, 0)).toBe(all.length);
      expect(byReason.body.groups.find((g: any) => g.label === 'Personel yemeği')).toMatchObject({ count: 2, cost: 6000 + 8000 });
      const byProduct = await api(A).get('/stock/wastes').query({ branchId: A.branchId, groupBy: 'product' }).expect(200);
      expect(byProduct.body.groups.find((g: any) => g.key === sut)).toMatchObject({ label: 'Süt (tam yağlı)', count: 2, quantity: 3.5, unit: 'lt', cost: 14000 });
      const byDay = await api(A).get('/stock/wastes').query({ branchId: A.branchId, groupBy: 'day' }).expect(200);
      expect(byDay.body.groups).toEqual([expect.objectContaining({ key: D0, count: all.length })]);
      const filtered = await api(A).get('/stock/wastes').query({ reasonId: reason['Personel yemeği'], q: 'öğle' }).expect(200);
      expect(filtered.body.items.map((w: any) => w.id)).toEqual([wasteId]);
      // Vardiya sorumlusu listeyi görür, tutarları görmez.
      const mine = await api(sl).get('/stock/wastes').expect(200);
      expect(mine.body).toMatchObject({ seesCost: false, canCreate: true });
      expect(mine.body.total.cost).toBeNull();
      expect(mine.body.items.every((w: any) => w.costAmount === null)).toBe(true);
      expect(mine.body.groups.every((g: any) => g.cost === null)).toBe(true);
      const csv = await api(A).get('/stock/wastes/export').query({ format: 'csv' }).expect(200);
      expect(csv.text).toContain('Personel yemeği');
    });

    it('fotoğraf eklenir, okunur ve kaldırılır', async () => {
      await api(sl).post(`/stock/wastes/${wasteId}/photo`).attach('photo', Buffer.from('fotoğraf değil'), 'x.png').expect(400);
      await api(staff).post(`/stock/wastes/${wasteId}/photo`).attach('photo', PNG, 'x.png').expect(403);
      await api(sl).post(`/stock/wastes/${wasteId}/photo`).attach('photo', PNG, 'x.png').expect(200);
      const got = await api(bm).get(`/stock/wastes/${wasteId}/photo`).expect(200);
      expect(got.headers['content-type']).toBe('image/png');
      await api(kmgr).get(`/stock/wastes/${wasteId}/photo`).expect(403);
      expect((await api(A).get('/stock/wastes').query({ productId: sut }).expect(200)).body.items.find((w: any) => w.id === wasteId).hasPhoto).toBe(true);
      await api(sl).delete(`/stock/wastes/${wasteId}/photo`).expect(204);
      await api(bm).get(`/stock/wastes/${wasteId}/photo`).expect(404);
    });

    it('iptal edilince miktar stoka geri yazılır', async () => {
      const before = await level(merkezDepo, sut);
      await api(kmgr).post(`/stock/wastes/${wasteId}/cancel`).send({ reason: 'Yanlış' }).expect(403);
      const res = await api(sl).post(`/stock/wastes/${wasteId}/cancel`).send({ reason: 'Yanlış ürün seçildi' }).expect(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Yanlış ürün seçildi', canCancel: false });
      await api(sl).post(`/stock/wastes/${wasteId}/cancel`).send({ reason: 'Yine' }).expect(409);
      expect(await level(merkezDepo, sut)).toBe(before + 1.5);
      const moves = await api(A).get('/stock/movements').query({ productId: sut, types: 'WASTE,WASTE_REVERSAL', warehouseId: merkezDepo }).expect(200);
      expect(moves.body.items.map((m: any) => [m.type, m.quantity])).toEqual([['WASTE_REVERSAL', 1.5], ['WASTE', -1.5]]);
      expect((await auditActions('stock.waste_cancelled'))).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  describe('kritik stok bildirimi', () => {
    it('yalnızca seviyenin altına inildiği anda, bir kez gönderilir', async () => {
      // Un: kritik seviye 5.000 g; bildirim şube toplamına bakar (iki depo birlikte).
      const total = (await level(merkezDepo, un)) + (await level(sogukDepo, un));
      expect(total).toBeGreaterThan(5000);
      const notes = async (p: { token: string }) => (await allNotes(p)).filter((n) => n.entityId === un);
      expect(await notes(A)).toHaveLength(0);
      const r = Object.values(reason)[0];
      // Seviyenin üstünde kalan çıkış bildirim üretmez.
      await waste(sl, merkezDepo, [{ productId: un, quantity: total - 5600, unitId: unit.g, reasonId: r }]).expect(201);
      expect(await notes(A)).toHaveLength(0);
      // Seviyeye inen çıkış: bir bildirim.
      await waste(sl, merkezDepo, [{ productId: un, quantity: 600, unitId: unit.g, reasonId: r }]).expect(201);
      const first = await notes(A);
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ entityType: 'STOCK_PRODUCT', entityId: un, link: `/panel/stok/durum?sube=${A.branchId}&kritik=1` });
      expect(first[0].title).toBe('Kritik stok: Un (tip 1) (Merkez)');
      expect(first[0].body).toContain('5.000 g');
      // Zaten kritikken yapılan çıkış yeniden bildirmez.
      await waste(sl, merkezDepo, [{ productId: un, quantity: 100, unitId: unit.g, reasonId: r }]).expect(201);
      expect(await notes(A)).toHaveLength(1);
      // Şubeyi stok görme yetkisiyle kapsayanlar alır: şube müdürü evet; diğer şube, vardiya sorumlusu, personel hayır.
      expect(await notes(bm)).toHaveLength(1);
      expect(await notes(kmgr)).toHaveLength(0);
      expect(await notes(sl)).toHaveLength(0);
      expect(await notes(staff)).toHaveLength(0);
      // Stok yeniden dolup tekrar düşerse yeni bir bildirim gider.
      await enter(bm, merkezDepo, [{ productId: un, quantity: 3, unitId: unit.kg, unitPrice: 1800 }]).expect(201);
      expect(await notes(A)).toHaveLength(1);
      await api(A).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: un, newQuantity: 1000, reasonCode: 'LOSS' }).expect(200);
      expect(await notes(A)).toHaveLength(2);
      const overview = await api(A).get('/stock/overview').query({ branchId: A.branchId }).expect(200);
      expect(overview.body.critical.map((c: any) => c.productId)).toEqual(expect.arrayContaining([un, bardak]));
    });
  });

  // -------------------------------------------------------------------------
  describe('içe ve dışa aktarma', () => {
    const rows = [
      { name: 'Şeker', category: 'Kuru Gıda', type: 'Hammadde', unit: 'g', displayUnit: 'kg', criticalLevel: '2000', listPrice: '0,05', barcodes: '8690000000100; 8690000000117', brand: 'Torku' },
      { name: 'Portakal suyu', category: 'Taze', type: 'mamul', unit: 'lt' },
      { code: 'SUT-01', name: 'Süt (tam yağlı)', criticalLevel: 15 },
      { name: '', category: 'Kuru Gıda', unit: 'g' },
      { name: 'Tuz', category: 'Kuru Gıda', unit: 'kova' },
      { name: 'Şeker', category: 'Kuru Gıda', unit: 'g' },
      { name: 'Çay', category: 'Kuru Gıda', unit: 'g', barcodes: '8690000000017' },
      { name: 'Kahve', category: 'Kuru Gıda', unit: 'g', type: 'bilinmez' },
    ];

    it('ürün kartları: önizleme hiçbir şey yazmaz, satır satır rapor verir', async () => {
      const before = await db.query(`SELECT count(*)::int AS n FROM stock_products WHERE account_id = $1`, [A.accountId]);
      const dry = await api(A).post('/stock/products/import').send({ businessId: A.businessId, dryRun: true, rows }).expect(200);
      expect(dry.body.dryRun).toBe(true);
      expect(dry.body.summary).toEqual({ total: 8, create: 2, update: 1, error: 5, newCategories: ['Taze'] });
      expect(dry.body.rows.map((r: any) => [r.row, r.action])).toEqual([[2, 'CREATE'], [3, 'CREATE'], [4, 'UPDATE'], [5, 'ERROR'], [6, 'ERROR'], [7, 'ERROR'], [8, 'ERROR'], [9, 'ERROR']]);
      expect(dry.body.rows[3].messages).toContain('Ürün adı zorunlu.');
      expect(dry.body.rows[4].messages[0]).toContain('kova');
      expect(dry.body.rows[5].messages[0]).toContain('2. satırda');
      expect(dry.body.rows[6].messages[0]).toContain('başka bir üründe');
      expect(dry.body.rows[7].messages[0]).toContain('Tip tanınmadı');
      const after = await db.query(`SELECT count(*)::int AS n FROM stock_products WHERE account_id = $1`, [A.accountId]);
      expect(after.rows[0].n).toBe(before.rows[0].n);
      expect((await api(A).get('/stock/categories').query({ businessId: A.businessId }).expect(200)).body.items.map((c: any) => c.name)).not.toContain('Taze');
      await api(bm).post('/stock/products/import').send({ businessId: A.businessId, dryRun: true, rows }).expect(403);
      await api(A).post('/stock/products/import').send({ businessId: A.businessId, dryRun: true, rows: [] }).expect(400);
    });

    it('ürün kartları: yazınca geçerli satırlar eklenir ya da güncellenir, hatalılar atlanır', async () => {
      const res = await api(A).post('/stock/products/import').send({ businessId: A.businessId, dryRun: false, rows }).expect(200);
      expect(res.body.summary).toMatchObject({ create: 2, update: 1, error: 5 });
      const list = await api(A).get('/stock/products').query({ businessId: A.businessId }).expect(200);
      const seker = list.body.items.find((p: any) => p.name === 'Şeker');
      expect(seker).toMatchObject({ type: 'RAW', criticalLevel: 2000, listPrice: 5, barcodes: ['8690000000100', '8690000000117'], brand: 'Torku' });
      expect(seker.code).toMatch(/^ST\d{6}$/);
      expect(seker.displayUnit.abbreviation).toBe('kg');
      expect(list.body.items.find((p: any) => p.name === 'Portakal suyu')).toMatchObject({ type: 'FINISHED', category: expect.objectContaining({ name: 'Taze' }) });
      // Güncellemede boş hücre "değiştirme" demektir.
      expect(list.body.items.find((p: any) => p.id === sut)).toMatchObject({ criticalLevel: 15, listPrice: 4500, barcodes: ['8690000000031'] });
      expect((await auditActions('stock.products_imported'))[0].meta).toMatchObject({ created: 2, updated: 1, skipped: 5 });
      // Dışa aktarılan dosya aynı başlıklarla geri okunabilir.
      const csv = await api(A).get('/stock/products/export').query({ businessId: A.businessId, format: 'csv' }).expect(200);
      expect(csv.text.split('\n')[0]).toContain('Stok kodu');
      expect(csv.text).toContain('Şeker');
    });

    it('açılış miktarları: önizleme, satır hataları ve yazma', async () => {
      const opening = [
        { name: 'Şeker', quantity: '12,5', unit: 'kg', unitPrice: '32,00' },
        { name: 'Portakal suyu', quantity: 8 },
        { code: 'ST000001', quantity: 5, unit: 'kg' },
        { name: 'Yok böyle ürün', quantity: 1 },
        { name: 'Karton bardak', quantity: 0 },
        { name: 'Şeker', quantity: 3 },
      ];
      const dry = await api(A).post('/stock/opening/import').send({ warehouseId: kadikoyDepo, dryRun: true, rows: opening }).expect(200);
      expect(dry.body.summary).toEqual({ total: 6, create: 2, skip: 1, error: 3 });
      expect(dry.body.rows.map((r: any) => r.action)).toEqual(['CREATE', 'CREATE', 'ERROR', 'ERROR', 'SKIP', 'ERROR']);
      // Un bu depoda zaten hareket görmüş: açılış yazılamaz.
      expect(dry.body.rows[2].messages[0]).toContain('hareketi var');
      const seker = (await api(A).get('/stock/products').query({ businessId: A.businessId, q: 'Şeker' }).expect(200)).body.items[0];
      expect(await level(kadikoyDepo, seker.id)).toBe(0);

      const res = await api(A).post('/stock/opening/import').send({ warehouseId: kadikoyDepo, dryRun: false, rows: opening }).expect(200);
      expect(res.body.summary.create).toBe(2);
      expect(await level(kadikoyDepo, seker.id)).toBe(12500);
      const card = await api(A).get(`/stock/products/${seker.id}`).expect(200);
      // Kilosu 32 TL: gram fiyatı 3,2 kuruş.
      expect(card.body.product.lastCost).toBe(3.2);
      const moves = await api(A).get('/stock/movements').query({ productId: seker.id }).expect(200);
      expect(moves.body.items).toEqual([expect.objectContaining({ type: 'OPENING', typeLabel: 'Açılış miktarı', quantity: 12500, enteredQuantity: 12.5, enteredUnit: 'kg', balanceAfter: 12500 })]);
      // İkinci kez yüklenirse aynı ürünler hata verir: açılış çift yazılmaz.
      const again = await api(A).post('/stock/opening/import').send({ warehouseId: kadikoyDepo, dryRun: false, rows: opening.slice(0, 2) }).expect(200);
      expect(again.body.summary).toMatchObject({ create: 0, error: 2 });
      expect(await level(kadikoyDepo, seker.id)).toBe(12500);
      await api(kmgr).post('/stock/opening/import').send({ warehouseId: kadikoyDepo, dryRun: true, rows: opening }).expect(403);
      const tpl = await api(A).get('/stock/opening/template').query({ warehouseId: kadikoyDepo, format: 'csv' }).expect(200);
      expect(tpl.text.split('\n')[0]).toContain('Miktar');
      expect(tpl.text).toContain('Şeker');
    });
  });

  // -------------------------------------------------------------------------
  describe('sıfırlama', () => {
    it('onay sözcüğü ve gerekçe ister; her ürün için hareket yazar ve kayda geçer', async () => {
      await api(bm).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'SIFIRLA', reason: 'Yetkisiz deneme' }).expect(403);
      await api(A).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'sıfırla', reason: 'Dönem başı temizliği' }).expect(400);
      await api(A).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'SIFIRLA', reason: 'yok' }).expect(400);
      await api(A).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'SIFIRLA' }).expect(400);
      const stocked = await db.query(`SELECT count(*)::int AS n FROM stock_levels WHERE warehouse_id = $1 AND quantity <> 0`, [kadikoyDepo]);
      expect(stocked.rows[0].n).toBe(3);
      const res = await api(A).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'SIFIRLA', reason: 'Dönem başı temizliği' }).expect(200);
      expect(res.body.productCount).toBe(3);
      const left = await db.query(`SELECT count(*)::int AS n FROM stock_levels WHERE warehouse_id = $1 AND quantity <> 0`, [kadikoyDepo]);
      expect(left.rows[0].n).toBe(0);
      const moves = await api(A).get('/stock/movements').query({ warehouseId: kadikoyDepo, types: 'RESET' }).expect(200);
      expect(moves.body.count).toBe(3);
      expect(moves.body.items.every((m: any) => m.balanceAfter === 0 && m.note === 'Dönem başı temizliği' && m.typeLabel === 'Stok sıfırlama')).toBe(true);
      const log = await auditActions('stock.reset');
      expect(log).toHaveLength(1);
      expect(log[0].meta).toMatchObject({ warehouse: 'Ana Depo', productCount: 3, reason: 'Dönem başı temizliği' });
      await api(A).post('/stock/reset').send({ warehouseId: kadikoyDepo, confirm: 'SIFIRLA', reason: 'Dönem başı temizliği' }).expect(409);
      // Diğer depolar etkilenmez.
      expect(await level(merkezDepo, un)).toBe(1000);
    });
  });

  // -------------------------------------------------------------------------
  describe('genel bakış, hesap ayrımı ve gizlilik', () => {
    it('genel bakış: kritik ürünler, son hareketler, haftanın zayisi ve stok değeri', async () => {
      const res = await api(A).get('/stock/overview').expect(200);
      expect(res.body.branches.map((b: any) => b.id).sort()).toEqual([A.branchId, kadikoyId].sort());
      expect(res.body.productCount).toBe(5);
      expect(res.body.stockValue).toBe(res.body.branches.reduce((s: number, b: any) => s + b.stockValue, 0));
      expect(res.body.stockValue).toBeGreaterThan(0);
      expect(res.body.recentMovements).toHaveLength(10);
      expect(res.body.wasteWeek.count).toBeGreaterThan(0);
      expect(res.body.wasteWeek.cost).toBe(res.body.wasteWeek.byReason.reduce((s: number, r: any) => s + r.cost, 0));
      expect(res.body.criticalCount).toBeGreaterThan(0);
      const mine = await api(kmgr).get('/stock/overview').expect(200);
      expect(mine.body.branches.map((b: any) => b.id)).toEqual([kadikoyId]);
      expect(mine.body.recentMovements.every((m: any) => m.branchId === kadikoyId)).toBe(true);
    });

    it('başka hesap bu hesabın stok verisini göremez ve değiştiremez', async () => {
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const levels = await api(B, B).get('/stock/levels').expect(200);
      expect(levels.body.items).toEqual([]);
      expect(levels.body.warehouses).toHaveLength(1);
      expect((await api(B, B).get('/stock/movements').expect(200)).body.count).toBe(0);
      expect((await api(B, B).get('/stock/units').expect(200)).body.items).toHaveLength(12);
      await api(B, B).get(`/stock/products/${un}`).expect(404);
      await api(B, B).get('/stock/products').query({ businessId: A.businessId }).expect(404);
      await api(B, B).patch(`/stock/products/${un}`).send({ name: 'Ele geçti' }).expect(404);
      await api(B, B).post('/stock/adjustments').send({ warehouseId: merkezDepo, productId: un, newQuantity: 0, reasonCode: 'LOSS' }).expect(404);
      await api(B, B).post('/stock/reset').send({ warehouseId: merkezDepo, confirm: 'SIFIRLA', reason: 'Başka hesap denemesi' }).expect(404);
      const bDepo = levels.body.warehouses[0].id;
      const bUnits = (await api(B, B).get('/stock/units').expect(200)).body.items;
      expect(bUnits.find((u: { abbreviation: string }) => u.abbreviation === 'mg').id).not.toBe(unit.mg);
      await api(B, B).patch('/stock/units/' + unit.mm).send({ name: 'Yabancı' }).expect(404);
      // Kendi deposuna başka hesabın ürünüyle giriş yapamaz.
      await api(B, B).post('/stock/entries').send({ warehouseId: bDepo, lines: [{ productId: un, quantity: 1, unitId: bUnits[0].id }] }).expect(400);
      expect(await level(merkezDepo, un)).toBe(1000);
    });

    it('hesap dökümünde stok kayıtları yer alır; fotoğraf anahtarı yer almaz', async () => {
      const exp = await api(A).get('/account/export').expect(200);
      const s = exp.body.stock;
      expect(s.units.length).toBe(13);
      expect(s.warehouses.length).toBe(4);
      expect(s.products.find((p: any) => p.id === un).barcodes).toEqual(['8690000000017', '8690000000024']);
      expect(s.movements.length).toBeGreaterThan(30);
      expect(s.entries.length).toBeGreaterThan(5);
      expect(s.entries[0].lines.length).toBeGreaterThan(0);
      expect(s.wastes.length).toBeGreaterThan(10);
      expect(JSON.stringify(s)).not.toContain('photoKey');
      const other = await api(B, B).get('/account/export').expect(200);
      expect(other.body.stock.products).toEqual([]);
      expect(other.body.stock.movements).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  it('aynı ürün adı Türkçe büyük küçük harf farkıyla ikinci kez açılamaz; I ile İ ayrı harftir', async () => {
    const add = (name: string) => api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catKuru, name, unitId: unit.g });
    const made: string[] = [];
    for (const [first, same] of [['Ihlamur', 'ıhlamur'], ['İncir', 'incir'], ['Çiğ KIYMA', 'çiğ kıyma']]) {
      const id = (await add(first).expect(201)).body.id;
      made.push(id);
      await add(same).expect(409);
      await add(same.toLocaleUpperCase('tr-TR')).expect(409);
      // Kendi adının harfini düzeltmek serbesttir.
      await api(A).patch(`/stock/products/${id}`).send({ name: same }).expect(200);
    }
    await api(A).patch(`/stock/products/${made[1]}`).send({ name: 'IHLAMUR' }).expect(409);
    // "Incir" Türkçede "ıncir" diye küçülür; "incir" ile aynı ad değildir.
    await add('Incir').expect(201);
    // Arşivdeki ad yeniden kullanılabilir; o zaman eskisi geri alınamaz.
    await api(A).post(`/stock/products/${made[0]}/archive`).expect(200);
    await add('IHLAMUR').expect(201);
    await api(A).post(`/stock/products/${made[0]}/restore`).expect(409);
  });
});
