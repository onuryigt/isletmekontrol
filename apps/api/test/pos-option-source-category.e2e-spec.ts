/**
 * Seçim grubunu kategoriden doldurma: grup kaydında, "Şimdi eşitle" ile ve
 * satış tanımı okunurken eşitlenir. Yalnız o kategori (alt kategori değil);
 * ürün eklenince seçenek açılır, çıkınca/arşivlenince seçenek arşivlenir,
 * geri gelince yeniden açılır; değiştirilen ek fiyat korunur; elle seçenek
 * olduğu gibi kalır; kaynaklı seçeneğin adı ürünü izler.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('seçim grubu: seçenekleri kategoriden doldur', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  const ids: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const category = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const groups = async () => (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
  const groupOf = async (id: string) => (await groups()).find((g: any) => g.id === id);
  const live = async (id: string) => (await groupOf(id)).options.map((o: any) => o.name).sort();
  const pkg = async () => (await T().get('/pos/menu/terminal').expect(200)).body;
  const sync = (id: string) => api(A).post(`/pos/option-groups/${id}/sync-source`).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kaynak Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Kaynak Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '4826');
    ids.icecek = await category({ name: 'İçecekler' });
    ids.soguk = await category({ name: 'Soğuk', parentId: ids.icecek });
    ids.altSoguk = await category({ name: 'Gazlı', parentId: ids.soguk });
    ids.kola = await item({ name: 'Kola', price: 6_000, menuCategoryId: ids.soguk, nameI18n: { en: 'Coke' } });
    ids.ayran = await item({ name: 'Ayran', price: 4_000, menuCategoryId: ids.soguk });
    ids.soda = await item({ name: 'Soda', price: 3_000, menuCategoryId: ids.altSoguk });
    ids.kapali = await item({ name: 'Limonata', price: 5_000, menuCategoryId: ids.soguk, active: false });
    ids.burger = await item({ name: 'Burger', price: 30_000 });
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kayıtta doldurulur: yalnız o kategori, etkin ürünler, ek fiyat 0; elle seçenek kalır', async () => {
    const res = (
      await api(A)
        .post('/pos/option-groups')
        .send({ businessId: A.businessId, name: 'Yan içecek', minSelect: 0, maxSelect: 1, sourceCategoryId: ids.soguk, options: [{ name: 'Su', priceDelta: 1_000 }] })
        .expect(201)
    ).body;
    ids.group = res.id;
    expect(res.sync).toMatchObject({ created: 2, archived: 0 });
    const g = await groupOf(ids.group);
    expect(g.sourceCategoryId).toBe(ids.soguk);
    expect(await live(ids.group)).toEqual(['Ayran', 'Kola', 'Su']);
    const kola = g.options.find((o: any) => o.name === 'Kola');
    expect(kola).toMatchObject({ sourceItemId: ids.kola, priceDelta: 0, isDefault: false, nameI18n: { en: 'Coke' } });
    expect(g.options.find((o: any) => o.name === 'Su')).toMatchObject({ sourceItemId: null, priceDelta: 1_000 });
    const audit = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.option_group_source_synced' AND entity_id = $2`, [A.accountId, ids.group]);
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  it('kaynaklı seçeneğin adı değiştirilemez; ek fiyat ve varsayılan değişir ve korunur', async () => {
    const g = await groupOf(ids.group);
    const options = g.options.map((o: any) => (o.sourceItemId === ids.kola ? { id: o.id, name: 'Kokakola', priceDelta: 750, isDefault: true } : { id: o.id, name: o.name, priceDelta: o.priceDelta, isDefault: false }));
    await api(A).patch(`/pos/option-groups/${ids.group}`).send({ options }).expect(200);
    const kola = (await groupOf(ids.group)).options.find((o: any) => o.sourceItemId === ids.kola);
    expect(kola).toMatchObject({ name: 'Kola', priceDelta: 750, isDefault: true });
    // Kaynaklı seçenek (Ayran) listede gönderilmese de kalır.
    const su = g.options.find((o: any) => o.name === 'Su');
    await api(A)
      .patch(`/pos/option-groups/${ids.group}`)
      .send({ options: [{ id: kola.id, name: 'Kola', priceDelta: 750, isDefault: true }, { id: su.id, name: 'Su', priceDelta: 1_000 }] })
      .expect(200);
    expect(await live(ids.group)).toEqual(['Ayran', 'Kola', 'Su']);
  });

  it('ürün eklenince satış tanımında seçenek çıkar; ürün adı değişince seçenek adı izler', async () => {
    await api(A).put(`/pos/menu/items/${ids.burger}/option-groups`).send({ groupIds: [ids.group] }).expect(200);
    ids.gazoz = await item({ name: 'Gazoz', price: 4_500, menuCategoryId: ids.soguk });
    await api(A).patch(`/pos/menu/items/${ids.ayran}`).send({ name: 'Yayık ayran' }).expect(200);
    // Satış tanımı okunurken eşitlenir (grup ayrıca kaydedilmeden).
    const p = await pkg();
    const g = p.optionGroups.find((x: any) => x.id === ids.group);
    expect(g.options.map((o: any) => o.name).sort()).toEqual(['Gazoz', 'Kola', 'Su', 'Yayık ayran']);
    expect(g.options.find((o: any) => o.name === 'Kola').priceDelta).toBe(750);
    // Satışta yeni seçenek seçilebilir.
    const gazoz = g.options.find((o: any) => o.name === 'Gazoz');
    let t = (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.burger, options: [{ optionId: gazoz.id }] })).ticket;
    expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['Gazoz']);
    const auto = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'pos.option_group_source_synced' AND entity_id = $2 AND (meta->>'auto')::boolean`, [A.accountId, ids.group]);
    expect(auto.rows.length).toBeGreaterThan(0);
  });

  it('kategoriden çıkan ve arşivlenen ürünün seçeneği arşivlenir; geri gelince fiyatıyla yeniden açılır', async () => {
    const before = (await groupOf(ids.group)).options.find((o: any) => o.sourceItemId === ids.kola);
    await api(A).patch(`/pos/menu/items/${ids.kola}`).send({ menuCategoryId: ids.icecek }).expect(200);
    await api(A).patch(`/pos/menu/items/${ids.gazoz}`).send({ archived: true }).expect(200);
    const r = (await sync(ids.group)).body;
    expect(r).toMatchObject({ created: 0, archived: 2 });
    expect(await live(ids.group)).toEqual(['Su', 'Yayık ayran']);
    const rows = await db.query(`SELECT archived_at FROM pos_options WHERE id = $1`, [before.id]);
    expect(rows.rows[0].archived_at).not.toBeNull();

    await api(A).patch(`/pos/menu/items/${ids.kola}`).send({ menuCategoryId: ids.soguk }).expect(200);
    const back = (await sync(ids.group)).body;
    expect(back).toMatchObject({ created: 0, restored: 1 });
    const kola = (await groupOf(ids.group)).options.find((o: any) => o.sourceItemId === ids.kola);
    expect(kola).toMatchObject({ id: before.id, priceDelta: 750, isDefault: true, name: 'Kola' });
    // Eşitse bir şey değişmez.
    expect((await sync(ids.group)).body).toEqual({ created: 0, restored: 0, renamed: 0, archived: 0, skipped: [] });
  });

  it('elle seçenekle aynı adlı ürün atlanır; elle seçeneğe dokunulmaz', async () => {
    const su = await item({ name: 'su', price: 1_500, menuCategoryId: ids.soguk });
    const r = (await sync(ids.group)).body;
    expect(r.skipped).toEqual(['su']);
    const g = await groupOf(ids.group);
    expect(g.options.filter((o: any) => o.name.toLocaleLowerCase('tr') === 'su')).toEqual([expect.objectContaining({ sourceItemId: null, priceDelta: 1_000 })]);
    await api(A).patch(`/pos/menu/items/${su}`).send({ archived: true }).expect(200);
  });

  it('geçersiz kaynak ve porsiyon reddedilir; elle grupta eşitleme yok; başka hesap göremez', async () => {
    expect((await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, sourceCategoryId: ids.soguk, options: [] }).expect(400)).body.message).toMatch(/Porsiyon/);
    expect((await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Yok', sourceCategoryId: randomUUID(), options: [] }).expect(400)).body.message).toBe('Kaynak kategori bulunamadı.');
    const manual = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Şurup', minSelect: 0, options: [{ name: 'Vanilya' }] }).expect(201)).body.id;
    expect((await api(A).post(`/pos/option-groups/${manual}/sync-source`).expect(400)).body.message).toBe('Bu grup kategoriden doldurulmuyor.');
    await api(B, B).post(`/pos/option-groups/${ids.group}/sync-source`).expect(404);
  });

  it('kaynak kaldırılınca kategoriden gelen seçenekler elle seçeneğe döner', async () => {
    await api(A).patch(`/pos/option-groups/${ids.group}`).send({ sourceCategoryId: null }).expect(200);
    const g = await groupOf(ids.group);
    expect(g.sourceCategoryId).toBeNull();
    expect(g.options.every((o: any) => o.sourceItemId === null)).toBe(true);
    await item({ name: 'Şalgam', price: 3_500, menuCategoryId: ids.soguk });
    expect(await live(ids.group)).toEqual(['Kola', 'Su', 'Yayık ayran']);
  });
});
