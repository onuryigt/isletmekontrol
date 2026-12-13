/**
 * Personel ödemesi belgeleri (dekont, makbuz, bordro görseli ya da PDF).
 * Gider belgeleriyle aynı kök ve aynı kurallar, ayrı klasör:
 *
 *   <UPLOAD_DIR>/<hesap>/staff-payments/<kayıt>/<belge>.<uzantı>
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur. Dosyalar
 * doğrudan sunulmaz; API yetkiyi denetleyip kendisi okur. Hesap kalıcı
 * silinince hesabın klasörü (bunlar dahil) bütünüyle silinir.
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/staff-payments\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;

@Injectable()
export class StaffPaymentStorage {
  private readonly logger = new Logger('StaffPaymentStorage');

  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = uploadRoot();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static keyFor(accountId: string, entryId: string, documentId: string, ext: string): string {
    for (const id of [accountId, entryId, documentId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/staff-payments/${entryId}/${documentId}.${ext}`;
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
