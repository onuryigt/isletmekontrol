/**
 * Stok kartının besin değerleri ve reçeteden porsiyon hesabı
 * (docs/sozlesme/stok-besin-ve-miktar-sapmasi.md). Tartılan malda 100 g,
 * ölçülende 100 ml, sayılanda 1 adet için yazılır.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { convertQuantity, type Dec, dec, type UnitFamily, type UnitRef } from './stock';
import { defaultOption } from './stock-calc';
import type { RecipeData, RecipeRow } from './stock-recipe-data';

export const NUTRIENTS = ['energyKcal', 'fat', 'saturatedFat', 'carbs', 'sugar', 'fiber', 'protein', 'salt'] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
export type Nutrition = Partial<Record<Nutrient, number>>;

const NUMBER = { maxDecimalPlaces: 2 } as const;
const given = (_: unknown, v: unknown) => v !== null;

/** Enerji kcal, ötekiler gram. Verilmeyen ya da `null` değer bilinmiyor demektir; içermiyorsa 0 yazılır. */
export class NutritionDto {
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(10_000) energyKcal?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) fat?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) saturatedFat?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) carbs?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) sugar?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) fiber?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) protein?: number | null;
  @IsOptional() @ValidateIf(given) @IsNumber(NUMBER) @Min(0) @Max(1000) salt?: number | null;
}

const BASIS: Record<UnitFamily, { label: string; quantity: number } | null> = {
  WEIGHT: { label: '100 g', quantity: 100 },
  VOLUME: { label: '100 ml', quantity: 100 },
  PIECE: { label: '1 adet', quantity: 1 },
  LENGTH: null,
};
export const nutritionBasis = (family: UnitFamily) => BASIS[family]?.label ?? null;

/** 100 g ya da 100 ml malda gram değeri 150'yi (yoğun sıvı), enerji 1000'i aşamaz: birim karışmıştır. */
export function cleanNutrition(input: NutritionDto | null | undefined, family: UnitFamily): Nutrition | null {
  const values = Object.fromEntries(NUTRIENTS.flatMap((k) => (input?.[k] == null ? [] : [[k, input[k]]]))) as Nutrition;
  const keys = Object.keys(values) as Nutrient[];
  if (!keys.length) return null;
  if (!BASIS[family]) throw new BadRequestException(tmsg('Uzunlukla ölçülen ürüne besin değeri girilmez.'));
  if (family !== 'PIECE' && keys.some((k) => values[k]! > (k === 'energyKcal' ? 1000 : 150))) {
    throw new BadRequestException(tmsg('Besin değeri çok yüksek; {olcu} için olan değeri girin.', { olcu: BASIS[family]!.label }));
  }
  return values;
}

type Sums = Map<Nutrient, Dec>;
const MAX_DEPTH = 8;

/**
 * Reçetenin bir porsiyonu (yarı mamulde stok biriminin biri). Fire yenmez, hesaba
 * girmez; pişirme kaybı bilinmez. Zorunlu grupta varsayılan seçenek sayılır.
 * Yarı mamulün kendi yazılmış değeri reçetesinden önce gelir.
 */
export async function recipeNutrition(tx: Tx, recipe: RecipeRow, data: RecipeData, units: ReadonlyMap<string, UnitRef & { abbreviation: string }>) {
  const saved = new Map((await tx.stockProduct.findMany({ where: { businessId: recipe.businessId, nutrition: { not: Prisma.DbNull } }, select: { id: true, nutrition: true } })).map((p) => [p.id, p.nutrition as Nutrition]));
  if (!saved.size) return null;
  const missing = new Map<string, Set<Nutrient>>();
  const known = new Set<Nutrient>([...saved.values()].flatMap((n) => Object.keys(n) as Nutrient[]));
  const sums: Sums = new Map();
  const walk = (r: RecipeRow, times: Dec, depth: number) => {
    const picked = new Set(r.groups.filter((g) => g.required).flatMap((g) => defaultOption(g)?.id ?? []));
    for (const l of r.lines) {
      if (l.optionId && !picked.has(l.optionId)) continue;
      const card = data.products.get(l.productId);
      const from = units.get(l.unitId);
      const to = card && units.get(card.unitId);
      if (!card || !from || !to || from.family !== to.family) {
        missing.set(l.productId, new Set(known));
        continue;
      }
      const own = saved.get(l.productId);
      const semi = own ? undefined : data.semiByProduct.get(l.productId);
      if (semi?.lines.length && depth < MAX_DEPTH) {
        walk(semi, times.mul(convertQuantity(l.quantity, from, to)).div(semi.yieldQuantity.gt(0) ? semi.yieldQuantity : 1), depth + 1);
        continue;
      }
      // Ailenin temel birimiyle (g, ml, adet) ölçü sayısı.
      const share = times.mul(l.quantity).mul(from.ratio).div(BASIS[from.family]?.quantity ?? 1);
      for (const k of known) {
        const value = own?.[k];
        if (value === undefined) missing.set(l.productId, (missing.get(l.productId) ?? new Set()).add(k));
        else sums.set(k, (sums.get(k) ?? dec(0)).add(share.mul(value)));
      }
    }
  };
  walk(recipe, dec(1).div(recipe.yieldQuantity.gt(0) ? recipe.yieldQuantity : 1), 0);
  if (!sums.size) return null;
  // Hiçbir malzemede yazılmamış değer eksik sayılmaz.
  const gaps = [...missing].flatMap(([productId, set]) => {
    const fields = NUTRIENTS.filter((k) => set.has(k) && sums.has(k));
    return fields.length ? [{ productId, name: data.products.get(productId)?.name ?? '', fields }] : [];
  });
  const card = recipe.stockProductId ? data.products.get(recipe.stockProductId) : undefined;
  const menuItem = recipe.productKey ? await tx.posMenuItem.findFirst({ where: { businessId: recipe.businessId, productKey: recipe.productKey, archivedAt: null }, select: { id: true, calories: true } }) : null;
  return {
    per: recipe.kind === 'SEMI' ? ('UNIT' as const) : ('PORTION' as const),
    unit: card ? (units.get(card.unitId)?.abbreviation ?? null) : null,
    values: Object.fromEntries(NUTRIENTS.flatMap((k) => (sums.has(k) ? [[k, Number(sums.get(k)!.toDecimalPlaces(k === 'energyKcal' ? 0 : 1))]] : []))) as Nutrition,
    complete: !gaps.length,
    missing: gaps,
    menuItem,
  };
}
