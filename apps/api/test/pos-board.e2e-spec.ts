/**
 * POS-6 numaratör uçtan uca: KDS önkoşulu (400 POS_BOARD_NEEDS_KDS), gizli
 * anahtar (bir kez döner, özeti saklanır), "Henüz bağlanmadı"; TV ekranı
 * oturumsuz; KDS "hazır" deyince numara 2 sn içinde Hazır'a geçer (canlı
 * akış), süre dolunca düşer; kapalı pano 404 POS_BOARD_INACTIVE, yenilenen
 * anahtar 404 POS_BOARD_NOT_FOUND; hızlı satışta mutfak kapalıysa uyarı.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';

import { kitchenApp, kitchenItems, kitchenSetup, openSse } from './pos6-kit';

jest.setTimeout(120_000);

describe('POS-6 numaratör', () => {
  let app: INestApplication;
  let port: number;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  const id: Record<string, string> = {};
  let key: string;
  let boardId: string;
  const pub = (k: string) => request(app.getHttpServer()).get(`/pos/board/${k}`);

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    port = k.port;
    db = k.db;
    S = await kitchenSetup(app, 'Numaratörlü Kafe');
    id.burger = await S.item({ name: 'Burger', price: 25_000 });
    id.sicak = await S.station('Sıcak', { isDefault: true });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('KDS ekranı olmadan numaratör açılmaz; açılınca anahtar bir kez döner, özeti saklanır', async () => {
    const body = { branchId: S.A.branchId, name: 'Ön ekran', readyMinutes: 1, theme: 'CONTRAST' };
    expect((await S.admin().post('/pos/order-boards').send(body).expect(400)).body.code).toBe('POS_BOARD_NEEDS_KDS');
    await S.kds('Sıcak ekran', id.sicak);
    await S.admin().post('/pos/order-boards').send({ ...body, readyMinutes: 121 }).expect(400);
    const created = (await S.admin().post('/pos/order-boards').send(body).expect(201)).body;
    key = created.key;
    boardId = created.board.id;
    expect(key).toMatch(/^ipb_/);
    expect(created).toMatchObject({ path: `/numarator/${key}`, warnings: [], board: { name: 'Ön ekran', theme: 'CONTRAST', readyMinutes: 1, connection: 'NEVER', connectionLabel: 'Henüz bağlanmadı' } });
    const row = (await db.query(`SELECT key_hash FROM pos_order_boards WHERE id = $1`, [boardId])).rows[0];
    expect(row.key_hash).not.toContain(key);
    const list = (await S.admin().get('/pos/order-boards').query({ branchId: S.A.branchId }).expect(200)).body;
    expect(list).toMatchObject({ hasKds: true, boards: [expect.objectContaining({ id: boardId, connection: 'NEVER' })] });
    expect(JSON.stringify(list)).not.toContain(key);
  });

  it('TV ekranı: sırada → hazır, KDS "hazır" deyince 2 sn içinde (canlı akış); süre dolunca düşer', async () => {
    const first = (await pub(key).expect(200)).body;
    expect(first).toMatchObject({ board: { name: 'Ön ekran', theme: 'CONTRAST', sound: true }, businessName: 'Numaratörlü Kafe', columns: { queued: [], preparing: [], ready: [] } });
    const s = await openSse(port, `/pos/board/${key}/stream`);
    try {
      expect(s.status).toBe(200);
      await s.waitFor((e) => e.event === 'board');
      const t = await S.ticket(S.W(), [id.burger]);
      const num = String(t.number);
      await s.waitFor((e) => e.event === 'board' && e.data.columns.queued.some((x: any) => x.number === num));
      const [item] = await kitchenItems(db, t.id);
      const at = Date.now();
      await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200);
      const ready = await s.waitFor((e) => e.event === 'board' && e.data.columns.ready.some((x: any) => x.number === num), 2_000);
      expect(Date.now() - at).toBeLessThan(2_000);
      expect(ready.data.columns.queued.some((x: any) => x.number === num)).toBe(false);
      // Son bağlantı güncellendi.
      expect((await S.admin().get('/pos/order-boards').query({ branchId: S.A.branchId }).expect(200)).body.boards[0].connection).toBe('ONLINE');
      // Hazır kalma süresi (1 dk) dolunca düşer.
      await db.query(`UPDATE pos_kitchen_items SET ready_at = (now() AT TIME ZONE 'UTC') - interval '2 minutes' WHERE id = $1`, [item.id]);
      expect((await pub(key).expect(200)).body.columns.ready.some((x: any) => x.number === num)).toBe(false);
    } finally {
      s.close();
    }
  });

  it('süre verilmeden açılan panoda hazır numara 9. dakikada durur, 10 dakika dolunca kalkar', async () => {
    const created = (await S.admin().post('/pos/order-boards').send({ branchId: S.A.branchId, name: 'Süresiz' }).expect(201)).body;
    expect(created.board.readyMinutes).toBe(10);
    const t = await S.ticket(S.W(), [id.burger]);
    const [item] = await kitchenItems(db, t.id);
    await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200);
    const shownAfter = async (min: number) => {
      await db.query(`UPDATE pos_kitchen_items SET ready_at = (now() AT TIME ZONE 'UTC') - $2::int * interval '1 minute' WHERE id = $1`, [item.id, min]);
      return (await pub(created.key).expect(200)).body.columns.ready.some((x: any) => x.number === String(t.number));
    };
    expect(await shownAfter(9)).toBe(true);
    expect(await shownAfter(11)).toBe(false);
    await S.admin().patch(`/pos/order-boards/${created.board.id}`).send({ archived: true }).expect(200);
  });

  it('kapalı pano 404 POS_BOARD_INACTIVE; anahtar yenilenince eski adres 404 POS_BOARD_NOT_FOUND; uyarı', async () => {
    await S.admin().patch(`/pos/order-boards/${boardId}`).send({ active: false }).expect(200);
    expect((await pub(key).expect(404)).body.code).toBe('POS_BOARD_INACTIVE');
    await S.admin().patch(`/pos/order-boards/${boardId}`).send({ active: true }).expect(200);
    const rotated = (await S.admin().post(`/pos/order-boards/${boardId}/rotate-key`).expect(200)).body;
    expect((await pub(key).expect(404)).body.code).toBe('POS_BOARD_NOT_FOUND');
    await pub(rotated.key).expect(200);
    await pub('ipb_uydurma').expect(404);
    await S.printSettings({ quickSaleKitchen: false });
    try {
      const upd = (await S.admin().patch(`/pos/order-boards/${boardId}`).send({ name: 'Kasa önü' }).expect(200)).body;
      expect(upd.warnings).toEqual([expect.objectContaining({ code: 'QUICK_SALE_KITCHEN_OFF' })]);
    } finally {
      await S.printSettings({ quickSaleKitchen: true });
    }
    await S.admin().patch(`/pos/order-boards/${boardId}`).send({ archived: true }).expect(200);
    expect((await pub(rotated.key).expect(404)).body.code).toBe('POS_BOARD_NOT_FOUND');
  });
});
