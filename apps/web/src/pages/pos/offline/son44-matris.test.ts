import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { IDBFactory } from 'fake-indexeddb';

import { createPosDb, memoryDb, type PosDb } from './idb';
import { type NewOutboxEntry, Outbox } from './outbox';
import { type CashDiffBody, remainingPaymentId, lineMapFor, mapAddedLines, type OpStatus, type OpenBody, type ReplayCommandBody, type ReplayOp, type ReplayResult, SyncEngine, type SyncDeps, type SyncEvent, type SyncTransport } from './sync';

const uuid = () => crypto.randomUUID();

/** Sürüm tutan, clientOpId tekrarını tek uygulayan sahte sunucu. */
function fakeServer() {
  const tickets = new Map<string, Ticket>();
  const seen = new Map<string, Ticket>();
  const calls: string[] = [];
  const replays: ReplayOp[][] = [];
  let seq = 0;
  let n = 49;
  const st = {
    replaySupported: true,
    /** Ağ kesik: her istek TypeError. */
    down: false,
    /** Oturum düştü. */
    unauthorized: false,
    /** Belirli ürün reddedilir. */
    reject: new Set<string>(),
    /** Sunucu istemci kimliğini kullanmaz (eski sunucu). */
    ignoreId: false,
    /** POS-10a sunucusu: ADD_ITEM sonucu `addedLineIds` taşır. */
    addedIds: false,
  };
  const added = new Map<string, string[]>();
  const guard = () => {
    if (st.down) throw new TypeError('Failed to fetch');
    if (st.unauthorized) throw new ApiError(401, 'Oturum düştü.', 'POS_SESSION_REQUIRED');
  };
  function open(body: OpenBody) {
    if (seen.has(body.clientOpId)) return { ticket: seen.get(body.clientOpId)!, duplicate: true };
    const id = !st.ignoreId && body.id ? body.id : `srv-${++n}`;
    const t = { id, number: ++n, version: 1, status: 'OPEN', lines: [], tableId: body.tableId ?? null } as unknown as Ticket;
    tickets.set(id, t);
    seen.set(body.clientOpId, t);
    return { ticket: t, duplicate: false };
  }
  const withIds = (opId: string, r: { ticket: Ticket; duplicate: boolean }) => (st.addedIds && added.has(opId) ? { ...r, addedLineIds: added.get(opId) } : r);
  function command(id: string, body: ReplayCommandBody): { ticket: Ticket; duplicate: boolean; addedLineIds?: string[] } {
    if (seen.has(body.clientOpId)) return withIds(body.clientOpId, { ticket: seen.get(body.clientOpId)!, duplicate: true });
    const t = tickets.get(id);
    if (!t) throw new ApiError(404, 'Adisyon bulunamadı.', 'TICKET_NOT_FOUND');
    if (t.status !== 'OPEN') throw new ApiError(409, 'Adisyon kapalı.', 'TICKET_CLOSED', { ticket: t });
    if (body.version !== t.version) throw new ApiError(409, 'Adisyon başka bir işlemle değişti.', 'TICKET_VERSION', { ticket: t });
    let lines = [...t.lines];
    if (body.type === 'ADD_ITEM') {
      if (st.reject.has(body.menuItemId!)) throw new ApiError(400, 'Ürün satışta değil.', 'POS_ITEM_NOT_FOUND');
      const i = lines.findIndex((l) => l.menuItemId === body.menuItemId);
      if (i >= 0) lines[i] = { ...lines[i], quantity: lines[i].quantity + (body.quantity ?? 1) };
      else lines.push({ id: `L${++seq}`, menuItemId: body.menuItemId!, name: body.menuItemId!, quantity: body.quantity ?? 1, note: null } as TicketLine);
      added.set(body.clientOpId, [lines[i >= 0 ? i : lines.length - 1].id]);
    } else if (body.type === 'SET_QUANTITY') lines = lines.map((l) => (l.id === body.lineId ? { ...l, quantity: body.quantity } : l));
    else if (body.type === 'SET_NOTE') lines = lines.map((l) => (l.id === body.lineId ? { ...l, note: body.note } : l));
    const next = { ...t, version: t.version + 1, lines };
    tickets.set(id, next);
    seen.set(body.clientOpId, next);
    return withIds(body.clientOpId, { ticket: next, duplicate: false });
  }
  const asResult = (opId: string, fn: () => { ticket: Ticket; duplicate: boolean; addedLineIds?: string[] }): ReplayResult => {
    try {
      const r = fn();
      return { opId, status: r.duplicate ? 'duplicate' : 'ok', ticket: r.ticket, ...(r.addedLineIds ? { addedLineIds: r.addedLineIds } : {}) };
    } catch (err) {
      const e = err as ApiError;
      return { opId, status: 'error', error: { status: e.status, code: e.code, message: e.message, details: e.details } };
    }
  };
  return {
    st,
    tickets,
    calls,
    replays,
    /** Başka cihazdan değişiklik. */
    edit(id: string, fn: (t: Ticket) => Ticket) {
      const t = tickets.get(id)!;
      tickets.set(id, { ...fn(t), version: t.version + 1 });
    },
    transport: {
      async open(body: OpenBody) {
        calls.push(`open ${body.clientOpId.slice(0, 4)}`);
        guard();
        return open(body);
      },
      async command(id: string, body: ReplayCommandBody) {
        calls.push(`command ${body.type} v${body.version}`);
        guard();
        return command(id, body);
      },
      async replay(ops: ReplayOp[]) {
        calls.push(`replay ${ops.length}`);
        guard();
        if (!st.replaySupported) throw new ApiError(404, 'Bulunamadı.');
        replays.push(ops);
        const failed = new Set<string>();
        const results: ReplayResult[] = [];
        for (const op of ops) {
          const opId = op.body.clientOpId;
          const tid = op.kind === 'OPEN' ? op.body.id! : op.ticketId;
          if (failed.has(tid)) {
            results.push({ opId, status: 'skipped' });
            continue;
          }
          const r = asResult(opId, () => (op.kind === 'OPEN' ? open(op.body) : command(op.ticketId, op.body)));
          if (r.status === 'error') failed.add(tid);
          results.push(r);
        }
        return { results };
      },
      async getTicket(id: string) {
        calls.push(`get ${id}`);
        guard();
        const t = tickets.get(id);
        if (!t) throw new ApiError(404, 'Adisyon bulunamadı.', 'TICKET_NOT_FOUND');
        return t;
      },
      async takeover(id: string) {
        calls.push(`takeover ${id}`);
        return { ticket: tickets.get(id)! };
      },
      async tableTicket(tableId: string) {
        return [...tickets.values()].find((t) => t.tableId === tableId) ?? null;
      },
    },
  };
}

