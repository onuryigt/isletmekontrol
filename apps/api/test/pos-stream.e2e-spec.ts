/**
 * POS-3: canlı akış (SSE, `GET /pos/stream`) uçtan uca: gerçek HTTP
 * bağlantısıyla `hello`, başka terminaldeki adisyon değişikliğinde
 * `ticket` (sürüm sırasıyla), ayar değişince `settings`, tükendi
 * işaretlenince `menu`, yerleşim kaydında `floor`; devralmada `takeover`
 * yalnız kirayı kaybeden terminale. Oturumsuz akış 401; bağlantı kapanınca
 * dinleyici kalmaz; yeniden bağlanınca salon özeti güncel durumu verir.
 */
import { INestApplication } from '@nestjs/common';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';

import { PosEventsService } from '../src/pos/events.service';
import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

interface SseEvent {
  event: string;
  data: any;
  id?: string;
}

interface Stream {
  status: number;
  events: SseEvent[];
  body: string;
  waitFor(pred: (e: SseEvent) => boolean, ms?: number): Promise<SseEvent>;
  close(): void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('POS-3 canlı akış', () => {
  let app: INestApplication;
  let A: SignedUp;
  let port: number;
  let ali: Person;
  let selin: Person;
  let t1: { id: string; deviceToken: string };
  let t2: { id: string; deviceToken: string };
  let sAli1: string;
  let sSelin2: string;
  let cayId: string;
  let events: PosEventsService;
  const streams: Stream[] = [];
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const AliT1 = () => terminal(t1.deviceToken, sAli1);
  const SelinT2 = () => terminal(t2.deviceToken, sSelin2);

  /** Akışı açar ve olayları ayrıştırır (event/data/id blokları, boş satırla ayrılır). */
  function openStream(deviceToken: string, session?: string, streamPort = port): Promise<Stream> {
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = { Authorization: `Bearer ${deviceToken}`, Accept: 'text/event-stream' };
      if (session) headers['X-Pos-Session'] = session;
      const req = http.get({ host: '127.0.0.1', port: streamPort, path: '/pos/stream', headers, agent: false }, (res) => {
        const waiters: { pred: (e: SseEvent) => boolean; resolve: (e: SseEvent) => void }[] = [];
        let buf = '';
        const s: Stream = {
          status: res.statusCode ?? 0,
          events: [],
          body: '',
          waitFor(pred, ms = 2_000) {
            const hit = s.events.find(pred);
            if (hit) return Promise.resolve(hit);
            return new Promise((ok, fail) => {
              const w = { pred, resolve: (e: SseEvent) => (clearTimeout(timer), ok(e)) };
              const timer = setTimeout(() => {
                waiters.splice(waiters.indexOf(w), 1);
                fail(new Error(`Olay ${ms} ms içinde gelmedi; gelenler: ${JSON.stringify(s.events.map((e) => e.event))}`));
              }, ms);
              waiters.push(w);
            });
          },
          close() {
            req.destroy();
          },
        };
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          s.body += chunk;
          buf += chunk;
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const e: Partial<SseEvent> = {};
            for (const line of block.split('\n')) {
              const at = line.indexOf(':');
              if (at <= 0) continue;
              const k = line.slice(0, at);
              const v = line.slice(at + 1).replace(/^ /, '');
              if (k === 'event') e.event = v;
              else if (k === 'data') e.data = JSON.parse(v);
              else if (k === 'id') e.id = v;
            }
            if (!e.event) continue;
            s.events.push(e as SseEvent);
            for (const w of [...waiters]) if (w.pred(e as SseEvent)) (waiters.splice(waiters.indexOf(w), 1), w.resolve(e as SseEvent));
          }
        });
        res.on('error', () => undefined);
        streams.push(s);
        // Hata yanıtı: gövde bitince döner; akış: başlıklar gelince.
        if (s.status !== 200) res.on('end', () => resolve(s));
        else resolve(s);
      });
      req.on('error', (err) => ((err as NodeJS.ErrnoException).code === 'ECONNRESET' ? undefined : reject(err)));
    });
  }

  const waitListeners = async (n: number) => {
    for (let i = 0; i < 50 && events.listeners() !== n; i++) await sleep(20);
    return events.listeners();
  };

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    events = app.get(PosEventsService);
    A = await signup(app, 'Canlı Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    selin = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Selin Sorumlu');
    await api(A).put(`/pos/staff/${ali.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${selin.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    t1 = await pairedTerminal(A, A.branchId, 'Kasa 1');
    t2 = await pairedTerminal(A, A.branchId, 'Kasa 2');
    sAli1 = await login(t1.deviceToken, ali.membershipId, '1357');
    sSelin2 = await login(t2.deviceToken, selin.membershipId, '9753');
  });
  afterAll(async () => {
    for (const s of streams) s.close();
    await app?.close();
  });

  it('oturumsuz akış isteği 401; dinleyici eklenmez', async () => {
    const s = await openStream(t1.deviceToken);
    expect(s.status).toBe(401);
    const bad = await openStream('ipt_yok', sAli1);
    expect(bad.status).toBe(401);
    expect(events.listeners()).toBe(0);
  });

  it('ilk olay hello; başka terminaldeki adisyon açılışı ve komutları ticket olayı olarak sırayla gelir', async () => {
    const s1 = await openStream(t1.deviceToken, sAli1);
    expect(s1.status).toBe(200);
    const hello = await s1.waitFor(() => true);
    expect(hello).toMatchObject({ event: 'hello', data: { terminalId: t1.id, branchId: A.branchId, serverNow: expect.any(String) } });
    expect(s1.events[0].event).toBe('hello');
    expect(events.listeners(A.branchId)).toBe(1);

    let t = (await SelinT2().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(SelinT2(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    t = (await cmd(SelinT2(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    await s1.waitFor((e) => e.event === 'ticket' && e.data.ticketId === t.id && e.data.version === 3);
    const mine = s1.events.filter((e) => e.event === 'ticket' && e.data.ticketId === t.id);
    expect(mine.map((e) => e.data.version)).toEqual([1, 2, 3]);
    // Olay sırası (seq ve SSE id) artar.
    const seqs = mine.map((e) => e.data.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(mine.map((e) => Number(e.id))).toEqual(seqs);
    // Aynı clientOpId tekrarı olay üretmez.
    const op = randomUUID();
    t = (await SelinT2().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: op, version: t.version, type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 3 }).expect(200)).body.ticket;
    await SelinT2().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: op, version: t.version - 1, type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 3 }).expect(200);
    await s1.waitFor((e) => e.event === 'ticket' && e.data.version === 4);
    await sleep(200);
    expect(s1.events.filter((e) => e.event === 'ticket' && e.data.ticketId === t.id)).toHaveLength(4);
    s1.close();
  });

  it('ayar değişince settings, tükendi işaretlenince menu, yerleşim kaydında floor olayı', async () => {
    const s1 = await openStream(t1.deviceToken, sAli1);
    await s1.waitFor((e) => e.event === 'hello');
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: { multiTicket: true } }).expect(200);
    await s1.waitFor((e) => e.event === 'settings');
    await SelinT2().put('/pos/stock-outs').send({ menuItemId: cayId, out: true }).expect(200);
    await s1.waitFor((e) => e.event === 'menu');
    // Değişmeyen işaret (zaten tükendi) yeni olay üretmez.
    await SelinT2().put('/pos/stock-outs').send({ menuItemId: cayId, out: true }).expect(200);
    await SelinT2().put('/pos/stock-outs').send({ menuItemId: cayId, out: false }).expect(200);
    await s1.waitFor((e) => e.event === 'menu' && s1.events.filter((x) => x.event === 'menu').length === 2);
    await sleep(100);
    expect(s1.events.filter((e) => e.event === 'menu')).toHaveLength(2);
    const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
    await s1.waitFor((e) => e.event === 'floor');
    const n = s1.events.filter((e) => e.event === 'floor').length;
    await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    await s1.waitFor(() => s1.events.filter((e) => e.event === 'floor').length === n + 1);
    s1.close();
  });

  it('katalog yayımlanınca menu, yazdırma ayarı değişince settings olayı kasaya gelir', async () => {
    const s1 = await openStream(t1.deviceToken, sAli1);
    await s1.waitFor((e) => e.event === 'hello');
    await api(A).post('/pos/menu/publish').send({ businessId: A.businessId }).expect(201);
    await s1.waitFor((e) => e.event === 'menu');
    expect(s1.events.some((e) => e.event === 'settings')).toBe(false);
    await api(A).put('/pos/print-settings').send({ businessId: A.businessId, values: { printerMessages: false } }).expect(200);
    await s1.waitFor((e) => e.event === 'settings');
    s1.close();
  });

  it('devralmada takeover olayı yalnız kirayı kaybeden terminalin akışına gelir', async () => {
    const s1 = await openStream(t1.deviceToken, sAli1);
    const s2 = await openStream(t2.deviceToken, sSelin2);
    await Promise.all([s1.waitFor((e) => e.event === 'hello'), s2.waitFor((e) => e.event === 'hello')]);
    const t = (await AliT1().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await SelinT2().post(`/pos/tickets/${t.id}/lock`).send({ takeover: true }).expect(200);
    const tk = await s1.waitFor((e) => e.event === 'takeover');
    expect(tk.data).toMatchObject({ ticketId: t.id, terminalId: t1.id, byName: 'Selin Sorumlu', byTerminalName: 'Kasa 2', sameStaff: false });
    // Kilit değişimi iki terminale de ticket olayı olarak gelir; takeover yalnız birine.
    await s2.waitFor((e) => e.event === 'ticket' && e.data.ticketId === t.id && e.data.seq > tk.data.seq);
    await sleep(200);
    expect(s2.events.some((e) => e.event === 'takeover')).toBe(false);
    expect(s1.events.filter((e) => e.event === 'takeover')).toHaveLength(1);
    s1.close();
    s2.close();
  });

  it('bağlantı kapanınca dinleyici kalmaz; yeniden bağlanınca salon özeti güncel durumu verir', async () => {
    expect(await waitListeners(0)).toBe(0);
    const s1 = await openStream(t1.deviceToken, sAli1);
    await s1.waitFor((e) => e.event === 'hello');
    expect(events.listeners(A.branchId)).toBe(1);
    s1.close();
    expect(await waitListeners(0)).toBe(0);

    // Bağlantı yokken başka terminalde masaya adisyon açılır; olay kaçırılır.
    const plan = (await api(A).get('/pos/floor-plan').query({ branchId: A.branchId }).expect(200)).body;
    const masa = plan.areas[0].tables[0];
    const t = (await SelinT2().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: masa.id, guestCount: 2 }).expect(200)).body.ticket;

    const again = await openStream(t1.deviceToken, sAli1);
    const hello = await again.waitFor((e) => e.event === 'hello');
    expect(hello.data.terminalId).toBe(t1.id);
    // Kaçırılan olay yeniden gönderilmez; terminal tam özeti tazeler.
    expect(again.events.some((e) => e.event === 'ticket')).toBe(false);
    const floor = (await AliT1().get('/pos/floor').expect(200)).body;
    const table = floor.areas.flatMap((a: any) => a.tables).find((x: any) => x.id === masa.id);
    expect(table).toMatchObject({ state: 'WAITING', tickets: [{ id: t.id, guestCount: 2, waiterName: 'Selin Sorumlu' }] });
    again.close();
    expect(await waitListeners(0)).toBe(0);
  });

  it('D3-11: iki uygulamadaki SSE istemcilerine adisyon bir kez, onay yalnız hedef terminale gider', async () => {
    const second = await createTestApp();
    let local: Stream | undefined;
    let remote: Stream | undefined;
    try {
      await second.listen(0, '127.0.0.1');
      await Promise.all([events.whenLive(), second.get(PosEventsService).whenLive()]);
      local = await openStream(t1.deviceToken, sAli1);
      remote = await openStream(t2.deviceToken, sSelin2, (second.getHttpServer().address() as AddressInfo).port);
      await Promise.all([local.waitFor(e => e.event === 'hello'), remote.waitFor(e => e.event === 'hello')]);
      const requestId = randomUUID();
      events.publish(A.branchId, { type: 'approval', terminalId: t2.id, state: 'APPROVED', requestId });
      const ticket = (await AliT1().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      const hit = (e: SseEvent) => e.event === 'ticket' && e.data.ticketId === ticket.id;
      await Promise.all([local.waitFor(hit), remote.waitFor(hit)]);
      expect(local.events.filter(hit)).toHaveLength(1);
      expect(remote.events.filter(hit)).toHaveLength(1);
      expect(local.events.some(e => e.data.requestId === requestId)).toBe(false);
      expect(remote.events.filter(e => e.data.requestId === requestId)).toMatchObject([
        { event: 'approval', data: { terminalId: t2.id, state: 'APPROVED' } },
      ]);
    } finally {
      local?.close();
      remote?.close();
      await second.close();
    }
  });
});
