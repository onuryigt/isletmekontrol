import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';

import { createPosDb } from './idb';
import { Outbox, type OutboxEntry } from './outbox';

it.each([false, true])('eski sekmenin bağlantı dönüşü tutar kararını geri almaz (onaylandı %s)', async approved => {
  const factory = new IDBFactory();
  const active = new Outbox(createPosDb(factory));
  await active.ready;
  const first = await active.add({
    kind: 'COMMAND', ticketId: 't', opId: 'op', offline: true, membershipId: 'staff',
    terminalId: 'term', createdAt: new Date().toISOString(), staffName: 'Ali', nextAt: Date.now() + 5000,
    paymentCurrency: 'TRY', cmd: { type: 'TREAT', lineId: 'tea', offlineAmount: 1500 } as OutboxEntry['cmd'],
  });
  const stale = new Outbox(createPosDb(factory));
  await stale.ready;
  const shown = await active.update(first.seq, { state: 'conflict', conflict: {
    at: new Date().toISOString(), kind: 'rejected', status: 409, code: 'POS_OFFLINE_AMOUNT_CHANGED',
    message: 'Tutar değişti', options: ['apply_amount', 'discard'], quote: { expectedAmount: 1500, amount: 2000 },
  } });
  if (approved) expect(await active.retryConfirmed(shown!, 'apply_amount')).toBe(true);
  await stale.updateMany([first.seq], () => ({ nextAt: undefined }));
  const fresh = new Outbox(createPosDb(factory));
  await fresh.ready;
  expect(fresh.entries()).toEqual(active.entries());
  expect(stale.entries()).toEqual(active.entries());
});
