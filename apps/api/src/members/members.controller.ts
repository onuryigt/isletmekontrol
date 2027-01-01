import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission, RequireVerifiedEmail } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { BulkMembersDto, CreateInvitationDto, CreateTillStaffDto, MemberMonthQueryDto, UpdateMemberDto } from './dto';
import { IdleAccessService } from './idle-access.service';
import { MemberProfileService } from './member-profile.service';
import { MembersBulkService } from './members-bulk.service';
import { MembersService } from './members.service';
import { TillStaffService } from './till-staff.service';

@Controller()
export class MembersController {
  constructor(
    private readonly service: MembersService,
    private readonly profiles: MemberProfileService,
    private readonly till: TillStaffService,
    private readonly bulk: MembersBulkService,
    private readonly idle: IdleAccessService,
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

  // Kasa personeli uçları MEMBER_MANAGE de ister; servis şube şube denetler.

  @RequirePermission('POS_MANAGE')
  @Get('members/till/options')
  tillOptions(@CurrentAccess() access: Access) {
    return this.till.options(access);
  }

  /** E-postasız kasa personeli ekler; sistemin ürettiği PIN yalnız bu yanıtta döner. */
  @RequirePermission('POS_MANAGE')
  @RateLimit(...LIMITS.tillStaffCreate)
  @Header('Cache-Control', 'no-store')
  @Post('members/till')
  createTill(@CurrentAccess() access: Access, @Body() dto: CreateTillStaffDto) {
    return this.till.create(access, dto);
  }

  /** Erişimi açık olduğu hâlde uzun süredir kullanmayan kişiler. */
  @RequirePermission('MEMBER_MANAGE')
  @Get('members/idle')
  idleMembers(@CurrentAccess() access: Access) {
    return this.idle.list(access);
  }

  @RequirePermission('MEMBER_MANAGE')
  @HttpCode(200)
  @Post('members/:id/idle/keep')
  keepIdle(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.idle.keep(access, id);
  }

  /** Personel kartı: kişinin seçilen aydaki mesaisi, izinleri, ücreti, satışı ve görevleri. */
  @RequirePermission('MEMBER_VIEW')
  @Get('members/:id/profile')
  profile(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: MemberMonthQueryDto) {
    return this.profiles.profile(access, id, q);
  }

  /** Seçilen kişilere rol verir ya da onları pasife alır; yapılamayan kişi nedeniyle birlikte atlanır. */
  @RequirePermission('MEMBER_MANAGE')
  @HttpCode(200)
  @Post('members/bulk')
  bulkUpdate(@CurrentAccess() access: Access, @Body() dto: BulkMembersDto) {
    return this.bulk.run(access, dto);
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
