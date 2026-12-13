import { randomUUID } from 'node:crypto';

import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { covers, loadPerson } from '../personnel/person';
import { detectImage } from '../workforce/task-photo-storage';
import { AvatarStorage, MAX_AVATAR_BYTES } from './avatar-storage';

export interface AvatarUpload {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

/** Başkasının fotoğrafını görmek için yeterli izinler (yalnız kendisi kapsamı sayılmaz). */
const VIEW_PERMISSIONS = ['MEMBER_VIEW', 'ATTENDANCE_VIEW', 'SHIFT_VIEW'] as const;

/**
 * Profil fotoğrafı (53. aşama). Fotoğraf kişiye aittir ve kişinin bütün
 * hesaplarında aynıdır; yalnızca kişinin kendisi yükler, kırpar ve kaldırır.
 * Başkası fotoğrafı, o kişiyi personel, giriş-çıkış ya da vardiya ekranında
 * görebiliyorsa görür (seçili hesapta, şube kapsamıyla).
 *
 * Sunucu fotoğrafı yeniden boyutlandırmaz (ilk sürüm): telefon fotoğrafı
 * kare kırpılmış ve sıkıştırılmış gönderir, sınır 2 MB.
 */
@Injectable()
export class AvatarService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: AvatarStorage,
  ) {}

  private assertImage(file: AvatarUpload | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > MAX_AVATAR_BYTES || file.buffer.length > MAX_AVATAR_BYTES) {
      throw new BadRequestException({ statusCode: 400, code: 'FILE_TOO_LARGE', message: 'Profil fotoğrafı en fazla 2 MB olabilir.' });
    }
    const image = detectImage(file.buffer);
    if (!image) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.' });
    return image;
  }

  async set(userId: string, file: AvatarUpload | undefined) {
    const image = this.assertImage(file);
    const key = AvatarStorage.keyFor(userId, randomUUID(), image.ext);
    await this.files.save(key, file!.buffer);
    let oldKey: string | null = null;
    try {
      const updated = await this.db.run({ userId }, async (tx) => {
        const current = await tx.user.findUnique({ where: { id: userId }, select: { avatarKey: true } });
        if (!current) throw new UnauthorizedException();
        oldKey = current.avatarKey;
        return tx.user.update({
          where: { id: userId },
          data: { avatarKey: key, avatarMime: image.mime, avatarUpdatedAt: new Date() },
          select: { avatarUpdatedAt: true },
        });
      });
      await this.files.remove(oldKey);
      return { hasAvatar: true, avatarUpdatedAt: updated.avatarUpdatedAt };
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
  }

  async remove(userId: string) {
    const oldKey = await this.db.run({ userId }, async (tx) => {
      const current = await tx.user.findUnique({ where: { id: userId }, select: { avatarKey: true } });
      if (!current) throw new UnauthorizedException();
      if (!current.avatarKey) return null;
      await tx.user.update({ where: { id: userId }, data: { avatarKey: null, avatarMime: null, avatarUpdatedAt: null } });
      return current.avatarKey;
    });
    await this.files.remove(oldKey);
    return { hasAvatar: false, avatarUpdatedAt: null };
  }

  private async fileOf(row: { avatarKey: string | null; avatarMime: string | null } | null) {
    if (!row?.avatarKey) throw new NotFoundException('Profil fotoğrafı yok.');
    try {
      return { data: await this.files.read(row.avatarKey), mimeType: row.avatarMime ?? 'image/jpeg' };
    } catch {
      throw new NotFoundException('Profil fotoğrafı yok.');
    }
  }

  async mine(userId: string) {
    const row = await this.db.run({ userId }, (tx) => tx.user.findUnique({ where: { id: userId }, select: { avatarKey: true, avatarMime: true } }));
    return this.fileOf(row);
  }

  /** Seçili hesaptaki bir kişinin fotoğrafı: kişinin kendisi ya da onu yönetici kapsamında görebilen. */
  async ofMember(access: Access, membershipId: string) {
    const row = await this.db.run(access, async (tx) => {
      const ctx = await loadPerson(tx, access, membershipId);
      const visible = ctx.self || VIEW_PERMISSIONS.some((p) => access.scopeOf(p) && access.scopeOf(p) !== 'OWN' && covers(access, p, ctx));
      // Kapsam dışındaki kişi "yok" gibi görünür.
      if (!visible) throw new NotFoundException('Kişi bulunamadı.');
      return tx.user.findUnique({ where: { id: ctx.member.userId }, select: { avatarKey: true, avatarMime: true } });
    });
    return this.fileOf(row);
  }
}
