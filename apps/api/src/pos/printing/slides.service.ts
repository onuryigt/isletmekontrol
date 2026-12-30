/**
 * POS-6: müşteri ekranının boşta slaytları (panel, POS_MANAGE). Kardo "Arka
 * Ekran Slider" (`KK yeni-panel/03:100-114`): görsel ≤ 2 MB, video ≤ 25 MB,
 * gösterim süresi (sn, varsayılan 5). Bizde ek olarak: katalogdan ürün kartı
 * slaytı (fiyat canlı, katalog değişince slayt güncel), şube seçimi,
 * başlangıç/bitiş zamanı (süresi dolan kendiliğinden kalkar), sıralama, arşiv.
 *
 * Dosyalar `UPLOAD_DIR/pos-slides/<hesap>/<dosya>.<uzantı>` altında; adres
 * tahmin edilemeyen kimlik taşır ve oturumsuz okunur (müşteri ekranı
 * `<img>`/`<video>` ile başlık gönderemez). Dosya türü ilk baytlarından
 * belirlenir; tarayıcının söylediğine güvenilmez.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { operatingSettings } from '../../platform/operating-settings';
import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { detectImage, uploadRoot } from '../../workforce/task-photo-storage';
import { imageUrlOf } from '../catalog-extras';
import { effectivePrice } from '../catalog.service';
import { branchListPrices } from '../price-lists/price-lists';
import { tmsg } from '../../i18n/msg';

const PERM = 'POS_MANAGE';
export const MAX_SLIDE_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_SLIDE_VIDEO_BYTES = 25 * 1024 * 1024;
const videoLimit = () => Math.min(MAX_SLIDE_VIDEO_BYTES, (operatingSettings()?.slideVideoMb ?? 25) * 1024 * 1024);
export const SLIDE_DURATION = { min: 1, max: 300, default: 5 };
/** k-cihaz: slaydın döndüğü ekran. Kardo'da kiosk slider ayrı uçtur; bizde tek slayt iki ekranda da dönebilir. */
export const SLIDE_SCREENS = ['PAY', 'KIOSK', 'BOTH', 'QR'] as const;
export type SlideScreen = (typeof SLIDE_SCREENS)[number];
const screensFor = (target: 'PAY' | 'KIOSK' | 'QR') => (target === 'QR' ? ['QR'] : [target, 'BOTH']);
/** QR menüdeki afiş: misafirin telefonunda video oynatılmaz. */
const bannerVideo = () => bad('POS_SLIDE_TYPE', tmsg('QR menü afişi video olamaz; görsel ya da ürün kartı seçin.'));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^pos-slides\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|webm)$/i;
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export interface SlideUpload {
  buffer: Buffer;
  size: number;
}

/** Dosyanın gerçek türü: görsel (JPEG/PNG/WebP) ya da video (MP4/WebM). */
export function detectSlideFile(buf: Buffer): { kind: 'IMAGE' | 'VIDEO'; ext: string; mime: string } | null {
  const img = detectImage(buf);
  if (img) return { kind: 'IMAGE', ext: img.ext, mime: img.mime };
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') return { kind: 'VIDEO', ext: 'mp4', mime: 'video/mp4' };
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: 'VIDEO', ext: 'webm', mime: 'video/webm' };
  return null;
}

function slidePath(key: string) {
  if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
  const root = uploadRoot();
  const full = resolve(root, key);
  if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
  return full;
}

async function removeFile(key: string | null) {
  if (!key) return;
  try {
    await rm(slidePath(key), { force: true });
  } catch {
    /* silinemeyen dosya ekranı etkilemez */
  }
}

export const slideUrlOf = (key: string | null) => (key ? `/pos/slides/files/${key.slice('pos-slides/'.length)}` : null);

type SlideRow = Prisma.PosSlideGetPayload<object>;

export interface SlideInput {
  businessId: string;
  branchId?: string | null;
  title?: string | null;
  durationSec?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  screen?: SlideScreen;
}

