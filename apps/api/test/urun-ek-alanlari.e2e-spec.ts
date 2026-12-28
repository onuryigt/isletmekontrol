/** Ürünün işletmece tanımlanan ek alanları: tanım, ürün değeri, yetki. */
import type { INestApplication } from '@nestjs/common';

import { as, createTestApp, signup, type SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('Ürün ek alanları', () => {
  let app: INestApplication, A: SignedUp, B: SignedUp, mudur: string, item: string;
  const f: Record<string, string> = {};
  const api = (x: SignedUp = A) => as(app, x.token, x.accountId);
  const field = async (name: string, kind: string, options?: string[], status = 201) => (await api().post('/pos/item-fields').send({ businessId: A.businessId, name, kind, options }).expect(status)).body;
  const patch = (id: string, body: object, status = 200) => api().patch('/pos/item-fields/' + id).send(body).expect(status);
  const save = (fields: object, status = 200) => api().patch('/pos/menu/items/' + item).send({ fields }).expect(status);
  const menu = async () => (await api().get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const row = async (id = item) => (await menu()).items.find((i: { id: string }) => i.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Alanlı işletme');
    B = await signup(app, 'Öteki işletme');
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    await api(B).put('/modules/POS').send({ enabled: true }).expect(200);
    mudur = (await posKit(() => app, () => A).invite('Şube Müdürü', [{ branchId: A.branchId }], 'Alan Müdürü')).token;
    item = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kaşar', price: 5000, taxRateBp: 100 }).expect(201)).body.id;
  });
  afterAll(async () => app?.close());

  it('alan yokken katalog boş liste döner; dört türde alan açılır', async () => {
    expect(await menu()).toMatchObject({ itemFields: [] });
    expect((await row()).fields).toEqual({});
    f.code = (await field('  Tedarikçi   kodu ', 'TEXT')).id;
    f.life = (await field('Raf ömrü (gün)', 'NUMBER')).id;
    f.date = (await field('Sözleşme bitişi', 'DATE')).id;
    f.zone = (await field('Depo rafı', 'CHOICE', ['Soğuk', 'Kuru'])).id;
    expect((await menu()).itemFields).toEqual([
      { id: f.code, name: 'Tedarikçi kodu', kind: 'TEXT', options: [], sortOrder: 0, archived: false },
      expect.objectContaining({ id: f.life, kind: 'NUMBER' }),
      expect.objectContaining({ id: f.date, kind: 'DATE' }),
      expect.objectContaining({ id: f.zone, options: ['Soğuk', 'Kuru'] }),
    ]);
  });

  it('ad tekildir, seçenek yalnız seçmeli alanda yazılır', async () => {
    expect((await field('TEDARİKÇİ KODU', 'TEXT', undefined, 409)).code).toBe('POS_FIELD_EXISTS');
    await field('Renk', 'CHOICE', undefined, 400);
    await field('Renk', 'CHOICE', ['Mavi', 'mavi'], 400);
    await field('Renk', 'TEXT', ['Mavi'], 400);
    await field('Renk', 'RESIM', undefined, 400);
  });

  it('değerler türüne göre denetlenir; gönderilmeyen alan değişmez, boş değer siler', async () => {
    await save({ [f.code]: ' KSR-1 ', [f.life]: '12,5', [f.date]: '2027-02-28', [f.zone]: 'Soğuk' });
    expect((await row()).fields).toEqual({ [f.code]: 'KSR-1', [f.life]: '12.5', [f.date]: '2027-02-28', [f.zone]: 'Soğuk' });
    await save({ [f.life]: 30, [f.code]: '' });
    expect((await row()).fields).toEqual({ [f.life]: '30', [f.date]: '2027-02-28', [f.zone]: 'Soğuk' });
    for (const wrong of [{ [f.life]: 'on' }, { [f.date]: '2027-02-30' }, { [f.zone]: 'Islak' }, { [f.code]: 'x'.repeat(501) }, { [f.code]: {} }, { [item]: 'x' }, { life: 'x' }]) {
      expect((await save({ [f.life]: 99, ...wrong }, 400)).body.code).toBe('POS_FIELD_INVALID');
    }
    expect((await row()).fields[f.life]).toBe('30');
    await api().patch('/pos/menu/items/' + item).send({ favorite: true }).expect(200);
    expect(Object.keys((await row()).fields)).toHaveLength(3);
    const log = (await api().get('/audit-trail').query({ entityType: 'PosMenuItem', entityId: item }).expect(200)).body;
    expect(JSON.stringify(log)).toContain('Raf ömrü (gün): 30');
  });

  it('yeni ürün değerleriyle açılır', async () => {
    const id = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tulum', price: 6000, taxRateBp: 100, fields: { [f.zone]: 'Kuru' } }).expect(201)).body.id;
    expect((await row(id)).fields).toEqual({ [f.zone]: 'Kuru' });
    expect((await api().get('/pos/item-fields').query({ businessId: A.businessId }).expect(200)).body).toMatchObject({ canEdit: true, limit: 30, fields: [{ itemCount: 0 }, { itemCount: 1 }, { itemCount: 1 }, { itemCount: 2 }] });
  });

  it('arşivlenen alan düşer, geri alınınca değerleriyle döner; sıralama ve seçenek değişir', async () => {
    await patch(f.zone, { archived: true });
    expect((await menu()).itemFields).toHaveLength(3);
    expect((await row()).fields).not.toHaveProperty(f.zone);
    await save({ [f.zone]: 'Kuru' }, 400);
    await patch(f.zone, { archived: false, options: ['Kuru', 'Donuk'] });
    // Listeden çıkan seçenek üründe durur, yeniden seçilemez.
    expect((await row()).fields[f.zone]).toBe('Soğuk');
    await save({ [f.zone]: 'Soğuk' }, 400);
    await patch(f.code, { options: ['x'] }, 400);
    await api().put('/pos/item-fields/order').send({ businessId: A.businessId, ids: [f.zone, f.code, f.life, f.date] }).expect(200);
    expect((await menu()).itemFields[0].id).toBe(f.zone);
  });

  it('şube müdürü okur, alan açamaz; başka hesap göremez', async () => {
    const m = as(app, mudur, A.accountId);
    expect((await m.get('/pos/item-fields').query({ businessId: A.businessId }).expect(200)).body.canEdit).toBe(false);
    await m.post('/pos/item-fields').send({ businessId: A.businessId, name: 'Benim', kind: 'TEXT' }).expect(403);
    await m.patch('/pos/item-fields/' + f.code).send({ name: 'x' }).expect(403);
    await api(B).get('/pos/item-fields').query({ businessId: A.businessId }).expect(404);
    await api(B).patch('/pos/item-fields/' + f.code).send({ name: 'x' }).expect(404);
  });
});
