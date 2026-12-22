/**
 * Kişi oturumunun kodlu 401 yanıtları. Bu iki kod isteğin hiçbir şey yazmadan
 * reddedildiğini söyler; web isteği yeni jetonla bir kez daha gönderebilir.
 * Yalnızca jeton doğrulamasında ve oturum yenilemede kullanılır: işlemin
 * ortasında atılan bir 401'e bu kodlar verilmez.
 */
import { UnauthorizedException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';

/** Jetonun ya da oturumun süresi doldu. */
export const sessionExpired = () =>
  new UnauthorizedException({ statusCode: 401, code: 'SESSION_EXPIRED', message: 'Oturumunuzun süresi doldu, yeniden giriş yapın.' });

/** Oturum bilerek kapatıldı: çıkış, başka cihazdan kapatma, parola değişikliği ya da hesabı silme. */
export const sessionEnded = (message = tmsg('Oturum kapatıldı, yeniden giriş yapın.')) =>
  new UnauthorizedException({ statusCode: 401, code: 'SESSION_ENDED', message });
