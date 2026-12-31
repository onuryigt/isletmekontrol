import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { TrackDto } from '../pos/delivery/delivery.dto';
import { PosAuthService } from '../pos/pos-auth.service';
import { requireVersion } from '../pos/remote-policy';
import { AppDeliveryCheckDto, PickupOrderDto, PickupQuoteDto, PosGiftCodeDto } from './mobile-app.dto';
import { MobilePosService } from './mobile-pos.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Uygulamadan gel-al ve eve servis: menü, fiyat, sipariş ve izleme (üye oturumu). İstemci QR menü bileşenini kullanır. */
@Controller('mobile-app/pickup')
@Public()
@RateLimit({ name: 'musteri-uygulamasi-gelal', limit: 120, windowSec: 60, by: ['ip'] })
export class MobilePickupController {
  constructor(private readonly pos: MobilePosService) {}

  @Get(':branchId')
  menu(@Headers('x-member-session') session: string, @Id('branchId') branchId: string, @Query('delivery') delivery?: string) {
    return this.pos.pickupMenu(session, branchId, delivery === '1');
  }

  /** Eve servis: üyenin telefonu, kayıtlı adresleri ve teslimat yapılan mahalleler. */
  @Get(':branchId/delivery')
  deliveryForm(@Headers('x-member-session') session: string, @Id('branchId') branchId: string) {
    return this.pos.deliveryForm(session, branchId);
  }

  /** Adresin teslimat ücreti ve en az sepeti; hiçbir şey kaydetmez. */
  @Post(':branchId/delivery')
  @HttpCode(200)
  deliveryCheck(@Headers('x-member-session') session: string, @Id('branchId') branchId: string, @Body() dto: AppDeliveryCheckDto) {
    return this.pos.deliveryCheck(session, branchId, dto.delivery);
  }

  @Post(':branchId/quote')
  @HttpCode(200)
  quote(@Headers('x-member-session') session: string, @Id('branchId') branchId: string, @Body() dto: PickupQuoteDto) {
    return this.pos.pickupQuote(session, branchId, dto);
  }

  @Post(':branchId/order')
  @RateLimit({ name: 'musteri-uygulamasi-gelal-siparis', limit: 20, windowSec: 600, by: ['ip'] })
  order(@Headers('x-member-session') session: string, @Id('branchId') branchId: string, @Body() dto: PickupOrderDto) {
    return this.pos.pickupOrder(session, branchId, dto);
  }

  @Post('track')
  @HttpCode(200)
  track(@Headers('x-member-session') session: string, @Body() dto: TrackDto) {
    return this.pos.pickupTrack(session, dto.id);
  }
}

/** Satış ekranı: adisyon menüsünden uygulama hediyesi teslim kodu (kasiyerin kendi yetkisiyle). */
@Controller('pos')
@Public()
export class MobilePosGiftController {
  constructor(private readonly pos: MobilePosService, private readonly auth: PosAuthService) {}

  @Post('tickets/:id/mobile-gift')
  @HttpCode(200)
  @RateLimit({ name: 'pos-uygulama-hediye', limit: 30, windowSec: 60, by: ['ip'] })
  async gift(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-pos-session') session: string | undefined,
    @Id() id: string,
    @Body() dto: PosGiftCodeDto,
    @Headers('x-pos-version') version?: string,
  ) {
    const ctx = await this.auth.staff(authorization, session, { write: true });
    requireVersion(version);
    return this.pos.redeemAtPos(ctx, id, dto.code, !!dto.clientRequestId);
  }
}
