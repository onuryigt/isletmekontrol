import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

import type { PermissionKey } from '../access/permissions';

export const PUBLIC_KEY = 'auth:public';
export const USER_ONLY_KEY = 'auth:userOnly';
export const PERMISSION_KEY = 'auth:permission';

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

/** Hesap seçilmiş isteklerde üyenin yetkisi (`Access`). */
export const CurrentAccess = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().access;
});

/** Giriş yapmış kullanıcının kimliği. */
export const CurrentUserId = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().userId;
});
