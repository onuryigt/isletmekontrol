/** Yerel merkez: başka cihazdan aktarılan adisyonun ana kasadaki adı (masa planından ya da cihaz adıyla). */
import { describe, expect, it } from 'vitest';

import type { Ticket } from '../../../../lib/pos';
import { ticketLabel } from '../labels';
import { hubLabel, hubView } from './adapt';

const base = (over: Partial<Ticket> & { tempNumber?: number }) =>
  ({ id: 't1', number: 0, status: 'OPEN', version: 0, lines: [], tableId: null, tableName: null, terminalName: null, ...over }) as unknown as Ticket & { tempNumber?: number };

describe('ana kasada aktarılan adisyonun adı', () => {
  it('masalı: ana kasanın kendi planındaki masa adı (imzalı alanlarda ad yok)', () => {
    const v = hubView(base({ tableId: 'm1', tableName: 'Bahçe 4', tempNumber: 1, terminalName: 'Kasa 2' }), [], () => undefined);
    expect(v.ticket.label).toBe('Bahçe 4');
  });

  it('masasız (paket, hızlı satış): cihaz adı ve geçici numara', () => {
    expect(hubView(base({ tempNumber: 3, terminalName: 'Kasa 2' }), [], () => undefined).ticket.label).toBe('Kasa 2 · Ç-3');
    expect(hubLabel({ tempNumber: 3 })).toBe('Ç-3');
    expect(hubLabel({ number: 12, terminalName: 'Kasa 2' })).toBe('#12');
    expect(ticketLabel({ number: 0, tempNumber: 3, localOnly: true, tableId: null, terminalName: 'Kasa 2' })).toBe('Kasa 2 · Ç-3');
    expect(ticketLabel({ number: 0, tempNumber: 3, localOnly: true, tableId: 'm1', terminalName: 'Kasa 2' })).toBe('Ç-3');
    expect(ticketLabel({ number: 0, tempNumber: 3 })).toBe('Ç-3');
  });
});
