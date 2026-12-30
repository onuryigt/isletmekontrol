import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const PLATFORM_KEY = 'auth:platform';
export const ALLOW_IN_VIEW_KEY = 'auth:allowInView';
export const VIEW_END_KEY = 'auth:platformViewEnd';

export type PlatformRoleKey = 'ADMIN' | 'SUPPORT' | 'OPERATIONS';

export interface PlatformRule {
  /** ADMIN her role, ANY tüm etkin personele izin verir. */
  role: PlatformRoleKey | 'ANY';
  /**
   * true (varsayılan): 2FA ile açılmış yönetici oturumu (`X-Platform-Session`)
   * gerekir. false: yalnızca platform yöneticisi olmak yeter (2FA kurulumu).
   */
  session: boolean;
}

/** Platform yöneticisi ucu. Hesap seçilmez; hesaplar arası çalışır. */
export const PlatformOnly = (role: PlatformRule['role'] = 'SUPPORT', opts: { session?: boolean } = {}) =>
  SetMetadata(PLATFORM_KEY, { role, session: opts.session ?? true } satisfies PlatformRule);

/**
 * Hesap seçmeyen (`@UserOnly`) ama salt okunur görüntülemede de açılan uç
 * (yalnızca `GET /me`: arayüzün açılması için).
 */
export const AllowInPlatformView = () => SetMetadata(ALLOW_IN_VIEW_KEY, true);

/**
 * Görüntülemeyi bitiren uç: görüntüleme jetonuyla çağrılan tek yazma isteği
 * (görüntülenen hesaba değil, yalnızca görüntüleme oturumuna yazar).
 */
export const PlatformViewEnd = () => SetMetadata(VIEW_END_KEY, true);

export interface PlatformActor {
  userId: string;
  role: PlatformRoleKey;
  sessionVersion?: number;
}

export interface PlatformViewContext {
  sessionId: string;
  adminUserId: string;
  accountId: string;
  /** Doluysa görüntüleme bu işletmeyle sınırlıdır. */
  businessId: string | null;
  expiresAt: Date;
}

/** Platform ucunda yönetici. */
export const CurrentPlatformAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): PlatformActor => {
  return ctx.switchToHttp().getRequest().platform;
});

/** Salt okunur görüntüleme içindeki istekte oturum bilgisi; değilse undefined. */
export const CurrentPlatformView = createParamDecorator((_: unknown, ctx: ExecutionContext): PlatformViewContext | undefined => {
  return ctx.switchToHttp().getRequest().platformView;
});
