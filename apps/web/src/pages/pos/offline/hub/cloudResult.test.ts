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
