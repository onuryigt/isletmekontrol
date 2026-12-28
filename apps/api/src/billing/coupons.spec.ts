import 'reflect-metadata';
import type { Tx } from '../db/prisma.service';
import { applyCoupon } from './coupons';
import { DEFAULT_PRICING as pricing, quote, vatOf } from './pricing';

const q = quote(pricing, 3, 'YEARLY', ['LOYALTY', 'STOCK']);
function fixture() {
  const raw = jest.fn();
  const subscription = jest.fn();
  const payment = jest.fn();
  const tx = { $queryRaw: raw, subscription: { findUnique: subscription }, payment: { findFirst: payment } } as unknown as Tx;
  return { raw, subscription, payment, apply: () => applyCoupon(tx, 'a', 'promo', q, pricing) };
}

describe('İlk abonelik indirimi', () => {
  it.each([
    [null, null, q.netKurus],
    ['STOCK', null, 3 * 36000 * 10],
    ['STOCK', 's', 36000 * 10],
  ] as const)('yıllık fiyatı %s, şube %s kapsamında indirir', async (module, branch_id, eligible) => {
    const { raw, apply } = fixture();
    raw.mockResolvedValue([{ module, branch_id, percent: 15 }]);
    const result = await apply();
    const discountKurus = Math.round(eligible * 0.15);
    const netKurus = q.netKurus - discountKurus;
    const taxKurus = vatOf(pricing, netKurus);
    expect(result).toEqual({ ...q, discountKurus, netKurus, taxKurus, totalKurus: netKurus + taxKurus });
    expect(raw.mock.calls[0].slice(1)).toEqual(['PROMO', 'a']);
  });

  it('önceki abonelik, başarılı ilk ödeme, seçilmemiş modül ve süresi geçmiş kodu reddeder', async () => {
    const { raw, apply, subscription, payment } = fixture();
    subscription.mockResolvedValueOnce({ accountId: 'a' });
    await expect(apply()).rejects.toMatchObject({ status: 400 });
    payment.mockResolvedValueOnce({ id: 'old' });
    await expect(apply()).rejects.toMatchObject({ status: 400 });
    expect(raw).not.toHaveBeenCalled();
    raw.mockResolvedValueOnce([{ module: 'AI', percent: 10 }]).mockResolvedValueOnce([]);
    await expect(apply()).rejects.toMatchObject({ status: 400 });
    await expect(apply()).rejects.toMatchObject({ status: 400 });
  });
});
