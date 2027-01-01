/**
 * Stok: servislerin ortak veri yardımcıları (yetki, şube, depo, birim,
 * hazır kayıtlar, tarih).
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { recordedClock, recordedDayShift } from '../common/clock';
import type { PermissionKey } from '../access/permissions';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { moduleDisabled } from '../modules/errors';
import { dayIn, parseDay } from '../workforce/dates';
import { DEFAULT_UNITS, DEFAULT_WASTE_REASONS, MAX_UNITS, nameKey, type Dec, UnitFamily } from './stock';
import { tmsg } from '../i18n/msg';

export const STOCK_PERMISSIONS = ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST'] as const;
export type StockPermission = (typeof STOCK_PERMISSIONS)[number];

/** Bakiye, fiyat ve hareketleri görenler. */
export const STOCK_READERS = ['STOCK_VIEW'] as const satisfies readonly StockPermission[];
/** Seçici listeleri (birim, depo, ürün araması): stok izinlerine ek olarak üretim izinleri de okur (ikinci tur, üretim). */
export const STOCK_LOOKUP_READERS = [...STOCK_PERMISSIONS, 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'] as const satisfies readonly PermissionKey[];

/** İzinlerden en az biri gerekir. Modül kapalıysa 403 MODULE_DISABLED. */
export function requireAny(access: Access, perms: readonly PermissionKey[]) {
  if (perms.some((p) => access.has(p))) return;
  if (perms.some((p) => access.blockedByModule(p))) throw moduleDisabled('STOCK');
  throw new ForbiddenException('Bu işlem için yetkiniz yok.');
}

/** Salt okunur görüntüleme isteği mi (platform desteği)? Öyleyse okuma uçları hiçbir şey yazmaz. */
export const readOnlyRequest = () => !!currentRequestMeta().readOnly;

export interface StockBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  tz: string;
  /** İş günü kayması (dakika): satıştaki kuralla aynıdır, gece yarısını geçen şubede gün kesim saatine kadar sürer. */
  shift: number;
  archived: boolean;
}

const BRANCH_SELECT = {
  id: true,
  name: true,
  businessId: true,
  timezone: true,
  dayCutoffHour: true,
  archivedAt: true,
  business: { select: { name: true, timezone: true, archivedAt: true } },
  salesTarget: { select: { openHour: true, closeHour: true } },
} satisfies Prisma.BranchSelect;

type BranchRow = Prisma.BranchGetPayload<{ select: typeof BRANCH_SELECT }>;

const toBranch = (b: BranchRow): StockBranch => ({
  id: b.id,
  name: b.name,
  businessId: b.businessId,
  businessName: b.business.name,
  tz: b.timezone ?? b.business.timezone,
  shift: recordedDayShift(b.dayCutoffHour, b.salesTarget),
  archived: !!(b.archivedAt || b.business.archivedAt),
});

/** Şubenin kapsam denetimi yapılmamış hali. */
export async function stockBranch(tx: Tx, branchId: string): Promise<StockBranch> {
  const row = await tx.branch.findUnique({ where: { id: branchId }, select: BRANCH_SELECT });
  if (!row) throw new NotFoundException('Şube bulunamadı.');
  return toBranch(row);
}

/** Şubeyi getirir ve izinlerden biriyle kapsandığını denetler. */
export async function coveredBranch(tx: Tx, access: Access, branchId: string, perms: readonly PermissionKey[], opts: { active?: boolean } = {}): Promise<StockBranch> {
  const b = await stockBranch(tx, branchId);
  if (!perms.some((p) => access.coversBranch(p, b))) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
  if (opts.active && b.archived) throw new BadRequestException('Arşivlenmiş şubeye kayıt girilemez.');
  return b;
}

/**
 * İzinlerden biriyle görülebilen şubeler (isteğe bağlı işletme / şube
 * süzgeci). Süzgeçteki şube kapsam dışındaysa 403.
 */
