import { describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketLine } from '../../../../lib/pos';
import { applyOptimistic } from '../../ticketModel';
import * as renderer from '../../../../lib/printRender/receipt-render';
import { defaultBlocks } from '../../../../lib/printRender/receipt-blocks';
import { memoryDb } from '../idb';
import { type PrintKit, saveKit, toLocalLines } from '../localPrint';
import type { TillJob, TillResult } from '../tillPrint';
import { type NewOutboxEntry, Outbox, type OutboxEntry } from '../outbox';
import { type OpenBody, type ReplayCommandBody, type ReplayOp, type ReplayResult, PAY_RACE_MAX_ATTEMPTS, SyncEngine, type SyncTransport } from '../sync';
import { quoteMoney } from '../moneyAccess';
import { isMoneyType } from '../moneyOps';
import { fromHubTicket, hubView } from './adapt';
import { HUB_KEYS } from './channel';
import { type RelayTransport, toHubEntry } from './client';
import { type HubAssignment, HUB_PRINT_UNSURE_MS, HubLink, type HubLinkDeps, relayable } from './link';
import { type CommandRequest, HUB_LIMITS, type HubTicket } from './protocol';
import { answerState, idbRelayLog, type HubStateRecord, payStale } from './server';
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
  const st = {
    hubError: null as null | { status: number; code: string },
    hubWhole: null as null | Error,
    /** Sıkı doğrulama: kabuğun imzaladığı gövde (opId → adisyon + komut). Bulut gibi geri çevirip karşılaştırır. */
    signed: null as null | Map<string, { ticketId: string; cmd?: unknown }>,
    origins: [] as unknown[],
    /** Ana kasanın aktardığı gövdeler (zarf alanları dahil). */
    bodies: [] as (ReplayOp['body'])[],
    /** Kabuğun imzaladığı istekler (ana kasa hemen eşitlerse imza anında okunur). */
    sent: null as null | { entry: { opId: string; ticketId: string; cmd?: unknown } }[],
  };
  const ENVELOPE = ['clientOpId', 'version', 'offline', 'clientAt', 'localPrinted', 'tempNumber'];
  const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));
  /** hub.sign.ts `restoreTmp` gibi: her eşleme doğrulanır, eşleşen dize her derinlikte geri çevrilir. */
  function verify(op: ReplayOp): boolean {
    const fromShell = st.sent?.find((r) => r.entry.opId === op.body.clientOpId)?.entry;
    const want = st.signed?.get(op.body.clientOpId) ?? (fromShell ? { ticketId: fromShell.ticketId, cmd: fromShell.cmd } : undefined);
    if (!want) return false;
    if (op.kind === 'OPEN') return want.ticketId === op.body.id;
    if (want.ticketId !== op.ticketId) return false;
    const pairs = op.origin?.lines ?? [];
    const t = tickets.get(op.ticketId);
    for (const p of pairs) {
      const owner = p.tmp.replace(/^tmp-/, '').slice(0, 36);
      if (!applied.includes(owner) || !t?.lines.some((l) => l.id === p.id)) return false;
    }
    const back = (v: unknown): unknown => (typeof v === 'string' ? pairs.find((p) => p.id === v)?.tmp ?? v : Array.isArray(v) ? v.map(back) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, back(x)])) : v);
    const body = Object.fromEntries(Object.entries(op.body).filter(([k]) => !ENVELOPE.includes(k)));
    return canon(back(body)) === canon(want.cmd);
  }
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
    if (!t) return { opId, status: 'error', error: { status: 404, code: 'TICKET_NOT_FOUND', message: 'yok' } };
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
      st.origins.push(...ops.map((op) => op.origin));
      st.bodies.push(...ops.map((op) => op.body));
      if (st.signed) {
        return { results: ops.map((op) => (verify(op) ? run(op) : { opId: op.body.clientOpId, status: 'error' as const, error: { status: 403, code: 'HUB_SIG_INVALID', message: 'imza' } })) };
      }
      if (st.hubError) return { results: ops.map((op) => ({ opId: op.body.clientOpId, status: 'error' as const, error: { ...st.hubError!, message: 'red' } })) };
      return { results: ops.map(run) };
    },
    getTicket: async (id) => {
      calls.push('get');
      return tickets.get(id)!;
    },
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

interface DeviceOpts {
  moves?: boolean;
  /** Yeniden denemenin bekleme tabanı (ms); denemeler tek tek sayılacaksa uzun verilir. */
  backoffBaseMs?: number;
  role: 'hub' | 'client' | null;
  cloud: ReturnType<typeof fakeCloud>;
  clock: { t: number };
  /** Verilirse bekleme süresi de bu saatle ölçülür; yavaş makinede deneme sayısı değişmez. */
  engineClock?: { t: number };
  shell?: boolean;
  transport?: RelayTransport;
  assignment?: HubAssignment;
  /** Personel jetonu (kilit ekranı: yok). */
  token?: string | null;
  /** Sayfa yenileme benzetimi: aynı veritabanı ve kalıcı kalem eşlemesi. */
  db?: ReturnType<typeof memoryDb>;
  aliasStore?: { pairs: [string, string][] };
  store?: ReturnType<typeof memStore>;
  /** Mutfak fişi: kasa uygulamasıyla basım, yanıt beklemesi, cihaz adı, bildirim. */
  menu?: HubLinkDeps['menu'];
  printTill?: HubLinkDeps['printTill'];
  printWait?: HubLinkDeps['printWait'];
  terminalName?: string;
  paymentCurrency?: string;
  notify?: HubLinkDeps['notify'];
  /** Verilirse bağlantının beklemeleri testin elindedir. */
  sleep?: HubLinkDeps['sleep'];
}

