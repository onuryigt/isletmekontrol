import { describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketLine } from '../../../lib/pos';
import { defaultBlocks } from '../../../lib/printRender/receipt-blocks';
import { memoryDb } from '../offline/idb';
import { type PrintKit, saveKit } from '../offline/localPrint';
import type { TillJob, TillResult } from '../offline/tillPrint';
import { type NewOutboxEntry, Outbox, type OutboxEntry } from '../offline/outbox';
import { type OpenBody, type ReplayCommandBody, type ReplayOp, type ReplayResult, PAY_RACE_MAX_ATTEMPTS, SyncEngine, type SyncTransport } from '../offline/sync';
import { fromHubTicket } from '../offline/hub/adapt';
import { HUB_KEYS } from '../offline/hub/channel';
import { type RelayTransport, toHubEntry } from '../offline/hub/client';
import { type HubAssignment, HubLink, type HubLinkDeps, relayable } from '../offline/hub/link';
import { type CommandRequest, HUB_LIMITS, type HubTicket } from '../offline/hub/protocol';
import { answerState, idbRelayLog, type HubStateRecord, payStale } from '../offline/hub/server';
import { memStore, uuid } from '../offline/hub/testkit';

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
  printTill?: HubLinkDeps['printTill'];
  printWait?: HubLinkDeps['printWait'];
  terminalName?: string;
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
      await engine.enqueue(e);
    },
    assignTempNumber: async () => ++temp,
    knownTicket: (id) => engine.knownTicket(id),
    knownTickets: () => engine.knownTickets(),
    localTicket: (e: OutboxEntry) => ({ id: e.ticketId, number: 0, status: 'OPEN', version: 0, lines: [], tableId: e.open?.tableId ?? null, tempNumber: e.open?.tempNumber }) as unknown as Ticket,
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

