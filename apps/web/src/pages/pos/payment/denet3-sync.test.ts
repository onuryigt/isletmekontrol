import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { IDBFactory } from 'fake-indexeddb';

import { createPosDb, memoryDb, type PosDb } from '../offline/idb';
import { type NewOutboxEntry, Outbox } from '../offline/outbox';
import { type CashDiffBody, remainingPaymentId, lineMapFor, mapAddedLines, type OpStatus, type OpenBody, type ReplayCommandBody, type ReplayOp, type ReplayResult, SyncEngine, type SyncDeps, type SyncEvent, type SyncTransport } from '../offline/sync';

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

const receipt = { id: 'p1', kind: 'CASH', name: 'Nakit', amount: 2000, tendered: null, change: 0, status: 'SUCCESS', offline: true, matchStatus: null };
const cashPay = { type: 'PAY' as const, paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' as const, expectedRemaining: 2000 };
describe('denet2 eşitleme', () => {
  it.each([
    ['yönetici ödemeyi iptal etmiş (VOIDED)', { applied: true, payment: { ...receipt, status: 'VOIDED' } }],
    ['kasada fazla olarak kapanmış (KEPT)', { applied: false, cashDiff: { id: 'd1', amount: 2000, resolution: 'KEPT', reason: 'REJECTED' } }],
    ['kısmı işlenmiş, fazlası farka', { applied: true, payment: { ...receipt, amount: 1500 }, cashDiff: { id: 'd1', amount: 500, resolution: 'REFUNDED', reason: 'OVERPAID' } }],
  ] as [string, Partial<OpStatus>][])('B1 yanıtı kayıp ödeme: %s → aynı adisyonun sonraki işlemi hiç gidiyor mu', async (_n, patch) => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const pay = await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    (s.srv.transport as SyncTransport).opStatus = async clientOpId => ({ clientOpId, ticketId: id, type: 'PAY', ticket: patch.applied ? s.srv.tickets.get(id) : undefined, ...patch } as OpStatus);
    await s.engine.drain();
    const hatalar: string[] = [];
    for (const o of ['verify_payment', 'verify_payment', 'retry', 'pay_diff_kept', 'pay_diff_refunded', 'discard'] as const) {
      await s.engine.resolve(pay.seq, o).catch(e => hatalar.push(o + ': ' + e.code));
    }
    await s.engine.wake(); await s.engine.drain(); s.engine.stop();
    console.log('B1', _n, JSON.stringify({ kuyruk: s.outbox.entries().map(e => [e.cmd?.type, e.state, e.conflict?.options]), hatalar }));
    expect(s.outbox.entries()).toEqual([]);
  });

  it.each([404, 403, 400])('B2 işlem sorgusu %i verirse ödeme ne olur', async status => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    let n = 0;
    (s.srv.transport as SyncTransport).opStatus = async () => { n++; throw new ApiError(status, status === 404 ? 'Cannot GET /pos/ops/x' : 'red'); };
    for (let i = 0; i < 12; i++) { await s.engine.wake(); await s.engine.drain(); }
    s.engine.stop();
    console.log('B2', status, n, JSON.stringify(s.outbox.entries().map(e => [e.state, e.attempts, e.lastError, e.conflict?.options])));
  });

  it('B3 kapanışta mutfak fişini de basan ödeme yeni adisyona taşınınca mutfak işareti yalnız taşınan ürünleri kapsar', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const add = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 } }));
    // Sunucudaki gönderilmemiş 1 Tost + yeni 1 Çay ödeme sırasında aynı yazıcıya basıldı: 2000.
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { ...cashPay, localPrinted: ['bar:KITCHEN:2000', 'bar:RECEIPT'] } as never }));
    s.srv.edit(id, t => ({ ...t, status: 'PAID' }));
    s.flags.offline = false;
    await s.engine.drain();
    const c = s.outbox.byOp(add.opId)!;
    console.log('B3 çakışma', JSON.stringify(c.conflict));
    s.flags.offline = true;
    await s.engine.resolve(c.seq, 'to_new_ticket');
    s.engine.stop();
    const pay = s.outbox.entries().find(e => e.cmd?.type === 'PAY')!;
    console.log('B3', JSON.stringify(s.outbox.entries().map(e => e.cmd ?? e.kind)));
    expect((pay.cmd as { localPrinted: string[] }).localPrinted).toContain('bar:KITCHEN:1000');
  });

  it('B4 yazıcısız kasanın mutfağa gönderimi yeni adisyona taşınınca kaybolur mu', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain(); s.flags.offline = true;
    const add = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SEND', holdCourses: false } as never }));
    s.srv.edit(id, t => ({ ...t, status: 'PAID' }));
    s.flags.offline = false; await s.engine.drain(); s.flags.offline = true;
    await s.engine.resolve(s.outbox.byOp(add.opId)!.seq, 'to_new_ticket');
    s.engine.stop();
    console.log('B4', JSON.stringify(s.outbox.entries().map(e => e.cmd ?? e.kind)), JSON.stringify(s.events.filter(e => e.type === 'discarded' || e.type === 'moved')));
    expect(s.outbox.entries().some(e => e.cmd?.type === 'SEND')).toBe(true);
  });

  it('B5 sürüm 1 deposu (eski kasa) kuyruğuyla taşınır; eski sekme açıkken', async () => {
    const f = new IDBFactory();
    const v1 = await new Promise<IDBDatabase>((ok, no) => {
      const r = f.open('ik-pos', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true }); for (const n of ['snapshots', 'pins', 'meta']) r.result.createObjectStore(n); r.result.createObjectStore('synclog', { keyPath: 'id', autoIncrement: true }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    await new Promise<void>(ok => { const tx = v1.transaction(['outbox', 'meta'], 'readwrite'); tx.objectStore('outbox').add({ opId: 'op1', ticketId: 't1', kind: 'COMMAND', cmd: cashPay, state: 'queued', attempts: 0 }); tx.objectStore('meta').put([{ opId: 'x', ticketId: 't2', terminalId: 'term-1', amount: 5 }], 'printReview:term-1'); tx.oncomplete = () => ok(); });
    const acik = createPosDb(f); await acik.ready;
    const eskiSekmeyle = { kalici: acik.persistent, kuyruk: (await acik.getAll('outbox')).length };
    v1.close();
    await new Promise(r => setTimeout(r, 20));
    const sonra = createPosDb(f); await sonra.ready;
    const q = new Outbox(sonra); await q.ready;
    console.log('B5', JSON.stringify({ eskiSekmeyle, kapaninca: { kalici: sonra.persistent, kuyruk: q.entries().length, meta: await sonra.get('meta', 'printReview:term-1') } }));
    expect(q.entries()).toHaveLength(1);
  });

  it('B6 yanıtı kaybolan ödeme sunucuda işlenmişse bir kez sayılır, ardındaki sürer (doğru yol)', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain();
    await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    (s.srv.transport as SyncTransport).opStatus = async clientOpId => ({ clientOpId, applied: true, ticketId: id, type: 'PAY', ticket: s.srv.tickets.get(id), payment: receipt, cashDiff: null } as OpStatus);
    await s.engine.drain(); s.engine.stop();
    expect(s.outbox.size).toBe(0);
  });
});

