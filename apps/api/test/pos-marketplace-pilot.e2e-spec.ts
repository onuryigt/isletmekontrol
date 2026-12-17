import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { marketplaces } from '../src/pos/delivery/bridge';

describe('Pazaryeri köprüsü ile şubeye sipariş alma', () => {
  let app: INestApplication, a: DeliveryKit;
  const env = process.env;
  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER:'bridge', DELIVERY_BRIDGE_ORIGIN:'https://example.invalid' };
    app = await createTestApp();
    a = await deliveryKit(app);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { process.env = env; await app?.close(); });

  it.each(marketplaces)('%s ürün eşleme, toplam doğrulama ve tekrar engelleme', async platform => {
    let total = 9999;
    const transport = jest.spyOn(global,'fetch').mockImplementation(async (url,init) => {
      const orders = [{total,externalId:'SAME-ID',paymentChannel:'ONLINE',courier:'PLATFORM',
        orderType:'DELIVERY',items:[{code:'pide',quantity:1}]}];
      expect(init?.method).toBe('GET');
      expect(String(url)).toMatch(new RegExp('/'+platform+'/A1/(health|orders)$'));
      return Response.json({ok:true,platform,remoteBranch:'A1',orders});
    });
    await a.platform({platform,remoteBranch:'A1',key:'mock-branch-token',mappings:[{code:'pide',itemId:a.item}]});
    const route = '/sync/'+platform;
    await a.post(route,{},409);
    total = 10000;
    expect((await a.post(route,{})).body).toEqual({imported:1,duplicates:0});
    expect((await a.post(route,{})).body).toEqual({imported:0,duplicates:1});
    expect(transport).toHaveBeenCalledTimes(4);
  });
});
