/**
 * Onaya sunulan belgelerin ek dosyaları (45. aşama). Görev fotoğraflarıyla
 * aynı yükleme klasörünü kullanır (`UPLOAD_DIR`, bkz. task-photo-storage.ts):
 *
 *   <UPLOAD_DIR>/<hesap>/documents/<belge>/<dosya>.<uzantı>
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı yola hiç girmez (yalnızca gösterim için saklanır).
 * Dosyalar doğrudan sunulmaz: API yetkiyi denetleyip kendisi okur. Hesap
 * kalıcı silinince hesap klasörü bütünüyle silinir (TaskPhotoStorage.removeAccount).
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { detectImage, uploadRoot } from '../workforce/task-photo-storage';

export interface DetectedFile {
  mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'pdf' | 'jpg' | 'png' | 'webp';
}

/** Dosyanın gerçek türü (ilk baytlarından). Tarayıcının söylediği türe ve uzantıya güvenilmez. */
export function detectDocumentFile(buf: Buffer): DetectedFile | null {
  if (buf.length >= 5 && buf.toString('latin1', 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return detectImage(buf);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/i;

const MB = 1024 * 1024;
/** Varsayılan en büyük belge dosyası: 10 MB. `ACK_FILE_MAX_MB` ile değişir (1–25). */
export function maxDocumentFileBytes(): number {
  const n = Number(process.env.ACK_FILE_MAX_MB ?? '');
  return Number.isFinite(n) && n >= 1 && n <= 25 ? Math.round(n * MB) : 10 * MB;
}

@Injectable()
export class AckFileStorage {
  private readonly logger = new Logger('AckFileStorage');

  /** Testler kendi geçici klasörünü verebilir. */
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

  static keyFor(accountId: string, documentId: string, fileId: string, ext: string): string {
    for (const id of [accountId, documentId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/documents/${documentId}/${fileId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    // wx: aynı adla bir dosyanın üstüne asla yazma.
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  /** Dosyaları siler; hata olursa yalnızca günlüğe yazar. */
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