describe('denet3', () => {
  it.each([403, 404, 400])('S1 sorgu bir kez %i verip düzelirse, sunucuya hiç ulaşmamış ödeme yazılıyor mu', async status => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain();
    const pay = await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    let n = 0;
    (s.srv.transport as SyncTransport).opStatus = async clientOpId => {
      if (n++ === 0) throw new ApiError(status, 'geçici ret');
      return { clientOpId, applied: false, cashDiff: null, print: null } as OpStatus;
    };
    const once = s.srv.calls.length;
    await s.engine.drain();
    const hatalar: string[] = [];
    for (const o of ['verify_payment', 'retry', 'pay_diff_kept', 'pay_diff_refunded', 'pay_apply', 'to_new_ticket', 'verify_payment'] as const)
      if (s.outbox.find(pay.seq)) await s.engine.resolve(pay.seq, o).then(() => hatalar.push(o + ': tamam')).catch(e => hatalar.push(o + ': ' + e.code + ' ' + e.message));
    for (let i = 0; i < 4; i++) { await s.engine.wake(); await s.engine.drain(); }
    s.engine.stop();
    console.log('DENET S1', status, JSON.stringify({ sorgu: n, sunucuya: s.srv.calls.slice(once), kuyruk: s.outbox.entries().map(e => [e.cmd?.type, e.state, e.conflict?.options, e.conflict?.message]), hatalar }));
    expect(s.outbox.entries()).toEqual([]);
  });

  it.each([['PENDING', { status: 'PENDING' }], ['PENDING_DEVICE_VOID', { status: 'PENDING_DEVICE_VOID' }], ['FAILED', { status: 'FAILED' }], ['durum yok', { status: undefined }], ['REFUNDED', { status: 'REFUNDED' }]])('S2 %s kaydı kapatmaz', async (_n, p) => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain();
    const pay = await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    (s.srv.transport as SyncTransport).opStatus = async clientOpId => ({ clientOpId, applied: true, type: 'PAY', ticketId: id, ticket: s.srv.tickets.get(id), payment: { ...receipt, ...p }, cashDiff: null } as OpStatus);
    await s.engine.drain();
    await s.engine.resolve(pay.seq, 'verify_payment').catch(() => undefined);
    s.engine.stop();
    expect(s.outbox.find(pay.seq)).toMatchObject({ state: 'conflict' });
  });
  it.each([500, 503, 0, 408, 429])('S2b sorgu %i: ödeme kuyrukta bekler, gönderilmez', async status => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain();
    const pay = await s.outbox.add(s.base({ ticketId: id, maybeSent: true, cmd: cashPay }));
    (s.srv.transport as SyncTransport).opStatus = async () => { throw new ApiError(status, 'x'); };
    const once = s.srv.calls.length;
    await s.engine.drain(); s.engine.stop();
    expect(s.outbox.find(pay.seq)).toMatchObject({ state: 'queued' });
    expect(s.srv.calls.length).toBe(once);
  });

  it('S3 ana kasada basılmış olabilecek (yanıtı bekleyen) gönderim yeni adisyona işaretsiz mi taşınıyor', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain(); s.flags.offline = true; s.engine.stop();
    const add = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    const send = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'SEND', holdCourses: false } as never }));
    await s.outbox.update(send.seq, { relay: { relayState: 'relayed', maybeRelayed: true, printPending: 1 } as never });
    await s.outbox.update(add.seq, { state: 'conflict', conflict: { kind: 'closed', message: 'kapandı', options: ['to_new_ticket'], status: 409, at: '' } });
    await s.engine.resolve(add.seq, 'to_new_ticket');
    console.log('DENET S3', JSON.stringify(s.outbox.byOp(send.opId)), JSON.stringify(s.events.slice(-2)));
  });

  it.each(['SEND', 'PAY'])('S4 %s iki kez taşınırsa', async tur => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false; await s.engine.drain(); s.flags.offline = true; s.engine.stop();
    const add = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    const line = 'tmp-' + add.opId;
    const marks = ['bar:KITCHEN:2000', 'kasa:RECEIPT'];
    const task = await s.outbox.add(s.base({ ticketId: id, cmd: (tur === 'SEND' ? { type: 'SEND', holdCourses: false, localPrinted: marks } : { ...cashPay, localPrinted: marks }) as never }));
    await s.outbox.update(task.seq, { hubPrint: { state: 'done', marks, at: 1, label: '1', lines: [{ id: line, quantity: 1 }, { id: 'eski', quantity: 1 }], routes: { bar: [line, 'eski'] } } });
    for (let i = 0; i < 2; i++) {
      const a = s.outbox.byOp(add.opId)!;
      await s.outbox.update(a.seq, { state: 'conflict', conflict: { kind: 'closed', message: 'kapandı', options: ['to_new_ticket'], status: 409, at: '' } });
      await s.engine.resolve(a.seq, 'to_new_ticket');
    }
    const kalan = s.outbox.entries();
    console.log('DENET S4', tur, JSON.stringify(kalan.map(e => [e.kind, e.cmd])));
    expect((s.outbox.byOp(task.opId)!.cmd as never as { localPrinted: string[] }).localPrinted).toEqual(['bar:KITCHEN:1000', 'kasa:RECEIPT']);
    expect(kalan.filter(e => e.cmd?.type === tur)).toHaveLength(1);
    expect(new Set(kalan.map(e => e.ticketId)).size).toBe(1);
  });
});
