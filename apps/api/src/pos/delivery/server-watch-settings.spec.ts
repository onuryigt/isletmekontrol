import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { Tx } from '../../db/prisma.service';
import { marketplaces } from './bridge';
import { PlatformDto } from './delivery.dto';
import { type Connection, type DeliveryDrivers, serverWatchEnabled } from './drivers';
import { change, defaults, settings, toggle, type Settings } from './settings';

jest.mock('../option-defs', () => ({ loadMenuDefs: async () => ({ items: new Map() }) }));

const scope = { accountId: 'a', branchId: 'b', businessId: 'f', timezone: 'Europe/Istanbul' };
const dto: PlatformDto = {
  platform: 'GETIR', enabled: true, remoteBranch: 'shop1', autoAccept: false,
  minutes: 10, alertMinutes: 10, commissionBp: 0, mappings: [],
};
const current: Connection = { ...dto, secret: 'sealed', driver: 'bridge', serverWatch: true };

function setup(platforms: Settings['platforms'] = {}, unresolved = false) {
  const stored = structuredClone({ ...defaults, platforms });
  const upsert = jest.fn(async ({ update }) => { Object.assign(stored, update.settings); });
  const query = jest.fn().mockResolvedValue(unresolved ? [{ pending: 1 }] : []);
  const tx = {
    $executeRaw: jest.fn(), $queryRaw: query,
    accountModule: { findMany: async () => ['SALES', 'POS', 'CHANNELS'].map(module => ({ module, enabled: true })) },
    account: { findUnique: async () => ({ status: 'ACTIVE', trialEndsAt: null }) }, subscription: { findUnique: async () => null },
    posDeliverySettings: { findFirst: async () => ({ settings: structuredClone(stored) }), upsert },
    posDelivery: { findFirst: async () => null },
    // Oran geçmişi olmayan hesap; bu testlerde komisyon değişmez.
    posChannelCommission: { findMany: async () => [] },
  } as unknown as Tx;
  const test = jest.fn().mockResolvedValue(true);
  const drivers = { provider: () => ({ test }) } as unknown as DeliveryDrivers;
  return { tx, drivers, stored, upsert, query, test };
}

describe('Sunucudan yemek siparişi takibi', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'test', DELIVERY_PLATFORM_DRIVER: 'bridge',
      DELIVERY_BRIDGE_ORIGIN: 'https://bridge.example', POS_SECRET_KEY: 'x'.repeat(32) });
  });
  afterEach(() => jest.restoreAllMocks());

  it('yalnız isteğe bağlı boole kabul eder ve eski bağlantıda kapalı başlar', async () => {
    for (const serverWatch of [undefined, true, false, 'true', 1, null]) {
      const result = validateSync(plainToInstance(PlatformDto, { ...dto, serverWatch }));
      expect(result.length === 0).toBe(serverWatch === undefined || typeof serverWatch === 'boolean');
    }
    const { tx } = setup({ GETIR: { ...current, serverWatch: undefined } });
    expect((await settings(tx, scope)).platforms.GETIR.serverWatch).toBe(false);
  });

  it.each(marketplaces)('%s yalnız sınanmış kanalda açılır ve diğer kanala yayılmaz', async platform => {
    const other = platform === 'GETIR' ? 'MIGROS' : 'GETIR';
    const { tx, drivers, stored, test } = setup({ [other]: { ...current, platform: other, serverWatch: false } });
    await change(tx, scope, { ...dto, platform, key: 'key', serverWatch: true }, drivers);
    expect(test).toHaveBeenCalledTimes(1);
    expect(serverWatchEnabled(stored.platforms[platform], platform)).toBe(true);
    expect(serverWatchEnabled(stored.platforms[platform], other)).toBe(false);
    expect(stored.platforms[other].serverWatch).toBe(false);
    await toggle(tx, scope, platform, false, drivers);
    expect(stored.platforms[platform]).toMatchObject({ enabled: false, serverWatch: false });
    await toggle(tx, scope, platform, true, drivers);
    expect(serverWatchEnabled(stored.platforms[platform], platform)).toBe(false);
  });

  it.each([
    ['fake', 'GETIR', true], ['bridge', 'MOBILE', true], ['bridge', 'HESAP_KURYE', true],
    ['bridge', 'GETIR', false],
  ] as const)('%s sürücüsü, %s, açık=%s için uygunsuz takibi reddeder', async (driver, platform, enabled) => {
    process.env.DELIVERY_PLATFORM_DRIVER = driver;
    const { tx, drivers, upsert, test } = setup();
    expect(serverWatchEnabled({ ...current, platform, enabled }, platform)).toBe(false);
    await expect(change(tx, scope, { ...dto, platform, enabled, key: 'key', serverWatch: true }, drivers))
      .rejects.toThrow(BadRequestException);
    expect(test).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('sağlık sınaması başarısızsa takip ayarını kaydetmez', async () => {
    const { tx, drivers, upsert, test } = setup();
    test.mockResolvedValue(false);
    await expect(change(tx, scope, { ...dto, key: 'key', serverWatch: true }, drivers)).rejects.toThrow(BadRequestException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each(['mağaza', 'sürücü'])('bekleyen kayıtta %s değişimini engeller, kapatmayı engellemez', async kind => {
    const { tx, drivers, upsert, query, stored } = setup({ GETIR: current }, true);
    if (kind === 'sürücü') process.env.DELIVERY_PLATFORM_DRIVER = 'fake';
    const remoteBranch = kind === 'mağaza' ? 'shop2' : 'shop1';
    await expect(change(tx, scope, { ...dto, remoteBranch, key: 'key' }, drivers)).rejects.toThrow(ConflictException);
    expect(query).toHaveBeenCalledWith(expect.anything(), 'a', 'b', 'GETIR', 'shop1');
    expect(upsert).not.toHaveBeenCalled();
    await toggle(tx, scope, 'GETIR', false, drivers);
    expect(stored.platforms.GETIR.serverWatch).toBe(false);
  });
});
