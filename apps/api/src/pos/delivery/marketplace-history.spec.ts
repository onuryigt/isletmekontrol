import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import { compareHistory, historyWindow, prepareHistory } from './marketplace-history';

const now = new Date('2026-12-31T21:15:00Z');
const zone = 'Europe/Istanbul';

describe('Kanal raporu için şube takvim günü', () => {
  it('cihazın UTC tarihinin ertesi günü şubede başlamış olabilir', () => {
    const window = historyWindow('2027-01-01', zone, now);
    expect(window.from.toISOString()).toBe('2026-12-31T21:00:00.000Z');
    expect(window.until.toISOString()).toBe('2027-01-01T21:00:00.000Z');
  });
  it.each(['2027-01-02', '2026-02-29', '2026-04-31', '2026-00-04', '2026-02', 'bad'])('geçersiz veya ileri gün %s', day => {
    expect(() => historyWindow(day, zone, now)).toThrow(BadRequestException);
  });
  it.each([['2026-03-29', 23], ['2026-10-25', 25]] as const)('saat değişimi %s', (day, hours) => {
    const window = historyWindow(day, 'Europe/Berlin', now);
    expect(+window.until - +window.from).toBe(hours * 3600000);
  });
});

describe('Test köprüsü geçmişi', () => {
  const original = process.env;
  const scope = { accountId: 'a', branchId: 'b', businessId: 'c', timezone: zone };
  const dto = { remoteBranch: 'K', day: '2025-05-01' };
  const channel = { platform: 'GETIR', driver: 'bridge', secret: 'test', enabled: true, remoteBranch: 'K' };
  const fixture = (config = channel) => ({
    posDeliverySettings: { findFirst: async () => ({ settings: { branch: {}, platforms: { GETIR: { ...config } } } }) },
    $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]),
  }) as unknown as Tx;
  beforeEach(() => { process.env = { ...original, DELIVERY_PLATFORM_DRIVER: 'bridge' }; });
  afterEach(() => { process.env = original; });

  it('sorgu sürerken değişen mağazanın veya saat diliminin eski sonuçlarını kullanmaz', async () => {
    const request = await prepareHistory(fixture(), scope, 'GETIR', dto);
    for (const [tx, current] of [[fixture({ ...channel, secret: 'new' }), scope],
      [fixture(), { ...scope, timezone: 'Europe/Berlin' }]] as const) {
      await expect(compareHistory(tx, current, dto, request, [])).rejects.toThrow(ConflictException);
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    }
  });
  it('kapalı veya yerel deneme kanalını sorgulamaz', async () => {
    await expect(prepareHistory(fixture({ ...channel, enabled: false }), scope, 'GETIR', dto)).rejects.toThrow(ConflictException);
    process.env.DELIVERY_PLATFORM_DRIVER = 'fake';
    await expect(prepareHistory(fixture(), scope, 'GETIR', dto)).rejects.toThrow(ConflictException);
  });
  it('500 üstü yerel fark için kesilmiş liste döndürmez', async () => {
    const tx = fixture();
    (tx.$queryRaw as jest.Mock).mockResolvedValueOnce(Array(501).fill({ id: 'id' }));
    const request = await prepareHistory(tx, scope, 'GETIR', dto);
    await expect(compareHistory(tx, scope, dto, request, [])).rejects.toThrow(ConflictException);
  });
});
