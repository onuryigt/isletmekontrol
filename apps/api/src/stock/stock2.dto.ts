import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { COST_METHODS, type CostMethod } from './daily-costs';
import { MAX_PRICE, MAX_QUANTITY } from './stock';
import { MAX_GROUP_OPTIONS, MAX_RECIPE_GROUPS, MAX_RECIPE_LINES } from './stock-calc';
import { ShipmentPlanDto } from './stock-shipping.dto';
import { RangeQueryDto, ScopeQueryDto } from './stock.dto';

const TARGET_MSG = { message: 'Hedef marj %1 ile %95 arasında olmalı.' };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const QTY = { maxDecimalPlaces: 4 } as const;
/** 1.000.000 TL. */
const MAX_EXTRA_COST = 100_000_000;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };

// --- Reçeteler ---

/** Fire yüzdesi. Verilmezse kayıtlı satırın firesi kalır. */
export const WastePercent = () =>
  applyDecorators(IsOptional(), IsNumber({ maxDecimalPlaces: 2 }, { message: 'Fire oranı en çok 2 ondalık olabilir.' }), Min(0, { message: 'Fire oranı 0 ile 95 arasında olmalı.' }), Max(95, { message: 'Fire oranı 0 ile 95 arasında olmalı.' }));

/** Fire miktarı, satırın birimiyle. Yüzde ile birlikte dolmaz; verilmezse kayıtlı satırın firesi kalır, 0 fireyi kaldırır. */
export const WasteQuantity = () => applyDecorators(IsOptional(), IsNumber(QTY, QTY_MSG), Min(0), Max(MAX_QUANTITY));

/** Stoktan düşmeyen maliyet kalemleri (kuruş, reçetenin verimi için). Verilmeyen kalem olduğu gibi kalır. */
export class ExtraCostsDto {
  @IsOptional() @IsInt() @Min(0) @Max(MAX_EXTRA_COST) laborCost?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_EXTRA_COST) packagingCost?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_EXTRA_COST) otherCost?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_EXTRA_COST) transferCost?: number;
}

export class RecipeLineDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  @WastePercent() wastePercent?: number;
  @WasteQuantity() wasteQuantity?: number;
}

export class RecipeOptionDto {
  @IsString() @Length(1, 80) name!: string;
  /** Kasadaki satırın ürün anahtarı (bkz. GET recipes/sale-products). */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 220) saleKey?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE) extraPrice?: number;
  @IsArray() @ArrayMaxSize(MAX_RECIPE_LINES) @ValidateNested({ each: true }) @Type(() => RecipeLineDto) lines!: RecipeLineDto[];
}

export class RecipeGroupDto {
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsBoolean() required?: boolean;
  @IsArray() @ArrayMinSize(1, { message: 'Opsiyon grubunda en az bir seçenek olmalı.' }) @ArrayMaxSize(MAX_GROUP_OPTIONS) @ValidateNested({ each: true }) @Type(() => RecipeOptionDto) options!: RecipeOptionDto[];
}

class RecipeBodyDto extends ExtraCostsDto {
  @IsOptional() @IsString() @Length(1, 160) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 100) category?: string | null;
  @IsOptional() @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) yieldQuantity?: number;
  @IsOptional() @IsBoolean() explodeOnSale?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) salePrice?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsArray() @ArrayMaxSize(MAX_RECIPE_LINES) @ValidateNested({ each: true }) @Type(() => RecipeLineDto) lines!: RecipeLineDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_RECIPE_GROUPS) @ValidateNested({ each: true }) @Type(() => RecipeGroupDto) groups?: RecipeGroupDto[];
}

export class CreateRecipeDto extends RecipeBodyDto {
  @IsUUID() businessId!: string;
  @IsIn(['MENU', 'SEMI']) kind!: 'MENU' | 'SEMI';
  /** Menü: kasadaki ürün anahtarı. Verilmezse addan (ve koddan) üretilir. */
  @IsOptional() @IsString() @Length(1, 220) productKey?: string;
  @IsOptional() @IsString() @Length(1, 100) productCode?: string;
  /** Yarı mamul: reçetesi yazılan stok kartı. */
  @IsOptional() @IsUUID() stockProductId?: string;
}

