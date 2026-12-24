/** QR menü içeriğinin sınırları: eski taslak sürümü, satıştan kalkan ürün, şube yetkisi, seçenekli ve kampanyalı fiyat. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { as } from './helpers';
import { kitchenApp } from './pos6-kit';
import { ContentKit, contentKit, SURFACES } from './qr-icerik-kit';

jest.setTimeout(240_000);

describe('QR menü içeriğinin sınırları', () => {
  let app: INestApplication, db: Client, k: ContentKit;
  const url = (path = '') => `/pos/delivery/${k.branchId}/qr-menu/draft${path}`;
  const content = (products: object[], extra: object = {}) => {
    const { color, theme, wifi, social, reviews, logo, cover, showRequestPrice } = k.menu;
    return { color, theme, wifi, social, reviews, logo, cover, showRequestPrice, products, ...extra };
  };
  const save = async (revision: number | null, body: object, status = 200) => (await k.api.put(url()).send({ revision, content: body }).expect(status)).body;
  const publish = async (body: object, status = 200) => (await k.api.post(url('/publish')).send(body).expect(status)).body;
  const item = async (body: object) => (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, price: 5000, taxRateBp: 1000, ...body }).expect(201)).body.id as string;
  const active = (id: string, value: boolean) => k.api.patch('/pos/menu/items/' + id).send({ active: value }).expect(200);

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'İçerik sınırı');
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('silinip yeniden açılan taslak, eski taslağı açık tutan ekranla ezilmez ve yayımlanmaz', async () => {
    const old = (await save(null, content([k.product({ tag: 'Birinci' })]))).revision;
    await k.api.delete(url()).expect(200);
    await save(null, content([k.product({ tag: 'İkinci' })]));
    expect((await save(old, content([k.product({ tag: 'Eski ekran' })]), 409)).code).toBe('QR_DRAFT_CHANGED');
    expect((await publish({ revision: old }, 409)).code).toBe('QR_DRAFT_CHANGED');
    expect((await k.api.get(url()).expect(200)).body.draft.content.products[0].tag).toBe('İkinci');
    await k.api.delete(url()).expect(200);
  });

  it('satışa geçici kapatılan ürün taslağın kaydını durdurmaz; gizliliği yayından ve geri almadan sonra da durur', async () => {
    const soup = await item({ name: 'Gizli çorba' });
    const hidden = { ...k.product({ hidden: true, rank: 1 }), itemId: soup };
    await k.save('/menu', { ...k.menu, products: [k.product(), hidden] });
    const { revision } = await save(null, content([k.product(), hidden], { color: '#112233' }));
    await active(soup, false);
    const next = await save(revision, content([k.product({ tag: 'Yeni' }), hidden]));
    const { history } = await publish({ revision: next.revision });
    // Bugünkü kayıt ucu da `live` içeriğini olduğu gibi kabul eder.
    await k.save('/menu', { ...k.menu, products: [k.product({ tag: 'Yeni' }), hidden] });
    await active(soup, true);
    for (const s of SURFACES) expect(await k.find(s, soup)).toBeUndefined();
    await active(soup, false);
    await k.api.post(url('/undo')).send({ id: history[0].id, force: true }).expect(200);
    await active(soup, true);
    for (const s of SURFACES) expect(await k.find(s, soup)).toBeUndefined();
    await save((await k.api.get(url()).expect(200)).body.draft.revision, content([{ ...hidden, itemId: randomUUID() }]), 400);
    await k.api.delete(url()).expect(200);
    await k.save('/menu', k.menu);
  });

  it('seçenek, menü bileşeni, çoklu adet ve kampanyada menüdeki fiyat hesapla ve adisyonla kuruşu kuruşuna aynıdır', async () => {
    const group = (await k.api.post('/pos/option-groups').send({ businessId: k.businessId, name: 'Sos', minSelect: 0, maxSelect: 2, options: [{ name: 'Acı sos', priceDelta: 333 }] }).expect(201)).body;
    const optionId = (await db.query('SELECT id FROM pos_options WHERE group_id=$1', [group.id])).rows[0].id as string;
    const toast = await item({ name: 'Tost', price: 3333 }), part = await item({ name: 'Ayran', price: 700 }), set = await item({ name: 'Tost menü', kind: 'SET', price: 4999 });
    await k.api.put(`/pos/menu/items/${toast}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    const slot = (await k.api.post('/pos/set-slots').send({ businessId: k.businessId, name: 'İçecek', items: [{ menuItemId: part, priceDelta: 111 }] }).expect(201)).body.id as string;
    await k.api.put(`/pos/menu/items/${set}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
    for (const [target, price] of [['item:' + toast, 2777], ['option:' + optionId, 199], ['item:' + set, 4001], [`slot:${slot}:${part}`, 77]] as const) await k.save('/prices', { channel: 'DELIVERY', target, price });
    await k.save('/menu', { ...k.menu, priceSource: 'DELIVERY' });
    await k.api.post('/pos/ops/promotions').send({ businessId: k.businessId, name: 'Yüzde 15', effectType: 'PERCENT', effectValue: 1500 }).expect(201);
    const lines = [{ menuItemId: toast, quantity: 3, options: [{ optionId }] }, { menuItemId: set, quantity: 1, components: [{ slotId: slot, menuItemId: part }] }];
    const gross = 3 * (2777 + 199) + 4001 + 77;
    for (const s of ['KIOSK', 'APP'] as const) {
      const row = (await k.find(s, toast))!;
      expect([row.price! + row.discount, row.groups[0].options[0].priceDelta]).toEqual([2777, 199]);
      const quoted = await k.send(s, 'quote', lines);
      await k.send(s, 'order', lines);
      const { rows } = await db.query('SELECT total, discount_total FROM pos_tickets WHERE account_id=$1 ORDER BY opened_at DESC LIMIT 1', [k.accountId]);
      expect([s, rows[0].total]).toEqual([s, quoted.total]);
      expect(quoted.total).toBe(gross - Math.round(gross * 0.15));
    }
  });

  it('"yine ister misin" önerisi de uygulamada gizlenen ürünü göstermez', async () => {
    const { rows: [member] } = await db.query('SELECT id FROM loyalty_members WHERE account_id=$1', [k.accountId]);
    const source = (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Yeniden', 'FILE', now()) RETURNING id`, [k.accountId, k.businessId])).rows[0].id;
    const sale = (await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, total, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'yine-1', now() AT TIME ZONE 'UTC', 1000, now()) RETURNING id`, [k.accountId, k.businessId, k.branchId, source])).rows[0].id;
    await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total) VALUES (gen_random_uuid(), $1, $2, 'Örnek ürün', 5, 200, 1000)`, [k.accountId, sale]);
    await db.query(`INSERT INTO loyalty_transactions (id, account_id, business_id, member_id, sale_id, kind, points, created_by_name) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'EARN', 1, 'Deneme')`, [k.accountId, k.businessId, member.id, sale]);
    const again = async () => (await k.http().get('/mobile-app/extras').set('x-member-session', k.memberSession).expect(200)).body.suggestions.again.map((d: { name: string }) => d.name);
    expect(await again()).toContain('Örnek ürün');
    await k.save('/menu', { ...k.menu, products: [k.product({ showOnApp: false })] });
    expect(await again()).not.toContain('Örnek ürün');
    await k.save('/menu', k.menu);
  });

  it('şube müdürü yalnız kendi şubesinin uygulama ayarına ve taslağına ulaşır', async () => {
    const other = (await k.api.post('/branches').send({ businessId: k.businessId, name: 'Öteki şube' }).expect(201)).body.id as string;
    const manager = as(app, (await k.kit.invite('Şube Müdürü', [{ branchId: k.branchId }], 'Tek Şubeli')).token, k.accountId);
    for (const [branch, status] of [[k.branchId, 200], [other, 403]] as const) {
      const root = '/pos/delivery/' + branch;
      await manager.get(root + '/app').expect(status);
      await manager.put(root + '/app').send({ hideImages: null }).expect(status);
      await manager.get(root + '/qr-menu/draft').expect(status);
      await manager.get(root + '/qr-menu/draft/preview').expect(status);
    }
    const view = (await k.api.post(`/pos/delivery/${other}/qr-menu/views`).send({ name: 'Öteki görünüm' }));
    if (view.status === 201) await k.api.get(url('/preview')).query({ view: view.body.id }).expect(403);
  });

  it('aynı anda gelen etiket ekleme ve ürün kaydı ürünü on etiketin üstüne çıkarmaz', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push((await k.api.post('/pos/item-tags').send({ businessId: k.businessId, name: 'Etiket ' + i }).expect(201)).body.id);
    await k.api.patch('/pos/menu/items/' + k.item).send({ tagIds: ids.slice(0, 8) }).expect(200);
    const all = await Promise.all([
      ...ids.slice(8).map((id) => k.api.post(`/pos/item-tags/${id}/items`).send({ add: [k.item] })),
      k.api.patch('/pos/menu/items/' + k.item).send({ tagIds: ids.slice(0, 10) }),
      k.api.patch('/pos/item-tags/' + ids[0]).send({ name: 'Etiket sıfır' }),
    ]);
    expect(all.map((r) => r.status).filter((s) => ![200, 400].includes(s))).toEqual([]);
    const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM pos_menu_item_tags WHERE account_id=$1 AND item_id=$2', [k.accountId, k.item]);
    expect(n).toBeLessThanOrEqual(10);
    // Arşivdeki etiketin yerine yenisi takılmışsa etiket geri açılınca sınır yine aşılmaz.
    await k.api.patch('/pos/menu/items/' + k.item).send({ tagIds: ids.slice(0, 10) }).expect(200);
    await k.api.patch('/pos/item-tags/' + ids[0]).send({ archived: true }).expect(200);
    await k.api.patch('/pos/menu/items/' + k.item).send({ tagIds: ids.slice(1, 11) }).expect(200);
    await k.api.patch('/pos/item-tags/' + ids[0]).send({ archived: false });
    expect((await k.find('QR'))!.tagIds.length).toBeLessThanOrEqual(10);
  });
});
