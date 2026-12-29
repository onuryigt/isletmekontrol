/**
 * Seçeneğin görseli: panelden yüklenir; misafir menüsü ve kiosk gösterir.
 * Kategoriden gelen seçenek kendi görseli yoksa ürününkini kullanır, kopya
 * kendi dosyasını alır, uygulamada görseller kapalıysa gönderilmez.
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { createTestApp, signup, testEnv } from './helpers';
import { type ContentKit, contentKit, PNG, SURFACES, type Surface } from './qr-icerik-kit';

jest.setTimeout(120_000);

describe('seçenek görseli', () => {
  let app: INestApplication;
  let db: Client;
  let k: ContentKit;
  let groupId: string;
  let drink: string;
  const group = async (id = groupId) => (await k.api.get('/pos/option-groups').query({ businessId: k.businessId }).expect(200)).body.groups.find((g: any) => g.id === id);
  const optionId = async (name: string) => (await group()).options.find((o: any) => o.name === name).id as string;
  const upload = async (path: string) => (await k.api.post(path).attach('file', PNG, 'g.png').expect(200)).body.imageUrl as string;
  const shown = async (s: Surface) => Object.fromEntries((await k.find(s))!.groups.find((g: any) => g.id === groupId).options.map((o: any) => [o.name, o.imageUrl]));
  const file = (url: string, status: number) => k.http().get(url).expect(status);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    k = await contentKit(app, db, 'Seçenek Görseli');
    const categoryId = (await k.api.post('/pos/menu/categories').send({ businessId: k.businessId, name: 'Soğuk' }).expect(201)).body.id;
    drink = (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Kola', price: 6_000, taxRateBp: 1000, menuCategoryId: categoryId }).expect(201)).body.id;
    groupId = (await k.api.post('/pos/option-groups').send({ businessId: k.businessId, name: 'Yanında', minSelect: 0, maxSelect: null, sourceCategoryId: categoryId, options: [{ name: 'Buz' }] }).expect(201)).body.id;
    const item = (await k.api.get('/pos/menu').query({ businessId: k.businessId }).expect(200)).body.items.find((i: any) => i.id === k.item);
    await k.api.put(`/pos/menu/items/${k.item}/option-groups`).send({ groupIds: [...(item.optionGroups ?? []).map((g: any) => g.id ?? g.groupId), groupId] }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('yüklenen görsel panelde ve misafirin üç yüzünde görünür; seçenek listesi kaydı görseli silmez', async () => {
    for (const s of SURFACES) expect(await shown(s)).toEqual({ Buz: undefined, Kola: undefined });
    const url = await upload(`/pos/options/${await optionId('Buz')}/image`);
    await file(url, 200);
    const g = await group();
    expect(g.options.find((o: any) => o.name === 'Buz').imageUrl).toBe(url);
    await k.api.patch('/pos/option-groups/' + groupId).send({ options: g.options.map((o: any) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta })) }).expect(200);
    for (const s of SURFACES) expect(await shown(s)).toEqual({ Buz: url, Kola: undefined });
    expect(await k.audits('pos.option_image_set')).toEqual([{ name: 'Yanında', option: 'Buz' }]);
  });

  it('kategoriden gelen seçenek ürünün görselini gösterir; kendi görseli varsa o geçer', async () => {
    const own = await upload(`/pos/menu/items/${drink}/image`);
    for (const s of SURFACES) expect((await shown(s)).Kola).toBe(own);
    const id = await optionId('Kola');
    const option = await upload(`/pos/options/${id}/image`);
    expect((await shown('QR')).Kola).toBe(option);
    await k.api.delete(`/pos/options/${id}/image`).expect(200);
    expect((await shown('QR')).Kola).toBe(own);
    await file(option, 404);
    await file(own, 200);
  });

  it('yeni görsel eskisini siler; kopyanın görseli kendi dosyasıdır', async () => {
    const id = await optionId('Buz');
    const before = (await shown('QR')).Buz;
    const next = await upload(`/pos/options/${id}/image`);
    await file(before, 404);
    const copy = (await k.api.post(`/pos/option-groups/${groupId}/copy`).send({}).expect(201)).body.id;
    const copied = (await group(copy)).options.find((o: any) => o.name === 'Buz').imageUrl;
    expect(copied).toBeTruthy();
    expect(copied).not.toBe(next);
    await k.api.delete(`/pos/options/${id}/image`).expect(200);
    await k.api.delete(`/pos/options/${id}/image`).expect(200);
    await file(next, 404);
    await file(copied, 200);
    expect(await k.audits('pos.option_image_removed')).toHaveLength(2);
  });

  it('görsel olmayan dosya, başka hesap ve olmayan seçenek reddedilir', async () => {
    const id = await optionId('Buz');
    await k.api.post(`/pos/options/${id}/image`).expect(400);
    expect((await k.api.post(`/pos/options/${id}/image`).attach('file', Buffer.from('<svg/>'), 'x.png').expect(400)).body.code).toBe('PHOTO_TYPE');
    const other = await signup(app, 'Başka Kafe');
    const { posKit } = await import('./pos-helpers');
    const b = posKit(() => app, () => other).api(other);
    await b.put('/modules/POS').send({ enabled: true }).expect(200);
    await b.post(`/pos/options/${id}/image`).attach('file', PNG, 'g.png').expect(404);
    await b.delete(`/pos/options/${id}/image`).expect(404);
    expect((await group()).options.find((o: any) => o.id === id).imageUrl).toBeNull();
  });
});
