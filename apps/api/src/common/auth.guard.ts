/**
 * Tek, global kimlik ve yetki kapısı.
 *
 * Sıra: @Public → geç. Bearer jeton doğrulanır. @UserOnly → yalnızca
 * kullanıcı kimliği yeter. Diğer her uç `X-Account-Id` başlığıyla hesap
 * seçer; kişi o hesabın aktif üyesi değilse 403. @RequireVerifiedEmail
 * uçları e-postası doğrulanmamış kişiye 403 `EMAIL_NOT_VERIFIED` verir. Uç bir izin bildiriyorsa
 * rol bu izni hiçbir kapsamda taşımıyorsa 403 (varsayılan kapalı).
 */
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { RESPONSE_PASSTHROUGH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Reflector } from '@nestjs/core';

import { Access } from '../access/access';
import type { UsedSession } from '../account/member-session-gate';
import { sessionEnded } from '../account/session-errors';
import { AccessService } from '../access/access.service';
import { memberViewOpens, PRIVATE_PERMISSIONS } from '../members/member-view';
import { MemberViewService } from '../members/member-view.service';
import { moduleDisabled } from '../modules/errors';
import { requestMetaStorage } from '../db/request-context';
import { ALLOW_IN_VIEW_KEY, PLATFORM_KEY, PlatformRule, VIEW_END_KEY } from '../platform/decorators';
import { currentPortal, portalDenied } from '../platform/portal';
import { PlatformAuthService } from '../platform/platform-auth.service';
import { MemberViewClaims, PlatformTokens, ViewClaims } from '../platform/platform-tokens';
import { PlatformViewService } from '../platform/view.service';
import { ALLOW_READ_ONLY_KEY, OWNER_ONLY_KEY, PERMISSION_KEY, PUBLIC_KEY, SIGN_OUT_KEY, USER_ONLY_KEY, VERIFIED_EMAIL_KEY } from './decorators';
import { TokenVerifier } from './token-verifier';
import { ALLOW_WITHOUT_2FA_KEY } from '../account/two-factor.decorator';
import { tmsg } from '../i18n/msg';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Salt okunur destekte doğrudan dosya/akış yazan @Res() uçlarına izin yok.
// @Res({ passthrough:true }) ile aynı uçtan JSON ve rapor sunanlar yalnızca
// JSON döndürebilir. Her zaman dosya döndüren diğer uçlar da kapalıdır.
function viewDownload(context: ExecutionContext, route: string, format: unknown): boolean {
  if (format !== undefined && format !== 'json') return true;
  if (/\/export(?:\/|$)|\.(?:csv|xlsx|pdf|zip|xml)$|\/(?:agents\/package|delivery\/[^/]+\/codes|stream)$/i.test(route)) return true;
  const controller = context.getClass();
  const method = context.getHandler().name;
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, method) ?? {};
  return Object.keys(args).some(key => key.startsWith(RouteParamtypes.RESPONSE + ':')) &&
    !Reflect.getMetadata(RESPONSE_PASSTHROUGH_METADATA, controller, method);
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenVerifier,
    private readonly accessService: AccessService,
    private readonly platformTokens: PlatformTokens,
    private readonly platformAuth: PlatformAuthService,
    private readonly platformViews: PlatformViewService,
    private readonly memberViews: MemberViewService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const req = context.switchToHttp().getRequest();
    const portal = currentPortal();
    if (portal && req.headers.origin && req.headers.origin !== 'https://' + portal + '.roofpos.com') throw portalDenied();
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      if (portal && !['/auth/login', '/auth/login/2fa', '/auth/password/forgot', '/auth/password/reset', '/auth/password/reset/check', '/health', '/health/ready'].includes(req.route?.path)) throw portalDenied();
      return true;
    }

    // Salt okunur görüntüleme jetonu: destek ekibi ya da personelin gözünden gören yönetici.
    const view = await this.platformTokens.verifyViewHeader(req.headers['authorization']);
    if (view) return this.viewRequest(req, view, context);

    const authorization = req.headers['authorization'];
    const { userId, emailVerified, sessionId, openedAt, twoFactorEnabled } = this.reflector.getAllAndOverride<boolean>(SIGN_OUT_KEY, targets)
      ? await this.tokens.verifyForSignOut(authorization)
      : await this.tokens.verify(authorization);
    req.userId = userId;
    req.sessionId = sessionId;
    req.session = { id: sessionId, openedAt } satisfies Partial<UsedSession>;
    req.emailVerified = emailVerified;
    if (portal) {
      const meta = requestMetaStorage.getStore();
      if (!sessionId || !meta) throw portalDenied();
      meta.portalSessionId = sessionId;
    }

    if (portal && !emailVerified && req.route?.path !== '/auth/logout') throw portalDenied();
    if (!emailVerified && this.reflector.getAllAndOverride<boolean>(VERIFIED_EMAIL_KEY, targets)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Bu işlem için önce e-posta adresinizi doğrulayın.',
      });
    }

    // Platform yöneticisi uçları: hesap seçilmez, yöneticilik ve 2FA oturumu denetlenir.
    const platformRule = this.reflector.getAllAndOverride<PlatformRule | undefined>(PLATFORM_KEY, targets);
    if (platformRule) {
      req.platform = await this.platformAuth.authorize(userId, req.headers['x-platform-session'], platformRule);
      return true;
    }

    // Platform logins do not double as customer sessions. A consented,
    // read-only support view is authenticated separately above.
    if (portal && !['/me', '/platform/me', '/auth/logout', '/auth/session/renew'].includes(req.route?.path)) throw portalDenied();
    if (this.reflector.getAllAndOverride<boolean>(USER_ONLY_KEY, targets)) return true;

    const accountId = req.headers['x-account-id'];
    if (typeof accountId !== 'string' || !UUID.test(accountId)) {
      throw new ForbiddenException('Hesap seçilmedi.');
    }

    const loaded = await this.accessService.load(userId, accountId, req.session);
    // Yönetici bu oturumu bu hesapta kapattı: kişi yeniden giriş yapar.
    if (!loaded.ok && loaded.reason === 'SESSION_ENDED') throw sessionEnded();
    // Oturum sürer (kişi başka hesapta ve tarayıcıda çalışabilir); yalnız uygulama bu hesaba giremez.
    if (!loaded.ok && loaded.reason === 'APP_STOPPED') {
      throw new ForbiddenException({ statusCode: 403, code: 'APP_ACCESS_STOPPED', message: 'Telefon uygulamasından girişiniz durduruldu. Yöneticinize başvurun.' });
    }
    if (!loaded.ok) throw new ForbiddenException('Bu hesaba erişiminiz yok.');
    if (loaded.accountStatus === 'SUSPENDED') {
      throw new ForbiddenException('Hesap askıya alınmış.');
    }
    if (
      loaded.accountStatus === 'READ_ONLY' &&
      !SAFE_METHODS.has(req.method) &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_READ_ONLY_KEY, targets)
    ) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ACCOUNT_READ_ONLY',
        reason: loaded.statusReason ?? 'MANUAL',
        message: readOnlyMessage(loaded.statusReason),
      });
    }
    req.access = loaded.access;

    // u-merkez G10: rolü iki adımlı doğrulamayı zorunlu kılan kişi, açmadan hesaba giremez.
    if (loaded.twoFactorRequired && !twoFactorEnabled && !this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_2FA_KEY, targets)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Bu hesapta rolünüz için iki adımlı doğrulama zorunlu. Hesabım > Güvenlik bölümünden açın.',
      });
    }

    if (this.reflector.getAllAndOverride<boolean>(OWNER_ONLY_KEY, targets) && !loaded.access.isOwner) {
      throw new ForbiddenException('Bu işlemi yalnızca hesap sahibi yapabilir.');
    }

    const required = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, targets);
    if (required && !loaded.access.has(required)) throw denied(loaded.access, required);
    return true;
  }

  /**
   * Salt okunur görüntüleme isteği (destek ekibi ya da personelin gözünden
   * görme): yalnızca okuma, dışa aktarma yok, platform uçları yok. Oturum her
   * istekte veritabanından denetlenir; ardından isteğin bütün veritabanı
   * işlemleri READ ONLY açılır.
   */
  private async viewRequest(req: any, claims: ViewClaims | MemberViewClaims, context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const member = claims.typ === 'member-view';
    const code = member ? 'MEMBER_VIEW_READ_ONLY' : 'PLATFORM_VIEW_READ_ONLY';
    const deny = (message: string) => new ForbiddenException({ statusCode: 403, code, message });
    const closed = () => deny(tmsg('Bu sayfa görüntüleme sırasında açılmaz.'));
    if (this.reflector.getAllAndOverride<PlatformRule | undefined>(PLATFORM_KEY, targets)) {
      throw deny(tmsg('Görüntüleme sırasında yönetici uçları kullanılamaz.'));
    }
    // İşlem kaydına yalnızca sunucudaki yol kalıbı girer, müşteri verisi girmez.
    const path = req.route?.path;
    if (typeof path !== 'string' || !path) throw deny(tmsg('Görüntüleme şu an kullanılamıyor.'));
    if (this.reflector.getAllAndOverride<boolean>(VIEW_END_KEY, targets)) {
      // Görüntülemeyi bitirme: yalnızca oturumu kapatır, hesaba yazmaz.
      await this.openView(req, claims, path);
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw deny(tmsg('Salt okunur görüntüleme: değişiklik yapılamaz.'));
    if (viewDownload(context, path, req.query?.format)) {
      throw deny(tmsg('Salt okunur görüntüleme: dışa aktarma ve indirme kapalı.'));
    }
    const userOnly = !!this.reflector.getAllAndOverride<boolean>(USER_ONLY_KEY, targets);
    if (userOnly && !this.reflector.getAllAndOverride<boolean>(ALLOW_IN_VIEW_KEY, targets)) throw closed();
    const required = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, targets);
    // Tek işletmeyle sınırlı destek görüntülemesi de hesabın ve sahibin kendi sayfalarını açmaz.
    const limited = member || !!claims.biz;
    if (limited && !userOnly && !memberViewOpens(path, !!required)) throw closed();

    const meta = requestMetaStorage.getStore();
    // İstek bağlamı yoksa salt okunur işlem garanti edilemez: reddet.
    if (!meta) throw deny(tmsg('Görüntüleme şu an kullanılamıyor.'));
    const opened = await this.openView(req, claims, path);
    req.userId = claims.sub;
    req.emailVerified = true;
    // Bundan sonra bu istekteki bütün veritabanı işlemleri salt okunur.
    meta.readOnly = true;
    meta.readOnlyCode = code;
    if (userOnly) return true;

    const access = opened ?? (await this.supportAccess(claims));
    req.access = access;
    if (this.reflector.getAllAndOverride<boolean>(OWNER_ONLY_KEY, targets) && !access.isOwner) {
      throw new ForbiddenException('Bu işlemi yalnızca hesap sahibi yapabilir.');
    }
    if (required && !access.has(required)) throw denied(access, required);
    return true;
  }

  /** Görüntülemeyi denetler ve isteğe yazar. Personelin gözünden görmede kesişen yetkiyi de döner. */
  private async openView(req: any, claims: ViewClaims | MemberViewClaims, path: string): Promise<Access | null> {
    const account = req.headers['x-account-id'];
    if (claims.typ === 'member-view') {
      const { view, access } = await this.memberViews.validate(claims, account, path);
      req.memberView = view;
      return access;
    }
    req.platformView = await this.platformViews.validate(claims, account, { method: req.method, path });
    return null;
  }

  private async supportAccess(claims: ViewClaims | MemberViewClaims): Promise<Access> {
    const loaded = await this.accessService.load(claims.sub, claims.acc);
    if (!loaded.ok) throw new ForbiddenException('Bu hesaba erişiminiz yok.');
    if (claims.typ !== 'view' || !claims.biz) return loaded.access;
    return loaded.access.withinBusiness(claims.biz, claims.vid, PRIVATE_PERMISSIONS);
  }
}

/** İzin yoksa 403. İzin rolde var ama modülü kapalıysa ayrı kod: arayüz "modül kapalı" gösterir. */
function denied(access: Access, permission: string) {
  const module = access.blockedByModule(permission);
  if (module) return moduleDisabled(module);
  return new ForbiddenException('Bu işlem için yetkiniz yok.');
}

function readOnlyMessage(reason?: string) {
  if (reason === 'TRIAL_ENDED') return tmsg('Deneme süresi bitti; hesap salt okunur. Hesap sahibi abonelik başlatınca devam edebilirsiniz.');
  if (reason === 'CLOSING') return tmsg('Hesap kapatılıyor; silinene kadar salt okunur. Hesap sahibi kapatma talebini geri alabilir.');
  if (reason === 'SUBSCRIPTION_ENDED') return tmsg('Abonelik sona erdi; hesap salt okunur. Hesap sahibi aboneliği yenileyince devam edebilirsiniz.');
  return tmsg('Hesap salt okunur durumda.');
}
