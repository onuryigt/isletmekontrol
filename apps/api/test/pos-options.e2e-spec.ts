/**
 * POS-2: seçim grupları, porsiyon, set menü ve hazır notlar uçtan uca:
 * yönetim uçları ve kuralları → satış paketi → seçimli kalem (zorunlu seçim,
 * birleştirme, adet, düzenleme, not) → ödeme → satış kaydı (seçenek ayrı
 * satır/not, menü bileşenleri "menü içinde") → stok düşümü (seçeneğin ve
 * bileşenin reçetesi) → dört seçenek raporu. Gerçek PostgreSQL ve RLS ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

// Soğuk ts-jest derlemesinde uygulama kurulumu 30 sn'yi aşabiliyor; yarım kurulum Jest'i açık tutmasın.
jest.setTimeout(120_000);

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

describe('POS-2 seçenek, porsiyon, set menü', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const range = { from: istDay(1), to: istDay(0) };
  const ids: Record<string, string> = {};
  let depo: string;
  const stock: Record<string, string> = {};
  let cash: { id: string };

  const level = async (productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, productId]);
    return r.rows[0]?.q ?? 0;
  };
  const open = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body;
  const groups = async () => (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
  const optionId = async (group: string, name: string) => (await groups()).find((g: any) => g.name === group).options.find((o: any) => o.name === name).id;
  const report = async (slug: string, query: Record<string, string> = {}) => (await api(A).get(`/sales-reports/${slug}`).query({ ...range, ...query }).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Seçenekli Kafe');
    B = await signup(app, 'Başka İşletme');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Can Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '3691' }).expect(200);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');

    const kahve = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kahveler' }).expect(201)).body.id;
    const yemek = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Yemekler' }).expect(201)).body.id;
    const icecek = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecekler' }).expect(201)).body.id;
    ids.latte = (await item({ menuCategoryId: kahve, name: 'Latte', code: 'LAT', price: 9_000 })).id;
    ids.burger = (await item({ menuCategoryId: yemek, name: 'Burger', price: 30_000 })).id;
    ids.tavuk = (await item({ menuCategoryId: yemek, name: 'Tavuk', price: 25_000 })).id;
    ids.kola = (await item({ menuCategoryId: icecek, name: 'Kola', price: 6_000, taxRateBp: 2000 })).id;
    ids.ayran = (await item({ menuCategoryId: icecek, name: 'Ayran', price: 4_000 })).id;
    ids.sufle = (await item({ menuCategoryId: yemek, name: 'Sufle', price: 12_000 })).id;
    ids.menu = (await item({ menuCategoryId: yemek, name: 'Öğle menüsü', price: 35_000, kind: 'SET' })).id;

    // Stok: kartlar, giriş ve reçeteler (Latte'nin süt opsiyonları, Burger, Kola).
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    for (const [k, name] of [['bardak', 'Bardak'], ['inek', 'İnek sütü'], ['yulaf', 'Yulaf sütü'], ['kofte', 'Köfte'], ['kolaSise', 'Kola şişe']]) {
      stock[k] = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: adet, type: 'RAW' }).expect(201)).body.id;
    }
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: Object.values(stock).map((productId) => ({ productId, quantity: 100, unitId: adet, unitPrice: 100 })) }).expect(201);
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const keyOf = (id: string) => menu.items.find((i: any) => i.id === id).productKey;
    await api(A)
      .post('/stock/recipes')
      .send({
        businessId: A.businessId,
        kind: 'MENU',
        productKey: keyOf(ids.latte),
        name: 'Latte',
        lines: [{ productId: stock.bardak, quantity: 1, unitId: adet }],
        groups: [{ name: 'Süt', required: true, options: [{ name: 'İnek', isDefault: true, lines: [{ productId: stock.inek, quantity: 1, unitId: adet }] }, { name: 'Yulaf', lines: [{ productId: stock.yulaf, quantity: 1, unitId: adet }] }] }],
      })
      .expect(201);
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(ids.burger), name: 'Burger', lines: [{ productId: stock.kofte, quantity: 1, unitId: adet }] }).expect(201);
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: keyOf(ids.kola), name: 'Kola', lines: [{ productId: stock.kolaSise, quantity: 1, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);

    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '3691');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('yönetim', () => {
    it('seçim grubu kuralları: porsiyon tek seçim, eksi fiyat yalnız porsiyonda, en az ≤ en çok, yinelenen ad', async () => {
      const post = (body: Record<string, unknown>) => api(A).post('/pos/option-groups').send({ businessId: A.businessId, ...body });
      await post({ name: 'Boy', kind: 'PORTION', minSelect: 0, options: [{ name: 'Küçük' }] }).expect(400);
      await post({ name: 'Ekstra', options: [{ name: 'Shot', priceDelta: -100 }] }).expect(400);
      await post({ name: 'Ekstra', minSelect: 3, maxSelect: 2, options: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }).expect(400);
      await post({ name: 'Ekstra', options: [{ name: 'Şurup' }, { name: 'şurup' }] }).expect(400);
      await post({ name: 'Pişme', minSelect: 2, maxSelect: 2, options: [{ name: 'Az' }] }).expect(400);
      // Başka hesabın işletmesi görünmez bile (404).
      await api(B, B).post('/pos/option-groups').send({ businessId: A.businessId, name: 'X', options: [] }).expect(404);
      await api(B, B).get('/pos/option-groups').query({ businessId: A.businessId }).expect(404);
    });

    it('gruplar oluşturulur, stok opsiyonuna bağlanır, ürünlere bağlanır; maliyet ve kullanan ürünler görünür', async () => {
      const stockOpts = (await api(A).get('/pos/option-groups/stock-options').query({ businessId: A.businessId }).expect(200)).body.options;
      const yulafStock = stockOpts.find((o: any) => o.label === 'Latte › Süt › Yulaf');
      expect(yulafStock).toMatchObject({ saleKey: null, cost: 100 });
      const inekStock = stockOpts.find((o: any) => o.label === 'Latte › Süt › İnek');
      ids.boy = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük', priceDelta: -1_000 }, { name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 1_500 }] }).expect(201)).body.id;
      ids.sut = (
        await api(A)
          .post('/pos/option-groups')
          .send({ businessId: A.businessId, name: 'Süt', prompt: 'Hangi süt?', minSelect: 1, maxSelect: 1, options: [{ name: 'İnek sütü', stockOptionId: inekStock.id }, { name: 'Yulaf sütü', priceDelta: 1_200, stockOptionId: yulafStock.id }] })
          .expect(201)
      ).body.id;
      ids.ekstra = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ekstralar', minSelect: 0, maxSelect: 3, allowRepeat: true, options: [{ name: 'Ekstra shot', priceDelta: 900 }, { name: 'Tarçın' }, { name: 'Şurup', priceDelta: 600, active: false }] }).expect(201)).body.id;
      ids.pisme = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Pişme', minSelect: 1, maxSelect: 1, options: [{ name: 'Az pişmiş' }, { name: 'İyi pişmiş', isDefault: true }] }).expect(201)).body.id;

      // Bağ: ürün tarafından (sıralı) ve grup tarafından (ürün listesi).
      await api(A).put(`/pos/menu/items/${ids.latte}/option-groups`).send({ groupIds: [ids.boy, ids.sut, ids.ekstra] }).expect(200);
      await api(A).patch(`/pos/option-groups/${ids.pisme}`).send({ itemIds: [ids.burger] }).expect(200);
      // Menü ürününe grup bağlanmaz.
      await api(A).put(`/pos/menu/items/${ids.menu}/option-groups`).send({ groupIds: [ids.pisme] }).expect(400);
      await api(A).patch(`/pos/option-groups/${ids.pisme}`).send({ itemIds: [ids.burger, ids.menu] }).expect(400);

      const list = await groups();
      const sut = list.find((g: any) => g.id === ids.sut);
      expect(sut).toMatchObject({ prompt: 'Hangi süt?', minSelect: 1, maxSelect: 1, items: [{ id: ids.latte, name: 'Latte' }] });
      // Satış anahtarı stok opsiyonuna yazıldı: maliyet seçenekte görünür.
      expect(sut.options.map((o: any) => [o.name, o.stock?.label, o.stock?.cost])).toEqual([
        ['İnek sütü', 'Latte › Süt › İnek', 100],
        ['Yulaf sütü', 'Latte › Süt › Yulaf', 100],
      ]);
      const so = (await db.query(`SELECT name, sale_key FROM stock_recipe_options WHERE account_id = $1 ORDER BY name`, [A.accountId])).rows;
      expect(so.every((r) => r.sale_key === sut.options.find((o: any) => o.stock.label.endsWith(r.name)).saleKey)).toBe(true);
      const menuRes = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
      expect(menuRes.items.find((i: any) => i.id === ids.latte).optionGroupIds).toEqual([ids.boy, ids.sut, ids.ekstra]);

      // Kopya, sıra ve arşiv.
      const copy = (await api(A).post(`/pos/option-groups/${ids.ekstra}/copy`).expect(201)).body.id;
      expect((await groups()).find((g: any) => g.id === copy)).toMatchObject({ name: 'Ekstralar (kopya)', items: [] });
      await api(A).patch(`/pos/option-groups/${copy}`).send({ archived: true }).expect(200);
      expect((await groups()).find((g: any) => g.id === copy).archived).toBe(true);
    });

    it('set menü bölümleri: bileşen menü olamaz, alternatif grup en az iki bölüm; ürün türü değişince bağlar düşer', async () => {
      const slot = (body: Record<string, unknown>) => api(A).post('/pos/set-slots').send({ businessId: A.businessId, ...body });
      await slot({ name: 'Yanlış', items: [{ menuItemId: ids.menu }] }).expect(400);
      await slot({ name: 'Yanlış', minSelect: 2, maxSelect: 1 }).expect(400);
      ids.sAna = (await slot({ name: 'Ana yemek', items: [{ menuItemId: ids.burger, isDefault: true }, { menuItemId: ids.tavuk }] }).expect(201)).body.id;
      ids.sIcecek = (await slot({ name: 'İçecek', items: [{ menuItemId: ids.kola }, { menuItemId: ids.ayran }] }).expect(201)).body.id;
      ids.sTatli = (await slot({ name: 'Tatlı', items: [{ menuItemId: ids.sufle, priceDelta: 3_000 }] }).expect(201)).body.id;
      await api(A).put(`/pos/menu/items/${ids.latte}/set-slots`).send({ slots: [{ slotId: ids.sAna }] }).expect(400);
      await api(A).put(`/pos/menu/items/${ids.menu}/set-slots`).send({ slots: [{ slotId: ids.sAna }, { slotId: ids.sIcecek, alternativeGroup: 'Yan' }] }).expect(400);
      await api(A)
        .put(`/pos/menu/items/${ids.menu}/set-slots`)
        .send({ slots: [{ slotId: ids.sAna }, { slotId: ids.sIcecek, alternativeGroup: 'Yan' }, { slotId: ids.sTatli, alternativeGroup: 'Yan' }] })
        .expect(200);
      // Bileşen olan ürün menü ürününe çevrilemez.
      await api(A).patch(`/pos/menu/items/${ids.burger}`).send({ kind: 'SET' }).expect(400);
      const slots = (await api(A).get('/pos/set-slots').query({ businessId: A.businessId }).expect(200)).body.slots;
      expect(slots.find((s: any) => s.id === ids.sTatli)).toMatchObject({ minSelect: 1, maxSelect: 1, items: [expect.objectContaining({ name: 'Sufle', priceDelta: 3_000 })], usedBy: [{ id: ids.menu, name: 'Öğle menüsü', alternativeGroup: 'Yan' }] });
      const menuRes = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
      const set = menuRes.items.find((i: any) => i.id === ids.menu);
      expect(set).toMatchObject({ kind: 'SET', setSlots: [{ slotId: ids.sAna, alternativeGroup: null }, { slotId: ids.sIcecek, alternativeGroup: 'Yan' }, { slotId: ids.sTatli, alternativeGroup: 'Yan' }] });
      // Maliyet aralığı bileşen reçetelerinden: köfte (100) + kola (100) ya da ayran/sufle (reçetesiz → eksik).
      expect(set.setCost).toMatchObject({ min: 100, max: 200, incomplete: true });
    });

    it('hazır notlar: ekle, tekil, sırala, arşivle', async () => {
      const add = (text: string) => api(A).post('/pos/note-presets').send({ businessId: A.businessId, text });
      const a = (await add('Soğansız').expect(201)).body;
      const b = (await add('Acılı').expect(201)).body;
      await add('soğansız').expect(400);
      const c = (await add('Paket olacak').expect(201)).body;
      await api(A).put('/pos/note-presets/order').send({ businessId: A.businessId, ids: [b.id, a.id, c.id] }).expect(200);
      await api(A).patch(`/pos/note-presets/${c.id}`).send({ archived: true }).expect(200);
      const notes = (await api(A).get('/pos/note-presets').query({ businessId: A.businessId }).expect(200)).body.notes;
      expect(notes.map((n: any) => [n.text, n.archived])).toEqual([
        ['Acılı', false],
        ['Soğansız', false],
        ['Paket olacak', true],
      ]);
    });
  });

  describe('not önerileri', () => {
    it('üründe sık yazılan not önerilir; hazır nota çevrilince düşer, silinen kalem ve öteki işletme sayılmaz', async () => {
      const read = async () => (await api(A).get('/pos/note-presets/suggestions').query({ businessId: A.businessId }).expect(200)).body;
      const add = async (note: string) => {
        const t = await open();
        const r = await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.ayran, note });
        return r.ticket.lines.at(-1).id as string;
      };
      const lines = [];
      for (let i = 0; i < 5; i++) lines.push(await add(i % 2 ? 'limonsuz' : 'Limonsuz · acılı'));
      for (const [i, id] of lines.entries()) await db.query('UPDATE pos_ticket_lines SET created_at = created_at - make_interval(days => $2) WHERE id = $1', [id, i]);
      expect(await read()).toEqual({ days: 60, suggestions: [{ text: 'Limonsuz', uses: 5, days: 5, items: ['Ayran'] }], unused: [] });
      await db.query('UPDATE pos_ticket_lines SET removed_at = now() WHERE id = $1', [lines[0]]);
      expect((await read()).suggestions).toEqual([]);
      await db.query('UPDATE pos_ticket_lines SET removed_at = NULL WHERE id = $1', [lines[0]]);
      const note = (await api(A).post('/pos/note-presets').send({ businessId: A.businessId, text: 'limonsuz' }).expect(201)).body;
      expect((await read()).suggestions).toEqual([]);
      await api(A).patch(`/pos/note-presets/${note.id}`).send({ archived: true }).expect(200);
      expect((await read()).suggestions).toEqual([]);
      await db.query('DELETE FROM pos_note_presets WHERE id = $1', [note.id]);
      await api(B).get('/pos/note-presets/suggestions').query({ businessId: A.businessId }).expect(403);
    });
  });

  describe('satış ekranı', () => {
    it('satış paketi seçim gruplarını, set menü bölümlerini ve hazır notları taşır', async () => {
      const pkg = (await T().get('/pos/menu/terminal').expect(200)).body;
      const latte = pkg.items.find((i: any) => i.id === ids.latte);
      expect(latte).toMatchObject({ kind: 'ITEM', groupIds: [ids.boy, ids.sut, ids.ekstra], slots: [] });
      const ekstra = pkg.optionGroups.find((g: any) => g.id === ids.ekstra);
      // Kapalı seçenek pakette yok.
      expect(ekstra.options.map((o: any) => o.name)).toEqual(['Ekstra shot', 'Tarçın']);
      const set = pkg.items.find((i: any) => i.id === ids.menu);
      expect(set.kind).toBe('SET');
      expect(set.slots.map((s: any) => [s.name, s.alternativeGroup, s.components.map((c: any) => c.name)])).toEqual([
        ['Ana yemek', null, ['Burger', 'Tavuk']],
        ['İçecek', 'Yan', ['Kola', 'Ayran']],
        ['Tatlı', 'Yan', ['Sufle']],
      ]);
      expect(set.slots[0].components[0]).toMatchObject({ isDefault: true, groupIds: [ids.pisme] });
      expect(pkg.notePresets.map((n: any) => n.text)).toEqual(['Acılı', 'Soğansız']);
    });

    it('zorunlu seçim olmadan kalem eklenmez; seçimle eklenir, aynı seçim birleşir, adet alt satırları da değiştirir', async () => {
      let t = await open();
      const missing = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ids.latte }).expect(400);
      expect(missing.body).toMatchObject({ code: 'POS_OPTION_REQUIRED', message: 'Latte: Süt seçilmeli.', groups: [{ groupId: ids.sut, name: 'Süt', min: 1 }] });
      const buyuk = await optionId('Boy', 'Büyük');
      const yulaf = await optionId('Süt', 'Yulaf sütü');
      const inek = await optionId('Süt', 'İnek sütü');
      const shot = await optionId('Ekstralar', 'Ekstra shot');
      const tarcin = await optionId('Ekstralar', 'Tarçın');
      const surup = await optionId('Ekstralar', 'Şurup');
      // Kapalı seçenek ve en çok sınırı.
      await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: inek }, { optionId: surup }] }, 400);
      await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: inek }, { optionId: shot, quantity: 4 }] }, 400);

      const sel = [{ optionId: buyuk }, { optionId: yulaf }, { optionId: shot, quantity: 2 }, { optionId: tarcin }];
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: sel })).ticket;
      expect(t.lines).toHaveLength(1);
      const line = t.lines[0];
      expect(line).toMatchObject({ name: 'Latte (Büyük)', unitPrice: 10_500, quantity: 1, displayUnitPrice: 10_500 + 1_200 + 1_800, displayTotal: 13_500 });
      expect(line.children.map((c: any) => [c.kind, c.name, c.unitPrice, c.quantity])).toEqual([
        ['PORTION', 'Büyük', 0, 1],
        ['OPTION', 'Yulaf sütü', 1_200, 1],
        ['OPTION', 'Ekstra shot', 900, 2],
        ['OPTION', 'Tarçın', 0, 1],
      ]);
      expect(t.total).toBe(13_500);
      // Aynı seçim (farklı sırayla) adet artırır.
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [...sel].reverse() })).ticket;
      expect(t.lines).toHaveLength(1);
      expect(t.lines[0]).toMatchObject({ quantity: 2, displayTotal: 27_000 });
      expect(t.lines[0].children.find((c: any) => c.name === 'Ekstra shot').quantity).toBe(4);
      // Farklı seçim yeni kalem; varsayılanlar boy için uygulanır mı? Hayır: seçim verildiyse açıktır, porsiyon eksik → 400.
      await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: inek }] }, 400);
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: await optionId('Boy', 'Küçük') }, { optionId: inek }] })).ticket;
      expect(t.lines.map((l: any) => [l.name, l.displayTotal])).toEqual([
        ['Latte (Büyük)', 27_000],
        ['Latte (Küçük)', 8_000],
      ]);
      // Adet: alt satırlar birlikte değişir; alt satır doğrudan hedeflenemez.
      t = (await cmd(T(), t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 3 })).ticket;
      expect(t.lines[0].children.find((c: any) => c.name === 'Ekstra shot').quantity).toBe(6);
      expect(t.total).toBe(3 * 13_500 + 8_000);
      const child = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_QUANTITY', lineId: t.lines[0].children[0].id, quantity: 5 }).expect(400);
      expect(child.body.code).toBe('POS_LINE_CHILD');

      // Düzenle: seçim ve not değişir, adet korunur; not ayrıca da değişir.
      t = (await cmd(T(), t, { type: 'UPDATE_LINE', lineId: t.lines[1].id, options: [{ optionId: buyuk }, { optionId: inek }], note: 'Sıcak olsun' })).ticket;
      expect(t.lines[1]).toMatchObject({ name: 'Latte (Büyük)', note: 'Sıcak olsun', displayTotal: 10_500 });
      expect(t.lines[1].children.map((c: any) => c.name)).toEqual(['Büyük', 'İnek sütü']);
      t = (await cmd(T(), t, { type: 'SET_NOTE', lineId: t.lines[1].id, note: 'Soğansız · köpüksüz' })).ticket;
      expect(t.lines[1].note).toBe('Soğansız · köpüksüz');
      // Notlu kalemle aynı seçim yeni satır olur (not birleşmez).
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: buyuk }, { optionId: inek }] })).ticket;
      expect(t.lines).toHaveLength(3);
      // Olay günlüğü seçimi yazar.
      const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'ADD_ITEM' ORDER BY created_at LIMIT 1`, [t.id])).rows[0].payload;
      expect(ev.selection.map((s: any) => s.name)).toEqual(['Büyük', 'Yulaf sütü', 'Ekstra shot', 'Tarçın']);

      // Ödeme → satış kaydı: ek fiyatlı/stoklu seçenekler ayrı satır, fiyatsız seçenek notta.
      const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total })).ticket;
      const sale = (await db.query(`SELECT id, total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
      expect(sale.total).toBe(paid.total);
      const items = (await db.query(`SELECT name, quantity::float8 AS q, unit_price, total, note, in_bundle, category FROM sale_items WHERE sale_id = $1 ORDER BY total DESC, name`, [sale.id])).rows;
      expect(items.reduce((a, i) => a + i.total, 0)).toBe(sale.total);
      expect(items.find((i) => i.name === 'Latte (Büyük)' && i.q === 3)).toMatchObject({ unit_price: 10_500, note: 'Tarçın', in_bundle: false, category: 'Kahveler' });
      expect(items.find((i) => i.name === 'Yulaf sütü')).toMatchObject({ q: 3, total: 3_600, note: 'Latte (Büyük) seçeneği' });
      expect(items.find((i) => i.name === 'Ekstra shot')).toMatchObject({ q: 6, total: 5_400 });
      expect(items.filter((i) => i.name === 'İnek sütü').map((i) => i.total)).toEqual([0, 0]);

      // Stok: 5 bardak; yulaf 3 (seçilen), inek 2 (seçilen; varsayılan ikinci kez düşmez).
      expect(await level(stock.bardak)).toBe(95);
      expect(await level(stock.yulaf)).toBe(97);
      expect(await level(stock.inek)).toBe(98);
    });

    it('set menü: bölüm kuralları, fiyat paylaştırma, menü içinde satış ve bileşen reçetelerinden stok düşümü', async () => {
      let t = await open();
      // Seçimsiz: varsayılan Burger gelir ama "Yan" (içecek ya da tatlı) eksik.
      const r = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ids.menu }).expect(400);
      expect(r.body.code).toBe('POS_SET_REQUIRED');
      await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ids.sAna, menuItemId: ids.burger }, { slotId: ids.sIcecek, menuItemId: ids.kola }, { slotId: ids.sTatli, menuItemId: ids.sufle }] }, 400);
      const az = await optionId('Pişme', 'Az pişmiş');
      t = (
        await cmd(T(), t, {
          type: 'ADD_ITEM',
          menuItemId: ids.menu,
          quantity: 2,
          note: 'Hızlı',
          components: [
            { slotId: ids.sAna, menuItemId: ids.burger, options: [{ optionId: az }] },
            { slotId: ids.sIcecek, menuItemId: ids.kola },
          ],
        })
      ).ticket;
      const set = t.lines[0];
      expect(set).toMatchObject({ kind: 'SET', name: 'Öğle menüsü', unitPrice: 0, quantity: 2, displayUnitPrice: 35_000, displayTotal: 70_000, note: 'Hızlı' });
      expect(set.children.map((c: any) => [c.kind, c.slotName, c.name, c.unitPrice, c.quantity, c.children.map((o: any) => o.name)])).toEqual([
        ['COMPONENT', 'Ana yemek', 'Burger', 29_167, 2, ['Az pişmiş']],
        ['COMPONENT', 'İçecek', 'Kola', 5_833, 2, []],
      ]);
      // Tatlıyla (fiyat farklı) ikinci menü.
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ids.sAna, menuItemId: ids.tavuk }, { slotId: ids.sTatli, menuItemId: ids.sufle }] })).ticket;
      expect(t.lines[1].displayTotal).toBe(38_000);
      expect(t.total).toBe(108_000);
      const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 108_000 })).ticket;
      expect(paid.status).toBe('PAID');
      const sale = (await db.query(`SELECT id, total, tax_total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
      const items = (await db.query(`SELECT name, quantity::float8 AS q, total, tax_rate_bp, in_bundle, note FROM sale_items WHERE sale_id = $1 ORDER BY name`, [sale.id])).rows;
      expect(items.map((i) => [i.name, i.q, i.total, i.tax_rate_bp, i.in_bundle, i.note])).toEqual([
        ['Burger', 2, 58_334, 1000, true, 'Öğle menüsü · Hızlı · Az pişmiş'],
        ['Kola', 2, 11_666, 2000, true, 'Öğle menüsü · Hızlı'],
        ['Sufle', 1, 3_000 + Math.round((35_000 * 12_000) / 37_000), 1000, true, 'Öğle menüsü'],
        ['Tavuk', 1, 35_000 - Math.round((35_000 * 12_000) / 37_000), 1000, true, 'Öğle menüsü'],
      ]);
      expect(sale.total).toBe(108_000);
      // KDV bileşenin oranıyla (kola %20).
      expect(sale.tax_total).toBe(Math.round(11_666 - 11_666 / 1.2) + [58_334, 3_000 + Math.round((35_000 * 12_000) / 37_000), 35_000 - Math.round((35_000 * 12_000) / 37_000)].reduce((a, g) => a + Math.round(g - g / 1.1), 0));
      // Stok: iki köfte, iki kola şişesi (menü başlığı ve reçetesiz bileşenler stok bekletmez).
      expect(await level(stock.kofte)).toBe(98);
      expect(await level(stock.kolaSise)).toBe(98);
      // Satış sayılarında "Menü içinde" adedi.
      const counts = await report('sell-counts');
      expect(counts.rows.find((r: any) => r.label === 'Burger')).toMatchObject({ quantity: 2, bundleQty: 2 });
      // POS-2b: "Menü ek ücreti" sütunu (bölümdeki fiyat farkı × adet).
      expect(counts.rows.find((r: any) => r.label === 'Sufle')).toMatchObject({ bundleQty: 1, bundleExtra: 3_000 });
      expect(counts.rows.find((r: any) => r.label === 'Burger')).toMatchObject({ bundleExtra: 0 });
      expect(counts.columns.map((c: any) => c.key)).toContain('bundleExtra');
    });

    it('menü bölümündeki bileşen şubede satışa kapanınca menüde seçilemez', async () => {
      await api(A).put(`/pos/menu/items/${ids.ayran}/branches/${A.branchId}`).send({ available: false }).expect(200);
      const pkg = (await T().get('/pos/menu/terminal').expect(200)).body;
      expect(pkg.items.find((i: any) => i.id === ids.menu).slots[1].components.map((c: any) => c.name)).toEqual(['Kola']);
      const t = await open();
      const r = await T()
        .post(`/pos/tickets/${t.id}/commands`)
        .send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ids.sAna, menuItemId: ids.tavuk }, { slotId: ids.sIcecek, menuItemId: ids.ayran }] })
        .expect(400);
      expect(r.body.code).toBe('POS_SET_INVALID');
      await api(A).put(`/pos/menu/items/${ids.ayran}/branches/${A.branchId}`).send({ available: true }).expect(200);
      await cmd(T(), t, { type: 'DISCARD' });
    });
  });

  describe('raporlar', () => {
    it('seçim grubu satışları: seçenek başına adet, grup içi pay ve ek ciro; sekme süzgeci', async () => {
      const res = await report('option-sales');
      const row = (g: string, o: string) => res.rows.find((r: any) => r.group === g && r.option === o);
      expect(row('Süt', 'Yulaf sütü')).toMatchObject({ type: 'Zorunlu', quantity: 3, extra: 3_600, share: 60 });
      expect(row('Süt', 'İnek sütü')).toMatchObject({ quantity: 2, extra: 0, share: 40 });
      expect(row('Ekstralar', 'Ekstra shot')).toMatchObject({ type: 'İsteğe bağlı', quantity: 6, extra: 5_400, avgExtra: 900 });
      // Porsiyon: büyük 5 adet × 15 TL fark.
      expect(row('Boy', 'Büyük')).toMatchObject({ type: 'Porsiyon', quantity: 5, extra: 7_500 });
      expect(row('Pişme', 'Az pişmiş')).toMatchObject({ quantity: 2 });
      expect(res.cards.find((c: any) => c.key === 'extra').value).toBe(3_600 + 5_400 + 7_500);
      const portions = await report('option-sales', { groupBy: 'portion' });
      expect(new Set(portions.rows.map((r: any) => r.group))).toEqual(new Set(['Boy']));
      const searched = await report('option-sales', { q: 'yulaf' });
      expect(searched.rows.map((r: any) => r.option)).toEqual(['Yulaf sütü']);
    });

    it('ürün opsiyonları: ürünün satılan adedine göre seçilme oranı; menü içindeki bileşenin seçimleri de', async () => {
      const res = await report('product-options');
      const latteShot = res.rows.find((r: any) => r.product === 'Latte' && r.option === 'Ekstra shot');
      // Latte 5 adet satıldı (3 + 1 + 1); shot 6 kez → %120.
      expect(latteShot).toMatchObject({ quantity: 6, productQty: 5, rate: 120, extra: 5_400 });
      expect(res.rows.find((r: any) => r.product === 'Burger' && r.option === 'Az pişmiş')).toMatchObject({ quantity: 2, productQty: 2, rate: 100, inSet: true });
    });

    it('menü bileşenleri: bölüm içi pay, menü başına adet, fiyat farkı ve paylaştırılan ciro', async () => {
      const res = await report('set-components');
      const row = (slot: string, comp: string) => res.rows.find((r: any) => r.slot === slot && r.component === comp);
      expect(row('Ana yemek', 'Burger')).toMatchObject({ menu: 'Öğle menüsü', quantity: 2, share: 66.7, revenue: 58_334, delta: 0 });
      expect(row('Ana yemek', 'Tavuk')).toMatchObject({ quantity: 1, share: 33.3 });
      expect(row('Tatlı', 'Sufle')).toMatchObject({ quantity: 1, delta: 3_000 });
      expect(res.cards.find((c: any) => c.key === 'menus').value).toBe(3);
      expect(res.cards.find((c: any) => c.key === 'revenue').value).toBe(108_000);
    });

    it('seçim grupları: tanım ve dönemdeki kullanım; ürüne bağlı olmayan grup sayılır', async () => {
      // Dönem kullanımı isteğe bağlı: "Dönem kullanımını göster" açıkken adet ve ek ciro gelir.
      const res = await report('option-groups', { usage: 'yes' });
      const row = (n: string) => res.rows.find((r: any) => r.name === n);
      expect(row('Süt')).toMatchObject({ type: 'Zorunlu', mode: 'Tekli', limits: '1 / 1', options: 2, products: 1, quantity: 5, status: 'Aktif' });
      expect(row('Ekstralar')).toMatchObject({ type: 'İsteğe bağlı', mode: 'Çoklu', limits: '0 / 3 · tekrar', options: 3, extra: 5_400 });
      expect(row('Ekstralar (kopya)')).toMatchObject({ status: 'Arşivde' });
      const required = await report('option-groups', { groupBy: 'required' });
      expect(required.rows.map((r: any) => r.name).sort()).toEqual(['Pişme', 'Süt']);
    });

    it.each(['option-sales', 'product-options', 'set-components', 'option-groups'])('%s: başka hesap hiçbir şey görmez, dışa aktarılır', async (slug) => {
      const mine = await report(slug);
      expect(mine.rows.length).toBeGreaterThan(0);
      const other = (await api(B, B).get(`/sales-reports/${slug}`).query(range).expect(200)).body;
      expect(other.rows).toEqual([]);
      expect(JSON.stringify(other)).not.toMatch(/Latte|Öğle menüsü|Süt/);
      await api(B, B).get(`/sales-reports/${slug}`).query({ ...range, branchId: A.branchId }).expect(404);
      const csv = await api(A).get(`/sales-reports/${slug}/export`).query(range).expect(200);
      expect(csv.text.length).toBeGreaterThan(20);
    });
  });
  describe('porsiyon: reçete katsayısı ve barkod', () => {
    it('boy stok reçetesindeki boy opsiyonuna bağlanır (boya göre düşüm); boy barkodu okutulunca ürün o boyla eklenir', async () => {
      const units = (await api(A).get('/stock/units').expect(200)).body.items;
      const adet = units.find((u: any) => u.abbreviation === 'adet').id;
      const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kahve' }).expect(201)).body.id;
      const cekirdek = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Çekirdek porsiyonu', unitId: adet, type: 'RAW' }).expect(201)).body.id;
      await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: cekirdek, quantity: 100, unitId: adet, unitPrice: 100 }] }).expect(201);
      const filtre = await item({ name: 'Filtre kahve', price: 8_000, barcode: '8690000000999' });
      await api(A)
        .post('/stock/recipes')
        .send({
          businessId: A.businessId,
          kind: 'MENU',
          productKey: filtre.productKey,
          name: 'Filtre kahve',
          lines: [],
          groups: [{ name: 'Boy', required: true, options: [{ name: 'Normal', isDefault: true, lines: [{ productId: cekirdek, quantity: 1, unitId: adet }] }, { name: 'Büyük', lines: [{ productId: cekirdek, quantity: 2, unitId: adet }] }] }],
        })
        .expect(201);
      const stockOpts = (await api(A).get('/pos/option-groups/stock-options').query({ businessId: A.businessId }).expect(200)).body.options;
      const so = (label: string) => stockOpts.find((o: any) => o.label === label).id;
      const post = (options: unknown[]) => api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Filtre boyu', kind: 'PORTION', minSelect: 1, maxSelect: 1, options });
      // Barkod yalnız porsiyonda; ürün barkoduyla çakışamaz.
      await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'X', options: [{ name: 'A', barcode: '8690000000111' }] }).expect(400);
      await post([{ name: 'Normal', isDefault: true }, { name: 'Büyük', barcode: '8690000000999' }]).expect(400);
      const gid = (
        await post([
          { name: 'Normal', isDefault: true, stockOptionId: so('Filtre kahve › Boy › Normal') },
          { name: 'Büyük', priceDelta: 2_000, barcode: '8690000000555', stockOptionId: so('Filtre kahve › Boy › Büyük') },
        ]).expect(201)
      ).body.id;
      await api(A).put(`/pos/menu/items/${filtre.id}/option-groups`).send({ groupIds: [gid] }).expect(200);
      // Boy barkodu ürün barkodu olarak verilemez.
      // POS-1b: barkod çakışması 409 BARCODE_TAKEN.
      await api(A).patch(`/pos/menu/items/${ids.ayran}`).send({ barcode: '8690000000555' }).expect(409);

      let t = await open();
      t = (await cmd(T(), t, { type: 'ADD_ITEM', barcode: '8690000000555' })).ticket;
      expect(t.lines[0]).toMatchObject({ name: 'Filtre kahve (Büyük)', unitPrice: 10_000 });
      t = (await cmd(T(), t, { type: 'ADD_ITEM', barcode: '8690000000999' })).ticket;
      expect(t.lines.map((l: any) => l.name)).toEqual(['Filtre kahve (Büyük)', 'Filtre kahve (Normal)']);
      await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total });
      // Büyük 2, normal 1 porsiyon çekirdek: boyun reçetesi düştü (varsayılan ikinci kez düşmez).
      expect(await level(cekirdek)).toBe(97);
      const items = (await db.query(`SELECT i.name, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.name`, [t.id])).rows;
      expect(items).toEqual([
        { name: 'Büyük', total: 0 },
        { name: 'Filtre kahve (Büyük)', total: 10_000 },
        { name: 'Filtre kahve (Normal)', total: 8_000 },
        { name: 'Normal', total: 0 },
      ]);
    });
  });
  describe('porsiyon: boy zorunluluğu', () => {
    it('varsayılanı olmayan boy grubunda boy seçilmeden ürün eklenmez; varsayılan varsa o boyla eklenir', async () => {
      const ayrinti = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Bardak boyu', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Tek' }, { name: 'Duble', priceDelta: 2_000 }] }).expect(201)).body.id;
      const limonata = (await item({ name: 'Limonata', price: 5_000 })).id;
      await api(A).put(`/pos/menu/items/${limonata}/option-groups`).send({ groupIds: [ayrinti] }).expect(200);
      const [tek, duble] = [await optionId('Bardak boyu', 'Tek'), await optionId('Bardak boyu', 'Duble')];
      let t = await open();
      const add = (extra: object, status?: number) => cmd(T(), t, { type: 'ADD_ITEM', menuItemId: limonata, ...extra }, status);
      expect(await add({}, 400)).toMatchObject({ code: 'POS_OPTION_REQUIRED', groups: [{ groupId: ayrinti, name: 'Bardak boyu', min: 1 }] });
      await add({ options: [] }, 400);
      await add({ options: [{ optionId: tek }, { optionId: duble }] }, 400);
      expect((await T().get(`/pos/tickets/${t.id}`).expect(200)).body.lines).toEqual([]);
      t = (await add({ options: [{ optionId: duble }] })).ticket;
      expect(t.lines.map((l: any) => [l.name, l.unitPrice])).toEqual([['Limonata (Duble)', 7_000]]);
      // Varsayılan boy tanımlanınca seçim gönderilmese de o boyla eklenir.
      await api(A).patch(`/pos/option-groups/${ayrinti}`).send({ options: [{ id: tek, name: 'Tek', isDefault: true }, { id: duble, name: 'Duble', priceDelta: 2_000 }] }).expect(200);
      t = (await add({})).ticket;
      expect(t.lines.map((l: any) => [l.name, l.unitPrice])).toEqual([['Limonata (Duble)', 7_000], ['Limonata (Tek)', 5_000]]);
    });
  });

  describe('kategoriden beslenen menü bölümü', () => {
    it('bileşenler kategorinin ürünleridir; kategoriye eklenen yeni ürün kendiliğinden gelir, menü ürünü gelmez', async () => {
      const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
      const icecekCat = menu.categories.find((c: any) => c.name === 'İçecekler').id;
      const slot = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'Soğuk içecek', sourceCategoryId: icecekCat, items: [{ menuItemId: ids.burger }] }).expect(201)).body.id;
      const kahvalti = (await item({ name: 'Kahvaltı menüsü', price: 20_000, kind: 'SET' })).id;
      await api(A).put(`/pos/menu/items/${kahvalti}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
      const comps = async () => (await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === kahvalti).slots[0].components.map((c: any) => c.name);
      // Elle verilen liste yok sayılır: kaynak kategori esastır.
      expect(await comps()).toEqual(['Kola', 'Ayran']);
      const soda = (await item({ name: 'Soda', price: 3_000, menuCategoryId: icecekCat })).id;
      await item({ name: 'İçecek menüsü', price: 9_000, kind: 'SET', menuCategoryId: icecekCat });
      expect(await comps()).toEqual(['Kola', 'Ayran', 'Soda']);
      const t = await open();
      const r = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: kahvalti, components: [{ slotId: slot, menuItemId: soda }] })).ticket;
      expect(r.lines[0].children.map((c: any) => [c.name, c.unitPrice])).toEqual([['Soda', 20_000]]);
      await cmd(T(), r, { type: 'ADD_ITEM', menuItemId: kahvalti, components: [{ slotId: slot, menuItemId: ids.burger }] }, 400);
      await cmd(T(), r, { type: 'REMOVE_LINE', lineId: r.lines[0].id });
    });
  });
});
