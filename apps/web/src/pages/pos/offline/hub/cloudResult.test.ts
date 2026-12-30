import { expect, it, vi } from 'vitest';
import type { Ticket } from '../../../../lib/pos';
import { memoryDb } from '../idb';
import type { NewOutboxEntry } from '../outbox';
import { toHubEntry } from './client';
import { partialSettlement, ResultQueue } from './cloudResult';
import type { HubLink } from './link';

const hold: NewOutboxEntry = {
  terminalId: 'ikinci', ticketId: 'masa', membershipId: 'uye', staffName: 'Ada', createdAt: new Date().toISOString(),
  opId: 'islem', kind: 'COMMAND', offline: false,
  cmd: { type: 'PAY', paymentMethodId: 'kart', amount: 2000, expectedRemaining: 6000, mode: 'AMOUNT' },
};
const result = { status: 'SUCCESS', version: 4, paymentId: 'odeme', remaining: 4000 } as const;

it('başka terminal ve yanlış işlem yanıtı kaydı silemez, yeniden açılınca aynı anahtar kullanılır', async () => {
  const db = memoryDb();
  const payCheck = vi.fn();
  const link = { route: 'cloud', payCheck };
  const queue = (id: string) => new ResultQueue(db, link as unknown as HubLink, () => id);
  await queue('ikinci').save(hold, result);
  link.route = 'hub';
  await queue('ucuncu').flush();
  expect(payCheck).not.toHaveBeenCalled();
  payCheck.mockResolvedValueOnce({ kind: 'unreachable' })
    .mockResolvedValueOnce({ kind: 'accepted', response: { cloudHeld: true, opId: 'baska' } })
    .mockResolvedValueOnce({ kind: 'accepted', response: { cloudHeld: true, opId: hold.opId } });
  for (let i = 0; i < 4; i++) await queue('ikinci').flush();
  expect(payCheck).toHaveBeenCalledTimes(3);
  for (const [entry, , phase] of payCheck.mock.calls) {
    expect(entry).toMatchObject({ opId: hold.opId, cmd: { cloudResult: result } });
    expect(phase).toBe('result');
  }
});

it('bir parça bir kez düşer, yanlış bakiye, eski sürüm ve farklı adisyon reddedilir', () => {
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, payments: [] } as unknown as Ticket;
  const e = toHubEntry(hold);
  const next = partialSettlement(base, e, result, { id: 'kart', kind: 'CARD', name: 'Kredi kartı' })!;
  expect(next).toMatchObject({ remaining: 4000, paidTotal: 2000, payments: [{ kind: 'CARD', name: 'Kredi kartı' }] });
  expect(partialSettlement(next, e, result)).toBe(next);
  expect(partialSettlement(base, e, { ...result, remaining: 3999 })).toBeNull();
  expect(partialSettlement(base, e, { ...result, version: 3 })).toBeNull();
  expect(partialSettlement({ ...base, id: 'farkli' }, e, result)).toBeNull();
});

it('aynı tutarda eski ödeme yeni işlem yerine geçmez, başka bir yöntemle de doğrulanamaz', () => {
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, payments: [] } as unknown as Ticket;
  const e = toHubEntry(hold);
  const next = partialSettlement(base, e, result)!;
  expect(partialSettlement(next, { ...e, opId: 'farkli' }, result)).toBeNull();
  expect(partialSettlement({ ...next, payments: [{ ...next.payments[0], paymentMethodId: 'nakit' }] }, e, result)).toBeNull();
  expect(partialSettlement(next, e, { ...result, remaining: 3999 })).toBeNull();
  expect(partialSettlement({ ...base, appliedOps: ['ISLEM'] }, e, result)).toBeNull();
});

it('bir adisyonun aktarımı hata verirse diğer sonuç iletilir, yalnız başarısız olan saklanır', async () => {
  const db = memoryDb();
  const payCheck = vi.fn().mockRejectedValueOnce(new Error('kesinti'))
    .mockResolvedValueOnce({ kind: 'accepted', response: { cloudHeld: true, opId: 'ikinci-islem' } });
  const link = { route: 'cloud', payCheck };
  const queue = new ResultQueue(db, link as unknown as HubLink, () => hold.terminalId);
  await queue.save(hold, result);
  await queue.save({ ...hold, opId: 'ikinci-islem', ticketId: 'diger' }, { status: 'REJECTED' });
  link.route = 'hub';
  await queue.flush();
  expect(payCheck).toHaveBeenCalledTimes(2);
  expect(await db.get('meta', 'hubCloudResult:' + hold.terminalId)).toEqual([{ hold, result }]);
});