export async function visibleBranches(
  tx: Tx,
  access: Access,
  perms: readonly PermissionKey[],
  filter: { businessId?: string; branchId?: string; includeArchived?: boolean } = {},
): Promise<StockBranch[]> {
  const rows = await tx.branch.findMany({
    where: { ...(filter.branchId ? { id: filter.branchId } : {}), ...(filter.businessId ? { businessId: filter.businessId } : {}) },
    select: BRANCH_SELECT,
    orderBy: [{ business: { createdAt: 'asc' } }, { createdAt: 'asc' }],
  });
  const all = rows.map(toBranch);
  const covered = all.filter((b) => perms.some((p) => access.coversBranch(p, b)));
  if (filter.branchId) {
    if (!all.length) throw new NotFoundException('Şube bulunamadı.');
    if (!covered.length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    return covered;
  }
  return filter.includeArchived ? covered : covered.filter((b) => !b.archived);
}

/** İşletme tanımı (kategori, ürün kartı, zayi nedeni) için işletmenin tamamını kapsama. */
export async function coveredBusiness(tx: Tx, access: Access, businessId: string, perm: PermissionKey) {
  const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } });
  if (!b) throw new NotFoundException('İşletme bulunamadı.');
  if (!access.coversBusiness(perm, businessId)) throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan yetki ister.');
  return b;
}

/** İşletmenin tanımlarını görebilir mi: en az bir şubesini kapsıyorsa evet. Kapsadığı şubeleri döner. */
export async function assertSeesBusiness(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]): Promise<StockBranch[]> {
  const branches = await visibleBranches(tx, access, perms, { businessId, includeArchived: true });
  if (!branches.length) {
    const exists = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!exists) throw new NotFoundException('İşletme bulunamadı.');
    throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }
  return branches;
}

export async function actorName(tx: Tx, access: Access): Promise<string> {
  const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
  return me?.user.fullName ?? '';
}

export const iso = (d: Date) => d.toISOString().slice(0, 10);

/** "YYYY-AA-GG" → veritabanı tarihi. Geçersizse 400. */
/** `dbDay`'e verilen alan adlarıyla kurulan iletiler; alan adı sözlükte iletiyle birlikte çevrilsin diye. */
const INVALID_DAY: Record<string, string> = {
  Tarih: tmsg('Tarih geçersiz.'),
  'İhtiyaç tarihi': tmsg('İhtiyaç tarihi geçersiz.'),
  'Plan tarihi': tmsg('Plan tarihi geçersiz.'),
  'Son kullanma tarihi': tmsg('Son kullanma tarihi geçersiz.'),
  Başlangıç: tmsg('Başlangıç geçersiz.'),
  Bitiş: tmsg('Bitiş geçersiz.'),
};

export function dbDay(value: string, label = 'Tarih'): Date {
  const d = parseDay(value);
  if (!d) throw new BadRequestException(INVALID_DAY[label] ?? tmsg('{label} geçersiz.', { label }));
  return d;
}

/** Şubenin takvimdeki bugünü. */
export const todayIn = (tz: string, now = new Date()) => dayIn(now, tz);

/**
 * Şubenin süren iş günü. Stok kaydı bu güne yazılır: gece yarısından sonra
 * atılan ya da sayılan mal, aynı gecenin satışıyla aynı güne düşer.
 */
export const workDay = (b: Pick<StockBranch, 'tz' | 'shift'>, now = new Date()) => recordedClock(now, b.tz, b.shift).day;

// Ortak raporun varsayılan üst sınırı, görünür şubelerde başlamış en son yerel gündür.
export function stockReportDay(branches: readonly Pick<StockBranch, 'tz'>[], now = new Date()): string {
  const days = [...new Set(branches.map(b => b.tz))].map(tz => todayIn(tz, now));
  return days.sort().pop() ?? iso(now);
}

/** Belge tarihi: verilmezse şubenin süren iş günü; takvimde gelecekte olamaz, en çok 366 gün geriye. */
export function documentDay(value: string | undefined, branch: Pick<StockBranch, 'tz' | 'shift'>, now = new Date()): Date {
  const today = todayIn(branch.tz, now);
  const day = value ?? workDay(branch, now);
  const d = dbDay(day);
  if (day > today) throw new BadRequestException('Tarih gelecekte olamaz.');
  if (dbDay(today).getTime() - d.getTime() > 366 * 86_400_000) throw new BadRequestException('Tarih en çok bir yıl geriye girilebilir.');
  return d;
}

/** İstenen teslim günü: ileri tarihli olabilir; bugünden en çok bir yıl ileri ya da geri. */
export function neededDay(value: string, tz: string, now = new Date()): Date {
  const d = dbDay(value, 'İhtiyaç tarihi');
  if (Math.abs(d.getTime() - dbDay(todayIn(tz, now)).getTime()) > 366 * 86_400_000) throw new BadRequestException('İstenen gün bugünden en çok bir yıl uzak olabilir.');
  return d;
}

/**
 * Liste aralığı. Verilmezse son `defaultDays` gün (bugün dahil). `all`:
 * sınırsız (yalnızca baştan sona okunan dökümler için).
 */
