/**
 * Seçim grubu "geçici kapalı" ve soru metni çevirisi: kapalı isteğe bağlı
 * grup satışta sorulmaz; kapalı zorunlu grup ürünü satış paketinden düşürür
 * ve eski paketle gelen komut nedenini söyler; menü bileşeni de seçilemez.
 * Soru metninin diğer dilleri grup ve bölümde saklanır, kopyalanır ve
 * satış paketinde gelir.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('seçim grubu geçici kapalı ve soru çevirisi', () => {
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
  const open = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const send = (t: { id: string; version: number }, body: Record<string, unknown>) => T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const pkg = async () => (await T().get('/pos/menu/terminal').expect(200)).body;
  const pkgItem = async (id: string) => (await pkg()).items.find((i: any) => i.id === id);
  const groups = async () => (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
  const slots = async () => (await api(A).get('/pos/set-slots').query({ businessId: A.businessId }).expect(200)).body.slots;
  const group = async (body: Record<string, unknown>) => (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  const link = (itemId: string, groupIds: string[]) => api(A).put(`/pos/menu/items/${itemId}/option-groups`).send({ groupIds }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Duraklatma Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Deniz Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '3692' }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '3692');
    ids.latte = await item({ name: 'Latte', price: 9_000 });
    ids.burger = await item({ name: 'Burger', price: 30_000 });
    ids.kola = await item({ name: 'Kola', price: 6_000 });
    ids.menu = await item({ name: 'Burger menü', price: 34_000, kind: 'SET' });
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('isteğe bağlı grup kapanınca sorulmaz, ürün satılmaya devam eder', async () => {
    ids.surup = await group({ name: 'Şurup', minSelect: 0, maxSelect: 1, options: [{ name: 'Vanilya', priceDelta: 500 }] });
    ids.sut = await group({ name: 'Süt', prompt: 'Hangi süt olsun?', minSelect: 1, maxSelect: 1, options: [{ name: 'Tam yağlı', isDefault: true }, { name: 'Yulaf', priceDelta: 1_000 }] });
    await link(ids.latte, [ids.sut, ids.surup]);
    expect((await pkgItem(ids.latte)).groupIds).toEqual([ids.sut, ids.surup]);
    const vanilya = (await groups()).find((g: any) => g.id === ids.surup).options[0].id;

    expect((await api(A).post(`/pos/option-groups/${ids.surup}/pause`).expect(200)).body).toMatchObject({ id: ids.surup, paused: true });
    expect((await groups()).find((g: any) => g.id === ids.surup)).toMatchObject({ paused: true, archived: false, items: [expect.objectContaining({ id: ids.latte })] });
    const p = await pkg();
    expect(p.items.find((i: any) => i.id === ids.latte).groupIds).toEqual([ids.sut]);
    expect(p.optionGroups.map((g: any) => g.id)).not.toContain(ids.surup);
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte })).ticket;
    expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['Tam yağlı']);
    // Eski paketle kapalı gruptan seçim gönderilirse reddedilir.
    expect((await send(t, { type: 'ADD_ITEM', menuItemId: ids.latte, options: [{ optionId: vanilya }] }).expect(400)).body.code).toBe('POS_OPTION_INVALID');
    // İkinci kez kapatmak durumu değiştirmez.
    await api(A).post(`/pos/option-groups/${ids.surup}/pause`).expect(200);
    await api(A).post(`/pos/option-groups/${ids.surup}/resume`).expect(200);
    expect((await pkgItem(ids.latte)).groupIds).toEqual([ids.sut, ids.surup]);
  });

  it('zorunlu grup kapanınca ürün paketten düşer, komut nedenini söyler; açılınca geri gelir', async () => {
    let t = await open();
    await api(A).post(`/pos/option-groups/${ids.sut}/pause`).expect(200);
    expect(await pkgItem(ids.latte)).toBeUndefined();
    const e = (await send(t, { type: 'ADD_ITEM', menuItemId: ids.latte }).expect(400)).body;
    expect(e).toMatchObject({ code: 'POS_OPTION_PAUSED', message: 'Latte şu an satılamıyor: "Süt" seçimi geçici kapalı.', menuItemId: ids.latte });

    // Menü bileşeni: zorunlu grubu kapalı ürün bölümde seçilemez; bölümün başka seçeneği yoksa menü satılamaz.
    const ana = (ids.ana = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'Ana', items: [{ menuItemId: ids.burger, isDefault: true }] }).expect(201)).body.id);
    const icecek = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'İçecek', items: [{ menuItemId: ids.latte }, { menuItemId: ids.kola, isDefault: true }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${ids.menu}/set-slots`).send({ slots: [{ slotId: ana }, { slotId: icecek }] }).expect(200);
    const comps = (await pkgItem(ids.menu)).slots.find((s: any) => s.id === icecek).components.map((c: any) => c.menuItemId);
    expect(comps).toEqual([ids.kola]);
    expect((await send(t, { type: 'ADD_ITEM', menuItemId: ids.menu, components: [{ slotId: ana, menuItemId: ids.burger }, { slotId: icecek, menuItemId: ids.latte }] }).expect(400)).body.code).toBe('POS_SET_INVALID');

    await api(A).post(`/pos/option-groups/${ids.sut}/resume`).expect(200);
    expect((await groups()).find((g: any) => g.id === ids.sut)).toMatchObject({ paused: false, pausedAt: null });
    expect(await pkgItem(ids.latte)).toBeDefined();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.latte })).ticket;
    expect(t.lines.at(-1).children.map((c: any) => c.name)).toEqual(['Tam yağlı']);

    const audit = (await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.option_group_%' ORDER BY created_at`, [A.accountId])).rows.map((r) => r.action);
    expect(audit.filter((a) => a === 'pos.option_group_paused')).toHaveLength(2);
    expect(audit.filter((a) => a === 'pos.option_group_resumed')).toHaveLength(2);
  });

  it('arşivli grup kapatılamaz; başka hesap kapatamaz', async () => {
    const g = await group({ name: 'Sos', minSelect: 0, maxSelect: 1, options: [{ name: 'Acı' }] });
    await api(A).patch(`/pos/option-groups/${g}`).send({ archived: true }).expect(200);
    expect((await api(A).post(`/pos/option-groups/${g}/pause`).expect(400)).body.message).toContain('Arşivli grup');
    await api(B, B).post(`/pos/option-groups/${ids.sut}/pause`).expect(404);
    await api(B, B).post(`/pos/option-groups/${ids.sut}/resume`).expect(404);
    await api(A).post(`/pos/option-groups/${randomUUID()}/pause`).expect(404);
  });

  it('soru metni çevirisi grup ve bölümde saklanır, kopyalanır, satış paketinde gelir', async () => {
    await api(A).patch(`/pos/option-groups/${ids.sut}`).send({ nameI18n: { en: 'Milk' }, promptI18n: { en: 'Which milk?', ru: '' } }).expect(200);
    expect((await groups()).find((g: any) => g.id === ids.sut)).toMatchObject({ prompt: 'Hangi süt olsun?', promptI18n: { en: 'Which milk?' } });
    const p = await pkg();
    expect(p.optionGroups.find((g: any) => g.id === ids.sut)).toMatchObject({ name: 'Süt', nameI18n: { en: 'Milk' }, prompt: 'Hangi süt olsun?', promptI18n: { en: 'Which milk?' } });
    const copy = (await api(A).post(`/pos/option-groups/${ids.sut}/copy`).send({ name: 'Süt 2' }).expect(201)).body.id;
    expect((await groups()).find((g: any) => g.id === copy)).toMatchObject({ promptI18n: { en: 'Which milk?' }, paused: false });
    // Desteklenmeyen dil ya da metin olmayan değer reddedilir.
    await api(A).patch(`/pos/option-groups/${ids.sut}`).send({ promptI18n: { xx: 'Hm' } }).expect(400);
    // Boş metin dili siler.
    await api(A).patch(`/pos/option-groups/${ids.sut}`).send({ promptI18n: { en: '' } }).expect(200);
    expect((await groups()).find((g: any) => g.id === ids.sut).promptI18n).toEqual({});

    const s = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'Tatlı', prompt: 'Tatlınızı seçin', promptI18n: { en: 'Pick a dessert' }, minSelect: 0, maxSelect: 1, items: [{ menuItemId: ids.kola }] }).expect(201)).body.id;
    expect((await slots()).find((x: any) => x.id === s)).toMatchObject({ promptI18n: { en: 'Pick a dessert' } });
    await api(A).patch(`/pos/set-slots/${s}`).send({ promptI18n: { en: 'Choose dessert', nl: 'Kies een toetje' } }).expect(200);
    const sc = (await api(A).post(`/pos/set-slots/${s}/copy`).send({}).expect(201)).body.id;
    expect((await slots()).find((x: any) => x.id === sc).promptI18n).toEqual({ en: 'Choose dessert', nl: 'Kies een toetje' });
    await api(A).put(`/pos/menu/items/${ids.menu}/set-slots`).send({ slots: [{ slotId: ids.ana }, { slotId: s }] }).expect(200);
    expect((await pkgItem(ids.menu)).slots.find((x: any) => x.id === s)).toMatchObject({ prompt: 'Tatlınızı seçin', promptI18n: { en: 'Choose dessert', nl: 'Kies een toetje' } });
  });
});
