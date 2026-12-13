/**
 * Gider belgelerinin (fiş, fatura fotoğrafı ya da PDF) sunucu diskinde
 * saklanması. Görev fotoğraflarıyla aynı kök ve aynı kurallar:
 *
 *   <UPLOAD_DIR>/<hesap>/finance/<kayıt>/<belge>.<uzantı>
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı kullanılmaz. Dosyalar doğrudan sunulmaz: API yetkiyi
 * denetleyip kendisi okur. Hesap kalıcı silinince hesabın klasörü (bunlar
 * dahil) `TaskPhotoStorage.removeAccount` ile silinir.
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { detectImage, maxPhotoBytes, uploadRoot } from '../workforce/task-photo-storage';

export interface DetectedDocument {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
}

/** Dosyanın gerçek türü (ilk baytlarından): JPEG, PNG, WebP ya da PDF. */
export function detectDocument(buf: Buffer): DetectedDocument | null {
  const image = detectImage(buf);
  if (image) return image;
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/finance\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;

/** Belge boyut sınırı görev fotoğrafıyla aynıdır (varsayılan 8 MB). */
export const maxDocumentBytes = maxPhotoBytes;

@Injectable()
export class FinanceDocumentStorage {
  private readonly logger = new Logger('FinanceDocumentStorage');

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

  static keyFor(accountId: string, ownerId: string, documentId: string, ext: string): string {
    for (const id of [accountId, ownerId, documentId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/finance/${ownerId}/${documentId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Belge dosyası silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }
}
