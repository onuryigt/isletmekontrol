import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission, RequireVerifiedEmail } from '../common/decorators';
import { CreateInvitationDto, MemberMonthQueryDto, UpdateMemberDto } from './dto';
import { MemberProfileService } from './member-profile.service';
import { MembersService } from './members.service';

@Controller()
export class MembersController {
  constructor(
    private readonly service: MembersService,
    private readonly profiles: MemberProfileService,
  ) {}

  @RequirePermission('MEMBER_VIEW')
  @Get('members')
  list(@CurrentAccess() access: Access) {
    return this.service.list(access);
  }

  /** Kişi listesi için şu anki durum ve ayın saatleri (mesaisi görülebilen kişiler). */
  @RequirePermission('MEMBER_VIEW')
  @Get('members/overview')
  overview(@CurrentAccess() access: Access, @Query() q: MemberMonthQueryDto) {
    return this.profiles.overview(access, q);
  }

  /** Personel kartı: kişinin seçilen aydaki mesaisi, izinleri, ücreti, satışı ve görevleri. */
  @RequirePermission('MEMBER_VIEW')
  @Get('members/:id/profile')
  profile(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: MemberMonthQueryDto) {
    return this.profiles.profile(access, id, q);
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

  /** Bekleyen ya da süresi dolmuş daveti yeni bağlantıyla yeniden gönderir. */
  @RequirePermission('MEMBER_MANAGE')
  @RequireVerifiedEmail()
  @Post('invitations/:id/resend')
  resend(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resendInvitation(access, id);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Delete('invitations/:id')
  revoke(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.revokeInvitation(access, id);
  }
}
