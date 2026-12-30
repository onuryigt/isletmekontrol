import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import type { Ticket, TicketLine } from '../../../lib/pos';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';

import { createPosDb, memoryDb, type PosDb } from './idb';
import { type NewOutboxEntry, Outbox } from './outbox';
import { Snapshots } from './snapshots';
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
  const payments: { opId: string; amount: number | undefined }[] = [];
  function command(id: string, body: ReplayCommandBody): { ticket: Ticket; duplicate: boolean; addedLineIds?: string[] } {
    if (seen.has(body.clientOpId)) return withIds(body.clientOpId, { ticket: seen.get(body.clientOpId)!, duplicate: true });
    const t = tickets.get(id);
    if (!t) throw new ApiError(404, 'Adisyon bulunamadı.', 'TICKET_NOT_FOUND');
    if (t.status !== 'OPEN') throw new ApiError(409, 'Adisyon kapalı.', 'TICKET_CLOSED', { ticket: t });
    if (body.version !== t.version) throw new ApiError(409, 'Adisyon başka bir işlemle değişti.', 'TICKET_VERSION', { ticket: t });
    if (body.type === 'PAY') payments.push({ opId: body.clientOpId, amount: body.amount });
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
    payments,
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
  const db = opts.db ?? memoryDb();
  const outbox = new Outbox(db);
  const snapshots = new Snapshots(db);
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
    finishTransfer: entry => snapshots.finishTransfer(entry.ticketId, key => outbox.finishVerifiedPayment(entry, key)),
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

describe('Kesintide tutar uyuşmazlığı', () => {
  it('geçerli yeniden deneme iki sekmeden yalnız bir kez kabul edilir', async () => {
    const factory = new IDBFactory();
    const tabs = [setup({ db: createPosDb(factory) }), setup({ db: createPosDb(factory) })];
    const shown = await tabs[0].outbox.add(tabs[0].base({ state: 'conflict',
      cmd: { type: 'TREAT', lineId: uuid() },
      conflict: { at: new Date().toISOString(), status: 403, kind: 'rejected', message: 'Salt okunur', options: ['retry'] },
    }));
    await tabs[1].outbox.reload();
    const outcomes = await Promise.allSettled(tabs.map(tab => tab.engine.resolve(shown.seq, 'retry', tab.outbox.find(shown.seq))));
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'POS_QUEUE_CHANGED' } });
    expect(tabs.flatMap(tab => tab.events).filter(event => event.type === 'resolved')).toHaveLength(1);
    for (const tab of tabs) {
      expect(tab.outbox.find(shown.seq)).toMatchObject({ state: 'queued', opId: shown.opId, cmd: shown.cmd });
      tab.engine.stop();
    }
  });

  it.each([false, true])('eski yeniden deneme kararı diğer sekmenin tutar reddini ezmez (IndexedDB: %s)', async persistent => {
    const factory = new IDBFactory();
    const db = persistent ? createPosDb(factory) : memoryDb();
    const s = setup({ db });
    const second = setup({ db: persistent ? createPosDb(factory) : db });
    const cmd = { type: 'TREAT' as const, lineId: uuid(), offlineAmount: 1500 };
    const at = new Date().toISOString();
    const shown = await s.outbox.add(s.base({ cmd, state: 'conflict',
      conflict: { at, status: 403, kind: 'rejected', message: 'Salt okunur', options: ['retry', 'discard'] },
    }));
    await second.outbox.reload();
    const current = await second.outbox.update(shown.seq, {
      conflict: { at, status: 409, kind: 'rejected', code: 'POS_OFFLINE_AMOUNT_CHANGED', message: 'Tutar değişti', options: ['discard'] },
    });
    await expect(s.engine.resolve(shown.seq, 'retry', shown)).rejects.toMatchObject({ code: 'POS_QUEUE_CHANGED' });
    expect(s.outbox.find(shown.seq)).toEqual(current);
    await second.outbox.reload();
    expect(second.outbox.find(shown.seq)).toEqual(current);
    expect(s.events.some(event => event.type === 'resolved')).toBe(false);
  });

  it('diğer sekmenin yeni fiyat teklifini eski tutar onayı değiştiremez', async () => {
    const db = memoryDb();
    const s = setup({ db });
    const other = setup({ db });
    const cmd = { type: 'TREAT' as const, lineId: uuid(), offlineAmount: 1500 };
    const shown = await s.outbox.add(s.base({ cmd, paymentCurrency: 'TRY', state: 'conflict',
      conflict: { at: new Date().toISOString(), kind: 'rejected', status: 409, code: 'POS_OFFLINE_AMOUNT_CHANGED',
        options: ['apply_amount', 'discard'], message: 'Tutar değişti', quote: { expectedAmount: 1500, amount: 2000 } },
    }));
    await other.outbox.reload();
    const current = await other.outbox.update(shown.seq, { conflict: { ...shown.conflict!, quote: { expectedAmount: 1500, amount: 2100 } } });
    await expect(s.engine.resolve(shown.seq, 'apply_amount', shown)).rejects.toMatchObject({ code: 'POS_QUEUE_CHANGED' });
    expect(s.outbox.find(shown.seq)).toEqual(current);
    await other.outbox.reload();
    expect(other.outbox.find(shown.seq)).toEqual(current);
  });

  it('toplu yanıtta atlanan nakit aynı kimlikle bekler', async () => {
    const s = setup();
    const cmd = { type: 'TREAT' as const, lineId: uuid(), offlineAmount: 1500 };
    const { id } = await s.openOffline([cmd, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 10000 }]);
    const [opening, op, cash] = s.outbox.entries();
    const ticket = { id, version: 1, status: 'OPEN', lines: [] } as unknown as Ticket;
    let calls = 0;
    s.srv.transport.replay = async () => {
      calls++;
      return { results: [
        { opId: opening.opId, status: 'ok', ticket },
        { opId: op.opId, status: 'error', error: { status: 409, code: 'POS_OFFLINE_AMOUNT_CHANGED',
          message: 'Tutar değişti', details: { ticket, expectedAmount: 1500, amount: 2000 } } },
        { opId: cash.opId, status: 'skipped' },
      ] };
    };
    s.flags.offline = false;
    try {
      await s.engine.drain();
      expect(calls).toBe(1);
      expect(s.outbox.find(op.seq)?.conflict?.code).toBe('POS_OFFLINE_AMOUNT_CHANGED');
      expect(s.outbox.find(cash.seq)).toMatchObject({ opId: cash.opId, cmd: cash.cmd, state: 'queued' });
    } finally {
      s.engine.stop();
    }
  });

  const lineId = uuid();
  for (const cmd of [
    { type: 'DISCOUNT', lineId, offlineAmount: 1500 },
    { type: 'VOID_LINE', lineId, offlineAmount: 1500 },
    { type: 'TREAT', lineId, offlineAmount: 1500 },
    { type: 'WASTE_LINE', lineId, offlineAmount: 1500 },
  ] as const) {
    it('yalnız doğrulanan yeni tutar aynı işlemle sıraya döner · ' + cmd.type, async () => {
      const s = setup();
      const op = await s.outbox.add(s.base({ cmd, paymentCurrency: 'TRY' }));
      const cash = await s.outbox.add(s.base({ cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 7000 } }));
      s.srv.st.replaySupported = false;
      s.srv.tickets.set('t1', { id: 't1', version: 1, status: 'OPEN', lines: [] } as unknown as Ticket);
      s.srv.transport.command = async () => {
        throw new ApiError(409, 'Tutar değişti', 'POS_OFFLINE_AMOUNT_CHANGED', { expectedAmount: 1500, amount: 2000 });
      };
      s.flags.offline = false;
      await s.engine.drain();
      s.flags.offline = true;
      const shown = s.outbox.find(op.seq)!;
      expect(shown.conflict).toMatchObject({ options: ['apply_amount', 'discard'], quote: { expectedAmount: 1500, amount: 2000 } });
      await s.engine.resolve(op.seq, 'apply_amount', shown);
      expect(s.outbox.find(op.seq)).toMatchObject({ opId: op.opId, state: 'queued', cmd: { ...cmd, offlineAmount: 2000 } });
      expect(s.outbox.find(cash.seq)).toMatchObject({ opId: cash.opId, cmd: cash.cmd });
      s.engine.stop();
    });


    it.each([true, false])('tek deneme ve korunan nakit (adisyon döndü: %s) · ' + cmd.type, async withTicket => {
      const s = setup();
      const { id } = await s.openOffline([cmd, { type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 10000 }]);
      const [, op, cash] = s.outbox.entries();
      s.srv.st.replaySupported = false;
      let calls = 0;
      s.srv.transport.command = async () => {
        calls++;
        throw new ApiError(409, 'Tutar değişti', 'POS_OFFLINE_AMOUNT_CHANGED', {
          expectedAmount: 1500, amount: 2000, ...(withTicket ? { ticket: s.srv.tickets.get(id) } : {}),
        });
      };
      s.flags.offline = false;
      try {
        await s.engine.drain();
        await s.engine.drain();
        expect(calls).toBe(1);
        expect(s.outbox.find(op.seq)).toMatchObject({ cmd, state: 'conflict', conflict: {
          code: 'POS_OFFLINE_AMOUNT_CHANGED', message: 'Tutar değişti', options: ['discard'],
        } });
        expect(s.outbox.find(cash.seq)).toMatchObject({ opId: cash.opId, cmd: cash.cmd, state: 'queued' });
      } finally {
        s.engine.stop();
      }
    });
  }
});

