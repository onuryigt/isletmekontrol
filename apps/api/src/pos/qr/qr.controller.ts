import { Body, Controller, Get, Headers, Post } from '@nestjs/common';
import { RateLimit } from '../../common/rate-limit';
import { Public } from '../../common/decorators';
import { CallDto, RequestDto, VisitDto } from '../delivery/delivery.dto';
import { QrService } from './qr.service';

@Controller('pos/qr')
@Public()
@RateLimit({ name: 'pos-qr', limit: 240, windowSec: 60, by: ['ip'] })
export class QrController {
  constructor(private qr: QrService) { }
  @Get()
  menu(@Headers('x-menu-token') token: string) { return this.qr.menu(token); }
  @Post('visit')
  visit(@Headers('x-menu-token') token: string, @Body() dto: VisitDto) { return this.qr.guest(token, 'visit', dto); }
  @Post('order')
  order(@Headers('x-menu-token') token: string, @Body() dto: RequestDto) { return this.qr.guest(token, 'order', dto); }
  @Post('call')
  call(@Headers('x-menu-token') token: string, @Body() dto: CallDto) { return this.qr.guest(token, 'call', dto); }
}
