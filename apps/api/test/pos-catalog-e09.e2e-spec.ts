import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createTestApp, signup, type SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('E09 katalog işlemleri ve hesap sınırı', () => {
  let app: INestApplication;
  let a: SignedUp, b: SignedUp;
  const { api, pairedTerminal, login, terminal, invite, cmd } = posKit(() => app, () => a);
  const panel = (owner: SignedUp) => api(owner, owner);
  const printer = async (owner: SignedUp, name: string) =>
    (await panel(owner).post('/pos/printers').send({ branchId: owner.branchId, name, connection: 'CLOUD' }).expect(201)).body.id as string;
  const tax = async (owner: SignedUp, name: string) =>
    (await panel(owner).put('/pos/fiscal/' + owner.branchId + '/group').send({ name, rateBp: 2000 }).expect(200)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme katalog A');
    b = await signup(app, 'Deneme katalog B');
    for (const owner of [a, b]) await panel(owner).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it('A·P-54/15 A·P-57/16 yalnız kendi işletmesinin şubelerine yayın yapar', async () => {
    const businessId = a.businessId;
    expect((await panel(a).post('/pos/menu/publish').send({ businessId }).expect(201)).body.branches).toBe(1);
    await panel(b).post('/pos/menu/publish').send({ businessId }).expect(404);
    await panel(b).get('/pos/menu').query({ businessId }).expect(404);
    const clerk = await invite('Personel', [{ branchId: a.branchId }], 'Deneme görevlisi');
    await api(clerk).post('/pos/menu/publish').send({ businessId }).expect(403);
  });

  it('A·P-54F/09,19 A·P-58F/12,21,24,25 başka hesabın yazıcısı ve grubu bağlanamaz, işlem bütünüyle geri döner', async () => {
    const businessId = a.businessId;
    const p1 = await printer(a, 'Ön'), p2 = await printer(a, 'Arka'), foreign = await printer(b, 'Yabancı');
    const group = await tax(a, 'İç grup'), other = await tax(b, 'Dış grup');
    const category = { businessId, name: 'Hazır', printLabel: true };
    await panel(a).post('/pos/menu/categories').send({ ...category, printerIds: [foreign] }).expect(404);
    const menuCategoryId = (await panel(a).post('/pos/menu/categories').send({ ...category, printerIds: [p1, p2] }).expect(201)).body.id;
    const draft = { businessId, name: 'Birim', price: 1200, menuCategoryId, printerIds: [p1], printLabel: false };
    await panel(a).post('/pos/menu/items').send({ ...draft, menuCategoryId: null }).expect(400);
    await panel(a).post('/pos/menu/items').send({ ...draft, fiscalTaxGroupId: other }).expect(404);
    const item = (await panel(a).post('/pos/menu/items').send({ ...draft, fiscalTaxGroupId: group, taxRateBp: 0 }).expect(201)).body;
    expect(item.taxRateBp).toBe(2000);
    await panel(a).patch('/pos/menu/items/' + item.id).send({ printerIds: [foreign], name: 'Değişmez' }).expect(404);
    await panel(a).patch('/pos/menu/categories/' + menuCategoryId).send({ printerIds: [foreign] }).expect(404);
    await panel(a).patch('/pos/menu/items/' + item.id).send({ fiscalTaxGroupId: other }).expect(404);
    await panel(a).put('/pos/menu/items/bulk').send({ businessId, items: [{ id: item.id, taxRateBp: 0 }] }).expect(400);
    await panel(a).delete('/pos/fiscal/' + a.branchId + '/group/' + group).expect(409);
    const menu = (await panel(a).get('/pos/menu').query({ businessId }).expect(200)).body;
    expect(menu.categories).toContainEqual(expect.objectContaining({ id: menuCategoryId, printLabel: true, printerIds: expect.arrayContaining([p1, p2]) }));
    expect(menu.items).toContainEqual(expect.objectContaining({ id: item.id, printLabel: false, printerIds: [p1], name: draft.name, taxRateBp: 2000, fiscalTaxGroupId: group }));
    expect(JSON.stringify(menu)).not.toContain(foreign);
    expect(JSON.stringify(menu)).not.toContain(other);
    await panel(a).patch('/pos/menu/items/' + item.id).send({ printerIds: [], printLabel: null, fiscalTaxGroupId: null }).expect(200);
    await panel(a).delete('/pos/fiscal/' + a.branchId + '/group/' + group).expect(200);
  });

  it('A·P-58F/20 iki geceyi sunucuda fiyatlar, kesirli geceyi reddeder', async () => {
    const businessId = a.businessId;
    const menuCategoryId = (await panel(a).post('/pos/menu/categories').send({ businessId, name: 'Odalar' }).expect(201)).body.id;
    const menuItemId = (await panel(a).post('/pos/menu/items').send({ businessId, menuCategoryId, name: 'Oda', price: 12001, saleUnit: 'LODGING' }).expect(201)).body.id;
    const user = await invite('Personel', [{ branchId: a.branchId }], 'Deneme kasa');
    await panel(a).put('/pos/staff/' + user.membershipId + '/pin').send({ pin: '2580' }).expect(200);
    const { deviceToken } = await pairedTerminal(a, a.branchId);
    const t = terminal(deviceToken, await login(deviceToken, user.membershipId, '2580'));
    const open = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await cmd(t, open, { type: 'ADD_ITEM', menuItemId, quantity: 0.5 }, 400);
    const { ticket } = await cmd(t, open, { type: 'ADD_ITEM', menuItemId, quantity: 2 });
    expect(ticket.total).toBe(24002);
    for (const type of ['SET_QUANTITY', 'UPDATE_LINE']) {
      await cmd(t, ticket, { type, lineId: ticket.lines[0].id, quantity: 1.5 }, 400);
    }
  });

  it('A·P-54/21 X-14 X-16 ana, ek ve porsiyon barkodları işletmeye aittir', async () => {
    const businessId = b.businessId;
    const menuItemId = (await panel(b).post('/pos/menu/items').send({ businessId, name: 'Örnek', price: 1500, barcode: '001', barcodes: ['002'] }).expect(201)).body.id;
    await panel(b).patch('/pos/menu/items/' + menuItemId).send({ barcode: '002' }).expect(409);
    await panel(b).patch('/pos/menu/items/' + menuItemId).send({ barcodes: ['001'] }).expect(409);
    await panel(b).post('/pos/option-groups').send({ businessId, name: 'Boy', kind: 'PORTION', options: [{ name: 'Orta', isDefault: true }, { name: 'Büyük', barcode: '003' }] }).expect(201);
    const read = async (o: SignedUp) => (await panel(o).get('/pos/menu').query({ businessId: o.businessId }).expect(200)).body;
    expect((await read(b)).portions).toContainEqual(expect.objectContaining({ barcode: '003' }));
    expect((await read(a)).portions).toEqual([]);
  });

  it('X-15 rapor türü hesap içinde kalır', async () => {
    const group = { name: 'Deneme grubu', reportType: 'BOTH', items: [] };
    const row = (await panel(a).post('/sales-report-groups').send(group).expect(201)).body;
    expect(row.reportType).toBe('BOTH');
    const query = { from: '2026-01-01', to: '2026-01-02', groupId: row.id };
    const result = await panel(b).get('/sales-reports/product-options').query(query).expect(200);
    expect(result.body.rows).toEqual([]);
    expect(JSON.stringify(result.body)).not.toContain(group.name);
    await panel(b).patch('/sales-report-groups/' + row.id).send(group).expect(404);
  });
});
