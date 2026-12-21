/**
 * P1 tükendi yönetimi: kapatma sebebi (terminal ve panel), panelden kapatma,
 * şubenin bütün kataloğunu işaretleriyle okuyan pano, işletme özeti (şube ve
 * sebep kırılımı), yetki ve hesap yalıtımı. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('P1 tükendi yönetimi (panel)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let lead: Person;
  let manager2: Person;
  let deviceToken: string;
  let sL: string;
  let branch2: string;
  let cayId: string;
  let tostId: string;
  let sutGroup: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const L = () => terminal(deviceToken, sL);
  const board = async (branchId = A.branchId) => (await api(A).get('/pos/branch-stock-outs/board').query({ branchId }).expect(200)).body;
  const menuItem = async (id: string) => (await L().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Tükendi Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Bornova' }).expect(201)).body.id;
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    manager2 = await invite('Şube Müdürü', [{ branchId: branch2 }], 'Bora Müdür');
    await api(A).put(`/pos/staff/${lead.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    const cat = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecekler' }).expect(201)).body.id;
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000, menuCategoryId: cat }).expect(201)).body.id;
    tostId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id;
    sutGroup = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Süt', options: [{ name: 'Yulaf' }, { name: 'Laktozsuz' }] }).expect(201)).body;
    await api(A).put(`/pos/menu/items/${cayId}/option-groups`).send({ groupIds: [sutGroup.id] }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Ana kasa')).deviceToken;
    sL = await login(deviceToken, lead.membershipId, '9753');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('pano bütün kataloğu kategori ve seçenekleriyle, işaretsiz de olsa listeler', async () => {
    const b = await board();
    expect(b.branch.id).toBe(A.branchId);
    expect(b.categories.map((c: any) => c.name)).toContain('İçecekler');
    const cay = b.items.find((i: any) => i.id === cayId);
    expect(cay).toMatchObject({ name: 'Çay', groupIds: [sutGroup.id] });
    expect(cay.categoryId).toBeTruthy();
    expect(b.items.find((i: any) => i.id === tostId).categoryId).toBeNull();
    expect(b.optionGroups.find((g: any) => g.id === sutGroup.id).options.map((o: any) => o.name)).toEqual(['Yulaf', 'Laktozsuz']);
    expect(b.marks).toEqual([]);
  });

  it('panelden sebeple kapatılır, terminale yansır; sebep değişir, sebepsiz yeniden işaret sebebi korur; açılır', async () => {
    const res = (await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reason: 'NOT_DELIVERED' }).expect(200)).body;
    expect(res).toMatchObject({ ok: true, out: true, name: 'Çay', reason: 'NOT_DELIVERED', changed: true });
    expect((await menuItem(cayId)).soldOut).toBe(true);
    let mark = (await board()).marks.find((m: any) => m.menuItemId === cayId);
    expect(mark).toMatchObject({ kind: 'ITEM', reason: 'NOT_DELIVERED', soldOut: true, remaining: null });

    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reason: 'MACHINE_FAULT' }).expect(200);
    expect((await board()).marks.find((m: any) => m.menuItemId === cayId).reason).toBe('MACHINE_FAULT');
    // Sebep verilmeden aynı işaret: değişiklik yok, sebep korunur.
    expect((await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true }).expect(200)).body.changed).toBe(false);
    mark = (await board()).marks.find((m: any) => m.menuItemId === cayId);
    expect(mark.reason).toBe('MACHINE_FAULT');
    // Eski liste ucu da sebebi döner.
    expect((await api(A).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(200)).body.items[0].reason).toBe('MACHINE_FAULT');

    const log = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.stock_out' ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0];
    expect(log.meta).toMatchObject({ from: 'panel', name: 'Çay', reason: 'MACHINE_FAULT' });

    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: false }).expect(200);
    expect((await menuItem(cayId)).soldOut).toBe(false);
    expect((await board()).marks).toEqual([]);
  });

  it('seçenek panelden kapatılır; geçersiz sebep, hem ürün hem seçenek, seçenekte kalan adet 400', async () => {
    const opt = (await board()).optionGroups.find((g: any) => g.id === sutGroup.id).options[0];
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, optionId: opt.id, out: true, reason: 'SOLD_OUT' }).expect(200);
    expect((await board()).marks.find((m: any) => m.optionId === opt.id)).toMatchObject({ kind: 'OPTION', name: 'Süt: Yulaf', reason: 'SOLD_OUT' });
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reason: 'BITTI' }).expect(400);
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, optionId: opt.id, out: true }).expect(400);
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, optionId: opt.id, out: true, remaining: 3 }).expect(400);
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, optionId: opt.id, out: false }).expect(200);
  });

  it('terminal kapatması sebebi saklar; veritabanı tanımsız sebebi reddeder', async () => {
    await L().put('/pos/stock-outs').send({ menuItemId: tostId, out: true, reason: 'MERGED_MENU' }).expect(200);
    expect((await L().get('/pos/stock-outs').expect(200)).body.find((r: any) => r.menuItemId === tostId).reason).toBe('MERGED_MENU');
    await L().put('/pos/stock-outs').send({ menuItemId: tostId, out: true, reason: 'NOPE' }).expect(400);
    await expect(db.query(`UPDATE pos_stock_outs SET reason = 'NOPE' WHERE menu_item_id = $1`, [tostId])).rejects.toThrow(/pos_stock_outs_reason_check/);
    // Sayaç koyma sebebi silmez.
    await L().put('/pos/stock-outs').send({ menuItemId: tostId, out: true, remaining: 4 }).expect(200);
    expect((await L().get('/pos/stock-outs').expect(200)).body.find((r: any) => r.menuItemId === tostId).reason).toBe('MERGED_MENU');
    await L().put('/pos/stock-outs').send({ menuItemId: tostId, out: false }).expect(200);
  });

  it('işletme özeti bütün şubeleri sebebe göre toplar; şube müdürü yalnız kendi şubesini görür', async () => {
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: true, reason: 'NOT_DELIVERED' }).expect(200);
    await api(A).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: tostId, out: true }).expect(200);
    await api(A).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: cayId, out: true, reason: 'NOT_DELIVERED' }).expect(200);
    const s = (await api(A).get('/pos/stock-outs/summary').query({ businessId: A.businessId }).expect(200)).body;
    expect(s.total).toBe(3);
    expect(s.reasons).toEqual([
      { reason: 'NOT_DELIVERED', count: 2 },
      { reason: 'NONE', count: 1 },
    ]);
    expect(Object.fromEntries(s.branches.map((b: any) => [b.id, b.count]))).toMatchObject({ [A.branchId]: 2, [branch2]: 1 });
    expect(s.items.find((i: any) => i.branchId === branch2)).toMatchObject({ menuItemId: cayId, reason: 'NOT_DELIVERED', setByName: expect.any(String) });

    const own = (await api(manager2).get('/pos/stock-outs/summary').query({ businessId: A.businessId }).expect(200)).body;
    expect(own.branches.map((b: any) => b.id)).toEqual([branch2]);
    expect(own.total).toBe(1);
    // Kapsamı dışındaki şubeyi ne okur ne değiştirir.
    await api(manager2).get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(403);
    await api(manager2).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: tostId, out: false }).expect(403);
    await api(manager2).put('/pos/branch-stock-outs').send({ branchId: branch2, menuItemId: cayId, out: false }).expect(200);
  });

  it('POS_MANAGE olmayan personel ve başka hesap erişemez', async () => {
    const waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    await api(waiter).get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(403);
    await api(waiter).put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: false }).expect(403);
    await api(waiter).get('/pos/stock-outs/summary').query({ businessId: A.businessId }).expect(403);

    const B = await signup(app, 'Deneme hesap B');
    const other = () => api(B, B);
    await other().put('/modules/POS').send({ enabled: true }).expect(200);
    await other().get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(404);
    await other().put('/pos/branch-stock-outs').send({ branchId: A.branchId, menuItemId: cayId, out: false }).expect(404);
    await other().get('/pos/stock-outs/summary').query({ businessId: A.businessId }).expect(404);
    // B kendi şubesinde A'nın ürününü kapatamaz.
    await other().put('/pos/branch-stock-outs').send({ branchId: B.branchId, menuItemId: cayId, out: true }).expect(404);
    expect((await api(A).get('/pos/branch-stock-outs').query({ branchId: A.branchId }).expect(200)).body.items).toHaveLength(2);
  });
});
