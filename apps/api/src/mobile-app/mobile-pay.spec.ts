import type { Access } from '../access/access';
import type { PrismaService } from '../db/prisma.service';
import { MobileAppService } from './mobile-app.service';
import { MobileExtrasService } from './mobile-extras.service';
import { ANSWER_MS, answered, mobilePayFromEnv, requireMobilePay } from './mobile-pay';
import { MobilePosService } from './mobile-pos.service';

jest.mock('../pos/loyalty-join.controller', () => ({
  joinScope: () => ({ accountId: 'a', businessId: 'b' }),
  joinToken: () => 'test',
}));

const blocked = { response: { code: 'MOBILE_PAYMENT_DISABLED', statusCode: 409 } };
const access = { accountId: 'a', coversBusiness: () => true } as unknown as Access;
const requestId = 'aaaa0000-0000-4000-8000-000000000000';
function services(run = jest.fn()) {
  const db = { run } as unknown as PrismaService;
  const app = new MobileAppService(db, { enabled: false } as never, { driver: 'off' } as never, mobilePayFromEnv({ NODE_ENV: 'production' }));
  const pos = new MobilePosService(db, app, {} as never, {} as never, {} as never);
  const extras = new MobileExtrasService(db, app, pos);
  return { run, app, pos, extras };
}

describe('Mobil ödeme ortam sınırı', () => {
  it.each(['production', undefined, '', 'staging', 'prod'])('%s ortamında deneme tahsilatı ve iadesi kapalıdır', async (NODE_ENV) => {
    const pay = mobilePayFromEnv({ NODE_ENV, SENTRY_ENVIRONMENT: 'test' });
    expect(pay.driver).toBe('NONE');
    const input = { amount: 500, reference: 'r' };
    await expect(pay.charge(input)).rejects.toMatchObject(blocked);
    await expect(pay.refund(input)).rejects.toMatchObject(blocked);
  });

  it.each(['test', 'development'])('%s ortamında yalnız deneme sağlayıcısı kullanılabilir', async (NODE_ENV) => {
    const pay = mobilePayFromEnv({ NODE_ENV });
    expect(pay.driver).toBe('FAKE');
    expect(await pay.charge({ amount: 500, reference: 'r' })).toMatchObject({ ok: true });
    expect(() => requireMobilePay(pay, 'OTHER')).toThrow();
  });

  it('ödeme, gel-al, QR, iptal, iade ve zamanlayıcı hiçbir kayda dokunmaz', async () => {
    const { app, pos, extras, run } = services();
    await expect(app.payNow('s', { amount: 500 })).rejects.toMatchObject(blocked);
    await expect(pos.pickupOrder('s', 'b', { requestId, payMode: 'APP' })).rejects.toMatchObject(blocked);
    await expect(extras.linkOrder('s', { menuToken: '', session: 's', requestId, payMode: 'APP' })).rejects.toMatchObject(blocked);
    await expect(pos.beforeRefund(access, 'b', 'p', 'İptal')).rejects.toMatchObject(blocked);
    await expect(app.closePayment(access, 'b', 'p', 'REFUND', 'İade')).rejects.toMatchObject(blocked);
    await expect(pos.partialRefund(access, 'b', 'p', { amount: 100, reason: 'İade' })).rejects.toMatchObject(blocked);
    await expect(pos.postPayment('a', 'p')).resolves.toBe('SKIPPED');
    await expect(pos.postPending('a')).resolves.toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('asılı kalan ödeme kuruluşu belirsiz sayılır; bekleyen istek ve saat durmaz', async () => {
    jest.useFakeTimers();
    try {
      const hung = expect(answered(new Promise(() => undefined))).rejects.toThrow('yanıt vermedi');
      await jest.advanceTimersByTimeAsync(ANSWER_MS);
      await hung;
      await expect(answered(Promise.resolve('PAID'))).resolves.toBe('PAID');
      expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
  });

  it('kasada öde seçen gel-al müşterisinin önceki siparişi görülebilir', async () => {
    const { app, pos } = services(jest.fn(async (_account, work) => work({
      mobileOrder: { findUniqueOrThrow: async () => ({ id: 'o', ticketId: 't' }) },
      posTicket: { findFirst: async () => ({ number: 1 }) },
    })));
    jest.spyOn(app, 'member').mockResolvedValue({ prev: { id: 'o' }, member: { accountId: 'a' } });
    await expect(pos.pickupOrder('s', 'b', { requestId, payMode: 'CASHIER' })).resolves.toMatchObject({ id: 'o' });
  });

  it('müşteri ve yönetim ekranlarına NONE döndürür, geçmiş görünür kalır', async () => {
    const empty = { findMany: async () => [], groupBy: async () => [] };
    const { app } = services(jest.fn(async (_access, work) => work({
      mobileContent: empty, posPromotion: empty, mobilePushCampaign: empty,
      mobilePushSubscription: empty, mobileMemberSession: empty,
      loyaltyMember: { ...empty, count: async () => 0 },
      loyaltyProgram: { findFirst: async () => null },
      mobilePayment: { findMany: async () => [{ id: 'p', provider: 'FAKE' }] },
    })));
    jest.spyOn(app, 'business').mockResolvedValue({ name: 'Test' } as never);
    jest.spyOn(app, 'open').mockResolvedValue({ business: { name: 'Test' }, program: {}, active: [] } as never);
    jest.spyOn(app as unknown as { keys(): Promise<unknown> }, 'keys').mockResolvedValue({ publicKey: 'test' });
    await expect(app.home('s')).resolves.toMatchObject({ payments: 'NONE' });
    await expect(app.overview(access, 'b')).resolves.toMatchObject({ payDriver: 'NONE' });
    await expect(app.payments(access, 'b')).resolves.toMatchObject({ provider: 'NONE', items: [{ id: 'p', provider: 'FAKE' }] });
  });
});
