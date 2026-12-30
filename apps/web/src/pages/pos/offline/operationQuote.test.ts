import { expect, it } from 'vitest';
import { operationQuote } from './operationQuote';
import type { OutboxEntry } from './outbox';

const row: OutboxEntry = {
  kind: 'COMMAND', ticketId: 't', opId: 'op', seq: 1, offline: true, membershipId: 'staff',
  terminalId: 'term', createdAt: new Date().toISOString(), staffName: 'Ali', attempts: 1, state: 'queued',
  paymentCurrency: 'TRY', cmd: { type: 'TREAT', lineId: 'tea', offlineAmount: 1500 } as OutboxEntry['cmd'],
};
const quote = { expectedAmount: 1500, amount: 2000 };

it.each([undefined, null, -1, 15.5, '1500', 1500, 1000000001, NaN, Infinity])('geçersiz veya aynı tutar için teklif yok (%s)', amount => {
  expect(operationQuote(row, { ...quote, amount })).toBeUndefined();
});

it('adisyon, birim ve beklenen tutar eşleşmeli, ücretsiz işlem sıfır olabilir', () => {
  expect(operationQuote(row, { ...quote, amount: 0 })).toEqual({ ...quote, amount: 0 });
  expect(operationQuote(row, { ...quote, expectedAmount: 1600 })).toBeUndefined();
  for (const ticket of [{ id: 'other', status: 'OPEN' }, { id: 't', status: 'CLOSED' }, { id: 't', status: 'OPEN', currency: 'EUR' }]) {
    expect(operationQuote(row, { ...quote, ticket })).toBeUndefined();
  }
});

it('aktarılan, birimsiz, onaylı ve ödeme kayıtlarının tutarı değişmez', () => {
  for (const extra of [{ relay: {} }, { relayed: true }, { origin: {} }, { offline: false }, { paymentCurrency: undefined },
    { approval: {} }, { cmd: { ...row.cmd, approval: {} } }, { cmd: { type: 'PAY', offlineAmount: 1500 } }]) {
    expect(operationQuote({ ...row, ...extra } as OutboxEntry, quote)).toBeUndefined();
  }
});