function device(o: DeviceOpts): Device {
  const store = o.store ?? memStore();
  const db = o.db ?? memoryDb();
  const outbox = new Outbox(db);
  const tok = o.token === undefined ? 'pss_ayse' : o.token;
  const aliases = o.aliasStore;
  const flags = { offline: true };
  let temp = 0;
  const holder: { link?: HubLink } = {};
  const engine = new SyncEngine({
    outbox,
    transport: o.cloud.transport,
    tokenFor: () => tok,
    anyToken: () => tok,
    ...(aliases ? { aliasStore: { load: async () => aliases.pairs, save: async (p: [string, string][]) => { aliases.pairs = p; } } } : {}),
    isOffline: () => flags.offline,
    canTakeover: () => true,
    onTicket: () => undefined,
    onEvent: () => undefined,
    newId: uuid,
    assignTempNumber: async () => ++temp,
    backoffBaseMs: o.backoffBaseMs ?? 1,
    ...(o.engineClock ? { now: () => o.engineClock!.t } : {}),
    holdEntry: (e) => holder.link?.holds(e) ?? false,
    isHub: () => holder.link?.role === 'hub',
  });
  const dev: Device = { store, outbox, engine, flags, fetched: 0, link: undefined as unknown as HubLink };
  if (o.shell !== false && !o.store) shellUp(store, o.clock.t);
  const assignment: HubAssignment = o.assignment ?? {
    hub: o.role
      ? { role: o.role, terminalId: 'hub-1', name: 'Bar kasası', epoch: 3, addresses: ['192.168.1.20'], port: 47613, ...(o.role === 'hub' ? { secret: SECRET } : { deviceKey: DEVICE_KEY }) }
      : null,
  };
  dev.link = new HubLink({
    app: 'test',
    store,
    now: () => o.clock.t,
    sleep: o.sleep ?? (async () => undefined),
    terminalId: () => (o.role === 'hub' ? 'hub-1' : 'kasa-2'),
    fetchAssignment: async () => {
      dev.fetched++;
      return assignment;
    },
    cloudReachable: () => !flags.offline,
    outbox,
    relayLog: idbRelayLog(db),
    enqueueRelayed: async (e) => {
      await engine.enqueue(e.cmd?.type === 'PAY' && o.paymentCurrency ? { ...e, paymentCurrency: o.paymentCurrency } : e);
    },
    assignTempNumber: async () => ++temp,
    moveTable: o.moves ? () => ({ multiTicket: false }) : undefined,
    locate: id => id === 'B' ? { areaId: 'a', tableName: 'Teras 2', areaName: 'Teras' } : null,
    knownTicket: (id) => engine.knownTicket(id),
    knownTickets: () => engine.knownTickets(),
    localTicket: (e: OutboxEntry) => ({ id: e.ticketId, number: 0, status: 'OPEN', version: 0, lines: [], tableId: e.open?.tableId ?? null, tempNumber: e.open?.tempNumber }) as unknown as Ticket,
    menu: o.menu,
    itemName: () => undefined,
    lineAlias: (tmp) => (engine.alias(tmp) === tmp ? undefined : engine.alias(tmp)),
    reject: (seq, err) => engine.rejectFromHub(seq, err),
    kick: () => engine.kick(),
    newId: uuid,
    transport: o.transport,
    printTill: o.printTill,
    printWait: o.printWait,
    terminalName: o.terminalName ? () => o.terminalName : undefined,
    notify: o.notify,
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

async function pair(moves = false) {
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const cloud = fakeCloud();
  const sent: CommandRequest[] = [];
  const hub = device({ role: 'hub', cloud, clock, moves });
  const client = device({ role: 'client', cloud, clock, transport: shellTransport(() => hub, clock, sent) });
  await Promise.all([hub.outbox.ready, client.outbox.ready]);
  await hub.link.refresh();
  await client.link.refresh();
  await hub.link.fast();
  return { clock, cloud, hub, client, sent };
}

describe('yerel merkez bağlantısı', () => {
  it('ana kasa yerelde taşır, eski masayı serbest bırakır ve hedefi ikinci kasaya yayınlar', async () => {
    const { hub, client, clock } = await pair();
    const draft = entry({ terminalId: 'hub-1', kind: 'OPEN', open: { id: 't1', tableId: 'A' } });
    await hub.link.localTable(draft, false, () => hub.engine.enqueue(draft));
    const move = entry({ terminalId: 'hub-1', cmd: { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' } });
    await hub.link.localTable(move, false, () => hub.engine.enqueue(move));
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.snapshot().tickets).toMatchObject([{ id: 't1', tableId: 'B', label: 'Teras 2' }]);
    const open = (tableId: string) => {
      const next = entry({ terminalId: 'hub-1', ticketId: 't2', kind: 'OPEN', open: { id: 't2', tableId } });
      return hub.link.localTable(next, false, () => hub.engine.enqueue(next));
    };
    await expect(open('B')).rejects.toMatchObject({ code: 'TABLE_OCCUPIED' });
    await open('A');
    expect(hub.link.view('t2')?.ticket.tableId).toBe('A');
  });

  it('plan değişince eski yetkiyle taşımaz, kilit ekranında aktarım desteği kalkar', async () => {
    const { hub, client, clock } = await pair();
    const update = async () => {
      await hub.link.fast();
      feed(client, hub, clock);
      await client.link.slow();
    };
    const old = hub.link.bindTableMoves(() => ({ multiTicket: false }));
    await update();
    expect(client.link.snapshot().moveTable).toBe(true);
    const clear = hub.link.bindTableMoves(() => null);
    old();
    await client.engine.enqueue(entry({ kind: 'OPEN', open: { id: 't1', tableId: 'A' } }));
    const move = await client.engine.enqueue(entry({ cmd: { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' } }));
    await update();
    expect(hub.link.view('t1')?.ticket.tableId).toBe('A');
    expect(client.outbox.byOp(move.opId)).toBeUndefined();
    expect(client.link.movePending('t1')).toBe(false);
    clear();
    await update();
    expect(client.link.snapshot().moveTable).toBeUndefined();
  });

  it('taşıma desteği bildirmeyen ana kasaya taşıma ve aynı hesabın nakdi gitmez, başka masa devam eder', async () => {
    const { hub, client, clock, sent } = await pair();
    const move = await client.engine.enqueue(entry({ cmd: { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' } }));
    const pay = await client.engine.enqueue(entry({ cmd: { type: 'PAY', amount: 500, paymentMethodId: 'cash' } }));
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 't2', open: { id: 't2', tableId: 'C' } }));
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.snapshot().moveTable).toBeUndefined();
    expect(sent.map(x => x.entry.ticketId)).toEqual(['t2']);
    expect(client.outbox.byOp(move.opId)?.state).toBe('queued');
    expect(client.outbox.byOp(pay.opId)?.state).toBe('queued');
  });

  it('ikinci kasanın garson değişikliği ana kasada yayınlanır', async () => {
    const { hub, client, clock, sent } = await pair();
    await client.engine.enqueue(entry({ kind: 'OPEN', open: { id: 't1', tableId: 'A' } }));
    const assign = await client.engine.enqueue(entry({ cmd: { type: 'SET_WAITER', membershipId: 'm-yeni' }, waiterName: 'Yeni Garson' }));
    feed(client, hub, clock);
    await client.link.slow();
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.snapshot().setWaiter).toBe(true);
    expect(sent.map(x => x.entry.opId)).toContain(assign.opId);
    expect(hub.link.view('t1')?.ticket.ownerMembershipId).toBe('m-yeni');
    expect(hub.outbox.byOp(assign.opId)).toMatchObject({ relayed: true, waiterName: 'Yeni Garson' });
  });

  it('işlemi tanımayan ana kasaya garson değişikliği ve aynı hesabın nakdi gitmez, başka masa sürer', async () => {
    const { hub, client, clock, sent } = await pair();
    const assign = await client.engine.enqueue(entry({ cmd: { type: 'SET_WAITER', membershipId: 'm-yeni' }, waiterName: 'Yeni Garson' }));
    const pay = await client.engine.enqueue(entry({ cmd: { type: 'PAY', amount: 500, paymentMethodId: 'cash' } }));
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 't2', open: { id: 't2', tableId: 'C' } }));
    feed(client, hub, clock);
    client.store.setItem(HUB_KEYS.relayState, client.store.getItem(HUB_KEYS.relayState)!.replaceAll('"setWaiter":true,', ''));
    await client.link.slow();
    expect(client.link.snapshot().setWaiter).toBeUndefined();
    expect(sent.map(x => x.entry.ticketId)).toEqual(['t2']);
    expect([assign, pay].map(e => client.outbox.byOp(e.opId)?.state)).toEqual(['queued', 'queued']);
  });

  it('masayı taşıyan kasaya ana kasa yeni konumu geri yayınlar', async () => {
    const { hub, client, clock } = await pair(true);
    await client.engine.enqueue(entry({ kind: 'OPEN', open: { id: 't1', tableId: 'A' } }));
    await client.engine.enqueue(entry({ cmd: { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' } }));
    expect(client.link.movePending('t1')).toBe(true);
    expect(client.link.movePending('t2')).toBe(false);
    feed(client, hub, clock);
    await client.link.slow();
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.movePending('t1')).toBe(false);
    expect(client.link.snapshot().moveTable).toBe(true);
    expect(hub.link.view('t1')?.ticket).toMatchObject({ tableId: 'B', label: 'Teras 2' });
    expect(client.link.snapshot().tickets).toMatchObject([{ id: 't1', tableId: 'B', label: 'Teras 2' }]);
  });

  it('ana kasa kapalıyken hiç açmadığı hesaptaki kuyruk ödemesi yalnız o hesabı durdurur', async () => {
    const { clock, client, hub } = await pair();
    const payment = entry({ ticketId: 'risk', cmd: { type: 'PAY', amount: 100, paymentMethodId: 'cash' } });
    await hub.outbox.add({ ...payment, relayed: true, origin: { terminalId: 'kasa-3', deviceTime: 'x', sig: SIG } });
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.mirror.get('risk')).toBeUndefined();
    expect(client.link.route).toBe('hub');
    client.flags.offline = false;
    clock.t += 120_000;
    shellUp(client.store, clock.t);
    await client.link.slow();
    expect(client.link.route).toBe('cloud');
    expect(client.link.directCard).toBe(true);
    expect(client.link.unsettledTicket({ id: 'other' })).toBe(false);
    expect(client.link.unsettledTicket({ id: 'risk' })).toBe(true);
    expect(client.link.unsettledTicket({ id: 'risk', appliedOps: [payment.opId] })).toBe(false);
  });

  it('ilk yayın beklenir, yalnız çevrimiçi ve ana kasa erişilemezken doğrudan kart yolu açılır', async () => {
    const { clock, client, hub } = await pair();
    client.flags.offline = false;
    await client.link.slow();
    expect(client.link.route).toBe('cloud');
    expect(client.link.directCard).toBe(false);
    clock.t += 3_000;
    await client.link.slow();
    expect(client.link.snapshot().directCard).toBe(true);
    client.flags.offline = true;
    await client.link.slow();
    expect(client.link.directCard).toBe(false);
    client.flags.offline = false;
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.directCard).toBe(false);
  });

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
    ['HUB_STAFF_NOT_ALLOWED', /internet varken PIN ile giriş kaydı yok/],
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

  it('bütün çağrı reddi (ana kasa değişti) silinmez, çakışma olmaz: görünür bekler ve aralıklı yeniden denenir; ağ hatası yeniden denenir', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.link.refresh();
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin: { terminalId: 'kasa-2', deviceTime: 'x', sig: SIG }, relayed: true });
    hub.flags.offline = false;
    cloud.st.hubWhole = new TypeError('Failed to fetch');
    await hub.engine.drain();
    expect(hub.outbox.entries()[0].state).toBe('queued');
    const { ApiError } = await import('../../../../api/client');
    for (const code of ['HUB_NOT_HUB', 'HUB_EPOCH']) {
      cloud.st.hubWhole = new ApiError(403, 'Ana kasa değil.', code);
      await hub.outbox.update(hub.outbox.entries()[0].seq, { nextAt: 0 });
      const before = Date.now();
      await hub.engine.drain();
      const e = hub.outbox.entries()[0];
      expect(e.state).toBe('queued');
      expect(e.conflict).toBeUndefined();
      expect(e.lastError).toMatchObject({ code });
      expect(e.lastError?.message).toMatch(code === 'HUB_NOT_HUB' ? /ana kasa değişti, aktarım bekliyor/ : /anahtarı yenilendi/);
      expect(e.nextAt! - before).toBeGreaterThanOrEqual(59_000);
      await hub.link.fast();
      expect(hub.link.snapshot()).toMatchObject({ pending: 1, conflicts: 0, waiting: 1 });
    }
    // Sunucu eski ana kasaya yine izin verdi: gider.
    cloud.st.hubWhole = null;
    await hub.outbox.update(hub.outbox.entries()[0].seq, { nextAt: 0 });
    await hub.engine.drain();
    expect(hub.outbox.size).toBe(0);
  });

  it.each(['entry', 'cmd'])('eski onaylı kaydı iletmez, yeniden yazmaz ve yalnız bir defa uyar (%s)', async field => {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    const sent: CommandRequest[] = [];
    const notify = vi.fn();
    const db = memoryDb();
    const old = entry({ cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } });
    Object.assign(field === 'entry' ? old : old.cmd!, { approval: { pin: 'örnek' } });
    await db.put('outbox', { ...old, state: 'queued', attempts: 0 });
    const hub = device({ role: 'hub', cloud, clock });
    const client = device({ role: 'client', cloud, clock, db, notify, transport: shellTransport(() => hub, clock, sent) });
    await Promise.all([hub.outbox.ready, client.outbox.ready]);
    await hub.link.refresh();
    await client.link.refresh();
    await hub.link.fast();
    const write = vi.spyOn(db, 'putIfExists');
    feed(client, hub, clock);
    await client.link.slow();
    await client.link.slow();
    expect(sent).toHaveLength(0);
    expect(write).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledExactlyOnceWith('warning', expect.stringContaining('yönetici onayı'));
    expect(JSON.stringify(notify.mock.calls)).not.toContain('örnek');
  });

  it('onay reddi bekleyen nakdi korur, diğer adisyonu durdurmaz ve komutu yinelemez', async () => {
    const { hub, client, clock, sent } = await pair();
    const first = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'c1', open: { id: 'c1' } }));
    const cash = await client.engine.enqueue(entry({ ticketId: 'c1',
      cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'nakit', amount: 1500, expectedRemaining: 1500 } }));
    const other = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'c2', open: { id: 'c2' } }));
    vi.spyOn(hub.engine, 'enqueue').mockRejectedValueOnce(Object.assign(new Error('özel hata'), { code: 'POS_OFFLINE_APPROVAL' }));
    feed(client, hub, clock);
    await client.link.slow();
    await client.link.slow();
    expect(client.outbox.byOp(first.opId)).toMatchObject({
      state: 'conflict', conflict: { code: 'APPROVAL_ONLINE', message: expect.stringContaining('yönetici onayı') },
    });
    expect(sent.filter(r => r.entry.opId === first.opId)).toHaveLength(1);
    expect(client.outbox.byOp(cash.opId)?.cmd).toEqual(cash.cmd);
    expect(client.outbox.byOp(cash.opId)?.relay).toBeUndefined();
    expect(hub.outbox.entries().map(e => e.opId)).toEqual([other.opId]);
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

  it('§24: tutarla nakit ödeme ana kasaya gider ve yayında ödenen görünür; "sonra eşle" kart, kalem bölme gitmez', async () => {
    const { hub, client, clock } = await pair();
    const pay = entry({ ticketId: 'p1', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 100, mode: 'AMOUNT', tendered: 200, expectedRemaining: 300 } as never });
    expect(relayable(pay)).toBe(true);
    expect(relayable(entry({ ticketId: 'p1', cmd: { type: 'PAY', paymentMethodId: 'kart', amount: 100, mode: 'AMOUNT', matchLater: true } as never }))).toBe(false);
    expect(relayable(entry({ ticketId: 'p1', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 100, mode: 'ITEMS', lines: [{ lineId: 'L1', quantity: 1 }] } as never }))).toBe(false);
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'p1', open: { id: 'p1' } }));
    // Menüsüz ana kasa ürünün fiyatını bilmez: kalan bilinmez, karar buluta kalır.
    await client.engine.enqueue(entry({ ticketId: 'p1', cmd: { type: 'ADD_ITEM', menuItemId: 'kebap', quantity: 1 } }));
    const p = await client.engine.enqueue(pay);
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.outbox.byOp(p.opId)?.relay?.relayState).toBe('relayed');
    expect(hub.outbox.entries().map((e) => e.cmd?.type ?? e.kind)).toEqual(['OPEN', 'ADD_ITEM', 'PAY']);
    await hub.link.fast();
    const rec = JSON.parse(hub.store.getItem(HUB_KEYS.state)!) as HubStateRecord;
    const seen = rec.tickets.find((t: HubTicket) => t.id === 'p1')!;
    expect(seen).toMatchObject({ paid: 100, paidOps: { [p.opId]: 100 } });
    // Başka cihaz bu ödemeyi yayından görür; gönderen kendi kuyruğundan sayar (iki kez değil).
    expect(fromHubTicket(seen).paidTotal).toBe(100);
    expect(fromHubTicket(seen, new Set([p.opId])).paidTotal).toBe(0);
  });

  it('§24: ödenen yayındaysa ikinci kasa kalanı ondan hesaplar (aynı adisyona iki kasa)', () => {
    const h: HubTicket = { id: 't8', tableId: null, label: 'Paket', version: 2, total: 300, paid: 200, paidOps: { a: 200 }, lockedBy: null, lines: [{ id: 'L1', name: 'Kebap', quantity: 1, note: null, total: 300 }] };
    expect(fromHubTicket(h)).toMatchObject({ paidTotal: 200, remaining: 100 });
    expect(fromHubTicket({ ...h, paid: 400, paidOps: { a: 200, b: 200 } })).toMatchObject({ remaining: 0 });
    // Eski ana kasa `paid` yollamaz: ödenen bilinmez, kalan alanı yazılmaz.
    expect(fromHubTicket({ ...h, paid: undefined, paidOps: undefined }).remaining).toBeUndefined();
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

// ------------------------------------------------------------ imzalı gövde bütünlüğü (aktarılan kayıt)

const ORIGIN = { terminalId: 'kasa-2', deviceTime: '2026-12-20T10:00:00.000Z', sig: SIG };
/** Ana kasanın kuyruğuna başka cihazdan gelmiş (imzalı) kayıt; imzalanan gövde sıkı buluta yazılır. */
async function relayed(d: Device, cloud: ReturnType<typeof fakeCloud>, over: Partial<NewOutboxEntry>) {
  const e = { ...entry(over), origin: { ...ORIGIN }, relayed: true as const };
  cloud.st.signed!.set(e.opId, { ticketId: e.ticketId, cmd: e.cmd });
  await d.engine.enqueue(e);
  return e;
}
const signAll = (cloud: ReturnType<typeof fakeCloud>, sent: CommandRequest[]) => {
  for (const r of sent) cloud.st.signed!.set(r.entry.opId, { ticketId: r.entry.ticketId, cmd: r.entry.cmd });
};

describe('aktarılan kaydın imzalı gövdesi hiçbir yolda değişmez', () => {
  it('ana kasada internet var: istemci ADD gönderir, ana kasa hemen eşitler; aynı kalemde geçici kimlikli SET_QUANTITY bulutta kabul edilir', async () => {
    const { hub, client, clock, cloud, sent } = await pair();
    cloud.st.signed = new Map();
    cloud.st.sent = sent;
    hub.flags.offline = false;
    await hub.link.fast();
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'tk1', open: { id: 'tk1' } }));
    const add = await client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('hub');
    signAll(cloud, sent);
    await hub.engine.drain();
    expect(hub.outbox.entries().map((e) => [e.kind, e.state, e.lastError, e.nextAt])).toEqual([]);
    expect(cloud.tickets.get('tk1')!.lines.map((l) => l.id)).toEqual(['L1']);

    // İstemcinin ekranı kalemi hâlâ geçici kimlikle bilir.
    const tmp = `tmp-${add.opId}`;
    const qty = await client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SET_QUANTITY', lineId: tmp, quantity: 3 } }));
    clock.t += 1000;
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.outbox.byOp(qty.opId)?.relay?.relayState).toBe('relayed');
    expect(sent.at(-1)!.entry.cmd).toEqual({ type: 'SET_QUANTITY', lineId: tmp, quantity: 3 });
    // Ana kasa sunucu kalemine çevirir, imza eşlemesini birlikte yazar ve hemen eşitler.
    await hub.engine.drain();
    expect(hub.outbox.size).toBe(0);
    expect(cloud.applied).toContain(qty.opId);
    expect(cloud.st.origins.at(-1)).toMatchObject({ lines: [{ tmp, id: 'L1' }] });
    const last = cloud.st.origins.length;
    expect(last).toBeGreaterThan(0);
  });

  it('ekleme ile kalem komutu birlikte kuyrukta (yeniden deneme / eşleme yolu): lineId ve SEND.lineIds eşlemeyle birlikte çevrilir', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    cloud.st.signed = new Map();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await relayed(hub, cloud, { kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } });
    const add = await relayed(hub, cloud, { ticketId: 'r1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } });
    const tmp = `tmp-${add.opId}`;
    const note = await relayed(hub, cloud, { ticketId: 'r1', cmd: { type: 'SET_NOTE', lineId: tmp, note: 'az şekerli' } });
    const send = await relayed(hub, cloud, { ticketId: 'r1', cmd: { type: 'SEND', lineIds: [tmp, 'L9'], holdCourses: false } });
    // İlk deneme ağ hatası: aynı kayıtlar yeniden denenir.
    hub.flags.offline = false;
    cloud.st.hubWhole = new TypeError('Failed to fetch');
    await hub.engine.drain();
    cloud.st.hubWhole = null;
    for (const e of hub.outbox.entries()) await hub.outbox.update(e.seq, { nextAt: 0 });
    await hub.engine.drain();
    expect(hub.outbox.entries().map((e) => [e.opId, e.state, e.lastError?.code])).toEqual([]);
    expect(cloud.applied).toEqual(expect.arrayContaining([note.opId, send.opId]));
    expect(cloud.st.origins.filter((o) => (o as { lines?: unknown[] }).lines?.length)).toHaveLength(2);
  });

  it('ekleme çoktan eşitlenmişken gelen SEND.lineIds (hazırlık yolu) imza eşlemesiyle gider', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    cloud.st.signed = new Map();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    hub.flags.offline = false;
    await relayed(hub, cloud, { kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } });
    const add = await relayed(hub, cloud, { ticketId: 'r1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } });
    await hub.engine.drain();
    const send = await relayed(hub, cloud, { ticketId: 'r1', cmd: { type: 'SEND', lineIds: [`tmp-${add.opId}`], holdCourses: false } });
    expect(hub.outbox.byOp(send.opId)).toMatchObject({ cmd: { lineIds: ['L1'] }, origin: { lines: [{ tmp: `tmp-${add.opId}`, id: 'L1' }] } });
    await hub.engine.drain();
    expect(hub.outbox.size).toBe(0);
    expect(cloud.applied).toContain(send.opId);
  });

  it('sayfa yenilendikten sonra da: kalıcı eşleme geçici kalemi imza eşlemesiyle çevirir', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    cloud.st.signed = new Map();
    const db = memoryDb();
    const aliasStore = { pairs: [] as [string, string][] };
    const first = device({ role: 'hub', cloud, clock, db, aliasStore });
    await first.outbox.ready;
    first.flags.offline = false;
    await relayed(first, cloud, { kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } });
    const add = await relayed(first, cloud, { ticketId: 'r1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } });
    await first.engine.drain();
    await new Promise((r) => setTimeout(r, 0));
    expect(aliasStore.pairs).toEqual([[`tmp-${add.opId}`, 'L1']]);

    // Yeni sayfa: bellek boş, kuyruk ve eşleme kalıcı.
    const second = device({ role: 'hub', cloud, clock, db, aliasStore, store: first.store });
    await second.outbox.ready;
    second.flags.offline = false;
    const rm = await relayed(second, cloud, { ticketId: 'r1', cmd: { type: 'REMOVE_LINE', lineId: `tmp-${add.opId}` } });
    expect(second.outbox.byOp(rm.opId)).toMatchObject({ cmd: { lineId: 'L1' }, origin: { lines: [{ tmp: `tmp-${add.opId}`, id: 'L1' }] } });
    await second.engine.drain();
    expect(second.outbox.size).toBe(0);
    expect(cloud.applied).toContain(rm.opId);
  });

  it('aktarılan kaydın adisyon kimliği yeniden eşlemede değişmez (imza adisyonu kapsar)', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    const mine = await hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'x1', cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'a' } }));
    const theirs = await hub.engine.enqueue({ ...entry({ ticketId: 'x1', cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'b' } }), origin: { ...ORIGIN }, relayed: true });
    await hub.outbox.rewriteTicketId('x1', 'y1');
    expect(hub.outbox.byOp(mine.opId)?.ticketId).toBe('y1');
    expect(hub.outbox.byOp(theirs.opId)?.ticketId).toBe('x1');
  });

  it('kalem eşleme kuralı sunucuyla aynı: tmp-<A>[-k] → eklemenin k. kalemi, yoksa sonuncusu; tmp-<A> → ilk kalem', async () => {
    const { lineMapFor } = await import('../sync');
    const A = '11111111-1111-4111-8111-111111111111';
    const t = { id: 't', version: 2, lines: [] } as unknown as Ticket;
    expect(lineMapFor(null, t, { type: 'ADD_ITEM', menuItemId: 'x' }, A, ['L1'], false)).toEqual({ [`tmp-${A}`]: 'L1' });
    const units = { type: 'ADD_ITEM' as const, menuItemId: 'x', units: [{ options: [], note: 'a' }, { options: [], note: 'b' }, { options: [], note: 'c' }] };
    expect(lineMapFor(null, t, units as never, A, ['L1', 'L2'], false)).toEqual({ [`tmp-${A}-0`]: 'L1', [`tmp-${A}-1`]: 'L2', [`tmp-${A}-2`]: 'L2' });
  });
});

