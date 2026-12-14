import { boardColumns, BoardOrderInput, channelOf } from './board';

const now = new Date('2026-12-13T12:00:00Z');
const ago = (min: number) => new Date(now.getTime() - min * 60_000);
const order = (p: Partial<BoardOrderInput> & { ticketId: string; items: BoardOrderInput['items'] }): BoardOrderInput => ({
  ticketNumber: 1,
  callNumber: null,
  stationId: 'sicak',
  channel: 'QUICK',
  sentAt: ago(5),
  ...p,
});
const it_ = (status: string, readyMin?: number) => ({ status, readyAt: readyMin === undefined ? null : ago(readyMin) });

describe('numaratör sütunları', () => {
  const opts = { stationIds: [] as string[], channels: [] as string[], readyMinutes: 10, now };

  it('sırada / hazırlanıyor / hazır; numara zil numarası ya da adisyon numarası', () => {
    const cols = boardColumns(
      [
        order({ ticketId: 'a', ticketNumber: 11, items: [it_('SENT'), it_('SENT')] }),
        order({ ticketId: 'b', ticketNumber: 12, callNumber: 'B7', items: [it_('PREPARING'), it_('SENT')] }),
        order({ ticketId: 'c', ticketNumber: 13, items: [it_('READY', 1), it_('SENT')] }),
        order({ ticketId: 'd', ticketNumber: 14, items: [it_('READY', 2), it_('SERVED', 3), it_('VOIDED')] }),
        order({ ticketId: 'e', ticketNumber: 15, items: [it_('READY', 1)] }),
      ],
      opts,
    );
    expect(cols.queued.map((e) => e.number)).toEqual(['11']);
    expect(cols.preparing.map((e) => e.number).sort()).toEqual(['13', 'B7']);
    expect(cols.ready.map((e) => e.number)).toEqual(['15', '14']);
    expect(cols.ready[0].expiresAt).toBe(new Date(ago(1).getTime() + 10 * 60_000).toISOString());
  });

  it('hazır numara süre dolunca düşer; hepsi servis edildiyse düşer; bekleyen marş sayılmaz', () => {
    const cols = boardColumns(
      [
        order({ ticketId: 'a', items: [it_('READY', 11)] }),
        order({ ticketId: 'b', items: [it_('SERVED', 1)] }),
        order({ ticketId: 'c', items: [it_('HELD')] }),
        order({ ticketId: 'd', items: [it_('READY', 2), it_('HELD')] }),
      ],
      opts,
    );
    expect(cols).toEqual({ queued: [], preparing: [], ready: [expect.objectContaining({ ticketId: 'd' })] });
  });

  it('istasyon ve kanal süzgeci; aynı adisyonun istasyon parçaları birleşir', () => {
    const orders = [
      order({ ticketId: 'a', stationId: 'sicak', items: [it_('READY', 1)] }),
      order({ ticketId: 'a', stationId: 'bar', items: [it_('SENT')] }),
      order({ ticketId: 'b', stationId: 'bar', channel: 'DINE_IN', items: [it_('SENT')] }),
    ];
    expect(boardColumns(orders, opts).preparing.map((e) => e.ticketId)).toEqual(['a']);
    expect(boardColumns(orders, { ...opts, stationIds: ['sicak'] }).ready.map((e) => e.ticketId)).toEqual(['a']);
    expect(boardColumns(orders, { ...opts, channels: ['QUICK'] }).queued).toEqual([]);
  });

  it('kanal', () => {
    expect([channelOf('DINE_IN', true), channelOf('TAKEAWAY', false), channelOf('DELIVERY', false), channelOf('PICKUP', false), channelOf('TAKEAWAY', true)]).toEqual(['DINE_IN', 'QUICK', 'DELIVERY', 'TAKEAWAY', 'DINE_IN']);
  });
});
