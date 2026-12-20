import { describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketLine } from '../../../../lib/pos';
import { memoryDb } from '../idb';
import { type NewOutboxEntry, Outbox, type OutboxEntry } from '../outbox';
import { type OpenBody, type ReplayCommandBody, type ReplayOp, type ReplayResult, SyncEngine, type SyncTransport } from '../sync';
import { fromHubTicket } from './adapt';
import { HUB_KEYS } from './channel';
import type { RelayTransport } from './client';
import { type HubAssignment, HubLink, relayable } from './link';
import type { CommandRequest, HubTicket } from './protocol';
import { answerState, idbRelayLog, type HubStateRecord } from './server';
import { memStore, uuid } from './testkit';

const SECRET = 'c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlY3JldA';
const DEVICE_KEY = 'ZGV2aWNlLWtleS1kZXZpY2Uta2V5LWRldmljZS1rZXk';
const SIG = 'A'.repeat(43);

/** clientOpId'yi iki uçta da tek kaydeden sahte bulut. */
function fakeCloud() {
  const tickets = new Map<string, Ticket>();
  const seen = new Map<string, { ticket: Ticket; addedLineIds?: string[] }>();
  const applied: string[] = [];
  const calls: string[] = [];
  const st = { hubError: null as null | { status: number; code: string }, hubWhole: null as null | Error };
  let n = 0;
  function run(op: ReplayOp): ReplayResult {
    const opId = op.body.clientOpId;
    const prev = seen.get(opId);
    if (prev) return { opId, status: 'duplicate', ticket: prev.ticket, ...(prev.addedLineIds ? { addedLineIds: prev.addedLineIds } : {}) };
    if (op.kind === 'OPEN') {
      const b = op.body as OpenBody;
      const t = { id: b.id!, number: ++n, version: 1, status: 'OPEN', lines: [], tableId: b.tableId ?? null } as unknown as Ticket;
      tickets.set(t.id, t);
      seen.set(opId, { ticket: t });
      applied.push(opId);
      return { opId, status: 'ok', ticket: t };
    }
    const b = op.body as ReplayCommandBody;
    const t = tickets.get(op.ticketId)!;
    if (b.version !== t.version) return { opId, status: 'error', error: { status: 409, code: 'TICKET_VERSION', message: 'sürüm', details: { ticket: t } } };
    const lines = [...t.lines];
    let added: string[] | undefined;
    if (b.type === 'ADD_ITEM') {
      const id = `L${lines.length + 1}`;
      lines.push({ id, menuItemId: b.menuItemId!, name: b.menuItemId!, quantity: b.quantity ?? 1, note: null } as TicketLine);
      added = [id];
    }
    const next = { ...t, version: t.version + 1, lines };
    tickets.set(t.id, next);
    seen.set(opId, { ticket: next, ...(added ? { addedLineIds: added } : {}) });
    applied.push(opId);
    return { opId, status: 'ok', ticket: next, ...(added ? { addedLineIds: added } : {}) };
  }
  const transport: SyncTransport = {
    open: async (body) => {
      calls.push('open');
      const r = run({ kind: 'OPEN', body });
      return { ticket: r.ticket!, duplicate: r.status === 'duplicate' };
    },
    command: async (id, body) => {
      calls.push('command');
      const r = run({ kind: 'COMMAND', ticketId: id, body });
      return { ticket: r.ticket!, duplicate: r.status === 'duplicate' };
    },
    replay: async (ops) => {
      calls.push(`replay ${ops.length}`);
      return { results: ops.map(run) };
    },
    hubReplay: async (ops) => {
      calls.push(`hub ${ops.length}`);
      if (st.hubWhole) throw st.hubWhole;
      for (const op of ops) expect(op.origin?.sig).toBe(SIG);
      if (st.hubError) return { results: ops.map((op) => ({ opId: op.body.clientOpId, status: 'error' as const, error: { ...st.hubError!, message: 'red' } })) };
      return { results: ops.map(run) };
    },
    getTicket: async (id) => tickets.get(id)!,
    takeover: async (id) => ({ ticket: tickets.get(id)! }),
    tableTicket: async () => null,
  };
  return { tickets, applied, calls, st, transport };
}

