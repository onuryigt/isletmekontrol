import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_QUANTITY } from '../stock/stock';
import { ExtraCostsDto, RecipeLineDto } from '../stock/stock2.dto';
import { MAX_PLAN_ITEMS, MAX_STEPS, MAX_VERSION_LINES, WORK_ORDER_STATUSES } from './production';
import { tmsg } from '../i18n/msg';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const nullable = (_: unknown, v: unknown) => v !== null;
const QTY = { maxDecimalPlaces: 4 } as const;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

// --- Kategoriler ---

export class CategoryDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 60, { message: 'Kategori adı 1–60 karakter olmalı.' }) name!: string;
  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;
}

export class UpdateCategoryDto {
  @IsOptional() @IsString() @Length(1, 60, { message: 'Kategori adı 1–60 karakter olmalı.' }) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;
}

export class ArchiveDto {
  @IsBoolean() archived!: boolean;
}

// --- Reçete ayarı ve sürümleri ---

export class RecipeSettingsDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() categoryId?: string | null;
  /** Bir seferlik üretimin (verim kadar) hazırlık süresi, dakika. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(10080) batchMinutes?: number | null;
}

// --- Operasyon rotası (son tur) ---

export class RecipeStepDto {
  @IsString() @Length(1, 60, { message: 'Adım adı 1–60 karakter olmalı.' }) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() lineId?: string | null;
  /** Bir sefer için adım süresi (dakika). */
  @IsInt() @Min(1, { message: 'Adım süresi en az 1 dakika olmalı.' }) @Max(10080) minutes!: number;
  /** İş emri başına bir kez hazırlık süresi (dakika). */
  @IsOptional() @IsInt() @Min(0) @Max(1440) setupMinutes?: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class RecipeStepsDto {
  @IsArray() @ArrayMaxSize(MAX_STEPS, { message: tmsg('Reçetede en çok {sayi} adım olabilir.', { sayi: MAX_STEPS }) }) @ValidateNested({ each: true }) @Type(() => RecipeStepDto) steps!: RecipeStepDto[];
}

export class StepActionDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class SkipStepDto {
  @IsString() @Length(3, 500, { message: 'Adımı atlama gerekçesini yazın (en az 3 karakter).' }) note!: string;
}

export class FromMenuDto {
  @IsUUID() menuRecipeId!: string;
  /** Üretilecek yarı mamul kartı (türü SEMI, reçetesi olmayan). */
  @IsUUID() stockProductId!: string;
  /** Bir seferde kaç porsiyon (menü reçetesi × bu sayı malzeme, verim bu sayı). */
  @IsNumber(QTY, QTY_MSG) @Min(1) @Max(10000) portionsPerBatch!: number;
  /** Menü reçetesi bundan sonra hazır ürünü (porsiyon başına 1) düşsün mü. */
  @IsOptional() @IsBoolean() linkMenu?: boolean;
}

export class ProposeVersionDto extends ExtraCostsDto {
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) yieldQuantity!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(10080) batchMinutes?: number | null;
  @IsArray() @ArrayMinSize(1, { message: 'Reçeteye en az bir malzeme ekleyin.' }) @ArrayMaxSize(MAX_VERSION_LINES) @ValidateNested({ each: true }) @Type(() => RecipeLineDto) lines!: RecipeLineDto[];
  /** Verilirse sürüm onaylanınca reçetenin adımları bununla değişir; verilmezse adımlar olduğu gibi kalır. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_STEPS) @ValidateNested({ each: true }) @Type(() => RecipeStepDto) steps?: RecipeStepDto[];
  @IsString() @Length(3, 500, { message: 'Değişikliğin nedenini yazın (en az 3 karakter).' }) note!: string;
}

export class DecideVersionDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class RejectVersionDto {
  @IsString() @Length(3, 500, { message: 'Ret gerekçesini yazın (en az 3 karakter).' }) note!: string;
}

// --- Hatlar ---

export class LineDto {
  @IsUUID() branchId!: string;
  @IsUUID() warehouseId!: string;
  @IsString() @Length(1, 60, { message: 'Hat adı 1–60 karakter olmalı.' }) name!: string;
  @IsInt() @Min(1) @Max(1440, { message: 'Günlük çalışma süresi en çok 1440 dakika olabilir.' }) dailyMinutes!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class UpdateLineDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsString() @Length(1, 60, { message: 'Hat adı 1–60 karakter olmalı.' }) name?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1440, { message: 'Günlük çalışma süresi en çok 1440 dakika olabilir.' }) dailyMinutes?: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class LineQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

// --- İş emirleri ---

export class CreateWorkOrderDto {
  @IsUUID() recipeId!: string;
  /** Malzemenin düşeceği depo (iş emrinin şubesi bu deponun şubesidir). */
  @IsUUID() sourceWarehouseId!: string;
  /** Ürünün gireceği depo (boşsa malzeme deposu). Aynı şubede olmalı. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() outputWarehouseId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() lineId?: string | null;
  @Matches(DAY_RE, DAY_MSG) plannedDate!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 60, { message: 'Parti numarası 1–60 karakter olmalı.' }) lotNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expiryDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class WorkOrderQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn([...Object.keys(WORK_ORDER_STATUSES), 'OPEN', 'ALL']) status?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class PreviewQueryDto {
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity?: number;
}

/** Reçetenin malzeme ihtiyacı: depodaki stokla. */
export class RequirementQueryDto extends PreviewQueryDto {
  @IsUUID() warehouseId!: string;
}

export class WorkOrderNoteDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class RecordDto {
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  /** İş günü (boşsa bugün). */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) day?: string;
  /** Malzeme yetmese de kaydet (eksiye düşer); stok düzeltme izni ister. */
  @IsOptional() @IsBoolean() force?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class CompleteDto {
  /** Tamamlarken son üretim miktarı (boşsa yalnız kapatılır). */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity?: number | null;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) day?: string;
  @IsOptional() @IsBoolean() force?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class ReasonDto {
  @IsString() @Length(3, 500, { message: 'Gerekçeyi yazın (en az 3 karakter).' }) reason!: string;
}

// --- Plan ---

export class PlanDto {
  @IsUUID() warehouseId!: string;
  @IsString() @Length(1, 80, { message: 'Plan adı 1–80 karakter olmalı.' }) name!: string;
  @Matches(DAY_RE, DAY_MSG) startDate!: string;
  @Matches(DAY_RE, DAY_MSG) endDate!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class PlanItemDto {
  @IsUUID() recipeId!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() lineId?: string | null;
  @Matches(DAY_RE, DAY_MSG) plannedDate!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
}

export class PlanItemsDto {
  @IsArray() @ArrayMaxSize(MAX_PLAN_ITEMS) @ValidateNested({ each: true }) @Type(() => PlanItemDto) items!: PlanItemDto[];
}

export class MovePlanItemDto {
  @IsUUID() lineId!: string;
}

export class SuggestionsQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Bugün dahil kaç günün ihtiyacı. */
  @IsOptional() @Type(() => Number) @IsIn([1, 2, 3]) days?: number;
}

export class PlanQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}
