import { Prisma } from '@prisma/client';

import { applyTenantFilter } from '../db/tenant-filter';
import * as modules from '../modules/module-state';
import { prepareLoyaltyPayment } from './loyalty-pay';
import type { KindInput } from './payment-kinds';
import { unpaidShare } from './staff-points.service';
import { productEarn, refundDelta, returnedPoints, rewardRefundOrder, rewardsOf, tierOf } from './loyalty-products';
import { priceTicket } from './pricing';
import { distributeRefund } from './split';
import { drinkPlan, splitSpend } from './staff-points';

const rules = { productMode: true, earn: [{ itemId: 'a', points: 25 }], rewards: [{ itemId: 'b', points: 50 }] };
const raw = ['a', 'b', 'c'].map((id) => ({ id, name: id, menuItemId: id, parentLineId: null, quantity: 2, unitPrice: 101, taxRateBp: 1000 }));
const lines = raw.map((r) => ({ ...r, quantity: new Prisma.Decimal(r.quantity), paidQuantity: new Prisma.Decimal(0), paidAmount: 0 }));
const pricing = priceTicket(raw);

describe('Ürün puanı ve ödül', () => {
  it.each([[0, 'Bronz', 1000], [1000, 'Gümüş', 1500], [2500, 'Altın', 2500], [5000, 'Platin', 5000], [10000, 'Elmas', 0]] as const)('%i puanda %s ve sonraki eşik', (n, name, left) => {
    expect(tierOf(n)).toMatchObject({ name, left });
    expect(tierOf(n / 100, true).name).toBe(name);
  });
  it('X-L01/11–12 kazanım ve ödül ayrı, ikram ve puanla alınan adet kazandırmaz', () => {
    expect(productEarn(rules, lines, pricing, [])).toEqual([{ lineId: 'a', points: 50, quantity: 2 }]);
    expect(productEarn(rules, lines, pricing, [{ kind: 'LOYALTY', status: 'SUCCESS', allocation: [{ lineId: 'a', quantity: 1 }] }])[0].points).toBe(25);
    expect(productEarn(rules, lines, priceTicket(raw.map((r) => ({ ...r, treat: true }))), [])).toEqual([]);
    expect(rewardsOf(rules, lines, pricing, 101)).toEqual([{ lineId: 'b', name: 'b', amount: 101, cost: 50 }]);
    expect(rewardsOf(rules, lines, pricing, 100)).toEqual([]);
  });
  it('İadede yalnız kazanım kaleminin dönen adedi düşer, kapanış puanı değişmez', () => {
    const snapshot = { mode: 'PRODUCT', memberId: 'üye', rows: productEarn(rules, lines, pricing, []), points: 50, total: 606 };
    expect(returnedPoints(snapshot, 0, 202, new Map([['b', 2]]))).toBe(0);
    expect(returnedPoints(snapshot, 202, 101, new Map([['a', 1]]))).toBe(25);
    expect(returnedPoints(snapshot, 303, 303, new Map())).toBe(50);
  });
  it('Ödül nakitten önce ödenmiş olsa da iadesi puana döner, diğer kalemin iadesi nakde döner', () => {
    const gift = { id: 'ödül', kind: 'LOYALTY' as const, amount: 101, refundedAmount: 0, allocation: [{ lineId: 'a', quantity: 1, points: 50 }] };
    const cash = { id: 'nakit', kind: 'CASH' as const, amount: 202, refundedAmount: 0, allocation: null };
    const refund = (lineId: string) => distributeRefund(101, rewardRefundOrder([gift, cash], [{ lineId, amount: 101 }])).parts;
    expect(refund('a')).toEqual([{ id: 'ödül', amount: 101 }]);
    expect(refund('b')).toEqual([{ id: 'nakit', amount: 101 }]);
    const rows = productEarn(rules, lines, pricing, [{ ...gift, status: 'SUCCESS' }]);
    const snapshot = { mode: 'PRODUCT', points: 25, memberId: 'üye', total: 303, rows };
    expect(returnedPoints(snapshot, 0, 101, new Map([['a', 1]]))).toBe(0);
    expect(returnedPoints(snapshot, 0, 202, new Map([['a', 2]]))).toBe(25);
  });
  it('Birden çok kaleme dağılan ödülde her pay kendi kaleminin iadesinde bir kez döner', () => {
    const gift = { id: 'ödül', kind: 'LOYALTY' as const, amount: 150, refundedAmount: 0, allocation: [{ lineId: 'a', amount: 100, reward: true }, { lineId: 'b', amount: 50, reward: true }] };
    const cash = { id: 'nakit', kind: 'CASH' as const, amount: 150, refundedAmount: 0, allocation: null };
    const step = (lineId: string, done: [number, number], before: number) => distributeRefund(100, rewardRefundOrder(
      [{ ...gift, refundedAmount: done[0] }, { ...cash, refundedAmount: done[1] }], [{ lineId, amount: 100 }], new Map([['a', before]]))).parts;
    expect(step('a', [0, 0], 0)).toEqual([{ id: 'ödül', amount: 100 }]);
    // a kaleminin ödülü bitti: ikinci adedi nakitten döner, b'nin payı b'yi bekler.
    expect(step('a', [100, 0], 100)).toEqual([{ id: 'nakit', amount: 100 }]);
    expect(step('b', [100, 100], 200)).toEqual([{ id: 'ödül', amount: 50 }, { id: 'nakit', amount: 50 }]);
  });
  it('Parçalı iadelerin toplamı tek iadeyle aynı, son parçada yuvarlama farkı kalmaz', () => {
    for (let n = 1; n < 120; n++) {
      const sum = [0, 1, 2, 3, 4, 5, 6].reduce((a, k) => a + refundDelta(n, 7, k, 1), 0);
      expect(sum).toBe(n);
      expect(refundDelta(n, 7, 7, 1)).toBe(0);
    }
  });
  it('A·P-129/05 bir tam içecek hakla, kalanı günlük ve biriken puanla', () => {
    const wallet = { drinkItemId: 'a', drinkDate: new Date('2026-01-02T00:00:00Z'), dailyDate: null, dailyUsed: 0, dailyPoints: 10, balance: 15 };
    const drinks = [{ menuItemId: 'a', pointsEach: 25, quantity: 2, points: 50 }];
    expect(drinkPlan(wallet, '2026-01-02', drinks).required).toBe(50);
    const next = drinkPlan(wallet, '2026-01-03', drinks);
    expect(next).toEqual({ saved: 25, required: 25, index: 0 });
    expect(splitSpend(wallet, '2026-01-03', next.required)).toMatchObject({ daily: 10, balance: 15, short: false });
    expect(drinkPlan(wallet, '2026-01-03', [{ ...drinks[0], quantity: 0.5 }]).saved).toBe(0);
  });
  it.each(['PosMemberWallet', 'PosBalanceRequest', 'PosLoyaltyRejection'])('%s sorgularına hesap sınırı eklenir', (model) => {
    expect(applyTenantFilter(model, 'findMany', {}, { accountId: 'A' })).toMatchObject({ where: { accountId: 'A' } });
    expect(() => applyTenantFilter(model, 'create', { data: { accountId: 'B' } }, { accountId: 'A' })).toThrow();
  });
});