describe('eşitleyici (sync)', () => {
  it.each(['submit', 'enqueue'] as const)('açılış geçici numara beklerken gelen ürün ve ödeme onun önüne geçmez (%s)', async yol => {
    const s = setup();
    const id = uuid();
    const kayitlar = [
      s.base({ kind: 'OPEN', ticketId: id, offline: false, open: { id } }),
      s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }),
      s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }),
    ];
    await Promise.all(kayitlar.map(async (k) => { await s.engine[yol](k); }));
    expect(s.outbox.entries().map((e) => e.opId)).toEqual(kayitlar.map((k) => k.opId));
    expect(s.outbox.entries()[0].open).toMatchObject({ tempNumber: 1 });

    s.flags.offline = false;
    await s.engine.wake();
    await vi.waitFor(() => expect(s.outbox.size).toBe(0));
    expect(s.events.filter((e) => e.type === 'conflict')).toEqual([]);
    expect(s.srv.tickets.get(id)?.lines).toHaveLength(2);
  });

  it.each(['sorgu', 'ekran', 'yazım', 'doğrulama'])('aynı zaman damgasında kalan değişirse eski karar uygulanamaz (%s)', async yol => {
    const factory = new IDBFactory();
    const s = setup({ db: createPosDb(factory), offline: false });
    await s.outbox.ready;
    s.engine.stop();
    const e = await s.outbox.add(s.base({
      state: 'conflict', cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 7500 },
      conflict: { kind: 'payment', status: 409, message: 'Kalan değişti', at: new Date().toISOString(),
        options: ['pay_part_refunded'], pay: { amount: 7500, remaining: 1500, expectedRemaining: 7500, closed: false } },
    }));
    const other = new Outbox(createPosDb(factory));
    await other.ready;
    await other.update(e.seq, { conflict: { ...e.conflict!, pay: { ...e.conflict!.pay!, remaining: 2500 } } });
    const transport: SyncTransport = s.srv.transport;
    transport.cashDiff = vi.fn();
    if (yol === 'ekran') {
      await s.outbox.reload();
      await expect(s.engine.resolve(e.seq, 'pay_part_refunded', e)).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    }
    if (yol === 'sorgu') await expect(s.engine.resolve(e.seq, 'pay_part_refunded')).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    if (yol === 'yazım') expect(await s.outbox.transitionPayment(e, { state: 'queued' })).toBe(false);
    if (yol === 'doğrulama') expect(await s.outbox.finishVerifiedPayment(e)).toBe(false);
    expect(transport.cashDiff).not.toHaveBeenCalled();
    await other.reload();
    expect(other.find(e.seq)?.conflict?.pay?.remaining).toBe(2500);
  });

  it('kasa farkı yanıtı gecikirse ikinci ekrandaki güncel doğrulama kaydını silmez', async () => {
    const factory = new IDBFactory();
    const s = setup({ db: createPosDb(factory), offline: false });
    await s.outbox.ready;
    s.engine.stop();
    const e = await s.outbox.add(s.base({
      state: 'conflict', cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 7500 },
      conflict: { kind: 'payment', status: 409, message: 'Kapandı', at: new Date().toISOString(),
        options: ['pay_diff_kept'], pay: { amount: 7500, remaining: 0, expectedRemaining: 7500, closed: true } },
    }));
    const other = new Outbox(createPosDb(factory));
    const transport: SyncTransport = s.srv.transport;
    transport.cashDiff = async () => {
      await other.reload();
      await other.update(e.seq, { conflict: { ...e.conflict!, options: ['verify_payment'], code: 'POS_PAYMENT_UNVERIFIED' } });
    };
    await s.engine.resolve(e.seq, 'pay_diff_kept');
    await other.reload();
    expect(other.find(e.seq)?.conflict?.options).toEqual(['verify_payment']);
    expect(s.events.some(event => event.type === 'cashdiff')).toBe(false);
  });

  it('kısmi iadede kayıp yanıt ve çift sekme aynı farkı yineler, kalan ödeme yeni kimlikle bir kez yazılır', async () => {
    const factory = new IDBFactory();
    const first = setup({ db: createPosDb(factory) });
    const { id } = await first.openOffline([]);
    first.flags.offline = false;
    await first.engine.drain();
    first.engine.stop();
    const e = await first.outbox.add(first.base({
      ticketId: id, state: 'conflict', maybeSent: true,
      cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 10000, expectedRemaining: 10000 },
      conflict: { kind: 'payment', status: 409, message: 'Kalan değişti', at: new Date().toISOString(),
        options: ['pay_part_refunded', 'pay_diff_kept'], pay: { amount: 10000, remaining: 7000, expectedRemaining: 10000, closed: false } },
    }));
    const diffs = new Map<string, CashDiffBody>();
    const transport: SyncTransport = first.srv.transport;
    transport.cashDiff = async body => {
      const seen = diffs.get(body.clientOpId);
      if (seen) expect(body).toEqual(seen);
      diffs.set(body.clientOpId, body);
      if (!seen && body.clientOpId === e.opId) throw new TypeError('Yanıt kayıp');
    };
    await expect(first.engine.resolve(e.seq, 'pay_part_refunded')).rejects.toThrow('Yanıt kayıp');
    expect(diffs.get(e.opId)).toMatchObject({ ticketId: id, amount: 3000, reason: 'OVERPAID' });
    const tabs = [0, 1].map(() => setup({ db: createPosDb(factory), server: first.srv, offline: false }));
    for (const t of tabs) {
      await t.outbox.ready;
      t.engine.stop();
      expect(t.engine.knownTicket(id)).toBeUndefined();
      expect(t.outbox.find(e.seq)?.cashDiffRequest).toEqual(diffs.get(e.opId));
      await expect(t.engine.resolve(e.seq, 'pay_diff_kept')).rejects.toMatchObject({ code: 'POS_CASH_DIFF_PENDING' });
    }
    await Promise.all(tabs.map(t => t.engine.resolve(e.seq, 'pay_part_refunded')));
    const reopened = setup({ db: createPosDb(factory), server: first.srv, offline: false });
    await reopened.outbox.ready;
    const opId = remainingPaymentId(e.opId);
    expect(opId).not.toBe(e.opId);
    expect(reopened.outbox.entries()).toMatchObject([{ seq: e.seq, opId, state: 'queued', maybeSent: false, cmd: { amount: 7000, tendered: 7000, expectedRemaining: 7000 } }]);
    first.srv.edit(id, t => ({ ...t, status: 'PAID' }));
    await reopened.engine.drain();
    expect(reopened.outbox.find(e.seq)?.conflict?.pay).toMatchObject({ amount: 7000, closed: true });
    await reopened.engine.resolve(e.seq, 'pay_diff_kept');
    await reopened.engine.drain();
    reopened.engine.stop();
    expect(diffs.get(opId)).toMatchObject({ ticketId: id, amount: 7000, resolution: 'KEPT', reason: 'TICKET_CLOSED' });
    expect(diffs.size).toBe(2);
    expect(reopened.outbox.size).toBe(0);
  });

  it('art arda sürüm farkında alınan ödeme silinemez ve aynı kimlikle yeniden denenebilir', async () => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 10000 }]);
    const pay = s.outbox.entries()[1];
    s.srv.st.replaySupported = false;
    const command = s.srv.transport.command;
    s.srv.transport.command = async () => { throw new ApiError(409, 'Sürüm değişti', 'TICKET_VERSION', { ticket: s.srv.tickets.get(id) }); };
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.outbox.find(pay.seq)?.conflict).toMatchObject({ kind: 'payment', options: ['retry', 'pay_diff_refunded', 'pay_diff_kept'], pay: { amount: 10000 } });
    s.srv.transport.command = command;
    await s.engine.resolve(pay.seq, 'retry');
    await s.engine.drain();
    s.engine.stop();
    expect(s.events.some(event => event.type === 'sent' && event.entry.opId === pay.opId)).toBe(true);
    expect(s.outbox.size).toBe(0);
  });

  it('bir personelin toplu gönderimi 401 alınca diğer kasiyerin bağımsız adisyonu PIN beklemez', async () => {
    const s = setup({ tokens: { 'm-ayse': 'expired', 'm-ali': 'active' } });
    const ayse = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'çay' }]);
    const id = uuid();
    await s.engine.enqueue(s.base({ kind: 'OPEN', ticketId: id, open: { id }, membershipId: 'm-ali', staffName: 'Ali' }));
    s.srv.transport.replay = async () => { throw new ApiError(401, 'Oturum düştü.', 'POS_SESSION_REQUIRED'); };
    s.flags.offline = false;
    await s.engine.drain();
    s.engine.stop();
    expect(s.outbox.forTicket(ayse.id).map(e => e.state)).toEqual(['auth', 'auth']);
    expect(s.srv.tickets.has(id)).toBe(true);
    expect(s.outbox.forTicket(id)).toHaveLength(0);
  });

  it('uzun kuyruk tek tur sınırını aşınca yeni bir kasa işlemine gerek kalmadan tamamlanır', async () => {
    vi.useFakeTimers();
    const s = setup({ tokens: { 'm-ayse': 'ayse', 'm-ali': 'ali' } });
    try {
      const { id } = await s.openOffline([]);
      for (let i = 0; i < 201; i++) {
        await s.engine.enqueue(s.base({
          ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'çay' },
          ...(i % 2 ? {} : { membershipId: 'm-ali', staffName: 'Ali' }),
        }));
      }
      s.flags.offline = false;
      await s.engine.drain();
      await vi.advanceTimersByTimeAsync(2000);
      expect(s.outbox.size).toBe(0);
      expect(s.srv.tickets.get(id)?.lines[0].quantity).toBe(201);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      s.engine.stop();
      vi.useRealTimers();
    }
  });

  const receipt = { id: 'p1', kind: 'CASH', name: 'Nakit', amount: 2000, tendered: null, change: 0, status: 'SUCCESS', offline: true, matchStatus: null };
  const refund = { id: 'd1', amount: 2000, resolution: 'REFUNDED', reason: 'CLOSED' };

  it('ödeme silinemediğinde açık adisyon da korunur ve aynı işlem yeniden doğrulanabilir', async () => {
    const factory = new IDBFactory();
    const db = createPosDb(factory);
    const peer = createPosDb(factory);
    const s = setup({ db });
    try {
      const { id } = await s.openOffline([]);
      s.flags.offline = false;
      await s.engine.drain();
      s.engine.stop();
      const snapshots = new Snapshots(db);
      await snapshots.saveTicket(s.srv.tickets.get(id)!);
      const entry = await s.outbox.add(s.base({
        ticketId: id, maybeSent: true, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' },
      }));
      const finish = () => snapshots.finishTransfer(id, key => s.outbox.finishVerifiedPayment(entry, key));
      const remove = IDBObjectStore.prototype.delete;
      const fault = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
        if (this.name === 'outbox' && key === entry.seq) throw new Error('Ödeme kaydı silinemedi');
        return remove.call(this, key);
      });
      try {
        await expect(finish()).rejects.toThrow('Ödeme kaydı silinemedi');
      } finally { fault.mockRestore(); }
      const other = new Outbox(peer);
      await other.ready;
      const cached = new Snapshots(peer);
      expect(other.byOp(entry.opId)).toBeDefined();
      expect((await cached.ticket(id))?.id).toBe(id);
      expect(s.outbox.byOp(entry.opId)).toBeDefined();
      await expect(finish()).resolves.toBe(true);
      await other.reload();
      expect(other.byOp(entry.opId)).toBeUndefined();
      expect(await cached.ticket(id)).toBeNull();
    } finally { s.engine.stop(); }
  });

  it.each(['aynı hesap', 'başka hesap', 'bahşiş değişti', 'aynı kayıt'])(
    'devredilen ödemenin disk kontrolü ve açık kopyanın temizliği tek işlem (%s)', async durum => {
      const factory = new IDBFactory();
      const db = createPosDb(factory);
      const peer = createPosDb(factory);
      const s = setup({ db });
      try {
        const { id } = await s.openOffline([]);
        s.flags.offline = false;
        await s.engine.drain();
        const snapshots = new Snapshots(db);
        await snapshots.saveTicket(s.srv.tickets.get(id)!);
        expect(await snapshots.ticket(id)).toBeDefined();
        const entry = await s.outbox.add(s.base({
          ticketId: id, maybeSent: true, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, tip: 0, mode: 'AMOUNT' },
        }));
        const other = new Outbox(peer);
        await other.ready;
        if (durum === 'bahşiş değişti') {
          await peer.put('outbox', { ...entry, cmd: { ...entry.cmd, tip: 50 } });
        } else if (durum !== 'aynı kayıt') {
          await other.add(s.base({ ticketId: durum === 'aynı hesap' ? id : uuid(),
            cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 100, mode: 'AMOUNT' } }));
        }
        const ok = durum === 'aynı kayıt' || durum === 'başka hesap';
        const result = await snapshots.finishTransfer(id, key => s.outbox.finishVerifiedPayment(entry, key));
        expect(result).toBe(ok);
        expect(!!(await snapshots.ticket(id))).toBe(!ok);
        await other.reload();
        expect(!!other.byOp(entry.opId)).toBe(!ok);
        expect(other.size).toBe(durum === 'aynı kayıt' ? 0 : durum === 'aynı hesap' ? 2 : 1);
      } finally { s.engine.stop(); }
    },
  );

  it.each(['tam', 'yöntem düzeltildi', 'tutar', 'bahşiş', 'başka adisyon', 'işlem', 'yöntem', 'bekliyor', 'tam adisyon', 'başka kayıt'])(
    'devredilen hesabın yanıtı kayıp nakdi yalnız kesin ödeme kanıtıyla kapanır (%s)', async durum => {
      const db = memoryDb();
      const prepare = vi.spyOn(db, 'finishTransfer');
      const s = setup({ db });
      try {
        const { id } = await s.openOffline([]);
        s.flags.offline = false;
        await s.engine.drain();
        const shown = s.seen.length;
        const entry = await s.outbox.add(s.base({
          ticketId: id, maybeSent: true,
          cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' },
        }));
        if (durum === 'başka kayıt') {
          await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 500, mode: 'AMOUNT' } }));
        }
        (s.srv.transport as SyncTransport).opStatus = async clientOpId => ({
          clientOpId: durum === 'işlem' ? 'başka' : clientOpId, type: 'PAY', applied: true, hidden: true,
          ticketId: durum === 'başka adisyon' ? 'başka' : id,
          ticket: durum === 'tam adisyon' ? s.srv.tickets.get(id)! : null,
          payment: {
            ...receipt, tip: durum === 'bahşiş' ? 50 : 0, amount: durum === 'tutar' ? 1999 : 2000,
            status: durum === 'bekliyor' ? 'PENDING' : 'SUCCESS',
            paymentMethodId: durum === 'yöntem' || durum === 'yöntem düzeltildi' ? 'other' : 'cash',
            ...(durum === 'yöntem düzeltildi' ? { originalPaymentMethodId: 'cash' } : {}),
          },
        });
        await s.engine.drain();
        const paid = durum === 'tam' || durum === 'yöntem düzeltildi';
        expect(prepare).toHaveBeenCalledTimes(paid ? 1 : 0);
        if (paid) {
          expect(prepare).toHaveBeenCalledWith(entry.seq, 'tickets', id, expect.any(Function));
          expect(s.outbox.size).toBe(0);
          expect(s.events).toContainEqual(expect.objectContaining({ type: 'paymentVerified', transferred: true, outcome: 'paid' }));
        } else {
          expect(s.outbox.byOp(entry.opId)?.conflict?.code).toBe('POS_PAYMENT_UNVERIFIED');
        }
        expect(s.srv.calls.some(c => c.startsWith('command PAY'))).toBe(false);
        expect(s.seen).toHaveLength(shown);
      } finally { s.engine.stop(); }
    },
  );

  it.each<[string, Partial<OpStatus>]>([
    ['ödeme yok', {}], ['kimlik boş', { payment: { ...receipt, id: '' } }],
    ['tutar farklı', { payment: { ...receipt, amount: 1000 } }],
    ['işlem farklı', { payment: receipt, clientOpId: 'other' }],
    ['adisyon farklı', { payment: receipt, ticketId: 'other' }],
    ['kasa farkı var', { payment: receipt, cashDiff: refund }],
    ...['PENDING', 'PENDING_DEVICE_VOID', 'FAILED', 'VOIDED'].map((status): [string, Partial<OpStatus>] => [status, { payment: { ...receipt, status } }]),
  ])('işlenmiş yanıtı tek başına ödemeyi kapatmaz ve ikinci iade engellenir (%s)', async (_, patch) => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const e = await s.outbox.add(s.base({
      ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: { kind: 'payment', message: 'Kalan değişti', status: 409, options: ['pay_part_refunded'], at: new Date().toISOString(),
        pay: { amount: 2000, remaining: 1500, expectedRemaining: 2000, closed: false } },
    }));
    const transport: SyncTransport = s.srv.transport;
    const diff = vi.fn(async () => { throw new ApiError(409, 'İşlenmiş', 'POS_OP_APPLIED'); });
    transport.cashDiff = diff;
    transport.opStatus = async clientOpId => ({ clientOpId, applied: true, ticket: s.srv.tickets.get(id), ...patch });
    await expect(s.engine.resolve(e.seq, 'pay_part_refunded')).rejects.toMatchObject({ code: 'POS_PAYMENT_UNVERIFIED' });
    await expect(s.engine.resolve(e.seq, 'pay_part_refunded')).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    expect(s.outbox.find(e.seq)?.conflict?.options).toEqual(['verify_payment']);
    expect(s.outbox.find(e.seq)?.conflict?.message).toContain('İşlenmiş');
    expect(diff).toHaveBeenCalledTimes(1);
    transport.opStatus = async clientOpId => ({ clientOpId, applied: true, ticket: s.srv.tickets.get(id), payment: receipt });
    await s.engine.resolve(e.seq, 'verify_payment');
    s.engine.stop();
    expect(s.outbox.size).toBe(0);
    expect(diff).toHaveBeenCalledTimes(1);
  });

  it.each([['KEPT', true], ['REFUNDED', true], ['KEPT', false], ['REFUNDED', false]] as const)('ana kasa farkı zaten yazmışsa tek kayıt doğrulanır (%s, kapalı=%s)', async (resolution, closed) => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const transport: SyncTransport = s.srv.transport;
    const e = await s.outbox.add(s.base({ ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: { kind: 'payment', code: 'TICKET_CLOSED', message: 'kapandi', status: 409, options: ['pay_diff_refunded', 'pay_diff_kept'], at: new Date().toISOString() } }));
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false, ...(closed && { abandoned: { at: '2026-12-01', byName: 'Ali' } }), cashDiff: { ...refund, amount: 2000, resolution } });
    transport.cashDiff = vi.fn(async () => { throw new ApiError(409, 'Bu nakit kasa farkına yazılmış.', 'POS_OP_APPLIED'); });
    await s.engine.resolve(e.seq, 'pay_diff_kept');
    s.engine.stop();
    expect(s.outbox.size).toBe(0);
    expect(transport.cashDiff).toHaveBeenCalledTimes(1);
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'paymentVerified',
      outcome: resolution === 'KEPT' ? 'kept' : 'refunded',
      entry: expect.objectContaining({ conflict: expect.objectContaining({ message: 'Bu nakit kasa farkına yazılmış.' }) }) }));
  });

  it.each(['pay_diff_kept', 'pay_diff_refunded'] as const)('kapatılan kimlikte kanıt gelmeden kasa kararı açılmaz (%s)', async option => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const transport: SyncTransport = s.srv.transport;
    const e = await s.outbox.add(s.base({ ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: { kind: 'payment', code: 'POS_PAYMENT_ABANDONED', message: 'Kapalı', status: 409, options: ['verify_payment'], at: new Date().toISOString() } }));
    const diff = vi.fn(async () => ({ id: 'd1' }));
    transport.cashDiff = diff;
    const status = { clientOpId: e.opId, applied: false, ticketId: id, abandoned: { at: '2026-12-01', byName: 'Ali' }, cashDiff: null };
    for (const patch of [{ ticketId: 'başka' }, { clientOpId: 'başka' }, { abandoned: undefined }, { cashDiffRest: refund }]) {
      transport.opStatus = async () => ({ ...status, ...patch });
      await expect(s.engine.resolve(e.seq, 'verify_payment')).rejects.toMatchObject({ code: 'POS_PAYMENT_UNVERIFIED' });
    }
    transport.opStatus = async () => status;
    await s.engine.resolve(e.seq, 'verify_payment');
    expect(s.outbox.find(e.seq)?.conflict?.options).toEqual(['pay_diff_refunded', 'pay_diff_kept']);
    expect(diff).not.toHaveBeenCalled();
    await expect(s.engine.resolve(e.seq, 'retry')).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    await expect(s.engine.resolve(e.seq, option, e)).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    await s.engine.resolve(e.seq, option);
    s.engine.stop();
    expect(diff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clientOpId: e.opId, amount: 2000,
      resolution: option === 'pay_diff_kept' ? 'KEPT' : 'REFUNDED' }), expect.anything());
    expect(s.outbox.size).toBe(0);
  });

  it('ikinci fark varken iade tamamlandı sayılmaz', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const e = await s.outbox.add(s.base({
      ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: { kind: 'payment', code: 'POS_PAYMENT_HELD_RESOLVED', message: 'Önceki karar', status: 409,
        options: ['pay_diff_refunded'], at: new Date().toISOString() },
    }));
    const transport: SyncTransport = s.srv.transport;
    const diff = vi.fn(async () => { throw new Error('İkinci iade'); });
    transport.cashDiff = diff;
    await expect(s.engine.resolve(e.seq, 'pay_diff_refunded')).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    const rest = { ...refund, id: 'd2', amount: 1500 };
    const first = { ...refund, amount: 500 };
    for (const [cashDiff, cashDiffRest] of [[refund, rest], [null, refund], [first, rest], [first, { ...rest, resolution: 'KEPT' }],
      [first, { ...rest, id: first.id }], [{ ...first, amount: 2001 }, { ...rest, amount: -1 }],
      [{ ...first, amount: 500.5 }, { ...rest, amount: 1499.5 }]]) {
      transport.opStatus = async clientOpId => ({ clientOpId, applied: false, cashDiff, cashDiffRest });
      await expect(s.engine.resolve(e.seq, 'verify_payment')).rejects.toMatchObject({ code: 'POS_PAYMENT_UNVERIFIED' });
      expect(s.outbox.size).toBe(1);
    }
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false, cashDiff: refund, abandoned: { at: '2026-12-01', byName: 'Ali' } });
    await s.engine.resolve(e.seq, 'verify_payment');
    s.engine.stop();
    expect(s.outbox.size).toBe(0);
    expect(diff).not.toHaveBeenCalled();
  });

  it('iade edilmiş fark yalnız aynı işlem ve tutarla kapanır, eski seçenek tekrar para hareketi yaratmaz', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const e = await s.outbox.add(s.base({
      ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: { kind: 'payment', code: 'POS_PAYMENT_HELD_RESOLVED', message: 'Önceki karar', status: 409,
        options: ['pay_diff_refunded'], at: new Date().toISOString() },
    }));
    const transport: SyncTransport = s.srv.transport;
    const diff = vi.fn(async () => { throw new Error('İkinci iade'); });
    transport.cashDiff = diff;
    await expect(s.engine.resolve(e.seq, 'pay_diff_refunded')).rejects.toMatchObject({ code: 'POS_PAYMENT_CHANGED' });
    for (const cashDiff of [{ ...refund, amount: 500 }, { ...refund, resolution: 'KEPT' }, { ...refund, id: '' }]) {
      transport.opStatus = async clientOpId => ({ clientOpId, applied: false, cashDiff });
      await expect(s.engine.resolve(e.seq, 'verify_payment')).rejects.toMatchObject({ code: 'POS_PAYMENT_UNVERIFIED' });
      expect(s.outbox.size).toBe(1);
    }
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false, cashDiff: refund, abandoned: { at: '2026-12-01', byName: 'Ali' } });
    await s.engine.resolve(e.seq, 'verify_payment');
    s.engine.stop();
    expect(s.outbox.size).toBe(0);
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'paymentVerified', outcome: 'refunded' }));
    expect(diff).not.toHaveBeenCalled();
  });

  it('fazla tahsilat çözülürken ödemenin önceden işlendiği doğrulanırsa iade kaydı gösterilmez', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const e = await s.outbox.add(s.base({
      ticketId: id, state: 'conflict',
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 2000, expectedRemaining: 2000 },
      conflict: {
        kind: 'payment', message: 'Kalan değişti', status: 409, options: ['pay_part_refunded'], at: new Date().toISOString(),
        pay: { amount: 2000, remaining: 1500, expectedRemaining: 2000, closed: false },
      },
    }));
    const transport: SyncTransport = s.srv.transport;
    transport.cashDiff = async () => { throw new ApiError(409, 'İşlenmiş', 'POS_OP_APPLIED'); };
    transport.opStatus = async clientOpId => ({ clientOpId, applied: true, ticket: s.srv.tickets.get(id), payment: receipt });
    await s.engine.resolve(e.seq, 'pay_part_refunded');
    await s.engine.drain();
    s.engine.stop();
    expect(s.events.some(event => event.type === 'sent' && event.entry.opId === e.opId && event.duplicate)).toBe(true);
    expect(s.events.some(event => event.type === 'cashdiff' || event.type === 'resolved')).toBe(false);
    expect(s.outbox.size).toBe(0);
    expect(s.srv.calls).toHaveLength(1);
  });

  it.each([true, false])('yanıt kesilip istemci yeniden açılınca kalem farkı aynı işlem kimliğiyle sorgulanır (uygulandı: %s)', async (applied) => {
    const factory = new IDBFactory();
    const first = setup({ db: createPosDb(factory) });
    const { id } = await first.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    first.flags.offline = false;
    await first.engine.drain();

    const command = first.srv.transport.command;
    const operation = await first.engine.enqueue(first.base({
      ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: 'L1', quantity: 3 },
      base: { lineId: 'L1', quantity: 1 },
    }));
    first.srv.transport.command = async (ticketId, body) => {
      if (applied) await command(ticketId, body);
      first.flags.offline = true;
      throw new TypeError('Failed to fetch');
    };
    await first.engine.drain();
    first.engine.stop();
    first.srv.transport.command = command;
    if (!applied) {
      first.srv.edit(id, (ticket) => ({ ...ticket, lines: ticket.lines.map((line) => ({ ...line, quantity: 5 })) }));
    }

    const reopened = setup({ db: createPosDb(factory), server: first.srv });
    const status = vi.fn<NonNullable<SyncTransport['opStatus']>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ clientOpId: operation.opId, applied, ...(applied ? { ticket: first.srv.tickets.get(id)! } : {}) });
    (reopened.srv.transport as SyncTransport).opStatus = status;
    await reopened.outbox.ready;
    expect(reopened.outbox.byOp(operation.opId)?.maybeSent).toBe(true);

    reopened.flags.offline = false;
    await reopened.engine.wake();
    await reopened.engine.drain();
    expect(reopened.outbox.byOp(operation.opId)?.state).toBe('queued');
    await reopened.engine.wake();
    await reopened.engine.drain();
    reopened.engine.stop();
    expect(status.mock.calls.map(([opId]) => opId)).toEqual([operation.opId, operation.opId]);
    expect(first.srv.tickets.get(id)?.lines[0].quantity).toBe(applied ? 3 : 5);
    if (applied) expect(reopened.outbox.byOp(operation.opId)).toBeUndefined();
    else expect(reopened.outbox.byOp(operation.opId)?.conflict?.kind).toBe('line_changed');
  });

  it.each([408, 429, 502])('toplu gönderim %i veya eksik yanıtta tekil isteklere dönüşmez, aynı anahtarlarla yinelenir', async status => {
    vi.useFakeTimers();
    const s = setup();
    try {
      const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
      const ids = s.outbox.entries().map(e => e.opId);
      const replay = s.srv.transport.replay;
      s.srv.transport.replay = async ops => {
        if (status !== 502) throw new ApiError(status, 'Geçici hata');
        const actual = await replay(ops);
        return { results: actual.results.slice(0, 1) };
      };
      s.flags.offline = false;
      await s.engine.drain();
      expect(s.outbox.entries().map(e => e.opId)).toEqual(ids);
      expect(s.outbox.entries().every(e => e.lastError?.status === status && e.nextAt)).toBe(true);
      expect(s.srv.calls.filter(c => !c.startsWith('replay'))).toEqual([]);
      s.srv.transport.replay = replay;
      await vi.advanceTimersByTimeAsync(2);
      expect(s.outbox.size).toBe(0);
      expect(s.srv.tickets.get(id)?.lines).toEqual([expect.objectContaining({ quantity: 1 })]);
    } finally {
      s.engine.stop();
      vi.useRealTimers();
    }
  });

  it('işlem sorgusu 429 aldığında komutu tekrar göndermeden durumu yeniden sorgular', async () => {
    vi.useFakeTimers();
    const s = setup();
    try {
      const { id } = await s.openOffline([]);
      s.flags.offline = false;
      await s.engine.drain();
      const entry = await s.outbox.add(s.base({
        ticketId: id, maybeSent: true,
        cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 500, mode: 'AMOUNT' },
      }));
      const status = vi.fn<NonNullable<SyncTransport['opStatus']>>()
        .mockRejectedValueOnce(new ApiError(429, 'Bekleyin'))
        .mockResolvedValue({ clientOpId: entry.opId, applied: true, ticket: s.srv.tickets.get(id)!, payment: { ...receipt, amount: 500 } });
      (s.srv.transport as SyncTransport).opStatus = status;
      await s.engine.drain();
      expect(s.outbox.byOp(entry.opId)?.lastError?.status).toBe(429);
      await vi.advanceTimersByTimeAsync(2);
      expect(status).toHaveBeenCalledTimes(2);
      expect(s.srv.calls.some(c => c.startsWith('command PAY'))).toBe(false);
      expect(s.outbox.size).toBe(0);
    } finally {
      s.engine.stop();
      vi.useRealTimers();
    }
  });

  it('başka sekme ürünü sildiyse eski paketteki kalem gönderilmez', async () => {
    const db = memoryDb();
    const sender = setup({ db });
    const { id } = await sender.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    const other = new Outbox(db);
    await other.ready;
    await other.remove(other.entries()[1].seq);
    sender.flags.offline = false;
    await sender.engine.drain();
    expect(sender.srv.tickets.get(id)?.lines).toEqual([]);
    expect(sender.srv.replays).toEqual([]);
    expect(sender.outbox.size).toBe(0);
  });

  it('çakışmanın arkasında bekleyen kayıt zamanlayıcıyı sürekli tetiklemez, diğer adisyon yeniden denenir', async () => {
    vi.useFakeTimers();
    const s = setup();
    try {
      const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
      const [open, waiting] = s.outbox.entries();
      await s.outbox.update(open.seq, { state: 'conflict' });
      await s.outbox.update(waiting.seq, { nextAt: Date.now() + 10 });
      const other = await s.openOffline([]);
      const otherOpen = s.outbox.forTicket(other.id)[0];
      await s.outbox.update(otherOpen.seq, { nextAt: Date.now() + 50 });

      s.flags.offline = false;
      await s.engine.drain();
      await vi.advanceTimersByTimeAsync(10);
      expect(s.events.filter((e) => e.type === 'drained')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(40);
      expect(s.srv.tickets.has(other.id)).toBe(true);
      expect(s.outbox.forTicket(id)).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      s.engine.stop();
      vi.useRealTimers();
    }
  });

  it('kesikken açılan adisyon ve eklemeler tek toplu istekle (replay) sırayla ve sürümlü gider; geçici kalem sunucunun kalemine eşlenir', async () => {
    const s = setup();
    const ADD = uuid();
    const id = uuid();
    await s.engine.enqueue(s.base({ kind: 'OPEN', ticketId: id, open: { id, tempNumber: 2 } }));
    await s.engine.enqueue(s.base({ opId: ADD, ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost', quantity: 2 } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: `tmp-${ADD}`, quantity: 3 }, base: { lineId: `tmp-${ADD}`, quantity: 1, fromTmp: true } }));
    expect(s.srv.calls).toEqual([]); // kesikken gönderilmez
    s.flags.offline = false;
    await s.engine.drain();
    // 1. tur: açılış + iki ekleme (geçici kalemli komut bekler); 2. tur: eşlenmiş kalemle adet.
    expect(s.srv.calls).toEqual(['replay 3', 'command SET_QUANTITY v3']);
    const [open, a1, a2] = s.srv.replays[0];
    expect(open).toMatchObject({ kind: 'OPEN', body: { id, offline: true, tempNumber: 2, clientAt: '2026-12-13T10:00:00.000Z' } });
    expect(a1).toMatchObject({ kind: 'COMMAND', ticketId: id, body: { type: 'ADD_ITEM', menuItemId: 'cay', version: 1, offline: true } });
    expect(a2).toMatchObject({ body: { version: 2 } });
    expect(s.outbox.size).toBe(0);
    const t = s.srv.tickets.get(id)!;
    expect(t.lines.map((l) => [l.id, l.menuItemId, l.quantity])).toEqual([
      ['L1', 'cay', 3],
      ['L2', 'tost', 2],
    ]);
    expect(s.events.find((e) => e.type === 'opened')).toMatchObject({ tempNumber: 2, number: t.number });
    expect(s.events.find((e) => e.type === 'lines')).toMatchObject({ map: { [`tmp-${ADD}`]: 'L1' } });
    expect(s.engine.alias(`tmp-${ADD}`)).toBe('L1');
  });

  it('ağ hatası: kayıt silinmez, artan beklemeyle AYNI clientOpId ile yeniden denenir; sunucuda zaten uygulanmışsa tekrar tek sayılır', async () => {
    const s = setup();
    const { id, ops } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.srv.st.down = true;
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.outbox.size).toBe(2);
    expect(s.outbox.entries().every((e) => e.attempts === 1 && e.nextAt && e.offline)).toBe(true);
    s.srv.st.down = false;
    await s.engine.wake();
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    const sent = s.srv.replays.at(-1)!;
    expect(sent[1].body.clientOpId).toBe(ops[0]);
    // Aynı kuyruk ikinci kez gönderilse de sunucu tekrarı tek uygular (duplicate).
    const again = await s.srv.transport.command(id, { type: 'ADD_ITEM', menuItemId: 'cay', clientOpId: ops[0], version: 99 });
    expect(again.duplicate).toBe(true);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(1);
  });

  it.each(['tek', 'toplu', 'sıralı'])('sürüm reddinden hemen sonra kesilirse eklemeler görünür kalır (%s)', async yol => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    s.srv.st.replaySupported = yol !== 'sıralı';
    for (const menuItemId of yol === 'tek' ? ['tost'] : ['tost', 'su']) {
      await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId } }));
    }
    s.srv.edit(id, t => ({ ...t }));
    const version = s.srv.tickets.get(id)!.version;
    const { replay, command } = s.srv.transport;
    s.srv.transport.replay = async ops => {
      const result = await replay(ops);
      s.flags.offline = true;
      return result;
    };
    s.srv.transport.command = async (tid, body) => {
      try { return await command(tid, body); }
      finally { s.flags.offline = true; }
    };
    s.flags.offline = false;
    await s.engine.drain();
    s.engine.stop();
    expect(s.seen.at(-1)?.version).toBe(version);
    expect(s.outbox.size).toBe(yol === 'tek' ? 1 : 2);
    for (const e of s.outbox.entries()) expect(e.sentFrom).toEqual({ ticketId: id, version });
  });
  it('toplu yanıtta "duplicate" kayıt düşer; hata çakışma olur, aynı adisyonun sonrakiler "skipped" ile bekler, diğer adisyon sürer', async () => {
    const s = setup();
    const first = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }, { type: 'ADD_ITEM', menuItemId: 'yok' }, { type: 'ADD_ITEM', menuItemId: 'tost' }]);
    const other = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'su' }]);
    s.srv.st.reject.add('yok');
    // Açılış daha önce sunucuya ulaşmış ama yanıt kaybolmuş: duplicate.
    const openEntry = s.outbox.entries()[0];
    await s.srv.transport.open({ clientOpId: openEntry.opId, id: first.id });
    s.flags.offline = false;
    await s.engine.drain();
    const left = s.outbox.entries();
    expect(left.map((e) => [e.cmd?.type === 'ADD_ITEM' ? e.cmd.menuItemId : e.kind, e.state])).toEqual([
      ['yok', 'conflict'],
      ['tost', 'queued'],
    ]);
    expect(left[0].conflict).toMatchObject({ kind: 'rejected', message: 'Ürün satışta değil.', options: ['discard'] });
    expect(s.srv.tickets.get(other.id)!.lines).toHaveLength(1);
    expect(s.events.filter((e) => e.type === 'conflict')).toHaveLength(1);

    // Vazgeç: kayda geçer (olay), bekleyen ürün sonra gider.
    await s.engine.resolve(left[0].seq, 'discard');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    expect(s.events.find((e) => e.type === 'discarded')).toMatchObject({ reason: 'discard' });
    expect(s.srv.tickets.get(first.id)!.lines.map((l) => l.menuItemId)).toEqual(['cay', 'tost']);
  });

  it('sunucu toplu ucu bilmiyorsa (404) işlemler tek tek eski uçlarla gider; istemci kimliği kabul edilmezse sonraki kayıtlar sunucu kimliğine yazılır', async () => {
    const s = setup();
    s.srv.st.replaySupported = false;
    s.srv.st.ignoreId = true;
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }, { type: 'ADD_ITEM', menuItemId: 'tost' }]);
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.calls).toEqual(['replay 3', 'open ' + s.srv.calls[1].slice(5), 'command ADD_ITEM v1', 'command ADD_ITEM v2']);
    const remap = s.events.find((e) => e.type === 'remap') as Extract<SyncEvent, { type: 'remap' }>;
    expect(remap.from).toBe(id);
    expect(s.engine.ticketAlias(id)).toBe(remap.to);
    expect(s.srv.tickets.get(remap.to)!.lines).toHaveLength(2);
    // Bir sonraki boşaltmada toplu uç denenmez.
    await s.engine.enqueue(s.base({ ticketId: remap.to, cmd: { type: 'ADD_ITEM', menuItemId: 'su' } }));
    await s.engine.enqueue(s.base({ ticketId: remap.to, cmd: { type: 'ADD_ITEM', menuItemId: 'ayran' } }));
    await s.engine.drain();
    expect(s.srv.calls.filter((c) => c.startsWith('replay'))).toHaveLength(1);
  });

  it('409 sürüm: kalem değişmediyse güncel sürümle yeniden gönderilir; değiştiyse çakışma ve "Benim değişikliğimi uygula"', async () => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    // Başka cihaz tost ekledi (sürüm ilerledi); bizim adet komutumuz eski sürümle.
    s.srv.edit(id, (t) => ({ ...t, lines: [...t.lines, { id: 'X', menuItemId: 'tost', quantity: 1 } as TicketLine] }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: 'L1', quantity: 2 }, base: { lineId: 'L1', quantity: 1, note: null } }));
    await s.engine.drain();
    expect(s.srv.calls.slice(-2)).toEqual(['command SET_QUANTITY v2', 'command SET_QUANTITY v3']);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(2);

    // Bu kez aynı kalem başka cihazda 5 oldu.
    s.srv.edit(id, (t) => ({ ...t, lines: t.lines.map((l) => (l.id === 'L1' ? { ...l, quantity: 5 } : l)) }));
    const e = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: 'L1', quantity: 3 }, base: { lineId: 'L1', quantity: 2, note: null } }));
    await s.engine.drain();
    expect(s.outbox.find(e.seq)!.conflict).toMatchObject({ kind: 'line_changed', options: ['apply_mine', 'keep_server'] });
    await s.engine.resolve(e.seq, 'apply_mine');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(3);
  });

  it.each([true, false])('başka kasanın adisyon notu kuyruktaki eski notla ezilmez (güncel sürüm biliniyor: %s)', async known => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const e = await s.engine.enqueue(s.base({
      ticketId: id, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'Acele' }, base: { note: null },
    }));
    s.srv.edit(id, t => ({ ...t, ticketNote: 'Fındık alerjisi' }));
    if (known) s.engine.noteTicket(s.srv.tickets.get(id)!);
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.calls.filter(c => c.startsWith('command SET_TICKET_NOTE'))).toHaveLength(known ? 0 : 1);
    expect(s.outbox.find(e.seq)?.conflict).toMatchObject({ options: ['keep_server'] });
    await s.engine.resolve(e.seq, 'keep_server');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get(id)?.ticketNote).toBe('Fındık alerjisi');
  });

  it.each([true, false])('not çakışmasının ardındaki nakit bekler ve çözümden sonra aynı kimlikle bir kez işlenir (güncel sürüm biliniyor: %s)', async known => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const e = await s.engine.enqueue(s.base({
      ticketId: id, cmd: { type: 'SET_TICKET_NOTE', ticketNote: 'Acele' }, base: { note: null },
    }));
    const payment = await s.engine.enqueue(s.base({
      ticketId: id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000, expectedRemaining: 5000 },
    }));
    s.srv.edit(id, t => ({ ...t, ticketNote: 'Fındık alerjisi' }));
    if (known) s.engine.noteTicket(s.srv.tickets.get(id)!);
    s.flags.offline = false;
    await s.engine.drain();
    await s.engine.drain();
    expect(s.outbox.byOp(payment.opId)?.state).toBe('queued');
    expect(s.srv.payments).toEqual([]);
    expect(s.outbox.find(e.seq)?.conflict).toMatchObject({ options: ['keep_server'] });
    await s.engine.resolve(e.seq, 'keep_server');
    await s.engine.drain();
    await s.engine.drain();
    expect(s.srv.payments).toEqual([{ opId: payment.opId, amount: 5000 }]);
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get(id)?.ticketNote).toBe('Fındık alerjisi');
  });

  it('adet çakışması ekrandayken değişen kalem notu eski seçimle ezilmez', async () => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const e = await s.engine.enqueue(s.base({
      ticketId: id, cmd: { type: 'SET_NOTE', lineId: 'L1', note: 'Acele' },
      base: { lineId: 'L1', quantity: 1, note: null },
    }));
    s.srv.edit(id, t => ({ ...t, lines: t.lines.map(l => ({ ...l, quantity: 2 })) }));
    s.engine.noteTicket(s.srv.tickets.get(id)!);
    s.flags.offline = false;
    await s.engine.drain();
    const shown = s.outbox.find(e.seq)!;
    expect(shown.conflict?.options).toContain('apply_mine');
    s.srv.edit(id, t => ({ ...t, lines: t.lines.map(l => ({ ...l, note: 'Süt alerjisi' })) }));
    s.engine.noteTicket(s.srv.tickets.get(id)!);
    await expect(s.engine.resolve(e.seq, 'apply_mine', shown)).rejects.toMatchObject({ code: 'POS_NOTE_CHANGED' });
    await s.engine.resolve(e.seq, 'keep_server', shown);
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get(id)?.lines[0].note).toBe('Süt alerjisi');
  });

  it('kalem başka cihazda değişti ve istemci güncel sürümü (canlı akıştan) zaten biliyor: komut gönderilmeden çakışma (üzerine yazılmaz)', async () => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const e = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: 'L1', quantity: 3 }, base: { lineId: 'L1', quantity: 1, note: null } }));
    // Başka cihaz adedi 2 yaptı; dönüşte ekran güncel adisyonu (yeni sürümüyle) okudu.
    s.srv.edit(id, (t) => ({ ...t, lines: t.lines.map((l) => (l.id === 'L1' ? { ...l, quantity: 2 } : l)) }));
    s.engine.noteTicket(s.srv.tickets.get(id)!);
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.calls.filter((c) => c.startsWith('command SET_QUANTITY'))).toEqual([]);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(2);
    expect(s.outbox.find(e.seq)!.conflict).toMatchObject({ kind: 'line_changed', message: 'Kalem başka cihazda değişti.', options: ['apply_mine', 'keep_server'] });
    await s.engine.resolve(e.seq, 'apply_mine');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(3);
  });

  it('kapanan adisyon: kuyruktaki ürünler yeni adisyona aktarılır (yeni geçici numara)', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_CUSTOMER', customer: 'Ali' } }));
    s.srv.edit(id, (t) => ({ ...t, status: 'PAID' }));
    s.flags.offline = false;
    await s.engine.drain();
    const c = s.outbox.entries()[0];
    expect(c.conflict).toMatchObject({ kind: 'closed', options: ['to_new_ticket', 'discard'] });
    await s.engine.resolve(c.seq, 'to_new_ticket');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
    const moved = s.events.find((e) => e.type === 'moved') as Extract<SyncEvent, { type: 'moved' }>;
    expect(moved).toMatchObject({ from: id, count: 1 });
    expect(s.srv.tickets.get(moved.to)!.lines.map((l) => l.menuItemId)).toEqual(['cay']);
    expect(s.events.find((e) => e.type === 'discarded')).toMatchObject({ reason: 'to_new_ticket' });
  });

  it('masa başka cihazda açıldı: "Masadaki adisyona ekle" kayıtları masadaki adisyona yazar', async () => {
    const s = setup();
    // Masada sunucuda açık adisyon var.
    const existing = await s.srv.transport.open({ clientOpId: uuid(), id: 'tk-9', tableId: 'tb-1' });
    const realOpen = s.srv.transport.open;
    s.srv.transport.open = async (body) => {
      if (body.tableId === 'tb-1') throw new ApiError(409, 'Masa dolu.', 'TABLE_OCCUPIED', { ticket: { id: 'tk-9', number: existing.ticket.number } });
      return realOpen(body);
    };
    s.srv.st.replaySupported = false;
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }], 'tb-1');
    const sent: string[] = [];
    const command = s.srv.transport.command;
    s.srv.transport.command = async (tid, body, ...rest) => { sent.push(body.type); return command(tid, body, ...rest); };
    s.flags.offline = false;
    await s.engine.drain();
    const c = s.outbox.entries()[0];
    expect(c.conflict).toMatchObject({ kind: 'table_occupied', tableTicketId: 'tk-9' });
    s.flags.offline = true;
    // Kendi adisyonunun garsonu ve masası değişmişti: masadaki adisyonun garsonuna ve masasına dokunulmaz.
    const own = [await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_WAITER', membershipId: 'm-ali' }, waiterName: 'Ali' })),
      await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'MOVE_TABLE', fromTableId: 'tb-1', tableId: 'tb-2' } }))];
    s.flags.offline = false;
    await s.engine.resolve(c.seq, 'add_to_table_ticket');
    expect(own.map(e => s.outbox.byOp(e.opId))).toEqual([undefined, undefined]);
    await s.engine.drain();
    expect(sent).toEqual(['ADD_ITEM']);
    expect(s.outbox.size).toBe(0);
    expect(s.srv.tickets.get('tk-9')!.lines.map((l) => l.menuItemId)).toEqual(['cay']);
  });

  it('401: kayıtlar PIN bekler (auth); jeton yoksa da; personel PIN girince sürer', async () => {
    const s = setup({ tokens: {} });
    await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.outbox.entries().every((e) => e.state === 'auth')).toBe(true);
    expect(s.events.find((e) => e.type === 'auth')).toMatchObject({ membershipId: 'm-ayse', count: 2 });
    expect(s.srv.calls).toEqual([]);

    s.tokens['m-ayse'] = 'pss_eski';
    s.srv.st.unauthorized = true;
    await s.engine.reauth('m-ayse');
    await s.engine.drain();
    expect(s.outbox.entries().every((e) => e.state === 'auth')).toBe(true);

    s.srv.st.unauthorized = false;
    s.tokens['m-ayse'] = 'pss_yeni';
    await s.engine.reauth('m-ayse');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
  });

  it('etkileşimli gönderim: çevrimiçiyken sunucunun adisyonuyla, ağ yoksa "kuyrukta" ile çözülür; ilk gönderimde reddedilen komut hatayla döner ve kuyrukta kalmaz', async () => {
    const s = setup({ offline: false });
    const { id } = await s.openOffline([]);
    await s.engine.drain();
    const ok = await s.engine.submit(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    await expect(ok.outcome).resolves.toMatchObject({ status: 'ok', ticket: { version: 2 } });

    s.srv.st.down = true;
    const queued = await s.engine.submit(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    await expect(queued.outcome).resolves.toMatchObject({ status: 'queued' });
    expect(s.outbox.size).toBe(1);
    s.srv.st.down = false;

    s.srv.st.reject.add('yok');
    await s.engine.wake();
    await s.engine.drain();
    const bad = await s.engine.submit(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'yok' } }));
    await expect(bad.outcome).rejects.toThrow('Ürün satışta değil.');
    expect(s.outbox.size).toBe(0);
  });

  it('ekleme sonrası geçici kalem eşleme: yeni kalem, birleşen kalem, adet boyunca dağıtılmış seçim', () => {
    const t = (lines: Partial<TicketLine>[]) => ({ id: 't', version: 1, lines }) as unknown as Ticket;
    const op = '22222222-2222-4222-8222-222222222222';
    expect(mapAddedLines(t([{ id: 'a', menuItemId: 'cay', quantity: 1 }]), t([{ id: 'a', menuItemId: 'cay', quantity: 1 }, { id: 'b', menuItemId: 'tost', quantity: 1 }]), { type: 'ADD_ITEM', menuItemId: 'tost' }, op)).toEqual({ [`tmp-${op}`]: 'b' });
    expect(mapAddedLines(t([{ id: 'a', menuItemId: 'cay', quantity: 1 }]), t([{ id: 'a', menuItemId: 'cay', quantity: 2 }]), { type: 'ADD_ITEM', menuItemId: 'cay' }, op)).toEqual({ [`tmp-${op}`]: 'a' });
    const units = [{ options: [{ optionId: 'x' }] }, { options: [{ optionId: 'y' }] }, { options: [{ optionId: 'x' }] }];
    expect(mapAddedLines(t([]), t([{ id: 'p', menuItemId: 'latte', quantity: 2 }, { id: 'q', menuItemId: 'latte', quantity: 1 }]), { type: 'ADD_ITEM', menuItemId: 'latte', units }, op)).toEqual({ [`tmp-${op}-0`]: 'p', [`tmp-${op}-1`]: 'q' });
  });

  // ---- İnceleme düzeltmeleri (POS-10a) ----

  it('HIGH-1: gönderim öncesi "gönderilmiş olabilir" kalıcı yazılır; hiç gönderilmemiş eklemenin kalemi silinince ekleme kuyruktan çıkar, gönderilmiş olabilecekte çıkmaz', async () => {
    const factory = new IDBFactory();
    const s = setup({ db: createPosDb(factory) });
    const id = uuid();
    const OP = uuid();
    await s.engine.enqueue(s.base({ kind: 'OPEN', ticketId: id, open: { id, tempNumber: 1 } }));
    await s.engine.enqueue(s.base({ opId: OP, ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    // Hiç gönderilmedi: ekleme ve ona bağlı not birlikte çıkar.
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_NOTE', lineId: `tmp-${OP}`, note: 'az' } }));
    expect(await s.engine.cancelQueuedAdd(`tmp-${OP}`)).toBe(true);
    expect(s.outbox.entries().map((e) => e.kind)).toEqual(['OPEN']);

    const OP2 = uuid();
    await s.engine.enqueue(s.base({ opId: OP2, ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    // Gönderim sırasında depoda işaret var mı (yanıt kaybolur: ağ hatası).
    let markedBeforeSend: boolean[] = [];
    s.srv.transport.replay = async () => {
      markedBeforeSend = (await createPosDb(factory).getAll<{ maybeSent?: boolean }>('outbox')).map((e) => !!e.maybeSent);
      throw new TypeError('Failed to fetch');
    };
    s.flags.offline = false;
    await s.engine.drain();
    expect(markedBeforeSend).toEqual([true, true]);
    s.flags.offline = true;
    expect(s.outbox.byOp(OP2)!.maybeSent).toBe(true);
    // Yanıt kaybolmuş olabilir: sessizce silinmez (çağıran REMOVE_LINE'ı arkasına yazar).
    expect(await s.engine.cancelQueuedAdd(`tmp-${OP2}`)).toBe(false);
    expect(s.outbox.byOp(OP2)).toBeDefined();
  });

  it('HIGH-2: seçimle gönderim arasında (sürüm sorgusu sürerken) ekranın sildiği kayıt gönderilmez', async () => {
    const s = setup();
    const a = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    // Sürümü bilinmeyen bir adisyon (sayfa yenilendi) + bilinen adisyona iki komut.
    const unknown = (await s.srv.transport.open({ clientOpId: uuid(), id: 'tk-x' })).ticket;
    await s.engine.enqueue(s.base({ ticketId: unknown.id, cmd: { type: 'ADD_ITEM', menuItemId: 'su' } }));
    const victim = await s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    const realGet = s.srv.transport.getTicket;
    s.srv.transport.getTicket = async (id: string) => {
      await s.outbox.remove(victim.seq); // ekran tam bu sırada siler
      return realGet(id);
    };
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.tickets.get(a.id)!.lines.map((l) => l.menuItemId)).toEqual(['cay']);
    expect(s.srv.calls.some((c) => c === 'command ADD_ITEM v2')).toBe(false);
    expect(s.srv.tickets.get(unknown.id)!.lines.map((l) => l.menuItemId)).toEqual(['su']);
  });

  it('HIGH-3: sunucu addedLineIds verirse eşleme ona göre (bilinen hal ileride olsa da); eski sunucuda emin olunamazsa eşlenmez', async () => {
    const s = setup();
    s.srv.st.addedIds = true;
    const OP = uuid();
    const id = uuid();
    await s.engine.enqueue(s.base({ kind: 'OPEN', ticketId: id, open: { id, tempNumber: 1 } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    // Canlı akış bilinen hali ileri taşıdı (başka cihaz tost ekledi): fark yanlış kalemi gösterirdi.
    s.srv.edit(id, (t) => ({ ...t, lines: [...t.lines, { id: 'X', menuItemId: 'tost', quantity: 1 } as TicketLine] }));
    s.engine.noteTicket(s.srv.tickets.get(id)!);
    await s.engine.enqueue(s.base({ opId: OP, ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: `tmp-${OP}`, quantity: 4 }, base: { fromTmp: true } }));
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.engine.alias(`tmp-${OP}`)).toBe('X');
    expect(s.srv.tickets.get(id)!.lines.find((l) => l.id === 'X')!.quantity).toBe(4);
    expect(s.outbox.size).toBe(0);

    // Eski sunucu, tekrar gelen yanıt (önceki hal belirsiz): eşleme yapılmaz.
    const t = (q: number, version: number) => ({ id: 't', version, lines: [{ id: 'a', menuItemId: 'cay', quantity: q }] }) as unknown as Ticket;
    expect(lineMapFor(t(1, 1), t(2, 2), { type: 'ADD_ITEM', menuItemId: 'cay' }, OP, undefined, true)).toEqual({});
    expect(lineMapFor(t(1, 1), t(2, 5), { type: 'ADD_ITEM', menuItemId: 'cay' }, OP, undefined, false)).toEqual({});
    expect(lineMapFor({ id: 't', version: 1 } as unknown as Ticket, t(2, 2), { type: 'ADD_ITEM', menuItemId: 'cay' }, OP, undefined, false)).toEqual({});
    expect(lineMapFor(t(1, 1), t(2, 2), { type: 'ADD_ITEM', menuItemId: 'cay' }, OP, undefined, false)).toEqual({ [`tmp-${OP}`]: 'a' });
    expect(lineMapFor(null, t(2, 9), { type: 'ADD_ITEM', menuItemId: 'cay' }, OP, ['z'], true)).toEqual({ [`tmp-${OP}`]: 'z' });
  });

  it('MED-4: kilit başka sekmedeyse bu sekme göndermez; silinmiş kayıt başka sekmenin güncellemesiyle geri gelmez', async () => {
    const factory = new IDBFactory();
    const s = setup({ db: createPosDb(factory), exclusive: async () => null });
    await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.calls).toEqual([]);
    expect(s.events.some((e) => e.type === 'drained')).toBe(false);
    s.engine.stop();

    // İki sekme aynı depoda: B siler, A eski aynasıyla günceller → kayıt geri yazılmaz.
    const a = new Outbox(createPosDb(factory));
    const b = new Outbox(createPosDb(factory));
    await Promise.all([a.ready, b.ready]);
    const seq = a.entries()[1].seq;
    await b.remove(seq);
    await a.update(seq, { attempts: 3 });
    expect(await createPosDb(factory).count('outbox')).toBe(1);
    expect(a.find(seq)).toBeUndefined();
    await a.reload();
    expect(a.size).toBe(1);
  });

  it.each(['SEND', 'PAY'])('yeni adisyona %s taşınırken yalnız yeni kalemin mutfak gönderimi korunur', async type => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    s.engine.stop();
    const add = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    const line = 'tmp-' + add.opId;
    const marks = ['bar:KITCHEN:2000', 'kasa:RECEIPT'];
    const task = await s.outbox.add(s.base({ ticketId: id, cmd: type === 'SEND'
      ? { type: 'SEND', lineIds: ['eski', line] }
      : { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT', localPrinted: marks } }));
    if (type === 'PAY') await s.outbox.update(task.seq, {
      pendingPaymentPrint: [{ id: 'bar-1', at: 1, marks: [marks[0]] }, { id: 'bill-1', at: 1, marks: [marks[1]] }],
      hubPrint: { state: 'unsure', marks, at: 1, label: '1',
      lines: [{ id: line, quantity: 1 }, { id: 'eski', quantity: 1 }], routes: { bar: [line, 'eski'] } } });
    await s.outbox.update(add.seq, { state: 'conflict', conflict: { kind: 'closed', message: 'kapandı', options: ['to_new_ticket'], status: 409, at: '' } });
    await s.engine.resolve(add.seq, 'to_new_ticket');
    const moved = s.outbox.byOp(task.opId);
    expect(moved?.cmd).toMatchObject(type === 'SEND' ? { type, lineIds: [line] }
      : { type, amount: 2000, localPrinted: ['bar:KITCHEN:1000', 'kasa:RECEIPT'] });
    if (type === 'PAY') expect(moved?.pendingPaymentPrint).toEqual([
      { id: 'bar-1', at: 1, marks: ['bar:KITCHEN:1000'] },
      { id: 'bill-1', at: 1, marks: ['kasa:RECEIPT'] },
    ]);
    expect(moved?.ticketId).toBe(s.outbox.byOp(add.opId)?.ticketId);
    expect(moved?.ticketId).not.toBe(id);
  });

  it('MED-5: "yeni adisyona aktar" tek işlemde yazılır (yeniden açılışta yeni kayıtlar var, eskiler yok); takas yarıda kalırsa hiçbir şey silinmez', async () => {
    const factory = new IDBFactory();
    const s = setup({ db: createPosDb(factory) });
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    s.srv.edit(id, (t) => ({ ...t, status: 'PAID' }));
    s.engine.stop();
    // Çakışmayı doğrudan yaz (ağsız).
    const c = s.outbox.entries()[0];
    await s.outbox.update(c.seq, { state: 'conflict', conflict: { kind: 'closed', message: 'kapandı', options: ['to_new_ticket', 'discard'], status: 409, at: '' } });
    await s.engine.resolve(c.seq, 'to_new_ticket');
    const reopened = new Outbox(createPosDb(factory));
    await reopened.ready;
    expect(reopened.entries().map((e) => [e.kind, e.ticketId === id])).toEqual([
      ['OPEN', false],
      ['COMMAND', false],
    ]);
    expect(reopened.entries()[1].opId).toBe(c.opId);

    // Atomiklik: eklenecek değer yazılamazsa silme de geri alınır.
    const db = createPosDb(factory);
    const before = await db.count('outbox');
    await expect(db.swap('outbox', [reopened.entries()[0].seq], [{ bad: () => 1 }])).rejects.toBeTruthy();
    expect(await db.count('outbox')).toBe(before);
  });

  it('MED-6: sürüm sorgusu ağ hatası alırsa o kayıt beklemeye alınır (kuyruk durmaz), diğer adisyon gider', async () => {
    const s = setup();
    const known = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    const other = (await s.srv.transport.open({ clientOpId: uuid(), id: 'tk-y' })).ticket;
    const stuck = await s.engine.enqueue(s.base({ ticketId: other.id, cmd: { type: 'ADD_ITEM', menuItemId: 'su' } }));
    await s.engine.enqueue(s.base({ ticketId: known.id, cmd: { type: 'ADD_ITEM', menuItemId: 'tost' } }));
    s.srv.transport.getTicket = async () => {
      throw new ApiError(503, 'Bakımda.');
    };
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.srv.tickets.get(known.id)!.lines.map((l) => l.menuItemId)).toEqual(['cay', 'tost']);
    s.engine.stop(); // 1 ms'lik bekleme zamanlayıcısı yeniden denemesin
    const left = s.outbox.find(stuck.seq)!;
    expect(left.state).not.toBe('conflict');
    expect(left.attempts).toBeGreaterThanOrEqual(1);
    expect(left.nextAt).toBeGreaterThan(0);
  });

  it('MED-7: eklemesi yazılırken eşitlenmiş geçici kalem sunucu kimliğine yazılır; sahipsiz sayılıp çakışma olmaz', async () => {
    const s = setup();
    const OP = uuid();
    const { id } = await s.openOffline([]);
    await s.engine.enqueue(s.base({ opId: OP, ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.engine.alias(`tmp-${OP}`)).toBe('L1');
    s.flags.offline = true;
    // Ekleme gitmiş (kuyrukta yok); geçici kimlikli komut doğrudan depoya (prepare'i atlayarak) düşmüş.
    await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'SET_QUANTITY', lineId: `tmp-${OP}`, quantity: 5 }, base: { fromTmp: true } }));
    s.flags.offline = false;
    await s.engine.drain();
    expect(s.events.some((e) => e.type === 'conflict')).toBe(false);
    expect(s.srv.tickets.get(id)!.lines[0].quantity).toBe(5);
    // Kuyruğa girerken de eşlenir.
    const e = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_NOTE', lineId: `tmp-${OP}`, note: 'x' } }));
    expect(e.cmd).toMatchObject({ lineId: 'L1' });
  });

  it('LOW-8: geçici 403 (hesap salt okunur) "Yeniden dene" sunar; seçilince aynı işlem yeniden gider', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    let readOnly = true;
    const real = s.srv.transport.command;
    s.srv.transport.command = async (tid, body) => {
      if (readOnly) throw new ApiError(403, 'Hesap salt okunur.', 'ACCOUNT_READ_ONLY');
      return real(tid, body);
    };
    s.flags.offline = true;
    await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    s.flags.offline = false;
    await s.engine.drain();
    const c = s.outbox.entries()[0];
    expect(c.conflict).toMatchObject({ options: ['retry', 'discard'] });
    readOnly = false;
    await s.engine.resolve(c.seq, 'retry');
    await s.engine.drain();
    expect(s.outbox.size).toBe(0);
  });

  it.each(['to_new_ticket', 'add_to_table_ticket'] as const)('ana kasada baskı sonucu gelmeden taşıma eski işlemleri korur (%s)', async option => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    s.flags.offline = true;
    s.engine.stop();
    const add = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' },
      state: 'conflict', conflict: { kind: 'closed', message: 'Kapandı', options: [option], status: 409, at: 'ilk' } }));
    const send = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'SEND' },
      relay: { requestId: 'gonder', relayState: 'relayed', maybeRelayed: true, printPending: 1 } }));
    await expect(s.engine.resolve(add.seq, option)).rejects.toMatchObject({ code: 'POS_PRINT_PENDING' });
    expect(s.outbox.entries()).toEqual([add, send]);
  });

  it.each([400, 403, 404])('sorgu %i sonrası yalnız aynı işlemin açık olumsuz yanıtı sırayı açar', async status => {
    const s = setup();
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    s.flags.offline = false;
    await s.engine.drain();
    const op = await s.outbox.add(s.base({ ticketId: id, maybeSent: true,
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' } }));
    const next = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'su' } }));
    const transport: SyncTransport = s.srv.transport;
    transport.opStatus = async () => { throw new ApiError(status, 'Sorgu reddedildi'); };
    await s.engine.drain();
    expect(s.outbox.find(op.seq)?.conflict?.options).toEqual(['verify_payment']);
    transport.opStatus = async () => ({ clientOpId: 'başka', applied: false });
    await expect(s.engine.resolve(op.seq, 'verify_payment')).rejects.toMatchObject({ code: 'POS_PAYMENT_UNVERIFIED' });
    expect(s.outbox.find(next.seq)).toBeDefined();
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false });
    await s.engine.resolve(op.seq, 'verify_payment');
    await s.engine.drain();
    s.engine.stop();
    expect(s.outbox.size).toBe(0);
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'sent', entry: expect.objectContaining({ opId: op.opId }) }));
  });

  it('yanıtı yolda kaybolan nakit kapatılmış ve tam tutarla kasada kalmışsa doğrulama kuyruğu çözer', async () => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const op = await s.outbox.add(s.base({ ticketId: id, maybeSent: true,
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' } }));
    const transport: SyncTransport = s.srv.transport;
    const diff = vi.fn();
    transport.cashDiff = diff;
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false, ticketId: id,
      abandoned: { at: '2026-12-01', byName: 'Ali' }, cashDiff: { ...refund, resolution: 'KEPT' } });
    const calls = s.srv.calls.length;
    await s.engine.drain();
    s.engine.stop();
    expect(s.outbox.find(op.seq)?.conflict?.options).toEqual(['verify_payment']);
    await s.engine.resolve(op.seq, 'verify_payment');
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'paymentVerified', outcome: 'kept' }));
    expect(s.outbox.size).toBe(0);
    expect(diff).not.toHaveBeenCalled();
    expect(s.srv.calls).toHaveLength(calls);
  });

  it.each(['voided', 'kept', 'partialRefund', 'partialKept', '400', '403', '404'])('kayıp ödeme sorgusunda %s sonucu yeniden para almadan ayrıştırılır', async outcome => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const op = await s.outbox.add(s.base({ ticketId: id, maybeSent: true,
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' } }));
    const add = await s.outbox.add(s.base({ ticketId: id, cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }));
    const transport: SyncTransport = s.srv.transport;
    transport.opStatus = async clientOpId => {
      if (Number(outcome)) throw new ApiError(Number(outcome), 'Sorgu reddedildi');
      if (outcome === 'kept') return { clientOpId, applied: false, cashDiff: { ...refund, resolution: 'KEPT' } };
      const base = { clientOpId, applied: true, type: 'PAY', ticketId: id, ticket: s.srv.tickets.get(id) };
      if (outcome === 'voided') return { ...base, payment: { ...receipt, status: 'VOIDED' } };
      return { ...base, payment: { ...receipt, amount: 1500 }, cashDiff: { ...refund, amount: 500,
        resolution: outcome === 'partialKept' ? 'KEPT' : 'REFUNDED' } };
    };
    const calls = s.srv.calls.length;
    await s.engine.drain();
    s.engine.stop();
    if (Number(outcome)) {
      expect(s.outbox.find(op.seq)?.conflict?.options).toEqual(['verify_payment']);
      expect(s.srv.calls).toHaveLength(calls);
    } else {
      expect(s.outbox.find(op.seq)).toBeUndefined();
      expect(s.outbox.find(add.seq)).toBeUndefined();
      expect(s.events).toContainEqual(expect.objectContaining({ type: 'paymentVerified', outcome }));
      expect(s.srv.calls).toHaveLength(calls + 1);
    }
  });

  it.each<Partial<OpStatus>>([
    { applied: true, payment: { ...receipt, status: 'VOIDED', amount: 1999 } },
    { applied: true, payment: { ...receipt, amount: 1500 }, cashDiff: { ...refund, amount: 499 } },
    { applied: true, payment: { ...receipt, amount: 1500 }, cashDiff: { ...refund, amount: 500, resolution: 'OTHER' } },
    { applied: false, cashDiff: { ...refund, amount: 1999, resolution: 'KEPT' } },
    { applied: false, cashDiff: { ...refund, resolution: 'KEPT' }, clientOpId: 'other' },
    { applied: true }, { applied: true, payment: { ...receipt, status: 'PENDING' } },
    { applied: false, clientOpId: 'other' }, { applied: false, cashDiff: refund },
    { applied: false, abandoned: { at: '2026-12-01', byName: 'Ali' } },
  ])('yanıtı kayıp tahsilat belirsiz sorguyla silinmez veya yeniden gönderilmez (%j)', async patch => {
    const s = setup();
    const { id } = await s.openOffline([]);
    s.flags.offline = false;
    await s.engine.drain();
    const op = await s.outbox.add(s.base({ ticketId: id, maybeSent: true,
      cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 2000, mode: 'AMOUNT' } }));
    const transport: SyncTransport = s.srv.transport;
    transport.opStatus = async clientOpId => ({ clientOpId, applied: false, ticket: s.srv.tickets.get(id), ...patch });
    const calls = s.srv.calls.length;
    await s.engine.drain();
    s.engine.stop();
    expect(s.outbox.find(op.seq)?.conflict?.options).toEqual(['verify_payment']);
    expect(s.srv.calls).toHaveLength(calls);
  });

  it('POS-10b: gönderilmiş olabilecek ödeme yeniden gönderilmeden önce sunucuya sorulur; uygulanmışsa gönderilmez, uygulanmamışsa aynı clientOpId ile gider', async () => {
    const s = setup({ offline: false });
    const { id } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' }]);
    await s.engine.drain();
    const PAY = uuid();
    // İlk gönderim sunucuda uygulanır, yanıt kaybolur.
    const realCommand = s.srv.transport.command;
    const sentPays: string[] = [];
    s.srv.transport.command = async (tid, body) => {
      if (body.type === 'PAY') sentPays.push(body.clientOpId);
      await realCommand(tid, body);
      throw new TypeError('Failed to fetch');
    };
    await s.engine.enqueue(s.base({ opId: PAY, ticketId: id, cmd: { type: 'PAY', paymentMethodId: 'pm-cash', amount: 1500, mode: 'AMOUNT', expectedRemaining: 1500 } }));
    await s.engine.drain();
    expect(s.outbox.byOp(PAY)!.maybeSent).toBe(true);
    s.srv.transport.command = async (tid, body) => {
      if (body.type === 'PAY') sentPays.push(body.clientOpId);
      return realCommand(tid, body);
    };
    const asked: string[] = [];
    (s.srv.transport as Record<string, unknown>).opStatus = async (opId: string) => {
      asked.push(opId);
      const t = [...s.srv.tickets.values()].find((x) => x.id === id)!;
      return { clientOpId: opId, applied: true, ticket: t, payment: { ...receipt, amount: 1500 } };
    };
    await s.engine.wake();
    await s.engine.drain();
    expect(asked).toEqual([PAY]);
    expect(s.outbox.size).toBe(0);
    expect(s.events.some((e) => e.type === 'probed' && e.applied)).toBe(true);
    // Sorgudan sonra toplu uca ödeme bir daha gitmedi.
    expect(sentPays).toEqual([PAY]);

    // Uygulanmamış: aynı anahtarla yeniden gönderilir.
    const PAY2 = uuid();
    (s.srv.transport as Record<string, unknown>).opStatus = async (opId: string) => {
      asked.push(opId);
      return { clientOpId: opId, applied: false };
    };
    s.flags.offline = true;
    await s.engine.enqueue(s.base({ opId: PAY2, ticketId: id, cmd: { type: 'PAY', paymentMethodId: 'pm-cash', amount: 500, mode: 'AMOUNT' } }));
    await s.outbox.updateMany([s.outbox.byOp(PAY2)!.seq], () => ({ maybeSent: true }));
    s.flags.offline = false;
    await s.engine.drain();
    await s.engine.drain();
    expect(asked).toEqual([PAY, PAY2]);
    expect(sentPays).toEqual([PAY, PAY2]);
  });
});

