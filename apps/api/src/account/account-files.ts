/**
 * 54. aşama dosyaları: işletme logosu ve destek talebi ekleri. Görev
 * fotoğraflarıyla aynı düzen (src/workforce/task-photo-storage.ts):
 *
 *   <UPLOAD_DIR>/<hesap>/settings/logo/<işletme>/<dosya>.<uzantı>
 *   <UPLOAD_DIR>/<hesap>/support/<talep>/<dosya>.<uzantı>
 *   <UPLOAD_DIR>/<hesap>/mobile/<işletme>/<dosya>.webp|mp4|webm (müşteri uygulaması, mobile-files.ts)
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı yolda hiç kullanılmaz. Hesap kalıcı silinince hesap
 * klasörü bütünüyle silinir (TaskPhotoStorage.removeAccount).
 */
import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  PayloadTooLargeException,
  Type,
  mixin,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Observable } from 'rxjs';

import { detectImage, uploadRoot } from '../workforce/task-photo-storage';
import { tmsg } from '../i18n/msg';

const MB = 1024 * 1024;
/** Logo en çok 1 MB. */
export const LOGO_MAX_BYTES = 1 * MB;
/** Vergi levhası en çok 5 MB. */
export const TAX_CERTIFICATE_MAX_BYTES = 5 * MB;
/** Destek eki en çok 10 MB. */
export const SUPPORT_FILE_MAX_BYTES = 10 * MB;

export type AccountFileMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'application/pdf';

/** Dosyanın gerçek türü ilk baytlarından: görsel (GIF dahil) ya da PDF. SVG kabul edilmez. */
export function detectSupportFile(buf: Buffer): { mime: AccountFileMime; ext: string } | null {
  const image = detectImage(buf);
  if (image) return image;
  if (buf.length >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) return { mime: 'image/gif', ext: 'gif' };
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/(settings\/logo|settings\/tax-certificate|support|mobile)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|gif|pdf|mp4|webm)$/i;

@Injectable()
export class AccountFileStorage {
  private readonly logger = new Logger('AccountFileStorage');

  /** Dosyanın yolu; büyük dosya belleğe alınmadan parça parça gönderilir. */
  pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = uploadRoot();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static logoKey(accountId: string, businessId: string, fileId: string, ext: string) {
    for (const id of [accountId, businessId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/settings/logo/${businessId}/${fileId}.${ext}`;
  }

  static taxCertificateKey(accountId: string, businessId: string, fileId: string, ext: string) {
    for (const id of [accountId, businessId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/settings/tax-certificate/${businessId}/${fileId}.${ext}`;
  }

  static supportKey(accountId: string, ticketId: string, fileId: string, ext: string) {
    for (const id of [accountId, ticketId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/support/${ticketId}/${fileId}.${ext}`;
  }

  static mobileKey(accountId: string, businessId: string, fileId: string, ext: 'webp' | 'mp4' | 'webm' = 'webp') {
    for (const id of [accountId, businessId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/mobile/${businessId}/${fileId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  /** Dosyayı siler; hata olursa yalnızca günlüğe yazar. */
  async remove(key: string | null | undefined): Promise<void> {
    if (!key) return;
    await rm(this.pathOf(key), { force: true }).catch((e) => this.logger.warn(`Dosya silinemedi: ${(e as Error).message}`));
  }
}

/** Tek dosyalık yükleme (`file` alanı); sınır aşılırsa Türkçe 413 (FILE_TOO_LARGE). */
export function singleFileUpload(maxBytes: number): Type<NestInterceptor> {
  @Injectable()
  class SingleFileUpload implements NestInterceptor {
    private readonly inner: NestInterceptor;
    constructor() {
      const Mixin = FileInterceptor('file', { limits: { fileSize: maxBytes, files: 1, fields: 10, parts: 11 } }) as Type<NestInterceptor>;
      this.inner = new Mixin();
    }
    async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      try {
        return await this.inner.intercept(ctx, next);
      } catch (e) {
        if (e instanceof PayloadTooLargeException) {
          throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb: Math.round(maxBytes / MB) }) });
        }
        throw e;
      }
    }
  }
  return mixin(SingleFileUpload);
}

/** Çok dosyalık yükleme: `files` alanı; eski ekranın tek `file` alanı da geçer. Dosyaları `uploadedFiles` toplar. */
export function multiFileUpload(maxBytes: number, maxFiles: number): Type<NestInterceptor> {
  @Injectable()
  class MultiFileUpload implements NestInterceptor {
    private readonly inner: NestInterceptor;
    constructor() {
      const Mixin = FileFieldsInterceptor([{ name: 'file', maxCount: 1 }, { name: 'files', maxCount: maxFiles + 1 }], {
        limits: { fileSize: maxBytes, files: maxFiles, fields: 12, parts: maxFiles + 13 },
      }) as Type<NestInterceptor>;
      this.inner = new Mixin();
    }
    async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      try {
        return await this.inner.intercept(ctx, next);
      } catch (e) {
        if (e instanceof PayloadTooLargeException) {
          throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Dosya en fazla {mb} MB olabilir.', { mb: Math.round(maxBytes / MB) }) });
        }
        if (e instanceof BadRequestException && /^too many files/i.test(e.message)) throw new BadRequestException(tmsg('En fazla {n} dosya eklenir.', { n: maxFiles }));
        throw e;
      }
    }
  }
  return mixin(MultiFileUpload);
}

export interface UploadedFileFields {
  file?: { buffer: Buffer; originalname: string; size: number }[];
  files?: { buffer: Buffer; originalname: string; size: number }[];
}
export const uploadedFiles = (f: UploadedFileFields | undefined) => [...(f?.file ?? []), ...(f?.files ?? [])];

/** Dosyayı güvenli başlıklarla gönderir (betik çalışmaz, ortak önbellekte tutulmaz). */
export function sendStoredFile(res: Response, file: { data: Buffer; mime: string; name: string }, cache = 'private, no-store') {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(file.data.length));
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.end(file.data);
}
