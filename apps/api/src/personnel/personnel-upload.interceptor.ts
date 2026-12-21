import { tmsg } from '../i18n/msg';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { maxPersonnelFileBytes } from './personnel-file-storage';

/**
 * Özlük dosyası yükleme (`multipart/form-data`, alan adı `file`): personel
 * fotoğrafı ya da belge taraması. Dosya belleğe alınır; boyut sınırı
 * aşılırsa Türkçe bir 413 döner.
 */
@Injectable()
export class PersonnelUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: maxPersonnelFileBytes(), files: 1, fields: 5, parts: 6 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        const mb = Math.round(maxPersonnelFileBytes() / 1024 / 1024);
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb }) });
      }
      throw e;
    }
  }
}
