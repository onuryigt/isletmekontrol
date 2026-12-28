/** Platform ürün ve seçenek eşlemesi: süzme, adla öneri, tek tek kaydetme (docs/sozlesme/platform-eslemesi.md). */
import type { INestApplication } from '@nestjs/common';

import { createTestApp } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('platform eşlemesi', () => {
  let app: INestApplication;
  let A: DeliveryKit, B: DeliveryKit;
  const id: Record<string, string> = {};
  const old = process.env.POS_DELIVERY_DEMO;
  const url = (tail = '', branchId = A.branchId) => `/pos/delivery/${branchId}/mappings/GETIR${tail}`;
  const list = async (query = '') => (await A.api.get(url(query)).expect(200)).body;
  const put = (set: object[], status = 200) => A.api.put(url()).send({ set }).expect(status);
  const suggest = async (rows: object[]) => (await A.api.post(url('/suggest')).send({ rows }).expect(200)).body.rows;

  beforeAll(async () => {
    process.env.POS_DELIVERY_DEMO = '1';
    app = await createTestApp();
    [A, B] = [await deliveryKit(app, 'Eşleyen Pide'), await deliveryKit(app, 'Öteki Pide')];
    const { businessId } = A;
    const item = async (name: string) => (await A.api.post('/pos/menu/items').send({ businessId, name, price: 9000, taxRateBp: 1000 }).expect(201)).body.id;
    id.kiymali = await item('Kıymalı Pide');
    id.kusbasi = await item('Kuşbaşılı Pide');
    const group = (await A.api.post('/pos/option-groups').send({ businessId, name: 'Acı', minSelect: 0, maxSelect: 1, options: [{ name: 'Acılı' }, { name: 'Acısız' }] }).expect(201)).body.id;
    for (const i of [id.kiymali, id.kusbasi]) await A.api.put(`/pos/menu/items/${i}/option-groups`).send({ groupIds: [group] }).expect(200);
    const options = (await A.api.get('/pos/option-groups').query({ businessId }).expect(200)).body.groups[0].options;
    id.acili = options.find((o: any) => o.name === 'Acılı').id;
    id.acisiz = options.find((o: any) => o.name === 'Acısız').id;
  });
  afterAll(async () => {
    if (old === undefined) delete process.env.POS_DELIVERY_DEMO; else process.env.POS_DELIVERY_DEMO = old;
    await app?.close();
  });

  it('bağlantı yokken kaydetmez; eşlenen ve eşlenmeyen ürünle seçenek süzülür', async () => {
    await put([{ code: 'G-1', itemId: id.kiymali }], 400);
    await A.platform({ mappings: [{ code: 'G-1', itemId: id.kiymali }] });
    const r = await list();
    expect(r.counts).toEqual({ mapped: 1, unmapped: 4 });
    expect(r.items.filter((i: any) => i.kind === 'OPTION')).toEqual([
      { kind: 'OPTION', id: id.acili, name: 'Acılı', group: 'Acı', codes: [] }, { kind: 'OPTION', id: id.acisiz, name: 'Acısız', group: 'Acı', codes: [] }]);
    expect((await list('?status=mapped')).items).toEqual([{ kind: 'ITEM', id: id.kiymali, name: 'Kıymalı Pide', group: null, codes: ['G-1'] }]);
    expect((await list('?status=unmapped&kind=ITEM')).items.map((i: any) => i.name)).toEqual(['Kuşbaşılı Pide', 'Örnek ürün']);
    expect((await list('?q=ACIS')).items.map((i: any) => i.name)).toEqual(['Acısız']);
    expect((await list('?q=g-1')).items.map((i: any) => i.name)).toEqual(['Kıymalı Pide']);
    await A.api.get(url('?status=belki')).expect(400);
    await A.api.get(url().replace('GETIR', 'YOK')).expect(400);
  });

  it('gönderilen kodlar eklenir, taşınır ve kaldırılır; ötekiler ve bağlantı ayarı yerinde kalır', async () => {
    expect((await put([{ code: ' G-2 ', itemId: id.kusbasi }, { code: 'S-1', optionId: id.acili }, { code: 'S-9', optionId: id.acili }])).body)
      .toEqual({ added: 3, moved: 0, removed: 0, unchanged: 0 });
    expect((await list('?q=Acılı')).items[0].codes).toEqual(['S-1', 'S-9']);
    expect((await put([{ code: 'S-9', optionId: id.acisiz }, { code: 'G-2' }, { code: 'S-1', optionId: id.acili }, { code: 'YOK' }])).body)
      .toEqual({ added: 0, moved: 1, removed: 1, unchanged: 2 });
    expect((await list()).items.filter((i: any) => i.codes.length).map((i: any) => [i.name, i.codes])).toEqual([['Kıymalı Pide', ['G-1']], ['Acılı', ['S-1']], ['Acısız', ['S-9']]]);
    const panel = (await A.api.get(A.panel).expect(200)).body;
    expect(panel.acceptsMappingEditor).toBe(true);
    expect(panel.platforms.find((p: any) => p.platform === 'GETIR')).toMatchObject({ enabled: true, minutes: 15, remoteBranch: 'örnek', mappings: [{ code: 'G-1', itemId: id.kiymali }] });
    // Bugünkü ekran seçenek kodlarını bilmez; bağlantıyı kaydedince onları silmez.
    await A.platform({ mappings: [{ code: 'G-1', itemId: id.kiymali }] });
    expect((await list('?q=Acılı')).items[0].codes).toEqual(['S-1']);
    const trail = (await A.api.get('/audit-trail?action=pos.channel_mapping&limit=5').expect(200)).body.items;
    expect(trail).toHaveLength(2);
    expect(JSON.stringify(trail[0])).toContain('S-9');
  });

  it('yanlış hedef, yinelenen kod ve iki hedef hiçbirini yazmaz', async () => {
    const before = (await list()).items;
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await put([{ code: 'G-5', itemId: id.kiymali }, { code: 'G-6', itemId: none }], 400)).body.message).toBe('Eşlenen ürün bulunamadı.');
    await put([{ code: 'S-5', optionId: none }], 400);
    await put([{ code: 'G-5', itemId: id.kiymali }, { code: 'G-5', itemId: id.kusbasi }], 400);
    await put([{ code: 'G-5', itemId: id.kiymali, optionId: id.acili }], 400);
    await put([{ code: ' ', itemId: id.kiymali }], 400);
    await put([], 400);
    expect((await list()).items).toEqual(before);
    await B.api.get(url()).expect(404);
    await B.api.put(url()).send({ set: [{ code: 'x' }] }).expect(404);
  });

  it('platformun ürün listesinden adla önerir, aynı adlıları birlikte gösterir, kendisi kaydetmez', async () => {
    const before = await list();
    const rows = await suggest([
      { code: 'P-1', name: 'KIYMALI  PİDE' }, { code: 'P-2', name: 'Kuşbaşılı Pide (Büyük)' }, { code: 'P-3', name: 'Ayran' },
      { code: 'P-4', name: 'acılı', option: true }, { code: 'P-5', name: 'Acılı', option: true }, { code: 'G-1', name: 'Kıymalı Pide' }]);
    expect(rows.map((r: any) => [r.code, r.match, r.target?.id ?? null, r.alike])).toEqual([
      ['P-1', 'EXACT', id.kiymali, ['G-1']], ['P-2', 'CLOSE', id.kusbasi, []], ['P-3', 'NONE', null, []],
      ['P-4', 'EXACT', id.acili, ['P-5']], ['P-5', 'EXACT', id.acili, ['P-4']], ['G-1', 'MAPPED', id.kiymali, ['P-1']]]);
    expect(rows[0].target).toEqual({ kind: 'ITEM', id: id.kiymali, name: 'Kıymalı Pide', group: null });
    expect(await list()).toEqual(before);
    // Harf ve noktalama dışında aynı adda iki ürün varsa tahmin edilmez, seçenekler gösterilir.
    await A.api.post('/pos/menu/items').send({ businessId: A.businessId, name: 'KIYMALI-PIDE', price: 100, taxRateBp: 1000 }).expect(201);
    const [same] = await suggest([{ code: 'P-1', name: 'Kıymalı Pide' }]);
    expect(same).toMatchObject({ match: 'CLOSE', target: null });
    expect(same.candidates).toHaveLength(2);
  });
});
