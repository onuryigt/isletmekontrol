import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission, RequireVerifiedEmail } from '../common/decorators';
import { CreateInvitationDto, UpdateMemberDto } from './dto';
import { MembersService } from './members.service';

@Controller()
export class MembersController {
  constructor(private readonly service: MembersService) {}

  @RequirePermission('MEMBER_VIEW')
  @Get('members')
  list(@CurrentAccess() access: Access) {
    return this.service.list(access);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Patch('members/:id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMemberDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Delete('members/:id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(access, id);
  }

  @RequirePermission('MEMBER_MANAGE')
  @RequireVerifiedEmail()
  @Post('invitations')
  invite(@CurrentAccess() access: Access, @Body() dto: CreateInvitationDto) {
    return this.service.invite(access, dto);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Get('invitations')
  listInvitations(@CurrentAccess() access: Access) {
    return this.service.listInvitations(access);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Delete('invitations/:id')
  revoke(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.revokeInvitation(access, id);
  }
}
