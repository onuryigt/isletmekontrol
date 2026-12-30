import { Body, Controller, Get, HttpCode, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, CurrentUserId, Public, RequireVerifiedEmail, UserOnly } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { TokenVerifier } from '../common/token-verifier';
import type { MemberViewContext } from '../members/member-view.service';
import { AllowInPlatformView, CurrentPlatformView, PlatformViewContext } from '../platform/decorators';
import { currentPortal } from '../platform/portal';
import { AuthService } from './auth.service';
import { AllowWithoutTwoFactor } from '../account/two-factor.decorator';
import {
  LoginTwoFactorDto,
  AcceptInvitationDto,
  ChangePhoneDto,
  CreateAccountDto,
  ForgotPasswordDto,
  LoginDto,
  MyPhoneCodeDto,
  InvitationLinkDto,
  ResetLinkDto,
  ResetPasswordDto,
  SignupDto,
  SignupPhoneCodeDto,
  VerifyEmailCodeDto,
  VerifyEmailLinkDto,
} from './dto';
import { newFormToken } from './form-guard';
import { EmailVerificationService } from './email-verification.service';
import { PasswordResetService } from './password-reset.service';
import { PhoneVerificationService } from '../phone/phone-verification.service';

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenVerifier,
    private readonly passwordReset: PasswordResetService,
    private readonly emailVerification: EmailVerificationService,
    private readonly phones: PhoneVerificationService,
  ) {}

  /** Kayıt formu açılınca alınır; kayıtla geri gönderilir. */
  @Public()
  @Get('auth/signup/form')
  signupForm() {
    return { formToken: newFormToken(), accepts: ['marketingEmails', 'source'] };
  }

  @Public()
  @RateLimit(...LIMITS.signup)
  @Post('auth/signup')
  signup(@Body() dto: SignupDto, @Req() req: Request) {
    return this.auth.signup(dto, req.ip);
  }

  /** Kayıt formu için: telefon doğrulaması açık mı, kod kaç hane, ne kadar geçerli. */
  @Public()
  @Get('auth/phone/config')
  phoneConfig() {
    return this.phones.config();
  }

  /** Kayıttan önce telefona doğrulama kodu gönderir. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.phoneCodeSend)
  @Post('auth/phone/code')
  signupPhoneCode(@Body() dto: SignupPhoneCodeDto, @Req() req: Request) {
    return this.phones.requestCode({ phone: dto.phone, purpose: 'SIGNUP', ip: req.ip });
  }

  /** Giriş yapmış kişi: yeni hesap açmak ya da telefonunu değiştirmek için kod. */
  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.myPhoneCodeSend)
  @Post('me/phone/code')
  myPhoneCode(@CurrentUserId() userId: string, @Body() dto: MyPhoneCodeDto, @Req() req: Request) {
    return this.phones.requestCode({ phone: dto.phone, purpose: dto.purpose, userId, ip: req.ip });
  }

  /** Telefon değişikliği (SMS doğrulaması açıksa yeni numaraya giden kodla). */
  @UserOnly()
  @RateLimit(...LIMITS.phoneChange)
  @Put('me/phone')
  changePhone(@CurrentUserId() userId: string, @Body() dto: ChangePhoneDto) {
    return this.auth.changePhone(userId, dto);
  }

  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.login)
  @Post('auth/login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  /** u-merkez G10: girişin ikinci adımı (doğrulayıcı kodu ya da yedek kod). */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.loginTwoFactor)
  @Post('auth/login/2fa')
  loginSecondStep(@Body() dto: LoginTwoFactorDto) {
    return this.auth.loginSecondStep(dto);
  }

  @UserOnly()
  @AllowInPlatformView()
  @Get('me')
  async me(@CurrentUserId() userId: string, @CurrentPlatformView() view?: PlatformViewContext, @Req() req?: { memberView?: MemberViewContext }) {
    const seen = req?.memberView;
    if (seen) return this.auth.viewedMe(seen);
    const out = await this.auth.me(userId);
    if (!view) return currentPortal() ? { ...out, accounts: [] } : out;
    // Salt okunur görüntüleme: yalnızca görüntülenen hesap görünür.
    return {
      ...out,
      accounts: out.accounts
        .filter((a: { id: string }) => a.id === view.accountId)
        .map((a) => (view.businessId ? { ...a, role: { ...a.role, isOwner: false } } : a)),
      platformView: { sessionId: view.sessionId, accountId: view.accountId, ...(view.businessId && { businessId: view.businessId }), expiresAt: view.expiresAt },
    };
  }

  /**
   * Seçili hesapta kişinin rolü, izinleri ve bağlı olduğu birimler. İzin
   * istemez: hesabın aktif üyesi olmak yeter. Arayüz menüleri buna göre çizer;
   * asıl yetki kontrolü yine her uçta yapılır.
   */
  @AllowWithoutTwoFactor()
  @Get('me/access')
  async myAccess(@CurrentAccess() access: Access, @Req() req: { memberView?: MemberViewContext; platformView?: PlatformViewContext }) {
    const out = await this.auth.myAccess(access);
    // Tek işletmeyle sınırlı destek görüntülemesi sahibin rolünü taşımaz.
    if (req.platformView?.businessId) {
      return { ...out, role: out.role && { ...out.role, isOwner: false }, account: out.account && { ...out.account, paymentDue: null, billingMissing: [] }, twoFactor: { required: false, enabled: false } };
    }
    // Kişinin güvenlik ayarı görüntüleyene söylenmez, kurulum ekranı da açılmaz.
    return req.memberView ? { ...out, membershipId: req.memberView.membershipId, twoFactor: { required: false, enabled: false } } : out;
  }

  @UserOnly()
  @RequireVerifiedEmail()
  @Post('accounts')
  createAccount(@CurrentUserId() userId: string, @Body() dto: CreateAccountDto) {
    return this.auth.createAccount(userId, dto);
  }

  /** Davet sayfası için: hangi hesaba, hangi e-postayla, hangi rolle. */
  @Public()
  @RateLimit(...LIMITS.invitationPreview)
  @Get('invitations/preview')
  preview(@Query('token') token: string) {
    return this.auth.previewInvitation(token ?? '');
  }

  /** Aynı bilgi; anahtar adreste görünmez. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.invitationPreview)
  @Post('invitations/preview')
  previewByBody(@Body() dto: InvitationLinkDto) {
    return this.auth.previewInvitation(dto.token);
  }

  /** Giriş yapmadan da çağrılabilir; jeton varsa o kullanıcıyla katılır. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.invitationAccept)
  @Post('invitations/accept')
  async accept(@Body() dto: AcceptInvitationDto, @Req() req: Request) {
    const header = req.headers.authorization;
    const userId = header ? await this.tokens.verifyBearer(header) : undefined;
    return this.auth.acceptInvitation(dto, userId, req.ip);
  }

  /** Her zaman aynı yanıt döner; e-postanın kayıtlı olup olmadığı belli olmaz. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordForgot)
  @Post('auth/password/forgot')
  forgot(@Body() dto: ForgotPasswordDto) {
    return this.passwordReset.requestReset(dto.email);
  }

  /** E-posta doğrulama durumu: doğrulandı mı, bekleyen kod, yeni kod için kalan süre. */
  @UserOnly()
  @Get('auth/email/verification')
  verificationStatus(@CurrentUserId() userId: string) {
    return this.emailVerification.status(userId);
  }

  /** Yeni doğrulama kodu gönderir (60 sn ara, saatte en fazla 5). */
  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.emailVerificationSend)
  @Post('auth/email/verification')
  sendVerification(@CurrentUserId() userId: string) {
    return this.emailVerification.send(userId);
  }

  @UserOnly()
  @HttpCode(200)
  @RateLimit(...LIMITS.emailVerificationCode)
  @Post('auth/email/verify')
  verifyEmailCode(@CurrentUserId() userId: string, @Body() dto: VerifyEmailCodeDto) {
    return this.emailVerification.verifyCode(userId, dto.code);
  }

  /** E-postadaki bağlantı. Giriş gerekmez. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.emailVerificationLink)
  @Post('auth/email/verify-link')
  verifyEmailLink(@Body() dto: VerifyEmailLinkDto) {
    return this.emailVerification.verifyLink(dto.token);
  }

  /** Form açılmadan önce: bağlantı hâlâ geçerli mi. Kişi ya da hesap bilgisi dönmez. */
  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordResetCheck)
  @Post('auth/password/reset/check')
  checkReset(@Body() dto: ResetLinkDto) {
    return this.passwordReset.check(dto.token);
  }

  @Public()
  @HttpCode(200)
  @RateLimit(...LIMITS.passwordReset)
  @Post('auth/password/reset')
  reset(@Body() dto: ResetPasswordDto) {
    return this.passwordReset.reset(dto.token, dto.password);
  }
}
