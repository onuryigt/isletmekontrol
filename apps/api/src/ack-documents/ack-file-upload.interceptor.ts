import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { maxDocumentFileBytes } from './ack-file-storage';
import { tmsg } from '../i18n/msg';

/**
 * Belge eki yükleme (`multipart/form-data`, alan adı `file`). Dosya belleğe
 * alınır; boyut sınırı aşılırsa yükleme okunurken kesilir ve Türkçe bir 413 döner.
 */
@Injectable()
export class AckFileUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: maxDocumentFileBytes(), files: 1, fields: 5, parts: 6 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        const mb = Math.round(maxDocumentFileBytes() / 1024 / 1024);
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb }) });
      }
      throw e;
    }
  }
}
