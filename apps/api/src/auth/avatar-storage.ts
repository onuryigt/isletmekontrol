/**
 * Profil fotoğrafının sunucu diskinde saklanması (53. aşama). Özlük
 * fotoğrafıyla aynı düzen (src/personnel/personnel-file-storage.ts), ama
 * fotoğraf hesaba değil kişiye aittir:
 *
 *   <UPLOAD_DIR>/users/<kişi>/<dosya>.<uzantı>
 *
 * Yol yalnızca veritabanının ürettiği UUID'lerden kurulur; kullanıcının
 * verdiği dosya adı hiç kullanılmaz. Dosyalar doğrudan sunulmaz: API yetkiyi
 * denetleyip kendisi okur.
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^users\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

/** En büyük profil fotoğrafı: 2 MB (sunucuda yeniden boyutlandırılmaz). */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

@Injectable()
export class AvatarStorage {
  private readonly logger = new Logger('AvatarStorage');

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

  static keyFor(userId: string, fileId: string, ext: string): string {
    for (const id of [userId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `users/${userId}/${fileId}.${ext}`;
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
    try {
      await rm(this.pathOf(key), { force: true });
    } catch (e) {
      this.logger.warn(`Profil fotoğrafı silinemedi (${key}): ${(e as Error).message}`);
    }
  }

  /** Kişinin bütün profil fotoğrafı dosyaları (kişi hesabını silince). */
  async removeUser(userId: string): Promise<void> {
    if (!UUID_RE.test(userId)) return;
    await rm(join(this.root(), 'users', userId), { recursive: true, force: true }).catch((e) =>
      this.logger.warn(`Profil fotoğrafları silinemedi (${userId}): ${(e as Error).message}`),
    );
  }
}
