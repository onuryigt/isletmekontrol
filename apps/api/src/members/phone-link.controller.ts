/** Çalışanın telefonunda açtığı bağlantı: oturum yoktur, bağlantının kendisi tanıtır. */
import { Body, Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { PhoneLinkLoginDto, PhoneLinkSetupDto, PhoneLinkTokenDto } from './phone-link.dto';
import { PhoneLinkService } from './phone-link.service';

@Public()
@Controller('auth/phone-link')
export class PhoneLinkController {
  constructor(private readonly links: PhoneLinkService) {}

  @HttpCode(200)
  @RateLimit(...LIMITS.invitationPreview)
  @Post('preview')
  preview(@Body() dto: PhoneLinkTokenDto) {
    return this.links.preview(dto.token);
  }

  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit(...LIMITS.phoneLinkUse)
  @Post('login')
  login(@Body() dto: PhoneLinkLoginDto) {
    return this.links.login(dto);
  }

  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit(...LIMITS.phoneLinkUse)
  @Post('setup')
  setup(@Body() dto: PhoneLinkSetupDto, @Req() req: Request) {
    return this.links.setup(dto, req.ip);
  }
}