/** Kasa uygulamasının yazdıkları: kalp atışı ve kendi durum kaydı. */
function shellUp(store: ReturnType<typeof memStore>, at: number) {
  store.setItem('ik.pos.till', JSON.stringify({ at }));
  store.setItem(HUB_KEYS.shell, JSON.stringify({ v: 1, role: 'none', listening: false, port: null, linked: false, code: null, message: null, at }));
}

interface Device {
  store: ReturnType<typeof memStore>;
  outbox: Outbox;
  engine: SyncEngine;
  link: HubLink;
  flags: { offline: boolean };
  fetched: number;
}

function device(o: { role: 'hub' | 'client' | null; cloud: ReturnType<typeof fakeCloud>; clock: { t: number }; shell?: boolean; transport?: RelayTransport; assignment?: HubAssignment }): Device {
  const store = memStore();
  const db = memoryDb();
  const outbox = new Outbox(db);
  const flags = { offline: true };
  let temp = 0;
  const holder: { link?: HubLink } = {};
  const engine = new SyncEngine({
    outbox,
    transport: o.cloud.transport,
    tokenFor: () => 'pss_ayse',
    isOffline: () => flags.offline,
    canTakeover: () => true,
    onTicket: () => undefined,
    onEvent: () => undefined,
    newId: uuid,
    assignTempNumber: async () => ++temp,
    backoffBaseMs: 1,
    holdEntry: (e) => holder.link?.holds(e) ?? false,
  });
  const dev: Device = { store, outbox, engine, flags, fetched: 0, link: undefined as unknown as HubLink };
  if (o.shell !== false) shellUp(store, o.clock.t);
  const assignment: HubAssignment = o.assignment ?? {
    hub: o.role
      ? { role: o.role, terminalId: 'hub-1', name: 'Bar kasası', epoch: 3, addresses: ['192.168.1.20'], port: 47613, ...(o.role === 'hub' ? { secret: SECRET } : { deviceKey: DEVICE_KEY }) }
      : null,
  };
  dev.link = new HubLink({
    app: 'test',
    store,
    now: () => o.clock.t,
    sleep: async () => undefined,
    terminalId: () => (o.role === 'hub' ? 'hub-1' : 'kasa-2'),
    fetchAssignment: async () => {
      dev.fetched++;
      return assignment;
    },
    cloudReachable: () => !flags.offline,
    outbox,
    relayLog: idbRelayLog(db),
    enqueueRelayed: async (e) => {
      await engine.enqueue(e);
    },
    assignTempNumber: async () => ++temp,
    knownTicket: (id) => engine.knownTicket(id),
    knownTickets: () => engine.knownTickets(),
    localTicket: (e: OutboxEntry) => ({ id: e.ticketId, number: 0, status: 'OPEN', version: 0, lines: [], tableId: e.open?.tableId ?? null, tempNumber: e.open?.tempNumber }) as unknown as Ticket,
    itemName: () => undefined,
    reject: (seq, err) => engine.rejectFromHub(seq, err),
    kick: () => engine.kick(),
    newId: uuid,
    transport: o.transport,
  });
  holder.link = dev.link;
  return dev;
}

/** Kabuğun yerini tutar: imzayı ekler, ana kasanın kanalına bırakır, yanıtı okur. */
function shellTransport(hub: () => Device, clock: { t: number }, sent: CommandRequest[] = []): RelayTransport {
  return {
    async send(req) {
      const signed: CommandRequest = { ...req, entry: { ...req.entry, origin: { ...req.entry.origin, sig: SIG } } };
      sent.push(signed);
      const h = hub();
      h.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: req.requestId, path: '/v1/komut', device: 'kasa-2', body: signed, at: clock.t }]));
      await h.link.fast();
      const out = JSON.parse(h.store.getItem(HUB_KEYS.outbox) ?? '{}')[req.requestId];
      return out ? { kind: 'response', body: out.body, latencyMs: 5 } : { kind: 'timeout' };
    },
  };
}