it('bağlantı döndüğünde diğer kasanın kapattığı adisyonda kart reddi bekleyen ekran varken de kalıcıdır', async () => {
  const factory = new IDBFactory();
  const s = setup({ db: createPosDb(factory) });
  const { id } = await s.openOffline([]);
  s.flags.offline = false;
  await s.engine.drain();
  s.srv.edit(id, t => ({ ...t, status: 'PAID', remaining: 0 }));
  const { stored, outcome } = await s.engine.submit(s.base({
    ticketId: id, offline: true,
    cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: uuid(), amount: 30000, expectedRemaining: 30000, matchLater: true },
  }));
  await expect(outcome).rejects.toMatchObject({ code: 'POS_PAY_REVIEW' });
  s.engine.stop();
  const again = setup({ db: createPosDb(factory), server: s.srv, offline: false });
  await again.outbox.ready;
  await again.engine.drain();
  expect(again.outbox.entries()).toMatchObject([{ opId: stored.opId, state: 'conflict',
    conflict: { kind: 'payment', pay: { amount: 30000, closed: true } } }]);
  again.engine.stop();
});

it('gizli masa çakışmasında ürün ve alınan nakit kendi işlem numaralarıyla masasız hesaba taşınır', async () => {
  const s = setup();
  const open = s.srv.transport.open;
  s.srv.transport.open = async body => {
    if (body.tableId === 'tb-1') throw new ApiError(409, 'Dolu', 'TABLE_OCCUPIED', { tickets: [{ id: 'secret', hidden: true }] });
    return open(body);
  };
  s.srv.st.replaySupported = false;
  const { id, ops } = await s.openOffline([{ type: 'ADD_ITEM', menuItemId: 'cay' },
    { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 1000, expectedRemaining: 1000 }], 'tb-1');
  s.flags.offline = false;
  await s.engine.drain();
  const c = s.outbox.entries()[0];
  expect(c.conflict?.options).toContain('to_new_ticket');
  expect(JSON.stringify(c.conflict)).not.toContain('secret');
  s.flags.offline = true;
  await s.engine.resolve(c.seq, 'to_new_ticket');
  const [start, item, cash] = s.outbox.entries();
  expect(start.ticketId).not.toBe(id);
  expect(start.open?.tableId).toBeUndefined();
  expect([item.opId, cash.opId]).toEqual(ops);
  expect(item.ticketId).toBe(start.ticketId);
  expect(cash.ticketId).toBe(start.ticketId);
  expect(cash.cmd).toMatchObject({ type: 'PAY', amount: 1000 });
});

