import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ApiKeysQueryDto, ApiRequestsQueryDto, ApiUsageQueryDto, ApiWritesQueryDto, CreateApiKeyDto, RotateApiKeyDto, UpdateApiKeyDto } from './api-access.dto';
import { API_RATE_LIMITER } from './api-key.guard';
import type { RateLimiter } from '../common/rate-limit';
import { ApiAccessService } from './api-access.service';

/** Ayarlar > Veri API'si (52. aşama): anahtarlar, kullanım, istek ve yazma kayıtları. */
@Controller('api-access')
@RequirePermission('API_MANAGE')
export class ApiAccessController {
  constructor(private readonly api: ApiAccessService, @Inject(API_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  @Get('keys')
  async list(@CurrentAccess() access: Access, @Query() q: ApiKeysQueryDto) {
    const data = await this.api.list(access, q);
    const limit = data.limits.perMinute;
    return {
      ...data,
      keys: data.keys.map((k) => ({
        ...k,
        remainingRequests: k.status !== 'ACTIVE' ? 0 : limit ? this.limiter.remaining?.('api-key:' + k.id, limit) : null,
      })),
    };
  }

  /** Anahtar yalnızca bu yanıtta görünür; veritabanında özeti durur. */
  @Post('keys')
  @Header('Cache-Control', 'no-store')
  create(@CurrentAccess() access: Access, @Body() dto: CreateApiKeyDto) {
    return this.api.create(access, dto);
  }

  @Post('keys/archive-revoked')
  @HttpCode(200)
  archiveRevoked(@CurrentAccess() access: Access) {
    return this.api.archiveRevoked(access);
  }

  @Patch('keys/:id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateApiKeyDto) {
    return this.api.update(access, id, dto);
  }

  @Post('keys/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.api.revoke(access, id);
  }

  /** Yeni anahtar yalnızca bu yanıtta görünür. */
  @Post('keys/:id/rotate')
  @Header('Cache-Control', 'no-store')
  rotate(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RotateApiKeyDto) {
    return this.api.rotate(access, id, dto);
  }

  @Post('keys/:id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.api.restore(access, id);
  }

  @Get('usage')
  usage(@CurrentAccess() access: Access, @Query() q: ApiUsageQueryDto) {
    return this.api.usage(access, q);
  }

  @Get('requests')
  requests(@CurrentAccess() access: Access, @Query() q: ApiRequestsQueryDto) {
    return this.api.requests(access, q);
  }

  @Get('writes')
  writes(@CurrentAccess() access: Access, @Query() q: ApiWritesQueryDto) {
    return this.api.writes(access, q);
  }
}