/** Şu an gösterilen slaytlar (müşteri ekranı): arşivde değil, zaman aralığında, şubeye uygun; ürün kartında fiyat canlı. */
export async function activeSlides(tx: Tx, businessId: string, branchId: string, now = new Date(), target: 'PAY' | 'KIOSK' | 'QR' = 'PAY') {
  const rows = await tx.posSlide.findMany({
    where: {
      businessId,
      archivedAt: null,
      screen: { in: screensFor(target) },
      OR: [{ branchId: null }, { branchId }],
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const products = await productsOf(tx, rows, branchId);
  return rows
    .map((r) => slideView(r, products, now))
    .filter((s) => s.kind !== 'PRODUCT' || (s.product && s.product.available));
}

async function productsOf(tx: Tx, rows: SlideRow[], branchId: string | null) {
  const ids = [...new Set(rows.map((r) => r.menuItemId).filter((x): x is string => !!x))];
  if (!ids.length) return new Map<string, { id: string; name: string; price: number; saleUnit: string; imageUrl: string | null; available: boolean }>();
  const items = await tx.posMenuItem.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, price: true, active: true, archivedAt: true, saleUnit: true, imageKey: true } });
  const overrides = branchId ? await tx.posMenuItemPrice.findMany({ where: { branchId, itemId: { in: ids } }, select: { itemId: true, price: true, available: true } }) : [];
  const ov = new Map(overrides.map((o) => [o.itemId, o]));
  const listed = await branchListPrices(tx, branchId);
  return new Map(
    items.map((i) => {
      const p = effectivePrice(i, ov.get(i.id));
      return [i.id, { id: i.id, name: i.name, price: listed.get(i.id) ?? p.price, saleUnit: i.saleUnit, imageUrl: imageUrlOf(i.imageKey), available: p.available }];
    }),
  );
}

function slideView(r: SlideRow, products: Awaited<ReturnType<typeof productsOf>>, now: Date) {
  const expired = !!r.endsAt && r.endsAt <= now;
  const pending = !!r.startsAt && r.startsAt > now;
  return {
    id: r.id,
    kind: r.kind as 'IMAGE' | 'VIDEO' | 'PRODUCT',
    title: r.title,
    branchId: r.branchId,
    url: slideUrlOf(r.fileKey),
    mime: r.mime,
    sizeBytes: r.sizeBytes,
    menuItemId: r.menuItemId,
    product: r.menuItemId ? (products.get(r.menuItemId) ?? null) : null,
    durationSec: r.durationSec,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    sortOrder: r.sortOrder,
    screen: r.screen as SlideScreen,
    archived: !!r.archivedAt,
    /** Şu an ekranda dönüyor mu. */
    live: !r.archivedAt && !expired && !pending,
    expired,
  };
}