function setup(opts: { offline?: boolean; tokens?: Record<string, string>; db?: PosDb; exclusive?: SyncDeps['exclusive']; server?: ReturnType<typeof fakeServer> } = {}) {
  const srv = opts.server ?? fakeServer();
  const outbox = new Outbox(opts.db ?? memoryDb());
  const events: SyncEvent[] = [];
  const seen: Ticket[] = [];
  const flags = { offline: opts.offline ?? true };
  const tokens: Record<string, string> = { ...(opts.tokens ?? { 'm-ayse': 'pss_ayse' }) };
  let temp = 0;
  const engine = new SyncEngine({
    outbox,
    transport: srv.transport as SyncTransport,
    tokenFor: (m) => tokens[m] ?? null,
    isOffline: () => flags.offline,
    canTakeover: () => true,
    onTicket: (t) => seen.push(t),
    onEvent: (e) => events.push(e),
    newId: uuid,
    assignTempNumber: async () => ++temp,
    backoffBaseMs: 1,
    exclusive: opts.exclusive,
  });
  const base = (over: Partial<NewOutboxEntry>): NewOutboxEntry => ({ opId: uuid(), terminalId: 'term-1', ticketId: 't1', kind: 'COMMAND', membershipId: 'm-ayse', staffName: 'Ayşe', createdAt: '2026-12-13T10:00:00.000Z', offline: true, ...over });
  /** Kesikken açılan adisyon + komutlar. */
  async function openOffline(cmds: NewOutboxEntry['cmd'][], tableId?: string) {
    const id = uuid();
    await engine.enqueue(base({ kind: 'OPEN', ticketId: id, open: { id, tempNumber: 1, ...(tableId ? { tableId } : {}) } }));
    const ops: string[] = [];
    for (const cmd of cmds) {
      const e = await engine.enqueue(base({ ticketId: id, cmd }));
      ops.push(e.opId);
    }
    return { id, ops };
  }
  return { srv, outbox, engine, events, seen, flags, tokens, base, openOffline };
}

