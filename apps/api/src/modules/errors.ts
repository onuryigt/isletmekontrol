import { ForbiddenException } from '@nestjs/common';

import { getModule, ModuleKey } from './modules';

/** Modül kapalıyken dönen 403. `code: MODULE_DISABLED`, `module`: modül anahtarı. */
export function moduleDisabled(module: ModuleKey) {
  const label = getModule(module)?.label ?? module;
  return new ForbiddenException({
    statusCode: 403,
    code: 'MODULE_DISABLED',
    module,
    message: `${label} modülü kapalı. Hesap sahibi Ayarlar > Modüller sayfasından açabilir.`,
  });
}