export function resolveRange(from: string | undefined, to: string | undefined, today: string, defaultDays: number, maxDays = 731): { from: Date; to: Date; fromDay: string; toDay: string } {
  const t = to ?? today;
  const toDate = dbDay(t, 'Bitiş tarihi');
  const f = from ?? iso(new Date(toDate.getTime() - (defaultDays - 1) * 86_400_000));
  const fromDate = dbDay(f, 'Başlangıç tarihi');
  if (fromDate.getTime() > toDate.getTime()) throw new BadRequestException('Başlangıç tarihi bitişten sonra olamaz.');
  if (toDate.getTime() - fromDate.getTime() > maxDays * 86_400_000) throw new BadRequestException(tmsg('Tarih aralığı en fazla {maxDays} gün olabilir.', { maxDays }));
  return { from: fromDate, to: toDate, fromDay: f, toDay: t };
}

// ---------------------------------------------------------------------------
// Hazır kayıtlar
// ---------------------------------------------------------------------------

/** Hesabın hazır birimleri yoksa ekler (tekrar çalışsa da çoğaltmaz). */
export async function ensureUnits(tx: Tx, accountId: string) {
  if (readOnlyRequest()) return;
  const units = await tx.stockUnit.findMany({
    where: { accountId, archivedAt: null },
    select: { systemKey: true, name: true, abbreviation: true },
  });
  const keys = new Set(units.map(u => u.systemKey));
  if (DEFAULT_UNITS.every(u => keys.has(u.key))) return;
  // İçe aktarım hem adı hem kısaltmayı arar. Mevcut özel birimin oranına ve bağlantılarına dokunma.
  const used = new Set(units.flatMap(u => [nameKey(u.name), nameKey(u.abbreviation)]));
  const data = DEFAULT_UNITS.flatMap((u, sortOrder) =>
    keys.has(u.key) || used.has(nameKey(u.name)) || used.has(nameKey(u.abbreviation))
      ? []
      : [{ accountId, name: u.name, abbreviation: u.abbreviation, family: u.family, ratio: u.ratio, systemKey: u.key, sortOrder }],
  ).slice(0, Math.max(0, MAX_UNITS - units.length));
  if (data.length) await tx.stockUnit.createMany({ data, skipDuplicates: true });
}

/**
 * Deposu olmayan şubeye "Ana Depo" açar ve satış deposu yapar. Aynı anda iki
 * istek gelse de şubede tek satış deposu kalır (kısmi tekil dizin).
 */
