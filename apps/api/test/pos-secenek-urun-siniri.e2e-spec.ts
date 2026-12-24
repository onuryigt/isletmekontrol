/**
 * Seçim grubunun ürüne özgü en az / en çok sınırı: aynı grup bir üründe
 * zorunlu tek seçim, diğerinde en çok 3 olur. Sınırı kasa, menü bileşeni,
 * QR ve kesinti kuyruğu için sunucu denetler; boş alan grubun sınırıdır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(240_000);

describe('Ürüne özgü seçim sınırı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let cashier: Person;
  let device: string;
  let session: string;
  let sos: string;
  let boy: string;
  let picks: string[];
  let durum: string;
  let tost: string;
  let sade: string;
  let menu: string;
  let slotId: string;
  const { api, invite, pairedTerminal, terminal, login } = posKit(() => app, () => A);
  const T = () => terminal(device, session);
  const post = (url: string, body: object, status = 201) => api(A).post(url).send({ businessId: A.businessId, ...body }).expect(status).then((r) => r.body);
  const item = async (name: string, more: object = {}): Promise<string> => (await post('/pos/menu/items', { name, price: 10_000, taxRateBp: 1000, ...more })).id;
  const link = (id: string, body: object, status = 200) => api(A).put(`/pos/menu/items/${id}/option-groups`).send(body).expect(status).then((r) => r.body);
  const menuItem = async (id: string) => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === id);
  const pkg = async () => (await T().get('/pos/menu/terminal').expect(200)).body;
  const open = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const add = async (menuItemId: string, sel: object, status = 200) => {
    const t = await open();
    return (await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId, ...sel }).expect(status)).body;
  };
  const of = (n: number) => ({ options: picks.slice(0, n).map((optionId) => ({ optionId })) });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sınır Büfe');
    B = await signup(app, 'Yabancı Büfe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Kasiyer');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(device, cashier.membershipId, '2580');
    sos = (await post('/pos/option-groups', { name: 'Sos', minSelect: 0, maxSelect: 2, options: ['Acı', 'Ranch', 'Ketçap', 'Mayonez'].map((name) => ({ name, priceDelta: 100 })) })).id;
    boy = (await post('/pos/option-groups', { name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 500 }] })).id;
    picks = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((g: any) => g.id === sos).options.map((o: any) => o.id);
    durum = await item('Dürüm');
    tost = await item('Tost');
    sade = await item('Sade');
    menu = await item('Dürüm menü', { kind: 'SET' });
    slotId = (await post('/pos/set-slots', { name: 'Ana', items: [{ menuItemId: durum, isDefault: true }] })).id;
    await api(A).put(`/pos/menu/items/${menu}/set-slots`).send({ slots: [{ slotId }] }).expect(200);
    await link(sade, { groupIds: [sos] });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('aynı grup bir üründe zorunlu 1, diğerinde en çok 3; boşsa grubun sınırı', async () => {
    const before = await pkg();
    expect(before.optionGroups.map((g: any) => g.id)).toEqual([sos]);
    expect(await link(durum, { groupIds: [sos], limits: [{ groupId: sos, minSelect: 1, maxSelect: 1 }] })).toMatchObject({ limits: { [sos]: { minSelect: 1, maxSelect: 1 } } });
    await link(tost, { groupIds: [sos], limits: [{ groupId: sos, maxSelect: 3 }] });

    expect((await add(durum, { options: [] }, 400)).code).toBe('POS_OPTION_REQUIRED');
    expect((await add(durum, of(2), 400)).code).toBe('POS_OPTION_TOO_MANY');
    expect((await add(durum, of(1))).ticket.lines[0].children).toHaveLength(1);
    expect((await add(tost, of(4), 400)).code).toBe('POS_OPTION_TOO_MANY');
    expect((await add(tost, of(3))).ticket.lines[0].children).toHaveLength(3);
    expect((await add(tost, { options: [] })).ticket.lines[0].children).toHaveLength(0);
    expect((await add(sade, of(3), 400)).code).toBe('POS_OPTION_TOO_MANY');
    expect((await add(sade, of(2))).ticket.lines[0].children).toHaveLength(2);
    // Menü bileşeninde de ürünün kendi sınırı geçer.
    expect((await add(menu, { components: [{ slotId, menuItemId: durum, ...of(2) }] }, 400)).code).toBe('POS_OPTION_TOO_MANY');
    await add(menu, { components: [{ slotId, menuItemId: durum, ...of(1) }] });
  });

  it('satış paketi: ürün kendi sınırlı grubu anar, grubun kendisi değişmez', async () => {
    const p = await pkg();
    const groupOf = (id: string) => p.items.find((i: any) => i.id === id).groupIds.map((g: string) => p.optionGroups.find((x: any) => x.id === g));
    const [own] = groupOf(durum);
    expect(own).toMatchObject({ baseGroupId: sos, name: 'Sos', minSelect: 1, maxSelect: 1 });
    expect(own.options.map((o: any) => o.id)).toEqual(picks);
    expect(groupOf(tost)[0]).toMatchObject({ baseGroupId: sos, minSelect: 0, maxSelect: 3 });
    expect(groupOf(sade)[0]).toMatchObject({ id: sos, minSelect: 0, maxSelect: 2 });
    expect(groupOf(sade)[0]).not.toHaveProperty('baseGroupId');
    const comp = p.items.find((i: any) => i.id === menu).slots[0].components[0];
    expect(comp.groupIds).toEqual([own.id]);
  });

  it('gizleme ve koşul, ürüne özgü sınırla birlikte aynı grubu gösterir', async () => {
    await link(tost, { groupIds: [boy, sos], conditions: [{ groupId: sos, showWhenOptionIds: [await optionOf(boy, 'Büyük')] }], hidden: [{ groupId: sos, optionIds: [picks[3]] }], limits: [{ groupId: sos, maxSelect: 3 }] });
    const p = await pkg();
    const i = p.items.find((x: any) => x.id === tost);
    expect(Object.keys(i.conditions)).toEqual([i.groupIds[1]]);
    expect(i.hiddenOptions).toEqual({ [i.groupIds[1]]: [picks[3]] });
    await link(tost, { groupIds: [sos], hidden: [], limits: [{ groupId: sos, maxSelect: 3 }] });
  });

  it('eski ekran `limits` göndermeden kaydeder: sınır korunur; boş liste gruba döndürür', async () => {
    await link(durum, { groupIds: [boy, sos] });
    expect((await menuItem(durum)).optionGroupLimits).toEqual({ [sos]: { minSelect: 1, maxSelect: 1 } });
    await link(durum, { groupIds: [sos], limits: [] });
    expect((await menuItem(durum)).optionGroupLimits).toEqual({});
    await add(durum, of(2));
    await link(durum, { groupIds: [sos], limits: [{ groupId: sos, minSelect: 1, maxSelect: 1 }] });
  });

  it('grup listesi hangi üründe hangi sınırın geçtiğini söyler; kopyalanan ürün sınırı taşır', async () => {
    const r = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body;
    expect(r.itemLimitMax).toBe(50);
    const items = r.groups.find((g: any) => g.id === sos).items;
    expect(items.find((i: any) => i.id === durum)).toEqual({ id: durum, name: 'Dürüm', minSelect: 1, maxSelect: 1 });
    expect(items.find((i: any) => i.id === sade)).toEqual({ id: sade, name: 'Sade' });
    const copy = (await api(A).post(`/pos/menu/items/${durum}/copy`).send({ name: 'Dürüm 2' }).expect(201)).body.id;
    expect((await menuItem(copy)).optionGroupLimits).toEqual({ [sos]: { minSelect: 1, maxSelect: 1 } });
  });

  it('tutarsız sınır yazılamaz', async () => {
    const bad = async (body: object) => (await link(sade, { groupIds: [sos], ...body }, 400)) as { code?: string; message: string };
    expect(await bad({ limits: [{ groupId: sos, minSelect: 3 }] })).toMatchObject({ code: 'POS_OPTIONS_INVALID', message: 'Sade: Sos için en az seçim (3) en çok seçimden (2) büyük olamaz.' });
    expect((await bad({ limits: [{ groupId: sos, minSelect: 4, maxSelect: 4 }], hidden: [{ groupId: sos, optionIds: [picks[0]] }] })).message).toContain('en az 4 seçenek');
    expect((await bad({ limits: [{ groupId: sos, minSelect: 5, maxSelect: 5 }] })).message).toContain('en az 5 seçenek');
    expect((await bad({ limits: [{ groupId: boy, minSelect: 1 }] })).message).toContain('bağlı olmayan');
    expect((await bad({ limits: [{ groupId: sos, minSelect: 1 }, { groupId: sos, maxSelect: 1 }] })).message).toContain('iki kez');
    expect((await bad({ groupIds: [boy], limits: [{ groupId: boy, minSelect: 0 }] })).message).toContain('porsiyon');
    await bad({ limits: [{ groupId: sos, maxSelect: 0 }] });
    await bad({ limits: [{ groupId: sos, maxSelect: 51 }] });
    expect((await menuItem(sade)).optionGroupLimits).toEqual({});
  });

  it('grubun değişmesi ürünün sınırını bozamaz; porsiyona dönen grupta ürüne özgü sınır kalkar', async () => {
    const g = (await post('/pos/option-groups', { name: 'Garnitür', minSelect: 0, maxSelect: 3, options: ['A', 'B', 'C'].map((name) => ({ name })) })).id;
    const x = await item('Kebap');
    await link(x, { groupIds: [g], limits: [{ groupId: g, minSelect: 2 }] });
    const patch = (body: object, status = 200) => api(A).patch(`/pos/option-groups/${g}`).send(body).expect(status).then((r) => r.body);
    expect((await patch({ maxSelect: 1 }, 400)).message).toBe('Kebap: Garnitür için en az seçim (2) en çok seçimden (1) büyük olamaz.');
    expect((await patch({ options: [{ name: 'A' }] }, 400)).message).toContain('en az 2 seçenek');
    expect(await post('/pos/option-groups/bulk', { ids: [g], set: { maxSelect: 1 } }, 400)).toMatchObject({ groupId: g });
    await patch({ kind: 'PORTION', minSelect: 1, maxSelect: 1, allowRepeat: false });
    expect((await menuItem(x)).optionGroupLimits).toEqual({});
  });

  it('başka hesap ve yetkisiz kişi yazamaz', async () => {
    const body = { groupIds: [sos], limits: [{ groupId: sos, maxSelect: 1 }] };
    await api(B, B).put(`/pos/menu/items/${sade}/option-groups`).send(body).expect(404);
    await api(cashier).put(`/pos/menu/items/${sade}/option-groups`).send(body).expect(403);
    const other = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür');
    await api(other).put(`/pos/menu/items/${sade}/option-groups`).send(body).expect(403);
  });

  async function optionOf(groupId: string, name: string): Promise<string> {
    const g = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === groupId);
    return g.options.find((o: any) => o.name === name).id;
  }
});