/** Kabuğun yaptığı: bağlantı ve ana kasa yayını istemcinin kanalına. */
function feed(client: Device, hub: Device, clock: { t: number }, ok = true) {
  client.store.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: clock.t, ok, hubTerminalId: 'hub-1' }));
  const rec = JSON.parse(hub.store.getItem(HUB_KEYS.state) ?? 'null') as HubStateRecord | null;
  if (rec) client.store.setItem(HUB_KEYS.relayState, JSON.stringify(answerState(rec, {}, 'test')));
}

const entry = (over: Partial<NewOutboxEntry>): NewOutboxEntry => ({
  opId: uuid(), terminalId: 'kasa-2', ticketId: 't1', kind: 'COMMAND', membershipId: 'm-ayse', staffName: 'Ayşe', createdAt: '2026-12-20T10:00:00.000Z', offline: true, ...over,
});

async function pair() {
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const cloud = fakeCloud();
  const sent: CommandRequest[] = [];
  const hub = device({ role: 'hub', cloud, clock });
  const client = device({ role: 'client', cloud, clock, transport: shellTransport(() => hub, clock, sent) });
  await Promise.all([hub.outbox.ready, client.outbox.ready]);
  await hub.link.refresh();
  await client.link.refresh();
  await hub.link.fast();
  return { clock, cloud, hub, client, sent };
}

