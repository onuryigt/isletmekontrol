/**
 * POS-3 geriye dönük (D3-11): çok süreçte canlı olaylar. İki ayrı olay
 * servisi örneği (iki API süreci gibi) ayrı PostgreSQL bağlantılarıyla
 * LISTEN/NOTIFY köprüsüne bağlanır:
 *  - bir süreçte yayınlanan olay iki sürecin dinleyicisine de bir kez ulaşır
 *    (kendi yayını iki kez teslim edilmez);
 *  - 8000 baytlık NOTIFY sınırını aşacak şube listesi parçalanır;
 *  - köprü bağlantısı koparsa yeniden bağlanır, kopukluk için "tazele"
 *    olayları verir ve sonra olaylar yine iki sürece ulaşır.
 * Ayrıca tam uygulama: terminal SSE akışı başka süreçteki yayını alır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { encodeForNotify, NOTIFY_MAX_BYTES, PosEvent, PosEventsService } from '../src/pos/events.service';
import { createTestApp, testEnv } from './helpers';

jest.setTimeout(120_000);

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('Beklenen olay gelmedi.');
    await new Promise((r) => setTimeout(r, 25));
  }
};
const settle = () => new Promise((r) => setTimeout(r, 300));

describe('POS canlı olay köprüsü (LISTEN/NOTIFY)', () => {
  let one: PosEventsService;
  let two: PosEventsService;
  let admin: Client;

  beforeAll(async () => {
    const url = testEnv().appUrl;
    one = new PosEventsService();
    two = new PosEventsService();
    one.configureBridge(url);
    two.configureBridge(url);
    one.onModuleInit();
    two.onModuleInit();
    await Promise.all([one.whenLive(), two.whenLive()]);
    admin = new Client({ connectionString: testEnv().ownerUrl });
    await admin.connect();
  });
  afterAll(async () => {
    await one?.onModuleDestroy();
    await two?.onModuleDestroy();
    await admin?.end();
  });

  it('aynı anda yayımlanan sipariş bildirimlerini sırasıyla ve bir kez iletir', async () => {
    const branch = randomUUID();
    const ticketId = randomUUID();
    const seen: number[] = [];
    const off = two.subscribe(branch, e => { if (e.type === 'ticket' && e.version !== undefined) seen.push(e.version); });
    try {
      const versions = Array.from({ length: 30 }, (_, i) => i + 1);
      for (const version of versions) one.publish(branch, { type: 'ticket', ticketId, tableId: null, version });
      await until(() => seen.length >= versions.length);
      await settle();
      expect(seen).toEqual(versions);
    } finally { off(); }
  });

  it('iki süreç ayrı bağlantıyla dinler; olay iki sürecin istemcisine de bir kez ulaşır', async () => {
    expect(one.bridge).toBe('live');
    expect(two.bridge).toBe('live');
    expect(one.bridgePid).not.toBe(two.bridgePid);
    const branch = randomUUID();
    const got1: PosEvent[] = [];
    const got2: PosEvent[] = [];
    const other: PosEvent[] = [];
    const off1 = one.subscribe(branch, (e) => got1.push(e));
    const off2 = two.subscribe(branch, (e) => got2.push(e));
    const offOther = two.subscribe(randomUUID(), (e) => other.push(e));
    const ticketId = randomUUID();
    one.publish(branch, { type: 'ticket', ticketId, tableId: null, version: 3 });
    // Yayınlayan süreçte hemen (eşzamanlı), öbüründe NOTIFY ile.
    expect(got1).toHaveLength(1);
    await until(() => got2.length === 1);
    await settle();
    expect(got1).toHaveLength(1); // kendi yayını NOTIFY'dan ikinci kez gelmez
    expect(got2).toHaveLength(1);
    expect(got2[0]).toMatchObject({ type: 'ticket', ticketId, version: 3 });
    expect(typeof got2[0].seq).toBe('number');
    expect(other).toHaveLength(0); // başka şubeye gitmez
    // Ters yön.
    two.publish(branch, { type: 'takeover', ticketId, terminalId: randomUUID(), byName: 'Selin', byTerminalName: 'Kasa 2' });
    await until(() => got1.length === 2);
    expect(got1[1]).toMatchObject({ type: 'takeover', byName: 'Selin', byTerminalName: 'Kasa 2' });
    await settle();
    expect(got2).toHaveLength(2);
    off1();
    off2();
    offOther();
  });

  it('çok şubeli olay 8000 bayt sınırını aşmadan parçalanır ve bütün şubelere ulaşır', async () => {
    const ids = Array.from({ length: 400 }, () => randomUUID());
    const parts = encodeForNotify(one.instanceId, ids, { type: 'menu' });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => Buffer.byteLength(p) <= NOTIFY_MAX_BYTES)).toBe(true);
    // Tek şubede bile sığmayan metin alanları düşer.
    const huge = encodeForNotify(one.instanceId, [ids[0]], { type: 'takeover', byName: 'x'.repeat(9000) });
    expect(huge).toHaveLength(1);
    expect(JSON.parse(huge[0]).e).toEqual({ type: 'takeover' });

    const seen = new Set<string>();
    const offs = ids.map((id) => two.subscribe(id, () => seen.add(id)));
    one.publish(ids, { type: 'settings' });
    await until(() => seen.size === ids.length);
    offs.forEach((f) => f());
  });

  it('köprü bağlantısı koparsa yeniden bağlanır, yerelde tazeleme olayları verir; sonra olaylar yine ulaşır', async () => {
    const branch = randomUUID();
    const got2: PosEvent[] = [];
    const off = two.subscribe(branch, (e) => got2.push(e));
    const pid = two.bridgePid;
    await admin.query('SELECT pg_terminate_backend($1)', [pid]);
    await until(() => two.bridge === 'connecting', 5_000).catch(() => undefined);
    await two.whenLive();
    expect(two.bridgePid).not.toBe(pid);
    // Kopukluk süresi için tazele: floor, menu, settings.
    await until(() => got2.length >= 3);
    expect(got2.slice(0, 3).map((e) => e.type)).toEqual(['floor', 'menu', 'settings']);
    got2.length = 0;
    one.publish(branch, { type: 'floor', tableId: null });
    await until(() => got2.length === 1);
    expect(got2[0].type).toBe('floor');
    off();
  });
});

describe('POS canlı olay köprüsü: iki uygulama örneği', () => {
  let a1: INestApplication;
  let a2: INestApplication;
  beforeAll(async () => {
    a1 = await createTestApp();
    a2 = await createTestApp();
    await Promise.all([a1.get(PosEventsService).whenLive(), a2.get(PosEventsService).whenLive()]);
  });
  afterAll(async () => {
    await a1?.close();
    await a2?.close();
  });

  it('bir uygulamada yayınlanan olay öbür uygulamanın dinleyicisine ulaşır', async () => {
    const e1 = a1.get(PosEventsService);
    const e2 = a2.get(PosEventsService);
    expect(e1.instanceId).not.toBe(e2.instanceId);
    const branch = randomUUID();
    const got: PosEvent[] = [];
    const off = e2.subscribe(branch, (e) => got.push(e));
    e1.publish(branch, { type: 'menu' });
    await until(() => got.length === 1);
    off();
  });
});