it('kişi dağılımı bağlantı gelince açılış ve düzenleme sırasında korunur', async () => {
  const s = setup({ offline: true });
  const id = uuid();
  const guests = { women: 1, men: 1, children: 0 };
  await s.engine.enqueue(s.base({ kind: 'OPEN', ticketId: id, open: { id, tempNumber: 2, guests, guestCount: 2 } }));
  await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_INFO', guests: { ...guests, children: 1 }, guestCount: 3 } }));
  s.flags.offline = false;
  await s.engine.drain();
  expect(s.srv.replays[0]).toMatchObject([
    { kind: 'OPEN', body: { guests, guestCount: 2 } },
    { kind: 'COMMAND', body: { guests: { ...guests, children: 1 }, guestCount: 3 } },
  ]);
  expect(s.outbox.size).toBe(0);
});

it.each([false, true])('reddedilen masa taşıma gönderildi sayılmaz, ardındaki nakit beklemez (nakit: %s)', async cash => {
  const s = setup();
  const { id } = await s.openOffline([], 'a');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const move = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'MOVE_TABLE', fromTableId: 'a', tableId: 'b' } }));
  const pay = cash && await s.engine.enqueue(s.base({
    ticketId: id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000, expectedRemaining: 5000 },
  }));
  const calls: string[] = [];
  s.srv.transport.replay = async ops => ({ results: ops.map(op => {
    const opId = op.body.clientOpId;
    calls.push(opId);
    return { opId, status: 'ok' as const, ticket: s.srv.tickets.get(id)!,
      ...(move.opId === opId ? { dropped: { code: 'TABLE_OCCUPIED', message: 'Dolu' } } : {}) };
  }) });
  s.flags.offline = false;
  await s.engine.drain();
  await s.engine.drain();
  expect(calls).toEqual(pay ? [move.opId, pay.opId] : [move.opId]);
  expect(s.events.filter(e => e.type === 'moveDropped')).toMatchObject([{ ticket: { tableId: 'a' }, reason: { code: 'TABLE_OCCUPIED' } }]);
  const sent = s.events.filter(e => e.type === 'sent').map(e => e.entry.opId);
  expect(sent).not.toContain(move.opId);
  if (pay) expect(sent).toContain(pay.opId);
  expect(s.outbox.size).toBe(0);
});

