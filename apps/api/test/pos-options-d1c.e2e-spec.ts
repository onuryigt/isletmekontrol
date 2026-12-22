/**
 * POS-2 geriye dönük düzeltmeler (Kardo çizelgesi 1.B, d1c): menü bölümü
 * "geçici kapalı", alternatif grubun bütün dalları boşalınca menünün satıştan
 * düşmesi, ürün bağında seçenek gizleme, adla kopyalama, seçenek malzemeleri
 * ve "Tüm seçeneklere uygula", seçenek raporlarının sınırları, çoklu barkod
 * eşleşmesinde aday listesi ve terminal profili varsayılanları.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-2 geriye dönük (d1c)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let lead: Person;
  let deviceToken: string;
  let session: string;
  let leadSession: string;
  let cash: { id: string };
  const ids: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const Lead = () => terminal(deviceToken, leadSession);
  const open = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const send = (t: { id: string; version: number }, body: Record<string, unknown>) => T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const pkg = async () => (await T().get('/pos/menu/terminal').expect(200)).body;
  const pkgItem = async (id: string) => (await pkg()).items.find((i: any) => i.id === id);
  const groups = async () => (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
  const slots = async () => (await api(A).get('/pos/set-slots').query({ businessId: A.businessId }).expect(200)).body.slots;
  const slot = async (body: Record<string, unknown>) => (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Geriye Dönük Kafe');
    B = await signup(app, 'Başka Kafe');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Deniz Kasa');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '3692' }).expect(200);
    await api(A).put(`/pos/staff/${lead.membershipId}/pin`).send({ pin: '9754' }).expect(200);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '3692');
    leadSession = await login(deviceToken, lead.membershipId, '9754');
    ids.burger = await item({ name: 'Burger', price: 30_000 });
    ids.kola = await item({ name: 'Kola', price: 6_000 });
    ids.ayran = await item({ name: 'Ayran', price: 4_000 });
    ids.patates = await item({ name: 'Patates', price: 5_000 });
    ids.salata = await item({ name: 'Salata', price: 5_000 });
    ids.menu = await item({ name: 'Burger menü', price: 38_000, kind: 'SET' });
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('menü bölümü geçici kapalı (D2-4)', () => {
    it('kapalı bölüm pakette yok; zorunluysa menü satılamaz ve nedeni söylenir; açılınca geri gelir', async () => {
      ids.ana = await slot({ name: 'Ana yemek', items: [{ menuItemId: ids.burger, isDefault: true }] });
      ids.icecek = await slot({ name: 'İçecek', items: [{ menuItemId: ids.kola, isDefault: true }, { menuItemId: ids.ayran }] });
      ids.tatli = await slot({ name: 'Tatlı', minSelect: 0, maxSelect: 1, items: [{ menuItemId: ids.salata }] });
      await api(A).put(`/pos/menu/items/${ids.menu}/set-slots`).send({ slots: [{ slotId: ids.ana }, { slotId: ids.icecek }, { slotId: ids.tatli }] }).expect(200);
      expect((await pkgItem(ids.menu)).slots.map((s: any) => s.name)).toEqual(['Ana yemek', 'İçecek', 'Tatlı']);
      let t = await open();

      // İsteğe bağlı bölüm kapanınca menü satılır, bölüm pakette görünmez.
      await api(A).patch(`/pos/set-slots/${ids.tatli}`).send({ paused: true }).expect(200);
      expect((await slots()).find((s: any) => s.id === ids.tatli)).toMatchObject({ paused: true, archived: false });
      expect((await pkgItem(ids.menu)).slots.map((s: any) => s.name)).toEqual(['Ana yemek', 'İçecek']);
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.menu })).ticket;
      expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['Burger', 'Kola']);
      // Kapalı bölümden seçim reddedilir.
      expect((await send(t, { type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ids.ana, menuItemId: ids.burger }, { slotId: ids.icecek, menuItemId: ids.kola }, { slotId: ids.tatli, menuItemId: ids.salata }] }).expect(400)).body.code).toBe('POS_SET_INVALID');

      // Zorunlu bölüm kapanınca menü paketten düşer; eski paketle gönderilen komut nedenini söyler.
      await api(A).patch(`/pos/set-slots/${ids.icecek}`).send({ paused: true }).expect(200);
      expect(await pkgItem(ids.menu)).toBeUndefined();
      const e = (await send(t, { type: 'ADD_ITEM', menuItemId: ids.menu }).expect(400)).body;
      expect(e).toMatchObject({ code: 'POS_SET_PAUSED', message: 'Burger menü şu an satılamıyor: "İçecek" bölümü geçici kapalı.', menuItemId: ids.menu });
      // Arşivlenmeden kapatıldı: düzenlemede kalır, kullanan menüler görünür.
      expect((await slots()).find((s: any) => s.id === ids.icecek)).toMatchObject({ paused: true, archived: false, usedBy: [expect.objectContaining({ id: ids.menu })] });

      await api(A).patch(`/pos/set-slots/${ids.icecek}`).send({ paused: false }).expect(200);
      await api(A).patch(`/pos/set-slots/${ids.tatli}`).send({ paused: false }).expect(200);
      expect((await pkgItem(ids.menu)).slots).toHaveLength(3);
      const audit = (await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.set_slot_%' ORDER BY created_at`, [A.accountId])).rows.map((r) => r.action);
      expect(audit).toEqual(expect.arrayContaining(['pos.set_slot_paused', 'pos.set_slot_resumed']));
    });

    it('kopyalama: verilen adla kopyalanır (boşsa "(kopya)")', async () => {
      const named = (await api(A).post(`/pos/set-slots/${ids.icecek}/copy`).send({ name: 'Soğuk içecek' }).expect(201)).body.id;
      const plain = (await api(A).post(`/pos/set-slots/${ids.icecek}/copy`).send({}).expect(201)).body.id;
      const list = await slots();
      expect(list.find((s: any) => s.id === named)).toMatchObject({ name: 'Soğuk içecek', items: [expect.objectContaining({ menuItemId: ids.kola }), expect.objectContaining({ menuItemId: ids.ayran })] });
      expect(list.find((s: any) => s.id === plain).name).toBe('İçecek (kopya)');
      const g = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Pişme', minSelect: 1, maxSelect: 1, options: [{ name: 'Az' }, { name: 'İyi', isDefault: true }] }).expect(201)).body.id;
      const gc = (await api(A).post(`/pos/option-groups/${g}/copy`).send({ name: 'Pişme (burger)' }).expect(201)).body.id;
      expect((await groups()).find((x: any) => x.id === gc)).toMatchObject({ name: 'Pişme (burger)', options: [expect.objectContaining({ name: 'Az' }), expect.objectContaining({ name: 'İyi' })] });
      await api(A).post(`/pos/set-slots/${ids.icecek}/copy`).send({ name: '' }).expect(400);
      // Detay adresinden işletme: grup ya da bölüm; başka hesapta bulunamaz.
      expect((await api(A).get(`/pos/option-owner/${g}`).expect(200)).body).toEqual({ kind: 'group', businessId: A.businessId });
      expect((await api(A).get(`/pos/option-owner/${ids.icecek}`).expect(200)).body).toEqual({ kind: 'slot', businessId: A.businessId });
      await api(B, B).get(`/pos/option-owner/${ids.icecek}`).expect(404);
      await api(B, B).get(`/pos/option-owner/${g}`).expect(404);
      await api(B, B).patch(`/pos/set-slots/${ids.icecek}`).send({ paused: true }).expect(404);
      await api(B, B).post(`/pos/option-groups/${g}/copy`).send({ name: 'Kopya' }).expect(404);
      await api(A).get(`/pos/option-owner/${randomUUID()}`).expect(404);
      // Başka hesap kopyalayamaz.
      await api(B, B).post(`/pos/set-slots/${ids.icecek}/copy`).send({ name: 'Sızma' }).expect(404);
    });
  });

  it('menünün bileşenleri kendi KDV oranını taşır; başlığın oranı bileşene yazılmaz', async () => {
    const yemek = await item({ name: 'Izgara', price: 20_000, taxRateBp: 1000 });
    const icki = await item({ name: 'Özel içecek', price: 10_000, taxRateBp: 2000 });
    const set = await item({ name: 'İki oranlı menü', price: 30_000, kind: 'SET', taxRateBp: 1000 });
    const a = await slot({ name: 'Izgara bölümü', items: [{ menuItemId: yemek, isDefault: true }] });
    const b = await slot({ name: 'Özel içecek bölümü', items: [{ menuItemId: icki, isDefault: true }] });
    await api(A).put(`/pos/menu/items/${set}/set-slots`).send({ slots: [{ slotId: a }, { slotId: b }] }).expect(200);
    const t = (await cmd(T(), await open(), { type: 'ADD_ITEM', menuItemId: set })).ticket;
    const read = (await T().get(`/pos/tickets/${t.id}`).expect(200)).body;
    for (const line of [t.lines[0], read.lines[0]]) {
      expect(line).toMatchObject({ taxRateBp: 1000, displayTotal: 30_000 });
      expect(line.children.map((c: any) => [c.name, c.taxRateBp, c.total])).toEqual([['Izgara', 1000, 20_000], ['Özel içecek', 2000, 10_000]]);
    }
  });

  it('alternatif grubun bütün dalları boşsa menü satıştan düşer; tükendi işaretli bileşen de sayılır; biri açılınca geri gelir (D2-10)', async () => {
    const yan1 = await slot({ name: 'Patates', items: [{ menuItemId: ids.patates }] });
    const yan2 = await slot({ name: 'Salata', items: [{ menuItemId: ids.salata }] });
    const altMenu = await item({ name: 'Doyuran menü', price: 34_000, kind: 'SET' });
    await api(A).put(`/pos/menu/items/${altMenu}/set-slots`).send({ slots: [{ slotId: ids.ana }, { slotId: yan1, alternativeGroup: 'Yan' }, { slotId: yan2, alternativeGroup: 'Yan' }] }).expect(200);
    expect(await pkgItem(altMenu)).toBeDefined();
    // Bir dal şubede satışa kapalı, diğeri tükendi: menü pakette yok.
    await api(A).put(`/pos/menu/items/${ids.patates}/branches/${A.branchId}`).send({ available: false }).expect(200);
    expect(await pkgItem(altMenu)).toBeDefined();
    await Lead().put('/pos/stock-outs').send({ menuItemId: ids.salata, out: true }).expect(200);
    expect(await pkgItem(altMenu)).toBeUndefined();
    let t = await open();
    expect((await send(t, { type: 'ADD_ITEM', menuItemId: altMenu }).expect(400)).body.code).toBe('POS_SET_REQUIRED');
    // Salata yeniden açılınca menü döner ve salatayla satılır.
    await Lead().put('/pos/stock-outs').send({ menuItemId: ids.salata, out: false }).expect(200);
    expect((await pkgItem(altMenu)).slots.map((s: any) => [s.name, s.components.length])).toEqual([
      ['Ana yemek', 1],
      ['Patates', 0],
      ['Salata', 1],
    ]);
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: altMenu, components: [{ slotId: ids.ana, menuItemId: ids.burger }, { slotId: yan2, menuItemId: ids.salata }] })).ticket;
    expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['Burger', 'Salata']);
    await api(A).put(`/pos/menu/items/${ids.patates}/branches/${A.branchId}`).send({ available: true }).expect(200);
  });

  describe('ürün bağında seçenek gizleme (D2-6)', () => {
    it('gizlenen seçenek o üründe pakette yok ve seçilemez, başka üründe var; verilmezse korunur; zorunlu grupta en az bir açık kalır', async () => {
      const sut = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt', minSelect: 1, maxSelect: 1, options: [{ name: 'İnek', isDefault: true }, { name: 'Yulaf', priceDelta: 1_000 }, { name: 'Badem', priceDelta: 1_500 }] }).expect(201)).body.id;
      const g = (await groups()).find((x: any) => x.id === sut);
      const opt = (n: string) => g.options.find((o: any) => o.name === n).id;
      ids.latte = await item({ name: 'Latte', price: 9_000 });
      ids.cay = await item({ name: 'Sütlü çay', price: 4_000 });
      const r = (await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut], hidden: [{ groupId: sut, optionIds: [opt('Yulaf')] }] }).expect(200)).body;
      expect(r.hidden).toEqual({ [sut]: [opt('Yulaf')] });
      await api(A).put(`/pos/menu/items/${ids.latte}/option-groups`).send({ groupIds: [sut] }).expect(200);
      const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
      expect(menu.items.find((i: any) => i.id === ids.cay).optionGroupHidden).toEqual({ [sut]: [opt('Yulaf')] });
      expect(menu.items.find((i: any) => i.id === ids.latte).optionGroupHidden).toEqual({});

      const p = await pkg();
      expect(p.items.find((i: any) => i.id === ids.cay)).toMatchObject({ groupIds: [sut], hiddenOptions: { [sut]: [opt('Yulaf')] } });
      expect(p.items.find((i: any) => i.id === ids.latte).hiddenOptions).toBeUndefined();
      // Grup tanımı ortak: seçenek pakette durur (latte için).
      expect(p.optionGroups.find((x: any) => x.id === sut).options.map((o: any) => o.name)).toEqual(['İnek', 'Yulaf', 'Badem']);

      let t = await open();
      expect((await send(t, { type: 'ADD_ITEM', menuItemId: ids.cay, options: [{ optionId: opt('Yulaf') }] }).expect(400)).body.code).toBe('POS_OPTION_INVALID');
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: opt('Yulaf') }] })).ticket;
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.cay, options: [{ optionId: opt('Badem') }] })).ticket;
      expect(t.lines.map((l: any) => l.children.map((c: any) => c.name).join())).toEqual(['Yulaf', 'Badem']);

      await api(B, B).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut], hidden: [] }).expect(404);
      // Grup düzenlenirken yalnız gizli seçeneği açık bırakmak da reddedilir.
      await api(A).patch(`/pos/option-groups/${sut}`).send({
        options: g.options.map((o: { id: string; name: string }) => ({ id: o.id, name: o.name, active: o.name === 'Yulaf' })),
      }).expect(400);
      // `hidden` verilmeden (eski istemci) kaydedilince gizleme korunur; boş liste açar.
      await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut] }).expect(200);
      expect((await pkgItem(ids.cay)).hiddenOptions).toEqual({ [sut]: [opt('Yulaf')] });
      // Kurallar: bütün seçenekler gizlenemez; zorunlu grupta açık seçenek kalmalı; başka grubun seçeneği olmaz.
      expect((await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut], hidden: [{ groupId: sut, optionIds: [opt('İnek'), opt('Yulaf'), opt('Badem')] }] }).expect(400)).body.message).toMatch(/Süt/);
      await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [], hidden: [{ groupId: sut, optionIds: [opt('Yulaf')] }] }).expect(400);
      await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut], hidden: [{ groupId: sut, optionIds: [randomUUID()] }] }).expect(400);
      await api(A).put(`/pos/menu/items/${ids.cay}/option-groups`).send({ groupIds: [sut], hidden: [] }).expect(200);
      expect((await pkgItem(ids.cay)).hiddenOptions).toBeUndefined();
      ids.sut = sut;
    });
  });

  describe('seçenek malzemeleri ve "Tüm seçeneklere uygula" (D2-2)', () => {
    let kg: string;
    let gram: string;
    let cheddar: string;
    let kap: string;
    let sos: string;
    beforeAll(async () => {
      const units = (await api(A).get('/stock/units').expect(200)).body.items;
      kg = units.find((u: any) => u.abbreviation === 'kg').id;
      gram = units.find((u: any) => u.abbreviation === 'g').id;
      const adet = units.find((u: any) => u.abbreviation === 'adet').id;
      const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id;
      cheddar = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Cheddar', unitId: kg, type: 'RAW' }).expect(201)).body.id;
      kap = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Sos kabı', unitId: adet, type: 'RAW' }).expect(201)).body.id;
      sos = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Sos', minSelect: 0, maxSelect: null, options: [{ name: 'Cheddar sos', priceDelta: 1_500 }, { name: 'Barbekü' }] }).expect(201)).body.id;
      ids.tost = await item({ name: 'Tost', price: 10_000 });
      await api(A).put(`/pos/menu/items/${ids.burger}/option-groups`).send({ groupIds: [sos] }).expect(200);
      await api(A).put(`/pos/menu/items/${ids.tost}/option-groups`).send({ groupIds: [sos] }).expect(200);
      ids.adet = adet;
    });

    it('seçeneğin malzemesi grubu kullanan her ürünün reçetesine yazılır; tümüne uygula her seçeneğin reçetesine yazar', async () => {
      const g = (await groups()).find((x: any) => x.id === sos);
      const cheddarSos = g.options.find((o: any) => o.name === 'Cheddar sos').id;
      const bbq = g.options.find((o: any) => o.name === 'Barbekü').id;
      let r = (await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body;
      expect(r.items.map((i: any) => i.name).sort()).toEqual(['Burger', 'Tost']);
      expect(r.options.map((o: any) => [o.name, o.lines.length, o.covered])).toEqual([
        ['Cheddar sos', 0, 0],
        ['Barbekü', 0, 0],
      ]);

      const w = (await api(A).put(`/pos/option-groups/${sos}/options/${cheddarSos}/recipe`).send({ lines: [{ productId: cheddar, quantity: 30, unitId: gram }] }).expect(200)).body;
      expect(w).toMatchObject({ recipes: 2, recipesCreated: 2, options: 1 });
      r = (await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body;
      expect(r.options[0]).toMatchObject({ name: 'Cheddar sos', covered: 2, varies: false, lines: [expect.objectContaining({ productId: cheddar, productName: 'Cheddar', quantity: 30, unitId: gram, unit: 'g' })] });

      const all = (await api(A).post(`/pos/option-groups/${sos}/recipes/apply-all`).send({ productId: kap, quantity: 1, unitId: ids.adet }).expect(200)).body;
      expect(all).toMatchObject({ recipes: 2, recipesCreated: 0, options: 2 });
      // Her ürünün reçetesinde her seçeneğe kap yazıldı; cheddar satırı kaldı.
      const rows = (
        await db.query(
          `SELECT r.name AS recipe, o.name AS option, p.name AS product, l.base_quantity::float8 AS base
           FROM stock_recipe_lines l JOIN stock_recipe_options o ON o.id = l.option_id JOIN stock_recipes r ON r.id = l.recipe_id JOIN stock_products p ON p.id = l.product_id
           WHERE r.account_id = $1 ORDER BY 1, 2, 3`,
          [A.accountId],
        )
      ).rows;
      expect(rows.map((x) => [x.recipe, x.option, x.product, x.base])).toEqual([
        ['Burger', 'Barbekü', 'Sos kabı', 1],
        ['Burger', 'Cheddar sos', 'Cheddar', 0.03],
        ['Burger', 'Cheddar sos', 'Sos kabı', 1],
        ['Tost', 'Barbekü', 'Sos kabı', 1],
        ['Tost', 'Cheddar sos', 'Cheddar', 0.03],
        ['Tost', 'Cheddar sos', 'Sos kabı', 1],
      ]);
      // İkinci uygulama miktarı değiştirir, satır çoğalmaz.
      await api(A).post(`/pos/option-groups/${sos}/recipes/apply-all`).send({ productId: kap, quantity: 2, unitId: ids.adet }).expect(200);
      expect((await db.query(`SELECT COUNT(*)::int AS n, SUM(base_quantity)::float8 AS s FROM stock_recipe_lines l JOIN stock_products p ON p.id = l.product_id WHERE p.id = $1`, [kap])).rows[0]).toEqual({ n: 4, s: 8 });
      // Bir ürünün reçetesi elle değişirse "ürünlere göre farklı" denir.
      r = (await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body;
      expect(r.options.find((o: any) => o.optionId === bbq)).toMatchObject({ covered: 2, varies: false });
      await db.query(`UPDATE stock_recipe_lines SET quantity = 5, base_quantity = 5 WHERE id = (SELECT l.id FROM stock_recipe_lines l JOIN stock_recipes r ON r.id = l.recipe_id WHERE r.name = 'Tost' AND l.product_id = $1 LIMIT 1)`, [kap]);
      r = (await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body;
      expect(r.options.some((o: any) => o.varies)).toBe(true);
      // Kurallar: aynı kart iki kez, birim ailesi uymayan, başka hesabın grubu.
      await api(A).put(`/pos/option-groups/${sos}/options/${cheddarSos}/recipe`).send({ lines: [{ productId: cheddar, quantity: 30, unitId: gram }, { productId: cheddar, quantity: 10, unitId: gram }] }).expect(400);
      expect((await api(A).put(`/pos/option-groups/${sos}/options/${cheddarSos}/recipe`).send({ lines: [{ productId: cheddar, quantity: 1, unitId: ids.adet }] }).expect(400)).body.message).toMatch(/birim/);
      await api(B, B).get(`/pos/option-groups/${sos}/recipes`).expect(404);
      await api(B, B).put(`/pos/option-groups/${sos}/options/${cheddarSos}/recipe`).send({ lines: [] }).expect(404);
      await api(B, B).post(`/pos/option-groups/${sos}/recipes/apply-all`).send({ productId: kap, quantity: 3, unitId: ids.adet }).expect(404);
      const other = (await api(B, B).post('/pos/option-groups').send({ businessId: B.businessId, name: 'Başka sos', options: [{ name: 'Acı' }] }).expect(201)).body.id;
      const foreign = await api(B, B).post(`/pos/option-groups/${other}/recipes/apply-all`).send({ productId: kap, quantity: 1, unitId: ids.adet }).expect(404);
      expect(foreign.body.message).toBe('Stok kartı bulunamadı.');
      expect((await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body).toEqual(r);
      // Aynı satış anahtarını taşıyan kopya başka ürünün reçetesini değiştiremez.
      const copy = (await api(A).post(`/pos/option-groups/${sos}/copy`).send({ name: 'Başka ürünün sosu' }).expect(201)).body.id;
      await api(A).post(`/pos/option-groups/${copy}/recipes/apply-all`).send({ productId: kap, quantity: 6, unitId: ids.adet }).expect(400);
      // Boş liste malzemeleri kaldırır.
      await api(A).put(`/pos/option-groups/${sos}/options/${cheddarSos}/recipe`).send({ lines: [] }).expect(200);
      r = (await api(A).get(`/pos/option-groups/${sos}/recipes`).expect(200)).body;
      expect(r.options[0]).toMatchObject({ lines: [], covered: 0 });
    });

    it('hiçbir ürüne bağlı olmayan grupta açıklayıcı hata', async () => {
      const lone = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boşta', options: [{ name: 'X' }] }).expect(201)).body.id;
      const res = await api(A).post(`/pos/option-groups/${lone}/recipes/apply-all`).send({ productId: kap, quantity: 1, unitId: ids.adet }).expect(400);
      expect(res.body.message).toMatch(/hiçbir ürüne bağlı değil/);
    });
  });

  describe('çoklu barkod eşleşmesi (D2-11)', () => {
    it('POS_BARCODE_AMBIGUOUS gövdesinde aday listesi (ad, boy, fiyat); seçilen ürün okutulan boyla eklenir', async () => {
      const boy = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'PORTION', options: [{ name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 1_500, barcode: 'BOY-BUYUK-1' }] }).expect(201)).body.id;
      ids.americano = await item({ name: 'Americano', price: 8_000 });
      ids.mocha = await item({ name: 'Mocha', price: 11_000 });
      ids.filtre = await item({ name: 'Filtre', price: 7_000 });
      for (const id of [ids.americano, ids.mocha, ids.filtre]) await api(A).put(`/pos/menu/items/${id}/option-groups`).send({ groupIds: [boy] }).expect(200);
      // Filtrede büyük boy gizli: aday listesinde görünmez.
      const buyuk = (await groups()).find((x: any) => x.id === boy).options.find((o: any) => o.name === 'Büyük').id;
      await api(A).put(`/pos/menu/items/${ids.filtre}/option-groups`).send({ groupIds: [boy], hidden: [{ groupId: boy, optionIds: [buyuk] }] }).expect(200);
      const price = (value: number | null) => api(A).post(`/pos/delivery/${A.branchId}/prices`).send({ target: 'item:' + ids.americano, channel: 'TAKEAWAY', price: value }).expect(201);
      await price(9000);
      let t = await open();
      const e = (await send(t, { type: 'ADD_ITEM', barcode: 'BOY-BUYUK-1' }).expect(400)).body;
      expect(e).toMatchObject({ code: 'POS_BARCODE_AMBIGUOUS', barcode: 'BOY-BUYUK-1' });
      expect(e.candidates).toEqual([
        { menuItemId: ids.americano, name: 'Americano', portionName: 'Büyük', unitPrice: 10_500 },
        { menuItemId: ids.mocha, name: 'Mocha', portionName: 'Büyük', unitPrice: 12_500 },
      ]);
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.mocha, barcode: 'BOY-BUYUK-1' })).ticket;
      expect(t.lines[0]).toMatchObject({ name: 'Mocha (Büyük)', unitPrice: 12_500 });
      await Lead().put('/pos/stock-outs').send({ menuItemId: ids.mocha, out: true }).expect(200);
      const single = (await cmd(T(), await open(), { type: 'ADD_ITEM', barcode: 'BOY-BUYUK-1' })).ticket;
      expect(single.lines[0]).toMatchObject({ name: 'Americano (Büyük)', unitPrice: 10_500 });
      await Lead().put('/pos/stock-outs').send({ menuItemId: ids.mocha, out: false }).expect(200);
      // Elle tükendi işareti kalksa da günlük sınırı dolan ürün aday olamaz.
      const limit = '/pos/daily-limits/' + ids.mocha;
      await Lead().put(limit).send({ limits: Array(7).fill(1) }).expect(200);
      const limited = (await cmd(T(), await open(), { type: 'ADD_ITEM', barcode: 'BOY-BUYUK-1' })).ticket;
      expect(limited.lines[0]).toMatchObject({ name: 'Americano (Büyük)', unitPrice: 10_500 });
      await Lead().put(limit).send({ limits: Array(7).fill(0) }).expect(200);
      expect((await send(t, { type: 'ADD_ITEM', barcode: 'BOY-BUYUK-1' }).expect(400)).body.code).toBe('POS_BARCODE_AMBIGUOUS');
      await price(null);
      // Ürünün kendi barkodu değilse ve boyu yoksa barkod yok sayılır (ürün varsayılanla eklenir).
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.kola, barcode: 'BOY-BUYUK-1' })).ticket;
      expect(t.lines[1]).toMatchObject({ name: 'Kola', unitPrice: 6_000 });
    });
  });

  describe('seçenek raporlarının sınırları (D2-5)', () => {
    let range: { from: string; to: string };
    beforeAll(async () => {
      // Satış: Latte (Yulaf), Sütlü çay (Badem) ve Mocha (Büyük) ödenir.
      let t = await open();
      const g = (await groups()).find((x: any) => x.id === ids.sut);
      const opt = (n: string) => g.options.find((o: any) => o.name === n).id;
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: opt('Yulaf') }] })).ticket;
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.cay, options: [{ optionId: opt('Badem') }] })).ticket;
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.mocha, barcode: 'BOY-BUYUK-1' })).ticket;
      const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total })).ticket;
      range = { from: paid.businessDate, to: paid.businessDate };
    });
    const report = async (slug: string, query: Record<string, string>) => (await api(A).get(`/sales-reports/${slug}`).query(query).expect(200)).body;

    it('700 günlük aralık kabul edilir, 731 reddedilir, kalem dökümü 366 günle sınırlıdır', async () => {
      for (const slug of ['option-sales', 'product-options', 'set-components', 'option-groups']) await report(slug, { from: '2024-01-01', to: '2025-11-30' });
      await report('option-sales', { from: '2024-01-01', to: '2025-12-30' });
      const e = await api(A).get('/sales-reports/option-sales').query({ from: '2024-01-01', to: '2025-12-31' }).expect(400);
      expect(e.body.message).toMatch(/730/);
      await report('items', { from: '2024-01-01', to: '2024-12-31' });
      const items = await api(A).get('/sales-reports/items').query({ from: '2024-01-01', to: '2025-01-01' }).expect(400);
      expect(items.body.message).toMatch(/366/);
    });

    it('X-R00/23 satış sayılarında artık gün dahil iki yıl kabul edilir, 732 gün reddedilir', async () => {
      await report('sell-counts', { from: '2024-01-01', to: '2025-11-30' });
      await report('sell-counts', { from: '2024-01-01', to: '2025-12-31' });
      const e = await api(A).get('/sales-reports/sell-counts').query({ from: '2024-01-01', to: '2026-01-01' }).expect(400);
      expect(e.body.message).toMatch(/731/);
    });

    it('seçim grubu çoklu süzgeci; arama üst kalemin ürün adına da bakar; süzgeç seçeneklerinde gruplar', async () => {
      const boy = (await groups()).find((x: any) => x.name === 'Boy').id;
      const both = await report('option-sales', { ...range, optionGroups: `${ids.sut},${boy}` });
      expect(both.rows.map((r: any) => r.option).sort()).toEqual(['Badem', 'Büyük', 'Yulaf']);
      const one = await report('option-sales', { ...range, optionGroups: boy });
      expect(one.rows.map((r: any) => r.option)).toEqual(['Büyük']);
      expect((await report('option-groups', { ...range, optionGroups: boy })).rows.map((r: any) => r.name)).toEqual(['Boy']);
      expect((await report('product-options', { ...range, optionGroups: ids.sut })).rows.map((r: any) => r.product).sort()).toEqual(['Latte', 'Sütlü çay']);
      await api(A).get('/sales-reports/option-sales').query({ ...range, optionGroups: 'x,y' }).expect(400);
      // "latte" yazınca Latte'de seçilen Yulaf gelir (seçenek ya da grup adı değil).
      expect((await report('option-sales', { ...range, q: 'latte' })).rows.map((r: any) => r.option)).toEqual(['Yulaf']);
      const opts = (await api(A).get('/sales-reports/options').query(range).expect(200)).body;
      expect(opts.optionGroups.map((g: any) => g.label)).toEqual(expect.arrayContaining(['Süt', 'Boy', 'Sos']));
      // Başka hesabın grupları görünmez.
      const other = (await api(B, B).get('/sales-reports/options').query(range).expect(200)).body;
      expect(other.optionGroups.map((x: { value: string }) => x.value)).not.toContain(boy);
      for (const slug of ['option-sales', 'option-groups', 'product-options']) {
        await api(B, B).get('/sales-reports/' + slug).query({ ...range, optionGroups: boy }).expect(404);
      }
    });

    it('u-rapor-satis (33–35): dönemde hiç seçilmeyen seçenek, ürün × seçenek ve bileşen kartı', async () => {
      const surup = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Şurup', minSelect: 0, maxSelect: 1, options: [{ name: 'Karamel' }, { name: 'Fındık' }, { name: 'Vanilya' }] }).expect(201)).body.id;
      const frappe = await item({ name: 'Frappe', price: 9_000 });
      await api(A).put(`/pos/menu/items/${frappe}/option-groups`).send({ groupIds: [surup] }).expect(200);
      const g = (await groups()).find((x: any) => x.id === surup);
      let t = await open();
      t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: frappe, options: [{ optionId: g.options.find((o: any) => o.name === 'Karamel').id }] })).ticket;
      await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total });
      const opt = await report('option-sales', { ...range, q: 'Şurup' });
      const idle = opt.sections.find((x: any) => x.title.startsWith('Dönemde hiç seçilmeyen'));
      expect(idle.rows.map((r: any) => r.option).sort()).toEqual(['Fındık', 'Vanilya']);
      expect(idle.rows[0]).toMatchObject({ group: 'Şurup', products: 1 });
      expect(opt.cards.find((c: any) => c.key === 'idle')).toMatchObject({ value: 2 });
      // Hiçbir ürüne bağlı olmayan grubun seçeneği aday değildir.
      expect((await report('option-sales', { ...range, q: 'Boşta' })).sections[0].rows).toEqual([]);
      const prod = await report('product-options', { ...range, q: 'Frappe' });
      expect(prod.sections[0].rows.map((r: any) => `${r.product}/${r.option}`).sort()).toEqual(['Frappe/Fındık', 'Frappe/Vanilya']);
      expect(prod.cards.find((c: any) => c.key === 'idle')).toMatchObject({ value: 2 });
      const set = await report('set-components', range);
      expect(set.cards.find((c: any) => c.key === 'idle')).toMatchObject({ label: 'Dönemde hiç seçilmeyen' });
      expect(set.sections[0].columns.map((c: any) => c.key)).toEqual(['menu', 'slot', 'component']);
      // Başka hesabın tanımları karışmaz.
      expect((await api(B, B).get('/sales-reports/option-sales').query(range).expect(200)).body.sections[0].rows).toEqual([]);
    });

    it('arşivlenen grup geçmiş satışta korunur, etkin süzgecinde gizlenir', async () => {
      await api(A).patch(`/pos/option-groups/${ids.sut}`).send({ archived: true }).expect(200);
      for (const slug of ['option-sales', 'option-groups', 'product-options']) {
        const q = { ...range, optionGroups: ids.sut };
        expect((await report(slug, q)).rows.length).toBeGreaterThan(0);
        expect((await report(slug, { ...q, optionArchive: 'active' })).rows).toEqual([]);
      }
      await api(A).patch(`/pos/option-groups/${ids.sut}`).send({ archived: false }).expect(200);
    });
  });

  it('menü bileşenleri raporunda en çok ve en az seçilen bileşen kartları', async () => {
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.menu, quantity: 2 })).ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ids.ana, menuItemId: ids.burger }, { slotId: ids.icecek, menuItemId: ids.ayran }] })).ticket;
    const paid = (await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total })).ticket;
    const range = { from: paid.businessDate, to: paid.businessDate };
    const r = (await api(A).get('/sales-reports/set-components').query(range).expect(200)).body;
    const card = (k: string) => r.cards.find((c: any) => c.key === k)?.value;
    expect(card('top')).toMatch(/^Burger \(Ana yemek, %100\)$/);
    expect(card('low')).toMatch(/İçecek/);
    await api(A).patch(`/pos/set-slots/${ids.icecek}`).send({ archived: true }).expect(200);
    const active = await api(A).get('/sales-reports/set-components').query({ ...range, optionArchive: 'active' }).expect(200);
    expect(active.body.rows.map((x: { slot: string }) => x.slot)).toEqual(['Ana yemek']);
  });

  it('terminal profili varsayılanı: bar profilinde "açık kalsın" açık, salonda kapalı; "dağıt" profilde açılabilir (D2b-1)', async () => {
    const bar = (await api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Bar', role: 'CASHIER', settings: { keepChoiceOpen: true, splitOptionsPerUnit: true } }).expect(201)).body;
    const salon = (await api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Salon', role: 'CASHIER', settings: { keepChoiceOpen: false } }).expect(201)).body;
    const barTerm = await pairedTerminal(A, A.branchId, 'Bar');
    const salonTerm = await pairedTerminal(A, A.branchId, 'Salon');
    await api(A).patch(`/pos/terminals/${barTerm.id}`).send({ profileId: bar.id }).expect(200);
    await api(A).patch(`/pos/terminals/${salonTerm.id}`).send({ profileId: salon.id }).expect(200);
    const eff = async (tok: string) => (await terminal(tok, await login(tok, cashier.membershipId, '3692')).get('/pos/terminal/settings').expect(200)).body;
    const b = await eff(barTerm.deviceToken);
    const s = await eff(salonTerm.deviceToken);
    expect(b.settings).toMatchObject({ keepChoiceOpen: true, splitOptionsPerUnit: true });
    expect(b.source).toMatchObject({ keepChoiceOpen: 'profile', splitOptionsPerUnit: 'profile' });
    expect(s.settings).toMatchObject({ keepChoiceOpen: false, splitOptionsPerUnit: false });
    // İşletme düzeyinde açılınca profilde ezilmeyen terminal alır.
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: { splitOptionsPerUnit: true } }).expect(200);
    expect((await eff(salonTerm.deviceToken)).settings.splitOptionsPerUnit).toBe(true);
    await api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: 'Hatalı', role: 'CASHIER', settings: { keepChoiceOpen: 'evet' } }).expect(400);
  });
});
