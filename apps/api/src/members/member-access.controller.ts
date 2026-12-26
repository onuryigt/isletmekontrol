/** Yönettiği kişinin hesaba girişini yönetme: açık oturumlar. */
import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, RequirePermission } from '../common/decorators';
import { MemberSessionsService } from './member-sessions.service';

const Id = (name = 'id') => Param(name, ParseUUIDPipe);

@Controller('members/:id')
@RequirePermission('MEMBER_MANAGE')
export class MemberAccessController {
  constructor(private readonly sessions: MemberSessionsService) {}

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
}
