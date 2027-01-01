import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import {
  ActivityQueryDto,
  AdjustDto,
  CreateMemberDto,
  EarnDto,
  LoyaltyBusinessQueryDto,
  MemberQueryDto,
  MemberReportExportDto,
  MemberReportQueryDto,
  MemberSeriesQueryDto,
  MoveBranchProgramDto,
  RedeemDto,
  ReportQueryDto,
  SaveBranchProgramDto,
  SaveProgramDto,
  SaveTiersDto,
  SendCodeDto,
  TiersQueryDto,
  TransactionQueryDto,
  UpdateMemberDto,
} from './loyalty.dto';
import { BranchProgramService } from './branch-program.service';
import { LoyaltyService } from './loyalty.service';
import { MemberActivityService } from './member-activity.service';
import { MemberReportService } from './member-report.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Sadakat (55. aşama, LOYALTY modülü). Tutarlar kuruştur; damga programında
 * bakiye damga sayısıdır. İzin denetimi serviste yapılır; modül kapalıysa
 * 403 MODULE_DISABLED döner.
 */
@Controller('loyalty')
export class LoyaltyController {
  constructor(
    private readonly loyalty: LoyaltyService,
    private readonly memberReports: MemberReportService,
    private readonly branchPrograms: BranchProgramService,
    private readonly activities: MemberActivityService,
  ) {}

  @Get('scope')
  scope(@CurrentAccess() access: Access, @Query('app') app?: string) {
    return this.loyalty.scope(access, app === 'true');
  }

  @Get('program')
  program(@CurrentAccess() access: Access, @Query() q: LoyaltyBusinessQueryDto) {
    return this.loyalty.program(access, q.businessId);
  }

  @Put('program')
  saveProgram(@CurrentAccess() access: Access, @Body() dto: SaveProgramDto) {
    return this.loyalty.saveProgram(access, dto);
  }

  /** Kademe adı, harcama sınırı ve oranı (isletme-159). */
  @Get('tiers')
  tiers(@CurrentAccess() access: Access, @Query() q: TiersQueryDto) {
    return this.loyalty.tiers(access, q);
  }

  /** Yakında kademesi düşecek ve bir alışverişte yükselecek üyeler. */
  @Get('tiers/moves')
  tierMoves(@CurrentAccess() access: Access, @Query() q: TiersQueryDto) {
    return this.loyalty.tierMoves(access, q);
  }

  @Put('tiers')
  saveTiers(@CurrentAccess() access: Access, @Body() dto: SaveTiersDto) {
    return this.loyalty.saveTiers(access, dto);
  }

  /** Hangi şube ortak programda, hangisi kendi programında (isletme-162). */
  @Get('branch-programs')
  branchProgramList(@CurrentAccess() access: Access, @Query() q: LoyaltyBusinessQueryDto) {
    return this.branchPrograms.list(access, q.businessId);
  }

  /** Şube ayrılırsa (ya da ortak programa dönerse) etkilenecek kart ve bakiye. */
  @Get('branch-programs/:branchId/preview')
  branchProgramPreview(@CurrentAccess() access: Access, @Id('branchId') branchId: string) {
    return this.branchPrograms.preview(access, branchId);
  }

  @Post('branch-programs/:branchId/split')
  @HttpCode(200)
  splitBranch(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Body() dto: MoveBranchProgramDto) {
    return this.branchPrograms.split(access, branchId, dto.confirm);
  }

  @Post('branch-programs/:branchId/join')
  @HttpCode(200)
  joinBranch(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Body() dto: MoveBranchProgramDto) {
    return this.branchPrograms.join(access, branchId, dto.confirm);
  }

  @Put('branch-programs/:branchId')
  saveBranchProgram(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Body() dto: SaveBranchProgramDto) {
    return this.branchPrograms.save(access, branchId, dto);
  }

  @Get('members')
  members(@CurrentAccess() access: Access, @Query() q: MemberQueryDto) {
    return this.loyalty.members(access, q);
  }

  @Post('members')
  createMember(@CurrentAccess() access: Access, @Body() dto: CreateMemberDto) {
    return this.loyalty.createMember(access, dto);
  }

  @Get('members/:id')
  member(@CurrentAccess() access: Access, @Id() id: string) {
    return this.loyalty.member(access, id);
  }

  @Patch('members/:id')
  updateMember(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateMemberDto) {
    return this.loyalty.updateMember(access, id, dto);
  }

  @Post('members/:id/archive')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.loyalty.setArchived(access, id, true);
  }

  @Post('members/:id/restore')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.loyalty.setArchived(access, id, false);
  }

  @Delete('members/:id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.loyalty.deleteMember(access, id);
  }

  @Post('members/:id/earn')
  earn(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EarnDto) {
    return this.loyalty.earn(access, id, dto);
  }

  @Post('members/:id/send-code')
  sendCode(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SendCodeDto) {
    return this.loyalty.sendCode(access, id, dto);
  }

  @Post('members/:id/redeem')
  redeem(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RedeemDto) {
    return this.loyalty.redeem(access, id, dto);
  }

  @Post('members/:id/adjust')
  adjust(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AdjustDto) {
    return this.loyalty.adjust(access, id, dto);
  }

  @Get('transactions')
  transactions(@CurrentAccess() access: Access, @Query() q: TransactionQueryDto) {
    return this.loyalty.transactions(access, q);
  }

  /** Üyenin paket ve hediye kartı hareketleri. */
  @Get('activity')
  activity(@CurrentAccess() access: Access, @Query() q: ActivityQueryDto) {
    return this.activities.list(access, q);
  }

  @Get('report')
  report(@CurrentAccess() access: Access, @Query() q: ReportQueryDto) {
    return this.loyalty.report(access, q);
  }

  /** Çok harcayan, çok gelen, bir kez gelen üyeler; kazanılan ve kullanılana göre sıralama. */
  @Get('member-report')
  memberReport(@CurrentAccess() access: Access, @Query() q: MemberReportQueryDto) {
    return this.memberReports.list(access, q);
  }

  @Get('member-report/export')
  async memberReportFile(@CurrentAccess() access: Access, @Query() q: MemberReportExportDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.memberReports.file(access, q);
    res.setHeader('Content-Type', file.format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="uye-raporu.${file.format}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Rows', String(file.rows));
    return typeof file.body === 'string' ? file.body : new StreamableFile(file.body);
  }

  @Get('members/:id/series')
  memberSeries(@CurrentAccess() access: Access, @Id() id: string, @Query() q: MemberSeriesQueryDto) {
    return this.memberReports.series(access, id, q);
  }

  @Get('parties/:partyId')
  party(@CurrentAccess() access: Access, @Id('partyId') partyId: string) {
    return this.loyalty.forParty(access, partyId);
  }
}
