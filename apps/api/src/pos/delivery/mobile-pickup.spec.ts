import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';
import { OrdersService } from './orders.service';

const ctx = { accountId: 'a', branchId: 'b', businessId: 'biz', staffName: 'Test' } as StaffCtx;
const valid = { status: 'PAID', amount: 4500, refundedAmount: 0, provider: 'FAKE', tip: 0 };

function setup(mobile = true, status = 'READY', channel = 'TAKEAWAY') {
  const order = { id: 'd', channel, paymentChannel: 'ONLINE', courier: channel === 'DELIVERY' ? 'OWN' : 'PICKUP', status, collected: true, timeline: [], externalOrders: [], ticketId: 't', ticket: { total: 4500, lines: [] } };
  const tx = {
    $executeRaw: jest.fn(), $queryRaw: jest.fn(), posDeliverySettings: { findFirst: async () => null },
    posDelivery: { findFirst: async () => order, update: jest.fn() },
    mobileOrder: { findFirst: jest.fn().mockResolvedValue(mobile ? { paymentId: 'p', memberId: 'm' } : null) },
    mobilePayment: { findFirst: jest.fn().mockResolvedValue(valid) },
  };
  const collect = jest.fn().mockResolvedValue(true);
  const finishDelivery = jest.fn();
  const service = new OrdersService(null!, { finishDelivery, lockForDelivery: jest.fn() } as never, null!, { payment: { collect } } as never);
  const act = (action: 'deliver' | 'approve' | 'handover') => service.act(tx as unknown as Tx, ctx, order.id, { action });
  return { act, collect, finishDelivery, tx };
}

afterEach(() => jest.restoreAllMocks());

it.each(['approve', 'deliver'] as const)('eski deneme gel-al siparişi üretimde %s aşamasında tutulur', async action => {
  jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
  const { act, collect, finishDelivery, tx } = setup(true, action === 'approve' ? 'PENDING' : 'READY');
  await expect(act(action)).rejects.toMatchObject({ response: { code: 'MOBILE_PAYMENT_DISABLED' } });
  expect(tx.mobileOrder.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ accountId: 'a', branchId: 'b', deliveryId: 'd', kind: 'PICKUP', payMode: 'APP' }) }));
  expect(collect).not.toHaveBeenCalled();
  expect(finishDelivery).not.toHaveBeenCalled();
  expect(tx.posDelivery.update).not.toHaveBeenCalled();
});

it('eve servis siparişinde de uygulama tahsilatı doğrulanmadan yola çıkmaz', async () => {
  const { act, tx } = setup(true, 'READY', 'DELIVERY');
  tx.mobilePayment.findFirst.mockResolvedValue({ ...valid, status: 'CANCELLED' });
  await expect(act('handover')).rejects.toMatchObject({ status: 409 });
  expect(tx.posDelivery.update).not.toHaveBeenCalled();
});

it.each([null, { ...valid, amount: 4300 }, { ...valid, tip: 500 }, { ...valid, status: 'CANCELLED' }, { ...valid, provider: 'OTHER' }])('ödeme kaydı eksik veya tutarsızsa kapanmaz, durum %j', async row => {
  const { act, collect, tx } = setup();
  tx.mobilePayment.findFirst.mockResolvedValue(row);
  await expect(act('deliver')).rejects.toMatchObject({ status: 409 });
  expect(collect).not.toHaveBeenCalled();
});

it('test ortamında doğru tutarlı deneme tahsilatını kabul eder', async () => {
  const { act, finishDelivery } = setup();
  await expect(act('deliver')).resolves.toMatchObject({ status: 'DELIVERED' });
  expect(finishDelivery).toHaveBeenCalledTimes(1);
});

it.each(['TAKEAWAY', 'OTHER_PLATFORM'])('uygulama dışı çevrimiçi tahsilatı engellemez (%s)', async channel => {
  jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
  const { act, collect, finishDelivery, tx } = setup(false, 'READY', channel);
  await expect(act('deliver')).resolves.toMatchObject({ status: 'DELIVERED' });
  expect(tx.mobilePayment.findFirst).not.toHaveBeenCalled();
  expect(collect).toHaveBeenCalledTimes(1);
  expect(finishDelivery).toHaveBeenCalledTimes(1);
});
