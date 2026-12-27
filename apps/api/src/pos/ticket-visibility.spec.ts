import { seesTicket, ticketOwner } from './ticket-visibility';

const viewer = (membershipId: string, all = false) => ({ membershipId, branchId: 's', businessId: 'i', terminalId: 'kasa', access: { coversBranch: () => all } }) as unknown as Parameters<typeof seesTicket>[0];
const ticket = (waiterMembershipId: string | null, openedByMembershipId: string | null, channel: string | null = null) => ({ waiterMembershipId, openedByMembershipId, channel });

describe('adisyonun sahibi', () => {
  it.each([
    ['garsonlu', ticket('garson', 'açan'), 'garson'],
    ['garsonsuz, açanı belli', ticket(null, 'açan'), 'açan'],
    ['sahipsiz', ticket(null, null), null],
    ['misafirin telefonundan, sahipsiz', ticket(null, null, 'QR_ORDER'), null],
    ['misafirin telefonundan, garsonu atanmış', ticket('garson', null, 'QR_ORDER'), 'garson'],
    ['paket', ticket('garson', 'açan', 'GETIR'), null],
  ])('%s: alan ile görme kuralı aynı kararı verir', (_, t, owner) => {
    expect(ticketOwner(t)).toBe(owner);
    for (const me of ['garson', 'açan', 'başkası']) {
      expect(seesTicket(viewer(me), t)).toBe(owner === null || owner === me);
      expect(seesTicket(viewer(me, true), t)).toBe(true);
    }
  });
});