describe('aktarılan kaydın çakışması asıl cihazda çözülür', () => {
  it('başka adisyona taşıma seçenekleri sunulmaz; seçilse de reddedilir; kendi kaydı taşınırken başka cihazınki yerinde kalır', async () => {
    const { relayedConflict } = await import('../sync');
    expect(relayedConflict({ options: ['takeover', 'to_new_ticket', 'discard'], message: 'Adisyon kilitli.' })).toMatchObject({ options: ['discard'], message: 'Adisyon kilitli. Asıl cihazda çözülecek.', atOrigin: true });
    expect(relayedConflict({ options: ['add_to_table_ticket'], message: 'Masa dolu.' }).options).toEqual(['discard']);
    // §24: aktarılmış ödeme (para alınmış) hiçbir hatada atılamaz: yalnız yeniden dene, asıl cihazda/yöneticide çözülür.
    const { relayedPayConflict } = await import('../sync');
    for (const options of [['discard'], ['retry', 'discard'], ['takeover', 'discard']] as const) {
      const c = relayedPayConflict({ options: [...options], message: 'Personel etkin değil.' });
      expect(c.options).toEqual(['retry']);
      expect(c.message).toMatch(/silinemez; asıl cihazda ya da yönetici çözecek/);
    }
    expect(relayedConflict({ options: ['retry', 'discard'], message: 'x' })).toEqual({ options: ['retry', 'discard'], message: 'x' });

    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    const own = await hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'k1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
    const theirs = await hub.engine.enqueue({ ...entry({ ticketId: 'k1', cmd: { type: 'ADD_ITEM', menuItemId: 'çay' } }), origin: { ...ORIGIN }, relayed: true });
    const conflict = { kind: 'closed' as const, message: 'Adisyon kapanmış.', options: ['to_new_ticket' as const, 'discard' as const], status: 409, at: 'x' };
    // Eski kayıt (seçenek süzülmeden önce yazılmış) da taşınamaz.
    await hub.outbox.update(hub.outbox.byOp(theirs.opId)!.seq, { state: 'conflict', conflict });
    await expect(hub.engine.resolve(hub.outbox.byOp(theirs.opId)!.seq, 'to_new_ticket')).rejects.toMatchObject({ code: 'POS_RELAYED_AT_ORIGIN' });
    await hub.outbox.update(hub.outbox.byOp(own.opId)!.seq, { state: 'conflict', conflict });
    await hub.engine.resolve(hub.outbox.byOp(own.opId)!.seq, 'to_new_ticket');
    expect(hub.outbox.byOp(theirs.opId)).toMatchObject({ ticketId: 'k1', relayed: true, origin: { sig: SIG } });
    expect(hub.outbox.byOp(own.opId)?.ticketId).not.toBe('k1');
  });

  it('istemci: ana kasaya gitmiş olabilecek kayıt yeni adisyona taşınınca ana kasaya yeniden iletilmez, kendi kuyruğundan gider', async () => {
    const { hub, client, clock, sent } = await pair();
    const open = await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'c1', open: { id: 'c1' } }));
    const add = await client.engine.enqueue(entry({ ticketId: 'c1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.outbox.byOp(add.opId)?.relay?.relayState).toBe('relayed');
    const n = sent.length;
    await client.outbox.update(client.outbox.byOp(open.opId)!.seq, { state: 'conflict', conflict: { kind: 'closed', message: 'kapalı', options: ['to_new_ticket', 'discard'], status: 409, at: 'x' } });
    await client.engine.resolve(client.outbox.byOp(open.opId)!.seq, 'to_new_ticket');
    const moved = client.outbox.byOp(add.opId)!;
    expect(moved.ticketId).not.toBe('c1');
    expect(moved).toMatchObject({ noRelay: true });
    expect(moved.relay).toBeUndefined();
    expect(relayable(moved)).toBe(false);
    clock.t += 1000;
    feed(client, hub, clock);
    await client.link.slow();
    expect(sent.slice(n).map((r) => r.entry.opId)).not.toContain(add.opId);
    expect(client.link.holds(client.outbox.byOp(add.opId)!)).toBe(false);
  });

  it('mutfak gönderimi kendi yazıcısından basılmış olsa da (localPrinted) ana kasaya iletilir; ödeme iletilmez', () => {
    const e = entry({ ticketId: 'c1', cmd: { type: 'SEND', holdCourses: false, localPrinted: ['p1:KITCHEN:1000'] } });
    expect(relayable(e)).toBe(true);
    expect(relayable(entry({ ticketId: 'c1', cmd: { type: 'SEND', holdCourses: false } }))).toBe(true);
    expect(relayable(entry({ ticketId: 'c1', cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 100, matchLater: true } as never }))).toBe(false);
  });

  it('§24: aktarılmış ödemenin kalıcı reddi kaydı takılı bırakmaz (yöneticide, kuyruktan çıkar); yarış sınırlı denenir', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock, engineClock: clock });
    await hub.outbox.ready;
    const payCmd = { type: 'PAY', paymentMethodId: 'nakit', amount: 100, mode: 'AMOUNT', tendered: 100, expectedRemaining: 100, offline: true } as never;
    const P1 = '77777777-7777-4777-8777-777777777771';
    const P2 = '77777777-7777-4777-8777-777777777772';
    for (const id of [P1, P2]) cloud.tickets.set(id, { id, number: 1, version: 1, status: 'OPEN', lines: [] } as unknown as Ticket);
    const paid = await hub.engine.enqueue({ ...entry({ ticketId: P1, cmd: payCmd }), origin: { ...ORIGIN }, relayed: true });
    cloud.st.hubError = { status: 403, code: 'HUB_TERMINAL_REVOKED' };
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(hub.outbox.byOp(paid.opId)).toBeUndefined();
    // Geçici yarış: sınırlı yeniden deneme, sonra görünür çakışma (yalnız "yeniden dene").
    const race = await hub.engine.enqueue({ ...entry({ ticketId: P2, cmd: payCmd }), origin: { ...ORIGIN }, relayed: true });
    cloud.st.hubError = { status: 503, code: 'POS_HUB_PAY_RACE' };
    await hub.engine.drain();
    expect(hub.outbox.byOp(race.opId)!).toMatchObject({ state: 'queued', attempts: 1 });
    // Sınıra gelmiş deneme: bir kez daha yarış → görünür çakışma.
    await hub.outbox.update(hub.outbox.byOp(race.opId)!.seq, { attempts: PAY_RACE_MAX_ATTEMPTS - 1, nextAt: undefined });
    await hub.engine.drain();
    const stuck = hub.outbox.byOp(race.opId)!;
    expect(stuck.state).toBe('conflict');
    expect(stuck.conflict?.options).toEqual(['retry']);
    expect(stuck.lastError?.message ?? stuck.conflict?.message).toMatch(/Deneme sınırı aşıldı/);
  });

  it('personel kanıtı yok (HUB_STAFF_NOT_ALLOWED): açık, yeniden denenebilir kayıt; asıl cihazda çözülecek', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin: { ...ORIGIN }, relayed: true });
    cloud.st.hubError = { status: 403, code: 'HUB_STAFF_NOT_ALLOWED' };
    hub.flags.offline = false;
    await hub.engine.drain();
    const e = hub.outbox.entries()[0];
    expect(e.state).toBe('conflict');
    expect(e.conflict).toMatchObject({ options: ['retry', 'discard'], atOrigin: true });
    expect(e.lastError?.message).toMatch(/internet varken PIN ile giriş.*Asıl cihazda çözülecek/);
  });

  it('eski ana kasa (rolü istemciye döndü) aktarılmış kayıtları göndermeyi sürdürür; izin süresi dolunca (HUB_NOT_HUB) kayıt silinmez, asıl cihazda çözülecek olur', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const assignment: HubAssignment = { hub: { role: 'hub', terminalId: 'hub-1', name: 'Bar', epoch: 3, addresses: [], port: 47613, secret: SECRET } };
    const hub = device({ role: 'hub', cloud, clock, assignment });
    await hub.outbox.ready;
    await hub.link.refresh();
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r1', open: { id: 'r1' } }), origin: { ...ORIGIN }, relayed: true });
    await hub.engine.enqueue({ ...entry({ kind: 'OPEN', ticketId: 'r2', open: { id: 'r2' } }), origin: { ...ORIGIN }, relayed: true });
    // Ana kasa başka cihaza verildi: bu cihaz artık istemci.
    assignment.hub = { role: 'client', terminalId: 'kasa-9', name: 'Yeni', epoch: 4, addresses: [], port: 47613, deviceKey: DEVICE_KEY };
    await hub.link.refresh();
    expect(hub.link.role).toBe('client');
    hub.flags.offline = false;
    const r1 = hub.outbox.entries()[0];
    await hub.outbox.update(hub.outbox.entries()[1].seq, { nextAt: Date.now() + 3_600_000 });
    await hub.engine.drain();
    expect(cloud.applied).toContain(r1.opId);
    // Süre doldu.
    const { ApiError } = await import('../../../../api/client');
    cloud.st.hubWhole = new ApiError(403, 'Ana kasa değil.', 'HUB_NOT_HUB');
    await hub.outbox.update(hub.outbox.entries()[0].seq, { nextAt: 0 });
    await hub.engine.drain();
    const e = hub.outbox.entries()[0];
    expect(e.state).toBe('conflict');
    expect(e.conflict).toMatchObject({ options: ['discard'], atOrigin: true });
    expect(e.lastError?.message).toMatch(/Asıl cihazda çözülecek/);
  });
});

describe('ana kasa: kilit ekranı, anahtar dönemi, sözleşme', () => {
  it('kimse girişli değilken adisyon okunamaz: kayıt görünür biçimde bekler, istek gitmez', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock, token: null });
    await hub.outbox.ready;
    await hub.link.refresh();
    cloud.tickets.set('srv1', { id: 'srv1', number: 1, version: 1, status: 'OPEN', lines: [] } as unknown as Ticket);
    await hub.engine.enqueue({ ...entry({ ticketId: 'srv1', cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'x' } }), origin: { ...ORIGIN }, relayed: true });
    hub.flags.offline = false;
    await hub.engine.drain();
    const e = hub.outbox.entries()[0];
    expect(e.state).toBe('queued');
    expect(e.lastError).toMatchObject({ code: 'HUB_READ_NEEDS_STAFF' });
    expect(e.lastError?.message).toMatch(/Ana kasada bir personel giriş yapınca aktarılır/);
    expect(e.nextAt).toBeGreaterThan(Date.now() + 20_000);
    expect(cloud.calls).toEqual([]);
    await hub.link.fast();
    expect(hub.link.snapshot()).toMatchObject({ pending: 1, waiting: 1, conflicts: 0 });
  });

  it('kasa uygulaması HUB_EPOCH bildirince rol yeniden alınır ve kabuğa yazılır (bir kez)', async () => {
    const { client, clock } = await pair();
    const before = client.fetched;
    client.store.setItem(HUB_KEYS.shell, JSON.stringify({ v: 1, role: 'client', listening: false, port: null, linked: false, code: 'HUB_EPOCH', message: 'dönem', at: clock.t }));
    client.store.removeItem(HUB_KEYS.config);
    await client.link.slow();
    await new Promise((r) => setTimeout(r, 0));
    expect(client.fetched).toBe(before + 1);
    expect(client.store.getItem(HUB_KEYS.config)).not.toBeNull();
    await client.link.slow();
    expect(client.fetched).toBe(before + 1);
  });

  it('opKey ve önceki dönem anahtarları yalnız kabuk anahtarına gider; origin.epoch kabul edilir ve buluta taşınır', async () => {
    const OPKEY = 'b3Ata2V5LW9wLWtleS1vcC1rZXktb3Ata2V5LW9wLWs';
    const PREV_DEV = 'cHJldi1kZXZpY2Uta2V5LXByZXYtZGV2aWNlLWtleQ';
    const PREV_SEC = 'cHJldi1zZWNyZXQtcHJldi1zZWNyZXQtcHJldi1zZWM';
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    const sent: CommandRequest[] = [];
    const common = { terminalId: 'hub-1', name: 'Bar kasası', epoch: 4, addresses: ['192.168.1.20'], port: 47613, opKey: OPKEY };
    const hub = device({ role: 'hub', cloud, clock, assignment: { hub: { role: 'hub', ...common, secret: SECRET, prev: { epoch: 3, secret: PREV_SEC } } } });
    const client = device({ role: 'client', cloud, clock, transport: shellTransport(() => hub, clock, sent), assignment: { hub: { role: 'client', ...common, deviceKey: DEVICE_KEY, prev: { epoch: 3, deviceKey: PREV_DEV } } } });
    await Promise.all([hub.outbox.ready, client.outbox.ready]);
    await hub.link.refresh();
    await client.link.refresh();
    for (const d of [hub, client]) {
      const cfg = JSON.stringify(JSON.parse(d.store.getItem(HUB_KEYS.config)!).hub);
      for (const k of [OPKEY, d === hub ? PREV_SEC : PREV_DEV]) expect(cfg).toContain(k);
      d.store.removeItem(HUB_KEYS.config);
    }
    await hub.link.fast();
    await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'e1', open: { id: 'e1' } }));
    feed(client, hub, clock);
    await client.link.slow();
    await hub.link.fast();
    for (const d of [hub, client]) {
      const all = JSON.stringify([d.link.snapshot(), d.outbox.entries(), [...d.store.m.values()], d.link]);
      for (const k of [OPKEY, PREV_DEV, PREV_SEC, SECRET, DEVICE_KEY]) expect(all).not.toContain(k);
    }

    // Kabuk dönemi yazar: doğrulayıcı kabul eder, ana kasa korur, bulut çağrısında gider.
    const { parseCommandRequest } = await import('./protocol');
    const req = { ...sent[0], requestId: uuid(), entry: { ...sent[0].entry, opId: uuid(), ticketId: 'e2', open: { id: 'e2' }, origin: { ...sent[0].entry.origin, epoch: 4 } } };
    expect(parseCommandRequest(req).ok).toBe(true);
    expect(parseCommandRequest({ ...req, entry: { ...req.entry, origin: { ...req.entry.origin, epoch: -1 } } }).ok).toBe(false);
    expect(parseCommandRequest({ ...req, entry: { ...req.entry, origin: { ...req.entry.origin, epoch: '4' } } }).ok).toBe(false);
    hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: req.requestId, path: '/v1/komut', device: 'kasa-2', body: req, at: clock.t }]));
    await hub.link.fast();
    expect(hub.outbox.byOp(req.entry.opId)?.origin).toMatchObject({ epoch: 4, sig: SIG });
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(cloud.st.origins).toEqual(expect.arrayContaining([expect.objectContaining({ epoch: 4 })]));
  });

  it('ana kasanın kabul ettiği komut alanları istemcinin gönderdikleriyle aynı (komut başına)', async () => {
    const { parseCommandRequest } = await import('./protocol');
    const { QUEUEABLE_COMMANDS } = await import('../rebase');
    const L = 'tmp-11111111-1111-4111-8111-111111111111';
    const samples: TicketCommandSample[] = [
      { type: 'ADD_ITEM', menuItemId: 'latte', quantity: 2, options: [{ groupId: 'g', optionId: 'o' }], note: 'sıcak', unitPrice: 1500 },
      { type: 'ADD_ITEM', barcode: '869', measuredKg: 0.5 },
      { type: 'ADD_ITEM', menuItemId: 'menu', components: [], units: [{ options: [] }] },
      { type: 'UPDATE_LINE', lineId: L, quantity: 2, options: [], components: [], note: null },
      { type: 'SET_NOTE', lineId: L, note: null },
      { type: 'SET_QUANTITY', lineId: L, quantity: 1, measuredKg: 0.25 },
      { type: 'REMOVE_LINE', lineId: L },
      { type: 'SET_CUSTOMER', customer: null },
      { type: 'SET_TICKET_NOTE', ticketNote: null },
      { type: 'SET_INFO', guestCount: null, customerName: null },
      { type: 'SET_INFO', guestCount: 4 },
      { type: 'SET_INFO', typeName: 'Üye' },
      { type: 'SET_INFO', typeName: null },
      { type: 'SET_INFO', boardingPass: { flight: 'AC834', from: 'YUL', to: 'FRA', date: '2026-11-22', seat: '1A' } },
      { type: 'SET_INFO', boardingPass: null },
      { type: 'SET_STAGE', stage: 'BILL' },
      { type: 'DISCARD' },
      { type: 'SEND', lineIds: [L], holdCourses: false },
    ];
    const covered = new Set(samples.map((c) => c.type));
    for (const t of QUEUEABLE_COMMANDS) expect(covered.has(t)).toBe(true);
    for (const cmd of samples) {
      const req = {
        v: 1, app: 'test', requestId: uuid(),
        entry: hubEntryOf(entry({ ticketId: '11111111-1111-4111-8111-111111111111', cmd: cmd as never })),
      };
      const r = parseCommandRequest(req);
      expect(r.ok, `${cmd.type}: ${JSON.stringify(r)}`).toBe(true);
    }
    // Uçuş kaydında başka alan (ör. yolcu adı) geçmez.
    const named = { v: 1, app: 'test', requestId: uuid(), entry: hubEntryOf(entry({ ticketId: '11111111-1111-4111-8111-111111111111', cmd: { type: 'SET_INFO', boardingPass: { flight: 'AC834', name: 'X' } } as never })) };
    expect(parseCommandRequest(named).ok).toBe(false);
    // SEND.localPrinted: yalnız mutfak işareti biçimi geçer.
    const okMarks = { v: 1, app: 'test', requestId: uuid(), entry: hubEntryOf(entry({ ticketId: '11111111-1111-4111-8111-111111111111', cmd: { type: 'SEND', holdCourses: false, localPrinted: ['11111111-1111-4111-8111-111111111111:KITCHEN:1000'] } })) };
    expect(parseCommandRequest(okMarks).ok).toBe(true);
    const receipt = { ...okMarks, requestId: uuid(), entry: { ...okMarks.entry, cmd: { type: 'SEND', holdCourses: false, localPrinted: ['11111111-1111-4111-8111-111111111111:RECEIPT'] } } };
    expect(parseCommandRequest(receipt).ok).toBe(false);
    const bad = { v: 1, app: 'test', requestId: uuid(), entry: hubEntryOf(entry({ ticketId: '11111111-1111-4111-8111-111111111111', cmd: { type: 'SEND', holdCourses: false, localPrinted: ['a:KITCHEN:1000'] } })) };
    expect(parseCommandRequest(bad).ok).toBe(false);
  });
});

