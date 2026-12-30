import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';

import { CurrentSessionId, CurrentUserId, Public, SignOut, UserOnly } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { AccountService } from './account.service';
import { ChangePasswordDto, EmailChangeConfirmDto, EmailChangeDto, MarketingEmailsDto, UpdateProfileDto } from './account.dto';

/**
 * Hesabım (54. aşama): kişinin kendi profili, parolası, e-postası ve açık
 * oturumları. Hesap seçilmez; her uç yalnızca giriş yapan kişinin kendi
 * verisine dokunur (veritabanında da kişi düzeyinde RLS).
 */
@Controller()
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @UserOnly()
  @Get('me/account')
  overview(@CurrentUserId() userId: string, @CurrentSessionId() sessionId?: string) {
    return this.account.overview(userId, sessionId);
  }

  @UserOnly()
  @Put('me/profile')
  updateProfile(@CurrentUserId() userId: string, @Body() dto: UpdateProfileDto) {
    return this.account.updateProfile(userId, dto.fullName);
  }

  @UserOnly()
  @Put('me/marketing-emails')
  marketingEmails(@CurrentUserId() userId: string, @Body() dto: MarketingEmailsDto) {
    return this.account.setMarketingEmails(userId, dto.enabled);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('me/password')
  changePassword(@CurrentUserId() userId: string, @Body() dto: ChangePasswordDto, @CurrentSessionId() sessionId?: string) {
    return this.account.changePassword(userId, sessionId, dto.currentPassword, dto.newPassword);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordConfirm)
  @Post('me/email-change')
  requestEmailChange(@CurrentUserId() userId: string, @Body() dto: EmailChangeDto) {
    return this.account.requestEmailChange(userId, dto.newEmail, dto.currentPassword);
  }

  @UserOnly()
  @Delete('me/email-change')
  cancelEmailChange(@CurrentUserId() userId: string) {
    return this.account.cancelEmailChange(userId);
  }

  /** E-postadaki onay bağlantısı. Giriş gerekmez. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.emailVerificationLink)
  @Post('auth/email-change/confirm')
  confirmEmailChange(@Body() dto: EmailChangeConfirmDto) {
    return this.account.confirmEmailChange(dto.token);
  }

  @UserOnly()
  @Get('me/sessions')
  sessions(@CurrentUserId() userId: string, @CurrentSessionId() sessionId?: string) {
    return this.account.sessionsList(userId, sessionId);
  }

  @UserOnly()
  @HttpCode(200)
  @Post('me/sessions/revoke-others')
  revokeOthers(@CurrentUserId() userId: string, @CurrentSessionId() sessionId?: string) {
    return this.account.revokeOthers(userId, sessionId);
  }

  @UserOnly()
  @Delete('me/sessions/:id')
  revoke(@CurrentUserId() userId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentSessionId() sessionId?: string) {
    return this.account.revokeSession(userId, sessionId, id);
  }

  @UserOnly()
  @Get('me/security-events')
  securityEvents(@CurrentUserId() userId: string) {
    return this.account.securityEvents(userId);
  }

  /**
   * Bu cihazdaki oturumu kapatır (jeton hemen geçersiz olur). Jetonun süresi
   * dolmuşsa da kapatır: aynı oturum başka yerde yenilenmiş olabilir.
   */
  @UserOnly()
  @SignOut()
  @HttpCode(200)
  @Post('auth/logout')
  logout(@CurrentUserId() userId: string, @CurrentSessionId() sessionId?: string) {
    return this.account.logout(userId, sessionId);
  }

  /** Açık oturuma yeni jeton verir (boşta 1 saat, girişten en çok 12 saat). Gövde istemez. */
  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.sessionRenew)
  @Post('auth/session/renew')
  renewSession(@CurrentUserId() userId: string, @CurrentSessionId() sessionId?: string) {
    return this.account.renewSession(userId, sessionId);
  }
}
