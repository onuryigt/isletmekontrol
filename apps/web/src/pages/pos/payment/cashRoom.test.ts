import { describe, expect, it } from 'vitest';
import type { TicketPayment } from '../../../lib/pos';
import { cashRoom } from './cashRoom';

const limit = { mode: 'BLOCK', limit: 7000 } as const;
const cash: TicketPayment = {
  id: '1', name: 'Nakit', kind: 'CASH', amount: 1000, tendered: 2000, change: 900,
  tip: 100, createdAt: '2026-01-01T00:00:00Z', takenByName: 'Ada',
};

describe('nakit sınırı', () => {
  it('durumu olmayan eski ödeme, başarılı ve bekleyen nakit sayılır, para üstü ve bahşiş sayılmaz', () => {
    const payments: TicketPayment[] = [
      cash, { ...cash, status: 'SUCCESS' }, { ...cash, status: 'PENDING' }, { ...cash, status: 'PENDING_DEVICE_VOID' },
      { ...cash, status: 'RETURNED' }, { ...cash, status: 'VOIDED' }, { ...cash, status: 'FAILED' }, { ...cash, kind: 'CARD' },
    ];
    expect(cashRoom({ payments }, limit, true)).toEqual({ ...limit, remaining: 3000 });
  });

  it('aşılmış sınırda kalan sıfırdır, kesintide yalnız bilgi verir', () => {
    const ticket = { payments: [{ ...cash, amount: 7001 }] };
    expect(cashRoom(ticket, limit, true)).toEqual({ ...limit, remaining: 0 });
    expect(cashRoom(ticket, limit, false)).toEqual({ ...limit, mode: 'INFO', remaining: 0 });
    expect(cashRoom(ticket, { ...limit, mode: 'WARN' }, false)?.mode).toBe('INFO');
    expect(cashRoom(ticket, undefined, true)).toBeUndefined();
  });
});
