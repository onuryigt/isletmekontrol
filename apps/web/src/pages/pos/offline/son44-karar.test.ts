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

import { appendFileSync } from 'node:fs';
const yaz = (...a: unknown[]) => appendFileSync(process.env.CIKTI!, a.join(' ') + '\n');
const kapali = (id: string, clientOpId: string, cashDiff: unknown = null) => ({ clientOpId, applied: false, ticketId: id, abandoned: { at: 'x', byName: 'A' }, cashDiff }) as never;
async function hazir(db: PosDb, ek: object = {}, kod = 'POS_PAYMENT_ABANDONED', row: object = {}) {
  const s = setup({ db, offline: false }); await s.outbox.ready; s.engine.stop();
  const id = uuid();
  const e = await s.outbox.add(s.base({ ticketId: id, state: 'conflict', cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 6000, expectedRemaining: 6000, ...ek } as never, ...row,
    conflict: { kind: 'payment', code: kod, message: 'Kapali', status: 409, options: ['verify_payment'], at: new Date().toISOString() } }));
  return { s, id, e };
}
const d = (amount: number, resolution: string) => ({ id: 'd1', amount, resolution, reason: 'PAYMENT_ABANDONED' });
it.each([['nakit', {}, {}], ['matchLater', { matchLater: true }, {}], ['harici kart', { externalCardConfirmed: true }, {}], ['relayed', {}, { relayed: true }]])('KART %s', async (ad, cmd, row) => {
  const { s, id, e } = await hazir(memoryDb(), cmd, undefined, row);
  const tr: SyncTransport = s.srv.transport; tr.opStatus = async o => kapali(id, o); tr.cashDiff = vi.fn(async () => ({}) as never);
  let r = 'ok'; try { await s.engine.resolve(e.seq, 'verify_payment'); } catch (x) { r = (x as Error).message; }
  yaz('KART', ad, r, s.outbox.find(e.seq)?.conflict?.code, s.outbox.find(e.seq)?.conflict?.options, 'fark', (tr.cashDiff as ReturnType<typeof vi.fn>).mock.calls.length);
});
it.each(['KEPT', 'REFUNDED'])('YENIDEN karar beklerken yeniden acilis, ana kasa farki yazmis %s', async res => {
  const f = new IDBFactory();
  const { s, id, e } = await hazir(createPosDb(f));
  (s.srv.transport as SyncTransport).opStatus = async o => kapali(id, o);
  await s.engine.resolve(e.seq, 'verify_payment');
  const y = setup({ db: createPosDb(f), offline: false }); await y.outbox.ready; y.engine.stop(); await y.outbox.reload();
  const c = y.outbox.find(e.seq)!; yaz('YENIDEN acilis', c.conflict?.code, c.conflict?.options);
  const tr: SyncTransport = y.srv.transport; tr.opStatus = async o => kapali(id, o, d(6000, res));
  tr.cashDiff = vi.fn(async () => { throw new ApiError(409, 'farkta', 'POS_OP_APPLIED'); });
  let r = 'ok'; try { await y.engine.resolve(e.seq, 'pay_diff_refunded'); } catch (x) { r = (x as Error).message; }
  yaz('  kasiyer iade dedi, kayit', res, r, 'kuyruk', y.outbox.size, 'sonuc', (y.events.find(x => x.type === 'paymentVerified') as { outcome?: string })?.outcome);
});
it('IKI SEKME ayni anda zit karar', async () => {
  const f = new IDBFactory();
  const { s, id, e } = await hazir(createPosDb(f));
  (s.srv.transport as SyncTransport).opStatus = async o => kapali(id, o);
  await s.engine.resolve(e.seq, 'verify_payment');
  const y = setup({ db: createPosDb(f), offline: false }); await y.outbox.ready; y.engine.stop(); await y.outbox.reload();
  const bodies: string[] = [];
  for (const x of [s, y]) (x.srv.transport as SyncTransport).cashDiff = async b => { bodies.push(b.clientOpId === e.opId ? b.resolution : 'BASKA KIMLIK'); await new Promise(r => setTimeout(r, 20)); return {} as never; };
  const r = await Promise.allSettled([s.engine.resolve(e.seq, 'pay_diff_refunded'), y.engine.resolve(e.seq, 'pay_diff_kept')]);
  await s.outbox.reload();
  yaz('IKI SEKME', r.map(x => x.status + ((x as PromiseRejectedResult).reason?.code ?? '')), 'giden', bodies, 'kuyruk', s.outbox.size);
});
it.each(['kabul', '409 POS_OP_APPLIED'])('KARAR yaniti kayip, sonra ayni kayit (%s)', async son => {
  const f = new IDBFactory();
  const { s, id, e } = await hazir(createPosDb(f));
  const tr: SyncTransport = s.srv.transport; tr.opStatus = async o => kapali(id, o);
  await s.engine.resolve(e.seq, 'verify_payment');
  let n = 0; const gid: string[] = [];
  tr.cashDiff = async b => { gid.push(JSON.stringify([b.clientOpId === e.opId, b.amount, b.resolution])); if (!n++) throw new TypeError('ag'); if (son !== 'kabul') { tr.opStatus = async o => kapali(id, o, d(6000, 'KEPT')); throw new ApiError(409, 'farkta', 'POS_OP_APPLIED'); } return {} as never; };
  for (let i = 0; i < 2; i++) { try { await s.engine.resolve(e.seq, 'pay_diff_kept'); } catch (x) { yaz('  hata', (x as Error).message, s.outbox.find(e.seq)?.conflict?.code, s.outbox.find(e.seq)?.conflict?.options); } }
  yaz('KAYIP', son, gid, 'kuyruk', s.outbox.size);
});
