import { describe, expect, it } from 'vitest';

import type { Ticket, TicketCommand } from '../../../../lib/pos';
import { applyOptimistic } from '../../ticketModel';
import { memoryDb, type PosDb } from '../idb';
import type { OutboxEntry } from '../outbox';
import { fromHubTicket, hubView } from './adapt';
import type { CommandResponse, HubEntry, HubTicket, RelayedOutboxEntry } from './protocol';
import { HubServer, idbRelayLog, payStale } from './server';
import { cmdEntry, req, uuid } from './testkit';

/**
 * Aynı adisyondan iki kasanın kesintide para alması. Ana kasa burada gerçek
 * çekirdektir ve tutarı gerçek yayın hesabından (`hubView`) alır.
 */
const line = (id: string, unit: number, quantity: number, net = unit * quantity) => ({
  id, menuItemId: id, kind: 'ITEM', name: id, code: null, categoryName: null, unitPrice: unit, quantity, total: unit * quantity,
  displayUnitPrice: unit, displayTotal: unit * quantity, netTotal: net, taxRateBp: 1000, addedByName: 'Görevli', note: null, configKey: null, children: [],
});
/** 100,00 + 2 × 20,00 = 140,00; %10 indirimle net 126,00. */
const base = {
  id: 'a', number: 7, version: 3, status: 'OPEN', tableId: 'm1', tableName: 'Masa 1', payments: [],
  lines: [line('Tost', 10_000, 1), line('Çay', 2_000, 2)], subtotal: 14_000, discountTotal: 1_400, total: 12_600, taxTotal: 1_145, paidTotal: 0, pendingTotal: 0, remaining: 12_600,
  discount: { type: 'PERCENT', value: 1000, maxAmount: null, amount: 1_400, name: 'Öğrenci', reason: null, byName: null },
} as unknown as Ticket;

function hub(o: { ticket?: Ticket; db?: PosDb; queue?: RelayedOutboxEntry[] } = {}) {
  const db = o.db ?? memoryDb();
  const queue = o.queue ?? [];
  const clock = { t: Date.parse('2026-12-20T10:00:00Z') };
  const view = () => hubView(o.ticket ?? base, queue as unknown as OutboxEntry[], () => undefined);
  const server = new HubServer({
    terminalId: 'hub-1', name: 'Ana kasa', app: 'test', boot: uuid(), now: () => clock.t, relayLog: idbRelayLog(db),
    ticket: (id) => (id === 'a' ? view() : null), tableTicket: () => null, queued: (opId) => queue.some((e) => e.opId === opId),
    enqueue: async (e) => { queue.push(e); }, assignTempNumber: async () => 1,
  });
  const send = async (e: HubEntry) => (await server.command(req(e))).body as CommandResponse;
  return { db, queue, view, send, server, clock };
}

const from = (terminalId: string) => ({ origin: { terminalId, terminalName: terminalId, deviceTime: '2026-12-20T10:00:01.000Z' } });
const pay = (amount: number, expectedRemaining: number, extra: Record<string, unknown> = {}) =>
  ({ type: 'PAY', paymentMethodId: 'nakit', amount, mode: 'AMOUNT', tendered: amount, expectedRemaining, ...extra }) as unknown as TicketCommand;
const wire = (h: HubTicket | null | undefined) => JSON.parse(JSON.stringify(h)) as HubTicket;

describe('aynı ödeme iki kez gelirse', () => {
  it('tek kayıt olur, ödenen bir kez sayılır; ana kasa yeniden başlasa da', async () => {
    const h = hub();
    const e = cmdEntry('a', pay(5_000, 12_600), from('kasa-2'));
    expect(await h.send(e)).toMatchObject({ result: 'accepted', ticket: { net: 12_600, paid: 5_000, remaining: 7_600 } });
    expect(await h.send(e)).toMatchObject({ result: 'duplicate', ticket: { paid: 5_000, remaining: 7_600 } });
    // Fiş işaretiyle yeniden gelen aynı ödeme de aynı kayıttır.
    expect(await h.send({ ...e, cmd: { ...e.cmd, localPrinted: ['DRAWER'] } as never })).toMatchObject({ result: 'duplicate', ticket: { paid: 5_000 } });
    const again = hub({ db: h.db, queue: h.queue });
    expect(await again.send(e)).toMatchObject({ result: 'duplicate', ticket: { paid: 5_000, remaining: 7_600 } });
    expect(h.queue).toHaveLength(1);
  });

  it('ödemeyi alan kasa kendi ödemesini yayından ve kendi kuyruğundan iki kez düşmez', async () => {
    const h = hub();
    const e = cmdEntry('a', pay(5_000, 12_600), from('kasa-2'));
    const seen = wire((await h.send(e)).ticket);
    expect(seen.paidOps).toEqual({ [e.opId]: 5_000 });
    const mine = applyOptimistic(fromHubTicket(seen, new Set([e.opId])), [{ opId: e.opId, cmd: e.cmd!, queued: true, outbox: true }], new Map())!;
    expect(mine).toMatchObject({ total: 12_600, paidTotal: 5_000, remaining: 7_600 });
    // Öteki kasa aynı kalanı yalnız yayından görür.
    expect(fromHubTicket(seen)).toMatchObject({ total: 12_600, paidTotal: 5_000, remaining: 7_600 });
  });
});

