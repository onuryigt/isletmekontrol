/**
 * Özlük dosyasındaki dosyaların (personel fotoğrafı, belge taraması) sunucu
 * diskinde saklanması (39. aşama). Görev fotoğraflarıyla aynı düzen
 * (src/workforce/task-photo-storage.ts): harici bulut hesabı gerekmez,
 * dosyalar `UPLOAD_DIR` altında hesap klasöründe durur:
 *
 *   <UPLOAD_DIR>/<hesap>/personnel/<üyelik>/<dosya>.<uzantı>
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı yolda hiç kullanılmaz. Dosyalar doğrudan sunulmaz: API
 * yetkiyi denetleyip kendisi okur. Hesap kalıcı silinince hesap klasörü
 * bütünüyle silinir (TaskPhotoStorage.removeAccount).
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { detectImage, uploadRoot } from '../workforce/task-photo-storage';

export interface DetectedFile {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
}

/** Dosyanın gerçek türü (ilk baytlarından): görsel ya da PDF. */
export function detectDocumentFile(buf: Buffer): DetectedFile | null {
  const image = detectImage(buf);
  if (image) return image;
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/personnel\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;

const MB = 1024 * 1024;
/** Varsayılan en büyük dosya: 8 MB. `PERSONNEL_FILE_MAX_MB` ile değişir (1-25). */
export function maxPersonnelFileBytes(): number {
  const n = Number(process.env.PERSONNEL_FILE_MAX_MB ?? '');
  return Number.isFinite(n) && n >= 1 && n <= 25 ? Math.round(n * MB) : 8 * MB;
}

export interface UploadedFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

@Injectable()
export class PersonnelFileStorage {
  private readonly logger = new Logger('PersonnelFileStorage');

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

  static keyFor(accountId: string, membershipId: string, fileId: string, ext: string): string {
    for (const id of [accountId, membershipId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/personnel/${membershipId}/${fileId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  /** Dosyaları siler; hata olursa yalnızca günlüğe yazar (anahtar kişisel veri içermez). */
  async remove(keys: (string | null | undefined)[]): Promise<void> {
    for (const key of keys) {
      if (!key) continue;
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Özlük dosyası silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }

  /** Bir kişinin bütün özlük dosyalarını siler (üyelik hesaptan çıkarılınca ya da kişi hesabını silince). */
  async removeMember(accountId: string, membershipId: string): Promise<void> {
    if (!UUID_RE.test(accountId) || !UUID_RE.test(membershipId)) return;
    await rm(join(this.root(), accountId, 'personnel', membershipId), { recursive: true, force: true }).catch((e) =>
      this.logger.warn(`Kişinin özlük dosyaları silinemedi (${membershipId}): ${(e as Error).message}`),
    );
  }
}
