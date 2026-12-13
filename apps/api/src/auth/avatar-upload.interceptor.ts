import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { MAX_AVATAR_BYTES } from './avatar-storage';

/**
 * Profil fotoğrafı yükleme (`multipart/form-data`, alan adı `file`). Dosya
 * belleğe alınır; 2 MB aşılırsa Türkçe bir 413 döner.
 */
@Injectable()
export class AvatarUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES, files: 1, fields: 2, parts: 3 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Profil fotoğrafı en fazla 2 MB olabilir.' });
      }
      throw e;
    }
  }
}