describe('iki kasa aynı anda öderse', () => {
  it('ayırmayı biri alır, öteki para almadan uyarılır; ilk ödeme kesinleşince ikincisi "hesap değişti" alır', async () => {
    const h = hub();
    const all = pay(12_600, 12_600, { reserve: true });
    const [a, b] = await Promise.all([h.send(cmdEntry('a', all, from('kasa-2'))), h.send(cmdEntry('a', all, from('kasa-3')))]);
    expect(a).toMatchObject({ result: 'accepted', ticket: { net: 12_600, remaining: 12_600 } });
    expect(b).toMatchObject({ result: 'rejected', code: 'PAY_BUSY' });
    expect(b.message).toContain('kasa-2');
    expect(h.queue).toEqual([]);
    expect(await h.send(cmdEntry('a', pay(12_600, 12_600), from('kasa-2')))).toMatchObject({ result: 'accepted', ticket: { paid: 12_600, remaining: 0 } });
    expect(await h.send(cmdEntry('a', all, from('kasa-3')))).toMatchObject({ result: 'rejected', code: 'PAY_STALE', ticket: { remaining: 0 } });
    expect(h.queue).toHaveLength(1);
  });

  it('tutar eskimişse "yine de al" denebilen meşgul uyarısı değil, ödemeyi durduran "hesap değişti" döner', async () => {
    const h = hub();
    expect(await h.send(cmdEntry('a', pay(5_000, 12_600, { reserve: true }), from('kasa-2')))).toMatchObject({ result: 'accepted' });
    // Kasa 3 indirimi görmüyor: brüt 140,00 istiyor.
    expect(await h.send(cmdEntry('a', pay(14_000, 14_000, { reserve: true }), from('kasa-3')))).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
  });

  it('iki parça ödeme net tutarı tam kapatır; üçüncü tahsilat başlamaz', async () => {
    const h = hub();
    expect(await h.send(cmdEntry('a', pay(6_300, 12_600), from('kasa-2')))).toMatchObject({ ticket: { remaining: 6_300 } });
    expect(await h.send(cmdEntry('a', pay(6_300, 12_600, { reserve: true }), from('kasa-3')))).toMatchObject({ code: 'PAY_STALE' });
    expect(await h.send(cmdEntry('a', pay(6_300, 6_300, { reserve: true }), from('kasa-3')))).toMatchObject({ result: 'accepted' });
    expect(await h.send(cmdEntry('a', pay(6_300, 6_300), from('kasa-3')))).toMatchObject({ ticket: { paid: 12_600, remaining: 0 } });
    expect(await h.send(cmdEntry('a', pay(100, 0, { reserve: true }), from('kasa-2')))).toMatchObject({ code: 'PAY_STALE' });
  });
});

/** 3b00f26a yayınının biçimi: net, kalan ve indirim alanı yok; `total` indirimsiz satır toplamıdır. */
const oldBroadcast = (over: Partial<HubTicket> = {}): HubTicket => ({
  id: 'a', tableId: 'm1', label: 'Masa 1', number: 7, version: 3, total: 14_000, paid: 0, lockedBy: null,
  lines: [
    { id: 'Tost', name: 'Tost', quantity: 1, note: null, total: 10_000, menuItemId: 'Tost', unitPrice: 10_000, taxRateBp: 1000 },
    { id: 'Çay', name: 'Çay', quantity: 2, note: null, total: 4_000, menuItemId: 'Çay', unitPrice: 2_000, taxRateBp: 1000 },
  ],
  ...over,
});