export class UpdateRecipeDto extends RecipeBodyDto {}

/** Kaydetmeden deneme. `recipeId` verilirse istekte olmayan fiyat, fire ve ek kalemler o reçeteden gelir. */
export class PreviewRecipeDto extends CreateRecipeDto {
  @IsOptional() @IsUUID() recipeId?: string;
  /** Verilirse yanıta KDV dahil önerilen fiyat eklenir (`PriceTargetDto` ile aynı sınırlar). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(1, TARGET_MSG) @Max(95, TARGET_MSG) targetMargin?: number;
  @IsOptional() @IsInt() @IsIn([1, 10, 25, 50, 100, 250, 500, 1000]) roundTo?: number;
}

export class RecipeQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsIn(['MENU', 'SEMI']) kind?: 'MENU' | 'SEMI';
  @IsOptional() @IsIn(['all', 'recipe', 'missing', 'ignored']) status?: 'all' | 'recipe' | 'missing' | 'ignored';
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** Yalnız bu stok ürününü malzeme olarak kullanan reçeteler. */
  @IsOptional() @IsUUID() ingredientId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class IgnoreProductDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 220) productKey!: string;
  @IsString() @Length(1, 160) name!: string;
  @IsBoolean() ignored!: boolean;
}

export class SaleProductQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

// --- Maliyet ---

/** Hedef brüt marjdan (KDV hariç fiyat üzerinden, %) fiyat önerisi. */
export class PriceTargetDto {
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 1 }) @Min(1, TARGET_MSG) @Max(95, TARGET_MSG) targetMargin?: number;
  /** Önerilen fiyat bu kadar kuruşun katına yukarı yuvarlanır. */
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([1, 10, 25, 50, 100, 250, 500, 1000]) roundTo?: number;
}

export class CostDetailQueryDto extends PriceTargetDto {
  /** Verilirse maliyet ve satırlar bu şubenin kendi alış fiyatlarıyla da gelir. */
  @IsOptional() @IsUUID() branchId?: string;
}

export class CostQueryDto extends PriceTargetDto {
  @IsUUID() businessId!: string;
  /** Verilirse her ürüne bu şubenin kendi alış fiyatlarıyla maliyeti eklenir. */
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['MENU', 'SEMI']) kind?: 'MENU' | 'SEMI';
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  /** u-muhasebe A15: yalnız maliyeti önceki hesaplamaya göre eşiği aşanlar. */
  @IsOptional() @Transform(bool) @IsBoolean() jump?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** Zamdan etkilenen ürünler: kaç gün öncesinin alış fiyatıyla kıyaslanacağı. */
export class PriceRiseQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([7, 30, 90, 180]) days?: number;
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([1, 10, 25, 50, 100, 250, 500, 1000]) roundTo?: number;
}

export class PriceEffectLineDto {
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
  /** Birim başına kuruş; sipariş fiyatı kuruşun altını taşıyabilir. */
  @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) @Max(MAX_PRICE) unitPrice!: number;
}

export class PriceEffectDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) entryDate?: string;
  /** Kart kimliği ya da elle yazılan ad; ikisi de yoksa anlaşılan fiyat aranmaz. */
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsString() @MaxLength(120) supplierName?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PriceEffectLineDto) lines!: PriceEffectLineDto[];
}

export class CostWhyQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @IsIn([30, 90, 180, 365]) days?: number;
}

export class RecalculateDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() recipeId?: string;
}

export class CostRecordDto {
  @IsUUID() unitId!: string;
  /** Girilen birim başına kuruş. */
  @IsInt() @Min(1, { message: 'Maliyet 0\'dan büyük olmalı.' }) @Max(MAX_PRICE) unitCost!: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) effectiveDate?: string;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

// --- Satıştan düşüm ---

