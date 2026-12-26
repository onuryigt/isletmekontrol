/** QR menü taslağı: yayımlanana kadar misafire görünmez, tek işlemde yayımlanır ve geri alınır. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { ContentKit, contentKit, SURFACES } from './qr-icerik-kit';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';
import { as } from './helpers';

jest.setTimeout(240_000);

describe('QR menü taslağı', () => {
  let app: INestApplication, db: Client, k: ContentKit, b: DeliveryKit, garson: string;
  const url = (path = '') => `/pos/delivery/${k.branchId}/qr-menu/draft${path}`;
  const read = async () => (await k.api.get(url()).expect(200)).body;
  const content = (products: object[], extra: object = {}) => {
    const { color, theme, wifi, social, reviews, logo, cover, showRequestPrice } = k.menu;
    return { color, theme, wifi, social, reviews, logo, cover, showRequestPrice, products, ...extra };
  };
  const save = async (revision: number | null, body: object, status = 200) => (await k.api.put(url()).send({ revision, content: body }).expect(status)).body;
  const publish = async (body: object, status = 200) => (await k.api.post(url('/publish')).send(body).expect(status)).body;
  const undo = async (body: object, status = 200) => (await k.api.post(url('/undo')).send(body).expect(status)).body;
  const tags = async () => Promise.all(SURFACES.map(async (s) => (await k.find(s))?.tag));

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await contentKit(app, db, 'Taslaklı işletme');
    b = await deliveryKit(app, 'Taslaksız işletme');
    garson = (await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Taslaksız Garson')).token;
    await k.save('/menu', { ...k.menu, products: [k.product({ tag: 'Eski' })] });
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('taslak misafirin, kioskun ve uygulamanın menüsünde görünmez; ön izlemede görünür', async () => {
    expect((await k.api.get(k.panel).expect(200)).body.acceptsMenuDraft).toBe(true);
    expect(await read()).toMatchObject({ draft: null, history: [], live: { color: k.menu.color } });
    const saved = await save(null, content([k.product({ tag: 'Yeni', channels: { QR: { name: 'Taslak adı' } } })], { color: '#112233', priceSource: 'BRANCH' }));
    expect(saved).toMatchObject({ revision: expect.any(Number), stale: false, changes: { fields: ['color', 'priceSource'], itemIds: [k.item] } });
    expect(await tags()).toEqual(['Eski', 'Eski', 'Eski']);
    expect((await k.page('QR')).style.color).toBe(k.menu.color);
    const shown = (await k.api.get(url('/preview')).expect(200)).body;
    expect(shown.style.color).toBe('#112233');
    expect(shown.ticketToken).toBeNull();
    expect(shown.items.find((i: { id: string }) => i.id === k.item)).toMatchObject({ tag: 'Yeni', name: 'Taslak adı' });
    expect((await k.api.get(url('/preview')).query({ channel: 'APP' }).expect(200)).body.items[0].name).toBe('Örnek ürün');
  });

  it('gizlenen ürün yayımlanana kadar siparişe açıktır; sonra menü ve sipariş birlikte değişir', async () => {
    const { draft } = await read();
    const next = await save(draft.revision, content([k.product({ hidden: true })]));
    expect((await k.send('QR', 'quote')).total).toBe(10000);
    const done = await publish({ revision: next.revision });
    expect(done.draft).toBeNull();
    expect(done.history).toEqual([expect.objectContaining({ status: 'PUBLISHED', canUndo: true, publishedByName: expect.any(String) })]);
    expect(await k.find('QR')).toBeUndefined();
    await k.send('KIOSK', 'quote', [k.a.line], 400);
    const back = await undo({ id: done.history[0].id });
    expect(back.history[0]).toMatchObject({ status: 'UNDONE', canUndo: false });
    expect(await tags()).toEqual(['Eski', 'Eski', 'Eski']);
    // Geri alınan içerik taslakta kalır, düzeltilip yeniden yayımlanır.
    expect(back.draft).toMatchObject({ stale: false, content: { products: [expect.objectContaining({ hidden: true })] } });
    expect(await k.audits('pos.qr_menu_published')).toHaveLength(1);
    expect(await k.audits('pos.qr_menu_unpublished')).toHaveLength(1);
    await k.api.delete(url()).expect(200);
    expect((await read()).draft).toBeNull();
  });

  it('yayımlama işletim anahtarlarını değiştirmez; bugünkü kayıt ucu hemen geçer', async () => {
    const { revision } = await save(null, content([k.product({ tag: 'Yeni' })]));
    await k.save('/menu', { ...k.menu, calls: true, requireName: true, products: [k.product({ tag: 'Eski' })] });
    expect((await read()).draft.stale).toBe(false);
    await publish({ revision });
    expect((await k.api.get(k.panel).expect(200)).body.qr).toMatchObject({ calls: true, requireName: true, published: true, orders: true });
    expect(await tags()).toEqual(['Yeni', 'Yeni', 'Yeni']);
  });

  it('taslak açıkken yayındaki içerik değişirse sormadan ezilmez; geri almada da', async () => {
    const { revision } = await save(null, content([k.product({ tag: 'Taslak' })]));
    await k.save('/menu', { ...k.menu, products: [k.product({ tag: 'Acil' })] });
    expect((await publish({ revision }, 409)).code).toBe('QR_MENU_CHANGED');
    expect((await k.find('QR'))?.tag).toBe('Acil');
    await publish({ revision, force: true });
    expect((await k.find('QR'))?.tag).toBe('Taslak');
    const { history } = await read();
    expect((await undo({ id: history[1].id }, 409)).code).toBe('QR_PUBLISH_NOT_LAST');
    await k.save('/menu', { ...k.menu, products: [k.product({ tag: 'Sonradan' })] });
    expect((await undo({ id: history[0].id }, 409)).code).toBe('QR_MENU_CHANGED');
    await undo({ id: history[0].id, force: true });
    expect((await k.find('QR'))?.tag).toBe('Acil');
    await k.api.delete(url()).expect(200);
  });

  it('eski sürümle kayıt ve yayın reddedilir; aynı anda gelen iki yayından biri geçer', async () => {
    const first = await Promise.all([1, 2].map(() => k.api.put(url()).send({ revision: null, content: content([k.product({ tag: 'Yarış' })]) })));
    expect(first.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await save(null, content([]), 409)).code).toBe('QR_DRAFT_CHANGED');
    const { revision } = first.find((r) => r.status === 200)!.body;
    const second = await save(revision, content([k.product({ tag: 'Yarış 2' })]));
    expect((await publish({ revision }, 409)).code).toBe('QR_DRAFT_CHANGED');
    const both = await Promise.all([1, 2].map(() => k.api.post(url('/publish')).send({ revision: second.revision })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    expect((await k.find('QR'))?.tag).toBe('Yarış 2');
  });

  it('göndermeyen ekran yeni ürün alanlarını silmez; geçersiz içerik taslağa girmez', async () => {
    const { revision } = await save(null, content([k.product({ prepMinutes: 12 })], { priceSource: 'BRANCH' }));
    const kept = await save(revision, content([k.product()]));
    expect(kept.content).toMatchObject({ priceSource: 'BRANCH', products: [{ prepMinutes: 12 }] });
    await save(kept.revision, content([k.product({ itemId: randomUUID() })]), 400);
    await save(kept.revision, content([], { logo: `/pos/images/${b.accountId}/${randomUUID()}.png` }), 400);
    await save(kept.revision, content([], { published: true }), 400);
    await save(kept.revision, { products: [] }, 400);
    await k.api.delete(url()).expect(200);
  });

  it('başka hesap ve yönetim yetkisi olmayan kişi taslağı göremez, yayımlayamaz', async () => {
    const waiter = as(app, garson, k.accountId);
    for (const [api, status] of [[b.api, 404], [waiter, 403]] as const) {
      await api.get(url()).expect(status);
      await api.get(url('/preview')).expect(status);
      await api.put(url()).send({ revision: null, content: content([]) }).expect(status);
      await api.delete(url()).expect(status);
      await api.post(url('/publish')).send({ revision: 1 }).expect(status);
      await api.post(url('/undo')).send({ id: randomUUID() }).expect(status);
    }
    await k.http().get(url('/preview')).expect(401);
  });
});