describe('eski ana kasa, yeni ikinci kasa', () => {
  it('net tutar gelmiyorsa brüt tutar kesin sayılmaz: ödeme durur, adisyon görünür ve ürün eklenebilir', () => {
    const seen = fromHubTicket(oldBroadcast());
    expect(seen.localPriceIssue).toBe('OLD_HUB');
    expect(seen.lines).toHaveLength(2);
    const next = applyOptimistic(seen, [{ opId: uuid(), cmd: { type: 'SET_QUANTITY', lineId: 'Çay', quantity: 3 }, queued: true }], new Map())!;
    expect(next.lines.find((l) => l.id === 'Çay')?.quantity).toBe(3);
    // Yerel değişiklik eksik bilgiyi gidermez.
    expect(next.localPriceIssue).toBe('OLD_HUB');
  });

  it('kendi eklemesi yayından ayıklansa da ödenen bilinmese de aynı sonuç', () => {
    const op = uuid();
    const withOwn = oldBroadcast({ total: 24_000, lines: [...oldBroadcast().lines, { id: `tmp-${op}`, name: 'Tost', quantity: 1, note: null, total: 10_000, unitPrice: 10_000 }] });
    expect(fromHubTicket(withOwn, new Set([op]))).toMatchObject({ localPriceIssue: 'OLD_HUB', total: 14_000 });
    expect(fromHubTicket(oldBroadcast({ paid: undefined })).localPriceIssue).toBe('OLD_HUB');
  });

  it('net gelse de ödenen gelmiyorsa ya da tutar bozuksa ödeme durur', () => {
    const good = wire(hubView(base, [], () => undefined).ticket);
    expect(fromHubTicket(good).localPriceIssue).toBeUndefined();
    for (const bad of [{ paid: undefined }, { paid: -1 }, { net: 12_600.5 }, { net: -1 }, { net: '12600' as unknown as number }]) {
      expect(fromHubTicket({ ...good, ...bad }).localPriceIssue, JSON.stringify(bad)).toBeDefined();
    }
  });
});

describe('yeni ana kasa, eski ikinci kasa', () => {
  /** Eski kasa yalnız `total` ve `paid` okur. */
  const oldRemaining = (h: HubTicket) => Math.max(0, h.total - (h.paid ?? 0));

  it('eski kasanın okuduğu toplam artık nettir; gönderdiği ayırma ve ödeme kabul edilir', async () => {
    const h = hub();
    await h.send(cmdEntry('a', pay(5_000, 12_600), from('kasa-1')));
    const rest = oldRemaining(wire(h.view().ticket));
    expect(rest).toBe(7_600);
    expect(await h.send(cmdEntry('a', pay(rest, rest, { reserve: true, localPrinted: ['DRAWER'] }), from('kasa-2')))).toMatchObject({ result: 'accepted' });
    expect(await h.send(cmdEntry('a', pay(rest, rest, { localPrinted: [] }), from('kasa-2')))).toMatchObject({ result: 'accepted', ticket: { remaining: 0 } });
  });

  it('eski kasanın indirimsiz hesapladığı tutar para alınmadan reddedilir ve net tutar yanıtta gider', async () => {
    const h = hub();
    expect(await h.send(cmdEntry('a', pay(14_000, 14_000, { reserve: true }), from('kasa-2')))).toMatchObject({ result: 'rejected', code: 'PAY_STALE', ticket: { net: 12_600, total: 12_600, remaining: 12_600 } });
    expect(h.queue).toEqual([]);
  });

  it('tutar doğrulanamıyorsa eski kasanın okuduğu toplamla da ödeme başlamaz', async () => {
    const h = hub({ ticket: { ...base, discount: { ...base.discount!, maxAmount: undefined } } });
    await h.send(cmdEntry('a', { type: 'REMOVE_LINE', lineId: 'Çay' }, { ...from('kasa-2'), base: { lineId: 'Çay', quantity: 2, note: null, name: 'Çay' } }));
    expect(h.queue).toHaveLength(1);
    const seen = wire(h.view().ticket);
    expect(seen).toMatchObject({ priceIncomplete: true });
    expect(seen).not.toHaveProperty('net');
    const guess = oldRemaining(seen);
    expect(await h.send(cmdEntry('a', pay(guess, guess, { reserve: true }), from('kasa-2')))).toMatchObject({ result: 'rejected', code: 'PAY_STALE' });
    expect(payStale({ amount: 1 }, h.view())).toMatch(/Para almayın/);
  });
});

it('yayın açık sunucu sürümünü yerel sürümden ayırır, geçici satışa kanıt eklemez', () => {
  expect(hubView(base, [], () => undefined).ticket.serverVersion).toBe(3);
  expect(hubView({ ...base, status: 'PAID' }, [], () => undefined).ticket.serverVersion).toBeUndefined();
  expect(hubView({ ...base, tempNumber: 1 }, [], () => undefined).ticket.serverVersion).toBeUndefined();
});
