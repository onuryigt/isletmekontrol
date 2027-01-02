import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { ADJUST_REASON_KEYS, AdjustReason, MAX_QUANTITY } from './stock';
import { tmsg } from '../i18n/msg';

const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const QTY = { maxDecimalPlaces: 4 } as const;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };

/** En çok bu kadar satır tek toplu düzeltmede yazılır. */
export const BULK_ADJUST_MAX_LINES = 500;

export class BranchLevelLineDto {
  @IsUUID() branchId!: string;
  /** Boş (null) kart değerine düşer; 0 o şubede izlemeyi kapatır. Stok birimiyle. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) criticalLevel?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) maxLevel?: number | null;
}

export class SetBranchLevelsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => BranchLevelLineDto) levels!: BranchLevelLineDto[];
}

export class MatrixQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** Yalnız en az bir şubede kritik olan ürünler. */
  @IsOptional() @Transform(bool) @IsBoolean() critical?: boolean;
  /** Elinde stok kalan arşivli ürünler: listeye katılır ya da yalnız onlar gelir. Verilmezse gelmez. */
  @IsOptional() @IsIn(['include', 'only']) archived?: 'include' | 'only';
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class CriticalQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class BulkAdjustLineDto {
  @IsUUID() productId!: string;
  /** Yeni sayılan miktar (`unitId` biriminde; verilmezse stok birimiyle). Fark kadar düzeltme hareketi yazılır. */
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) quantity!: number;
  /** Girilen birim (ör. alış birimi "koli"); stok birimiyle aynı aileden olmalı. */
  @IsOptional() @IsUUID() unitId?: string;
}

export class BulkAdjustDto {
  @IsUUID() warehouseId!: string;
  @IsIn(ADJUST_REASON_KEYS, { message: 'Düzeltme nedeni seçin.' }) reason!: AdjustReason;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
  @IsArray()
  @ArrayMinSize(1, { message: 'En az bir satır gönderin.' })
  @ArrayMaxSize(BULK_ADJUST_MAX_LINES, { message: tmsg('Tek seferde en çok {sayi} satır düzeltilebilir.', { sayi: BULK_ADJUST_MAX_LINES }) })
  @ValidateNested({ each: true })
  @Type(() => BulkAdjustLineDto)
  lines!: BulkAdjustLineDto[];
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class CriticalTransferQueryDto {
  @IsUUID() productId!: string;
  /** Kritik hücrenin şubesi (talep eden). */
  @IsUUID() branchId!: string;
}

export class CriticalTransferDto extends CriticalTransferQueryDto {
  /** Talep eden depo (şubenin deposu). */
  @IsUUID() warehouseId!: string;
  /** Malı verecek depo (başka şube). */
  @IsUUID() supplyWarehouseId!: string;
  /** Stok birimiyle miktar. */
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

/** Kullanıma göre önerilen seviyelerden tek seferde en çok bu kadarı yazılır. */
export const ADVICE_MAX_LINES = 200;

export class LevelAdviceLineDto {
  @IsUUID() productId!: string;
  @IsUUID() branchId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) criticalLevel!: number;
  /** Yalnız kritik seviye azamiyi geçince gönderilir; verilmezse azami değişmez. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) maxLevel?: number | null;
  /** Kişinin ekranda gördüğü seviye (yoksa null). O sırada değiştiyse 409; verilmezse bakılmaz. */
  @IsOptional() @ValidateIf(nullable) @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) seenCritical?: number | null;
}

export class ApplyLevelAdviceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(ADVICE_MAX_LINES) @ValidateNested({ each: true }) @Type(() => LevelAdviceLineDto) items!: LevelAdviceLineDto[];
}
