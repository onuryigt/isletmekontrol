import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { AuditTrailQueryDto } from '../audit/audit-trail.service';
import { CurrentUserId, UserOnly } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import {
  AccountsQuery,
  AddStaffDto,
  UpdateStaffDto,
  CodeDto,
  ExtendTrialDto,
  InvoicesQuery,
  MarkInvoiceIssuedDto,
  NoticesQuery,
  PasswordDto,
  PaymentsQuery,
  PlatformAuditQuery,
  ReasonDto,
  SettlePaymentDto,
  StartViewDto,
} from './dto';
import { CurrentPlatformAdmin, CurrentPlatformView, PlatformActor, PlatformOnly, PlatformViewContext, PlatformViewEnd } from './decorators';
import { PlatformAuthService } from './platform-auth.service';
import { PlatformService } from './platform.service';
import { PlatformViewService } from './view.service';

/**
 * Platform yöneticisi (süper yönetici) uçları: `/platform/...`.
 * Hesap seçilmez (`X-Account-Id` yok). Kimlik: normal oturum jetonu +
 * 2FA ile açılan yönetici oturumu (`X-Platform-Session`).
 */
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly auth: PlatformAuthService,
    private readonly platform: PlatformService,
    private readonly views: PlatformViewService,
  ) {}

  /** Arayüz için: kişi platform yöneticisi mi, 2FA kurulu mu. Herkes sorabilir. */
  @UserOnly()
  @Get('me')
  me(@CurrentUserId() userId: string) {
    return this.auth.me(userId);
  }

  @PlatformOnly('ANY', { session: false })
  @RateLimit(...LIMITS.platformCode)
  @Post('2fa/setup')
  @HttpCode(200)
  setup(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: PasswordDto) {
    return this.auth.setup(actor, dto.password);
  }

  @PlatformOnly('ANY', { session: false })
  @RateLimit(...LIMITS.platformCode)
  @Post('2fa/confirm')
  @HttpCode(200)
  confirm(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: CodeDto) {
    return this.auth.confirm(actor, dto.code);
  }

  @PlatformOnly('ANY', { session: false })
  @RateLimit(...LIMITS.platformCode)
  @Post('session')
  @HttpCode(200)
  session(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: CodeDto) {
    return this.auth.startSession(actor, dto.code);
  }

  @PlatformOnly('ADMIN')
  @Get('staff')
  staff(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.platform.staff(actor);
  }

  @PlatformOnly('ADMIN')
  @Post('staff')
  @HttpCode(200)
  addStaff(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: AddStaffDto) {
    return this.platform.saveStaff(actor, null, dto, dto.email);
  }

  @PlatformOnly('ADMIN')
  @Patch('staff/:userId')
  updateStaff(@CurrentPlatformAdmin() actor: PlatformActor, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: UpdateStaffDto) {
    return this.platform.saveStaff(actor, userId, dto);
  }

  @PlatformOnly('ANY')
  @Get('overview')
  overview(@CurrentPlatformAdmin() actor: PlatformActor) {
    return this.platform.overview(actor);
  }

  @PlatformOnly('ANY')
  @Get('accounts')
  accounts(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: AccountsQuery) {
    return this.platform.listAccounts(actor, q);
  }

  @PlatformOnly('ANY')
  @Get('accounts/:id')
  account(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.platform.account(actor, id);
  }

  /** Müşterinin kendi çalışanlarının işlem geçmişi (salt okunur, dışa aktarma yok). */
  @PlatformOnly('ADMIN')
  @Get('accounts/:id/audit-trail')
  accountAuditTrail(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Query() q: AuditTrailQueryDto) {
    return this.platform.accountAuditTrail(actor, id, q);
  }

  @PlatformOnly('OPERATIONS')
  @Post('accounts/:id/extend-trial')
  @HttpCode(200)
  extendTrial(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExtendTrialDto) {
    return this.platform.extendTrial(actor, id, dto.days, dto.reason);
  }

  @PlatformOnly('ADMIN')
  @Post('accounts/:id/suspend')
  @HttpCode(200)
  suspend(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.platform.suspend(actor, id, dto.reason);
  }

  @PlatformOnly('ADMIN')
  @Post('accounts/:id/restore')
  @HttpCode(200)
  restore(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.platform.restore(actor, id, dto.reason);
  }

  @PlatformOnly('OPERATIONS')
  @Post('accounts/:id/notices/:noticeId/resend')
  @HttpCode(200)
  resendNotice(
    @CurrentPlatformAdmin() actor: PlatformActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('noticeId', ParseUUIDPipe) noticeId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.platform.resendNotice(actor, id, noticeId, dto.reason);
  }

  @PlatformOnly('OPERATIONS')
  @Post('accounts/:id/invoices/:invoiceId/retry')
  @HttpCode(200)
  retryInvoice(
    @CurrentPlatformAdmin() actor: PlatformActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.platform.retryInvoice(actor, id, invoiceId, dto.reason);
  }

  @PlatformOnly('OPERATIONS')
  @Post('accounts/:id/invoices/:invoiceId/mark-issued')
  @HttpCode(200)
  markIssued(
    @CurrentPlatformAdmin() actor: PlatformActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('invoiceId', ParseUUIDPipe) invoiceId: string,
    @Body() dto: MarkInvoiceIssuedDto,
  ) {
    return this.platform.markInvoiceIssued(actor, id, invoiceId, dto);
  }

  /** Sonuçsuz kalan kayıtlı kart çekimini, sağlayıcı panelindeki kesin sonuca göre kapatır. */
  @PlatformOnly('ADMIN')
  @Post('accounts/:id/payments/:paymentId/settle')
  @HttpCode(200)
  settlePayment(
    @CurrentPlatformAdmin() actor: PlatformActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: SettlePaymentDto,
  ) {
    return this.platform.settlePayment(actor, id, paymentId, dto);
  }

  @PlatformOnly('SUPPORT')
  @Post('support/access')
  @RateLimit({ name: 'support-code', limit: 15, windowSec: 300, by: ['user'] })
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  startView(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: StartViewDto) {
    return this.views.start(actor, dto.code, dto.reason, dto.expectedAccountId);
  }

  @PlatformOnly('SUPPORT')
  @Post('views/:id/end')
  @HttpCode(200)
  endView(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.views.end(actor.userId, id);
  }

  @PlatformOnly('OPERATIONS')
  @Get('payments')
  payments(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PaymentsQuery) {
    return this.platform.listPayments(actor, q);
  }

  @PlatformOnly('OPERATIONS')
  @Get('invoices')
  invoices(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: InvoicesQuery) {
    return this.platform.listInvoices(actor, q);
  }

  @PlatformOnly('OPERATIONS')
  @Get('notices')
  notices(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: NoticesQuery) {
    return this.platform.listNotices(actor, q);
  }

  @PlatformOnly('ADMIN')
  @Get('audit')
  auditLog(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PlatformAuditQuery) {
    return this.platform.listAudit(actor, q);
  }
}

/** Görüntüleme sekmesinden "Görüntülemeyi bitir": görüntüleme jetonuyla çağrılır. */
@Controller('platform-view')
export class PlatformViewController {
  constructor(private readonly views: PlatformViewService) {}

  @UserOnly()
  @PlatformViewEnd()
  @Post('end')
  @HttpCode(200)
  end(@CurrentPlatformView() view?: PlatformViewContext) {
    if (!view) throw new ForbiddenException('Açık bir görüntüleme yok.');
    return this.views.end(view.adminUserId, view.sessionId);
  }
}
