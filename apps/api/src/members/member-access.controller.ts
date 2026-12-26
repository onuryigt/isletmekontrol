/** Yönettiği kişinin hesaba girişini yönetme: açık oturumlar ve telefona bağlama. */
import { Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { MemberSessionsService } from './member-sessions.service';
import { PhoneLinkService } from './phone-link.service';

const Id = (name = 'id') => Param(name, ParseUUIDPipe);

@Controller('members/:id')
@RequirePermission('MEMBER_MANAGE')
export class MemberAccessController {
  constructor(
    private readonly sessions: MemberSessionsService,
    private readonly links: PhoneLinkService,
  ) {}

  @Get('sessions')
  list(@CurrentAccess() access: Access, @Id() id: string) {
    return this.sessions.list(access, id);
  }

  // Oturum kapatmak güvenlik işidir: salt okunur hesapta da açıktır.
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('sessions/close-all')
  closeAll(@CurrentAccess() access: Access, @Id() id: string) {
    return this.sessions.closeAll(access, id);
  }

  @AllowWhenReadOnly()
  @Delete('sessions/:sessionId')
  close(@CurrentAccess() access: Access, @Id() id: string, @Id('sessionId') sessionId: string) {
    return this.sessions.close(access, id, sessionId);
  }

  @Get('phone-link')
  phoneLink(@CurrentAccess() access: Access, @Id() id: string) {
    return this.links.status(access, id);
  }

  /** Bağlantı yalnız bu yanıtta görünür; kişinin önceki bağlantısı geçersiz olur. */
  @Header('Cache-Control', 'no-store')
  @RateLimit(...LIMITS.phoneLinkCreate)
  @Post('phone-link')
  createPhoneLink(@CurrentAccess() access: Access, @Id() id: string) {
    return this.links.create(access, id);
  }

  @AllowWhenReadOnly()
  @Delete('phone-link')
  cancelPhoneLink(@CurrentAccess() access: Access, @Id() id: string) {
    return this.links.cancel(access, id);
  }
}
