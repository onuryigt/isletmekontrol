/**
 * POS-6 mutfak ekranı (KDS) uçtan uca: cihaz anahtarı (401) ve rol (403
 * TERMINAL_ROLE); kalem durumunda iyimser eşzamanlılık (iki ekran aynı anda
 * "hazır": tek geçiş, öteki 200 değişmedi ya da 409 + güncel kalem); toplu
 * hazır, geri çağır; kopuklukta `since` imleciyle eşitleme (kopukken olan
 * değişiklikler gelir, hiçbiri kaybolmaz); canlı akış; garsonun "servis
 * edildi"si; hazırlama süresi raporu.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';
import { unzipSync } from 'fflate';

import { kitchenApp, kitchenItems, kitchenSetup, openSse } from './pos6-kit';

jest.setTimeout(120_000);

describe('POS-6 KDS', () => {
  let app: INestApplication;
  let port: number;
  let db: Client;
  let S: Awaited<ReturnType<typeof kitchenSetup>>;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    const k = await kitchenApp();
    app = k.app;
    port = k.port;
    db = k.db;
    S = await kitchenSetup(app, 'KDS Lokanta');
    id.kebap = await S.item({ name: 'Kebap', price: 30_000 });
    id.ayran = await S.item({ name: 'Ayran', price: 4_000 });
    id.sicak = await S.station('Sıcak', { isDefault: true, targetMinutes: 12, warnMinutes: 8 });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  const state = async (q: Record<string, unknown> = {}) => (await S.K().get('/pos/kds/state').query(q).expect(200)).body;

  it('yalnız eşlenmiş ve rolü "Mutfak ekranı" olan terminal: 401 / 403 TERMINAL_ROLE', async () => {
    await request(app.getHttpServer()).get('/pos/kds/state').expect(401);
    await request(app.getHttpServer()).get('/pos/kds/state').set('Authorization', 'Bearer ipt_yok').expect(401);
    const res = await S.kit.terminal(S.till.deviceToken).get('/pos/kds/state').expect(403);
    expect(res.body).toMatchObject({ code: 'TERMINAL_ROLE', role: 'CASHIER' });
    const ok = await state({ stationId: id.sicak });
    expect(ok).toMatchObject({ view: 'active', partial: false, station: { id: id.sicak, targetMinutes: 12, warnMinutes: 8 }, counters: { active: 0, done: 0 } });
    expect(typeof ok.cursor).toBe('number');
  });

  it('ekranın açık dilleri durumla gelir; işletme ayarı değişince izler', async () => {
    expect((await state()).languages[0]).toBe('tr');
    await S.admin().put('/pos/settings').send({ businessId: S.A.businessId, settings: { languages: ['de', 'tr'] } }).expect(200);
    expect((await state()).languages).toEqual(['de', 'tr']);
    await S.admin().put('/pos/settings').send({ businessId: S.A.businessId, settings: {} }).expect(200);
    expect((await state()).languages[0]).toBe('tr');
  });

  it('kart alanları ayrı ayrı gizlenir: işletme ayarı bütün ekranlara, cihaz ayarı o ekrana geçer', async () => {
    const fields = async () => (await state()).cardFields;
    const open = { waiter: true, channel: true, station: true };
    expect(await fields()).toEqual(open);
    const save = (settings: object) => S.admin().put('/pos/settings').send({ businessId: S.A.businessId, settings });
    await save({ kdsShowWaiter: 'hayır' }).expect(400);
    await save({ kdsShowWaiter: false, kdsShowStation: false }).expect(200);
    expect(await fields()).toEqual({ waiter: false, channel: true, station: false });
    const device = (settings: object | null) => S.admin().patch(`/pos/terminals/${S.kdsT.id}`).send({ settings }).expect(200);
    await device({ kdsShowStation: true, kdsShowChannel: false });
    expect(await fields()).toEqual({ waiter: false, channel: false, station: true });
    await device({});
    await save({ kdsShowWaiter: true, kdsShowStation: true }).expect(200);
    expect(await fields()).toEqual(open);
  });

  it('iki ekran aynı kalemi aynı anda "hazır" yapar: tek geçiş; eski sürümle farklı hedef 409 + güncel kalem', async () => {
    const t = await S.ticket(S.W(), [id.kebap]);
    const [item] = await kitchenItems(db, t.id);
    const post = () => S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version });
    const [a, b] = await Promise.all([post(), post()]);
    const results = [a, b].map((r) => [r.status, r.body.changed ?? r.body.code]);
    expect(results.filter(([s, c]) => s === 200 && c === true)).toHaveLength(1);
    for (const r of [a, b]) {
      if (r.status === 200) expect(r.body.item.status).toBe('READY');
      else expect(r.body).toMatchObject({ code: 'KDS_ITEM_CHANGED', item: { status: 'READY' } });
    }
    const [after] = await kitchenItems(db, t.id);
    expect([after.status, after.version]).toEqual(['READY', item.version + 1]);
    const stale = await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'PREPARING', version: item.version }).expect(409);
    expect(stale.body).toMatchObject({ code: 'KDS_ITEM_CHANGED', item: { status: 'READY', version: item.version + 1 } });
    // Sipariş bitti: etkin görünümden çıktı, tamamlananlarda.
    expect((await state()).orders.some((o: any) => o.ticketId === t.id)).toBe(false);
    expect((await state({ view: 'done' })).orders.some((o: any) => o.ticketId === t.id)).toBe(true);
  });

  it('kopuklukta eşitleme: since imleciyle kopukken açılan ve biten siparişler gelir, hiçbiri kaybolmaz', async () => {
    const t1 = await S.ticket(S.W(), [id.kebap, id.ayran]);
    const before = await state();
    const o1 = before.orders.find((o: any) => o.ticketId === t1.id);
    expect(o1.items.map((i: any) => i.name)).toEqual(['Kebap', 'Ayran']);
    // "Kopukken": yeni sipariş gelir, eski sipariş toplu hazır olur.
    const t2 = await S.ticket(S.W(), [id.ayran]);
    const bulk = (await S.K().post('/pos/kds/bulk').send({ orderId: o1.id, status: 'READY' }).expect(200)).body;
    expect(bulk.updated).toBe(2);
    const diff = await state({ since: before.cursor });
    expect(diff.partial).toBe(true);
    expect(diff.cursor).toBeGreaterThan(before.cursor);
    expect(diff.orders.map((o: any) => o.ticketId)).toContain(t2.id);
    expect(diff.removed).toContain(o1.id);
    // Geri çağır: hazır kalemler yeniden hazırlanıyor, sipariş etkin görünüme döner.
    const recall = (await S.K().post(`/pos/kds/orders/${o1.id}/recall`).expect(200)).body;
    expect(recall.order.items.map((i: any) => [i.status, i.recallCount])).toEqual([
      ['PREPARING', 1],
      ['PREPARING', 1],
    ]);
    const diff2 = await state({ since: diff.cursor });
    expect(diff2.orders.map((o: any) => o.id)).toContain(o1.id);
    expect((await S.K().post(`/pos/kds/orders/${o1.id}/recall`).expect(409)).body.code).toBe('KDS_NOTHING_TO_RECALL');
  });

  it('canlı akış: hello ve gönderimde kitchen olayı; garson hazırı "servis edildi" yapar; iptal bildirimi', async () => {
    const s = await openSse(port, '/pos/kds/stream', { Authorization: `Bearer ${S.kdsT.deviceToken}` });
    try {
      expect(s.status).toBe(200);
      await s.waitFor((e) => e.event === 'hello');
      let t = await S.ticket(S.M(), [id.kebap, id.ayran]);
      const ev = await s.waitFor((e) => e.event === 'kitchen' && e.data.ticketId === t.id);
      expect(ev.data.reason).toContain('SEND');
      t = await S.relock(S.M(), t.id);
      expect((await S.cmd(S.M(), t, { type: 'MARK_SERVED' }, 400)).code).toBe('POS_NOTHING_READY');
      const kebap = (await kitchenItems(db, t.id)).find((i) => i.name === 'Kebap')!;
      await S.K().post(`/pos/kds/items/${kebap.id}/status`).send({ status: 'READY', version: kebap.version }).expect(200);
      t = (await S.cmd(S.M(), t, { type: 'MARK_SERVED' })).ticket;
      expect((await kitchenItems(db, t.id)).find((i) => i.name === 'Kebap')!.status).toBe('SERVED');
      const ayranLine = t.lines.find((l: any) => l.menuItemId === id.ayran);
      await S.cmd(S.M(), t, { type: 'VOID_LINE', lineId: ayranLine.id, reason: 'Yanlış giriş' });
      await s.waitFor((e) => e.event === 'kitchen' && e.data.ticketId === t.id && e.data.reason.includes('VOID'));
      const notes = (await state()).notifications.filter((n: any) => n.ticketNumber === t.number);
      expect(notes).toEqual([expect.objectContaining({ kind: 'VOID', name: 'Ayran', note: 'İptal', reason: 'Yanlış giriş' })]);
    } finally {
      s.close();
    }
  });

  it('hazırlama süresi raporu: ürün ve istasyon başına ortalama, hedefi aşan sayısı', async () => {
    const t = await S.ticket(S.W(), [id.kebap]);
    const [item] = await kitchenItems(db, t.id);
    await db.query(`UPDATE pos_kitchen_items SET sent_at = (now() AT TIME ZONE 'UTC') - interval '20 minutes' WHERE id = $1`, [item.id]);
    await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200);
    const r = (await S.admin().get('/pos/kitchen/report').query({ branchId: S.A.branchId }).expect(200)).body;
    expect(r.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const kebap = r.products.find((p: any) => p.name === 'Kebap');
    expect(kebap.count).toBeGreaterThanOrEqual(2);
    expect(kebap.late).toBeGreaterThanOrEqual(1);
    expect(r.stations).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Sıcak', stationId: id.sicak, targetMinutes: 12 })]));
    expect(r.total.avgPrepSec).toBeGreaterThan(0);
  });

  it('gün seçilince şubenin iş günü okunur; Excel aynı dönemi taşır, 92 günü aşan dönem reddedilir', async () => {
    const t = await S.ticket(S.W(), [id.kebap]);
    const [item] = await kitchenItems(db, t.id);
    // İstanbul 11 Mart 01.30: kesim 04.00 iken 10 Mart'ın işidir.
    await db.query(`UPDATE pos_kitchen_items SET status = 'READY', sent_at = '2026-03-10T22:20:00Z', ready_at = '2026-03-10T22:30:00Z' WHERE id = $1`, [item.id]);
    const count = async (from: string, to = from) => (await S.admin().get('/pos/kitchen/report').query({ branchId: S.A.branchId, from, to }).expect(200)).body.total.count;
    const old = (await db.query('SELECT day_cutoff_hour FROM branches WHERE id = $1', [S.A.branchId])).rows[0].day_cutoff_hour;
    try {
      await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [S.A.branchId]);
      expect([await count('2026-03-10'), await count('2026-03-11')]).toEqual([1, 0]);
      await db.query('UPDATE branches SET day_cutoff_hour = 0 WHERE id = $1', [S.A.branchId]);
      expect([await count('2026-03-10'), await count('2026-03-11'), await count('2026-03-10', '2026-03-11')]).toEqual([0, 1, 1]);
    } finally {
      await db.query('UPDATE branches SET day_cutoff_hour = $2 WHERE id = $1', [S.A.branchId, old]);
    }
    const range = { branchId: S.A.branchId, from: '2026-03-09', to: '2026-03-12' };
    const file = await S.admin().get('/pos/kitchen/report/export').query({ ...range, format: 'xlsx' }).buffer(true).parse((res: any, done: any) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(200);
    const zip = unzipSync(new Uint8Array(file.body as Buffer));
    const sheets = [1, 2, 3].map((i) => Buffer.from(zip[`xl/worksheets/sheet${i}.xml`]).toString('utf8'));
    expect(sheets[0]).toContain('Kebap');
    expect(sheets[0]).toContain('600');
    expect(sheets[1]).toContain('Sıcak');
    expect(sheets[2]).toContain('Toplam');
    await S.admin().get('/pos/kitchen/report').query({ ...range, from: '2025-12-01' }).expect(400);
    await S.admin().get('/pos/waiter-calls/report').query({ ...range, from: '2025-12-01' }).expect(400);
    await S.admin().get('/pos/kitchen/report').query({ ...range, from: '2026-03-20' }).expect(400);
    await S.admin().get('/pos/kitchen/report/export').query({ branchId: S.A.branchId }).expect(400);
  });

  it('ürünün hazırlama süresi istasyonun süresinin yerine geçer: kart rengi ve rapor', async () => {
    // Aynı istasyonda (hedef 12, uyarı 8 dk) çabuk ve yavaş ürün.
    const salata = await S.item({ name: 'Salata', price: 8_000, prepMinutes: 6 });
    const guvec = await S.item({ name: 'Güveç', price: 40_000, prepMinutes: 30 });
    const aged = async (items: string[], minutes: number) => {
      const t = await S.ticket(S.W(), items);
      await db.query(`UPDATE pos_kitchen_items SET sent_at = (now() AT TIME ZONE 'UTC') - make_interval(mins => $2) WHERE ticket_id = $1`, [t.id, minutes]);
      return t;
    };
    const card = async (t: any) => (await state({ stationId: id.sicak })).orders.find((o: any) => o.ticketId === t.id);
    const slow = await aged([guvec], 15);
    expect(await card(slow)).toMatchObject({ urgency: 'OK', items: [{ name: 'Güveç', targetMinutes: 30, warnMinutes: 20, urgency: 'OK' }] });
    expect(await card(await aged([salata], 5))).toMatchObject({ urgency: 'WARN', items: [{ targetMinutes: 6, warnMinutes: 4 }] });
    // Kartın rengi en acil kalemindir; süresi olmayan ürün istasyonunkini kullanır.
    const mixed = await card(await aged([guvec, salata, id.kebap], 9));
    expect(mixed.urgency).toBe('LATE');
    expect(Object.fromEntries(mixed.items.map((i: any) => [i.name, i.urgency]))).toEqual({ Güveç: 'OK', Salata: 'LATE', Kebap: 'WARN' });
    expect(mixed.items.find((i: any) => i.name === 'Kebap')).toMatchObject({ targetMinutes: 12, warnMinutes: 8 });

    const [item] = await kitchenItems(db, slow.id);
    const done = (await S.K().post(`/pos/kds/items/${item.id}/status`).send({ status: 'READY', version: item.version }).expect(200)).body;
    expect(done.item.status).toBe('READY');
    const r = (await S.admin().get('/pos/kitchen/report').query({ branchId: S.A.branchId }).expect(200)).body;
    expect(r.products.find((p: any) => p.name === 'Güveç')).toMatchObject({ count: 1, late: 0, targetMinutes: 30 });
    expect(r.products.find((p: any) => p.name === 'Kebap').targetMinutes).toBeNull();
  });
});