@Injectable()
export class PosSlidesService {
  constructor(private readonly db: PrismaService) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin müşteri ekranı slaytlarını yönetme yetkiniz yok.');
  }

  private async scope(tx: Tx, access: Access, businessId: string, branchId: string | null | undefined) {
    this.assert(access, businessId);
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    if (branchId) {
      const br = await tx.branch.findUnique({ where: { id: branchId }, select: { businessId: true, archivedAt: true } });
      if (!br || br.businessId !== businessId || br.archivedAt) throw bad('POS_BRANCH_INVALID', tmsg('Şube bu işletmenin değil.'));
    }
  }

  private times(startsAt: string | null | undefined, endsAt: string | null | undefined, cur?: { startsAt: Date | null; endsAt: Date | null }) {
    const s = startsAt === undefined ? (cur?.startsAt ?? null) : startsAt ? new Date(startsAt) : null;
    const e = endsAt === undefined ? (cur?.endsAt ?? null) : endsAt ? new Date(endsAt) : null;
    if ((s && Number.isNaN(s.getTime())) || (e && Number.isNaN(e.getTime()))) throw bad('POS_SLIDE_INVALID', tmsg('Tarih geçersiz.'));
    if (s && e && e <= s) throw bad('POS_SLIDE_INVALID', tmsg('Bitiş, başlangıçtan sonra olmalı.'));
    return { startsAt: s, endsAt: e };
  }

  private async nextSort(tx: Tx, businessId: string) {
    const max = await tx.posSlide.aggregate({ where: { businessId }, _max: { sortOrder: true } });
    return (max._max.sortOrder ?? -1) + 1;
  }

  private async one(tx: Tx, access: Access, id: string) {
    const s = await tx.posSlide.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Slayt bulunamadı.');
    this.assert(access, s.businessId);
    return s;
  }

  private async view(tx: Tx, s: SlideRow) {
    return slideView(s, await productsOf(tx, [s], s.branchId), new Date());
  }

  list(access: Access, businessId: string, archived = false) {
    return this.db.run(access, async (tx) => {
      await this.scope(tx, access, businessId, null);
      const rows = await tx.posSlide.findMany({ where: { businessId, ...(archived ? {} : { archivedAt: null }) }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const products = await productsOf(tx, rows, null);
      const now = new Date();
      return { slides: rows.map((r) => slideView(r, products, now)), screens: SLIDE_SCREENS, limits: { imageBytes: MAX_SLIDE_IMAGE_BYTES, videoBytes: videoLimit(), durationSec: SLIDE_DURATION } };
    });
  }

  /** Katalogdan ürün kartı slaytı. */
  createProduct(access: Access, dto: SlideInput & { menuItemId: string }) {
    return this.db.run(access, async (tx) => {
      await this.scope(tx, access, dto.businessId, dto.branchId);
      const item = await tx.posMenuItem.findUnique({ where: { id: dto.menuItemId }, select: { businessId: true, archivedAt: true } });
      if (!item || item.businessId !== dto.businessId || item.archivedAt) throw bad('POS_SLIDE_INVALID', tmsg('Ürün bu işletmenin kataloğunda yok.'));
      const t = this.times(dto.startsAt, dto.endsAt);
      const s = await tx.posSlide.create({
        data: { accountId: access.accountId, businessId: dto.businessId, branchId: dto.branchId ?? null, screen: dto.screen ?? 'PAY', kind: 'PRODUCT', title: dto.title ?? null, menuItemId: dto.menuItemId, durationSec: dto.durationSec ?? SLIDE_DURATION.default, ...t, sortOrder: await this.nextSort(tx, dto.businessId) },
      });
      return this.view(tx, s);
    });
  }

  /** Görsel (≤ 2 MB) ya da video (≤ 25 MB) yükleyip slayt oluşturur. */
  async upload(access: Access, dto: SlideInput, file: SlideUpload | undefined) {
    if (!file || !file.buffer?.length) throw bad('POS_SLIDE_FILE', tmsg('Dosya zorunludur.'));
    const type = detectSlideFile(file.buffer);
    if (!type) throw bad('POS_SLIDE_TYPE', tmsg('Yalnızca JPEG, PNG, WebP görsel ya da MP4, WebM video yüklenebilir.'));
    if (type.kind === 'VIDEO' && dto.screen === 'QR') throw bannerVideo();
    const size = Math.max(file.size, file.buffer.length);
    if (type.kind === 'IMAGE' && size > MAX_SLIDE_IMAGE_BYTES) throw new PayloadTooLargeException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Görsel en fazla 2 MB olabilir.' });
    const max = videoLimit();
    if (type.kind === 'VIDEO' && size > max) throw new PayloadTooLargeException({
      statusCode: 413, code: 'FILE_TOO_LARGE', message: tmsg('Video en fazla {mb} MB olabilir.', { mb: max / 1024 / 1024 }),
    });
    const t = await this.db.run(access, async (tx) => {
      await this.scope(tx, access, dto.businessId, dto.branchId);
      return this.times(dto.startsAt, dto.endsAt);
    });
    if (!UUID_RE.test(access.accountId)) throw new Error('Geçersiz hesap.');
    const key = `pos-slides/${access.accountId}/${randomUUID()}.${type.ext}`;
    const full = slidePath(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, file.buffer, { flag: 'wx', mode: 0o640 });
    try {
      return await this.db.run(access, async (tx) => {
        const s = await tx.posSlide.create({
          data: { accountId: access.accountId, businessId: dto.businessId, branchId: dto.branchId ?? null, screen: dto.screen ?? 'PAY', kind: type.kind, title: dto.title ?? null, fileKey: key, mime: type.mime, sizeBytes: size, durationSec: dto.durationSec ?? SLIDE_DURATION.default, ...t, sortOrder: await this.nextSort(tx, dto.businessId) },
        });
        return this.view(tx, s);
      });
    } catch (e) {
      await removeFile(key);
      throw e;
    }
  }

  update(access: Access, id: string, dto: { title?: string | null; durationSec?: number; startsAt?: string | null; endsAt?: string | null; branchId?: string | null; archived?: boolean; menuItemId?: string; screen?: SlideScreen }) {
    return this.db.run(access, async (tx) => {
      const s = await this.one(tx, access, id);
      if (dto.branchId !== undefined) await this.scope(tx, access, s.businessId, dto.branchId);
      const data: Prisma.PosSlideUpdateInput = { ...this.times(dto.startsAt, dto.endsAt, s) };
      if (dto.title !== undefined) data.title = dto.title || null;
      if (dto.durationSec !== undefined) data.durationSec = dto.durationSec;
      if (dto.screen === 'QR' && s.kind === 'VIDEO') throw bannerVideo();
      if (dto.screen !== undefined) data.screen = dto.screen;
      if (dto.branchId !== undefined) data.branchId = dto.branchId;
      if (dto.archived !== undefined) data.archivedAt = dto.archived ? (s.archivedAt ?? new Date()) : null;
      if (dto.menuItemId !== undefined) {
        if (s.kind !== 'PRODUCT') throw bad('POS_SLIDE_INVALID', tmsg('Yalnız ürün kartı slaytının ürünü değişir.'));
        const item = await tx.posMenuItem.findUnique({ where: { id: dto.menuItemId }, select: { businessId: true, archivedAt: true } });
        if (!item || item.businessId !== s.businessId || item.archivedAt) throw bad('POS_SLIDE_INVALID', tmsg('Ürün bu işletmenin kataloğunda yok.'));
        data.menuItemId = dto.menuItemId;
      }
      return this.view(tx, await tx.posSlide.update({ where: { id }, data }));
    });
  }

  reorder(access: Access, businessId: string, ids: string[]) {
    return this.db.run(access, async (tx) => {
      await this.scope(tx, access, businessId, null);
      const own = await tx.posSlide.findMany({ where: { id: { in: ids }, businessId }, select: { id: true } });
      if (own.length !== new Set(ids).size) throw bad('POS_SLIDE_INVALID', tmsg('Listede bu işletmenin olmayan slayt var.'));
      for (const [i, id] of ids.entries()) await tx.posSlide.update({ where: { id }, data: { sortOrder: i } });
      return { ok: true };
    });
  }

  async remove(access: Access, id: string) {
    const key = await this.db.run(access, async (tx) => {
      const s = await this.one(tx, access, id);
      await tx.posSlide.delete({ where: { id } });
      return s.fileKey;
    });
    await removeFile(key);
    return { ok: true };
  }

  /** Herkese açık dosya: adres hesabın ve dosyanın tahmin edilemeyen kimliklerini taşır. */
  async file(accountId: string, file: string) {
    const m = /^([0-9a-f-]{36})\.(jpg|png|webp|mp4|webm)$/i.exec(file);
    if (!UUID_RE.test(accountId) || !m || !UUID_RE.test(m[1])) throw new NotFoundException('Dosya bulunamadı.');
    const ext = m[2].toLowerCase();
    const key = `pos-slides/${accountId.toLowerCase()}/${m[1].toLowerCase()}.${ext}`;
    try {
      const full = slidePath(key);
      const st = await stat(full);
      return { path: full, mime: MIME[ext], size: st.size };
    } catch {
      throw new NotFoundException('Dosya bulunamadı.');
    }
  }
}