it('not sürümü araya girince yalnız aynı geçmiş ve toplamla kısmi tutarı bir kez düşer', () => {
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 7000, paidTotal: 1000,
    payments: [{ id: 'ilk', amount: 1000, status: 'SUCCESS', paymentMethodId: 'nakit' }] } as unknown as Ticket;
  const e = toHubEntry(hold);
  const proof = { total: 7000, paid: 1000, prior: [['ilk', 'nakit', 1000, 'SUCCESS'] as [string, string, number, string]] };
  const late = { ...result, version: 5, proof };
  expect(partialSettlement(base, e, { ...result, version: 5 })).toBeNull();
  const next = partialSettlement(base, e, late);
  expect(next).toMatchObject({ remaining: 4000, paidTotal: 3000 });
  expect(partialSettlement(next!, e, late)).toBe(next);
  for (const patch of [{ total: 7100 }, { paid: 900 }, { prior: [] }]) {
    expect(partialSettlement(base, e, { ...late, proof: { ...proof, ...patch } })).toBeNull();
  }
  for (const patch of [{ id: 'ikinci' }, { amount: 999 }, { paymentMethodId: 'kart' }, { status: 'VOIDED' as const }]) {
    expect(partialSettlement({ ...base, payments: [{ ...base.payments[0], ...patch }] }, e, late)).toBeNull();
  }
});

it('yeniden açıldığında yalnız aynı terminalin bekleyen kartına ait kesin ret bildirilir', async () => {
  const db = memoryDb();
  const payCheck = vi.fn().mockResolvedValue({ kind: 'unreachable' });
  const link = { route: 'hub', payCheck } as unknown as HubLink;
  const queue = (id: string) => new ResultQueue(db, link, () => id);
  await queue('ikinci').watch(hold, 'kart-1', 4);
  const ticket = { id: 'masa', version: 5, remaining: 6000, total: 6000, paidTotal: 0,
    payments: [{ id: 'kart-1', paymentMethodId: 'kart', amount: 2000, status: 'FAILED' }] } as unknown as Ticket;
  await queue('ucuncu').observe(ticket);
  const reopened = queue('ikinci');
  await reopened.observe({ ...ticket, version: 3 });
  await reopened.observe({ ...ticket, id: 'başka' });
  for (const patch of [{ amount: 1500 }, { id: 'kart-2' }, { paymentMethodId: 'başka' }, { status: 'PENDING' as const }]) {
    await reopened.observe({ ...ticket, payments: [{ ...ticket.payments[0], ...patch }] });
  }
  expect(payCheck).not.toHaveBeenCalled();
  await reopened.observe(ticket);
  await reopened.flush();
  expect(payCheck).toHaveBeenCalledWith(expect.objectContaining({ opId: 'islem', cmd: expect.objectContaining({
    cloudResult: { status: 'FAILED', paymentId: 'kart-1', version: 5, remaining: 6000 },
  }) }), undefined, 'result');
  expect(await reopened.pending()).toHaveLength(0);
});

it('işlem listesi olmayan eski yanıt yalnız aynı kart ve tam eşleşen bakiye ile tekrar kabul edilir', () => {
  const entry = toHubEntry(hold);
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, payments: [] } as unknown as Ticket;
  const previous = { ...partialSettlement(base, entry, result)!, appliedOps: undefined };
  expect(partialSettlement(previous, entry, result)).toBe(previous);
  expect(partialSettlement({ ...previous, appliedOps: [] }, entry, result)).toBeNull();
  expect(partialSettlement({ ...previous, remaining: 3000, version: 5 }, entry, result)).toBeNull();
  expect(partialSettlement({ ...previous, pendingTotal: 100 }, entry, result)).toBeNull();
  expect(partialSettlement({ ...previous, payments: [{ ...previous.payments[0], amount: 1000 }] }, entry, result)).toBeNull();
  expect(partialSettlement({ ...previous, payments: [{ ...previous.payments[0], paymentMethodId: 'diger' }] }, entry, result)).toBeNull();
});

it.each([5000, 7000])('ana kasanın toplamı %i kuruşken eski 6000 kuruş bakiye ile kısmi ödemeyi kabul etmez', total => {
  const entry = toHubEntry(hold);
  const base = { id: 'masa', status: 'OPEN', version: 3, total, paidTotal: 0, remaining: 6000, payments: [] } as unknown as Ticket;
  expect(partialSettlement(base, entry, result)).toBeNull();
  expect(partialSettlement(base, entry, { ...result, proof: { total, paid: 0, prior: [] } })).toBeNull();
});

