import type { Tx } from '../db/prisma.service';
import { bridgeStatus } from './bridge-status';
import { DevicePairing, deviceDigest } from './device-pairing';
import type { PosBridgeRegistry } from './printing/bridge-registry';
import { parseLayer, terminalSettings } from './profiles.service';
import { mobileTipOptions } from './qr/mobile-tips';
import { effectiveSettings } from './settings';

describe('E15 · işletme ve cihaz sınırları', () => {
  it('yemek platformu izleme varsayılan olarak kapalıdır ve üst katmandan miras alınmaz', () => {
    const layer = { marketplaceWatch: true };
    expect(effectiveSettings({ business: layer, profile: layer })).toMatchObject({
      values: { marketplaceWatch: false }, source: { marketplaceWatch: 'default' },
    });
    expect(() => parseLayer(layer, 'business')).toThrow();
    expect(() => parseLayer(layer, 'profile')).toThrow();
    expect(() => parseLayer({ marketplaceWatch: 'true' }, 'terminal')).toThrow();
    expect(() => parseLayer({ mobileTips: true }, 'terminal')).toThrow();
    expect(effectiveSettings({ terminal: parseLayer(layer, 'terminal') })).toMatchObject({
      values: layer, source: { marketplaceWatch: 'terminal' },
    });
  });

  it.each(['CASHIER', 'ORDER', 'KDS', 'KIOSK', 'CUSTOMER_DISPLAY', 'PRINT_BRIDGE'])(
    'yemek izleme yalnız satış terminalinde etkinleşir · %s', async role => {
      const tx = {
        posSettings: { findUnique: async () => null },
        posTerminal: { findUniqueOrThrow: async () => ({ profile: { role }, branch: { businessId: 'b' }, settings: { marketplaceWatch: true } }) },
      } as unknown as Tx;
      const result = await terminalSettings(tx, 't');
      expect(result.settings.marketplaceWatch).toBe(['CASHIER', 'ORDER'].includes(role));
    });

  it('X-08/05,12 · varsayılanlar korunur, profil veya terminal işletmenin kararını değiştiremez', () => {
    expect(effectiveSettings({}).values).toMatchObject({ breakQr: true, mobileTips: false });
    const business = parseLayer({ breakQr: false, mobileTips: true }, 'business');
    expect(() => parseLayer(business)).toThrow();
    expect(() => parseLayer({ breakQr: 'hayır' }, 'business')).toThrow();
    expect(effectiveSettings({ business, profile: { breakQr: true }, terminal: { mobileTips: false } }))
      .toMatchObject({ values: business, source: { breakQr: 'business', mobileTips: 'business' } });
  });

  it('X-08/12 · sepet önerileri yalnız doğru hesaptan gelir ve yarım kuruş yukarı yuvarlanır', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce({ settings: { mobileTips: true, tipPresets: [10] } });
    const tx = { posSettings: { findFirst } } as unknown as Tx;
    const scope = { accountId: 'a', businessId: 'işletme' };
    expect(await mobileTipOptions(tx, scope, 1005)).toEqual({ tips: [{ percent: 10, amount: 101 }], tipOptions: { kind: 'PERCENT', options: [{ value: 10, amount: 101 }], default: null } });
    expect(findFirst).toHaveBeenCalledWith({ where: scope, select: { settings: true } });
    expect(await mobileTipOptions(tx, { ...scope, accountId: 'b' }, 1005)).toEqual({});
  });

  it('X-26/02 · iki köprüde de hesap ve şube denetlenir, altıncı saniyede sinyal biter', async () => {
    const scope = { accountId: 'a', branchId: 'şube', terminalId: 'kasa' };
    const findFirst = jest.fn().mockResolvedValue({ bridgeTerminalId: 'pos', printBridgeId: 'baskı' });
    const findPrinter = jest.fn().mockResolvedValue(null);
    const tx = { posTerminal: { findFirst }, posPrinter: { findFirst: findPrinter } } as unknown as Tx;
    const conn = { ...scope, streams: new Set(), lastSeenAt: 100 };
    const registry = { get: (id: string) => id === 'pos' ? { ...scope, streams: new Set([1]) } : conn } as unknown as PosBridgeRegistry;
    expect(await bridgeStatus(tx, registry, scope, 6099)).toBe(1);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { accountId: 'a', branchId: 'şube', id: 'kasa', revokedAt: null } }));
    expect(await bridgeStatus(tx, registry, scope, 6100)).toBe(0);
    expect(await bridgeStatus(tx, registry, { ...scope, accountId: 'b' }, 110)).toBe(0);
    expect(await bridgeStatus(tx, registry, { ...scope, branchId: 'başka' }, 110)).toBe(0);
    expect(findPrinter).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ accountId: 'a', branchId: 'şube', isDefault: true }) }));
    findPrinter.mockResolvedValue({ connection: 'CLOUD' });
    expect(await bridgeStatus(tx, registry, scope, 6100)).toBe(6000);
    findPrinter.mockResolvedValue({ connection: 'NETWORK', bridgeTerminalId: 'pos' });
    expect(await bridgeStatus(tx, registry, scope, 6100)).toBe(6000);
    findFirst.mockResolvedValue(null);
    expect(await bridgeStatus(tx, registry, scope, 110)).toBeNull();
  });

  it('A·P-97/05,10 · cihaz kodu tek kullanımlık, süresi beş dakika ve anahtardan ayrı', () => {
    const codes = new DevicePairing();
    const a = codes.start(0);
    expect(a.code).toMatch(/^\d{6}$/);
    expect(codes.take(a.code, 299999).digest).toBe(deviceDigest(a.proof));
    expect(() => codes.take(a.code, 299999)).toThrow();
    const b = codes.start(0);
    expect(() => codes.take(b.code, 300000)).toThrow();
  });
});