type TicketCommandSample = { type: string } & Record<string, unknown>;
/** İstemcinin ana kasaya gönderdiği kayıt (eşitleyicinin kaydından, kabuğun imzasıyla). */
function hubEntryOf(e: NewOutboxEntry) {
  const h = toHubEntry({ ...e, seq: 1, state: 'queued', attempts: 0 } as OutboxEntry);
  return { ...h, origin: { ...h.origin, sig: SIG } };
}

describe('ana kasa yayını: başka cihazın kalemleri', () => {
  it('kendi menüsünden ad, fiyat ve KDV ile tamamlanır; bulunamazsa yalın ve "eksik bilgi" işaretli; masa adı etikete geçer', async () => {
    const { hubView } = await import('./adapt');
    const base = { id: 't1', number: 0, status: 'OPEN', version: 0, lines: [], tableId: 'm1', tableName: 'Masa 4' } as unknown as Ticket;
    const items = new Map([['latte', { id: 'latte', name: 'Latte', price: 9000, taxRateBp: 1000, kind: 'ITEM', saleUnit: 'PIECE', groupIds: [], code: null } as never]]);
    const mk = (cmd: unknown) => ({ ...entry({ ticketId: 't1', cmd: cmd as never }), seq: 1, state: 'queued', attempts: 0 }) as OutboxEntry;
    const a = mk({ type: 'ADD_ITEM', menuItemId: 'latte', quantity: 2 });
    const b = mk({ type: 'ADD_ITEM', menuItemId: 'bilinmeyen' });
    const v = hubView(base, [a, b], () => undefined, { items, groups: new Map() });
    expect(v.ticket.label).toBe('Masa 4');
    expect(v.ticket.lines[0]).toMatchObject({ id: `tmp-${a.opId}`, name: 'Latte', quantity: 2, total: 18000, taxRateBp: 1000, unitPrice: 9000 });
    expect(v.ticket.lines[0].incomplete).toBeUndefined();
    expect(v.ticket.lines[1]).toMatchObject({ id: `tmp-${b.opId}`, name: 'Ürün', incomplete: true });
    const t = fromHubTicket(v.ticket);
    expect(t.lines[0]).toMatchObject({ name: 'Latte', taxRateBp: 1000, total: 18000, menuItemId: 'latte' });
    expect(t.lines[1].name).toMatch(/eksik bilgi/);
    expect(t.tableName).toBe('Masa 4');
  });

  it('servis ücretli adisyonda kalan ana kasanın tutarıdır; ikinci kasa yalnız doğrulanmış neti kullanır', async () => {
    const { hubView } = await import('./adapt');
    const base = { id: 't1', number: 5, status: 'OPEN', version: 2, orderType: 'DINE_IN', lines: [], payments: [], tableId: 'm1', tableName: 'Masa 4', paidTotal: 0, serviceCharge: { type: 'PERCENT', value: 1000, amount: 0, guestCountMissing: false } } as unknown as Ticket;
    const items = new Map([['latte', { id: 'latte', name: 'Latte', price: 9000, taxRateBp: 1000, kind: 'ITEM', saleUnit: 'PIECE', groupIds: [], code: null } as never]]);
    const a = { ...entry({ ticketId: 't1', cmd: { type: 'ADD_ITEM', menuItemId: 'latte', quantity: 2 } as never }), seq: 1, state: 'queued', attempts: 0 } as OutboxEntry;
    const v = hubView(base, [a], () => undefined, { items, groups: new Map() });
    expect(v.ticket).toMatchObject({ total: 19800, net: 19800, remaining: 19800 });
    expect(fromHubTicket(v.ticket).remaining).toBe(19800);
    expect(payStale({ amount: 18000, expectedRemaining: 18000 }, v)).toMatch(/Hesap değişmiş/);
    expect(payStale({ amount: 19800, expectedRemaining: 19800 }, v)).toBeNull();
    // Eski ana kasanın yalnız brüt satır bildirdiği iletide tahsilat hâlâ engellenir.
    expect(fromHubTicket({ ...v.ticket, net: undefined, remaining: undefined, priceIncomplete: true }).localPriceIssue).toBe('INCOMPLETE');
    // Servissiz, indirimsiz adisyon eskisi gibi ödenir.
    expect(fromHubTicket(hubView({ ...base, serviceCharge: null }, [a], () => undefined, { items, groups: new Map() }).ticket)).not.toHaveProperty('localPriceIssue');
  });
});

// ---------------------------------------------------------------- mutfak fişi

const OVEN = '11111111-1111-4111-8111-111111111111';
const BAR = '22222222-2222-4222-8222-222222222222';
const USB_ELSEWHERE = '44444444-4444-4444-8444-444444444444';

/** Ana kasanın yazdırma paketi: fırın ağda; bar yazıcısı başka kasaya USB ile bağlıysa pakette yok. */
const hubKit = (barHere: boolean): PrintKit => ({
  version: 1, at: '2026-12-20T09:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Merkez', terminalName: 'Bar kasası', timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: {},
  rules: [{ id: 'r1', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true }] as PrintKit['rules'],
  printers: [
    { id: OVEN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 's-oven' },
    ...(barHere ? [{ id: BAR, name: 'Bar', connection: 'NETWORK', host: '10.0.0.8', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 's-bar' }] : []),
  ],
  stations: [{ id: 's-oven', name: 'Fırın' }, { id: 's-bar', name: 'Bar' }],
  billPrinterId: null, paymentDrawer: false, methods: [],
  destinations: { ayran: [{ stationId: 's-bar', printerIds: [barHere ? BAR : USB_ELSEWHERE] }] },
  fallback: [{ stationId: 's-oven', printerIds: [OVEN] }],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
});

/** Kasa uygulaması yerine: işleri kaydeder, hepsini basılmış (ya da `fail` yazıcıda basılamamış) yanıtlar. */
function fakeTill(fail: string[] = []) {
  const jobs: TillJob[][] = [];
  let release: (() => void) | null = null;
  const st = { hold: false };
  const printTill = async (js: TillJob[]): Promise<Record<string, TillResult>> => {
    jobs.push(js);
    if (st.hold) await new Promise<void>((r) => { release = r; });
    return Object.fromEntries(js.map((j) => [j.id, fail.includes(j.printer.id) ? { ok: false, code: 'PRINTER_OFFLINE', error: 'kapalı', at: 0 } : { ok: true, at: 0 }]));
  };
  return { jobs, printTill, st, release: () => release?.() };
}

async function kitchenPair(o: { menu?: HubLinkDeps['menu']; paymentCurrency?: string; print?: (jobs: TillJob[]) => Promise<Record<string, TillResult>>; barHere?: boolean; fail?: string[]; waitForever?: boolean } = {}) {
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const cloud = fakeCloud();
  const sent: CommandRequest[] = [];
  const till = fakeTill(o.fail);
  const notes: { hub: string[]; client: string[] } = { hub: [], client: [] };
  const hub = device({ role: 'hub', cloud, clock, menu: o.menu, paymentCurrency: o.paymentCurrency, printTill: o.print ?? till.printTill, printWait: o.waitForever === false ? async () => undefined : () => new Promise<void>(() => undefined), notify: (_s, t) => notes.hub.push(t) });
  const client = device({ role: 'client', cloud, clock, transport: shellTransport(() => hub, clock, sent), terminalName: 'Kasa 2', notify: (_s, t) => notes.client.push(t) });
  saveKit(hubKit(o.barHere ?? true), hub.store);
  await Promise.all([hub.outbox.ready, client.outbox.ready]);
  await hub.link.refresh();
  await client.link.refresh();
  await hub.link.fast();
  feed(client, hub, clock);
  return { clock, cloud, hub, client, sent, till, notes };
}

/** İstemcide masa açılır, iki ürün eklenir ve mutfağa gönderilir; hepsi ana kasa üzerinden. */
async function orderAndSend(k: Awaited<ReturnType<typeof kitchenPair>>, send: Record<string, unknown> = {}) {
  await k.client.engine.enqueue(entry({ kind: 'OPEN', ticketId: 'tk1', open: { id: 'tk1', tableId: 'masa-3', tableName: 'Masa 3' } }));
  await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'pide', quantity: 2 } }));
  await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'ayran', quantity: 1 } }));
  const op = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SEND', holdCourses: false, ...send } as never }));
  await k.client.link.slow();
  return op;
}

const sendResponse = (k: { sent: CommandRequest[]; hub: Device }, opId: string) => {
  const req = k.sent.filter((r) => r.entry.opId === opId).at(-1)!;
  return JSON.parse(k.hub.store.getItem(HUB_KEYS.outbox) ?? '{}')[req.requestId]?.body;
};

