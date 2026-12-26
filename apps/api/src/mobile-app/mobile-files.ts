/**
 * Müşteri uygulamasının görselleri: içerik, bildirim ve şube görseli dosya olarak yüklenir, sunucuda
 * küçültülüp WebP yazılır; veritabanında yalnız adresi durur. Düzen account-files.ts ile aynıdır:
 *
 *   <UPLOAD_DIR>/<hesap>/mobile/<işletme>/<dosya>.webp
 *
 * Adres herkese açıktır (uygulama oturumsuz okur) ve her yüklemede değişir. Bir günden eski olup hiçbir
 * kayıtta kullanılmayan dosya sonraki yüklemede silinir.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

import { AccountFileStorage } from '../account/account-files';
import type { PrismaService, Tx } from '../db/prisma.service';
import { detectImage } from '../workforce/task-photo-storage';

export const MOBILE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const storage = new AccountFileStorage();
const URL_RE = /^\/api\/mobile-app\/files\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.webp$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMBEDDED_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const EMBEDDED_MAX = 550_000;

const fileUrl = (accountId: string, id: string) => `/api/mobile-app/files/${accountId}/${id}.webp`;

/** Görseli kaydeden işlem ile kullanılmayanları silen yükleme aynı anda çalışmaz. */
export async function lockMobileContent(tx: Tx, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mobil-icerik:' + businessId}, 0))`;
}

async function encode(input?: Buffer) {
  if (!input?.length || !detectImage(input)) throw new BadRequestException('PNG, JPEG ya da WebP biçiminde en fazla 10 MB bir fotoğraf seçin.');
  try {
    // Yön uygulanır, EXIF (konum dahil) atılır.
    return await sharp(input, { limitInputPixels: 50_000_000, failOn: 'error' })
      .rotate().resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new BadRequestException('Fotoğraf okunamadı. En fazla 50 megapiksel bir fotoğraf seçin.');
  }
}

/** Yetki çağıranda denetlenir. */
export async function storeMobileImage(db: PrismaService, s: { accountId: string; businessId: string }, input: Buffer | undefined, byName: string | null) {
  const { data, info } = await encode(input);
  const id = randomUUID();
  const fileKey = AccountFileStorage.mobileKey(s.accountId, s.businessId, id);
  await storage.save(fileKey, data);
  let unused: { file_key: string }[];
  try {
    unused = await db.run({ accountId: s.accountId }, async (tx) => {
      await lockMobileContent(tx, s.businessId);
      await tx.mobileFile.create({ data: { id, accountId: s.accountId, businessId: s.businessId, fileKey, mime: 'image/webp', size: data.length, createdByName: byName } });
      return tx.$queryRaw<{ file_key: string }[]>`
        DELETE FROM mobile_files f USING (
          SELECT id, '/api/mobile-app/files/' || account_id || '/' || id || '.webp' AS url FROM mobile_files
          WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND created_at < (now() AT TIME ZONE 'UTC') - interval '1 day'
        ) u
        WHERE f.id = u.id
          AND NOT EXISTS (SELECT 1 FROM mobile_contents c WHERE c.business_id = f.business_id
            AND (c.image_url = u.url OR c.cover_url = u.url OR c.frames @> jsonb_build_array(jsonb_build_object('imageUrl', u.url))))
          AND NOT EXISTS (SELECT 1 FROM mobile_push_campaigns p WHERE p.business_id = f.business_id AND p.image_url = u.url)
          AND NOT EXISTS (SELECT 1 FROM mobile_branch_infos b WHERE b.business_id = f.business_id AND b.image_url = u.url)
        RETURNING f.file_key`;
    });
  } catch (e) {
    await storage.remove(fileKey);
    throw e;
  }
  for (const f of unused) await storage.remove(f.file_key);
  return { id, url: fileUrl(s.accountId, id), width: info.width, height: info.height, size: data.length };
}

/** Eski ekranın gömülü gönderdiği resmin baytları; dosyaya çevrilemeyen (GIF gibi) resim için null. */
export function embeddedImage(v: string | null | undefined): Buffer | null {
  const s = v?.trim() ?? '';
  if (!EMBEDDED_RE.test(s) || s.length > EMBEDDED_MAX) return null;
  const data = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
  return detectImage(data) ? data : null;
}

/** Kaydedilecek görsel adresi: bu işletmeye yüklenmiş dosya ya da https adresi; `embedded` eski ekranın küçük gömülü resmini de kabul eder. */
export async function imageAddress(tx: Tx, s: { accountId: string; businessId: string }, v: string | null | undefined, embedded = false): Promise<string | null> {
  const url = v?.trim();
  if (!url) return null;
  const own = URL_RE.exec(url);
  if (own) {
    const file = own[1] === s.accountId && UUID_RE.test(own[2]) && (await tx.mobileFile.findFirst({ where: { id: own[2], businessId: s.businessId }, select: { id: true } }));
    if (!file) throw new BadRequestException('Yüklenen görsel bulunamadı. Fotoğrafı yeniden seçin.');
    return url;
  }
  if (/^https:\/\/[^\s]+$/.test(url) && url.length <= 2000) return url;
  if (embedded && EMBEDDED_RE.test(url) && url.length <= EMBEDDED_MAX) return url;
  throw new BadRequestException(embedded ? 'Görsel https adresi ya da 400 KB altında bir resim olmalı.' : 'Görsel yüklenen bir dosya ya da https adresi olmalı.');
}

export async function readMobileImage(db: PrismaService, accountId: string, name: string) {
  const missing = () => new NotFoundException('Görsel bulunamadı.');
  const id = name.replace(/\.webp$/, '');
  if (!UUID_RE.test(accountId) || !UUID_RE.test(id)) throw missing();
  const file = await db.run({ accountId }, (tx) => tx.mobileFile.findUnique({ where: { id }, select: { fileKey: true, mime: true } }));
  const data = file && (await storage.read(file.fileKey).catch(() => null));
  if (!data) throw missing();
  return { data, mime: file.mime };
}