describe('yerel merkez bağlantısı', () => {
  it('kasa uygulaması yoksa hiçbir şey çalışmaz: rol sorulmaz, anahtar yazılmaz, kayıt tutulmaz', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const d = device({ role: 'client', cloud, clock, shell: false });
    await d.link.refresh();
    await d.link.slow();
    await d.link.fast();
    expect(d.fetched).toBe(0);
    expect(d.link.role).toBe('none');
    expect(d.link.snapshot().role).toBe('none');
    expect(d.store.m.size).toBe(0);
    expect(d.link.holds({ ...entry({ cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }), seq: 1, state: 'queued', attempts: 0 } as OutboxEntry)).toBe(false);
    expect(d.link.hubTickets()).toEqual([]);
    // Eski kasa (kalp atışı var, yerel merkez durum kaydı yok) de aynı.
    d.store.setItem('ik.pos.till', JSON.stringify({ at: clock.t }));
    await d.link.refresh();
    expect(d.fetched).toBe(0);
  });

  it('sır ve cihaz anahtarı yalnız kabuk anahtarına gider; durumda, kuyrukta ve görüntüde yoktur', async () => {
    const { hub, client, clock } = await pair();
    for (const d of [hub, client]) {
      const cfg = JSON.parse(d.store.getItem(HUB_KEYS.config)!);
      expect(cfg.v).toBe(1);
      expect(cfg.terminalId).toBe(d === hub ? 'hub-1' : 'kasa-2');
      expect(JSON.stringify(cfg.hub)).toContain(d === hub ? SECRET : DEVICE_KEY);
      // Kabuk okuyup siler.
      d.store.removeItem(HUB_KEYS.config);
    }
    await client.outbox.add(entry({ kind: 'OPEN', ticketId: 'x1', open: { id: 'x1' } }));
    feed(client, hub, clock);
    await client.link.slow();
    await hub.link.fast();
    const all = (d: Device) => JSON.stringify([d.link.snapshot(), d.outbox.entries(), [...d.store.m.values()], d.link]);
    for (const d of [hub, client]) {
      expect(all(d)).not.toContain(SECRET);
      expect(all(d)).not.toContain(DEVICE_KEY);
    }
    expect(client.link.snapshot()).toMatchObject({ role: 'client', hubName: 'Bar kasası' });
    // Kabuk almazsa anahtar bir süre sonra silinir.
    await client.link.refresh();
    clock.t += 31_000;
    await client.link.slow();
    expect(client.store.getItem(HUB_KEYS.config)).toBeNull();
  });

  it('yol seçimi: ana kasa ulaşılabilir ve bulutu yokken ana kasa; internet gidip gelince ve ana kasa düşünce geçer', async () => {
    const { hub, client, clock } = await pair();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('hub');
    expect(client.link.snapshot().light).toBe('green');

    // İnternet her iki kasada geldi, ana kasanın bekleyeni yok: bulut.
    hub.flags.offline = false;
    client.flags.offline = false;
    await hub.link.fast();
    clock.t += 1000;
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('cloud');

    // İnternet yine gitti (yalnız istemcide): ana kasa vekil olur.
    client.flags.offline = true;
    clock.t += 1000;
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('hub');

    // Ana kasa düştü: üç başarısız deneme kırmızı, kendi kuyruğu.
    for (let i = 0; i < 3; i++) {
      clock.t += 1000;
      feed(client, hub, clock, false);
      await client.link.slow();
    }
    expect(client.link.snapshot().light).toBe('red');
    expect(client.link.route).toBe('local');

    // Bağlantı yok ama internet geldi: bulut.
    client.flags.offline = false;
    await client.link.slow();
    expect(client.link.route).toBe('cloud');
  });

  it('ana kasa üzerinden gönderim; internet gelince istemcinin ikinci gönderimi tek kayıt olur', async () => {
    const { hub, client, clock, cloud, sent } = await pair();
    const open = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'tk1', open: { id: 'tk1', tableId: 'masa-3', tableName: 'Masa 3', areaName: 'Bahçe', tempNumber: 9 } }));
    const add = await client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte', quantity: 2 } }));
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('hub');

    // Ana kasaya giden açılış yalnız imzalanan alanları taşır.
    expect(sent[0].entry.open).toEqual({ id: 'tk1', tableId: 'masa-3' });
    expect(client.outbox.byOp(open.opId)?.relay).toMatchObject({ relayState: 'relayed', maybeRelayed: true });
    expect(client.outbox.byOp(add.opId)?.relay?.relayState).toBe('relayed');
    // Ana kasanın verdiği geçici numara.
    expect(client.outbox.byOp(open.opId)?.open?.tempNumber).toBe(1);
    expect(hub.outbox.entries().map((e) => [e.relayed, e.origin?.terminalId, e.origin?.sig])).toEqual([[true, 'kasa-2', SIG], [true, 'kasa-2', SIG]]);

    // Ana kasa yayını: istemcinin kendi kuyruğundaki işlemler yayından iki kez görünmez.
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.snapshot().tickets.map((t) => t.id)).toEqual(['tk1']);
    expect(client.link.hubTickets()).toEqual([]);

    // Kesik sürerken istemci kendisi göndermez.
    await client.engine.drain();
    expect(cloud.calls).toEqual([]);

    // İnternet geldi: ana kasa ayrı uçla gönderir.
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(cloud.calls).toEqual(['hub 2']);
    expect(hub.outbox.size).toBe(0);

    // İstemcide de geldi; ana kasa bekleyeni yok: yol bulut, kayıt aynı clientOpId ile gider.
    client.flags.offline = false;
    await hub.link.fast();
    clock.t += 1000;
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('cloud');
    await client.engine.drain();
    expect(cloud.calls).toEqual(['hub 2', 'replay 2']);
    expect(cloud.applied).toEqual([open.opId, add.opId]);
    expect(client.outbox.size).toBe(0);
  });

  it('ana kasa düşükken kayıt yanıt beklemede kalır (maybeRelayed) ve internet gelince kendisi gönderilir', async () => {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    const hubSide = await pair();
    const send = vi.fn(async () => ({ kind: 'timeout' as const }));
    const client = device({ role: 'client', cloud, clock, transport: { send } });
    await client.outbox.ready;
    await client.link.refresh();
    const op = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'tk2', open: { id: 'tk2' } }));
    feed(client, hubSide.hub, clock);
    // Yönlendirme ana kasaya; ilk denemeden sonra yol değişsin.
    let during: unknown;
    send.mockImplementationOnce(async () => {
      // Gönderimden ÖNCE kalıcı işaret.
      during = client.outbox.byOp(op.opId)?.relay;
      client.flags.offline = false;
      clock.t += 60_000;
      shellUp(client.store, clock.t);
      client.store.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: clock.t, ok: false }));
      await client.link.slow();
      return { kind: 'timeout' as const };
    });
    await client.link.slow();
    expect(client.link.route).toBe('cloud');
    expect(during).toMatchObject({ relayState: 'sending', maybeRelayed: true });
    await client.engine.drain();
    expect(cloud.applied).toEqual([op.opId]);
    expect(client.outbox.size).toBe(0);
  });

  it('aktarım ucunun işlem hataları görünür kayıt olur, sonsuz denenmez', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    const origin = { terminalId: 'kasa-2', deviceTime: '2026-12-20T10:00:00.000Z', sig: SIG };
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin, relayed: true });
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r2', open: { id: 'r2' } }), origin: { terminalId: 'kasa-2', deviceTime: origin.deviceTime }, relayed: true });
    cloud.st.hubError = { status: 403, code: 'HUB_SIG_INVALID' };
    hub.flags.offline = false;
    await hub.engine.drain();
    await hub.engine.drain();
    const [a, b] = hub.outbox.entries();
    expect(a.state).toBe('conflict');
    expect(a.lastError?.message).toMatch(/Başka kasadan gelen işlem \(Ayşe\) buluta aktarılamadı: imzası doğrulanamadı/);
    expect(a.conflict?.options).toEqual(['discard']);
    // İmzasız kayıt hiç gönderilmez.
    expect(b.state).toBe('conflict');
    expect(b.lastError?.code).toBe('HUB_ORIGIN_REQUIRED');
    expect(cloud.calls).toEqual(['hub 1']);
    expect(hub.link.snapshot().role).toBe('none');
  });

  it.each([
    ['HUB_ORIGIN_FOREIGN', /bu şubenin terminali değil/],
    ['HUB_STAFF_NOT_ALLOWED', /satış yetkisi yok/],
    ['HUB_ONLINE_ONLY', /aktarılamaz/],
  ])('%s kaydı kalıcı çakışma olur', async (code, text) => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin: { terminalId: 'kasa-2', deviceTime: 'x', sig: SIG }, relayed: true });
    cloud.st.hubError = { status: code === 'HUB_ONLINE_ONLY' ? 422 : 403, code };
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(hub.outbox.entries()[0]).toMatchObject({ state: 'conflict' });
    expect(hub.outbox.entries()[0].lastError?.message).toMatch(text);
  });

  it('bütün çağrı reddi (ana kasa değil) her kayıtta kayıt olur; ağ hatası yeniden denenir', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin: { terminalId: 'kasa-2', deviceTime: 'x', sig: SIG }, relayed: true });
    hub.flags.offline = false;
    cloud.st.hubWhole = new TypeError('Failed to fetch');
    await hub.engine.drain();
    expect(hub.outbox.entries()[0].state).toBe('queued');
    const { ApiError } = await import('../../../../api/client');
    cloud.st.hubWhole = new ApiError(403, 'Ana kasa değil.', 'HUB_NOT_HUB');
    await hub.outbox.update(hub.outbox.entries()[0].seq, { nextAt: 0 });
    await hub.engine.drain();
    expect(hub.outbox.entries()[0].state).toBe('conflict');
    expect(hub.outbox.entries()[0].lastError?.message).toMatch(/artık şubenin ana kasası değil/);
  });

  it('ana kasa reddi (masa dolu) istemcide görünür kayıt olur', async () => {
    const { hub, client, clock } = await pair();
    await hub.engine.enqueue(entry({ kind: 'OPEN', terminalId: 'hub-1', ticketId: 'own', open: { id: 'own', tableId: 'masa-1' } }));
    const mine = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'c1', open: { id: 'c1', tableId: 'masa-1' } }));
    const later = await client.engine.enqueue(entry({ ticketId: 'c1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.outbox.byOp(mine.opId)?.state).toBe('conflict');
    // Aynı adisyonun sonraki işlemi iletilmez.
    expect(client.outbox.byOp(later.opId)?.relay).toBeUndefined();
  });

  it('ödeme ana kasaya gitmez; ana kasa yolunda ödemeden önceki kayıtlar beklerken ödeme de bekler', async () => {
    const { hub, client, clock } = await pair();
    const pay = entry({ ticketId: 'p1', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 100 } });
    expect(relayable(pay)).toBe(false);
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'p1', open: { id: 'p1' } }));
    const p = await client.engine.enqueue(pay);
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.outbox.byOp(p.opId)?.relay).toBeUndefined();
    expect(hub.outbox.entries()).toHaveLength(1);
  });

  it('ana kasa: kendi adisyonları ve aktarılan işlemler yayına girer, cihaz ve bekleyen sayılır', async () => {
    const { hub, client, clock } = await pair();
    await hub.engine.enqueue(entry({ kind: 'OPEN', terminalId: 'hub-1', ticketId: 'h1', open: { id: 'h1', tempNumber: 4 } }));
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'c9', open: { id: 'c9' } }));
    feed(client, hub, clock);
    await client.link.slow();
    await hub.link.fast();
    const rec = JSON.parse(hub.store.getItem(HUB_KEYS.state)!) as HubStateRecord;
    expect(rec.tickets.map((t: HubTicket) => t.id).sort()).toEqual(['c9', 'h1']);
    expect(rec.hub).toMatchObject({ cloud: 'offline', pending: 1 });
    expect(hub.link.snapshot()).toMatchObject({ role: 'hub', devices: 1, pending: 1, conflicts: 0 });
  });

  it('yayın istemcinin bekleyen değişikliğini ezmez: kendi geçici kalemleri ve açılışları yayından alınmaz', () => {
    const h: HubTicket = {
      id: 't7', tableId: 'masa-2', label: 'Masa 2', version: 3, total: 300, lockedBy: null,
      lines: [
        { id: 'L1', name: 'Çay', quantity: 2, note: null, sent: true, total: 100 },
        { id: 'tmp-11111111-1111-4111-8111-111111111111', name: 'Latte', quantity: 1, note: null, total: 200 },
        { id: 'tmp-22222222-2222-4222-8222-222222222222', name: 'Su', quantity: 1, note: null, total: 0 },
      ],
    };
    const t = fromHubTicket(h, new Set(['11111111-1111-4111-8111-111111111111']));
    expect(t.lines.map((l) => l.id)).toEqual(['L1', 'tmp-22222222-2222-4222-8222-222222222222']);
    expect(t).toMatchObject({ id: 't7', localOnly: true, tableId: 'masa-2', status: 'OPEN' });
    expect(t.lines[0]).toMatchObject({ sent: true, total: 100, unitPrice: 50 });
  });
});

