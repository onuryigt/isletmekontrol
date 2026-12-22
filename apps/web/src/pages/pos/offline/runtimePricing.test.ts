/**
 * Şube fiyat kuralı kişinin yetkisinden ayrı saklanır: kasiyer değişince ve ekran
 * yenilenince geri gelir, kimsenin yetkisini taşımaz, eskisi yenisinin yerine geçmez.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type PriceRules, requiresOnlinePrice } from '../automaticPricing';
import { autoPromo, autoPromotions } from './hub/fiyatOrnekleri';
import { createPosDb } from './idb';
import { OfflineRuntime } from './runtime';

const DAKIKA = 60_000;
const acik: OfflineRuntime[] = [];
afterEach(() => {
  for (const r of acik.splice(0)) r.stop();
  vi.restoreAllMocks();
});

const kural = (yuzde: number, fetchedAt = Date.now(), expiresAt = fetchedAt + 24 * 60 * DAKIKA) => ({
  policy: { serviceChargeType: 'PERCENT', serviceChargeValue: yuzde, serviceChargeOrderTypes: ['DINE_IN'], serviceChargeAuto: true,
    canDiscount: true, canRefund: true, maxDiscountBp: 10_000 },
  autoPromotions: autoPromotions(autoPromo({ name: 'Sepet', scope: 'TICKET', minSubtotal: 7_500 })), fetchedAt, expiresAt,
}) as unknown as PriceRules;

function kasa(factory: IDBFactory, o: { terminal?: string; accountId?: string; businessId?: string; maxMinutes?: number } = {}) {
  const rt = new OfflineRuntime({ apiBase: '/api', idbFactory: factory, fetchImpl: async () => { throw new TypeError('kesik'); }, getDeviceToken: () => 'ipt', getSessionToken: () => null });
  acik.push(rt);
  rt.policy = { ...rt.policy, enabled: true, maxMinutes: o.maxMinutes ?? 240 };
  rt.setTerminal(o.terminal ?? 'kasa-1', { accountId: o.accountId ?? 'hesap-1', businessId: o.businessId ?? 'sube-1' });
  return rt;
}
const yuzde = (rt: OfflineRuntime) => rt.pricing?.policy.serviceChargeValue ?? null;
const kayit = async (factory: IDBFactory, terminal = 'kasa-1') =>
  (await createPosDb(factory).get<{ value: unknown }>('snapshots', `pricing:${JSON.stringify(['hesap-1', 'sube-1', terminal])}`))?.value;
async function sunucudan(factory: IDBFactory, r: PriceRules) {
  const rt = kasa(factory);
  rt.notePricing(r, true);
  await vi.waitFor(async () => expect(await kayit(factory)).toBeTruthy());
  return rt;
}

describe('şube fiyat kuralı', () => {
  it('yenilenen ekranda geri gelir; kayıtta önceki kasiyerin yetkisi yoktur', async () => {
    const f = new IDBFactory();
    await sunucudan(f, kural(10));
    expect(Object.keys((await kayit(f) as PriceRules).policy).sort())
      .toEqual(['serviceChargeAuto', 'serviceChargeOrderTypes', 'serviceChargeType', 'serviceChargeValue']);
    expect(JSON.stringify(await kayit(f))).not.toMatch(/canDiscount|canRefund|maxDiscountBp/);
    const yeni = kasa(f);
    expect(yuzde(yeni)).toBeNull();
    await yeni.restorePricing();
    expect(yuzde(yeni)).toBe(10);
    expect(yeni.pricing!.autoPromotions!.items).toHaveLength(1);
    expect(JSON.stringify(yeni.pricing)).not.toMatch(/canDiscount|canRefund|maxDiscountBp/);
  });

  it('elde daha yeni kural varken eski kayıt onun yerine geçmez, daha yeni kayıt geçer', async () => {
    const f = new IDBFactory();
    await sunucudan(f, kural(10, Date.now() - 30 * DAKIKA));
    const b = kasa(f);
    b.notePricing(kural(20, Date.now() - 5 * DAKIKA));
    await b.restorePricing();
    expect(yuzde(b)).toBe(20);
    const c = kasa(f);
    c.notePricing(kural(5, Date.now() - 60 * DAKIKA)); // başka kasiyerin daha eski kaydından
    await c.restorePricing();
    expect(yuzde(c)).toBe(10);
  });

  it.each([
    ['hesaba', { accountId: 'hesap-2' }], ['şubeye', { businessId: 'sube-2' }], ['terminale', { terminal: 'kasa-2' }],
  ] as [string, { terminal?: string; accountId?: string; businessId?: string }][])('başka %s geçen kasa öncekinin kuralını kullanmaz', async (_ad, o) => {
    const f = new IDBFactory();
    const rt = await sunucudan(f, kural(10));
    rt.setTerminal(o.terminal ?? 'kasa-1', { accountId: o.accountId ?? 'hesap-1', businessId: o.businessId ?? 'sube-1' });
    expect(rt.pricing).toBeNull();
    await rt.restorePricing();
    expect(rt.pricing).toBeNull();
  });

  it('gün sonundan sonra önceki günün kuralı geri gelmez', async () => {
    const f = new IDBFactory();
    (await sunucudan(f, kural(10))).onDayEnd();
    await vi.waitFor(async () => expect(await kayit(f)).toBeNull());
    const b = kasa(f);
    await b.restorePricing();
    expect(b.pricing).toBeNull();
  });
});

describe('saat ve süre', () => {
  it('saat 10 dakika geri kayınca açık ekranın kuralı geçerli kalır, sunucudan gelmeyen kural geçerli sayılmaz', async () => {
    const rt = await sunucudan(new IDBFactory(), kural(10));
    const eski = { ...rt.pricing! };
    const simdi = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(simdi - 10 * DAKIKA);
    expect(requiresOnlinePrice(rt.pricing, 'TAKEAWAY', [], undefined)).toBe(false);
    expect(requiresOnlinePrice(eski, 'TAKEAWAY', [], undefined)).toBe(true);
  });

  it('saat geri alınarak kuralın süresi uzatılamaz', async () => {
    const rt = await sunucudan(new IDBFactory(), kural(10));
    const simdi = Date.now();
    const gecen = performance.now();
    vi.spyOn(Date, 'now').mockReturnValue(simdi - 60 * DAKIKA);
    const sure = vi.spyOn(performance, 'now').mockReturnValue(gecen + 239 * DAKIKA);
    expect(requiresOnlinePrice(rt.pricing, 'TAKEAWAY', [], undefined)).toBe(false);
    sure.mockReturnValue(gecen + 241 * DAKIKA);
    expect(requiresOnlinePrice(rt.pricing, 'TAKEAWAY', [], undefined)).toBe(true);
  });

  it('kesinti süresi dolunca kural tutar için yetmez', async () => {
    const rt = await sunucudan(new IDBFactory(), kural(10));
    const simdi = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(simdi + 241 * DAKIKA);
    expect(requiresOnlinePrice(rt.pricing, 'TAKEAWAY', [], undefined)).toBe(true);
  });
});
