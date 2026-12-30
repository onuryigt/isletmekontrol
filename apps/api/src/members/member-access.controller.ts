/** Yönettiği kişinin hesaba girişini yönetme: açık oturumlar, telefona bağlama, gözünden görme. */
import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';

import { Access } from '../access/access';
import type { UsedSession } from '../account/member-session-gate';
import { AllowWhenReadOnly, CurrentAccess, CurrentSession, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { MemberSessionsService } from './member-sessions.service';
import { MemberViewService } from './member-view.service';
import { PhoneLinkService } from './phone-link.service';

const Id = (name = 'id') => Param(name, ParseUUIDPipe);

class AppAccessDto {
  @IsBoolean()
  allowed!: boolean;
}

@Controller('members/:id')
@RequirePermission('MEMBER_MANAGE')
export class MemberAccessController {
  constructor(
    private readonly sessions: MemberSessionsService,
    private readonly links: PhoneLinkService,
    private readonly views: MemberViewService,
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

  /** Kişinin yalnız telefon uygulamasından girişini durdurur ya da yeniden açar. */
  @AllowWhenReadOnly()
  @Put('app-access')
  appAccess(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AppAccessDto) {
    return this.sessions.setAppAccess(access, id, dto.allowed);
  }

  /** Kişinin panelini kısa süre, salt okunur açar. Jeton yalnız bu yanıttadır. */
  @Header('Cache-Control', 'no-store')
  @RateLimit(...LIMITS.memberView)
  @Post('view')
  startView(@CurrentAccess() access: Access, @CurrentSession() session: UsedSession | undefined, @Id() id: string) {
    return this.views.start(access, session, id);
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
