/**
 * Geri çağırma belgelerinin (tedarikçi yazısı, resmî yazı, laboratuvar sonucu,
 * fotoğraf) sunucu diskinde saklanması. Zayi fotoğraflarıyla aynı kök ve kurallar:
 *
 *   <UPLOAD_DIR>/<hesap>/stock-recalls/<geri çağırma>/<belge>.<uzantı>
 *
 * Yollar yalnızca UUID'lerden kurulur. Dosyalar doğrudan sunulmaz: API yetkiyi
 * denetleyip kendisi okur. Hesap kalıcı silinince hesabın klasörü (bunlar dahil)
 * `TaskPhotoStorage.removeAccount` ile silinir.
 */
import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Observable } from 'rxjs';

import { detectImage, uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/stock-recalls\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/i;

/** Belge başına en büyük boyut: 10 MB. */
export const MAX_RECALL_DOC_BYTES = 10 * 1024 * 1024;
/** Bir geri çağırmada en fazla kaç belge olabilir. */
export const MAX_RECALL_DOCS = 20;

export interface DetectedDoc {
  mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'pdf' | 'jpg' | 'png' | 'webp';
}

/** Dosyanın gerçek türü (ilk baytlarından): PDF, JPEG, PNG ya da WebP. */
export function detectRecallDoc(buf: Buffer): DetectedDoc | null {
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return detectImage(buf);
}

/** Yüklenen dosyanın adı: yol ve denetim karakterleri atılır, 200 karaktere kısaltılır. */
export function cleanFileName(raw: string | undefined, ext: string): string {
  let name = raw ?? '';
  // Çok parçalı yüklemede ad latin1 okunur; UTF-8 olarak çözülebiliyorsa düzelt.
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  if (!utf8.includes('\uFFFD')) name = utf8;
  name = name
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) name = `belge.${ext}`;
  return name.length > 200 ? name.slice(0, 200) : name;
}

@Injectable()
export class StockRecallDocsStorage {
  private readonly logger = new Logger('StockRecallDocsStorage');

  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = uploadRoot();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static keyFor(accountId: string, recallId: string, docId: string, ext: string): string {
    for (const id of [accountId, recallId, docId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/stock-recalls/${recallId}/${docId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    try {
      await rm(this.pathOf(key), { force: true });
    } catch (e) {
      this.logger.warn(`Geri çağırma belgesi silinemedi (${key}): ${(e as Error).message}`);
    }
  }
}

/**
 * Belge yükleme (`multipart/form-data`, alan adı `file`). Dosya belleğe alınır;
 * 10 MB aşılırsa yükleme okunurken kesilir ve Türkçe bir 413 döner.
 */
@Injectable()
export class RecallDocUploadInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: MAX_RECALL_DOC_BYTES, files: 1, fields: 5, parts: 6 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: 'Belge en fazla 10 MB olabilir.' });
      }
      throw e;
    }
  }
}
