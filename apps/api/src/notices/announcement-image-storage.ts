/**
 * Duyuru ve duyuru şablonu görselleri (42. aşama). Görev fotoğraflarıyla
 * aynı yükleme klasörünü kullanır (`UPLOAD_DIR`, bkz. task-photo-storage.ts):
 *
 *   <UPLOAD_DIR>/<hesap>/announcements/<dosya>.<uzantı>
 *
 * Yol yalnızca veritabanının ürettiği UUID'lerden kurulur. Dosyalar
 * doğrudan sunulmaz: API yetkiyi denetleyip kendisi okur. Hesap kalıcı
 * silinince hesap klasörü bütünüyle silinir (TaskPhotoStorage.removeAccount).
 */
import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Observable } from 'rxjs';

import { detectImage, uploadRoot } from '../workforce/task-photo-storage';

export { detectImage };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/announcements\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

/** Duyuru görseli en çok 5 MB. */
export const MAX_ANNOUNCEMENT_IMAGE_BYTES = 5 * 1024 * 1024;

@Injectable()
export class AnnouncementImageStorage {
  private readonly logger = new Logger('AnnouncementImages');

  root(): string {
    return uploadRoot();
  }

  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = this.root();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static newKey(accountId: string, ext: string): string {
    if (!UUID_RE.test(accountId)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/announcements/${randomUUID()}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  /** Görseli yeni bir anahtarla kopyalar (şablondan duyuruya, duyurudan şablona). */
  async copy(accountId: string, key: string): Promise<string> {
    const data = await this.read(key);
    const ext = key.slice(key.lastIndexOf('.') + 1);
    const next = AnnouncementImageStorage.newKey(accountId, ext);
    await this.save(next, data);
    return next;
  }

  async remove(keys: (string | null | undefined)[]): Promise<void> {
    for (const key of keys) {
      if (!key) continue;
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Duyuru görseli silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }
}

/**
 * Görsel yükleme (`multipart/form-data`, alan adı `file`). Boyut sınırı
 * aşılırsa yükleme okunurken kesilir ve Türkçe bir 413 döner.
 */
@Injectable()
export class AnnouncementImageInterceptor implements NestInterceptor {
  private readonly inner: NestInterceptor;

  constructor() {
    const Mixin = FileInterceptor('file', { limits: { fileSize: MAX_ANNOUNCEMENT_IMAGE_BYTES, files: 1, fields: 2, parts: 3 } }) as Type<NestInterceptor>;
    this.inner = new Mixin();
  }

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(ctx, next);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Görsel en fazla 5 MB olabilir.' });
      }
      throw e;
    }
  }
}
