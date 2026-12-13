/**
 * Denetim fotoğraflarının sunucu diskinde saklanması (44. aşama). Görev
 * fotoğraflarıyla aynı kök klasör ve kurallar:
 *
 *   <UPLOAD_DIR>/<hesap>/inspections/<denetim>/<foto>.<uzantı>
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur. Dosyalar
 * doğrudan sunulmaz: API yetkiyi denetleyip kendisi okur.
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/inspections\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

@Injectable()
export class InspectionPhotoStorage {
  private readonly logger = new Logger('InspectionPhotoStorage');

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

  static keyFor(accountId: string, inspectionId: string, photoId: string, ext: string): string {
    for (const id of [accountId, inspectionId, photoId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/inspections/${inspectionId}/${photoId}.${ext}`;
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
        this.logger.warn(`Denetim fotoğrafı silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }

  async removeInspection(accountId: string, inspectionId: string): Promise<void> {
    if (!UUID_RE.test(accountId) || !UUID_RE.test(inspectionId)) return;
    await rm(join(this.root(), accountId, 'inspections', inspectionId), { recursive: true, force: true }).catch((e) =>
      this.logger.warn(`Denetim fotoğrafları silinemedi (${inspectionId}): ${(e as Error).message}`),
    );
  }
}
