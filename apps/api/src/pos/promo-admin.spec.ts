import type { Access } from '../access/access';
import type { PrismaService, Tx } from '../db/prisma.service';
import type { PosEventsService } from './events.service';
import type { PromotionDto } from './ops.dto';
import { checkPromoScope, PosPromoService, promoData, promotionKind } from './promo-admin';

const draft: PromotionDto = { name: 'Deneme', applyMode: 'COUPON', couponCode: 'indir', effectType: 'PERCENT', effectValue: 2500, usageLimit: 1 };

describe('POS-4b promosyon kapsamı ve örnek sepet', () => {
  it('D·P5 ve D·P6 eski program ve dönem ayrılır, kayıtlı tür üstün gelir', () => {
    const old = { kind: null, applyMode: 'AUTO', effectType: 'PERCENT', triggerItemIds: [], triggerCategoryIds: [], schedule: null, weekdays: [], dailyStart: null, startsAt: null, endsAt: new Date('2028-01-01T00:00:00Z') };
    expect(promotionKind(old)).toBe('TIMED');
    expect(promotionKind({ ...old, dailyStart: '10:00' })).toBe('HAPPY_HOUR');
    expect(promotionKind({ ...old, schedule: [{ weekday: 1 }] })).toBe('HAPPY_HOUR');
    expect(promotionKind({ ...old, triggerItemIds: ['a'] })).toBe('CAMPAIGN');
    expect(promotionKind({ ...old, kind: 'CAMPAIGN' })).toBe('CAMPAIGN');
    expect(promoData({ ...draft, kind: 'TIMED' }, 'UTC')).toEqual({ ...promoData(draft, 'UTC'), kind: 'TIMED' });
  });

  it('D·P3/19 başka hesapta silinecek promosyonu aramaz, işletme yetkisi yoksa silmez', async () => {
    const tx = { posPromotion: { findUnique: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ businessId: 'kapalı' }), deleteMany: jest.fn() } };
    const db = { run: (_access: Access, fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService;
    const access = { accountId: 'hesap', coversBusiness: () => false } as unknown as Access;
    const service = new PosPromoService(db, {} as PosEventsService);
    await expect(service.remove(access, 'diğer')).rejects.toMatchObject({ status: 404 });
    expect(tx.posPromotion.findUnique).toHaveBeenCalledWith({ where: { id: 'diğer', accountId: 'hesap' } });
    await expect(service.remove(access, 'kapalı')).rejects.toMatchObject({ status: 403 });
    expect(tx.posPromotion.deleteMany).not.toHaveBeenCalled();
  });

  it('tetikleyici, iki koşul tarafı ve şube sorguları işletmeyle sınırlıdır', async () => {
    const items = jest.fn().mockResolvedValue(2);
    const categories = jest.fn().mockResolvedValue(1);
    const branches = jest.fn().mockResolvedValue(0);
    const tx = { posMenuItem: { count: items }, posMenuCategory: { count: categories }, branch: { count: branches } } as unknown as Tx;
    await expect(checkPromoScope(tx, 'biz', {
      name: 'Deneme', effectType: 'CONDITIONS', triggerItemIds: ['a'], branchIds: ['başka'],
      conditions: [{ title: 'Deneme', primary: { qty: 1, itemIds: ['a', 'b'] }, secondary: { qty: 1, categoryIds: ['c'] }, effectType: 'AMOUNT', effectValue: 10 }],
    })).rejects.toMatchObject({ response: { code: 'POS_PROMO_INVALID' } });
    expect(items).toHaveBeenCalledWith({ where: { businessId: 'biz', id: { in: ['a', 'b'] } } });
    expect(categories).toHaveBeenCalledWith({ where: { businessId: 'biz', id: { in: ['c'] } } });
    expect(branches).toHaveBeenCalledWith({ where: { businessId: 'biz', id: { in: ['başka'] } } });
  });

  it.each([0, 1])('düzenlenen kupon bir kez hesaplanır ve kayıtlı kullanım sayısı korunur (%i)', async (used) => {
    // Yazma yöntemleri olmayan sahte işlem. Kullanım kaydı taslağa değil eski kimliğe ait.
    const tx = {
      business: { findUnique: async () => ({ id: 'biz', timezone: 'Europe/Istanbul' }) },
      posMenuItem: { findMany: async () => [{ id: 'a', price: 4000, taxRateBp: 1000 }] },
      posPromotion: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: async () => [{ id: 'eski', n: used }],
    };
    const db = { run: (_access: Access, read: (t: typeof tx) => unknown) => read(tx) } as unknown as PrismaService;
    const svc = new PosPromoService(db, {} as PosEventsService);
    const access = { coversBusiness: () => true } as unknown as Access;
    const result = await svc.simulate(access, {
      businessId: 'biz', lines: [{ itemId: 'a', quantity: 1 }], at: '2026-12-14T15:00:00Z',
      promotion: draft, excludePromotionIds: ['eski'], couponCodes: ['indir'],
    });
    expect(tx.posPromotion.findMany).toHaveBeenCalledWith({ where: { businessId: 'biz', archivedAt: null, id: { notIn: ['eski'] } } });
    expect(result.totals.promoTotal).toBe(used ? 0 : 1000);
    expect(result.promotions).toEqual([expect.objectContaining({ draft: true, applied: !used })]);
    expect(result.coupons[0]).toMatchObject(used ? { valid: false, reason: 'LIMIT_REACHED' } : { valid: true });
  });
});