it('aynı işlem tekrarında kayıtlı ödeme olsa bile çelişkili bakiyeyi doğrulamaz', () => {
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, payments: [] } as unknown as Ticket;
  const entry = toHubEntry(hold);
  const next = partialSettlement(base, entry, result)!;
  expect(partialSettlement({ ...next, paidTotal: 3000 }, entry, result)).toBeNull();
  expect(partialSettlement(next, entry, result)).toBe(next);
});

it('ikinci kasa tutarsız kalan tutarı bildirmez, doğrulama kaydını doğru yanıt gelene dek saklar', async () => {
  const db = memoryDb();
  const queue = new ResultQueue(db, { route: 'cloud', mirror: {} } as unknown as HubLink, () => hold.terminalId);
  await queue.watch(hold, result.paymentId, 4);
  const ticket = { id: 'masa', version: 4, remaining: 4000, total: 5000, paidTotal: 2000,
    payments: [{ id: result.paymentId, paymentMethodId: 'kart', amount: 2000, status: 'SUCCESS' }] } as unknown as Ticket;
  await queue.observe(ticket);
  expect(await queue.pending()).toHaveLength(1);
  expect(await db.get('meta', 'hubCloudResult:' + hold.terminalId)).toBeUndefined();
  await queue.observe({ ...ticket, total: 6000 });
  expect(await queue.pending()).toHaveLength(0);
  expect(await db.get('meta', 'hubCloudResult:' + hold.terminalId)).toEqual([{ hold, result }]);
});

it('bekleyen pay doğrulandığında yalnız gerçekleşen bahşiş ana kasanın fişine geçer', async () => {
  const db = memoryDb();
  const queue = new ResultQueue(db, { route: 'cloud', mirror: {} } as unknown as HubLink, () => hold.terminalId);
  await queue.watch(hold, result.paymentId, 4);
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 6000, paidTotal: 0, payments: [] } as unknown as Ticket;
  await queue.observe({ ...base, version: 4, remaining: 4000, paidTotal: 2000,
    payments: [{ id: result.paymentId, paymentMethodId: 'kart', amount: 2000, tip: 300, status: 'SUCCESS' }] as Ticket['payments'] });
  const [sent] = (await db.get<{ hold: NewOutboxEntry }[]>('meta', 'hubCloudResult:' + hold.terminalId))!;
  const next = partialSettlement(base, toHubEntry(sent.hold), result)!;
  expect(next).toMatchObject({ paidTotal: 2000, remaining: 4000, tipTotal: 300, payments: [{ amount: 2000, tip: 300 }] });
  expect(partialSettlement(next, toHubEntry(sent.hold), result)).toBe(next);
  expect(hold.cmd).not.toHaveProperty('tip');
});

it.each([undefined, 0, -1, 0.5])('doğrulanmayan bahşişin yerine eski istekteki tutarı taşımaz (%s)', async tip => {
  const db = memoryDb();
  const queue = new ResultQueue(db, { route: 'cloud' } as unknown as HubLink, () => hold.terminalId);
  const draft = { ...hold, cmd: { ...hold.cmd, tip: 500 } } as NewOutboxEntry;
  await queue.save(draft, result, tip);
  const [sent] = (await db.get<{ hold: NewOutboxEntry }[]>('meta', 'hubCloudResult:' + hold.terminalId))!;
  expect(sent.hold.cmd).not.toHaveProperty('tip');
  expect(draft.cmd).toHaveProperty('tip', 500);
});

it('bağlantı dönünce önceki ve yeni bahşişleri birer kez toplar, kalan hesaptan düşmez', () => {
  const base = { id: 'masa', status: 'OPEN', version: 3, total: 7000, paidTotal: 1000, remaining: 6000, tipTotal: 125,
    payments: [{ id: 'ilk', paymentMethodId: 'nakit', amount: 1000, tip: 125, status: 'SUCCESS' }] } as unknown as Ticket;
  const e = toHubEntry({ ...hold, cmd: { ...hold.cmd, tip: 300 } } as NewOutboxEntry);
  const next = partialSettlement(base, e, result)!;
  expect(next).toMatchObject({ paidTotal: 3000, remaining: 4000, tipTotal: 425 });
  expect(partialSettlement(next, e, result)).toBe(next);
  expect(base.tipTotal).toBe(125);
});
