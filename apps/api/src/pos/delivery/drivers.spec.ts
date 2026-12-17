import 'reflect-metadata';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { PROVIDERS } from './delivery.dto';
import { Connection, connectionId, DeliveryDrivers } from './drivers';

const scope = { accountId: 'hesap', branchId: 'sube' };
function connection(platform: string, key = 'deneme'): Connection {
  return {
    platform, remoteBranch: 'ornek', enabled: true, autoAccept: false, minutes: 10,
    alertMinutes: 15, commissionBp: 0, mappings: [],
    secret: sealConnectionSecret(connectionId(scope, platform), key),
  };
}

describe('Paket sağlayıcısı ve kurye bağlantıları', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env, POS_SECRET_KEY: 'x'.repeat(32), NODE_ENV: 'test', DELIVERY_PLATFORM_DRIVER: 'fake',
    });
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each(PROVIDERS)('%s deneme anahtarını yalnız eşlenen şubede kullanır', async platform => {
    const drivers = new DeliveryDrivers();
    const cfg = connection(platform);
    expect(await drivers.provider(scope, cfg).test()).toBe(true);
    expect(await drivers.provider(scope, connection(platform, '  ')).test()).toBe(false);
    expect(() => drivers.provider({ ...scope, branchId: 'baska' }, cfg)).toThrow();
  });

  it.each(PROVIDERS)('%s üretimde deneme bağlantısını reddeder', platform => {
    process.env.NODE_ENV = 'production';
    const drivers = new DeliveryDrivers();
    const cfg = connection(platform);
    expect(() => drivers.provider(scope, cfg)).toThrow(/sürücüsü/);
    delete process.env.DELIVERY_PLATFORM_DRIVER;
    expect(() => drivers.provider(scope, cfg)).toThrow(/sürücüsü/);
  });

  it('kurulu olmayan sürücüde deneme onayı ya da fişi oluşturmaz', async () => {
    process.env.DELIVERY_PLATFORM_DRIVER = 'unknown';
    const drivers = new DeliveryDrivers();
    expect(() => drivers.provider(scope, connection('GETIR'))).toThrow(/sürücüsü/);
    expect(await drivers.fiscal.issue('1', [{ taxRateBp: 1000, total: 100 }])).toBe(false);
    expect(drivers.receipts.size).toBe(0);
  });
});
