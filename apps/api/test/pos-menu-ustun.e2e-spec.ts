/**
 * Üstünlük turu (menü): zamanlı tükendi açılışı (M20), kategori görünme
 * saatleri (M10), şube ön izlemesi (M1), şube fiyat matrisi (M7/M23),
 * fiyat versiyonunun kasalara ulaşması ve yeniden basılacak etiketler
 * (M15/M12), seçenek satışları (M16), Excel'in şube sütunlarıyla geri
 * yüklenmesi (M6). Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { PosStockOutAdminService } from '../src/pos/stock-out-admin.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Menü üstünlük turu', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let manager2: Person;
  let deviceToken: string;
  let deviceToken2: string;
  let session: string;
  let branch2: string;
  let catId: string;
  let cayId: string;
  let tostId: string;
  let group: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const T = () => terminal(deviceToken, session);
  const terminalItem = async (id: string) => (await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === id);
  const mark = async (id: string, branchId = A.branchId) => (await api(A).get('/pos/branch-stock-outs/board').query({ branchId }).expect(200)).body.marks.find((m: any) => m.menuItemId === id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Menü Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Bornova' }).expect(201)).body.id;
    manager2 = await invite('Şube Müdürü', [{ branchId: branch2 }], 'Bora Müdür');
    const cashier = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    catId = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Kahvaltı' }).expect(201)).body.id;
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000, menuCategoryId: catId }).expect(201)).body.id;
    tostId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id;
    group = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt', options: [{ name: 'Yulaf', priceDelta: 500 }, { name: 'Laktozsuz' }] }).expect(201)).body;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Ana kasa')).deviceToken;
    deviceToken2 = (await pairedTerminal(A, branch2, 'Bornova kasa')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '9753');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('M20 zamanlı tükendi açılışı', () => {
    it('yarın saatiyle kapatılır; geçmiş bugün saati 400; açılış yalnız kapatırken', async () => {
      const res = (await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reason: 'SOLD_OUT', reopenTime: '06:00', reopenTomorrow: true }).expect(200)).body;
      expect(new Date(res.reopenAt).getTime()).toBeGreaterThan(Date.now());
      expect(new Date(res.reopenAt).getTime() - Date.now()).toBeLessThan(48 * 3_600_000);
      expect((await mark(cayId)).reopenAt).toBe(res.reopenAt);
      expect((await terminalItem(cayId)).soldOut).toBe(true);
      // Saat verilmeden yeniden işaret: açılış zamanı korunur.
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true }).expect(200);
      expect((await mark(cayId)).reopenAt).toBe(res.reopenAt);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reopenTime: '00:00' }).expect(400);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reopenTime: '25:00' }).expect(400);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: false, reopenTime: '06:00' }).expect(400);
      // null açılış saatini siler (elle açılana dek).
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reopenTime: null }).expect(200);
      expect((await mark(cayId)).reopenAt).toBeNull();
    });

    it('zamanı gelen işaret satış paketi okunurken kalkar ve işlem kaydına "zamanlı" yazılır', async () => {
      await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reopenTime: '06:00', reopenTomorrow: true }).expect(200);
      await db.query(`UPDATE pos_stock_outs SET reopen_at = now() - interval '1 minute' WHERE menu_item_id = $1`, [cayId]);
      expect((await terminalItem(cayId)).soldOut).toBe(false);
      expect(await mark(cayId)).toBeUndefined();
      const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.stock_back' ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0];
      expect(log.meta).toMatchObject({ from: 'schedule', name: 'Çay' });
    });

    it('zamanlayıcı bütün hesaplarda zamanı gelenleri kaldırır, gelmeyene dokunmaz', async () => {
      await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: cayId, out: true, reopenTime: '06:00', reopenTomorrow: true }).expect(200);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: tostId, out: true, reopenTime: '06:00', reopenTomorrow: true }).expect(200);
      await db.query(`UPDATE pos_stock_outs SET reopen_at = now() - interval '1 minute' WHERE menu_item_id = $1 AND branch_id = $2`, [cayId, branch2]);
      const n = await app.get(PosStockOutAdminService).reopenDue();
      expect(n).toBeGreaterThanOrEqual(1);
      const rows = (await db.query(`SELECT menu_item_id FROM pos_stock_outs WHERE branch_id = $1`, [branch2])).rows.map((r) => r.menu_item_id);
      expect(rows).toEqual([tostId]);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: tostId, out: false }).expect(200);
    });
  });

  describe('M10 kategori görünme saatleri', () => {
    it('iki uç birlikte saklanır ve panel menüsünde döner; tek uç ya da aynı uçlar 400', async () => {
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: '07:00' }).expect(400);
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: '07:00', visibleTo: '07:00' }).expect(400);
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: '7:00', visibleTo: '11:00' }).expect(400);
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: '07:00', visibleTo: '11:00' }).expect(200);
      let cat = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.categories.find((c: any) => c.id === catId);
      expect(cat).toMatchObject({ visibleFrom: '07:00', visibleTo: '11:00' });
      // Yalnız biri değişince öteki korunur.
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleTo: '12:00' }).expect(200);
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: null }).expect(400);
      await api(A).patch(`/pos/menu/categories/${catId}`).send({ visibleFrom: null, visibleTo: null }).expect(200);
      cat = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.categories.find((c: any) => c.id === catId);
      expect(cat).toMatchObject({ visibleFrom: null, visibleTo: null });
    });
  });

  describe('M1 ön izleme, M7/M23 şube matrisi', () => {
    it('ön izleme şubenin gerçek paketidir: şube fiyatı ve tükendi; yetkisiz şube 403', async () => {
      await api(A).put(`/pos/menu/items/${tostId}/branches/${branch2}`).send({ price: 10_800 }).expect(200);
      expect((await api(A).get('/pos/menu/preview').query({ branchId: branch2 }).expect(200)).body.items.find((i: any) => i.id === tostId).price).toBe(10_800);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: cayId, out: true }).expect(200);
      const p = (await api(A).get('/pos/menu/preview').query({ branchId: branch2 }).expect(200)).body;
      expect(p.items.find((i: any) => i.id === cayId).soldOut).toBe(true);
      expect(p.soldOutCount).toBe(1);
      expect(p.channel).toBe('TAKEAWAY');
      const main = (await api(A).get('/pos/menu/preview').query({ branchId: A.branchId, channel: 'DINE_IN' }).expect(200)).body;
      expect(main.items.find((i: any) => i.id === cayId).soldOut).toBe(false);
      await api(manager2).get('/pos/menu/preview').query({ branchId: A.branchId }).expect(403);
      await api(A).get('/pos/menu/preview').query({ branchId: A.branchId, channel: 'NOPE' }).expect(400);
    });

    it('matris şube fiyatını, sapmayı, açıklığı ve kapalı/tükendi hücreleri verir; şube müdürü yalnız kendi şubesini görür', async () => {
      await api(A).put(`/pos/menu/items/${tostId}/branches/${branch2}`).send({ price: 10_800 }).expect(200);
      await api(A).put(`/pos/menu/items/${cayId}/branches/${A.branchId}`).send({ available: false }).expect(200);
      const m = (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId }).expect(200)).body;
      expect(m.branches.map((b: any) => b.id).sort()).toEqual([A.branchId, branch2].sort());
      const tost = m.items.find((i: any) => i.id === tostId);
      const c2 = tost.cells.find((c: any) => c.branchId === branch2);
      expect(c2).toMatchObject({ price: 10_800, override: true, available: true, deviationBp: 2000 });
      expect(tost).toMatchObject({ spread: 1_800, spreadBp: 2000, overrides: 1 });
      const cay = m.items.find((i: any) => i.id === cayId);
      expect(cay.cells.find((c: any) => c.branchId === A.branchId).available).toBe(false);
      expect(cay.cells.find((c: any) => c.branchId === branch2).soldOut).toBe(true);
      expect(cay).toMatchObject({ closedIn: 1, soldOutIn: 1 });
      const one = (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, itemId: tostId }).expect(200)).body;
      expect(one.items).toHaveLength(1);
      const own = (await api(manager2).get('/pos/menu/branch-matrix').query({ businessId: A.businessId }).expect(200)).body;
      expect(own.branches.map((b: any) => b.id)).toEqual([branch2]);
      await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, itemId: randomUUID() }).expect(404);
      await api(A).put(`/pos/menu/items/${cayId}/branches/${A.branchId}`).send({ available: true }).expect(200);
      await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: cayId, out: false }).expect(200);
    });
  });

  describe('tabloda fiyat düzenleme', () => {
    const save = (cells: object[], by: any = A) => api(by).put('/pos/menu/branch-matrix').send({ businessId: A.businessId, cells });
    const row = async (id: string) => (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, itemId: id, areas: '1' }).expect(200)).body;
    const cell = async (id: string, branchId: string) => (await row(id)).items[0].cells.find((c: any) => c.branchId === branchId);

    it('birden çok ürün ve şube tek istekte yazılır; null merkez fiyatına döndürür', async () => {
      const r = (await save([
        { itemId: cayId, branchId: branch2, price: 2_300, was: null },
        { itemId: tostId, branchId: branch2, price: null, was: 10_800 },
        { itemId: tostId, branchId: A.branchId, available: false },
        { itemId: cayId, branchId: A.branchId, price: null },
      ]).expect(200)).body;
      expect(r).toEqual({ changed: 3, drafted: 0 });
      expect(await cell(cayId, branch2)).toMatchObject({ price: 2_300, override: true });
      expect(await cell(tostId, branch2)).toMatchObject({ price: 9_000, override: false });
      expect(await cell(tostId, A.branchId)).toMatchObject({ available: false, override: false });
    });

    it('bir hücre başkası tarafından değiştiyse, yetki dışıysa ya da yinelenmişse hiçbiri yazılmaz', async () => {
      const stale = (await save([{ itemId: tostId, branchId: A.branchId, available: true }, { itemId: cayId, branchId: branch2, price: 2_600, was: 2_000 }]).expect(409)).body;
      expect(stale).toMatchObject({ code: 'POS_MATRIX_STALE', cells: [{ itemId: cayId, branchId: branch2, price: 2_300 }] });
      await save([{ itemId: cayId, branchId: branch2, price: 2_600 }, { itemId: cayId, branchId: A.branchId, price: 2_600 }], manager2).expect(403);
      await save([{ itemId: cayId, branchId: branch2, price: 1 }, { itemId: cayId, branchId: branch2, price: 2 }]).expect(400);
      await save([{ itemId: randomUUID(), branchId: branch2, price: 1 }]).expect(400);
      await save([{ itemId: cayId, branchId: branch2 }]).expect(400);
      expect(await cell(cayId, branch2)).toMatchObject({ price: 2_300 });
      expect(await cell(tostId, A.branchId)).toMatchObject({ available: false });
      expect((await save([{ itemId: cayId, branchId: branch2, price: null }], manager2).expect(200)).body.changed).toBe(1);
      await save([{ itemId: tostId, branchId: A.branchId, available: true }, { itemId: tostId, branchId: branch2, price: 10_800 }]).expect(200);
    });

    it('şubeye ve bölüme bağlı fiyat listesi ile gelir merkezi tabloda görünür', async () => {
      const centre = (await api(A).post('/pos-admin/revenue-centers').send({ branchId: A.branchId, name: 'Teras barı' }).expect(201)).body.id;
      const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Teras' }).expect(201)).body.id;
      await api(A).patch(`/pos/areas/${area}`).send({ revenueCenterId: centre }).expect(200);
      const list = (await api(A).post('/pos-admin/price-lists').send({ businessId: A.businessId, name: 'Teras' }).expect(201)).body.id;
      await api(A).put(`/pos-admin/price-lists/${list}/prices`).send({ prices: [{ target: `item:${cayId}`, price: 3_000 }] }).expect(200);
      await terminal(deviceToken, session).get('/pos/menu/terminal').query({ areaPrices: '1' }).expect(200);
      await api(A).put(`/pos-admin/price-lists/${list}/links`).send({ branchIds: [branch2], areaIds: [area] }).expect(200);
      const m = await row(cayId);
      expect(m.areas).toEqual([{ id: area, name: 'Teras', branchId: A.branchId, listId: list, revenueCenter: { id: centre, name: 'Teras barı' } }]);
      expect(m.lists).toEqual([{ id: list, name: 'Teras', branchIds: [branch2] }]);
      expect(m.items[0].areaPrices).toEqual([{ areaId: area, price: 3_000 }]);
      expect(await cell(cayId, branch2)).toMatchObject({ price: 2_000, listPrice: 3_000 });
      expect((await cell(cayId, A.branchId)).listPrice).toBeNull();
      const plain = (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId }).expect(200)).body;
      expect(Object.keys(plain).sort()).toEqual(['branches', 'items']);
      expect((await api(manager2).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, areas: '1' }).expect(200)).body.areas).toEqual([]);
      await api(A).put(`/pos-admin/price-lists/${list}/links`).send({ branchIds: [], areaIds: [] }).expect(200);
    });
  });

  describe('M15 versiyon ulaşma durumu, M12 yeniden basılacak etiketler', () => {
    it('yayından sonra paketi çeken kasa "ulaştı", çekmeyen bekliyor; eski fiyatlı etiket sayılır', async () => {
      // Etiket bugünkü fiyatla basılmış olsun (son basım kaydı).
      await db.query(`INSERT INTO pos_label_prints (id, account_id, business_id, branch_id, menu_item_id, price) VALUES ($1, $2, $3, $4, $5, 2000)`, [randomUUID(), A.accountId, A.businessId, A.branchId, cayId]);
      await api(A).put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: true }).expect(200);
      const id = (await api(A).post('/pos/price-versions').send({ businessId: A.businessId }).expect(201)).body.id;
      await api(A).put(`/pos/price-versions/${id}/items`).send({ itemId: cayId, price: 2_500 }).expect(200);
      let r = (await api(A).get(`/pos/price-versions/${id}/reach`).expect(200)).body;
      expect(r.published).toBe(false);
      await api(A).post(`/pos/price-versions/${id}/publish`).send({}).expect(200);
      r = (await api(A).get(`/pos/price-versions/${id}/reach`).expect(200)).body;
      expect(r).toMatchObject({ published: true, reached: 0, total: 2 });
      expect(r.relabel.items).toBe(1);
      // Liste de aynı sayıyı yazar.
      const listed = async () => (await api(A).get('/pos/price-versions').query({ businessId: A.businessId }).expect(200)).body.versions.find((v: any) => v.id === id).reach;

      expect(await listed()).toMatchObject({ reached: 0, total: 2 });
      expect((await terminalItem(cayId)).price).toBe(2_500);
      r = (await api(A).get(`/pos/price-versions/${id}/reach`).expect(200)).body;
      expect(r.reached).toBe(1);
      expect(await listed()).toMatchObject({ reached: 1, total: 2, waiting: r.branches.flatMap((b: any) => b.terminals).filter((t: any) => t.state === 'WAITING').length });
      // Kiosk ve mutfak ekranı satış paketini çekmez: sayıya girmez, sayfa onları beklemez.
      for (const role of ['KIOSK', 'KDS']) {
        const profile = (await api(A).post('/pos/terminal-profiles').send({ businessId: A.businessId, name: role, role }).expect(201)).body;
        const device = await pairedTerminal(A, A.branchId, role);
        await api(A).patch('/pos/terminals/' + device.id).send({ profileId: profile.id }).expect(200);
      }
      expect(await listed()).toMatchObject({ reached: 1, total: 2 });
      expect((await api(A).get(`/pos/price-versions/${id}/reach`).expect(200)).body).toMatchObject({ reached: 1, total: 2 });
      // Bir haftadan eski yayının ulaşması listede yazılmaz.
      await db.query(`UPDATE pos_price_versions SET published_at = published_at - interval '8 days' WHERE id = $1`, [id]);
      expect(await listed()).toBeNull();
      await db.query(`UPDATE pos_price_versions SET published_at = published_at + interval '8 days' WHERE id = $1`, [id]);
      const main = r.branches.find((b: any) => b.id === A.branchId);
      expect(main.terminals[0]).toMatchObject({ name: 'Ana kasa', state: 'REACHED' });
      expect(r.branches.find((b: any) => b.id === branch2).terminals[0].state).not.toBe('REACHED');
      // Şube müdürü yalnız kendi şubesini görür.
      const own = (await api(manager2).get(`/pos/price-versions/${id}/reach`).expect((x) => expect([200, 403]).toContain(x.status))).body;
      if (own.branches) expect(own.branches.map((b: any) => b.id)).toEqual([branch2]);
      await api(A).put('/pos/price-versions/setting').send({ businessId: A.businessId, enabled: false }).expect(200);
      expect(deviceToken2).toBeTruthy();
    });
  });

  describe('M16 seçenek satışları', () => {
    it('ödenmiş adisyonlardaki seçenek satırları toplanır; kaldırılan ve açık adisyon sayılmaz', async () => {
      const ticket = async (status: string, closed: boolean) => {
        const id = randomUUID();
        await db.query(
          `INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, opened_by_name, updated_at, status, closed_at) VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(number), 0) + 1 FROM pos_tickets WHERE branch_id = $4), 'Test', now(), $5, $6)`,
          [id, A.accountId, A.businessId, A.branchId, status, closed ? new Date() : null],
        );
        return id;
      };
      const line = (ticketId: string, optionId: string, qty: number, total: number, removed = false) =>
        db.query(
          `INSERT INTO pos_ticket_lines (id, account_id, ticket_id, name, product_key, tax_rate_bp, unit_price, quantity, total, added_by_name, kind, option_id, removed_at, updated_at) VALUES ($1, $2, $3, 'Seçenek', 'k', 1000, 500, $4, $5, 'Test', 'OPTION', $6, $7, now())`,
          [randomUUID(), A.accountId, ticketId, qty, total, optionId, removed ? new Date() : null],
        );
      const opts = (await api(A).get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(200)).body.optionGroups.find((g: any) => g.id === group.id).options;
      const [yulaf, laktozsuz] = opts;
      const paid = await ticket('PAID', true);
      await line(paid, yulaf.id, 2, 1_000);
      await line(paid, laktozsuz.id, 1, 0);
      await line(paid, yulaf.id, 1, 500, true);
      const open = await ticket('OPEN', false);
      await line(open, yulaf.id, 5, 2_500);
      const s = (await api(A).get('/pos/options/sales').query({ businessId: A.businessId, days: 7 }).expect(200)).body;
      expect(s.days).toBe(7);
      expect(s.options.find((o: any) => o.optionId === yulaf.id)).toMatchObject({ quantity: 2, revenue: 1_000, tickets: 1 });
      expect(s.options.find((o: any) => o.optionId === laktozsuz.id)).toMatchObject({ quantity: 1, revenue: 0 });
      await api(A).get('/pos/options/sales').query({ businessId: A.businessId, days: 0 }).expect(400);
      // Şube müdürü yalnız kendi şubesinin satışlarını görür.
      const own = (await api(manager2).get('/pos/options/sales').query({ businessId: A.businessId }).expect(200)).body;
      expect(own.options).toEqual([]);
    });
  });

  describe('M6 Excel geri yükleme: şube sütunları', () => {
    it('önizleme şube değişikliklerini gösterir; uygulanınca şube fiyatı ve satış durumu yazılır; boş hücre şube fiyatını kaldırır', async () => {
      const rows = [
        { row: 2, id: tostId, name: 'Tost', price: '90,00', branches: [{ branchId: branch2, price: '95,00', available: 'Evet' }, { branchId: A.branchId, price: null, available: 'Hayır' }] },
        { row: 3, id: cayId, name: 'Çay', price: '25,00', branches: [{ branchId: branch2, price: null, available: 'Evet' }] },
      ];
      const preview = (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: true, rows }).expect(200)).body;
      const tost = preview.rows.find((r: any) => r.itemId === tostId);
      expect(tost.status).toBe('change');
      expect(tost.branchChanges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ branchId: branch2, oldPrice: 10_800, newPrice: 9_500 }),
          expect.objectContaining({ branchId: A.branchId, oldAvailable: true, newAvailable: false }),
        ]),
      );
      expect(preview.rows.find((r: any) => r.itemId === cayId).status).toBe('same');
      const applied = (await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows }).expect(200)).body;
      expect(applied.branchApplied).toBe(2);
      const m = (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, itemId: tostId }).expect(200)).body.items[0];
      expect(m.cells.find((c: any) => c.branchId === branch2)).toMatchObject({ price: 9_500, override: true });
      expect(m.cells.find((c: any) => c.branchId === A.branchId)).toMatchObject({ available: false });
      // Boş fiyat hücresi şubeye özel fiyatı kaldırır.
      await api(A).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: false, rows: [{ row: 2, id: tostId, branches: [{ branchId: branch2, price: null }, { branchId: A.branchId, available: 'Evet' }] }] }).expect(200);
      const m2 = (await api(A).get('/pos/menu/branch-matrix').query({ businessId: A.businessId, itemId: tostId }).expect(200)).body.items[0];
      expect(m2.cells.find((c: any) => c.branchId === branch2)).toMatchObject({ price: 9_000, override: false });
      expect(m2.cells.find((c: any) => c.branchId === A.branchId)).toMatchObject({ available: true });
    });

    it('okunamayan hücre, yetkisiz şube ve ileri tarih satır hatasıdır', async () => {
      const run = async (rows: object[], extra: object = {}, by = A) => (await api(by).post('/pos/menu/price-import').send({ businessId: A.businessId, dryRun: true, rows, ...extra }).expect(200)).body.rows[0];
      expect((await run([{ row: 2, id: tostId, branches: [{ branchId: branch2, available: 'belki' }] }])).message).toMatch(/satış durumu okunamadı/);
      expect((await run([{ row: 2, id: tostId, branches: [{ branchId: branch2, price: 'abc' }] }])).message).toMatch(/fiyatı okunamadı/);
      expect((await run([{ row: 2, id: tostId, branches: [{ branchId: randomUUID(), price: '1' }] }])).message).toMatch(/şube bulunamadı/);
      expect((await run([{ row: 2, id: tostId, branches: [{ branchId: branch2, price: '99' }] }], { effectiveFrom: new Date(Date.now() + 86_400_000).toISOString() })).message).toMatch(/ileri tarihle/);
    });
  });
});
