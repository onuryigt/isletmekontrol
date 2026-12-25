import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { maxDocumentBytes } from './finance-document-storage';
import { tmsg } from '../i18n/msg';

/**
 * Gider belgesi yükleme (`multipart/form-data`, alan adı `file`). Dosya
 * belleğe alınır; boyut sınırı aşılırsa Türkçe bir 413 döner.
 */
@Injectable()
export class FinanceDocumentUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: maxDocumentBytes(), files: 1, fields: 8, parts: 9 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        const mb = Math.round(maxDocumentBytes() / 1024 / 1024);
        throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: tmsg('Belge en fazla {mb} MB olabilir.', { mb }) });
      }
      throw e;
    }
  }
}
