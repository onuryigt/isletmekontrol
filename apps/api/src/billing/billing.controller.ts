import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import type { AuditAction } from '../audit/audit';
import { AuditService } from '../audit/audit.service';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly, Public, RequireVerifiedEmail } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { legalInfo } from '../legal/legal';
import { BillingService } from './billing.service';
import { BillingProfileDto, ChangeBranchesDto, ChangeModulesDto, ChangePeriodDto, CheckoutDto, QuoteQuery } from './dto';

/**
 * Abonelik uçları. Fiyatlar ve yasal metin sürümleri herkese açık;
 * geri kalanı yalnızca hesap sahibine açık ve hesap salt okunurken de
 * çalışır (deneme bitince sahip ödeme yapabilsin diye).
 */
@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Get('billing/plans')
  @Header('Cache-Control', 'no-store')
  plans() {
    return this.billing.plans();
  }

  @Public()
  @Get('billing/quote')
  @Header('Cache-Control', 'no-store')
  quote(@Query() q: QuoteQuery) {
    return this.billing.quote(q.branches, q.period, q.modules ?? []);
  }

  @Public()
  @Get('legal')
  legal() {
    return legalInfo();
  }

  @OwnerOnly()
  @Get('billing')
  overview(@CurrentAccess() access: Access) {
    return this.billing.overview(access);
  }

  @OwnerOnly()
  @AllowWhenReadOnly()
  @Put('billing/profile')
  saveProfile(@CurrentAccess() access: Access, @Body() dto: BillingProfileDto) {
    return this.logged(access, 'billing.profile_updated', this.billing.saveProfile(access, dto), { partyType: dto.partyType });
  }

  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @RateLimit({ name: 'billing-discount', limit: 20, windowSec: 60, by: ['ip'] })
  @Post('billing/discount-quote')
  discountQuote(@CurrentAccess() access: Access, @Body() dto: CheckoutDto) {
    return this.billing.discountQuote(access, dto);
  }

  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @RateLimit({ name: 'billing-checkout', limit: 15, windowSec: 60, by: ['ip'] })
  @Post('billing/checkout')
  checkout(@CurrentAccess() access: Access, @Body() dto: CheckoutDto) {
    const modules = dto.modules ?? [];
    return this.logged(access, 'billing.subscribed', this.billing.checkout(access, dto.branches, dto.period, undefined, modules, dto.couponCode, dto.expectedTotalKurus), {
      branches: dto.branches,
      period: dto.period,
      modules,
    });
  }

  @OwnerOnly()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireVerifiedEmail()
  @Post('billing/branches/preview')
  previewBranches(@CurrentAccess() access: Access, @Body() dto: ChangeBranchesDto) {
    return this.billing.previewUpgrade(access, dto.branches, dto.marketRevision);
  }

  @OwnerOnly()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireVerifiedEmail()
  @Post('billing/modules/preview')
  previewModules(@CurrentAccess() access: Access, @Body() dto: ChangeModulesDto) {
    return this.billing.previewUpgrade(access, dto.modules, dto.marketRevision);
  }

  @OwnerOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/modules')
  changeModules(@CurrentAccess() access: Access, @Body() dto: ChangeModulesDto) {
    return this.logged(access, 'billing.modules_changed', this.billing.changeModules(access, dto.modules, undefined, dto.marketRevision, dto), { modules: dto.modules });
  }

  @OwnerOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/branches')
  changeBranches(@CurrentAccess() access: Access, @Body() dto: ChangeBranchesDto) {
    return this.logged(access, 'billing.branches_changed', this.billing.changeBranches(access, dto.branches, undefined, dto.marketRevision, dto), { branches: dto.branches });
  }

  @OwnerOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/period')
  changePeriod(@CurrentAccess() access: Access, @Body() dto: ChangePeriodDto) {
    return this.logged(access, 'billing.period_changed', this.billing.changePeriod(access, dto.period), { period: dto.period });
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/cancel')
  cancel(@CurrentAccess() access: Access) {
    return this.logged(access, 'billing.cancelled', this.billing.cancel(access));
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/resume')
  resume(@CurrentAccess() access: Access) {
    return this.logged(access, 'billing.resumed', this.billing.resume(access));
  }

  /** Kayıtlı kartı değiştirir (sağlayıcının sayfasında küçük bir tutar çekilip hemen iade edilir). */
  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/card')
  updateCard(@CurrentAccess() access: Access) {
    return this.logged(access, 'billing.card_update_started', this.billing.updateCard(access));
  }

  /** Saklanan kartı bundan sonraki ödemelerde kullanılan kart yapar. */
  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/cards/:id/default')
  useCard(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.logged(access, 'billing.card_selected', this.billing.useCard(access, id));
  }

  /** Kullanılmayan kartı siler. */
  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(204)
  @RequireVerifiedEmail()
  @Delete('billing/cards/:id')
  async removeCard(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.logged(access, 'billing.card_removed', this.billing.removeCard(access, id));
  }

  /** "Ödeme alınamadı" durumundaki yenilemeyi hemen yeniden dener. */
  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @RequireVerifiedEmail()
  @Post('billing/retry')
  async retry(@CurrentAccess() access: Access) {
    try {
      return await this.billing.retryNow(access);
    } finally {
      await this.audit.record(access, { action: 'billing.renewal_retried', entityType: 'Account', entityId: access.accountId }).catch(() => undefined);
    }
  }

  /**
   * Ödeme sayfasından dönüş: sağlayıcı kullanıcının tarayıcısıyla buraya
   * POST eder. Sonuç sağlayıcıya sorularak doğrulanır, kullanıcı abonelik
   * sayfasına yönlendirilir.
   */
  @Public()
  @Post('billing/return/:provider')
  async paymentReturn(@Param('provider') provider: string, @Body() body: unknown, @Res() res: Response) {
    res.redirect(303, await this.billing.handleReturn(provider, body));
  }

  /** Aynı dönüş, ödeme bir roofpos.com adresinden başladıysa (`runCheckout`). */
  @Public()
  @Post('billing/return/:provider/roof')
  async roofPaymentReturn(@Param('provider') provider: string, @Body() body: unknown, @Res() res: Response) {
    res.redirect(303, await this.billing.handleReturn(provider, body, undefined, true));
  }

  /** Ödeme sağlayıcısının bildirimi. Kimlik yerine sağlayıcının imzası doğrulanır. */
  @Public()
  @HttpCode(200)
  @Post('billing/webhooks/:provider')
  webhook(
    @Param('provider') provider: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ) {
    return this.billing.handleEvent(provider, headers, body);
  }

  /** Abonelik işlemi başarılı olursa işlem kaydına yazar (ödeme sağlayıcısıyla konuştuğu için ayrı işlem). */
  private async logged<T>(access: Access, action: AuditAction, work: Promise<T>, meta?: Record<string, unknown>): Promise<T> {
    const result = await work;
    await this.audit.record(access, { action, entityType: 'Account', entityId: access.accountId, meta });
    return result;
  }
}