describe('Kasada puan harcama', () => {
  it('Personel QR tutarı ile ödeme tutarı yarım kuruşta da aynı yuvarlanır', () => {
    expect(unpaidShare(667, 2, 1)).toBe(334);
  });

  it('İki adisyon aynı bakiyeyi okusa da kilidi ikinci alan yeniden kontrol eder', async () => {
    const enabled = jest.spyOn(modules, 'isModuleEnabled').mockResolvedValue(true);
    const member = { id: 'üye', balance: 100, accountId: 'hesap', businessId: 'işletme' };
    const reads: number[] = [];
    const write = jest.fn(async () => ({ id: 'harcama' }));
    let queue = Promise.resolve();
    const charge = async (id: string) => {
      let unlock = () => {};
      const tx = {
        loyaltyProgram: { findUnique: async () => ({ active: true, type: 'POINTS' }) },
        loyaltyScope: { findFirst: async () => null },
        loyaltyTierSet: { findFirst: async () => null },
        posOpsPolicy: { findUnique: async () => null },
        loyaltyTransaction: { create: write },
        loyaltyMember: {
          findFirst: async () => { reads.push(member.balance); return { ...member }; },
          update: async ({ data }: { data: { balance: { increment: number } } }) => { member.balance += data.balance.increment; },
        },
        $queryRaw: async () => [],
        $queryRawUnsafe: (sql: string, accountId: string, memberId: string) => {
          expect(sql).toContain('FOR NO KEY UPDATE');
          expect([accountId, memberId]).toEqual(['hesap', 'üye']);
          const prior = queue;
          queue = new Promise<void>((resolve) => { unlock = resolve; });
          return prior;
        },
      };
      try {
        return await prepareLoyaltyPayment({
          tx, ctx: { accountId: 'hesap', businessId: 'işletme' },
          ticket: { id, customerRef: 'c:kart', businessId: 'işletme' }, amount: 100, allocation: [], dto: {},
        } as unknown as KindInput);
      } finally {
        unlock();
      }
    };
    try {
      const results = await Promise.allSettled([charge('bir'), charge('iki')]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
      if (results[1].status === 'rejected') expect(results[1].reason.getResponse().code).toBe('LOYALTY_NOT_ENOUGH');
      expect(reads).toEqual([100, 100, 100, 0]);
      expect(member.balance).toBe(0);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      enabled.mockRestore();
    }
  });
});
