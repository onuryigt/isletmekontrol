import { ServiceUnavailableException } from '@nestjs/common';

import type { PrismaService } from '../db/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('canlılık veritabanına bakmaz', () => {
    const prisma = { ping: jest.fn() } as unknown as PrismaService;
    expect(new HealthController(prisma).live()).toEqual({ status: 'ok' });
    expect(prisma.ping).not.toHaveBeenCalled();
  });

  it('veritabanı cevap verirse hazır', async () => {
    const prisma = { ping: jest.fn().mockResolvedValue(undefined) } as unknown as PrismaService;
    await expect(new HealthController(prisma).ready()).resolves.toEqual({ status: 'ok', database: 'ok' });
  });

  it('veritabanına ulaşılamazsa 503 verir, hata ayrıntısını sızdırmaz', async () => {
    const prisma = { ping: jest.fn().mockRejectedValue(new Error('parola yanlış: gizli')) } as unknown as PrismaService;
    const err = await new HealthController(prisma).ready().catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify(err.getResponse())).not.toContain('gizli');
  });
});
