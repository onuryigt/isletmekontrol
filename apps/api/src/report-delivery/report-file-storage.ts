/**
 * Arka planda hazırlanan rapor dosyalarının sunucu diskinde saklanması.
 *
 *   <UPLOAD_DIR>/reports/<hesap kimliği>/<dosya kimliği>.bin
 *
 * Yol yalnızca veritabanının ürettiği UUID'lerden kurulur; dosya adı diskte
 * kullanılmaz (yalnızca indirme adı olur). Dosya genel adresten sunulmaz: API
 * yetkiyi denetleyip kendisi okur. Yazma önce geçici dosyaya yapılır ve
 * tamamlanınca yerine taşınır; yarım dosya hiç görünmez.
 */
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { uploadRoot } from '../workforce/task-photo-storage';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ReportFileStorage {
  root(): string {
    return resolve(uploadRoot(), 'reports');
  }

  pathOf(accountId: string, id: string): string {
    if (!UUID_RE.test(accountId) || !UUID_RE.test(id)) throw new Error('Geçersiz dosya kimliği.');
    const root = this.root();
    const full = resolve(root, accountId.toLowerCase(), `${id.toLowerCase()}.bin`);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya kimliği.');
    return full;
  }

  async write(accountId: string, id: string, body: Buffer | string): Promise<number> {
    const target = this.pathOf(accountId, id);
    const dir = resolve(target, '..');
    await mkdir(dir, { recursive: true, mode: 0o750 });
    const temp = join(dir, `.yaziliyor-${randomUUID()}`);
    const data = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    await writeFile(temp, data, { flag: 'wx', mode: 0o640 });
    await rename(temp, target);
    return data.length;
  }

  read(accountId: string, id: string): Promise<Buffer> {
    return readFile(this.pathOf(accountId, id));
  }

  async remove(accountId: string, id: string): Promise<void> {
    await rm(this.pathOf(accountId, id), { force: true });
  }
}
