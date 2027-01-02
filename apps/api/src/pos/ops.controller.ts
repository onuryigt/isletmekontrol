/** POS-4: işlem kuralları (panel) ve satış ekranının işlem verisi (terminal). */
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { REASON_KINDS, ReasonKind } from './ops-policy';
import { ApprovalsQueryDto, ApproversQueryDto, CreatePromotionDto, UpdatePromotionDto, CreateDiscountDto, CreateReasonDto, OpsLogQueryDto, OpsQueryDto, PutLimitsDto, PutMemberLimitDto, PreviewRulesDto, PutPolicyDto, PutRulesDto, UpdateDiscountDto, UpdateReasonDto, PromotionListQueryDto } from './ops.dto';
import { PosOpsService } from './ops-admin.service';
import { PosApprovalsService } from './ops-approvals.service';
import { PosAuthService } from './pos-auth.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos/ops')
export class PosOpsAdminController {
  constructor(
    private readonly ops: PosOpsService,
    private readonly approvals: PosApprovalsService,
  ) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() access: Access, @Query() q: OpsQueryDto) {
    return this.ops.get(access, q.businessId, q.includeArchived !== 'false');
  }

  @Put('policy')
  @RequirePermission('POS_MANAGE')
  putPolicy(@CurrentAccess() access: Access, @Body() dto: PutPolicyDto) {
    return this.ops.putPolicy(access, dto);
  }

  @Put('rules')
  @RequirePermission('POS_MANAGE')
  putRules(@CurrentAccess() access: Access, @Body() dto: PutRulesDto) {
    return this.ops.putRules(access, dto);
  }

  /** POS-4b: taslak kurallarla son 30 günde kaç işlem onaya düşerdi (yalnız kural). */
  @Post('rules/preview')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  previewRules(@CurrentAccess() access: Access, @Body() dto: PreviewRulesDto) {
    return this.approvals.preview(access, dto);
  }

  /** POS-4b: onay talepleri / onay geçmişi (yerinde PIN kararları). */
  @Get('approvals')
  @RequirePermission('POS_MANAGE')
  listApprovals(@CurrentAccess() access: Access, @Query() q: ApprovalsQueryDto) {
    return this.approvals.list(access, q);
  }

  @Put('limits')
  @RequirePermission('POS_MANAGE')
  putLimits(@CurrentAccess() access: Access, @Body() dto: PutLimitsDto) {
    return this.ops.putLimits(access, dto);
  }

  @Put('member-limits')
  @RequirePermission('POS_MANAGE')
  putMemberLimit(@CurrentAccess() access: Access, @Body() dto: PutMemberLimitDto) {
    return this.ops.putMemberLimit(access, dto);
  }

  @Post('reasons')
  @RequirePermission('POS_MANAGE')
  createReason(@CurrentAccess() access: Access, @Body() dto: CreateReasonDto) {
    return this.ops.createReason(access, dto);
  }

  /** Kasada "Diğer" diye elle sık yazılan açıklamalar ve hiç seçilmeyen sebepler. */
  @Get('reasons/suggestions')
  @RequirePermission('POS_MANAGE')
  reasonSuggestions(@CurrentAccess() access: Access, @Query() q: OpsQueryDto) {
    return this.ops.reasonSuggestions(access, q.businessId);
  }

  @Post('reasons/defaults/:kind')
  @RequirePermission('POS_MANAGE')
  copyDefaults(@CurrentAccess() access: Access, @Param('kind') kind: string, @Query() q: OpsQueryDto) {
    if (!(REASON_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Bilinmeyen sebep türü.');
    return this.ops.copyDefaults(access, q.businessId, kind as ReasonKind);
  }

  @Patch('reasons/:id')
  @RequirePermission('POS_MANAGE')
  updateReason(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateReasonDto) {
    return this.ops.updateReason(access, id, dto);
  }

  @Post('discounts')
  @RequirePermission('POS_MANAGE')
  createDiscount(@CurrentAccess() access: Access, @Body() dto: CreateDiscountDto) {
    return this.ops.createDiscount(access, dto);
  }

  @Patch('discounts/:id')
  @RequirePermission('POS_MANAGE')
  updateDiscount(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateDiscountDto) {
    return this.ops.updateDiscount(access, id, dto);
  }

  @Get('promotions')
  @RequirePermission('POS_MANAGE')
  promotions(@CurrentAccess() access: Access, @Query() q: PromotionListQueryDto) {
    return this.ops.promotions(access, q.businessId, q.includeArchived === 'true');
  }

  @Post('promotions')
  @RequirePermission('POS_MANAGE')
  createPromotion(@CurrentAccess() access: Access, @Body() dto: CreatePromotionDto) {
    return this.ops.createPromotion(access, dto);
  }

  @Put('promotions/:id')
  @RequirePermission('POS_MANAGE')
  updatePromotion(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePromotionDto) {
    return this.ops.updatePromotion(access, id, dto);
  }

  @Get('log')
  @RequirePermission('POS_MANAGE')
  log(@CurrentAccess() access: Access, @Query() q: OpsLogQueryDto) {
    return this.ops.log(access, q);
  }
}

/** Terminal: cihaz anahtarı + personel oturumu. */
@Controller('pos/terminal')
@Public()
export class PosOpsTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly ops: PosOpsService,
  ) {}

  @Get('ops')
  async terminalOps(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    const ctx = await this.auth.staff(authorization, session);
    return this.ops.terminalOps(ctx);
  }

  @Get('discount-staff')
  async discountStaff(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined) {
    return this.ops.discountStaff(await this.auth.staff(authorization, session));
  }

  @Get('approvers')
  @HttpCode(200)
  async approvers(@Headers('authorization') authorization: string | undefined, @Headers('x-pos-session') session: string | undefined, @Query() q: ApproversQueryDto) {
    const ctx = await this.auth.staff(authorization, session);
    return this.ops.approvers(ctx, q.action);
  }
}
