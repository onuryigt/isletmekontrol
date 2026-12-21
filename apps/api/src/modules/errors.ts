import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';

import { getModule, ModuleKey } from './modules';
import { tmsg } from '../i18n/msg';

/** Modül kapalıyken dönen 403. `code: MODULE_DISABLED`, `module`: modül anahtarı. */
export function moduleDisabled(module: ModuleKey) {
  const label = getModule(module)?.label ?? module;
  return new ForbiddenException({
    statusCode: 403,
    code: 'MODULE_DISABLED',
    module,
    message: tmsg('{modul} modülü kapalı. Hesap sahibi Ayarlar > Modüller sayfasından açabilir.', { modul: label }),
  });
}

/** Satın alınmamış modülü açma isteği: 402 `MODULE_NOT_PURCHASED`. */
export function moduleNotPurchased(module: ModuleKey) {
  const label = getModule(module)?.label ?? module;
  return new HttpException(
    {
      statusCode: HttpStatus.PAYMENT_REQUIRED,
      code: 'MODULE_NOT_PURCHASED',
      module,
      message: tmsg('{modul} modülü aboneliğinizde yok. Hesap sahibi Abonelik sayfasından ekleyebilir.', { modul: label }),
    },
    HttpStatus.PAYMENT_REQUIRED,
  );
}