describe('ana kasa: kesintide mutfak fişi', () => {
  it('ana kasanın bastığı ikinci kasa ürünü istemcinin kuyruğundan çekilemez; basılmamış ürün çekilir', async () => {
    const k = await kitchenPair();
    await orderAndSend(k);
    expect(k.till.jobs.flat().length).toBeGreaterThan(0);
    const adds = () => k.client.outbox.entries().filter((e) => e.cmd?.type === 'ADD_ITEM').map((e) => (e.cmd as { menuItemId: string }).menuItemId);
    const pide = k.client.outbox.entries().find((e) => e.cmd?.type === 'ADD_ITEM')!;
    // Ret biçimi serbest (false ya da hata); kalem kuyruktan düşmez.
    const sonuc = await k.client.engine.cancelQueuedAdd(`tmp-${pide.opId}`).catch(() => false);
    expect(sonuc).toBe(false);
    expect(adds()).toEqual(['pide', 'ayran']);
    expect(k.client.outbox.entries().some((e) => e.cmd?.type === 'SEND')).toBe(true);
    // Gönderimden sonra eklenen ürün basılmadı.
    const yeni = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'pide', quantity: 1 } }));
    expect(await k.client.engine.cancelQueuedAdd(`tmp-${yeni.opId}`)).toBe(true);
    expect(adds()).toEqual(['pide', 'ayran']);
  });

  it('ikinci kasadan gelen silme ve azaltma basılmış üründe reddedilir, ana kasanın kuyruğuna girmez', async () => {
    const k = await kitchenPair();
    await orderAndSend(k);
    const pide = k.client.outbox.entries().find((e) => e.cmd?.type === 'ADD_ITEM')!;
    const lineId = `tmp-${pide.opId}`;
    for (const cmd of [{ type: 'REMOVE_LINE', lineId }, { type: 'SET_QUANTITY', lineId, quantity: 1 }, { type: 'UPDATE_LINE', lineId, quantity: 1 }, { type: 'DISCARD' }]) {
      // Ekran koruması atlanmış (eski sürüm ikinci kasa) gibi doğrudan kuyruğa yazılır.
      const op = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: cmd as never }));
      await k.client.link.slow();
      expect(sendResponse(k, op.opId)).toMatchObject({ result: 'rejected', message: 'Bu ürün mutfağa basıldı. İptali internet gelince yapılır.' });
      expect(k.hub.outbox.byOp(op.opId)).toBeUndefined();
      await k.client.outbox.remove(op.seq);
    }
  });

  it('ikinci kasada basılmış ürünün adedi artınca ana kasa yalnız artışı basar ya da işlemi reddeder; sessiz kalmaz', async () => {
    const k = await kitchenPair();
    await orderAndSend(k);
    const pide = k.client.outbox.entries().find((e) => e.cmd?.type === 'ADD_ITEM')!;
    const artis = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SET_QUANTITY', lineId: `tmp-${pide.opId}`, quantity: 3 } }));
    const op = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SEND', holdCourses: false } as never }));
    await k.client.link.slow();
    if (sendResponse(k, artis.opId)?.result === 'rejected') {
      // Sıra reddedilen işlemde durur: arkasındaki gönderim yola çıkmaz, ana kasa yeni fiş basmaz, istemci uyarır.
      expect(k.sent.filter((r) => r.entry.opId === op.opId)).toEqual([]);
      expect(k.till.jobs.slice(1)).toEqual([]);
      expect(k.client.outbox.byOp(artis.opId)?.state).toBe('conflict');
      return;
    }
    const eksikBildirildi = sendResponse(k, op.opId)?.print?.missed?.length > 0;
    if (!eksikBildirildi) expect(k.till.jobs.slice(1).flat().map((j) => [j.printer.id, j.qty])).toEqual([[OVEN, 1]]);
  });

  it('istemci kendisi bastıysa (localPrinted) ana kasa basmaz; işaret olduğu gibi buluta gider, sunucu yeniden basmaz', async () => {
    const k = await kitchenPair();
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    const op = await orderAndSend(k, { localPrinted: marks });
    expect(k.client.outbox.byOp(op.opId)?.relay?.relayState).toBe('relayed');
    expect(k.till.jobs).toEqual([]);
    expect(sendResponse(k, op.opId).print).toEqual({ by: 'client', done: true, marks, missed: [] });
    expect((k.hub.outbox.byOp(op.opId)?.cmd as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    const body = k.cloud.st.bodies.find((b) => b.clientOpId === op.opId) as { localPrinted?: string[] };
    expect(body.localPrinted).toEqual(marks);
  });

  it('istemci basamadıysa ana kasa kendi paketiyle basar: fişte asıl cihaz ve personel; işareti hem kendi hem istemci kaydına yazılır', async () => {
    const k = await kitchenPair();
    const op = await orderAndSend(k);
    expect(k.till.jobs).toHaveLength(1);
    const jobs = k.till.jobs[0];
    expect(jobs.map((j) => [j.printer.id, j.qty])).toEqual([[OVEN, 2], [BAR, 1]]);
    const doc = JSON.stringify(jobs[0].document);
    expect(doc).toContain('Kasa 2');
    expect(doc).toContain('Ayşe');
    expect(doc).toContain('Garson: Ayşe (Kasa 2)');
    expect(doc).toContain('Adisyon: #1');
    expect(doc).not.toContain('Bar kasası');
    // Geçici numara: ana kasanın açılışa verdiği (1).
    expect(k.hub.outbox.byOp(k.client.outbox.entries()[0].opId)?.open?.tempNumber).toBe(1);
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    expect(sendResponse(k, op.opId).print).toEqual({ by: 'hub', done: true, marks, missed: [] });
    expect((k.hub.outbox.byOp(op.opId)?.cmd as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    expect((k.client.outbox.byOp(op.opId)?.cmd as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    expect(k.notes.client).toEqual(['Mutfak fişi ana kasada basıldı.']);
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    expect((k.cloud.st.bodies.find((b) => b.clientOpId === op.opId) as { localPrinted?: string[] }).localPrinted).toEqual(marks);
  });

  it('basım sürerken yanıt "basılıyor" der, kayıt buluta gitmez; bitince işaret yazılır ve tekrar gelen istek son durumu alır', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    expect(sendResponse(k, op.opId).print).toMatchObject({ by: 'hub', done: false, marks: [] });
    const held = k.hub.outbox.byOp(op.opId)!;
    expect(k.hub.link.holds(held)).toBe(true);
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    expect(k.cloud.applied).not.toContain(op.opId);
    k.till.release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    // Basım bitti: işaret kayda yazıldı ve kayıt buluta gitti (sunucu bu fişi basmaz).
    await k.hub.engine.drain();
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    expect(k.cloud.applied).toContain(op.opId);
    expect((k.cloud.st.bodies.find((b) => b.clientOpId === op.opId) as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    // Aynı istek yeniden (yanıt kayboldu): basılmaz, son durum döner.
    const again = k.sent.find((r) => r.entry.opId === op.opId)!;
    const rid = uuid();
    k.hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: rid, path: '/v1/komut', device: 'kasa-2', body: { ...again, requestId: rid }, at: k.clock.t }]));
    await k.hub.link.fast();
    expect(k.till.jobs).toHaveLength(1);
    expect(JSON.parse(k.hub.store.getItem(HUB_KEYS.outbox) ?? '{}')[rid]?.body.print).toEqual({ by: 'hub', done: true, marks, missed: [] });
  });

  it('yeni ana kasaya önceki mutfak fişini sorgu adıyla göndermez', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    const sent = k.sent.length;
    const deps = (k.client.link as unknown as { d: HubLinkDeps }).d;
    deps.fetchAssignment = async () => ({ hub: { role: 'client', terminalId: 'hub-2', name: 'Yeni kasa', epoch: 4,
      addresses: ['192.168.1.21'], port: 47613, deviceKey: DEVICE_KEY } });
    k.client.flags.offline = false;
    await k.client.link.refresh();
    expect(k.client.link.snapshot().hubName).toBe('Yeni kasa');
    (k.client.link as unknown as { liveness: { reachable: () => boolean } }).liveness.reachable = () => true;
    await k.client.link.slow();
    expect(k.client.outbox.byOp(op.opId)?.relay?.printHub).toBe('hub-1');
    expect(k.sent).toHaveLength(sent);
    k.till.release();
  });

  it.each([true, false])('görev değiştiğinde fiş bekleme yalnız bulut kanıtı veya süre uyarısıyla biter (bulut=%s)', async applied => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    const sent = k.sent.length;
    k.client.link.forgetRole();
    k.client.flags.offline = false;
    const deps = (k.client.link as unknown as { d: HubLinkDeps }).d;
    deps.opApplied = async id => id === op.opId && applied;
    await k.client.link.slow();
    if (!applied) {
      expect(k.client.outbox.byOp(op.opId)?.relay?.printPending).toBeDefined();
      k.clock.t += HUB_PRINT_UNSURE_MS;
      await k.client.link.slow();
      expect(k.notes.client.join(' ')).toMatch(/öğrenilemedi/);
    }
    expect(k.client.outbox.byOp(op.opId)?.relay?.printPending).toBeUndefined();
    expect(k.sent).toHaveLength(sent);
    expect(k.till.jobs).toHaveLength(1);
    k.till.release();
  });

  it('istemci: fiş sonucu gelmeyen gönderim kendi kuyruğundan işaretsiz gitmez; ana kasa yeniden sorulunca işaret yazılır', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    const mine = k.client.outbox.byOp(op.opId)!;
    expect(mine.relay?.printPending).toBe(k.clock.t);
    expect(k.client.link.holds(mine)).toBe(true);
    // İnternet geldi ama sonuç yok: istemci göndermez (sunucu ikinci fişi basmasın).
    k.client.flags.offline = false;
    await k.client.engine.drain();
    expect(k.cloud.applied).not.toContain(op.opId);
    k.till.release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    await k.client.link.slow();
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    const after = k.client.outbox.byOp(op.opId)!;
    expect(after.relay?.printPending).toBeUndefined();
    expect((after.cmd as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    expect(k.till.jobs).toHaveLength(1);
  });

  it('istemci: ana kasaya ulaşılamıyorsa bulut sorulur; işlem ana kasadan gelmişse kendi gönderimi duplicate olur', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    const asked: string[] = [];
    (k.client.link as unknown as { d: { opApplied: (id: string) => Promise<boolean> } }).d.opApplied = async (id) => {
      asked.push(id);
      return k.cloud.applied.includes(id);
    };
    (k.client.link as unknown as { liveness: { reachable: () => boolean } }).liveness.reachable = () => false;
    k.client.flags.offline = false;
    await k.client.link.slow();
    expect(asked).toEqual([op.opId]);
    expect(k.client.outbox.byOp(op.opId)?.relay?.printPending).toBeDefined();
    // Ana kasa basıp aktardı: bulut uygulanmış der, istemci bekletmeyi bırakır.
    k.till.release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    expect(k.cloud.applied).toContain(op.opId);
    await k.client.link.slow();
    expect(k.client.outbox.byOp(op.opId)?.relay?.printPending).toBeUndefined();
  });

  it('ana kasa basarken kapandı: açılışta fiş yeniden basılmaz; işaret yazılır, "belirsiz" uyarısı ve son durum', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    const op = await orderAndSend(k);
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    // Niyet basımdan önce kalıcı yazıldı.
    expect(k.hub.outbox.byOp(op.opId)?.hubPrint).toMatchObject({ state: 'printing', marks });
    // Yeniden açılış: bellekteki basım bilgisi yok, niyet kayıtta duruyor.
    (k.hub.link as unknown as { printing: Set<string> }).printing.clear();
    await k.hub.link.slow();
    const cur = k.hub.outbox.byOp(op.opId)!;
    expect(cur.hubPrint?.state).toBe('unsure');
    expect((cur.cmd as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    expect(k.hub.link.holds(cur)).toBe(false);
    expect(k.notes.hub.some((t) => t.includes('Mutfak fişi belirsiz'))).toBe(true);
    expect(k.till.jobs).toHaveLength(1);
    // Tekrar gelen istek "belirsiz" sonucu alır.
    const again = k.sent.find((r) => r.entry.opId === op.opId)!;
    const rid = uuid();
    k.hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: rid, path: '/v1/komut', device: 'kasa-2', body: { ...again, requestId: rid }, at: k.clock.t }]));
    await k.hub.link.fast();
    expect(JSON.parse(k.hub.store.getItem(HUB_KEYS.outbox) ?? '{}')[rid]?.body.print).toEqual({ by: 'hub', done: true, unsure: true, marks, missed: [] });
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    expect((k.cloud.st.bodies.find((b) => b.clientOpId === op.opId) as { localPrinted?: string[] }).localPrinted).toEqual(marks);
    expect(k.till.jobs).toHaveLength(1);
  });

  it('ana kasanın basamadığı istasyon (yazıcısı başka kasada) sessiz kalmaz: yanıtta ve ana kasa ekranında; işareti yazılmaz, sunucu basar', async () => {
    const k = await kitchenPair({ barHere: false });
    const op = await orderAndSend(k);
    expect(k.till.jobs[0].map((j) => j.printer.id)).toEqual([OVEN]);
    const print = sendResponse(k, op.opId).print;
    expect(print).toEqual({ by: 'hub', done: true, marks: [`${OVEN}:KITCHEN:2000`], missed: [{ station: 'Bar', reason: 'NO_PRINTER' }] });
    expect((k.hub.outbox.byOp(op.opId)?.cmd as { localPrinted?: string[] }).localPrinted).toEqual([`${OVEN}:KITCHEN:2000`]);
    expect(k.notes.client[0]).toMatch(/Mutfak fişi \(ana kasa\): Bar basılamadı; bu fiş internet gelince basılacak/);
    await k.hub.link.fast();
    expect(k.hub.link.snapshot().printIssue).toMatch(/\(Kasa 2 · Ayşe\): Bar basılamadı/);
    expect(k.notes.hub[0]).toMatch(/Bar basılamadı/);
  });

  it.each(['DELIVERY_UNKNOWN', 'yanıtsız', 'kopuk'])('mutfak basımı %s olursa iki kasada da tekrar engellenir', async durum => {
    const k = await kitchenPair({ print: async jobs => {
      if (durum === 'kopuk') throw new Error('kopuk');
      if (durum === 'yanıtsız') return {};
      return Object.fromEntries(jobs.map(j => [j.id, { ok: false, code: durum, at: 0 }]));
    } });
    const op = await orderAndSend(k);
    const marks = [`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`];
    expect(sendResponse(k, op.opId).print).toMatchObject({ done: true, unsure: true, marks, missed: [] });
    for (const kasa of [k.hub, k.client]) expect(kasa.outbox.byOp(op.opId)?.cmd).toMatchObject({ localPrinted: marks });
    expect(k.hub.outbox.byOp(op.opId)?.hubPrint?.state).toBe('unsure');
    for (const notes of [k.notes.hub, k.notes.client]) expect(notes.join(' ')).toMatch(/belirsiz/);
  });

  it('yazıcı hatası da bildirilir; o yazıcının işareti yazılmaz', async () => {
    const k = await kitchenPair({ fail: [BAR] });
    const op = await orderAndSend(k);
    expect(sendResponse(k, op.opId).print).toEqual({ by: 'hub', done: true, marks: [`${OVEN}:KITCHEN:2000`], missed: [{ station: 'Bar', reason: 'FAILED' }] });
  });

  it('aynı gönderim iki kez (yeniden deneme, sayfa yenileme, kendi kuyruğundan bulut) tek fiş ve tek kayıt', async () => {
    const k = await kitchenPair();
    const op = await orderAndSend(k);
    expect(k.till.jobs).toHaveLength(1);
    // Yeniden deneme: aynı istek kimliği.
    const first = k.sent.find((r) => r.entry.opId === op.opId)!;
    k.hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: first.requestId, path: '/v1/komut', device: 'kasa-2', body: first, at: k.clock.t }]));
    await k.hub.link.fast();
    // Sayfa yenilendi: istemci kaydı işaretle (yanıttan) yeniden gönderir; iz aynı sayılır.
    const marked = { ...first, requestId: uuid(), entry: { ...first.entry, cmd: { ...first.entry.cmd!, localPrinted: [`${OVEN}:KITCHEN:2000`] } } };
    k.hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: marked.requestId, path: '/v1/komut', device: 'kasa-2', body: marked, at: k.clock.t }]));
    await k.hub.link.fast();
    const out = JSON.parse(k.hub.store.getItem(HUB_KEYS.outbox) ?? '{}')[marked.requestId]?.body;
    expect(out.result).toBe('duplicate');
    expect(k.till.jobs).toHaveLength(1);
    // Ana kasa gönderir, sonra istemci de kendi kuyruğundan: bulut aynı clientOpId'yi bir kez uygular.
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    k.client.flags.offline = false;
    await k.hub.link.fast();
    k.clock.t += 1000;
    feed(k.client, k.hub, k.clock);
    await k.client.link.slow();
    await k.client.engine.drain();
    expect(k.cloud.applied.filter((id) => id === op.opId)).toHaveLength(1);
    expect(k.till.jobs).toHaveLength(1);
  });

  it('ana kasanın interneti varsa basmaz: sunucu basar', async () => {
    const k = await kitchenPair();
    k.hub.flags.offline = false;
    const op = await orderAndSend(k);
    expect(k.till.jobs).toEqual([]);
    expect(sendResponse(k, op.opId).print).toEqual({ by: 'server', done: true, marks: [], missed: [] });
  });
});