export class SaleSettingsDto {
  @IsUUID() businessId!: string;
  @IsBoolean() saleDeduction!: boolean;
  @IsBoolean() allowNegative!: boolean;
  @IsBoolean() restockReturns!: boolean;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) deductSince?: string | null;
  /** Sayım farkı tutarı (kuruş) bu eşiği aşan satır ikinci sayım ister (boş: kapalı). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000_000) recountAmount?: number | null;
  /** Tüketim raporunda ürün sapması (%) bu eşiği aşınca "Sayım iste" ve "Reçeteyi düzelt" görünür (boş: kapalı). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(500) usageDeviationAlert?: number | null;
  /** Satış raporundaki maliyet yöntemi; verilmezse kayıtlı değer kalır. */
  @IsOptional() @IsIn(COST_METHODS) costMethod?: CostMethod;
  /** Her şube kendi alış fiyatıyla; verilmezse kayıtlı değer kalır. */
  @IsOptional() @IsBoolean() costByBranch?: boolean;
}

export class SaleSyncQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(['DEDUCTED', 'PARTIAL', 'NO_RECIPE', 'SKIPPED', 'REVERSED']) status?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class BackfillDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @Matches(DAY_RE, DAY_MSG) from!: string;
  @Matches(DAY_RE, DAY_MSG) to!: string;
  /** Önizleme: hiçbir şey yazılmaz, kaç fişin işleneceği döner. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
  /** Daha önce düşülmüş fişler de yeniden hesaplansın (reçete değiştiyse). */
  @IsOptional() @IsBoolean() recompute?: boolean;
}

// --- Sayım ---

export class CountQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsIn(['OPEN', 'SUBMITTED', 'APPROVED']) status?: 'OPEN' | 'SUBMITTED' | 'APPROVED';
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

export class CreateCountsDto {
  /** Bir ya da birden çok depo (aynı gün için her depoya en fazla bir açık kart). */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true }) warehouseIds!: string[];
  @IsOptional() @Matches(DAY_RE, DAY_MSG) countDate?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
  /** Yalnız bu ürünler sayılır (ör. tüketim raporundan "Sayım iste"). */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) productIds?: string[];
  /** Hazır liste: yalnız listedeki ürünler, listenin sırasıyla. `categoryIds` ve `productIds` ile birlikte verilmez. */
  @IsOptional() @IsUUID() productListId?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  /** Önizleme: kartlar açılmaz, kaç satır olacağı döner. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class CountEntryDto {
  @IsUUID() productId!: string;
  /** Boş: sayımı temizle. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) quantity?: number | null;
  @IsOptional() @IsUUID() unitId?: string;
  @IsOptional() @IsBoolean() outOfStock?: boolean;
  /** Var olan sayımın üstüne ekle (barkodla art arda okutma). */
  @IsOptional() @IsBoolean() add?: boolean;
}

export class CountEntriesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => CountEntryDto) entries!: CountEntryDto[];
}

export class CountApproveLinesDto {
  @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) productIds!: string[];
  @IsBoolean() approved!: boolean;
}

export class CountRecountDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) quantity!: number;
  @IsOptional() @IsUUID() unitId?: string;
}

export class CountApproveDto {
  /** Onaylanmamış sayılan satırları da onayla ve eşitle. */
  @IsOptional() @IsBoolean() approveAll?: boolean;
}

export class CountSuggestQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
}

export class CountCheckQueryDto {
  @IsUUID() branchId!: string;
  @Matches(DAY_RE, DAY_MSG) date!: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  /** Ürün adı ya da stok kodu. */
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class ReasonDto {
  @IsString() @Length(5, 300, { message: 'Gerekçe en az 5 karakter olmalı.' }) reason!: string;
}

// --- Transfer ---

export class TransferLineDto {
  /** Düzeltmede satırın kimliği (transfer ayrıntısındaki `id`); yeni satırda ve gönderimde boş. */
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  /** Girilen birim başına kuruş (KDV hariç). Verilmezse öneri: depo çiftinin fiyat kuralı, yoksa kartın şube fiyatı, yoksa maliyeti. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) unitPrice?: number | null;
  /** İndirim oranı, on binde. Fiyatla birlikte verilmezse önerinin indirimi. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) discountBp?: number;
  /** Kaynak depoda elle seçilen parti. Boş (`null`): ilk biten ilk çıkar. Düzeltmede hiç verilmezse kayıtlı seçim korunur. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() lotId?: string | null;
}

/** Sevkte seçilebilecek partiler. */
export class TransferLotOptionsDto {
  @IsUUID() warehouseId!: string;
  @IsUUID() productId!: string;
}

export class TransferBodyDto extends ShipmentPlanDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) transferDate?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) vatRate?: number;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines!: TransferLineDto[];
  /** Kaynak depoda yeterli stok yoksa da gönder (bakiye eksiye düşer). */
  @IsOptional() @IsBoolean() force?: boolean;
  /**
   * Son kullanmasına ürünün sevk sınırından az kalan parti: `false` gelirse 409 `LOT_SHORT_LIFE` ile sorulur,
   * `true` onaydır. Verilmezse sorulmaz; uyarı yanıttaki `lotWarnings` alanındadır.
   */
  @IsOptional() @IsBoolean() confirmShortLife?: boolean;
}

