/** Personel puanıyla ödeme: PIN bu işlemden önce doğrulanmış olmalı. */
import type { KindInput } from './payment-kinds';
import { prepareStaffPointsPayment } from './staff-points';

describe('personel puanı ödemesi, PIN kanıtı', () => {
  const REACHED = new Error('kalemler okundu');
  /** Kanıt denetimini geçen ödeme ilk olarak işletme kuralını okur. */
  const pay = (proof?: KindInput['proof']) =>
    prepareStaffPointsPayment({
      tx: { posOpsPolicy: { findUnique: jest.fn().mockRejectedValue(REACHED) } },
      ctx: { accountId: 'hesap' },
      ticket: { id: 'adisyon', businessId: 'isletme', branchId: 'sube' },
      amount: 6_000,
      allocation: [{ lineId: 'kalem', amount: 6_000 }],
      paymentId: 'odeme',
      dto: { clientOpId: 'islem', staffMembershipId: 'can', staffPin: '2468' },
      proof,
    } as unknown as KindInput);

  it.each([
    ['kanıt yok', undefined],
    ['kanıt boş', {}],
    ['kanıt başka kişinin', { staff: { membershipId: 'ali', name: 'Ali Kasiyer' } }],
  ])('%s: PIN gönderilse de 409 döner, hiçbir şey okunmaz', async (_name, proof) => {
    await expect(pay(proof)).rejects.toMatchObject({ status: 409 });
  });

  it('aynı kişinin kanıtıyla ödeme sürer', async () => {
    await expect(pay({ staff: { membershipId: 'can', name: 'Can Garson' } })).rejects.toBe(REACHED);
  });
});
