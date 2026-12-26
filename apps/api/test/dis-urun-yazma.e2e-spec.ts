/** Dış programdan ürün, seçenek ve fiyat yazma (docs/sozlesme/dis-programdan-urun-yazma.md). */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { ApiAccessScheduler } from '../src/api-access/api-access.scheduler';
import { ApiUsageRecorder } from '../src/api-access/api-key.guard';
import { PosEventsService } from '../src/pos/events.service';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(120_000);

describe('dış programdan ürün, seçenek ve fiyat yazma', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoy: string;
  /** Bütün şubelerde yazan, yalnız Kadıköy'de yazan ve yalnız okuyan anahtar; `old`: ayrımdan önceki yazma anahtarı. */
  let writer: string;
  let branchWriter: string;
  let reader: string;
  let old: string;

  const api = (who = A) => as(app, who.token, who.accountId);
  const newKey = async (body: object, who = A) => (await api(who).post('/api-access/keys').send({ name: 'Muhasebe programı', scope: 'READ_WRITE', ...body }).expect(201)).body.key as string;
  const post = (path: string, body: object, key = writer, headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).post('/v1/catalog/' + path).set('Authorization', `Bearer ${key}`).set(headers).send(body);
  const get = (path: string, key = writer) => request(app.getHttpServer()).get('/v1/catalog/' + path).set('Authorization', `Bearer ${key}`);
  const biz = () => `?businessId=${A.businessId}`;
  const items = async (rows: object[], extra: object = {}, headers = {}) => (await post('items' + biz(), { items: rows, ...extra }, writer, headers).expect(200)).body;
  const groups = async (rows: object[]) => (await post('option-groups' + biz(), { groups: rows }).expect(200)).body;
  const prices = async (query: string, rows: object[], key = writer) => (await post('prices' + query, { prices: rows }, key).expect(200)).body;
  const sql = async <T = any>(q: string, args: unknown[] = []) => (await db.query(q, args)).rows as T[];
  const itemOf = async (externalId: string) => (await sql("SELECT i.* FROM pos_menu_items i JOIN pos_external_codes c ON c.item_id = i.id WHERE c.account_id = $1 AND c.external_id = $2", [A.accountId, externalId]))[0];
  const optionsOf = (group: string) => sql("SELECT o.* FROM pos_options o JOIN pos_external_codes c ON c.group_id = o.group_id WHERE c.account_id = $1 AND c.external_id = $2 ORDER BY o.sort_order", [A.accountId, group]);
  const history = async (name: string) => (await sql('SELECT branch_id, old_price, new_price, reason, changed_by_name FROM sale_price_changes WHERE account_id = $1 AND product_name = $2 ORDER BY changed_at, branch_id', [A.accountId, name]));
  const auditOf = (entityId: string) => sql('SELECT action, meta, actor_user_id FROM audit_logs WHERE account_id = $1 AND entity_id = $2 ORDER BY created_at', [A.accountId, entityId]);
  const row = (n: string, extra: object = {}) => ({ externalId: `U-${n}`, name: `Ürün ${n}`, category: 'Dış Program', price: 10, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Dış Ürün Kafe');
    B = await signup(app, 'Başka Ürün Kafe');
    await setBusinessModel(A.accountId, 'MULTI_BRANCH');
    kadikoy = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    for (const who of [A, B]) for (const m of ['API_ACCESS', 'SALES', 'POS']) await api(who).put('/modules/' + m).send({ enabled: true }).expect(200);
    writer = await newKey({ dataGroups: ['CATALOG_WRITE'] });
    branchWriter = await newKey({ dataGroups: ['CATALOG_WRITE'], branchIds: [kadikoy] });
    reader = await newKey({ dataGroups: ['CATALOG'], scope: 'READ' });
    old = await newKey({});
  });
  afterAll(async () => {
    await app.get(ApiUsageRecorder).flush();
    await app.close();
    await db.end();
  });

  describe('izin', () => {
    it('yazma ayrı izindir: eski anahtar ve başka gruplar katalogu ne okur ne yazar', async () => {
      const sales = await newKey({ dataGroups: ['SALES', 'STOCK'] });
      for (const key of [old, sales]) {
        expect((await post('items' + biz(), { items: [row('izinsiz')] }, key).expect(403)).body.code).toBe('SCOPE');
        expect((await get('items' + biz(), key).expect(403)).body.code).toBe('SCOPE');
      }
      for (const path of ['items', 'option-groups', 'prices']) expect((await post(path + biz(), {}, reader).expect(403)).body.code).toBe('SCOPE');
      await get('items' + biz(), reader).expect(200);
      await get('items' + biz(), writer).expect(200);
      // Eski anahtarın bugünkü erişimi değişmez.
      await request(app.getHttpServer()).get('/v1/branches').set('Authorization', `Bearer ${old}`).expect(200);
    });

    it('katalog yazma yalnız okuma ve yazma anahtarına verilir; ekran desteği bayraktan görür', async () => {
      const res = await api().post('/api-access/keys').send({ name: 'Olmaz', scope: 'READ', dataGroups: ['CATALOG_WRITE'] }).expect(400);
      expect(res.body.message).toBe('Katalog yazma izni yalnız "okuma ve yazma" anahtarına verilir.');
      expect((await api().get('/api-access/keys').expect(200)).body.acceptsCatalogGroups).toBe(true);
    });

    it('şube anahtarı ürün, seçenek ve varsayılan fiyat yazamaz; başka şubenin fiyatına dokunamaz', async () => {
      await items([row('sinir')]);
      for (const [path, body] of [['items', { items: [row('sinir', { name: 'Ele geçti' })] }], ['option-groups', { groups: [{ externalId: 'g', name: 'x', options: [{ externalId: 'o', name: 'y' }] }] }], ['prices', { prices: [{ externalId: 'U-sinir', price: 1 }] }]] as const) {
        expect((await post(path + biz(), body, branchWriter).expect(403)).body.code).toBe('BRANCH_SCOPE');
      }
      expect((await post(`prices?branchId=${A.branchId}`, { prices: [{ externalId: 'U-sinir', price: 1 }] }, branchWriter).expect(403)).body.code).toBe('BRANCH_SCOPE');
      expect(await itemOf('U-sinir')).toMatchObject({ name: 'Ürün sinir', price: 1000 });

      expect(await prices(`?branchId=${kadikoy}`, [{ externalId: 'U-sinir', price: 12.5 }], branchWriter)).toMatchObject({ updated: 1, failed: 0 });
      const own = await sql('SELECT branch_id, price FROM pos_menu_item_prices WHERE item_id = $1', [(await itemOf('U-sinir')).id]);
      expect(own).toEqual([{ branch_id: kadikoy, price: 1250 }]);
      expect((await itemOf('U-sinir')).price).toBe(1000);
      expect((await history('Ürün sinir')).map((h) => h.branch_id)).toEqual([kadikoy]);
    });

    it('bütün şubeleri tek tek seçilmiş anahtar işletme genelini yazar', async () => {
      const both = await newKey({ dataGroups: ['CATALOG_WRITE'], branchIds: [A.branchId, kadikoy] });
      expect((await post('items' + biz(), { items: [row('iki-sube')] }, both).expect(200)).body.created).toBe(1);
    });

    it('başka hesabın işletmesi, şubesi ve ürünü yok sayılır', async () => {
      await post(`items?businessId=${B.businessId}`, { items: [row('x')] }).expect(404);
      await post(`prices?branchId=${B.branchId}`, { prices: [{ externalId: 'U-sinir', price: 1 }] }).expect(404);
      const foreign = await newKey({ dataGroups: ['CATALOG_WRITE'] }, B);
      await post('items' + biz(), { items: [row('sinir', { price: 1 })] }, foreign).expect(404);
      await get('items' + biz(), foreign).expect(404);
      const id = (await itemOf('U-sinir')).id;
      const res = (await post(`items?businessId=${B.businessId}`, { items: [{ externalId: 'U-sinir', id, price: 1 }] }, foreign).expect(200)).body;
      expect(res.errors[0].code).toBe('ITEM_NOT_FOUND');
      expect((await itemOf('U-sinir')).price).toBe(1000);
      // Aynı dış kod iki hesapta ayrı üründür.
      expect((await post(`items?businessId=${B.businessId}`, { items: [row('sinir')] }, foreign).expect(200)).body.created).toBe(1);
    });

    it('şubelerden birinde satış ekranı ya da API kapalıysa işletme geneli yazılmaz, açık şube yazılır', async () => {
      const path = `/modules/branches/${A.branchId}/policy`;
      for (const [revision, m] of (['API_ACCESS', 'POS'] as const).entries()) {
        await api().put(path).send({ revision: revision * 2, blocked: [m] }).expect(200);
        try {
          expect((await post('items' + biz(), { items: [row('kapali')] }).expect(403)).body.code).toBe('MODULE_DISABLED');
          await post(`prices?branchId=${A.branchId}`, { prices: [{ externalId: 'U-sinir', price: 1 }] }).expect(403);
          expect(await prices(`?branchId=${kadikoy}`, [{ externalId: 'U-sinir', price: 13 }])).toMatchObject({ failed: 0 });
        } finally {
          await api().put(path).send({ revision: revision * 2 + 1, blocked: [] }).expect(200);
        }
      }
      expect(await itemOf('U-kapali')).toBeUndefined();
    });
  });

  describe('ürün', () => {
    it('ürünü kategorisiyle açar; aynı istek ikinci kez hiçbir şey yazmaz', async () => {
      const publish = jest.spyOn(app.get(PosEventsService), 'publish');
      const body = [
        row('cay', { category: 'Sıcak > Çaylar', price: 45.5, taxRate: 10, code: 'CAY', barcode: '869000001', description: 'Demleme\nince belli' }),
        row('kiloluk', { category: 'sıcak > çaylar', saleUnit: 'KG', taxRate: 1, active: false }),
      ];
      expect(await items(body)).toEqual({ received: 2, created: 2, updated: 0, unchanged: 0, failed: 0, drafted: 0, errors: [], replayed: false });
      expect(publish).toHaveBeenCalledTimes(1);
      expect([...publish.mock.calls[0][0]].sort()).toEqual([A.branchId, kadikoy].sort());
      const cay = await itemOf('U-cay');
      expect(cay).toMatchObject({ name: 'Ürün cay', price: 4550, tax_rate_bp: 1000, code: 'CAY', barcode: '869000001', sale_unit: 'PIECE', active: true, description: 'Demleme\nince belli', updated_by_name: 'API · Muhasebe programı' });
      const kilo = await itemOf('U-kiloluk');
      expect(kilo).toMatchObject({ sale_unit: 'KG', tax_rate_bp: 100, active: false, menu_category_id: cay.menu_category_id });
      expect((await sql('SELECT c.name, p.name AS parent FROM pos_menu_categories c JOIN pos_menu_categories p ON p.id = c.parent_id WHERE c.id = $1', [cay.menu_category_id]))[0]).toEqual({ name: 'Çaylar', parent: 'Sıcak' });

      const before = await sql('SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1', [A.accountId]);
      publish.mockClear();
      expect(await items(body)).toMatchObject({ created: 0, updated: 0, unchanged: 2, failed: 0 });
      expect(await sql('SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1', [A.accountId])).toEqual(before);
      expect(publish).not.toHaveBeenCalled();
      expect((await itemOf('U-cay')).updated_at).toEqual(cay.updated_at);
      publish.mockRestore();
    });

    it('yalnız gönderilen alan değişir; fiyat geçmişi ve işlem kaydı oluşur', async () => {
      await items([row('degisen', { code: 'D1', description: 'eski' })]);
      const first = await itemOf('U-degisen');
      expect(await items([{ externalId: 'U-degisen', price: 12 }], { reason: 'Liste güncellendi' })).toMatchObject({ updated: 1 });
      expect(await itemOf('U-degisen')).toMatchObject({ name: 'Ürün degisen', code: 'D1', description: 'eski', price: 1200, menu_category_id: first.menu_category_id });
      const h = await history('Ürün degisen');
      expect(h.map((x) => x.branch_id).sort()).toEqual([A.branchId, kadikoy].sort());
      for (const x of h) expect(x).toMatchObject({ old_price: 1000, new_price: 1200, reason: 'Liste güncellendi', changed_by_name: 'API · Muhasebe programı' });

      expect(await items([{ externalId: 'U-degisen', name: 'Yeni ad', code: '', description: null }])).toMatchObject({ updated: 1 });
      // null "değişmez" değil "kaldır" demektir; ürün anahtarı değişmediğinden rapor ve reçete bağı kopmaz.
      expect(await itemOf('U-degisen')).toMatchObject({ name: 'Yeni ad', code: null, description: null, price: 1200, product_key: first.product_key });
      const logs = await auditOf(first.id);
      expect(logs.map((l) => l.action)).toEqual(['pos.item_created', 'pos.item_updated', 'pos.item_updated']);
      expect(logs[1]).toMatchObject({ actor_user_id: null, meta: { via: 'API', externalId: 'U-degisen', oldPrice: 1000, newPrice: 1200 } });
      expect(logs[2].meta.changes).toMatchObject({ name: { before: 'Ürün degisen', after: 'Yeni ad' }, code: { before: 'D1', after: null } });
      expect((await sql("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'api.catalog_written' ORDER BY created_at DESC LIMIT 1", [A.accountId]))[0].meta).toMatchObject({ route: 'items', updated: 1 });
    });

    it('arşivler ve arşivden çıkarır; arşivdeki ürün kendiliğinden açılmaz', async () => {
      await items([row('arsiv')]);
      expect(await items([{ externalId: 'U-arsiv', archived: true }])).toMatchObject({ updated: 1 });
      expect((await itemOf('U-arsiv')).archived_at).not.toBeNull();
      expect((await items([{ externalId: 'U-arsiv', price: 20 }])).errors[0].code).toBe('ITEM_ARCHIVED');
      expect((await prices(biz(), [{ externalId: 'U-arsiv', price: 20 }])).errors[0].code).toBe('ITEM_ARCHIVED');
      expect(await items([{ externalId: 'U-arsiv', archived: false, price: 20 }])).toMatchObject({ updated: 1 });
      expect(await itemOf('U-arsiv')).toMatchObject({ archived_at: null, price: 2000 });
      // Hiç gönderilmemiş ürünün silinmesi istenirse açılmaz.
      expect(await items([row('hic', { archived: true })])).toMatchObject({ created: 0, unchanged: 1 });
      expect(await itemOf('U-hic')).toBeUndefined();
    });

    it('hatalı satır ötekileri engellemez; neden ve çakışan kayıt döner', async () => {
      await items([row('sahip', { code: 'SAHIP', barcode: '869000777' })]);
      const owner = (await itemOf('U-sahip')).id;
      const res = await items([
        row('iyi'),
        row('iyi'),
        { externalId: 'U-eksik', name: 'Fiyatsız' },
        row('kod', { code: 'sahip' }),
        row('barkod', { barcode: '869000777' }),
        row('derin', { category: 'a > b > c > d > e > f' }),
        row('grupsuz', { optionGroups: ['yok'] }),
        row('kategorili-hata', { category: 'Açılmamalı', code: 'SAHIP' }),
      ]);
      expect(res).toMatchObject({ received: 8, created: 1, failed: 7 });
      expect(res.errors.map((e: any) => [e.index, e.code])).toEqual([[1, 'DUPLICATE'], [2, 'ITEM_FIELDS'], [3, 'CODE_TAKEN'], [4, 'BARCODE_TAKEN'], [5, 'CATEGORY_INVALID'], [6, 'GROUP_NOT_FOUND'], [7, 'CODE_TAKEN']]);
      expect(res.errors[2]).toMatchObject({ externalId: 'U-kod', id: owner, message: 'Bu kod katalogda başka bir üründe kullanılıyor. (Ürün sahip)' });
      expect(await sql("SELECT 1 FROM pos_menu_categories WHERE account_id = $1 AND name = 'Açılmamalı'", [A.accountId])).toEqual([]);
      const en = (await post('items' + biz(), { items: [{ externalId: 'U-eksik2' }] }, writer, { 'accept-language': 'en' }).expect(200)).body;
      expect(en.errors[0].message).toBe('A new product needs a name, a category and a price.');
    });

    it('ekrandan açılmış aynı adlı ürünü ikinci kez açmaz; kimlik gönderilince bağlar', async () => {
      const made = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Limonata', price: 7000 }).expect(201)).body;
      const res = await items([row('limonata', { name: 'LİMONATA', price: 70 })]);
      expect(res.errors[0]).toMatchObject({ code: 'ITEM_EXISTS', id: made.id });
      const listed = (await get('items' + biz() + '&limit=200').expect(200)).body.items.find((i: any) => i.id === made.id);
      expect(listed).toMatchObject({ externalId: null, name: 'Limonata', price: 70, taxRate: 10, archived: false });
      expect(await items([{ externalId: 'U-limonata', id: made.id }])).toMatchObject({ created: 0, updated: 1 });
      expect(await items([{ externalId: 'U-limonata', id: made.id, price: 75 }])).toMatchObject({ updated: 1 });
      expect(await itemOf('U-limonata')).toMatchObject({ id: made.id, price: 7500 });
      // Kod başka üründeyken sessizce taşınmaz; ürün yeni koda bilerek geçebilir.
      const other = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3000 }).expect(201)).body;
      expect((await items([{ externalId: 'U-limonata', id: other.id }])).errors[0]).toMatchObject({ code: 'EXTERNAL_ID_TAKEN', id: made.id });
      expect(await items([{ externalId: 'U-limonata-2', id: made.id }])).toMatchObject({ updated: 1 });
      expect(await itemOf('U-limonata')).toBeUndefined();
      expect((await itemOf('U-limonata-2')).id).toBe(made.id);
    });

    it('aynı ürün iki koddan, kod değişimi satır sırasından bağımsız kalıcı çift kayıt bırakmaz', async () => {
      await items([row('takas-1', { code: 'T1' }), row('takas-2', { code: 'T2' })]);
      const id = (await itemOf('U-takas-1')).id;
      const res = await items([{ externalId: 'U-takas-1', name: 'Bir' }, { externalId: 'U-takas-3', id, name: 'İki' }]);
      expect(res.errors.map((e: any) => e.code)).toEqual(['DUPLICATE']);
      expect((await itemOf('U-takas-1')).name).toBe('Bir');
      expect(await items([{ externalId: 'U-takas-1', code: null }, { externalId: 'U-takas-2', code: 'T1' }])).toMatchObject({ updated: 2 });
      expect((await itemOf('U-takas-2')).code).toBe('T1');
      // Sonradan yazılan ürün önce, kodu bırakan (ya da arşivlenen) ürün sonra güncellenebilir: istek yine geçer.
      const chain = Array.from({ length: 12 }, (_, i) => row(`zincir-${i}`, { code: `Z${i}`, barcode: `86977${i}` }));
      await items(chain);
      expect(await items(chain.map((r, i) => ({ externalId: r.externalId, code: i ? `Z${i - 1}` : null, barcode: i ? `86977${i - 1}` : null })))).toMatchObject({ updated: 12, failed: 0 });
      expect(await items([{ externalId: 'U-zincir-5', archived: true }, row('zincir-yeni', { code: 'Z4', barcode: '869774' })])).toMatchObject({ updated: 1, created: 1 });
      expect(await itemOf('U-zincir-5')).toMatchObject({ code: 'Z4', barcode: '869774' });
    });

    it('eşzamanlı iki istek ürünü bir kez açar', async () => {
      const body = { items: Array.from({ length: 20 }, (_, i) => row(`yaris-${i}`)) };
      const res = await Promise.all([1, 2, 3].map(() => post('items' + biz(), body).expect(200)));
      expect(res.map((r) => r.body.created).sort((a, b) => a - b)).toEqual([0, 0, 20]);
      expect(await sql("SELECT count(*)::int AS n FROM pos_menu_items WHERE account_id = $1 AND name LIKE 'Ürün yaris-%'", [A.accountId])).toEqual([{ n: 20 }]);
    });

    it('geçersiz gövde ve parametre 400; bozuk karakter veri tabanına ulaşmaz', async () => {
      await post('items', { items: [row('x')] }).expect(400);
      await post('items?businessId=abc', { items: [row('x')] }).expect(400);
      await post(`items${biz()}&branchId=${kadikoy}`, { items: [row('x')] }).expect(400);
      await post(`prices${biz()}&branchId=${kadikoy}`, { prices: [{ externalId: 'x', price: 1 }] }).expect(400);
      for (const bad of [[], [row('x', { price: -1 })], [row('x', { price: 1.234 })], [row('x', { taxRate: 101 })], [row('x', { name: 'a\u0000b' })], [row('x', { name: 'a\ud800' })], [row('x', { externalId: '' })], [row('x', { fiyat: 5 })], [row('x', { saleUnit: 'LITRE' })]]) {
        expect((await post('items' + biz(), { items: bad })).status).toBe(400);
      }
      expect((await post('items' + biz(), { items: Array.from({ length: 5001 }, (_, i) => ({ externalId: 'c' + i })) })).status).toBe(400);
    });
  });

  describe('tekrar koruması', () => {
    it('aynı Idempotency-Key ilk yanıtı döndürür; aradaki değişikliği geri almaz', async () => {
      const key = { 'idempotency-key': randomUUID() };
      const first = await items([row('tekrar', { price: 30 })], {}, key);
      expect(first).toMatchObject({ created: 1, replayed: false });
      await prices(biz(), [{ externalId: 'U-tekrar', price: 35 }]);
      expect(await items([row('tekrar', { price: 30 })], {}, key)).toEqual({ ...first, replayed: true });
      expect((await itemOf('U-tekrar')).price).toBe(3500);
      const clash = await post('items' + biz(), { items: [row('tekrar', { price: 31 })] }, writer, key).expect(409);
      expect(clash.body.code).toBe('IDEMPOTENCY_CONFLICT');
      // Değer anahtara özeldir; başka anahtarın isteğiyle karışmaz.
      const second = await newKey({ dataGroups: ['CATALOG_WRITE'] });
      expect((await post('items' + biz(), { items: [row('tekrar', { price: 31 })] }, second, key).expect(200)).body).toMatchObject({ updated: 1, replayed: false });
      await post('items' + biz(), { items: [row('x')] }, writer, { 'idempotency-key': 'boşluk var' }).expect(400).catch(() => undefined);
      await post('items' + biz(), { items: [row('x')] }, writer, { 'idempotency-key': 'a b' }).expect(400);
    });

    it('aynı anda gelen tekrarlardan yalnız biri uygulanır', async () => {
      const key = { 'idempotency-key': randomUUID() };
      const out = await Promise.all([1, 2, 3].map(() => post('items' + biz(), { items: [row('anlik')] }, writer, key).expect(200)));
      expect(out.map((r) => r.body.replayed).sort()).toEqual([false, true, true]);
      expect(out.map((r) => r.body.created)).toEqual([1, 1, 1]);
    });

    it('deneme isteği hiçbir şey yazmaz ve anahtarı tüketmez', async () => {
      const key = { 'idempotency-key': randomUUID() };
      const res = (await post('items' + biz() + '&dryRun=1', { items: [row('deneme', { category: 'Deneme kategorisi' })] }, writer, key).expect(200)).body;
      expect(res).toMatchObject({ created: 1, dryRun: true });
      expect(await itemOf('U-deneme')).toBeUndefined();
      expect(await sql("SELECT 1 FROM pos_menu_categories WHERE account_id = $1 AND name = 'Deneme kategorisi'", [A.accountId])).toEqual([]);
      expect(await items([row('deneme')], {}, key)).toMatchObject({ created: 1, replayed: false });
    });

    it('istek kayıtları 30 gün sonra silinir', async () => {
      const [fresh, stale] = [randomUUID(), randomUUID()];
      await items([row('eski-istek')], {}, { 'idempotency-key': fresh });
      await items([row('eski-istek')], {}, { 'idempotency-key': stale });
      await db.query("UPDATE api_write_requests SET created_at = now() - interval '31 days' WHERE request_id = $1", [stale]);
      await app.get(ApiAccessScheduler).pruneWriteRequests();
      expect(await sql('SELECT request_id FROM api_write_requests WHERE request_id = ANY($1)', [[fresh, stale]])).toEqual([{ request_id: fresh }]);
    });
  });

  describe('seçim grubu', () => {
    const sauce = (extra: object = {}) => ({
      externalId: 'G-sos', name: 'Sos', minSelect: 0, maxSelect: 2,
      options: [{ externalId: 'S1', name: 'Acı', price: 5 }, { externalId: 'S2', name: 'Tatlı', price: 0 }], ...extra,
    });

    it('grubu seçenekleriyle açar, ürüne bağlar; tekrar istek değiştirmez', async () => {
      expect(await groups([sauce()])).toMatchObject({ created: 1, failed: 0 });
      expect((await optionsOf('G-sos')).map((o) => [o.name, o.price_delta])).toEqual([['Acı', 500], ['Tatlı', 0]]);
      expect(await groups([sauce()])).toMatchObject({ created: 0, updated: 0, unchanged: 1 });

      const manual = (await api().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ekran grubu', minSelect: 0, maxSelect: 1, options: [{ name: 'Buzlu', priceDelta: 0 }] }).expect(201)).body;
      expect(await items([row('soslu', { optionGroups: ['G-sos'] })])).toMatchObject({ created: 1 });
      const id = (await itemOf('U-soslu')).id;
      const links = async () => (await sql('SELECT g.name FROM pos_menu_item_option_groups l JOIN pos_option_groups g ON g.id = l.group_id WHERE l.item_id = $1 ORDER BY l.sort_order', [id])).map((x) => x.name);
      expect(await links()).toEqual(['Sos']);
      expect(await items([row('soslu', { optionGroups: ['G-sos'] })])).toMatchObject({ unchanged: 1 });
      const groupId = (await sql("SELECT group_id FROM pos_external_codes WHERE account_id = $1 AND external_id = 'G-sos'", [A.accountId]))[0].group_id;
      await api().put(`/pos/menu/items/${id}/option-groups`).send({ groupIds: [groupId, manual.id] }).expect(200);
      // Ekrandan bağlanan grup dış programın listesinde yok diye kalkmaz.
      expect(await items([row('soslu', { optionGroups: [] })])).toMatchObject({ updated: 1 });
      expect(await links()).toEqual(['Ekran grubu']);
    });

    it('okumada KDV, boy çarpanı, ürün başına sınır ve yalnız istenen şubenin fiyatı gelir; yazılamaz ve korunur', async () => {
      await groups([sauce({ externalId: 'G-alan', name: 'Alanlı' })]);
      await items([row('alanli', { optionGroups: ['G-alan'] }), row('sinirsiz', { optionGroups: ['G-alan'] })]);
      const [aci, tatli] = await optionsOf('G-alan');
      const itemId = (await itemOf('U-alanli')).id;
      const read = async (query = '', key = reader) => (await get('option-groups' + biz() + '&limit=200' + query, key).expect(200)).body.items.find((g: any) => g.externalId === 'G-alan');
      const plain = await read();
      expect(plain.itemLimits).toEqual([]);
      expect(plain.options[0]).toMatchObject({ price: 5, taxRate: null, multiplier: null });
      expect(plain.options[0]).not.toHaveProperty('branchPrice');

      await db.query('UPDATE pos_options SET tax_rate_bp = 2000, multiplier_milli = 1500 WHERE id = $1', [aci.id]);
      await db.query('UPDATE pos_menu_item_option_groups SET min_select = 1, max_select = 3 WHERE item_id = $1', [itemId]);
      await db.query(`INSERT INTO pos_option_prices (id, account_id, option_id, branch_id, price_delta, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 750, now()), (gen_random_uuid(), $1, $2, $4, 900, now())`, [A.accountId, aci.id, kadikoy, A.branchId]);
      const full = await read(`&branchId=${kadikoy}`);
      expect(full.itemLimits).toEqual([{ itemId, minSelect: 1, maxSelect: 3 }]);
      expect(full.options.map((o: any) => [o.id, o.price, o.taxRate, o.multiplier, o.branchPrice])).toEqual([[aci.id, 5, 20, 1.5, 7.5], [tatli.id, 0, null, null, null]]);
      expect((await read(`&branchId=${A.branchId}`)).options[0].branchPrice).toBe(9);
      expect((await read()).options[0]).not.toHaveProperty('branchPrice');
      // Kadıköy anahtarı Kadıköy fiyatını okur, öteki şubeninkini istemeyle de alamaz.
      expect((await read(`&branchId=${kadikoy}`, branchWriter)).options[0].branchPrice).toBe(7.5);
      expect((await get(`option-groups${biz()}&branchId=${A.branchId}`, branchWriter).expect(403)).body.code).toBe('BRANCH_SCOPE');

      const over = (extra: object) => post('option-groups' + biz(), { groups: [sauce({ externalId: 'G-alan', name: 'Alanlı', options: [{ externalId: 'S1', name: 'Acı', price: 6, ...extra }, { externalId: 'S2', name: 'Tatlı', price: 0 }] })] });
      await over({ multiplier: 2 }).expect(400);
      await over({}).expect(200);
      expect((await read(`&branchId=${kadikoy}`)).options[0]).toMatchObject({ price: 6, taxRate: 20, multiplier: 1.5, branchPrice: 7.5 });
    });

    it('listeden çıkan seçenek arşivlenir, geri gelince açılır; ekrandan eklenen kalır', async () => {
      await groups([sauce({ externalId: 'G-iki', name: 'Sos iki' })]);
      const id = (await optionsOf('G-iki'))[0].group_id;
      const panel = (await api().get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body;
      const mine = (panel.groups ?? panel.items ?? panel).find((g: any) => g.id === id);
      await api().patch('/pos/option-groups/' + id).send({ options: [...mine.options.map((o: any) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta })), { name: 'Panelden', priceDelta: 100 }] }).expect(200);
      expect(await groups([{ externalId: 'G-iki', options: [{ externalId: 'S2', price: 3 }] }])).toMatchObject({ updated: 1 });
      const live = async () => (await optionsOf('G-iki')).filter((o) => !o.archived_at).map((o) => [o.name, o.price_delta]).sort();
      expect(await live()).toEqual([['Panelden', 100], ['Tatlı', 300]]);
      await groups([sauce({ externalId: 'G-iki', name: 'Sos iki' })]);
      expect(await live()).toEqual([['Acı', 500], ['Panelden', 100], ['Tatlı', 0]]);
      expect(await sql('SELECT count(*)::int AS n FROM pos_options WHERE group_id = $1', [id])).toEqual([{ n: 3 }]);
      expect((await auditOf(id)).filter((a) => a.meta.via === 'API').map((a) => a.action)).toEqual(['pos.option_group_created', 'pos.option_group_updated', 'pos.option_group_updated']);
      // Ekrandan açılan seçenek adıyla bağlanır; ikincisi açılmaz.
      await groups([sauce({ externalId: 'G-iki', name: 'Sos iki', options: [{ externalId: 'S9', name: 'panelden', price: 2 }] })]);
      expect(await sql('SELECT count(*)::int AS n FROM pos_options WHERE group_id = $1', [id])).toEqual([{ n: 3 }]);
    });

    it('ekranın kuralları geçerlidir', async () => {
      const res = await groups([
        sauce({ externalId: 'k1', minSelect: 3 }),
        sauce({ externalId: 'k2', options: [{ externalId: 'a', name: 'Aynı' }, { externalId: 'b', name: 'aynı' }] }),
        sauce({ externalId: 'k3', options: [{ externalId: 'a', name: 'Eksi', price: -1 }] }),
        { externalId: 'k4', name: 'Seçeneksiz' },
        { externalId: 'k5', name: 'Boy', kind: 'PORTION', options: [{ externalId: 'k', name: 'Küçük', price: -10 }, { externalId: 'b', name: 'Büyük', price: 10 }] },
      ]);
      expect(res).toMatchObject({ created: 1, failed: 4 });
      expect(res.errors.map((e: any) => e.code)).toEqual(['GROUP_INVALID', 'GROUP_INVALID', 'GROUP_INVALID', 'GROUP_FIELDS']);
      const listed = (await get('option-groups' + biz() + '&limit=200').expect(200)).body.items;
      expect(listed.find((g: any) => g.externalId === 'k5')).toMatchObject({ kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ externalId: 'k', price: -10 }, { externalId: 'b', price: 10 }] });
    });
  });

  describe('fiyat', () => {
    it('şube fiyatı ve satış durumu yalnız o şubede değişir, null varsayılana döndürür', async () => {
      await items([row('sube-fiyat')]);
      const id = (await itemOf('U-sube-fiyat')).id;
      const own = () => sql('SELECT branch_id, price, available FROM pos_menu_item_prices WHERE item_id = $1', [id]);
      const at = `?branchId=${kadikoy}`;
      expect(await prices(at, [{ externalId: 'U-sube-fiyat', price: 11, available: false }])).toMatchObject({ updated: 1 });
      expect(await own()).toEqual([{ branch_id: kadikoy, price: 1100, available: false }]);
      expect((await auditOf(id)).pop()).toMatchObject({ action: 'pos.branch_price_set', actor_user_id: null, meta: { branchId: kadikoy, via: 'API', after: { price: 1100, available: false } } });
      const n = (await auditOf(id)).length;
      expect(await prices(at, [{ externalId: 'U-sube-fiyat', price: 11, available: false }])).toMatchObject({ unchanged: 1, updated: 0 });
      expect((await auditOf(id)).length).toBe(n);
      expect((await history('Ürün sube-fiyat')).map((h) => [h.branch_id, h.old_price, h.new_price])).toEqual([[kadikoy, 1000, 1100]]);
      const seen = (await get(`items${biz()}&branchId=${kadikoy}&limit=200`, branchWriter).expect(200)).body.items.find((i: any) => i.id === id);
      expect(seen).toMatchObject({ price: 10, branchPrice: 11, available: false });
      expect(await prices(at, [{ externalId: 'U-sube-fiyat', price: null, available: true }])).toMatchObject({ updated: 1 });
      expect(await own()).toEqual([]);
      const res = await prices(biz(), [{ externalId: 'U-sube-fiyat', price: null }, { externalId: 'U-yok', price: 1 }]);
      expect(res.errors.map((e: any) => e.code)).toEqual(['PRICE_FIELDS', 'ITEM_NOT_FOUND']);
    });

    it('fiyat versiyonu açıkken taslağa yazar; tekrar çoğaltmaz, bugünkü fiyat taslağı geri çeker', async () => {
      await items([row('taslak')]);
      const id = (await itemOf('U-taslak')).id;
      const lines = () => sql("SELECT l.branch_id, l.new_price FROM pos_price_version_items l JOIN pos_price_versions v ON v.id = l.version_id WHERE l.item_id = $1 AND v.status = 'DRAFT' ORDER BY l.new_price", [id]);
      await api().put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: true }).expect(200);
      try {
        expect(await prices(biz(), [{ externalId: 'U-taslak', price: 15 }])).toMatchObject({ updated: 1, drafted: 1 });
        expect(await prices(biz(), [{ externalId: 'U-taslak', price: 15 }])).toMatchObject({ unchanged: 1, drafted: 0 });
        expect(await prices(`?branchId=${kadikoy}`, [{ externalId: 'U-taslak', price: 16 }])).toMatchObject({ updated: 1, drafted: 1 });
        expect(await prices(`?branchId=${kadikoy}`, [{ externalId: 'U-taslak', price: 16 }])).toMatchObject({ unchanged: 1, drafted: 0 });
        expect((await itemOf('U-taslak')).price).toBe(1000);
        expect(await lines()).toEqual([{ branch_id: null, new_price: 1500 }, { branch_id: kadikoy, new_price: 1600 }]);
        expect(await history('Ürün taslak')).toEqual([]);
        expect(await prices(biz(), [{ externalId: 'U-taslak', price: 10 }])).toMatchObject({ updated: 1 });
        expect(await prices(`?branchId=${kadikoy}`, [{ externalId: 'U-taslak', price: null }])).toMatchObject({ updated: 1, drafted: 0 });
        expect(await lines()).toEqual([]);
        // Yeni ürünün ilk fiyatı beklemez: fiyatsız ürün satılamaz.
        expect(await items([row('taslakta-yeni', { price: 9 })])).toMatchObject({ created: 1, drafted: 0 });
        expect((await itemOf('U-taslakta-yeni')).price).toBe(900);
      } finally {
        await api().put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: false }).expect(200);
      }
    });
  });

  it('5.000 ürün, varsayılan fiyat ve şube fiyatı süre sınırında yazılır; tekrarı değiştirmez', async () => {
    const N = 5000;
    const C = await signup(app, 'Büyük Dış Katalog');
    for (const m of ['API_ACCESS', 'SALES', 'POS']) await api(C).put('/modules/' + m).send({ enabled: true }).expect(200);
    const key = await newKey({ dataGroups: ['CATALOG_WRITE'] }, C);
    const send = async (path: string, body: object) => {
      const start = Date.now();
      const res = (await post(path, body, key).expect(200)).body;
      // Sunucunun sınırı 60 sn; yoğun makinede bile yarısının altında kalmalı.
      expect(Date.now() - start).toBeLessThan(30_000);
      return res;
    };
    const all = Array.from({ length: N }, (_, i) => ({ externalId: `B${i}`, name: `Büyük ${i}`, code: `K${i}`, barcode: `B${10_000 + i}`, category: `Ana ${i % 10} > Alt ${i % 50}`, price: 10 }));
    const [byBiz, byBranch] = [`?businessId=${C.businessId}`, `?branchId=${C.branchId}`];
    expect(await send('items' + byBiz, { items: all })).toMatchObject({ created: N, failed: 0 });
    expect(await send('items' + byBiz, { items: all })).toMatchObject({ unchanged: N, updated: 0 });
    expect(await send('items' + byBiz, { items: all.map((x) => ({ ...x, name: x.name + ' yeni', price: 11 })) })).toMatchObject({ updated: N });
    const list = (price: number) => ({ prices: all.map((x) => ({ externalId: x.externalId, price })) });
    expect(await send('prices' + byBiz, list(12))).toMatchObject({ updated: N });
    expect(await send('prices' + byBranch, list(13))).toMatchObject({ updated: N });
    expect(await send('prices' + byBranch, list(13))).toMatchObject({ unchanged: N });
    expect(await sql('SELECT count(*)::int AS n FROM sale_price_changes WHERE account_id = $1', [C.accountId])).toEqual([{ n: 3 * N }]);
  });
});