describe('ana kasa: kilit ekranında eşitleme', () => {
  it.each(['SET_NOTE', 'UPDATE_LINE', 'SET_TICKET_NOTE'] as const)('%s ilk not biliniyorsa kilit ekranında yalnız sürümle üzerine yazılmaz', async type => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const id = '55555555-5555-4555-8555-555555555555';
    const lineId = '66666666-6666-4666-8666-666666666666';
    cloud.tickets.set(id, { id, number: 1, version: 4, status: 'OPEN', ticketNote: 'Alerji', lines: [{ id: lineId, note: 'Alerji', quantity: 1 }] } as unknown as Ticket);
    cloud.transport.hubTickets = async () => ({ tickets: [{ id, version: 4, status: 'OPEN' }] });
    const hub = device({ role: 'hub', cloud, clock, engineClock: clock, token: null });
    await hub.outbox.ready;
    await hub.link.refresh();
    const cmd = type === 'SET_TICKET_NOTE' ? { type, ticketNote: 'Acele' } :
      type === 'UPDATE_LINE' ? { type, lineId, note: null, quantity: 2 } : { type, lineId, note: 'Acele' };
    const e = await hub.engine.enqueue({
      ...entry({ ticketId: id, cmd }),
      base: type === 'SET_TICKET_NOTE' ? { note: null } : { lineId, quantity: 1, note: null },
      origin: { ...ORIGIN }, relayed: true,
    });
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(cloud.applied).toEqual([]);
    expect(hub.outbox.byOp(e.opId)?.lastError?.code).toBe('HUB_READ_NEEDS_STAFF');
    hub.engine.noteTicket(cloud.tickets.get(id)!);
    clock.t += 120_000;
    await hub.engine.drain();
    expect(cloud.applied).toEqual([]);
    expect(hub.outbox.byOp(e.opId)?.conflict?.options).toEqual(['keep_server']);
    await expect(hub.engine.resolve(e.seq, 'apply_mine')).rejects.toMatchObject({ code: 'POS_NOTE_CHANGED' });
    expect(hub.outbox.byOp(e.opId)?.state).toBe('conflict');
  });

  it('kimse girişli değilken adisyon sürümü terminal kimliğiyle sorulur (yalnız sürüm); aktarım personelsiz sürer', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const asked: string[][] = [];
    cloud.transport.hubTickets = async (ids) => {
      asked.push(ids);
      return { tickets: ids.filter((id) => cloud.tickets.has(id)).map((id) => ({ id, version: cloud.tickets.get(id)!.version, status: 'OPEN' })) };
    };
    const hub = device({ role: 'hub', cloud, clock, token: null });
    await hub.outbox.ready;
    await hub.link.refresh();
    const SRV = '55555555-5555-4555-8555-555555555555';
    const GONE = '66666666-6666-4666-8666-666666666666';
    cloud.tickets.set(SRV, { id: SRV, number: 1, version: 4, status: 'OPEN', lines: [] } as unknown as Ticket);
    const a = await hub.engine.enqueue({ ...entry({ ticketId: SRV, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'x' } }), origin: { ...ORIGIN }, relayed: true });
    const b = await hub.engine.enqueue({ ...entry({ ticketId: SRV, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'y' } }), origin: { ...ORIGIN }, relayed: true });
    const c = await hub.engine.enqueue({ ...entry({ ticketId: GONE, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'z' } }), origin: { ...ORIGIN }, relayed: true });
    hub.flags.offline = false;
    await hub.engine.drain();
    expect(asked[0]).toEqual([SRV, GONE]);
    expect(cloud.calls).not.toContain('get');
    expect(cloud.applied).toEqual([a.opId, b.opId]);
    expect(cloud.st.bodies.map((x) => (x as { version?: number }).version)).toEqual([4, 5]);
    expect(hub.outbox.byOp(a.opId)).toBeUndefined();
    const gone = hub.outbox.byOp(c.opId)!;
    expect(gone.state).toBe('conflict');
    expect(gone.lastError?.code).not.toBe('HUB_READ_NEEDS_STAFF');
  });

  it('uç ana kasa değil derse (HUB_NOT_HUB) kayıt silinmez; aktarımla aynı biçimde görünür bekler', async () => {
    const clock = { t: Date.now() };
    const cloud = fakeCloud();
    const { ApiError } = await import('../../../../api/client');
    cloud.transport.hubTickets = async () => { throw new ApiError(403, 'Ana kasa değil.', 'HUB_NOT_HUB'); };
    const hub = device({ role: 'hub', cloud, clock, token: null });
    await hub.outbox.ready;
    await hub.link.refresh();
    const SRV = '55555555-5555-4555-8555-555555555555';
    await hub.engine.enqueue({ ...entry({ ticketId: SRV, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'x' } }), origin: { ...ORIGIN }, relayed: true });
    hub.flags.offline = false;
    await hub.engine.drain();
    const e = hub.outbox.entries()[0];
    expect(e.state).toBe('queued');
    expect(e.lastError?.code).toBe('HUB_NOT_HUB');
    expect(e.lastError?.message).toMatch(/ana kasa değişti/);
    expect(cloud.applied).toEqual([]);
  });
});

describe('§24: ikinci kasadan kesintide nakit (ana kasaya önce sorulur)', () => {
  const kebap = { id: 'L1', menuItemId: 'kebap', name: 'Kebap', quantity: 1, note: null, unitPrice: 30000, total: 30000, displayTotal: 30000, taxRateBp: 1000, children: [] };
  const cloudTicket = (id: string) =>
    ({ id, number: 7, status: 'OPEN', version: 3, total: 30000, paidTotal: 0, pendingTotal: 0, lines: [kebap], tableId: null, orderType: 'TAKEAWAY', openedAt: '2026-12-20T09:00:00.000Z' }) as unknown as Ticket;
  const payEntry = (ticketId: string, amount: number, expectedRemaining: number, extra: Record<string, unknown> = {}) =>
    entry({ ticketId, cmd: { type: 'PAY', paymentMethodId: 'nakit', amount, mode: 'AMOUNT', tendered: amount, expectedRemaining, ...extra } as never });
  /** Ana kasa ve istemci adisyonu sunucudan bilir (kalan hesaplanabilir). */
  const known = async (k: { hub: Device; client: Device }, id: string) => {
    k.hub.engine.noteTicket(cloudTicket(id));
    k.client.engine.noteTicket(cloudTicket(id));
    await k.client.link.slow();
  };
  const billKit = (): PrintKit => ({
    ...hubKit(true),
    settings: { printOnCloseQuick: true, printOnCloseTable: true } as PrintKit['settings'],
    billPrinterId: OVEN,
    paymentDrawer: true,
    methods: [{ id: 'nakit', name: 'Nakit', openDrawer: true, printReceipt: true }],
    rules: [
      ...hubKit(true).rules,
      { id: 'r2', event: 'CLOSE_QUICK', channels: [], target: 'BILL', copies: 1, enabled: true },
      { id: 'r3', event: 'CLOSE_TABLE', channels: [], target: 'BILL', copies: 1, enabled: true },
    ] as PrintKit['rules'],
  });

  /** İkinci kasa: ayırma (1. aşama), para alınır, kayıt fiş işaretiyle kuyruğa ve ana kasaya (2. aşama). */
  const take = async (k: { client: Device }, draft: ReturnType<typeof payEntry>, marks: string[] | null = []) => {
    const r = await k.client.link.payCheck(draft);
    if (r.kind !== 'accepted') return r;
    await k.client.outbox.add({ ...draft, cmd: { ...draft.cmd!, ...(marks ? { localPrinted: marks } : {}) } as never });
    await k.client.link.sendPay(draft.opId);
    return r;
  };

  it('ikinci kasa taşıdıktan sonra mutfak ve ödeme fişleri yeni masayı gösterir', async () => {
    const items = new Map([['pide', { id: 'pide', name: 'Pide', price: 15000, taxRateBp: 1000, kind: 'ITEM', saleUnit: 'PIECE', groupIds: [], code: null } as never]]);
    const k = await kitchenPair({ waitForever: false, menu: () => ({ items, groups: new Map() }) });
    saveKit(billKit(), k.hub.store);
    k.hub.link.bindTableMoves(() => ({ multiTicket: false }));
    const ticketId = 'tk1';
    await k.client.engine.enqueue(entry({ ticketId, kind: 'OPEN', open: { id: ticketId, tableId: 'A', tableName: 'Eski Masa' } }));
    await k.client.engine.enqueue(entry({ ticketId, cmd: { type: 'MOVE_TABLE', fromTableId: 'A', tableId: 'B' } }));
    await k.client.engine.enqueue(entry({ ticketId, cmd: { type: 'ADD_ITEM', menuItemId: 'pide', quantity: 1 } }));
    await k.client.engine.enqueue(entry({ ticketId, cmd: { type: 'SEND' } }));
    await k.client.link.slow();
    await k.hub.link.fast();
    feed(k.client, k.hub, k.clock);
    await k.client.link.slow();
    const total = k.hub.link.view(ticketId)!.ticket.total;
    expect(total).toBe(15000);
    expect(await take(k, payEntry(ticketId, total, total))).toMatchObject({ kind: 'accepted' });
    await k.hub.link.fast();
    const jobs = k.till.jobs.flat();
    expect(jobs.map(j => j.kind)).toEqual(['KITCHEN', 'RECEIPT']);
    for (const job of jobs) {
      expect(JSON.stringify(job.document)).toContain('Teras 2');
      expect(JSON.stringify(job.document)).not.toContain('Eski Masa');
    }
  });

  it('iki aşama: ayırma ödeme yaratmaz; para alınınca kesin kayıt ana kasaya gider; eski hali gören kasa parayı almadan "kalan değişti" alır', async () => {
    const k = await kitchenPair();
    await known(k, 's1');
    const first = payEntry('s1', 30000, 30000, { tendered: 50000 });
    expect((await k.client.link.payCheck(first)).kind).toBe('accepted');
    expect(k.hub.outbox.entries().filter((e) => e.cmd?.type === 'PAY')).toEqual([]);
    await k.client.outbox.add({ ...first, cmd: { ...first.cmd!, localPrinted: [] } as never });
    await k.client.link.sendPay(first.opId);
    expect(k.client.outbox.byOp(first.opId)!.relay?.relayState).toBe('relayed');
    expect(k.hub.outbox.entries().filter((e) => e.cmd?.type === 'PAY').map((e) => e.opId)).toEqual([first.opId]);
    const b = await k.client.link.payCheck(payEntry('s1', 30000, 30000));
    expect(b).toMatchObject({ kind: 'rejected', response: { code: 'PAY_STALE', ticket: { id: 's1', paid: 30000 } } });
    // Kısmi: kalan 10 000 iken 10 000 → kabul; fazlası reddedilir.
    const k2 = await kitchenPair();
    await known(k2, 's2');
    expect((await take(k2, payEntry('s2', 20000, 30000))).kind).toBe('accepted');
    expect((await k2.client.link.payCheck(payEntry('s2', 15000, 10000))).kind).toBe('rejected');
    expect((await take(k2, payEntry('s2', 10000, 10000))).kind).toBe('accepted');
  });

  /** %10 indirimli: 300,00 yerine 270,00. */
  const discounted = (id: string) => ({ ...cloudTicket(id), total: 27000, remaining: 27000, discountTotal: 3000, discount: { type: 'PERCENT', value: 1000, maxAmount: null, amount: 3000, name: 'Öğrenci', reason: null, byName: null } }) as unknown as Ticket;

  it('indirimli adisyonda ayırma ve ödeme net tutarla geçer; istemci komuta eski ana kasanın bilmediği alan eklemez', async () => {
    const k = await kitchenPair();
    k.hub.engine.noteTicket(discounted('s6'));
    k.client.engine.noteTicket(discounted('s6'));
    await k.client.link.slow();
    expect(await k.client.link.payCheck(payEntry('s6', 30000, 30000))).toMatchObject({ kind: 'rejected', response: { code: 'PAY_STALE', ticket: { net: 27000, remaining: 27000 } } });
    expect(await take(k, payEntry('s6', 27000, 27000))).toMatchObject({ kind: 'accepted', response: { ticket: { net: 27000 } } });
    // Yayındaki (3b00f26a) ana kasanın kabul ettiği alanlar; fazlası 400 ile reddedilir.
    const known3b00 = {
      entry: ['opId', 'ticketId', 'kind', 'open', 'cmd', 'base', 'membershipId', 'staffName', 'createdAt', 'origin'],
      cmd: ['type', 'paymentMethodId', 'amount', 'mode', 'tendered', 'tip', 'expectedRemaining', 'localPrinted', 'reserve'],
      origin: ['terminalId', 'deviceTime', 'sig', 'epoch', 'terminalName'],
    };
    const pays = k.sent.filter((r) => r.entry.cmd?.type === 'PAY');
    expect(pays).toHaveLength(3);
    for (const r of pays) {
      expect(known3b00.entry).toEqual(expect.arrayContaining(Object.keys(r.entry)));
      expect(known3b00.cmd).toEqual(expect.arrayContaining(Object.keys(r.entry.cmd!)));
      expect(known3b00.origin).toEqual(expect.arrayContaining(Object.keys(r.entry.origin)));
    }
  });

  it('eski ana kasa: adisyonu yalnız yayından bilen kasada tutar kesin değildir; kendi sunucu kopyası olan kasa ondan öder', async () => {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    // 3b00f26a ana kasası: net yok, kalan = indirimsiz satır toplamı − ödenen.
    const old: HubTicket = { id: 's7', tableId: null, label: '#7', number: 7, version: 3, total: 30000, paid: 0, lockedBy: null, lines: [{ id: 'L1', name: 'Kebap', quantity: 1, note: null, total: 30000, menuItemId: 'kebap', unitPrice: 30000, taxRateBp: 1000 }] };
    const oldHub: RelayTransport = {
      async send(r) {
        const c = r.entry.cmd as { amount: number; expectedRemaining: number };
        const ok = c.expectedRemaining === 30000 && c.amount <= 30000;
        return { kind: 'response', latencyMs: 5, body: { v: 1, app: 'eski', opId: r.entry.opId, boot: 'eski', stateVersion: 1, ticket: old, ...(ok ? { result: 'accepted' } : { result: 'rejected', code: 'PAY_STALE', message: 'Hesap değişmiş: kalan 30000.' }) } };
      },
    };
    const client = device({ role: 'client', cloud, clock, transport: oldHub });
    await client.outbox.ready;
    await client.link.refresh();
    client.store.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: clock.t, ok: true, hubTerminalId: 'hub-1' }));
    client.store.setItem(HUB_KEYS.relayState, JSON.stringify({ v: 1, app: 'eski', boot: 'eski', version: 1, full: true, hub: { terminalId: 'hub-1', cloud: 'offline', pending: 0, conflicts: 0 }, tickets: [old], removed: [] }));
    await client.link.slow();
    expect(client.link.route).toBe('hub');
    expect(client.link.hubTicket('s7')).toMatchObject({ total: 30000, localPriceIssue: 'OLD_HUB' });
    // İndirimsiz olduğunu kendi kopyasından bilen kasa satışı durdurmaz.
    client.engine.noteTicket(cloudTicket('s7'));
    expect(client.link.hubTicket('s7')).toBeNull();
    expect((await client.link.payCheck(payEntry('s7', 30000, 30000))).kind).toBe('accepted');
    // Kopyasında indirim olan kasa net tutarı ister; eski ana kasa onaylayamaz, para alınmaz.
    client.engine.noteTicket({ ...discounted('s7'), version: 4 });
    const r = await client.link.payCheck(payEntry('s7', 27000, 27000));
    expect(r).toMatchObject({ kind: 'rejected', response: { code: 'PAY_STALE' } });
    // Yanıttaki brüt tutar ekrana kesin tutar olarak geçmez.
    expect(r.kind === 'rejected' && fromHubTicket(r.response.ticket!).localPriceIssue).toBe('OLD_HUB');
  });

  it('ana kasa yanıt vermezse kasiyer bekletilmez: kısa süre sonra "ulaşılamadı", ödeme cihaz kuyruğunda kalır', async () => {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    let sends = 0;
    const silent: RelayTransport = { async send() { sends++; clock.t += 1_000; return { kind: 'timeout' }; } };
    const hub = device({ role: 'hub', cloud, clock });
    const client = device({ role: 'client', cloud, clock, transport: silent });
    await Promise.all([hub.outbox.ready, client.outbox.ready]);
    await hub.link.refresh();
    await client.link.refresh();
    await hub.link.fast();
    feed(client, hub, clock);
    await client.link.slow();
    expect(client.link.route).toBe('hub');
    const started = clock.t;
    const r = await client.link.payCheck(payEntry('s3', 100, 100));
    expect(r).toEqual({ kind: 'unreachable' });
    expect(clock.t - started).toBeLessThanOrEqual(HUB_LIMITS.payCheckMs + 1_000);
    expect(sends).toBeGreaterThan(0);
  });

  it('eşitlenmiş ilk pay kuyrukta kalsa da fişte yöntemi kaybolmaz', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    const id = 'paid-first';
    const prior = payEntry(id, 10000, 30000);
    const base = { ...cloudTicket(id), paidTotal: 10000, remaining: 20000,
      appliedOps: [prior.opId.toLowerCase()],
      payments: [{ name: 'İlk ödeme', status: 'SUCCESS', amount: 10000 }] as Ticket['payments'] };
    k.hub.engine.noteTicket(base);
    k.client.engine.noteTicket(base);
    await k.hub.outbox.add(prior);
    await k.client.link.slow();
    expect((await take(k, payEntry(id, 20000, 20000), [])).kind).toBe('accepted');
    await k.hub.link.fast();
    const bills = k.till.jobs.flat().filter(j => j.kind === 'RECEIPT');
    expect(bills).toHaveLength(1);
    expect(JSON.stringify(bills[0].document?.lines)).toContain('İlk ödeme');
  });

  it('yalnız ödeme fişi belirsizse iki kasada da ödeme fişi uyarısı gösterilir', async () => {
    const k = await kitchenPair({ print: async () => ({}) });
    saveKit(billKit(), k.hub.store);
    await known(k, 's4');
    const draft = payEntry('s4', 30000, 30000);
    expect((await take(k, draft, [])).kind).toBe('accepted');
    await k.hub.link.fast();
    await k.client.link.slow();
    for (const notes of [k.notes.hub, k.notes.client]) {
      expect(notes.join(' ')).toMatch(/ödeme fişi.*belirsiz/i);
      expect(notes.join(' ')).not.toMatch(/mutfak fiş/i);
    }
  });

  it('ana kasa fişi eski yazıcı ayarı yerine kendi ödeme kaydındaki birimi kullanır', async () => {
    const k = await kitchenPair({ waitForever: false, paymentCurrency: 'USD' });
    saveKit({ ...billKit(), currency: 'TRY' }, k.hub.store);
    await known(k, 'birim');
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      const draft = payEntry('birim', 30000, 30000);
      expect((await take(k, draft, [])).kind).toBe('accepted');
      await new Promise(resolve => setTimeout(resolve, 0));
      await k.hub.link.fast();
      expect(k.till.jobs.flat().map(j => j.kind)).toEqual(['RECEIPT']);
      expect(render.mock.calls.at(-1)?.[2]).toMatchObject({ currency: 'USD', total: 30000 });
    } finally { render.mockRestore(); }
  });

  it('ana kasa farklı birimdeki adisyonun fişini basmaz ve sessizce geçmez', async () => {
    const k = await kitchenPair({ waitForever: false, paymentCurrency: 'USD' });
    saveKit(billKit(), k.hub.store);
    const sale = { ...cloudTicket('fark'), currency: 'EUR' };
    k.hub.engine.noteTicket(sale);
    k.client.engine.noteTicket(sale);
    await k.client.link.slow();
    const draft = payEntry('fark', 30000, 30000);
    expect((await take(k, draft, [])).kind).toBe('accepted');
    await new Promise(resolve => setTimeout(resolve, 0));
    await k.hub.link.fast();
    expect(k.till.jobs.flat()).toEqual([]);
    expect(k.notes.hub.join(' ')).toMatch(/Kapanış fişi basılamadı/);
  });

  it('özet gelen ilk bahşişten kuyruktaki ikinci bahşiş düşülmez', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    const id = 'tip-summary';
    const sale = { ...cloudTicket(id), paidTotal: 10000, tipTotal: 1200, remaining: 20000, payments: [] };
    k.hub.engine.noteTicket(sale);
    k.client.engine.noteTicket(sale);
    await k.client.link.slow();
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      expect((await take(k, payEntry(id, 10000, 20000, { tendered: 11000, tip: 1000 }), [])).kind).toBe('accepted');
      await k.hub.link.fast();
      expect((await take(k, payEntry(id, 10000, 10000, { tendered: 15000, tip: 1500 }), [])).kind).toBe('accepted');
      await k.hub.link.fast();
      const bills = render.mock.calls.filter(([, , data]) => 'kind' in data && data.kind === 'RECEIPT');
      expect(bills).toHaveLength(1);
      expect(bills[0][2]).toMatchObject({
        total: 30000, paidTotal: 30000,
        payments: [
          { name: 'Önceki ödemeler', amount: 10000, tip: 1200 },
          { amount: 10000, tip: 1000, change: 0 },
          { amount: 10000, tip: 1500, change: 3500 },
        ],
      });
    } finally { render.mockRestore(); }
  });

  it('ana kasa kesintide önceki pay ve son ödemenin bahşişlerini fişe iletir', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    const id = 'tip-parts';
    await known(k, id);
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      expect((await take(k, payEntry(id, 10000, 30000, { tendered: 11000, tip: 1000 }), [])).kind).toBe('accepted');
      await k.hub.link.fast();
      expect((await take(k, payEntry(id, 20000, 20000, { tendered: 25000, tip: 1500 }), [])).kind).toBe('accepted');
      await k.hub.link.fast();
      const bills = render.mock.calls.filter(([, , data]) => 'kind' in data && data.kind === 'RECEIPT');
      expect(bills).toHaveLength(1);
      expect(bills[0][2]).toMatchObject({
        total: 30000, paidTotal: 30000,
        payments: [{ amount: 10000, tip: 1000, change: 0 }, { amount: 20000, tip: 1500, change: 3500 }],
      });
    } finally { render.mockRestore(); }
  });

  it('ikinci kasanın bahşişli ödemesinde ana kasa fişi doğru para üstünü bir kez basar', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    await known(k, 's4');
    const draft = payEntry('s4', 30000, 30000, { tendered: 50000, tip: 3000 });
    expect((await take(k, draft, [])).kind).toBe('accepted');
    await new Promise(res => setTimeout(res, 0));
    await k.hub.link.fast();
    await k.client.link.sendPay(draft.opId);
    const jobs = k.till.jobs.flat();
    expect(jobs.map(job => job.kind)).toEqual(['RECEIPT']);
    expect(JSON.stringify(jobs[0].document)).toMatch(/Para üstü\s+170,00/);
  });

  it('yazıcısı olmayan ikinci kasanın fişini ana kasa basar (çekmeceyi açmaz); işaret iki kayda da yazılır, buluta bir kez', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    await known(k, 's4');
    const draft = payEntry('s4', 30000, 30000, { tendered: 50000 });
    expect((await take(k, draft, [])).kind).toBe('accepted');
    await new Promise((res) => setTimeout(res, 0));
    await k.hub.link.fast();
    const printed = k.till.jobs.flat();
    expect(printed.map((j) => j.kind)).toEqual(['RECEIPT']);
    const hubCmd = k.hub.outbox.byOp(draft.opId)!.cmd as { localPrinted?: string[] };
    expect(hubCmd.localPrinted).toEqual([`${OVEN}:RECEIPT`]);
    expect(k.hub.outbox.byOp(draft.opId)!.awaitMarks).toBeUndefined();
    await k.client.link.slow();
    expect((k.client.outbox.byOp(draft.opId)!.cmd as { localPrinted?: string[] }).localPrinted).toEqual([`${OVEN}:RECEIPT`]);
    expect(k.client.outbox.byOp(draft.opId)!.relay?.printPending).toBeUndefined();
    // Aynı kesin kayıt yeniden gelirse yeniden basılmaz.
    await k.client.link.sendPay(draft.opId);
    expect(k.till.jobs.flat()).toHaveLength(1);
  });

  const secenek = (optionId: string, name: string, priceDelta = 0) => ({ id: 'c-' + optionId, kind: 'OPTION', name, groupName: null, slotName: null, optionId, menuItemId: null,
    unitPrice: priceDelta, priceDelta, quantity: 1, unitQuantity: 1, total: priceDelta, children: [] });
  const gizli = { bill: ['az', 'kasar'], kitchen: ['az'] };
  const secenekli = [{ ...kebap, children: [secenek('az', 'Az pismis'), secenek('kasar', 'Kasar', 500), secenek('aci', 'Acili')] }] as unknown as Ticket['lines'];

  it('ikinci kasanın kapanış fişinde gizlenen ücretsiz seçenek yazılmaz, ücretlisi ve ötekiler yazılır', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit({ ...billKit(), hiddenOptions: gizli }, k.hub.store);
    const t = { ...cloudTicket('s4g'), lines: secenekli };
    k.hub.engine.noteTicket(t);
    k.client.engine.noteTicket(t);
    await k.client.link.slow();
    expect((await take(k, payEntry('s4g', 30000, 30000), [])).kind).toBe('accepted');
    await new Promise((res) => setTimeout(res, 0));
    await k.hub.link.fast();
    const [receipt] = k.till.jobs.flat().filter((j) => j.kind === 'RECEIPT');
    const text = JSON.stringify(receipt.document);
    expect(text).toContain('Kasar');
    expect(text).toContain('Acili');
    expect(text).not.toContain('Az pismis');
  });

  it('yayından okunan adisyonu kendi yazıcısından basan kasa da gizlenen seçeneği yazmaz; eski ana kasada ad değişmez', () => {
    const view = hubView({ ...cloudTicket('s4h'), lines: secenekli }, [], () => undefined);
    const seen = fromHubTicket(view.ticket as HubTicket);
    expect(seen.lines[0].name).toBe(`${kebap.name} (Az pismis, Kasar, Acili)`);
    expect(toLocalLines(seen.lines)[0]).toMatchObject({ name: kebap.name, children: [{ name: 'Az pismis', optionId: 'az', paid: false }, { name: 'Kasar', optionId: 'kasar', paid: true }, { name: 'Acili', optionId: 'aci', paid: false }] });
    expect(toLocalLines([{ ...seen.lines[0], name: 'Kebap porsiyon' }])[0]).toMatchObject({ name: 'Kebap porsiyon', children: [] });
    const old = { ...view.ticket, lines: view.ticket.lines.map(({ optionRefs: _yok, ...l }) => l) } as HubTicket;
    expect(toLocalLines(fromHubTicket(old).lines)[0]).toMatchObject({ name: `${kebap.name} (Az pismis, Kasar, Acili)`, children: [] });
  });

  it('kendi yazıcısından bastıysa ana kasa basmaz, işareti kaydına yazar; işaretsiz kayıtta bekleme süre dolunca "fiş belirsiz" uyarısı', async () => {
    const k = await kitchenPair();
    saveKit(billKit(), k.hub.store);
    await known(k, 's5');
    const draft = payEntry('s5', 30000, 30000);
    const mark = '33333333-3333-4333-8333-333333333333:RECEIPT';
    expect((await take(k, draft, [mark, 'DRAWER'])).kind).toBe('accepted');
    expect(k.till.jobs).toEqual([]);
    expect((k.hub.outbox.byOp(draft.opId)!.cmd as { localPrinted?: string[] }).localPrinted).toEqual([mark, 'DRAWER']);
    expect(k.hub.link.holds(k.hub.outbox.byOp(draft.opId)!)).toBe(false);
    // İşaretsiz kesin kayıt (eski istemci): ana kasa en çok `payMarkWaitMs` bekler, sonra uyarır ve bırakır.
    const k3 = await kitchenPair();
    await known(k3, 's6');
    const lone = payEntry('s6', 100, 30000);
    expect((await take(k3, lone, null)).kind).toBe('accepted');
    const held = k3.hub.outbox.byOp(lone.opId)!;
    expect(k3.hub.link.holds(held)).toBe(true);
    k3.clock.t += HUB_LIMITS.payMarkWaitMs + 1;
    expect(k3.hub.link.holds(held)).toBe(false);
    expect(k3.notes.hub.join('\n')).toMatch(/Fiş belirsiz/);
  });
});

