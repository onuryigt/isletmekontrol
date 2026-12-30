/**
 * Müşteri uygulamasının görselleri: içerik, bildirim ve şube görseli dosya olarak yüklenir, sunucuda
 * küçültülüp WebP yazılır; veritabanında yalnız adresi durur. Düzen account-files.ts ile aynıdır:
 *
 *   <UPLOAD_DIR>/<hesap>/mobile/<işletme>/<dosya>.webp
 *
 * Yazının videosu (MP4, WebM) aynı düzende, olduğu gibi durur.
 *
 * Adres herkese açıktır (uygulama oturumsuz okur) ve her yüklemede değişir. Bir günden eski olup hiçbir
 * kayıtta kullanılmayan dosya sonraki yüklemede silinir.
 */
import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { AccountFileStorage } from '../account/account-files';
import { jpegScans } from '../ai/question-file';
import type { PrismaService, Tx } from '../db/prisma.service';
import { detectSlideFile } from '../pos/printing/slides.service';
import { detectImage } from '../workforce/task-photo-storage';

export const MOBILE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const storage = new AccountFileStorage();
const URL_RE = /^(https:\/\/[^/\s]+)?(\/api\/mobile-app\/files\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.webp)(?:[?#]\S*)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMBEDDED_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const EMBEDDED_MAX = 550_000;

const fileUrl = (accountId: string, id: string, ext = 'webp') => `/api/mobile-app/files/${accountId}/${id}.${ext}`;

/** Görseli kaydeden işlem ile kullanılmayanları silen yükleme aynı anda çalışmaz. */
export async function lockMobileContent(tx: Tx, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mobil-icerik:' + businessId}, 0))`;
}

/**
 * Görsel kısa ömürlü ayrı bir süreçte küçültülür. Çözülen fotoğrafın belleği işlem bitince işletim sistemine dönmez:
 * API'nin içinde sırayla çözülen on fotoğraf bile onu 400 MB büyütür. Ayrı süreç kapanınca hepsi geri verilir; bellek
 * yetmezse de önce o kapanır, API çalışmayı sürdürür. Boyut başlıktan okunur, büyük görsel hiç çözülmez. Aşamalı JPEG ve
 * geçmeli PNG bütünüyle bellekte açıldığı için sınırı düşüktür. Yön uygulanır, EXIF (konum dahil) atılır.
 */
const MAX_PIXELS = 25_000_000;
const MAX_PIXELS_WHOLE = 12_500_000;
const RESIZE = `
  try { require('fs').writeFileSync('/proc/self/oom_score_adj', '1000'); } catch {}
  const sharp = require(process.argv[1]);
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c)).on('end', async () => {
    try {
      const input = Buffer.concat(chunks);
      const m = await sharp(input, { limitInputPixels: false }).metadata();
      if (m.width * m.height > (m.isProgressive ? ${MAX_PIXELS_WHOLE} : ${MAX_PIXELS})) return process.exit(3);
      const { data, info } = await sharp(input, { limitInputPixels: ${MAX_PIXELS}, failOn: 'error' })
        .rotate().resize(1920, 1920, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
      const size = Buffer.alloc(8);
      size.writeUInt32BE(info.width, 0);
      size.writeUInt32BE(info.height, 4);
      process.stdout.write(Buffer.concat([size, data]));
    } catch { process.exit(2); }
  });`;
const MAX_JPEG_SCANS = 100;
/** Çözülen ve sırada bekleyen görsel sayısı; fazlası beklemeden reddedilir. */
const QUEUE_LIMIT = 5;
const busy = () => new ServiceUnavailableException({ statusCode: 503, code: 'BUSY', message: 'Sistem şu an yoğun. Biraz sonra tekrar deneyin.' });

let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
/** Süreçte aynı anda tek görsel çözülür: sunucunun belleği sınırlıdır. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (queued >= QUEUE_LIMIT) throw busy();
  queued++;
  const mine = queue.then(work);
  queue = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    queued--;
  }
}

export async function encodeMobileImage(input?: Buffer) {
  if (!input?.length || !detectImage(input)) throw new BadRequestException('PNG, JPEG ya da WebP biçiminde en fazla 10 MB bir fotoğraf seçin.');
  const unreadable = () => new BadRequestException('Fotoğraf okunamadı. Başka bir fotoğraf seçin ya da bu fotoğrafın ekran görüntüsünü alıp onu yükleyin.');
  if (input[0] === 0xff && jpegScans(input) > MAX_JPEG_SCANS) throw unreadable();
  return inTurn(() => new Promise<{ data: Buffer; width: number; height: number }>((resolve, reject) => {
    const child = execFile(process.execPath, ['-e', RESIZE, require.resolve('sharp')], { env: { MALLOC_ARENA_MAX: '1' }, encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, timeout: 30_000, killSignal: 'SIGKILL' }, (e, out) => {
      if (!e) return out.length > 8 ? resolve({ data: out.subarray(8), width: out.readUInt32BE(0), height: out.readUInt32BE(4) }) : reject(unreadable());
      if (e.code === 3) return reject(new BadRequestException({ statusCode: 400, code: 'IMAGE_PIXELS', message: 'Fotoğraf çok büyük. Küçültüp yeniden yükleyin ya da ekran görüntüsünü alıp onu yükleyin.' }));
      // Süreç hiç açılamadıysa sorun fotoğrafta değildir.
      reject(typeof e.code === 'string' ? busy() : unreadable());
    });
    // Süreç açılamadıysa giriş ucu yoktur; yanıtı yukarıdaki geri çağrı verir.
    child.stdin?.on('error', () => undefined).end(input);
  }));
}

/** Yetki çağıranda denetlenir. */
export async function storeMobileImage(db: PrismaService, s: { accountId: string; businessId: string }, input: Buffer | undefined, byName: string | null) {
  const { data, width, height } = await encodeMobileImage(input);
  return { ...(await storeFile(db, s, data, { ext: 'webp', mime: 'image/webp' }, byName)), width, height };
}

export const MOBILE_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
/** Bir işletmenin videolarının tuttuğu yer. */
const VIDEO_SPACE = 500 * 1024 * 1024;
const VIDEO_URL_RE = /^(https:\/\/[^/\s]+)?(\/api\/mobile-app\/files\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(?:mp4|webm))$/;

/** Video olduğu gibi saklanır; türü ilk baytlarından anlaşılır. Yetki çağıranda denetlenir. */
export async function storeMobileVideo(db: PrismaService, s: { accountId: string; businessId: string }, input: Buffer | undefined, byName: string | null) {
  const type = input?.length ? detectSlideFile(input) : null;
  if (type?.kind !== 'VIDEO') throw new BadRequestException('MP4 ya da WebM biçiminde en fazla 25 MB bir video seçin.');
  return storeFile(db, s, input!, { ext: type.ext as 'mp4' | 'webm', mime: type.mime }, byName);
}

/** Yazıya bağlanacak video: yalnız bu işletmeye yüklenmiş dosya. */
export async function videoAddress(tx: Tx, s: { accountId: string; businessId: string }, v: string | null | undefined): Promise<string | null> {
  const url = v?.trim();
  if (!url) return null;
  const own = VIDEO_URL_RE.exec(url);
  const found = own && own[3] === s.accountId && UUID_RE.test(own[4]) && (await tx.mobileFile.findFirst({ where: { id: own[4], businessId: s.businessId, mime: { startsWith: 'video/' } }, select: { id: true } }));
  if (!found) throw new BadRequestException('Yüklenen video bulunamadı. Videoyu yeniden seçin.');
  return own[2];
}

async function storeFile(db: PrismaService, s: { accountId: string; businessId: string }, data: Buffer, { ext, mime }: { ext: 'webp' | 'mp4' | 'webm'; mime: string }, byName: string | null) {
  const id = randomUUID();
  const fileKey = AccountFileStorage.mobileKey(s.accountId, s.businessId, id, ext);
  await storage.save(fileKey, data);
  let unused: { file_key: string }[];
  try {
    unused = await db.run({ accountId: s.accountId }, async (tx) => {
      await lockMobileContent(tx, s.businessId);
      await tx.mobileFile.create({ data: { id, accountId: s.accountId, businessId: s.businessId, fileKey, mime, size: data.length, createdByName: byName } });
      const removed = await tx.$queryRaw<{ file_key: string }[]>`
        DELETE FROM mobile_files f USING (
          SELECT id, '/api/mobile-app/files/' || account_id || '/' || id || '.' || split_part(file_key, '.', 2) AS url FROM mobile_files
          WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND created_at < (now() AT TIME ZONE 'UTC') - interval '1 day'
        ) u
        WHERE f.id = u.id
          AND NOT EXISTS (SELECT 1 FROM mobile_contents c WHERE c.business_id = f.business_id
            AND (c.image_url = u.url OR c.video_url = u.url OR c.cover_url = u.url OR c.frames @> jsonb_build_array(jsonb_build_object('imageUrl', u.url))))
          AND NOT EXISTS (SELECT 1 FROM mobile_push_campaigns p WHERE p.business_id = f.business_id AND p.image_url = u.url)
          AND NOT EXISTS (SELECT 1 FROM mobile_branch_infos b WHERE b.business_id = f.business_id AND b.image_url = u.url)
          AND NOT EXISTS (SELECT 1 FROM pos_promotions o WHERE o.business_id = f.business_id AND o.app_image_url = u.url)
          AND NOT EXISTS (SELECT 1 FROM mobile_gift_products g WHERE g.business_id = f.business_id AND g.image_url = u.url)
        RETURNING f.file_key`;
      if (mime.startsWith('video/')) {
        const { _sum } = await tx.mobileFile.aggregate({ where: { businessId: s.businessId, mime: { startsWith: 'video/' } }, _sum: { size: true } });
        if ((_sum.size ?? 0) > VIDEO_SPACE) throw new BadRequestException({ statusCode: 400, code: 'VIDEO_SPACE', message: 'Video alanı doldu (500 MB). Eski yazılardan video kaldırıp yarın yeniden deneyin.' });
      }
      return removed;
    });
  } catch (e) {
    await storage.remove(fileKey);
    throw e;
  }
  for (const f of unused) await storage.remove(f.file_key);
  return { id, url: fileUrl(s.accountId, id, ext), size: data.length };
}

/** Eski ekranın gömülü gönderdiği resmin baytları; dosyaya çevrilemeyen (GIF gibi) resim için null. */
export function embeddedImage(v: string | null | undefined): Buffer | null {
  const s = v?.trim() ?? '';
  if (!EMBEDDED_RE.test(s) || s.length > EMBEDDED_MAX) return null;
  const data = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
  return detectImage(data) ? data : null;
}

/** Bu işletmeye yüklenmiş dosyanın adresi, tam https adresiyle yapıştırılsa da göreli döner; başka adreste null. */
export async function ownImage(tx: Tx, s: { accountId: string; businessId: string }, url: string | null): Promise<string | null> {
  const own = url && URL_RE.exec(url);
  if (!own || own[3] !== s.accountId || !UUID_RE.test(own[4])) return null;
  return (await tx.mobileFile.findFirst({ where: { id: own[4], businessId: s.businessId }, select: { id: true } })) ? own[2] : null;
}

/** Kaydedilecek görsel adresi: bu işletmeye yüklenmiş dosya ya da https adresi; `embedded` eski ekranın küçük gömülü resmini de kabul eder. */
export async function imageAddress(tx: Tx, s: { accountId: string; businessId: string }, v: string | null | undefined, embedded = false): Promise<string | null> {
  const url = v?.trim();
  if (!url) return null;
  const own = await ownImage(tx, s, url);
  if (own) return own;
  if (url.startsWith('/')) throw new BadRequestException('Yüklenen görsel bulunamadı. Fotoğrafı yeniden seçin.');
  if (/^https:\/\/[^\s]+$/.test(url) && url.length <= 2000) return url;
  if (embedded && EMBEDDED_RE.test(url) && url.length <= EMBEDDED_MAX) return url;
  throw new BadRequestException(embedded ? 'Görsel https adresi ya da 400 KB altında bir resim olmalı.' : 'Görsel yüklenen bir dosya ya da https adresi olmalı.');
}

/** Videonun yolu; tarayıcı parça parça ister. */
export async function mobileVideoPath(db: PrismaService, accountId: string, name: string) {
  const id = name.replace(/\.(mp4|webm)$/, '');
  const file = UUID_RE.test(accountId) && UUID_RE.test(id) ? await db.run({ accountId }, (tx) => tx.mobileFile.findUnique({ where: { id }, select: { fileKey: true, mime: true, size: true } })) : null;
  if (!file?.mime.startsWith('video/')) throw new NotFoundException('Video bulunamadı.');
  return { path: storage.pathOf(file.fileKey), mime: file.mime, size: file.size };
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
