/**
 * Numaratör görünümü uçtan uca: özel renkler (karşıtlık denetimi, null ile
 * temaya dönüş), ses türü, masa adı, sipariş türü rozetleri, paket şeridi;
 * TV ekranı görünümü tam alır; logo ucu kapalıyken ve logo yokken 204 döner,
 * geçersiz anahtarda 404.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';

import { kitchenApp, kitchenItems, kitchenSetup } from './pos6-kit';

jest.setTimeout(120_000);

describe('Numaratör görünümü', () => {
  let app: INestApplication;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  let key: string;
  let boardId: string;
  let burger: string;
  const pub = (path: string) => request(app.getHttpServer()).get(`/pos/board/${path}`);

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    db = k.db;
    S = await kitchenSetup(app, 'Görünümlü Kafe');
    burger = await S.item({ name: 'Burger', price: 25_000 });
    const sicak = await S.station('Sıcak', { isDefault: true });
    await S.kds('Sıcak ekran', sicak);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('görünüm alanları kaydedilir, listede ve TV ekranında döner', async () => {
    const created = (await S.admin().post('/pos/order-boards').send({
      branchId: S.A.branchId, name: 'Kasa TV',
      colors: { bg: '#0b1f3a', ink: '#ffffff', ready: '#ffb347' },
      soundKind: 'CHIME', showTables: true, deliveryMode: 'STRIP',
      badges: { placement: 'ALL', items: { TAKEAWAY: { label: 'Al-götür', color: '#123456' } } },
    }).expect(201)).body;
    key = created.key;
    boardId = created.board.id;
    expect(created.board).toMatchObject({
      colors: { bg: '#0B1F3A', ink: '#FFFFFF', ready: '#FFB347' }, soundKind: 'CHIME', showTables: true, showLogo: false, deliveryMode: 'STRIP',
      badges: { placement: 'ALL', items: { TAKEAWAY: { enabled: true, label: 'Al-götür', color: '#123456' }, DELIVERY: { label: 'Paket' } } },
    });
    const screen = (await pub(key).expect(200)).body;
    expect(screen.board).toMatchObject({ soundKind: 'CHIME', deliveryMode: 'STRIP', colors: { ready: '#FFB347' }, badges: { placement: 'ALL' } });
    expect(screen.columns).toMatchObject({ queued: [], preparing: [], ready: [], delivery: [] });
    const row = (await db.query(`SELECT sound_kind, delivery_mode, colors FROM pos_order_boards WHERE id = $1`, [boardId])).rows[0];
    expect(row).toMatchObject({ sound_kind: 'CHIME', delivery_mode: 'STRIP', colors: { bg: '#0B1F3A' } });
  });

  it('okunmayan renk ve geçersiz rozet 400; null tema renklerine döndürür; bilinmeyen ses türü 400', async () => {
    const patch = (body: object) => S.admin().patch(`/pos/order-boards/${boardId}`).send(body);
    expect((await patch({ colors: { bg: '#ffffff', ink: '#f5f5f5', ready: '#000000' } }).expect(400)).body.code).toBe('POS_BOARD_LOOK_INVALID');
    expect((await patch({ badges: { placement: 'TOP' } }).expect(400)).body.code).toBe('POS_BOARD_LOOK_INVALID');
    await patch({ soundKind: 'SIREN' }).expect(400);
    await patch({ deliveryMode: 'SOMEWHERE' }).expect(400);
    const reset = (await patch({ colors: null, badges: null }).expect(200)).body.board;
    expect(reset.colors).toBeNull();
    expect(reset.badges.placement).toBe('NONE');
    expect((await db.query(`SELECT colors, badges FROM pos_order_boards WHERE id = $1`, [boardId])).rows[0]).toEqual({ colors: null, badges: null });
  });

  it('paket şeridi kipinde gel-al siparişi Sırada sütununda kanalıyla görünür', async () => {
    const t = await S.ticket(S.W(), [burger]);
    const items = await kitchenItems(db, t.id);
    expect(items.length).toBeGreaterThan(0);
    const cols = (await pub(key).expect(200)).body.columns;
    const entry = [...cols.queued, ...cols.preparing].find((x: { number: string }) => x.number === String(t.number));
    expect(entry).toMatchObject({ channel: expect.any(String) });
    expect(cols.delivery).toEqual([]);
  });

  it('logo: kapalıyken ve işletmede logo yokken 204; geçersiz anahtar 404', async () => {
    await pub(`${key}/logo`).expect(204);
    await S.admin().patch(`/pos/order-boards/${boardId}`).send({ showLogo: true }).expect(200);
    await pub(`${key}/logo`).expect(204);
    expect((await pub('ipb_uydurma/logo').expect(404)).body.code).toBe('POS_BOARD_NOT_FOUND');
  });
});