type D = { id: string; amount: number; resolution: string; reason: string };
const d = (amount: number, resolution: string, id = 'd1'): D => ({ id, amount, resolution, reason: 'OVERPAID' });
const cells: [string, (id: string, t: unknown) => Record<string, unknown>][] = [
  ['kapali farksiz', id => ({ applied: false, ticketId: id, abandoned: { at: 'x', byName: 'A' }, cashDiff: null })],
  ...(['KEPT', 'REFUNDED'].flatMap(r => [
    ['kapali tam ' + r, (id: string) => ({ applied: false, ticketId: id, abandoned: { at: 'x', byName: 'A' }, cashDiff: d(6000, r) })],
    ['acik tam ' + r, () => ({ applied: false, cashDiff: d(6000, r) })],
    ['kapali kismi ' + r, (id: string) => ({ applied: false, ticketId: id, abandoned: { at: 'x', byName: 'A' }, cashDiff: d(2000, r) })],
    ['kapali kismi+kalan ' + r, (id: string) => ({ applied: false, ticketId: id, abandoned: { at: 'x', byName: 'A' }, cashDiff: d(2000, r), cashDiffRest: d(4000, 'KEPT', 'd2') })],
    ['islenmis 4000 + fark 2000 ' + r, (id: string, t: unknown) => ({ applied: true, type: 'PAY', ticketId: id, ticket: t, payment: { id: 'p', status: 'SUCCESS', amount: 4000 }, cashDiff: d(2000, r) })],
  ]) as [string, (id: string, t: unknown) => Record<string, unknown>][]),
];
import { appendFileSync } from 'node:fs';
const yaz = (...a: unknown[]) => appendFileSync(process.env.CIKTI!, a.join(' ') + '\n');
describe('MATRIS dogrulama', () => {
  for (const code of ['POS_PAYMENT_ABANDONED', 'POS_OP_APPLIED', 'POS_PAYMENT_UNVERIFIED']) for (const pend of [false, true]) for (const [name, make] of cells) {
    it(`${code} istek=${pend} ${name}`, async () => {
      const s = setup();
      const { id } = await s.openOffline([]);
      s.flags.offline = false;
      await s.engine.drain();
      const tr: SyncTransport = s.srv.transport;
      const opId = uuid();
      const e = await s.outbox.add(s.base({ opId, ticketId: id, state: 'conflict', maybeSent: true,
        ...(pend && { cashDiffRequest: { clientOpId: opId, ticketId: id, paymentMethodId: 'cash', amount: 6000, resolution: 'KEPT', reason: 'CLOSED', clientAt: 'x' } as never }),
        cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 6000, expectedRemaining: 6000 },
        conflict: { kind: 'payment', code, message: 'm', status: 409, options: ['verify_payment'], at: new Date().toISOString() } }));
      tr.opStatus = async clientOpId => ({ clientOpId, ...make(id, s.srv.tickets.get(id)) }) as never;
      tr.cashDiff = vi.fn(async () => { throw new ApiError(409, 'farkta', 'POS_OP_APPLIED'); });
      let r = 'ok';
      for (let i = 0; i < 2; i++) { r = 'ok'; try { await s.engine.resolve(e.seq, 'verify_payment'); } catch (x) { r = (x as ApiError).code!; } if (!s.outbox.find(e.seq) || s.outbox.find(e.seq)?.conflict?.code === 'POS_CASH_DECISION_REQUIRED') break; }
      s.engine.stop();
      const cur = s.outbox.find(e.seq);
      yaz('MATRIS', code, 'istek=' + pend, name, '=>', cur ? `KUYRUKTA ${cur.conflict?.code} [${cur.conflict?.options}] ${r}` : 'kapandi ' + (s.events.find(x => x.type === 'paymentVerified') as { outcome?: string })?.outcome);
    });
  }
});

describe('GERCEKCI', () => {
  // Ikinci kasa kendi kuyrugundan STALE alir; sonra ana kasa kopyasi 4000 isler, 2000 farka yazar.
  it.each(['pay_part_refunded', 'pay_diff_refunded', 'pay_diff_kept'] as const)('ana kasa kopyasi boler, kasiyer %s secer', async option => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const tr: SyncTransport = s.srv.transport;
    const ticket = s.srv.tickets.get(id)!;
    const stale = { status: 409, code: 'POS_OFFLINE_PAY_STALE', message: 'Kalan degisti', details: { remaining: 4000, expectedRemaining: 6000 } };
    tr.command = async () => { throw new ApiError(409, stale.message, stale.code, stale.details); };
    tr.replay = async ops => ({ results: ops.map(o => ({ opId: o.body.clientOpId, status: 'error', error: stale })) }) as never;
    const p = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 6000, expectedRemaining: 6000 } }));
    await s.engine.drain();
    const e = s.outbox.byOp(p.opId)!;
    yaz('G', option, 'once', e.state, e.conflict?.code, e.conflict?.options);
    const fark = { id: 'h1', amount: 2000, resolution: 'KEPT', reason: 'STALE' };
    tr.opStatus = async clientOpId => ({ clientOpId, applied: true, type: 'PAY', ticketId: id, ticket: { ...ticket, status: 'PAID' }, payment: { id: 'p', status: 'SUCCESS', amount: 4000 }, cashDiff: fark }) as never;
    tr.cashDiff = vi.fn(async () => { throw new ApiError(409, 'Bu nakit kasa farkina yazilmis; odemeyi yeniden girmeyin.', 'POS_OP_APPLIED'); });
    const later = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_TICKET_NOTE', note: 'x' } as never }));
    for (const o of [option, 'verify_payment', 'verify_payment'] as const) {
      try { await s.engine.resolve(e.seq, o); yaz('G', option, o, 'ok'); } catch (x) { yaz('G', option, o, 'HATA', (x as ApiError).message); }
    }
    s.engine.stop();
    const cur = s.outbox.byOp(p.opId);
    yaz('G', option, 'sonra', cur?.state, cur?.conflict?.code, cur?.conflict?.options, 'arkadaki islem', s.outbox.byOp(later.opId)?.state);
  });
});
