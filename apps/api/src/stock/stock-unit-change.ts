/**
 * Hareketi olmayan kartın stok birimi değişince reçetenin düşülen miktarları
 * yeni birime çevrilir: 250 g'lık satır kg'a dönen karttan 250 kg düşmez.
 *
 * Satırın girilen miktarı ve birimi değişmez; yalnız `baseQuantity` yeniden
 * hesaplanır. Yarı mamulün verimi kendi stok biriminde saklandığı için o da
 * çevrilir. Yeni birim başka ailedense (lt → kg) çevrim bilinemez: satır olduğu
 * gibi kalır, ana sayfadaki RECIPE_UNIT uyarısı reçeteyi gösterir.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { convertQuantity, Dec, dec } from './stock';
import { grossBase } from './stock-recipe-data';
import type { UnitRow } from './stock-common';

type VersionLine = { productId: string; quantity: string; unitId: string; baseQuantity: string; wastePercent?: string; wasteQuantity?: string };

/** Birimi değişecek kartı kilitler: reçete kaydı ve ilk hareket bitene kadar bekler, sonrakiler yeni birimi görür. */
export async function lockForUnitChange(tx: Tx, productIds: string[]): Promise<void> {
  if (!productIds.length) return;
  await tx.$queryRaw(Prisma.sql`SELECT r.id FROM ${idList(productIds)} JOIN stock_recipes r ON r.stock_product_id = w.id ORDER BY r.id FOR NO KEY UPDATE OF r`);
  await tx.$queryRaw(Prisma.sql`SELECT p.id FROM ${idList(productIds)} JOIN stock_products p ON p.id = w.id ORDER BY p.id FOR UPDATE OF p`);
}

/**
 * Reçete satırı ya da üretim emri yazan işlem kartları paylaşımlı kilitler:
 * birim, miktar çevrildikten sonra değişmez. `KEY SHARE` yalnız birim
 * değişikliğini (`FOR UPDATE`) bekletir; satış düşümüyle birbirini beklemez.
 */
export async function lockUnits(tx: Tx, productIds: Iterable<string>): Promise<void> {
  const ids = [...productIds];
  if (ids.length) await tx.$queryRaw(Prisma.sql`SELECT p.id FROM ${idList(ids)} JOIN stock_products p ON p.id = w.id ORDER BY p.id FOR KEY SHARE OF p`);
}

/** Kartın yer aldığı açık üretim emri: emrin malzemesi eski birimle donmuştur, birim değişmez. */
async function openWorkOrder(tx: Tx, productId: string): Promise<number | null> {
  const [row] = await tx.$queryRaw<{ no: number }[]>(Prisma.sql`
    SELECT w.no FROM production_work_orders w JOIN stock_products p ON p.id = ${productId}::uuid AND w.business_id = p.business_id
    WHERE w.status IN ('PLANNED', 'IN_PROGRESS', 'PAUSED')
      AND (w.product_id = p.id OR w.recipe_snapshot->'lines' @> jsonb_build_array(jsonb_build_object('productId', p.id::text)))
    ORDER BY w.no LIMIT 1`);
  return row?.no ?? null;
}

/**
 * Kartın gönderen ya da alan tarafta yer aldığı, henüz kapanmamış transferin
 * belge numarası: satırın miktarı eski birimle saklıdır, birim değişmez.
 */
async function openTransfer(tx: Tx, productId: string): Promise<string | null> {
  const row = await tx.stockTransfer.findFirst({ where: { status: { in: ['PREPARING', 'IN_TRANSIT'] }, lines: { some: { OR: [{ productId }, { targetProductId: productId }] } } }, select: { documentNo: true }, orderBy: { documentNo: 'asc' } });
  return row?.documentNo ?? null;
}

/** Birim değişikliğini durduran açık belgenin iletisi; yoksa boş. */
export async function unitChangeBlocker(tx: Tx, product: { id: string; name: string }): Promise<string | null> {
  const order = await openWorkOrder(tx, product.id);
  if (order !== null) return openWorkOrderText(product.name, order);
  const transfer = await openTransfer(tx, product.id);
  return transfer === null ? null : tmsg('{ad} henüz tamamlanmamış bir transferde ({belge}). Stok birimini değiştirmeden önce transferi tamamlayın ya da iptal edin.', { ad: product.name, belge: transfer });
}

/** Satırın yeni birimdeki brüt miktarı; çevrilemiyorsa boş. */
function rebase(l: { quantity: Dec | string; unitId: string; wastePercent?: Dec | string; wasteQuantity?: Dec | string }, units: Map<string, UnitRow>, to: UnitRow): Dec | null {
  const from = units.get(l.unitId);
  return from && from.family === to.family ? grossBase(l, from, to) : null;
}

/** Miktarı yeni birimde 0'a yuvarlanan ilk reçetenin adı: o reçete stoktan hiç düşmezdi. */
export async function unitTooCoarse(tx: Tx, productId: string, to: UnitRow, units: Map<string, UnitRow>): Promise<string | null> {
  const lines = await tx.stockRecipeLine.findMany({ where: { productId }, select: { quantity: true, unitId: true, wastePercent: true, wasteQuantity: true, recipe: { select: { name: true } } }, orderBy: { id: 'asc' } });
  return lines.find((l) => rebase(l, units, to)?.isZero())?.recipe.name ?? null;
}

