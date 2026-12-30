import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { maxDocumentBytes } from '../finance/finance-document-storage';
import { tmsg } from '../i18n/msg';
import { MAX_FILES } from './file-question';

/**
 * Asistana sorulan dosyalar (`multipart/form-data`, alan adı `file`; aynı ad
 * birden çok kez gönderilebilir). Belleğe alınır, diske yazılmaz.
 */
@Injectable()
export class QuestionFilesInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FilesInterceptor('file', MAX_FILES, { limits: { fileSize: maxDocumentBytes(), files: MAX_FILES, fields: 8, parts: 8 + MAX_FILES } }) as Type<NestInterceptor>;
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