it('dönüşte uygulanamayan garson değişikliği düşer, ardındaki nakit beklemez', async () => {
  const s = setup();
  const { id } = await s.openOffline([], 'a');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const assign = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_WAITER', membershipId: 'giden' }, waiterName: 'Giden Kişi' }));
  const pay = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000, expectedRemaining: 5000 } }));
  const bodies: Record<string, unknown>[] = [];
  s.srv.transport.replay = async ops => ({ results: ops.map(op => {
    bodies.push(op.body as unknown as Record<string, unknown>);
    return { opId: op.body.clientOpId, status: 'ok' as const, ticket: s.srv.tickets.get(id)!,
      ...(op.body.clientOpId === assign.opId ? { dropped: { code: 'POS_WAITER_INVALID', message: 'Bu kişi şubede çalışmıyor.' } } : {}) };
  }) });
  s.flags.offline = false;
  await s.engine.drain();
  await s.engine.drain();
  expect(bodies.map(b => b.clientOpId)).toEqual([assign.opId, pay.opId]);
  expect(bodies[0]).toMatchObject({ type: 'SET_WAITER', membershipId: 'giden', offline: true });
  expect(bodies[0]).not.toHaveProperty('waiterName');
  expect(s.events.filter(e => e.type === 'moveDropped')).toMatchObject([{ entry: { opId: assign.opId }, reason: { code: 'POS_WAITER_INVALID' } }]);
  expect(s.events.filter(e => e.type === 'sent').map(e => e.entry.opId)).toContain(pay.opId);
  expect(s.outbox.size).toBe(0);
});

