import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { detectImage, uploadRoot } from '../workforce/task-photo-storage';
import { assertCoversBranch, loadBranch } from '../workforce/workplace';
import { requirePosBranch } from './branch-availability';

export const PIN_COVER_MAX_BYTES = 5 * 1024 * 1024;

export async function encodePinCover(input?: Buffer) {
  if (!input?.length || input.length > PIN_COVER_MAX_BYTES || !detectImage(input)) {
    throw new BadRequestException('PNG, JPEG veya WebP biçiminde en fazla 5 MB bir fotoğraf seçin.');
  }
  try {
    // Re-encode a single frame, applying orientation and stripping EXIF (including GPS).
    return await sharp(input, { limitInputPixels: 24_000_000, failOn: 'warning' })
      .rotate().resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
  } catch {
    throw new BadRequestException('Fotoğraf okunamadı. En fazla 24 megapiksel bir fotoğraf seçin.');
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only use IDs from a verified device or the account-scoped branch lookup.
export function pinCover(accountId: string, branchId: string) {
  if (!uuid.test(accountId) || !uuid.test(branchId)) throw new Error('Geçersiz kimlik.');
  const folder = join(uploadRoot(), accountId, 'settings', 'pin-cover');
  const path = join(folder, branchId + '.webp');
  return {
    async read() {
      try {
        return await readFile(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async replace(data: Buffer | null) {
      if (!data) return rm(path, { force: true });
      await mkdir(folder, { recursive: true, mode: 0o750 });
      const temporary = join(folder, randomUUID() + '.tmp');
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o640 });
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

export async function managedPinCover(db: PrismaService, access: Access, branchId: string, change?: { upload?: Buffer } | 'remove') {
  const branch = await db.run(access, async tx => {
    const b = await loadBranch(tx, branchId, { active: true });
    assertCoversBranch(access, 'POS_MANAGE', b, 'Bu şubenin terminallerini yönetme yetkiniz yok.');
    await requirePosBranch(tx, access.accountId, b.id);
    return b;
  });
  const file = pinCover(access.accountId, branch.id);
  if (!change) return file.read();
  const data = change === 'remove' ? null : await encodePinCover(change.upload);
  await db.run(access, async tx => {
    await audit(tx, access, {
      action: data ? 'pos.pin_cover_updated' : 'pos.pin_cover_removed',
      entityType: 'Branch', entityId: branch.id, meta: { name: branch.name },
    });
    await file.replace(data);
  });
  return null;
}
