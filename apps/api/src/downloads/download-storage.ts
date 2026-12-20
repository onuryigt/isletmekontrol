/**
 * İndirme merkezi dosyalarının sunucu diskinde saklanması.
 *
 *   <UPLOAD_DIR>/platform/releases/<sürüm kimliği>.bin
 *
 * Yol yalnızca veritabanının ürettiği UUID'den kurulur; yöneticinin verdiği
 * dosya adı diskte hiç kullanılmaz (yalnızca indirme adı olur). Dosya genel
 * adresten sunulmaz: API yetkiyi denetleyip kendisi akışla okur.
 *
 * Yükleme belleğe alınmaz: istek gövdesi parça parça geçici dosyaya yazılır,
 * aynı anda SHA-256 hesaplanır ve boyut sınırı denetlenir; tamamlanınca
 * geçici dosya yerine taşınır (yarım dosya hiç görünmez).
 */
import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';

import { uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class TooLargeError extends Error {}

export interface StoredUpload {
  sizeBytes: number;
  sha256: string;
  /** İlk 16 bayt (dosya türü denetimi için). */
  head: Buffer;
}

@Injectable()
export class DownloadStorage {
  /** Testler kendi geçici klasörünü verebilir. */
  root(): string {
    return resolve(uploadRoot(), 'platform', 'releases');
  }

  pathOf(id: string): string {
    if (!UUID_RE.test(id)) throw new Error('Geçersiz sürüm kimliği.');
    const root = this.root();
    const full = resolve(root, `${id}.bin`);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz sürüm kimliği.');
    return full;
  }

  /**
   * Akışı geçici dosyaya yazar; sınır aşılırsa yazmayı keser ve
   * `TooLargeError` atar. Başarılı olursa geçici dosyanın yolunu döner;
   * `commit` ile yerine taşınır, `discard` ile silinir.
   */
  async receive(source: Readable, maxBytes: number): Promise<StoredUpload & { tempPath: string }> {
    const root = this.root();
    await mkdir(root, { recursive: true, mode: 0o750 });
    const tempPath = join(root, `.yukleniyor-${randomUUID()}`);
    const hash = createHash('sha256');
    const out = createWriteStream(tempPath, { flags: 'wx', mode: 0o640 });
    let size = 0;
    let head = Buffer.alloc(0);
    try {
      await new Promise<void>((done, fail) => {
        const stop = (e: Error) => {
          source.unpipe(out);
          source.pause();
          out.destroy();
          fail(e);
        };
        source.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return stop(new TooLargeError());
          if (head.length < 16) head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
          hash.update(chunk);
        });
        source.on('error', stop);
        source.on('aborted', () => stop(new Error('Yükleme yarıda kesildi.')));
        out.on('error', fail);
        out.on('finish', () => done());
        source.pipe(out);
      });
    } catch (e) {
      await rm(tempPath, { force: true });
      throw e;
    }
    return { tempPath, sizeBytes: size, sha256: hash.digest('hex'), head };
  }

  async commit(tempPath: string, id: string): Promise<void> {
    // rename aynı klasör içinde atomiktir: indiren kişi yarım dosya görmez.
    await rename(tempPath, this.pathOf(id));
  }

  async discard(tempPath: string): Promise<void> {
    await rm(tempPath, { force: true });
  }

  async remove(id: string): Promise<void> {
    await rm(this.pathOf(id), { force: true });
  }

  async size(id: string): Promise<number | null> {
    try {
      return (await stat(this.pathOf(id))).size;
    } catch {
      return null;
    }
  }

  open(id: string): ReadStream {
    return createReadStream(this.pathOf(id));
  }
}
