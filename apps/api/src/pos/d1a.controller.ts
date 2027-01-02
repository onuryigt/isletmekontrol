/**
 * D1a: satış ekranı geriye dönük düzeltmelerinin uçları (docs/pos-kardo-cizelge.md §2.1, §6.4).
 *
 * Terminal (kişi oturumu yok; cihaz anahtarı + personel oturumu):
 *  - DELETE /pos/session          personel oturumunu sunucuda bitirir (Kilitle, hareketsizlik)
 *  - POST   /pos/session/pin      ad seçmeden PIN'le giriş
 *  - GET    /pos/receipts         önceki (kapanmış) adisyonlar, sayfalı ve süzgeçli
 *  - GET    /pos/receipts/match   iade edilecek ürünlerin satıldığı adisyonlar
 *  - GET    /pos/receipts/:id     önceki adisyonun detayı
 *  - PUT    /pos/daily-limits/:itemId  haftanın günlerine göre şube satış sınırı
 * Panel:
 *  - PUT    /pos/payment-methods/order  ödeme yöntemlerinin sırası
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PaymentMethodOrderDto, PosPaymentMethodsService } from './payment-methods.service';
import { PosAuthService } from './pos-auth.service';
import { PosDailyLimitsService } from './daily-limits.service';
import { DailyLimitDto, DirectPinLoginDto, ReceiptMatchQueryDto, ReceiptQueryDto } from './pos-d1a.dto';
import { PosReceiptsService } from './receipts.service';
import { PosStaffService } from './staff.service';

@Controller('pos')
@Public()
export class PosD1aTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly staff: PosStaffService,
    private readonly receipts: PosReceiptsService,
    private readonly limits: PosDailyLimitsService,
  ) {}

  /** Oturumu bitirir; aynı jetonla tekrar çağrılabilir (çevrimdışı kilitten sonra kuyruktan). */
  @Delete('session')
  @HttpCode(200)
  endSession(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    return this.auth.endSession(authorization, session);
  }

  @Post('session/pin')
  @HttpCode(200)
  @RateLimit({ name: 'pos-pin', limit: 120, windowSec: 15 * 60, by: ['ip'] })
  async directLogin(@Headers('authorization') authorization: string | undefined, @Body() dto: DirectPinLoginDto) {
    const ctx = await this.auth.terminal(authorization);
    return this.staff.loginByPin(ctx, dto.pin);
  }

  @Put('daily-limits/:itemId')
  async setLimit(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Param('itemId', new ParseUUIDPipe()) itemId: string, @Body() dto: DailyLimitDto) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    return this.limits.save(ctx, itemId, dto.limits);
  }

  @Get('receipts')
  async list(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: ReceiptQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.receipts.list(ctx, q);
  }

  /** Fişsiz iadeden önce asıl adisyonu bulur (yazmaz). */
  @Get('receipts/match')
  async match(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: ReceiptMatchQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.receipts.match(ctx, q.items);
  }

  @Get('receipts/:id')
  async detail(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Param('id', new ParseUUIDPipe()) id: string) {
    const ctx = await this.auth.staff(authorization, session);
    return this.receipts.detail(ctx, id);
  }
}

@Controller('pos')
export class PosD1aAdminController {
  constructor(private readonly methods: PosPaymentMethodsService) {}

  @Put('payment-methods/order')
  @RequirePermission('POS_MANAGE')
  reorderPaymentMethods(@CurrentAccess() access: Access, @Body() dto: PaymentMethodOrderDto) {
    return this.methods.reorder(access, dto);
  }
}