it.each(['ONLINE_ONLY', 'TICKET_CLOSED'])('ana kasanın reddettiği garson değişikliği düşer, ardındaki nakit korunur (%s)', async code => {
  const s = setup();
  const { id } = await s.openOffline([], 'a');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const assign = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'SET_WAITER', membershipId: 'x' }, waiterName: 'X' }));
  const pay = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 } }));
  await s.engine.rejectFromHub(assign.seq, { status: 409, code, message: 'Yapılamaz' });
  expect(s.outbox.byOp(assign.opId)).toBeUndefined();
  expect(s.outbox.byOp(pay.opId)?.state).toBe('queued');
  expect(s.events.filter(e => e.type === 'hubMoveRejected')).toHaveLength(1);
});

it.each(['a', 'd'])('ilk taşıma reddedilirse sonraki paketin kaynağı yalnız ilk masa hâlâ aynıysa düzeltilir (%s)', async real => {
  const s = setup();
  const { id } = await s.openOffline([], 'a');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'MOVE_TABLE', fromTableId: 'a', tableId: 'b' } }));
  const later = await s.engine.enqueue(s.base({ ticketId: id, membershipId: 'next', cmd: { type: 'MOVE_TABLE', fromTableId: 'b', tableId: 'c' } }));
  s.srv.transport.replay = async ops => ({ results: ops.map(op => ({
    opId: op.body.clientOpId, status: 'ok' as const, ticket: { ...s.srv.tickets.get(id)!, tableId: real },
    dropped: { code: real === 'a' ? 'TABLE_OCCUPIED' : 'POS_TABLE_MOVED', message: 'Taşınamadı' },
  })) });
  s.flags.offline = false;
  await s.engine.drain();
  expect(s.outbox.byOp(later.opId)?.cmd).toEqual({ type: 'MOVE_TABLE', fromTableId: real === 'a' ? 'a' : 'b', tableId: 'c' });
});

