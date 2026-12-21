import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { tmsg } from '../i18n/msg';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { maxPhotoBytes } from './task-photo-storage';

/**
 * Görev fotoğrafı yükleme (`multipart/form-data`, alan adı `photo`).
 * Dosya belleğe alınır; boyut sınırı aşılırsa yükleme okunurken kesilir ve
 * Türkçe bir 413 döner.
 */
@Injectable()
export class TaskPhotoUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('photo', { limits: { fileSize: maxPhotoBytes(), files: 1, fields: 5, parts: 6 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        const mb = Math.round(maxPhotoBytes() / 1024 / 1024);
        throw new PayloadTooLargeException({ statusCode: 413, code: 'PHOTO_TOO_LARGE', message: tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb }) });
      }
      throw e;
    }
  }
}
