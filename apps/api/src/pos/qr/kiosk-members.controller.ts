import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Public } from '../../common/decorators';
import { RateLimit } from '../../common/rate-limit';
import { PosAuthService } from '../pos-auth.service';
import { KioskCardDto } from './kiosk-members.dto';
import { KioskMembersService } from './kiosk-members.service';

/** Kioskta üye girişi. Kimlik cihaz anahtarıdır; asıl deneme sınırları kiosk ve numara başına kayıttadır. */
@Controller('pos/qr/kiosk/member')
@Public()
@RateLimit({ name: 'pos-kiosk-uye', limit: 60, windowSec: 60, by: ['ip'] })
export class KioskMembersController {
  constructor(private readonly members: KioskMembersService, private readonly auth: PosAuthService) {}

  @Post('card')
  @HttpCode(200)
  async card(@Headers('authorization') auth: string, @Body() dto: KioskCardDto) {
    return this.members.card(await this.auth.terminal(auth, { write: true }), dto);
  }
}
