import type { INestApplication } from '@nestjs/common';
import { FakeProvider } from '../src/pos/delivery/drivers';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('Dış kurye onayı', () => {
  let app: INestApplication, a: DeliveryKit;
  const platform = 'MAXIJETT';
  const reason = 'Müşteri vazgeçti';
  beforeAll(async () => { app = await createTestApp(); a = await deliveryKit(app); });
  afterAll(async () => app?.close());
  afterEach(() => { jest.restoreAllMocks(); });
  async function ready(remoteBranch: string) {
    await a.platform({ platform, remoteBranch });
    const { id } = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY', courier: platform }))).body;
    await a.act(id, 'approve');
    await a.act(id, 'prepared');
    return id as string;
  }
  async function read(id: string) {
    return (await a.get()).body.orders.find((row: { id: string }) => row.id === id);
  }
  it('ret hazır kalır, eski istek kendiliğinden yeni kurye çağırmaz, açık yeniden deneme tekilleşir', async () => {
    const id = await ready('DEMO-RET');
    const request = jest.spyOn(FakeProvider.prototype, 'request');
    const first = (await a.act(id, 'call')).body;
    expect(first).toMatchObject({ status: 'READY', courierReceipt: { status: 'REJECTED' } });
    await a.act(id, 'handover', {}, 409);
    expect((await a.act(id, 'call')).body.duplicate).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    const retryOf = first.courierReceipt.requestId;
    const [one, two] = await Promise.all([a.act(id, 'call', { retryOf }), a.act(id, 'call', { retryOf })]);
    expect(one.body.courierReceipt).toEqual(two.body.courierReceipt);
    expect(one.body.courierReceipt.requestId).not.toEqual(retryOf);
    expect(request).toHaveBeenCalledTimes(2);
    expect(await read(id)).toMatchObject({ status: 'CALLED', courierReceipt: { status: 'ACCEPTED' } });
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
  });
  it('yanıt belirsizken yalnız aynı çağrı sorgulanır, farklı yanıt kabul edilmez ve iptal bir kez uygulanır', async () => {
    const id = await ready('DEMO-GECIKME');
    const request = jest.spyOn(FakeProvider.prototype, 'request');
    const lookup = jest.spyOn(FakeProvider.prototype, 'lookup').mockResolvedValueOnce({ requestId: 'yanlış', status: 'ACCEPTED', reference: 'x' });
    const { courierReceipt } = (await a.act(id, 'call')).body;
    expect(await read(id)).toMatchObject({ nextActions: ['call'], courierReceipt: { status: 'PENDING' } });
    await a.act(id, 'cancel', { reason }, 409);
    await a.act(id, 'handover', {}, 409);
    expect((await a.act(id, 'call')).body.courierReceipt).toEqual(courierReceipt);
    await a.post('/switch', { platform, enabled: false });
    const accepted = (await a.act(id, 'call')).body.courierReceipt;
    expect(accepted).toMatchObject({ requestId: courierReceipt.requestId, status: 'ACCEPTED' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledTimes(2);
    const cancel = jest.spyOn(FakeProvider.prototype, 'cancel').mockRejectedValueOnce(new Error('ağ'));
    await a.act(id, 'cancel', { reason }, 503);
    expect(await read(id)).toMatchObject({ status: 'CALLED', courierReceipt: accepted });
    await a.act(id, 'cancel', { reason });
    expect((await a.act(id, 'cancel', { reason })).body.duplicate).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cancel.mock.calls[0]).toEqual(cancel.mock.calls[1]);
    expect(await read(id)).toMatchObject({ status: 'CANCELLED', courierReceipt: { ...accepted, status: 'CANCELLED' } });
  });
  it('kapalı bağlantıdan yeni kurye çağrılamaz, mağaza kodu açık işte değişemez', async () => {
    const id = await ready('ORNEK');
    await a.post('/switch', { platform, enabled: false });
    await a.act(id, 'call', {}, 409);
    await a.save('/platform', { platform, key: 'test', enabled: true, remoteBranch: 'yeni', autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 500, mappings: [] }, 409);
    await a.act(id, 'cancel', { reason });
  });
});