export class CreateTransferDto extends TransferBodyDto {
  /** Yanıtı kaybolan isteğin tekrarı aynı kimlikle gelir; ilk kayıt döner, stok ikinci kez oynamaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsUUID() sourceWarehouseId!: string;
  @IsUUID() targetWarehouseId!: string;
  /** Hedefte hemen teslim alınmış say (aynı şubede varsayılan). */
  @IsOptional() @IsBoolean() receiveNow?: boolean;
  /** İrsaliye ve faturaları da oluştur (Gider ve kasa modülü gerekir). */
  @IsOptional() @IsBoolean() invoiced?: boolean;
  /** Sevkiyat hazırlanır: stok düşmez, `transfers/:id/dispatch` ile gönderilir. */
  @IsOptional() @IsBoolean() prepare?: boolean;
  /** Teslim farkını gönderen karara bağlar. Verilmezse başka şubeye hazırlanan sevkiyatta evet, ötekilerde hayır. */
  @IsOptional() @IsBoolean() sourceDecides?: boolean;
}

export class TransferQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsIn(['IN', 'OUT']) direction?: 'IN' | 'OUT';
  @IsOptional() @IsIn(['PREPARING', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED']) status?: 'PREPARING' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';
  /** Hazırlananlar da gelsin. Verilmezse gelmez: bu durumu bilmeyen ekran bugünkü listesini görür. */
  @IsOptional() @Transform(bool) @IsBoolean() includePreparing?: boolean;
  /** Yalnız planlanan zamanı geçmiş, teslim alınmamış olanlar (hazırlananlar dahil). */
  @IsOptional() @Transform(bool) @IsBoolean() late?: boolean;
  /** Yalnız farkı gönderenin kararını bekleyenler. */
  @IsOptional() @IsIn(['PENDING']) decision?: 'PENDING';
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @Transform(bool) @IsBoolean() groupByProduct?: boolean;
}

/** Depo çiftlerinde transfer fiyatı: kaynağın maliyetine oran eklenir. */
export class TransferPriceRuleDto {
  @IsUUID() sourceWarehouseId!: string;
  /** Aynı oran birden çok hedefe bir kerede yazılır. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) targetWarehouseIds!: string[];
  /** On binde (1500 = %15). 0: maliyetine. */
  @IsInt() @Min(0) @Max(100_000) markupBp!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class TransferPriceLineDto {
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
}

/** Bu depo çiftinde satırlara önerilecek fiyatlar; kayıt açmaz. */
export class TransferPricesDto {
  @IsUUID() sourceWarehouseId!: string;
  @IsUUID() targetWarehouseId!: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) transferDate?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TransferPriceLineDto) lines!: TransferPriceLineDto[];
}

export class TransferTargetsQueryDto {
  @IsUUID() sourceWarehouseId!: string;
}

// --- Raporlar ---

export class ConsumptionQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class UsageQueryDto extends ConsumptionQueryDto {
  @IsOptional() @IsIn(['day', 'week', 'month', 'year']) period?: 'day' | 'week' | 'month' | 'year';
}

export class UsageExportQueryDto extends UsageQueryDto {
  /** Dönem sütunlarında ne yazar: gerçek tüketim (varsayılan), satıştan düşen, zayi ya da sayım farkı. */
  @IsOptional() @IsIn(['actual', 'recipe', 'waste', 'count']) measure?: 'actual' | 'recipe' | 'waste' | 'count';
}

export class ProductInsightQueryDto extends ScopeQueryDto {}
