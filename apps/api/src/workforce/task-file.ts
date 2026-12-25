import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Observable } from 'rxjs';

import { safeFileName } from '../ack-documents/ack';
import { detectDocumentFile, DetectedFile } from '../ack-documents/ack-file-storage';
import { checkPdf } from '../common/pdf-check';
import { tmsg } from '../i18n/msg';

/** Göreve eklenen dosyaların sınırları. */
export const TASK_FILES = {
  max: 5,
  maxBytes: 10 * 1024 * 1024,
  types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
} as const;

export interface UploadedTaskFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

/** Dosyanın türünü içeriğinden bulur; tanınmayan, sahte ya da zararlı dosyayı reddeder. */
export function inspectTaskFile(file: UploadedTaskFile): DetectedFile & { name: string } {
  const kind = detectDocumentFile(file.buffer);
  const verdict = kind?.ext === 'pdf' ? checkPdf(file.buffer) : 'ok';
  if (!kind || verdict === 'invalid') throw new BadRequestException({ statusCode: 400, code: 'FILE_TYPE', message: 'Yalnız PDF, JPEG, PNG ya da WebP dosyası eklenebilir. Dosyanın içeriği bu türlerden biri değil.' });
  if (verdict === 'unsafe') throw new BadRequestException({ statusCode: 400, code: 'FILE_UNSAFE', message: 'Bu PDF betik, gömülü dosya ya da parola taşıyor; eklenemez. Belgeyi yeniden PDF olarak yazdırıp ekleyin.' });
  // Tarayıcı dosya adını latin1 olarak iletir; ad yalnız gösterim içindir, yola girmez. Bölünmüş emoji parçası atılır.
  const original = file.originalname ? Buffer.from(file.originalname, 'latin1').toString('utf8') : undefined;
  return { ...kind, name: safeFileName(original, kind.ext).replace(/\p{Cs}/gu, '') };
}

/** Görev dosyası yükleme (`multipart/form-data`, alan adı `file`); sınır aşılırsa yükleme okunurken kesilir. */
@Injectable()
export class TaskFileUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: TASK_FILES.maxBytes, files: 1, fields: 5, parts: 6 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb: TASK_FILES.maxBytes / 1024 / 1024 }) });
      }
      throw e;
    }
  }
}