async function kitchenPair(o: { barHere?: boolean; fail?: string[]; waitForever?: boolean } = {}) {
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const cloud = fakeCloud();
  const sent: CommandRequest[] = [];
  const till = fakeTill(o.fail);
  const notes: { hub: string[]; client: string[] } = { hub: [], client: [] };
  const hub = device({ role: 'hub', cloud, clock, printTill: till.printTill, printWait: o.waitForever === false ? async () => undefined : () => new Promise<void>(() => undefined), notify: (_s, t) => notes.hub.push(t) });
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


/** Sunucu kuralı (kitchen.service.ts flushPrints): işaret yoksa ya da adet tutmuyorsa fişi yeniden basar. */
describe('denet2 fiş', () => {
  const unknown = (jobs: TillJob[][]) => async (js: TillJob[]): Promise<Record<string, TillResult>> => {
    jobs.push(js);
    return Object.fromEntries(js.map(j => [j.id, { ok: false, code: 'DELIVERY_UNKNOWN', error: 'yanıt yok', at: 0 }]));
  };
  async function pairUnknown() {
    const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
    const cloud = fakeCloud();
    const sent: CommandRequest[] = [];
    const jobs: TillJob[][] = [];
    const notes: { hub: string[]; client: string[] } = { hub: [], client: [] };
    const hub = device({ role: 'hub', cloud, clock, printTill: unknown(jobs), printWait: () => new Promise<void>(() => undefined), notify: (_s, t) => notes.hub.push(t) });
    const client = device({ role: 'client', cloud, clock, transport: shellTransport(() => hub, clock, sent), terminalName: 'Kasa 2', notify: (_s, t) => notes.client.push(t) });
    saveKit(hubKit(true), hub.store);
    await Promise.all([hub.outbox.ready, client.outbox.ready]);
    await hub.link.refresh(); await client.link.refresh(); await hub.link.fast();
    feed(client, hub, clock);
    return { clock, cloud, hub, client, sent, till: { jobs }, notes };
  }

  it('A1 ana kasanın yazıcısı sonucu bildirmezse mutfak fişi "basılmadı" sayılıp sunucudan ikinci kez istenmez', async () => {
    const k = await pairUnknown();
    const op = await orderAndSend(k as never);
    await k.client.link.slow();
    const cmd = k.hub.outbox.byOp(op.opId)!.cmd as { localPrinted?: string[] };
    k.hub.flags.offline = false;
    await k.hub.engine.drain();
    const body = k.cloud.st.bodies.find(b => b.clientOpId === op.opId) as { localPrinted?: string[] };
    console.log('A1', JSON.stringify({ yaziciyaGiden: k.till.jobs.flat().length, kayit: cmd.localPrinted, buluta: body?.localPrinted, notes: k.notes }));
    expect(body.localPrinted ?? []).toEqual([`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`]);
  });

  it('A2 aynı durumda PAY yolu (karşılaştırma)', async () => {
    const k = await pairUnknown();
    saveKit(billKit(), k.hub.store);
    await known(k, 'p1');
    const d = payEntry('p1', 30000, 30000);
    await take(k, d, []);
    await new Promise(r => setTimeout(r, 5));
    console.log('A2', JSON.stringify({ kayit: (k.hub.outbox.byOp(d.opId)!.cmd as { localPrinted?: string[] }).localPrinted, notes: k.notes }));
    expect((k.hub.outbox.byOp(d.opId)!.cmd as { localPrinted?: string[] }).localPrinted).toEqual([`${OVEN}:RECEIPT`]);
  });

  it('A3 iki pay iki kasadan: ana kasa kuyruğundaki ilk pay fişte görünür, tek fiş', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    await known(k, 'p2');
    await k.hub.outbox.add(payEntry('p2', 10000, 30000));
    await k.hub.link.fast(); await k.client.link.slow();
    const d = payEntry('p2', 20000, 20000);
    const r = await take(k, d, []);
    await new Promise(x => setTimeout(x, 5));
    const bills = k.till.jobs.flat().filter(j => j.kind === 'RECEIPT');
    console.log('A3', r.kind, bills.length, JSON.stringify(bills[0]?.document?.lines).slice(0, 3000));
    expect(bills).toHaveLength(1);
  });

  it('A4 sunucuda bekleyen kart payı varken son nakit: fiş yok, uyarı var mı', async () => {
    const k = await kitchenPair({ waitForever: false });
    saveKit(billKit(), k.hub.store);
    const t = { ...cloudTicket('p3'), pendingTotal: 10000, remaining: 20000 };
    k.hub.engine.noteTicket(t); k.client.engine.noteTicket(t);
    await k.hub.link.fast(); await k.client.link.slow();
    const d = payEntry('p3', 20000, 20000);
    const r = await take(k, d, []);
    await new Promise(x => setTimeout(x, 5));
    console.log('A4', r.kind, JSON.stringify(k.till.jobs.flat().map(j => j.kind)), JSON.stringify(k.notes), JSON.stringify(k.hub.outbox.byOp(d.opId)?.cmd));
  });

  it('A5 aynı anda iki kez fiş sonucu (yinelenen kesin kayıt) tek fiş basar', async () => {
    const k = await kitchenPair({ waitForever: false });
    k.till.st.hold = true;
    saveKit(billKit(), k.hub.store);
    await known(k, 'p4');
    const d = payEntry('p4', 30000, 30000);
    const a = take(k, d, []);
    await new Promise(x => setTimeout(x, 5));
    await Promise.all([k.client.link.sendPayMarks(d.opId), k.client.link.sendPayMarks(d.opId)]);
    k.till.release();
    await a; await new Promise(x => setTimeout(x, 5));
    console.log('A5', k.till.jobs.flat().length);
    expect(k.till.jobs.flat()).toHaveLength(1);
  });

  it('A6 mutfak yazıcısı yanıtsız ilk gönderimden sonra ikinci gönderim ilk ürünleri yeniden basmaz', async () => {
    const k = await pairUnknown();
    await orderAndSend(k as never);
    await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'ADD_ITEM', menuItemId: 'pide', quantity: 1 } }));
    await k.client.engine.enqueue(entry({ ticketId: 'tk1', cmd: { type: 'SEND', holdCourses: false } as never }));
    await k.client.link.slow();
    console.log('A6', JSON.stringify(k.till.jobs.map(js => js.map(j => [j.printer.name, j.qty]))));
    expect(k.till.jobs[1].map(j => j.qty)).toEqual([1]);
  });
});
