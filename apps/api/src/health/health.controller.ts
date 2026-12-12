import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';

import { Public } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';

/**
 * Sağlık kontrolü (Docker, ters vekil ve dış izleme için). Giriş istemez,
 * kişisel veri döndürmez.
 *
 * - `GET /health`: süreç ayakta mı (veritabanına bakmaz).
 * - `GET /health/ready`: veritabanına bağlanıp sorgu çalıştırabiliyor mu.
 *   Bağlanamıyorsa 503.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.prisma.ping();
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: 'unreachable' });
    }
    return { status: 'ok', database: 'ok' };
  }
}