/** Birimi değişen kartın reçete satırlarını, bekleyen sürümlerini ve yarı mamul verimini yeni birime yazar. */
export async function rebaseRecipes(tx: Tx, product: { id: string; businessId: string; name: string; unitId: string }, unitId: string, units: Map<string, UnitRow>): Promise<number> {
  const to = units.get(unitId)!;
  const coarse = await unitTooCoarse(tx, product.id, to, units);
  if (coarse) throw new ConflictException(unitTooCoarseText(product.name, coarse));
  const lines = await tx.stockRecipeLine.findMany({ where: { productId: product.id }, select: { id: true, quantity: true, unitId: true, wastePercent: true, wasteQuantity: true, baseQuantity: true } });
  let changed = 0;
  for (const l of lines) {
    const base = rebase(l, units, to);
    if (!base || base.eq(l.baseQuantity)) continue;
    await tx.stockRecipeLine.update({ where: { id: l.id }, data: { baseQuantity: base } });
    changed += 1;
  }
  const from = units.get(product.unitId)!;
  const semi = await tx.stockRecipe.findUnique({ where: { stockProductId: product.id }, select: { id: true, yieldQuantity: true } });
  const sameFamily = from.family === to.family;
  if (semi && sameFamily) await tx.stockRecipe.update({ where: { id: semi.id }, data: { yieldQuantity: yieldIn(semi.yieldQuantity, from, to, product.name) } });
  // Onay bekleyen sürüm onaylanınca reçeteye yazılır: o da yeni birimle beklemeli.
  const pending = await tx.stockRecipeVersion.findMany({ where: { businessId: product.businessId, status: 'PENDING' }, select: { id: true, recipeId: true, yieldQuantity: true, lines: true } });
  for (const v of pending) {
    const old = v.lines as unknown as VersionLine[];
    const next = old.map((l) => {
      const base = l.productId === product.id ? rebase(l, units, to) : null;
      return base ? { ...l, baseQuantity: base.toString() } : l;
    });
    const own = v.recipeId === semi?.id && sameFamily;
    if (!own && next.every((l, i) => l === old[i])) continue;
    await tx.stockRecipeVersion.update({ where: { id: v.id }, data: { lines: next as unknown as Prisma.InputJsonValue, ...(own ? { yieldQuantity: yieldIn(v.yieldQuantity, from, to, product.name) } : {}) } });
  }
  return changed;
}

function yieldIn(quantity: Dec, from: UnitRow, to: UnitRow, name: string): Dec {
  const next = convertQuantity(quantity, from, to);
  if (next.isZero()) throw new ConflictException(unitTooCoarseText(name, name));
  return next;
}

/** Seviyenin yeni birimdeki karşılığı; başka aileye geçilirse çevrim bilinemez, sayı kalır. 0'a yuvarlanan seviye izlemeyi kapatmasın. */
export function rebasedLevel(level: Dec | null, from: UnitRow, to: UnitRow): Dec | null {
  if (!level || level.isZero() || from.family !== to.family) return level;
  const next = convertQuantity(level, from, to);
  return next.isZero() ? dec('0.0001') : next;
}

/** Liste fiyatının yeni birimdeki karşılığı (kuruş). Kuruşa yuvarlanınca yüzde birden çok sapan fiyat boşalır: yanlış fiyat kalmasın. */
export function rebasedListPrice(price: number | null, from: UnitRow, to: UnitRow): number | null {
  if (!price || from.family !== to.family) return price;
  const exact = dec(price).mul(dec(to.ratio)).div(dec(from.ratio));
  const next = exact.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
  return next.sub(exact).abs().gt(exact.mul('0.01')) || next.gt(2_147_483_647) ? null : Number(next);
}

/** Şubelerin kendi kritik ve azami seviyeleri de stok birimiyle saklanır; birimle birlikte çevrilir. */
export async function rebaseBranchLevels(tx: Tx, productId: string, from: UnitRow, to: UnitRow): Promise<number> {
  if (from.family !== to.family) return 0;
  const rows = await tx.stockBranchLevel.findMany({ where: { productId }, select: { id: true, criticalLevel: true, maxLevel: true } });
  for (const r of rows) await tx.stockBranchLevel.update({ where: { id: r.id }, data: { criticalLevel: rebasedLevel(r.criticalLevel, from, to), maxLevel: rebasedLevel(r.maxLevel, from, to) } });
  return rows.length;
}

export const unitTooCoarseText = (name: string, recipe: string) => tmsg('{ad} bu birime geçirilemez: {recete} reçetesindeki miktar 0 kalır. Daha küçük bir birim seçin.', { ad: name, recete: recipe });
const openWorkOrderText = (name: string, no: number) => tmsg('{ad} açık bir üretim emrinde (No: {no}). Stok birimini değiştirmeden önce emri tamamlayın ya da iptal edin.', { ad: name, no });