describe('ikinci kasanın ekranı yeniden kurulurken geciken ana kasa yanıtı', () => {
  /** Beklemeler elle ilerler: hangi ekranın önce baktığı makinenin hızına bağlı değildir. */
  function bekleme() {
    const sirada: (() => void)[] = [];
    return {
      sleep: () => new Promise<void>((r) => { sirada.push(r); }),
      ilerlet: async () => { for (const r of sirada.splice(0)) r(); await dur(); },
    };
  }
  const dur = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

  async function sahne() {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    const hub = device({ role: 'hub', cloud, clock });
    await hub.outbox.ready;
    await hub.link.refresh();
    hub.engine.noteTicket({ id: 's9', number: 9, status: 'OPEN', version: 3, total: 7500, paidTotal: 0, pendingTotal: 0, tableId: null, orderType: 'TAKEAWAY', openedAt: '2026-12-20T09:00:00.000Z', lines: [{ id: 'L1', menuItemId: 'tost', name: 'Tost', quantity: 1, note: null, unitPrice: 7500, total: 7500, displayTotal: 7500, taxRateBp: 1000, children: [] }] } as unknown as Ticket);
    await hub.link.fast();
    const db = memoryDb();
    const store = memStore();
    /** Aynı kasada (aynı depo ve kayıtlar) ekranı kurar; gerçek `localStorage` kanalı kullanılır. */
    const ekran = async () => {
      const b = bekleme();
      shellUp(store, clock.t);
      const d = device({ role: 'client', cloud, clock, db, store, sleep: b.sleep });
      await d.outbox.ready;
      // Bekleyen kayıt varsa bu turlar ana kasa yanıtını bekler; test onları ayrıca ilerletir.
      void d.link.refresh();
      await dur();
      feed(d, hub, clock);
      void d.link.slow();
      await dur();
      expect(d.link.route).toBe('hub');
      return { ...d, ilerlet: b.ilerlet };
    };
    const kuyruk = () => JSON.parse(store.getItem(HUB_KEYS.relayQueue) ?? '[]') as { opId: string; request: CommandRequest }[];
    /** Kabuk isteği alır ve ana kasaya götürür; yanıt `teslim` çağrılana kadar yoldadır. */
    const al = async () => {
      const q = kuyruk();
      store.setItem(HUB_KEYS.relayQueue, '[]');
      const yanit: Record<string, unknown> = {};
      for (const { opId, request } of q) {
        const body = { ...request, entry: { ...request.entry, origin: { ...request.entry.origin, sig: SIG } } };
        hub.store.setItem(HUB_KEYS.inbox, JSON.stringify([{ requestId: request.requestId, path: '/v1/komut', device: 'kasa-2', body, at: clock.t }]));
        await hub.link.fast();
        yanit[opId] = JSON.parse(hub.store.getItem(HUB_KEYS.outbox)!)[request.requestId].body;
      }
      return { sayi: q.length, teslim: () => store.setItem(HUB_KEYS.relayResults, JSON.stringify(Object.fromEntries(Object.entries(yanit).map(([id, body]) => [id, { kind: 'response', body, latencyMs: 5, at: clock.t }])))) };
    };
    const odeme = entry({ ticketId: 's9', cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 2500, mode: 'AMOUNT', tendered: 2500, expectedRemaining: 7500, localPrinted: [] } as never });
    return { clock, hub, store, ekran, kuyruk, al, odeme };
  }

  it('kapanan ekran, yeni ekranın beklediği ödeme yanıtını tüketmez; ana kasada tek ödeme kalır', async () => {
    const k = await sahne();
    const eski = await k.ekran();
    await eski.outbox.add(k.odeme);
    void eski.link.sendPay(k.odeme.opId);
    await dur();
    const ilk = await k.al();
    expect(ilk.sayi).toBe(1);
    eski.link.stop();

    const yeni = await k.ekran();
    void yeni.link.sendPay(k.odeme.opId);
    await dur();
    expect(k.kuyruk().map((q) => q.opId)).toEqual([k.odeme.opId]);
    const ikinci = await k.al();
    ikinci.teslim();
    // En kötü sıra: önce kapanmış ekranın okuyucusu uyanır.
    await eski.ilerlet();
    await yeni.ilerlet();
    expect(yeni.outbox.byOp(k.odeme.opId)!.relay?.relayState).toBe('relayed');
    expect(k.hub.outbox.entries().filter((e) => e.cmd?.type === 'PAY').map((e) => e.opId)).toEqual([k.odeme.opId]);
  });

  it('kapanan ekranın süresi dolunca yeni ekranın kuyruktaki isteği geri çekilmez', async () => {
    const k = await sahne();
    const eski = await k.ekran();
    await eski.outbox.add(k.odeme);
    void eski.link.sendPay(k.odeme.opId);
    await dur();
    eski.link.stop();
    k.clock.t += 7_000;
    const yeni = await k.ekran();
    void yeni.link.sendPay(k.odeme.opId);
    await dur();
    k.clock.t += 1_500;
    await eski.ilerlet();
    expect(k.kuyruk().map((q) => q.opId)).toEqual([k.odeme.opId]);
    (await k.al()).teslim();
    await yeni.ilerlet();
    expect(yeni.outbox.byOp(k.odeme.opId)!.relay?.relayState).toBe('relayed');
  });

  it('kapanan ekran yanıtsız kalan ödemeyi kendi başına yeniden göndermez', async () => {
    const k = await sahne();
    const eski = await k.ekran();
    await eski.outbox.add(k.odeme);
    void eski.link.sendPay(k.odeme.opId);
    await dur();
    expect((await k.al()).sayi).toBe(1);
    eski.link.stop();
    k.clock.t += 20_000;
    for (let i = 0; i < 4; i++) await eski.ilerlet();
    expect(k.kuyruk()).toEqual([]);
  });
});

