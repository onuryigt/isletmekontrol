/**
 * Görev fotoğraflarının sunucu diskinde saklanması (31. aşama).
 *
 * Harici bulut hesabı gerekmez: dosyalar `UPLOAD_DIR` altında, hesap
 * bazında ayrı klasörlerde durur:
 *
 *   <UPLOAD_DIR>/<hesap>/tasks/<görev>/<foto>.<uzantı>
 *
 * Göreve eklenen dosyalar (task-file.ts) aynı klasördedir.
 *
 * Yollar yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı hiç kullanılmaz. Dosyalar doğrudan sunulmaz: API
 * yetkiyi denetleyip kendisi okur (bkz. TasksService.photoFile).
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

export interface DetectedImage {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
}

/** Dosyanın gerçek türü (ilk baytlarından). Tarayıcının söylediği türe güvenilmez. */
export function detectImage(buf: Buffer): DetectedImage | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/tasks\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/i;

const MB = 1024 * 1024;
/** Varsayılan en büyük fotoğraf: 8 MB. `TASK_PHOTO_MAX_MB` ile değişir (1–25). */
export function maxPhotoBytes(): number {
  const n = Number(process.env.TASK_PHOTO_MAX_MB ?? '');
  return Number.isFinite(n) && n >= 1 && n <= 25 ? Math.round(n * MB) : 8 * MB;
}

/** Bir görevde en fazla kaç fotoğraf olabilir. */
export const MAX_PHOTOS_PER_TASK = 5;

export function uploadRoot(): string {
  return resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'data', 'uploads'));
}

@Injectable()
export class TaskPhotoStorage {
  private readonly logger = new Logger('TaskPhotoStorage');

  /** Testler kendi geçici klasörünü verebilir. */
  root(): string {
    return uploadRoot();
  }

  /** Anahtarı mutlak yola çevirir; kök dışına çıkan ya da biçimi bozuk anahtarı reddeder. */
  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = this.root();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static keyFor(accountId: string, taskId: string, photoId: string, ext: string): string {
    for (const id of [accountId, taskId, photoId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/tasks/${taskId}/${photoId}.${ext}`;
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

  /** Dosyaları siler; hata olursa yalnızca günlüğe yazar (veritabanı kaydı zaten gitmiştir). */
  async remove(keys: string[]): Promise<void> {
    for (const key of keys) {
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Fotoğraf dosyası silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }

  /** Görevin klasörünü (bütün fotoğraflarıyla) siler. */
  async removeTask(accountId: string, taskId: string): Promise<void> {
    if (!UUID_RE.test(accountId) || !UUID_RE.test(taskId)) return;
    await rm(join(this.root(), accountId, 'tasks', taskId), { recursive: true, force: true }).catch((e) =>
      this.logger.warn(`Görev fotoğrafları silinemedi (${taskId}): ${(e as Error).message}`),
    );
  }

  /** Hesap kalıcı silinince hesabın bütün dosyaları da silinir. */
  async removeAccount(accountId: string): Promise<void> {
    if (!UUID_RE.test(accountId)) return;
    await rm(join(this.root(), accountId), { recursive: true, force: true }).catch((e) =>
      this.logger.warn(`Hesap dosyaları silinemedi (${accountId}): ${(e as Error).message}`),
    );
  }
}
