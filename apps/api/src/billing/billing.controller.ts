import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, OwnerOnly, Public } from '../common/decorators';
import { legalInfo } from '../legal/legal';
import { BillingService } from './billing.service';
import { BillingProfileDto, ChangeBranchesDto, ChangePeriodDto, CheckoutDto, QuoteQuery } from './dto';

/**
 * Abonelik uçları. Fiyatlar ve yasal metin sürümleri herkese açık;
 * geri kalanı yalnızca hesap sahibine açık ve hesap salt okunurken de
 * çalışır (deneme bitince sahip ödeme yapabilsin diye).
 */
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @Get('billing/plans')
  plans() {
    return this.billing.plans();
  }

  @Public()
  @Get('billing/quote')
  quote(@Query() q: QuoteQuery) {
    return this.billing.quote(q.branches, q.period);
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
    return this.billing.saveProfile(access, dto);
  }

  @OwnerOnly()
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('billing/checkout')
  checkout(@CurrentAccess() access: Access, @Body() dto: CheckoutDto) {
    return this.billing.checkout(access, dto.branches, dto.period);
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/branches')
  changeBranches(@CurrentAccess() access: Access, @Body() dto: ChangeBranchesDto) {
    return this.billing.changeBranches(access, dto.branches);
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/period')
  changePeriod(@CurrentAccess() access: Access, @Body() dto: ChangePeriodDto) {
    return this.billing.changePeriod(access, dto.period);
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/cancel')
  cancel(@CurrentAccess() access: Access) {
    return this.billing.cancel(access);
  }

  @OwnerOnly()
  @HttpCode(200)
  @Post('billing/resume')
  resume(@CurrentAccess() access: Access) {
    return this.billing.resume(access);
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
}