it.each([false, true])('tür komutu eski ana kasaya gitmez, diğer masayı durdurmaz (destek %s)', async supported => {
  const { hub, client, clock, sent } = await pair();
  const first = uuid(), second = uuid();
  await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: first, open: { id: first } }));
  const selection = await client.engine.enqueue(entry({ ticketId: first, cmd: { type: 'SET_INFO', typeName: 'Üye' } }));
  await client.engine.enqueue(entry({ ticketId: first, cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
  await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: second, open: { id: second } }));
  await client.engine.enqueue(entry({ ticketId: second, cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
  feed(client, hub, clock);
  if (!supported) {
    const legacy = JSON.parse(client.store.getItem(HUB_KEYS.relayState)!);
    delete legacy.hub.orderTypes;
    client.store.setItem(HUB_KEYS.relayState, JSON.stringify(legacy));
  }
  await client.link.slow();
  expect(client.link.route).toBe('hub');
  expect(client.link.snapshot().light).toBe('green');
  expect(sent.filter(r => r.entry.ticketId === first).map(r => r.entry.cmd?.type ?? 'OPEN'))
    .toEqual(supported ? ['OPEN', 'SET_INFO', 'ADD_ITEM'] : ['OPEN']);
  expect(sent.filter(r => r.entry.ticketId === second).map(r => r.entry.cmd?.type ?? 'OPEN')).toEqual(['OPEN', 'ADD_ITEM']);
  if (!supported) expect(client.outbox.byOp(selection.opId)?.relay).toBeUndefined();
});

it.each([false, true])('menü dışı kalem eski ana kasaya gitmez, diğer masayı durdurmaz (destek %s)', async supported => {
  const { hub, client, clock, sent } = await pair();
  const first = uuid(), second = uuid();
  await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: first, open: { id: first } }));
  const selection = await client.engine.enqueue(entry({ ticketId: first, cmd: { type: 'ADD_ITEM', customItem: { name: 'Pasta', price: 1000, taxRateBp: 1000 } } }));
  await client.engine.enqueue(entry({ ticketId: first, cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
  await client.engine.enqueue(entry({ kind: 'OPEN', ticketId: second, open: { id: second } }));
  await client.engine.enqueue(entry({ ticketId: second, cmd: { type: 'ADD_ITEM', menuItemId: 'latte' } }));
  feed(client, hub, clock);
  if (!supported) {
    const legacy = JSON.parse(client.store.getItem(HUB_KEYS.relayState)!);
    delete legacy.hub.customItems;
    client.store.setItem(HUB_KEYS.relayState, JSON.stringify(legacy));
  }
  await client.link.slow();
  expect(client.link.route).toBe('hub');
  expect(client.link.snapshot().light).toBe('green');
  expect(sent.filter(r => r.entry.ticketId === first).map(r => r.entry.cmd?.type ?? 'OPEN'))
    .toEqual(supported ? ['OPEN', 'ADD_ITEM', 'ADD_ITEM'] : ['OPEN']);
  expect(sent.filter(r => r.entry.ticketId === second).map(r => r.entry.cmd?.type ?? 'OPEN')).toEqual(['OPEN', 'ADD_ITEM']);
  if (!supported) expect(client.outbox.byOp(selection.opId)?.relay).toBeUndefined();
});

describe('kesintide indirim, ikram ve iptal: iki kasa aynı tutarı görür', () => {
  const urun = (id: string, price: number) => [id, { id, name: id, price, taxRateBp: 1000, kind: 'ITEM', saleUnit: 'PIECE', groupIds: [], code: null } as never] as const;
  const items = new Map([urun('pide', 15_000), urun('ayran', 3_000)]);
  const REASON = { reason: 'Sebep' };
  type Kasalar = Awaited<ReturnType<typeof kitchenPair>>;
  /** Ana kasada açılmış, mutfağa gitmiş 3 pide (450,00). */
  async function salon() {
    const k = await kitchenPair({ waitForever: false, menu: () => ({ items, groups: new Map() }) });
    const own = (over: Partial<NewOutboxEntry>) => k.hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'tk1', ...over }));
    await own({ kind: 'OPEN', open: { id: 'tk1', tableId: 'A', tableName: 'Masa 1' } });
    const add = await own({ cmd: { type: 'ADD_ITEM', menuItemId: 'pide', quantity: 3 } });
    await own({ cmd: { type: 'SEND' } });
    await tur(k);
    return { ...k, pide: `tmp-${add.opId}` };
  }
  async function tur(k: Kasalar) {
    await k.hub.link.slow();
    await k.hub.link.fast();
    feed(k.client, k.hub, k.clock);
    await k.client.link.slow();
    await k.hub.link.fast();
    feed(k.client, k.hub, k.clock);
    await k.client.link.slow();
  }
  /** İkinci kasanın ekranı: yayın ve kendi kuyruğu. */
  const ekran = (k: Kasalar) => applyOptimistic(k.client.link.hubTicket('tk1'), k.client.outbox.forTicket('tk1').flatMap(e => e.cmd
    ? [{ opId: e.opId, cmd: e.cmd, createdAt: e.createdAt, queued: true, outbox: true, discountRule: e.discountRule }] : []), items)!;
  const net = (k: Kasalar) => k.hub.link.view('tk1')!.ticket.net;
  const ikinci = async (k: Kasalar, cmd: Record<string, unknown>, over: Partial<NewOutboxEntry> = {}) => {
    const e = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { ...REASON, ...cmd } as never, ...over }));
    await tur(k);
    return e;
  };

  it('ana kasanın indirimi ikinci kasada da görünür', async () => {
    const k = await salon();
    const e = entry({ terminalId: 'hub-1', ticketId: 'tk1', cmd: { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, offlineAmount: 4_500, ...REASON } as never });
    await k.hub.link.localMoney(e, () => k.hub.engine.enqueue(e));
    await tur(k);
    expect(net(k)).toBe(40_500);
    expect(ekran(k)).toMatchObject({ total: 40_500, discount: { amount: 4_500 } });
  });

  it('ikinci kasanın bir adet iptali bir kez düşer', async () => {
    const k = await salon();
    expect(k.client.link.snapshot().moneyOps).toBe(true);
    const e = await ikinci(k, { type: 'VOID_LINE', lineId: k.pide, quantity: 1, offlineAmount: 15_000 });
    expect(k.client.outbox.byOp(e.opId)?.relay?.relayState).toBe('relayed');
    expect(net(k)).toBe(30_000);
    expect(ekran(k)).toMatchObject({ total: 30_000, lines: [{ quantity: 2 }] });
  });

  it('ikinci kasa kendi eklediği kalemin bir adedini iptal edince de tutar aynı kalır', async () => {
    const k = await salon();
    const add = await ikinci(k, { type: 'ADD_ITEM', menuItemId: 'ayran', quantity: 2, reason: undefined });
    await ikinci(k, { type: 'SEND', reason: undefined });
    await ikinci(k, { type: 'WASTE_LINE', lineId: `tmp-${add.opId}`, quantity: 1, offlineAmount: 3_000 });
    expect(net(k)).toBe(48_000);
    expect(ekran(k).total).toBe(48_000);
  });

  it('kısmi ikramdan doğan parça tek görünür ve üzerinde işlem yapılamaz', async () => {
    const k = await salon();
    const e = await ikinci(k, { type: 'TREAT', lineId: k.pide, quantity: 1, offlineAmount: 15_000 });
    expect(net(k)).toBe(30_000);
    const seen = ekran(k);
    expect(seen.total).toBe(30_000);
    expect(seen.lines.filter(l => l.treat).map(l => [l.id, l.quantity])).toEqual([[`tmp-${e.opId}`, 1]]);
    const next = await ikinci(k, { type: 'SET_NOTE', lineId: `tmp-${e.opId}`, note: 'x', reason: undefined });
    expect(k.hub.outbox.byOp(next.opId)).toBeUndefined();
  });

  it('birleşen kalemde ikram iki kasada aynı tutarı verir', async () => {
    const k = await salon();
    const base = await k.hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'ayran', quantity: 1 } }));
    await tur(k);
    await ikinci(k, { type: 'ADD_ITEM', menuItemId: 'ayran', quantity: 1, reason: undefined });
    expect(k.hub.link.view('tk1')!.lines).toHaveLength(2);
    await ikinci(k, { type: 'TREAT', lineId: `tmp-${base.opId}`, quantity: 2, offlineAmount: 6_000 });
    expect(net(k)).toBe(45_000);
    expect(ekran(k).total).toBe(45_000);
  });

  it('tanımlı indirimin kuralı ana kasaya imzalı komutun dışında gider', async () => {
    const k = await salon();
    const rule = { type: 'PERCENT' as const, value: 5000, maxAmount: 10_000, name: 'Personel' };
    const e = await ikinci(k, { type: 'DISCOUNT', discountId: 'd1', offlineAmount: 10_000 }, { discountRule: rule });
    expect(k.sent.find(r => r.entry.opId === e.opId)?.entry).toMatchObject({ discountRule: rule, cmd: { type: 'DISCOUNT', discountId: 'd1', offlineAmount: 10_000 } });
    expect(k.sent.find(r => r.entry.opId === e.opId)?.entry.cmd).not.toHaveProperty('discountRule');
    expect(net(k)).toBe(35_000);
    expect(ekran(k)).toMatchObject({ total: 35_000, discount: { name: 'Personel' } });
  });

  it.each([
    ['tutar farklıysa', async () => undefined, { type: 'TREAT', quantity: 1, offlineAmount: 14_000 }],
    ['ödeme alınmışsa', async (k: Kasalar) => { await k.hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'tk1', cmd: { type: 'PAY', paymentMethodId: 'n', amount: 5_000, mode: 'AMOUNT' } as never })); }, { type: 'VOID_LINE', quantity: 1, offlineAmount: 15_000 }],
    ['ana kasada zaten indirim varsa', async (k: Kasalar) => { await k.hub.engine.enqueue(entry({ terminalId: 'hub-1', ticketId: 'tk1', cmd: { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, offlineAmount: 4_500, ...REASON } as never })); }, { type: 'DISCOUNT', lineId: undefined, discountType: 'PERCENT', discountValue: 1000, offlineAmount: 4_500 }],
  ] as const)('%s ana kasa reddeder, kayıt ikinci kasanın kuyruğundan düşer', async (_ad, once, cmd) => {
    const k = await salon();
    await once(k);
    const before = net(k);
    const e = await ikinci(k, { lineId: k.pide, ...cmd });
    expect(k.hub.outbox.byOp(e.opId)).toBeUndefined();
    expect(k.client.outbox.byOp(e.opId)).toBeUndefined();
    expect(net(k)).toBe(before);
    expect(sendResponse(k, e.opId)).toMatchObject({ result: 'rejected', code: 'MONEY_REFUSED' });
  });

  it('karışık sırada ekleme, gönderme, iptal, ikram ve indirimde iki kasa hep aynı tutarı gösterir', async () => {
    let done = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let x = seed * 7919;
      const pick = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n; };
      const k = await salon();
      const log: string[] = [];
      for (let step = 0; step < 9; step++) {
        const client = pick(2) === 1;
        // Ana kasa da ikinci kasa da kendi ekranındaki hesaba göre işlem yapar.
        const view = client ? ekran(k) : fromHubTicket(k.hub.link.view('tk1')!.ticket);
        const l = view.lines[pick(Math.max(1, view.lines.length))];
        const q = l ? 1 + pick(l.quantity) : 1;
        const cmd = [
          { type: 'ADD_ITEM', menuItemId: pick(2) ? 'pide' : 'ayran', quantity: 1 + pick(3) },
          { type: 'SEND' },
          l && { type: 'VOID_LINE', lineId: l.id, quantity: q, ...REASON },
          l && { type: 'TREAT', lineId: l.id, quantity: q, ...REASON },
          l && { type: 'WASTE_LINE', lineId: l.id, quantity: q, ...REASON },
          { type: 'DISCOUNT', ...(l && pick(2) ? { lineId: l.id } : {}), discountType: 'PERCENT', discountValue: 1500, ...REASON },
        ][pick(6)] as { type: string } | undefined;
        if (!cmd) continue;
        let full = cmd as Record<string, unknown>;
        if (isMoneyType(cmd.type)) {
          const quote = quoteMoney(cmd as never, view, []);
          if ('reason' in quote) continue;
          full = { ...cmd, offlineAmount: quote.amount };
        }
        const e = entry({ terminalId: client ? 'kasa-2' : 'hub-1', ticketId: 'tk1', cmd: full as never });
        if (client) await k.client.engine.enqueue(e);
        else if (isMoneyType(cmd.type)) { if (!await k.hub.link.localMoney(e, () => k.hub.engine.enqueue(e)).catch(() => null)) continue; }
        else await k.hub.engine.enqueue(e);
        await tur(k);
        if (isMoneyType(cmd.type) && k.hub.outbox.byOp(e.opId)) done++;
        log.push(`${client ? 'ikinci' : 'ana'} ${JSON.stringify(full)}`);
        const main = k.hub.link.view('tk1')!.ticket;
        expect({ total: ekran(k).total, lines: ekran(k).lines.reduce((n, r) => n + r.quantity, 0) }, `${seed}: ${log.join(' | ')}`)
          .toEqual({ total: main.net, lines: main.lines.reduce((n, r) => n + r.quantity, 0) });
      }
    }
    expect(done).toBeGreaterThan(60);
  });

  it('ikinci kasa para alırken ana kasa tutarı değiştiremez', async () => {
    const k = await salon();
    const pay = entry({ ticketId: 'tk1', cmd: { type: 'PAY', paymentMethodId: 'n', amount: 45_000, mode: 'AMOUNT', expectedRemaining: 45_000 } as never });
    expect((await k.client.link.payCheck(pay)).kind).toBe('accepted');
    const e = entry({ terminalId: 'hub-1', ticketId: 'tk1', cmd: { type: 'TREAT', lineId: k.pide, quantity: 1, offlineAmount: 15_000, ...REASON } as never });
    const commit = vi.fn();
    await expect(k.hub.link.localMoney(e, commit)).rejects.toMatchObject({ code: 'MONEY_REFUSED' });
    expect(commit).not.toHaveBeenCalled();
  });

  it('bu işlemleri tanımayan eski ana kasaya gönderilmez, arkasındaki işlem de bekler', async () => {
    const k = await salon();
    delete k.client.link.mirror.hub!.moneyOps;
    const sent = k.sent.length;
    const e = await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'VOID_LINE', lineId: k.pide, quantity: 1, offlineAmount: 15_000, ...REASON } as never }));
    await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'x' } }));
    await k.client.link.pump();
    expect(k.sent).toHaveLength(sent);
    expect(k.client.outbox.byOp(e.opId)?.state).toBe('queued');
  });
});
