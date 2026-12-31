import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { RateLimit } from '../../common/rate-limit';
import { Public } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { BillDto, FeedbackDto, TrackDto, CallDto, RequestDto, VisitDto } from '../delivery/delivery.dto';
import { QrService } from './qr.service';

@Controller('pos/qr')
@Public()
@RateLimit({ name: 'pos-qr', limit: 240, windowSec: 60, by: ['ip'] })
export class QrController {
  constructor(private qr: QrService, private auth: PosAuthService) { }
  @Get('kiosk')
  async kiosk(@Headers('authorization') auth: string) {
    return this.qr.menu('', await this.auth.terminal(auth, { write: true }));
  }
  @Post('kiosk/order')
  async kioskOrder(@Headers('authorization') auth: string, @Body() dto: RequestDto) {
    return this.qr.submit('', dto, false, await this.auth.terminal(auth, { write: true }));
  }
  @Post('kiosk/quote')
  async kioskQuote(@Headers('authorization') auth: string, @Body() dto: RequestDto) {
    return this.qr.submit('', dto, true, await this.auth.terminal(auth, { write: true }));
  }
  @Post('kiosk/track')
  async kioskTrack(@Headers('authorization') auth: string, @Body() dto: TrackDto) {
    return this.qr.track('', dto, await this.auth.terminal(auth));
  }
  @Post('receipt-status')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RateLimit({ name: 'pos-receipt-status', limit: 240, windowSec: 60, by: ['ip'] })
  receiptStatus(@Body('token') token: unknown) { return this.qr.receiptStatus(token); }
  @Post('receipt')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RateLimit({ name: 'pos-digital-receipt', limit: 60, windowSec: 60, by: ['ip'] })
  digitalReceipt(@Body('token') token: unknown) { return this.qr.digitalReceipt(token); }
  @Post('track')
  track(@Headers('x-menu-token') token: string, @Body() dto: TrackDto) { return this.qr.track(token, dto); }
  @Post('feedback')
  feedback(@Headers('x-menu-token') token: string, @Body() dto: FeedbackDto) { return this.qr.feedback(token, dto); }
  // qr2: etkin özel geri bildirim formu.
  @Get('feedback-form')
  @Header('Cache-Control', 'private, no-store')
  feedbackForm(@Headers('x-menu-token') token: string) { return this.qr.feedbackForm(token); }
  @Post('quote')
  quote(@Headers('x-menu-token') token: string, @Body() dto: RequestDto) { return this.qr.submit(token, dto, true); }
  @Get()
  menu(@Headers('x-menu-token') token: string) { return this.qr.menu(token); }
  /** qr2: özel menü adresi (yalnız görüntüleme; sipariş masadaki kodla). */
  @Get('m/:slug')
  @RateLimit({ name: 'pos-qr-slug', limit: 120, windowSec: 60, by: ['ip'] })
  slug(@Param('slug') slug: string) { return this.qr.slugMenu(slug); }
  @Post('visit')
  visit(@Headers('x-menu-token') token: string, @Body() dto: VisitDto) { return this.qr.guest(token, 'visit', dto); }
  @Post('order')
  order(@Headers('x-menu-token') token: string, @Body() dto: RequestDto) { return this.qr.submit(token, dto, false); }
  /** Yalnız `showBill` açıkken: masadaki adisyonun ürünleri, ödeneni ve kalanı. */
  @Post('bill')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  bill(@Headers('x-menu-token') token: string, @Body() dto: BillDto) { return this.qr.bill(token, dto); }
  @Post('call')
  call(@Headers('x-menu-token') token: string, @Body() dto: CallDto) { return this.qr.guest(token, 'call', dto); }
  /** Misafirin çağrısı görüldü mü. */
  @Post('call-state')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  callState(@Headers('x-menu-token') token: string, @Body() dto: TrackDto) { return this.qr.callState(token, dto.id); }
}
