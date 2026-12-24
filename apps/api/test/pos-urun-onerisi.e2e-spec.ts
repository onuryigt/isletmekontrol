/** Şubenin merkeze ürün önerisi: onaya kadar satılamaz, karar (retse sebebiyle) şubeye döner. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { MenuChangeNoticesService, QUIET_MS } from '../src/pos/menu-change-notices.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Şubenin ürün önerisi', () => {
  let app: INestApplication, db: Client;
  let A: SignedUp, B: SignedUp, kadikoy: string, moda: string, cat: string;
  let hq: Person, kadi: Person, kadi2: Person, modaci: Person, cashier: Person;
  let device: string, session: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  const propose = (by: { token: string }, body: object = {}, status = 201) =>
    api(by).post('/pos/item-proposals').send({ branchId: kadikoy, name: 'Boza', price: 6_000, ...body }).expect(status).then((r) => r.body);
  const act = (by: { token: string }, id: string, what: string, body: object = {}, status = 200) => api(by).post(`/pos/item-proposals/${id}/${what}`).send(body).expect(status).then((r) => r.body);
  const list = (by: { token: string }, q: object = {}, status = 200) => api(by).get('/pos/item-proposals').query({ businessId: A.businessId, ...q }).expect(status).then((r) => r.body);
  const notices = async (who?: Person) => (await db.query(`SELECT membership_id, kind, title, body FROM notifications WHERE account_id = $1 AND kind LIKE 'CATALOG_%' ORDER BY created_at, title`, [A.accountId])).rows.filter((n) => !who || n.membership_id === who.membershipId);
  const items = async (name: string) => (await db.query('SELECT id, price, menu_category_id FROM pos_menu_items WHERE account_id = $1 AND name = $2', [A.accountId, name])).rows;
  const sold = async () => ((await terminal(device, session).get('/pos/menu/terminal').expect(200)).body.items as { name: string }[]).map((i) => i.name);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Öneri Zinciri');
    B = await signup(app, 'Komşu');
    for (const x of [A, B]) await api(x, x).put('/modules/POS').send({ enabled: true }).expect(200);
    const branch = async (name: string) => (await api(A).post('/branches').send({ businessId: A.businessId, name }).expect(201)).body.id;
    kadikoy = await branch('Kadıköy');
    moda = await branch('Moda');
    cat = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecek' }).expect(201)).body.id;
    hq = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Merkez Menü');
    kadi = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy Müdür');
    kadi2 = await invite('Şube Müdürü', [{ branchId: kadikoy }], 'Kadıköy İkinci');
    modaci = await invite('Şube Müdürü', [{ branchId: moda }], 'Moda Müdür');
    cashier = await invite('Personel', [{ branchId: kadikoy }], 'Kasiyer');
    device = (await pairedTerminal(A, kadikoy)).deviceToken;
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    session = await login(device, cashier.membershipId, '2580');
  });
  afterAll(async () => { await db.end(); await app.close(); });
  beforeEach(async () => { for (const t of ['notifications', 'pos_menu_changes', 'pos_item_proposals']) await db.query(`DELETE FROM ${t} WHERE account_id = $1`, [A.accountId]); });

  it('öneri merkeze bildirilir, onaya kadar satılmaz; onayla yalnız öneren şubede açılır', async () => {
    const p = await propose(kadi, { menuCategoryId: cat, note: 'Müşteri soruyor' });
    expect(p).toMatchObject({ status: 'PENDING', branchName: 'Kadıköy', name: 'Boza', price: 6_000, taxRateBp: 1_000, proposedByName: 'Kadıköy Müdür', itemId: null });
    expect(await notices(hq)).toEqual([expect.objectContaining({ kind: 'CATALOG_PROPOSAL_NEW', title: 'Ürün önerisi: Boza · Kadıköy', body: 'Önerilen fiyat ₺60,00. Öneren: Kadıköy Müdür. Müşteri soruyor' })]);
    // Merkez kişileri (sahip ve işletme yöneticisi); şubeler değil.
    expect(await notices()).toHaveLength(2);
    expect(await items('Boza')).toEqual([]);
    expect(await sold()).not.toContain('Boza');
    const menu = (by: { token: string }) => api(by).get('/pos/menu').query({ businessId: A.businessId }).expect(200).then((r) => r.body.itemProposals);
    expect([await menu(kadi), await menu(hq), await menu(modaci)]).toEqual([
      { canPropose: true, canDecide: false, pending: 1 }, { canPropose: true, canDecide: true, pending: 1 }, { canPropose: true, canDecide: false, pending: 0 },
    ]);

    await db.query('DELETE FROM notifications WHERE account_id = $1', [A.accountId]);
    const done = await act(hq, p.id, 'approve', { price: 6_500 });
    expect(done).toMatchObject({ status: 'APPROVED', price: 6_000, decidedByName: 'Merkez Menü', itemId: expect.any(String) });
    expect(await items('Boza')).toEqual([{ id: done.itemId, price: 6_500, menu_category_id: cat }]);
    expect(await sold()).toContain('Boza');
    const shut = (await db.query('SELECT branch_id FROM pos_menu_item_prices WHERE item_id = $1 AND NOT available', [done.itemId])).rows.map((r) => r.branch_id);
    expect(shut.sort()).toEqual([A.branchId, moda].sort());
    // Öneren şube sonucu bir kez öğrenir; ürün öteki şubelerde açılmadığından onlara bildirim yoktur.
    await app.get(MenuChangeNoticesService).run({ accountId: A.accountId, now: new Date(Date.now() + QUIET_MS + 1000) });
    const sent = await notices();
    expect(sent.map((n) => [n.membership_id, n.title, n.body]).sort()).toEqual([kadi, kadi2].map((x) => [x.membershipId, 'Ürün önerisi onaylandı: Boza', 'Ürün ₺65,00 fiyatıyla satışa açıldı.']).sort());
  });

  it('ret sebepsiz olmaz; sebep öneren şubeye döner, ürün açılmaz', async () => {
    const p = await propose(kadi, { name: 'Kımız' });
    await act(hq, p.id, 'reject', {}, 400);
    await act(hq, p.id, 'reject', { reason: '  ' }, 400);
    await db.query('DELETE FROM notifications WHERE account_id = $1', [A.accountId]);
    expect(await act(hq, p.id, 'reject', { reason: 'Tedarikçimiz yok' })).toMatchObject({ status: 'REJECTED', rejectReason: 'Tedarikçimiz yok' });
    expect((await notices()).map((n) => [n.membership_id, n.kind, n.title, n.body]).sort()).toEqual([kadi, kadi2].map((x) => [x.membershipId, 'CATALOG_PROPOSAL_REJECTED', 'Ürün önerisi reddedildi: Kımız', 'Sebep: Tedarikçimiz yok']).sort());
    expect(await items('Kımız')).toEqual([]);
    expect((await list(kadi, { status: 'REJECTED' })).items).toEqual([expect.objectContaining({ id: p.id, rejectReason: 'Tedarikçimiz yok', decidedByName: 'Merkez Menü' })]);
    // Sonuçlanan öneri değişmez; aynı ürün yeniden önerilebilir.
    for (const [who, what, body] of [[hq, 'approve', {}], [hq, 'reject', { reason: 'Yine olmaz' }], [kadi, 'withdraw', {}]] as const) {
      expect(await act(who, p.id, what, body, 409)).toMatchObject({ code: 'POS_PROPOSAL_DECIDED', status: 'REJECTED' });
    }
    await propose(kadi, { name: 'Kımız' });
  });

  it('bütün şubelerde onay: öteki şubeler ürünü menü değişikliği olarak öğrenir', async () => {
    const p = await propose(kadi, { name: 'Tarhana' });
    await db.query('DELETE FROM notifications WHERE account_id = $1', [A.accountId]);
    await act(hq, p.id, 'approve', { allBranches: true, menuCategoryId: cat });
    await app.get(MenuChangeNoticesService).run({ accountId: A.accountId, now: new Date(Date.now() + QUIET_MS + 1000) });
    expect((await notices(modaci)).map((n) => [n.kind, n.title])).toEqual([['CATALOG_MENU_CHANGED', 'Satışa açıldı: 1 ürün · Moda']]);
    expect((await notices(kadi)).map((n) => n.kind)).toEqual(['CATALOG_PROPOSAL_APPROVED']);
    expect(await notices(hq)).toEqual([]);
  });

  it('aynı anda gelen iki onay tek ürün açar', async () => {
    const p = await propose(kadi, { name: 'Salep' });
    const both = await Promise.all([hq, A].map((by) => api(by).post(`/pos/item-proposals/${p.id}/approve`).send({})));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await items('Salep')).toHaveLength(1);
  });

  it('katalogda olan ya da bekleyen ürün yeniden önerilmez; onay çakışırsa öneri bekler', async () => {
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ihlamur', price: 3_000, barcode: '8690000000011' }).expect(201);
    expect(await propose(kadi, { name: 'ıhlamur' }, 400)).toMatchObject({ code: 'POS_ITEM_EXISTS', itemId: expect.any(String) });
    expect((await propose(kadi, { name: 'Başka', barcode: '8690000000011' }, 409)).code).toBe('BARCODE_TAKEN');
    const p = await propose(kadi, { name: 'Adaçayı' });
    expect(await propose(kadi2, { name: 'adaçayı' }, 409)).toMatchObject({ code: 'POS_PROPOSAL_EXISTS', proposalId: p.id });
    // Eşzamanlı aynı öneri de bir kez yazılır.
    const twice = await Promise.all([1, 2].map(() => api(kadi).post('/pos/item-proposals').send({ branchId: kadikoy, name: 'Kuşburnu', price: 1 })));
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Adaçayı', price: 3_500 }).expect(201);
    expect((await act(hq, p.id, 'approve', {}, 400)).code).toBe('POS_ITEM_EXISTS');
    expect((await list(hq, { status: 'PENDING' })).items.map((i: any) => i.name).sort()).toEqual(['Adaçayı', 'Kuşburnu']);
    await act(hq, p.id, 'approve', { name: 'Adaçayı (yaprak)' });
    expect(await items('Adaçayı (yaprak)')).toHaveLength(1);
  });

  it('şube ve kiracı sınırı: yalnız kendi şubesi önerir ve görür, kararı merkez verir', async () => {
    const p = await propose(kadi, { name: 'Şerbet' });
    await propose(modaci, {}, 403);
    await propose(cashier, {}, 403);
    for (const what of ['approve', 'reject'] as const) {
      await act(kadi, p.id, what, what === 'reject' ? { reason: 'Olmaz' } : {}, 403);
      await act(modaci, p.id, what, what === 'reject' ? { reason: 'Olmaz' } : {}, 403);
      await api(B, B).post(`/pos/item-proposals/${p.id}/${what}`).send(what === 'reject' ? { reason: 'Olmaz' } : {}).expect(404);
    }
    await act(modaci, p.id, 'withdraw', {}, 403);
    await api(B, B).post(`/pos/item-proposals/${p.id}/withdraw`).expect(404);
    await api(B, B).post('/pos/item-proposals').send({ branchId: kadikoy, name: 'Sızma', price: 1 }).expect(404);
    await api(B, B).get('/pos/item-proposals').query({ businessId: A.businessId }).expect(404);
    expect(await list(modaci)).toMatchObject({ canDecide: false, proposeBranchIds: [moda], pending: 0, total: 0, items: [] });
    await list(modaci, { branchId: kadikoy }, 403);
    await list(cashier, {}, 403);
    expect(await list(hq, { branchId: kadikoy })).toMatchObject({ canDecide: true, pending: 1, total: 1, items: [{ id: p.id }] });
    expect(await act(kadi2, p.id, 'withdraw')).toMatchObject({ status: 'WITHDRAWN', decidedByName: 'Kadıköy İkinci' });
    expect(await items('Şerbet')).toEqual([]);
  });

  it('öneren şube kapandıysa ürün ancak bütün şubelerde açılır', async () => {
    const p = await propose(modaci, { branchId: moda, name: 'Turşu suyu' });
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [moda]);
    expect((await act(hq, p.id, 'approve', {}, 409)).code).toBe('POS_PROPOSAL_BRANCH_CLOSED');
    expect((await list(hq)).items[0]).toMatchObject({ status: 'PENDING', branchName: 'Moda' });
    await act(hq, p.id, 'approve', { allBranches: true });
    expect(await sold()).toContain('Turşu suyu');
  });
});