describe('kasa uygulaması sözleşmesi', () => {
  it('ana kasa olunca yeni boot ile durumu hemen yazar; kasanın sorun kodu göstergeye geçer', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.link.refresh();
    const first = JSON.parse(hub.store.getItem(HUB_KEYS.state)!) as HubStateRecord;
    expect(first.boot).toBeTruthy();
    const cfg = JSON.parse(hub.store.getItem(HUB_KEYS.config)!);
    expect(Object.keys(cfg).sort()).toEqual(['at', 'hub', 'terminalId', 'v']);
    hub.store.setItem(HUB_KEYS.shell, JSON.stringify({ v: 1, role: 'hub', listening: false, port: null, linked: false, code: 'HUB_PORT_BUSY', message: 'Kapı kullanımda.', at: clock.t }));
    await hub.link.slow();
    expect(hub.link.snapshot()).toMatchObject({ role: 'hub', shellCode: 'HUB_PORT_BUSY', shellMessage: 'Kapı kullanımda.' });
  });

  it('ik-hub olayıyla gelen istek beklemeden yanıtlanır', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.link.refresh();
    const real = globalThis.localStorage;
    hub.link.start();
    try {
      hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: 'r1', path: '/v1/merhaba', device: 'kasa-2', body: {}, at: clock.t }]));
      window.dispatchEvent(new Event('ik-hub'));
      await vi.waitFor(() => expect(JSON.parse(hub.store.getItem(HUB_KEYS.outbox) ?? '{}').r1?.status).toBe(200));
      expect(hub.link.snapshot().devices).toBe(1);
    } finally {
      hub.link.stop();
      expect(globalThis.localStorage).toBe(real);
    }
  });
});