it.each(['MOVE_REFUSED', 'ONLINE_ONLY', 'TICKET_CLOSED'])('ana kasa taşımayı reddedince nakit korunur ve taşıma buluta gitmez (%s)', async code => {
  const s = setup();
  const { id } = await s.openOffline([], 'a');
  const move = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'MOVE_TABLE', fromTableId: 'a', tableId: 'b' } }));
  const pay = await s.engine.enqueue(s.base({ ticketId: id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 } }));
  await s.engine.rejectFromHub(move.seq, { status: 422, code, message: 'Taşıma reddedildi' });
  expect(s.outbox.byOp(move.opId)).toBeUndefined();
  expect(s.outbox.byOp(pay.opId)).toMatchObject({ state: 'queued', cmd: { type: 'PAY', amount: 5000 } });
  expect(s.events).toContainEqual(expect.objectContaining({ type: 'hubMoveRejected' }));
});

it.each([400, 403, 422])('taşıma paketinde bozuk not (%i) başka masanın nakdini bekletmez', async status => {
  const s = setup();
  const a = await s.openOffline([], 'a');
  const b = await s.openOffline([], 'b');
  const c = await s.openOffline([], 'c');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const note = await s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'SET_NOTE', lineId: 'x', note: 'bozuk' } }));
  const move = await s.engine.enqueue(s.base({ ticketId: b.id, cmd: { type: 'MOVE_TABLE', fromTableId: 'b', tableId: 'd' } }));
  const pay = await s.engine.enqueue(s.base({ ticketId: c.id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 } }));
  const calls: string[][] = [];
  s.srv.transport.replay = async ops => {
    const ids = ops.map(o => o.body.clientOpId);
    calls.push(ids);
    if (ids.includes(note.opId)) throw new ApiError(status, 'Geçersiz not');
    return { results: ids.map(opId => ({ opId, status: 'ok' as const, ticket: s.srv.tickets.get(opId === move.opId ? b.id : c.id)!,
      ...(opId === move.opId ? { dropped: { code: 'TABLE_OCCUPIED', message: 'Dolu' } } : {}) })) };
  };
  s.flags.offline = false;
  await s.engine.drain();
  expect(calls).toEqual([[note.opId, move.opId, pay.opId], [note.opId], [move.opId], [pay.opId]]);
  expect(s.outbox.byOp(note.opId)?.state).toBe('conflict');
  expect(s.events.filter(e => e.type === 'moveDropped')).toHaveLength(1);
  expect(s.events.filter(e => e.type === 'sent' && e.entry.opId === pay.opId)).toHaveLength(1);
  expect(s.outbox.size).toBe(1);
});

