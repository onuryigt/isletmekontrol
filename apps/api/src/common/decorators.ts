import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import type { PermissionKey } from '../access/permissions';
import type { UsedSession } from '../account/member-session-gate';

export const PUBLIC_KEY = 'auth:public';
export const USER_ONLY_KEY = 'auth:userOnly';
export const PERMISSION_KEY = 'auth:permission';
export const OWNER_ONLY_KEY = 'auth:ownerOnly';
export const ALLOW_READ_ONLY_KEY = 'auth:allowWhenReadOnly';
export const VERIFIED_EMAIL_KEY = 'auth:verifiedEmail';
export const SIGN_OUT_KEY = 'auth:signOut';

/** Kimlik istemeyen uç (kayıt, giriş). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Giriş yapmış kullanıcı yeter, hesap seçmek gerekmez (hesap listesi, yeni hesap). */
export const UserOnly = () => SetMetadata(USER_ONLY_KEY, true);

/**
 * Uç bu izni (herhangi bir kapsamda) ister. Kapsamın hedefi kapsayıp
 * kapsamadığı servis içinde, hedef kayıt bilindiğinde ayrıca kontrol edilir.
 */
export const RequirePermission = (permission: PermissionKey) =>
  SetMetadata(PERMISSION_KEY, permission);

/** Yalnızca hesap sahibi (sahip rolündeki üye). Abonelik ve ödeme uçları. */
export const OwnerOnly = () => SetMetadata(OWNER_ONLY_KEY, true);

/**
 * Hesap salt okunurken de yazmaya izin verilen uç. Yalnızca abonelik
 * uçları: deneme ya da abonelik bitince sahip ödeme yapabilmeli.
 */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY_KEY, true);

/**
 * Uç doğrulanmış e-posta ister: davet göndermek, abonelik başlatmak, yeni
 * hesap açmak. Doğrulanmamışsa 403 `EMAIL_NOT_VERIFIED`.
 */
export const RequireVerifiedEmail = () => SetMetadata(VERIFIED_EMAIL_KEY, true);

/**
 * Yalnızca çıkış ucu: süresi dolmuş jeton da kendi oturumunu kapatabilir
 * (`TokenVerifier.verifyForSignOut`). Başka uca konmaz.
 */
export const SignOut = () => SetMetadata(SIGN_OUT_KEY, true);

/** Hesap seçilmiş isteklerde üyenin yetkisi (`Access`). */
export const CurrentAccess = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().access;
});

/** Giriş yapmış kullanıcının kimliği. */
export const CurrentUserId = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().userId;
});

/** Jetondaki oturum kimliği (54. aşama). Eski jetonlarda yok. */
export const CurrentSessionId = createParamDecorator((_: unknown, ctx: ExecutionContext): string | undefined => {
  return ctx.switchToHttp().getRequest().sessionId;
});

/** Jetonun oturumu ve açılış anı (hesaptaki kullanım denetimi için, bkz. `member-session-gate`). */
export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext): UsedSession | undefined => {
  return ctx.switchToHttp().getRequest().session;
});