export async function ensureWarehouses(tx: Tx, branches: readonly StockBranch[]) {
  if (readOnlyRequest()) return;
  const ids = branches.filter((b) => !b.archived).map((b) => b.id);
  if (!ids.length) return;
  const have = await tx.stockWarehouse.findMany({ where: { branchId: { in: ids } }, select: { branchId: true }, distinct: ['branchId'] });
  const missing = ids.filter((id) => !have.some((h) => h.branchId === id));
  if (!missing.length) return;
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "stock_warehouses" ("id", "account_id", "business_id", "branch_id", "name", "is_sales", "sort_order", "updated_at")
    SELECT gen_random_uuid(), b."account_id", b."business_id", b."id", 'Ana Depo', true, 0, now()
    FROM "branches" b
    WHERE b."id" IN (${Prisma.join(missing.map((id) => Prisma.sql`${id}::uuid`))})
      AND NOT EXISTS (SELECT 1 FROM "stock_warehouses" w WHERE w."branch_id" = b."id")
    ON CONFLICT ("branch_id") WHERE "is_sales" AND "archived_at" IS NULL DO NOTHING`);
}

/** İşletmenin hazır zayi nedenleri yoksa ekler. */
export async function ensureWasteReasons(tx: Tx, accountId: string, businessId: string) {
  if (readOnlyRequest()) return;
  const count = await tx.stockWasteReason.count({ where: { businessId } });
  if (count) return;
  await tx.stockWasteReason.createMany({
    data: DEFAULT_WASTE_REASONS.map((r, i) => ({ accountId, businessId, name: r.name, systemKey: r.key, sortOrder: i })),
    skipDuplicates: true,
  });
}

// ---------------------------------------------------------------------------
// Birim ve depo okuma
// ---------------------------------------------------------------------------

export interface UnitRow {
  id: string;
  name: string;
  abbreviation: string;
  family: UnitFamily;
  ratio: Prisma.Decimal;
  archivedAt: Date | null;
}

export async function unitMap(tx: Tx): Promise<Map<string, UnitRow>> {
  const rows = await tx.stockUnit.findMany({ select: { id: true, name: true, abbreviation: true, family: true, ratio: true, archivedAt: true } });
  return new Map(rows.map((u) => [u.id, u]));
}

export const unitView = (u: UnitRow) => ({ id: u.id, name: u.name, abbreviation: u.abbreviation, family: u.family, ratio: Number(u.ratio) });

export interface WarehouseRow {
  id: string;
  name: string;
  branchId: string;
  businessId: string;
  isSales: boolean;
  archivedAt: Date | null;
}

/** Depoyu getirir ve şubesinin izinlerden biriyle kapsandığını denetler. */
export async function coveredWarehouse(
  tx: Tx,
  access: Access,
  warehouseId: string,
  perms: readonly PermissionKey[],
  opts: { active?: boolean } = {},
): Promise<{ warehouse: WarehouseRow; branch: StockBranch }> {
  const w = await tx.stockWarehouse.findUnique({ where: { id: warehouseId }, select: { id: true, name: true, branchId: true, businessId: true, isSales: true, archivedAt: true } });
  if (!w) throw new NotFoundException('Depo bulunamadı.');
  const branch = await coveredBranch(tx, access, w.branchId, perms, opts);
  if (opts.active && w.archivedAt) throw new BadRequestException('Arşivlenmiş depoya kayıt girilemez.');
  return { warehouse: w, branch };
}

/** Kapsanan şubelerin depoları (şube sırasıyla). */
export async function warehousesOf(tx: Tx, branches: readonly StockBranch[], opts: { includeArchived?: boolean } = {}): Promise<WarehouseRow[]> {
  if (!branches.length) return [];
  const rows = await tx.stockWarehouse.findMany({
    where: { branchId: { in: branches.map((b) => b.id) }, ...(opts.includeArchived ? {} : { archivedAt: null }) },
    select: { id: true, name: true, branchId: true, businessId: true, isSales: true, archivedAt: true },
    orderBy: [{ isSales: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const order = new Map(branches.map((b, i) => [b.id, i]));
  return rows.sort((a, b) => (order.get(a.branchId) ?? 0) - (order.get(b.branchId) ?? 0));
}

/** Birim çevirisi: girilen birim ürünün stok birimiyle aynı aileden olmalı. */
export function unitsFor(units: Map<string, UnitRow>, unitId: string, productUnitId: string, productName: string): { from: UnitRow; to: UnitRow } {
  const from = units.get(unitId);
  const to = units.get(productUnitId)!;
  if (!from || from.archivedAt) throw new BadRequestException(tmsg('{productName}: birim bulunamadı ya da arşivlenmiş.', { productName }));
  if (from.family !== to.family) throw new BadRequestException(tmsg('{productName}: {ad} birimi ürünün stok birimine ({ad2}) çevrilemez.', { productName, ad: from.name, ad2: to.name }));
  return { from, to };
}

/** Belge tutarı sütunlarının sınırı (kuruş). */
const MAX_DOCUMENT = 2_147_483_647;
const DOCUMENT_LIMIT = '21.474.836,47 TL';
const tooLarge = (message: string) => new BadRequestException({ statusCode: 400, code: 'DOCUMENT_AMOUNT_LIMIT', message });

/** Stok birimi maliyeti sütunlarının sınırı: numeric(18, 6). */
const MAX_BASE_COST = 1e12;

/** Satırların tutarını toplar; sınırı aşan satırı ya da toplamı nedeniyle reddeder. `price` kuruş, `baseCost` stok birimi maliyetidir. */
export function documentTotal(lines: readonly { name: string; price: Dec | null; total: number; baseCost?: Dec | null }[]): number {
  for (const l of lines) {
    if (l.baseCost?.gte(MAX_BASE_COST)) throw tooLarge(tmsg('{ad}: fiyat stok birimine çevrilince çok büyük kalıyor; fiyatı ve birimi kontrol edin.', { ad: l.name }));
    if (l.total > MAX_DOCUMENT || l.price?.gt(MAX_DOCUMENT)) throw tooLarge(tmsg('{ad}: birim fiyat ya da satır tutarı {amount} sınırını aşıyor.', { ad: l.name, amount: DOCUMENT_LIMIT }));
  }
  const total = lines.reduce((sum, l) => sum + l.total, 0);
  if (total > MAX_DOCUMENT) throw tooLarge(tmsg('Belge tutarı {amount} sınırını aşıyor.', { amount: DOCUMENT_LIMIT }));
  return total;
}
