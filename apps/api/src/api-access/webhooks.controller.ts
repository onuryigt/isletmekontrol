import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { CreateWebhookDto, RotateWebhookSecretDto, UpdateWebhookDto, WebhookDeliveriesQueryDto } from './webhooks.dto';
import { WebhooksService } from './webhooks.service';

/** Ayarlar > Veri API'si: dış sisteme olay bildirimi (docs/sozlesme/dis-olay-bildirimi.md). */
@Controller('api-access/webhooks')
@RequirePermission('API_MANAGE')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.webhooks.list(access);
  }

  /** İmza anahtarı yalnızca bu yanıtta (ve yenilemede) görünür. */
  @Post()
  @Header('Cache-Control', 'no-store')
  create(@CurrentAccess() access: Access, @Body() dto: CreateWebhookDto) {
    return this.webhooks.create(access, dto);
  }

  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWebhookDto) {
    return this.webhooks.update(access, id, dto);
  }

  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.remove(access, id);
  }

  @Post(':id/secret')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  rotateSecret(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RotateWebhookSecretDto) {
    return this.webhooks.rotateSecret(access, id, dto);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RateLimit({ name: 'webhook-test', by: ['user'], limit: 10, windowSec: 60 })
  test(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.test(access, id);
  }

  @Get(':id/deliveries')
  deliveries(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: WebhookDeliveriesQueryDto) {
    return this.webhooks.deliveries(access, id, q);
  }

  @Get(':id/deliveries/:deliveryId')
  delivery(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Param('deliveryId', ParseUUIDPipe) deliveryId: string) {
    return this.webhooks.delivery(access, id, deliveryId);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @HttpCode(200)
  retry(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Param('deliveryId', ParseUUIDPipe) deliveryId: string) {
    return this.webhooks.retry(access, id, deliveryId);
  }

  /** Sonuçsuz kalan bütün gönderimleri yeniden sıraya alır (alıcı uzun süre kapalı kaldıysa). */
  @Post(':id/retry-failed')
  @HttpCode(200)
  retryFailed(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.retry(access, id);
  }
}