it.each([401, 408, 429, 503])('ayrılan taşıma %i alınca önceki ret korunur, nakit ikinci kez gitmez', async status => {
  const s = setup();
  const a = await s.openOffline([], 'a');
  const b = await s.openOffline([], 'b');
  const c = await s.openOffline([], 'c');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const note = await s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'SET_NOTE', lineId: 'x', note: 'bozuk' } }));
  const pay = await s.engine.enqueue(s.base({ ticketId: c.id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 } }));
  const move = await s.engine.enqueue(s.base({ ticketId: b.id, cmd: { type: 'MOVE_TABLE', fromTableId: 'b', tableId: 'd' } }));
  let payments = 0;
  s.srv.transport.replay = async ops => {
    if (ops.some(o => o.body.clientOpId === note.opId)) throw new ApiError(400, 'Geçersiz not');
    if (ops[0].body.clientOpId === move.opId) throw new ApiError(status, 'Bekle');
    payments++;
    return { results: [{ opId: pay.opId, status: 'ok', ticket: s.srv.tickets.get(c.id)! }] };
  };
  s.flags.offline = false;
  await s.engine.drain();
  expect(s.outbox.byOp(note.opId)).toMatchObject({ state: 'conflict', lastError: { status: 400 } });
  expect(s.outbox.byOp(move.opId)?.state).toBe(status === 401 ? 'auth' : 'queued');
  expect(s.outbox.byOp(pay.opId)).toBeUndefined();
  expect(payments).toBe(1);
});

it('taşıma reddi yalnız o taşımadan sonraki aynı adisyon ödemesine yazılır', async () => {
  const s = setup();
  const a = await s.openOffline([], 'a');
  const b = await s.openOffline([], 'b');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const move = () => s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'MOVE_TABLE', fromTableId: 'a', tableId: 'd' } }));
  const cash = (ticketId: string) => s.engine.enqueue(s.base({
    ticketId, membershipId: 'next', cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 },
  }));
  const first = await move();
  const affected = await cash(a.id);
  const other = await cash(b.id);
  await move();
  const later = await cash(a.id);
  s.srv.transport.replay = async () => ({ results: [{ opId: first.opId, status: 'ok',
    ticket: s.srv.tickets.get(a.id)!, dropped: { code: 'TABLE_OCCUPIED', message: 'Hedef dolu' } }] });
  s.flags.offline = false;
  await s.engine.drain();
  expect(s.outbox.byOp(affected.opId)?.moveNotice).toContain('Hedef dolu');
  expect(s.outbox.byOp(other.opId)?.moveNotice).toBeUndefined();
  expect(s.outbox.byOp(later.opId)?.moveNotice).toBeUndefined();
});

it('toplu ret sonrası aynı masanın yeni açılışı önceki adisyonun nakit ödemesini geçmez', async () => {
  const s = setup();
  const x = await s.openOffline([], 'x');
  const b = await s.openOffline([], 'b');
  const a = await s.openOffline([], 'a');
  s.flags.offline = false;
  await s.engine.drain();
  s.flags.offline = true;
  const bad = await s.engine.enqueue(s.base({ ticketId: x.id, cmd: { type: 'SET_NOTE', lineId: 'x', note: 'bozuk' } }));
  const move = await s.engine.enqueue(s.base({ ticketId: b.id, cmd: { type: 'MOVE_TABLE', fromTableId: 'b', tableId: 'd' } }));
  const note = await s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'SET_NOTE', lineId: 'a1', note: 'az tuzlu' } }));
  const pay = await s.engine.enqueue(s.base({ ticketId: a.id, cmd: { type: 'PAY', mode: 'AMOUNT', paymentMethodId: 'cash', amount: 5000 } }));
  const c = await s.openOffline([], 'a');
  const next = s.outbox.entries().find(e => e.ticketId === c.id)!;
  const calls: string[][] = [];
  const command = s.srv.transport.command;
  s.srv.transport.command = async (id, body) => {
    calls.push([body.clientOpId]);
    return command(id, body);
  };
  const replay = s.srv.transport.replay;
  s.srv.transport.replay = async ops => {
    const ids = ops.map(o => o.body.clientOpId);
    calls.push(ids);
    if (ids.includes(bad.opId)) throw new ApiError(422, 'Geçersiz not');
    return replay(ops);
  };
  s.flags.offline = false;
  await s.engine.drain();
  expect(calls.slice(1).flat()).toEqual([bad.opId, move.opId, note.opId, pay.opId, next.opId]);
  expect(s.outbox.byOp(bad.opId)?.state).toBe('conflict');
  expect(s.outbox.size).toBe(1);
  expect(s.events.filter(e => e.type === 'sent' && e.entry.opId === pay.opId)).toHaveLength(1);
});

describe('kesintiden dönüşte vazgeçme kararı', () => {
  const failed = {kind:'rejected', status:404, options:['discard'], at:'2026-12-01T12:00:10Z', message:'Adisyon bulunamadı'} as const;
  it.each(['bellek', 'depo'])('diğer sekmenin değiştirdiği işlemi silmez (%s)', async kind => {
    const db = kind === 'depo' ? createPosDb(new IDBFactory()) : memoryDb();
    const s = setup({db});
    const first = await s.outbox.add(s.base({state:'conflict',conflict:{...failed,options:['discard']},cmd:{type:'ADD_ITEM',menuItemId:'tea'}}));
    const second = await s.outbox.add(s.base({cmd:{type:'ADD_ITEM',menuItemId:'toast'}}));
    const other = new Outbox(db);
    await other.ready;
    await other.update(second.seq,{cmd:{type:'ADD_ITEM',menuItemId:'water'}});
    await expect(s.engine.resolve(first.seq,'discard',first)).rejects.toMatchObject({code:'POS_QUEUE_CHANGED'});
    expect(await db.getAll('outbox')).toEqual(other.entries());
    expect(s.events.some(e=>e.type==='discarded')).toBe(false);
  });
  it('onaylanan ürünleri kaldırır, nakdi ve diğer adisyonu korur', async () => {
    const db = createPosDb(new IDBFactory());
    const s = setup({ db });
    const first = await s.outbox.add(s.base({ state: 'conflict', conflict: { ...failed, options: ['discard'] },
      cmd: { type: 'ADD_ITEM', menuItemId: 'tea' } }));
    const second = await s.outbox.add(s.base({ cmd: { type: 'ADD_ITEM', menuItemId: 'toast' } }));
    const payment = await s.outbox.add(s.base({ cmd: { type: 'PAY', paymentMethodId: 'cash', amount: 7500 } }));
    const other = await s.outbox.add(s.base({ ticketId: 't2', cmd: { type: 'ADD_ITEM', menuItemId: 'water' } }));
    await s.engine.resolve(first.seq, 'discard', first);
    expect(await db.getAll('outbox')).toEqual([payment, other]);
    expect(s.outbox.entries()).toEqual([payment, other]);
    expect(s.events.filter(e => e.type === 'discarded')).toEqual([
      { type: 'discarded', entries: [first, second], reason: 'discard' },
    ]);
  });

});
