/** Kapsamı kilitli toplu düzenleme ve şube farklarını merkeze döndürme. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { BULK_MAX } from './catalog-bulk.dto';

const given = (_: unknown, v: unknown) => v !== undefined;
const value = (_: unknown, v: unknown) => v !== undefined && v !== null;
const trim = ({ value: v }: { value: unknown }) => (typeof v === 'string' ? v.trim() : v);

/** Ürünler: ya kimlik listesi ya da kategori (alt kategorileriyle). */
export class BulkSelectionDto {
  @IsUUID() businessId!: string;
  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BULK_MAX) @ArrayUnique() @IsUUID('all', { each: true }) ids?: string[];
  @ValidateIf(given) @IsUUID() categoryId?: string;
}

/** Yalnız gönderilen alan değişir. */
export class BulkEditFieldsDto {
  // İşletme geneli
  @ValidateIf(given) @IsBoolean() active?: boolean;
  @ValidateIf(given) @IsBoolean() favorite?: boolean;
  @ValidateIf(value) @IsInt() @Min(1) @Max(9) courseNo?: number | null;
  /** Boş metin ya da null açıklamayı kaldırır. */
  @ValidateIf(value) @Transform(trim) @IsString() @Length(0, 1000) description?: string | null;
  /** Ürünün kendi istasyonları (tam liste); boş liste kategorinin yönlendirmesine döner. */
  @ValidateIf(given) @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) stationIds?: string[];
  @ValidateIf(given) @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) addGroupIds?: string[];
  @ValidateIf(given) @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) removeGroupIds?: string[];
  // Yalnız `branchId` ile
  /** Bu şubede satışta mı. */
  @ValidateIf(given) @IsBoolean() available?: boolean;
  /** Bu şubenin KDV oranı (on binde); null ürünün oranına döner. */
  @ValidateIf(value) @IsInt() @Min(0) @Max(10_000) branchTaxRateBp?: number | null;
  /** Bu şubedeki doğrudan yazıcılar (tam liste); öteki şubelerin yazıcıları ve ürünün istasyonları kalır. */
  @ValidateIf(given) @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) branchPrinterIds?: string[];
  /** Bu şubede sorulmayacak ve yeniden sorulacak seçim grupları (yalnız ürüne bağlı olanlar değişir). */
  @ValidateIf(given) @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) hideGroupIds?: string[];
  @ValidateIf(given) @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) showGroupIds?: string[];
}

export class BulkEditDto extends BulkSelectionDto {
  /** Verilirse yalnız bu şube değişir; verilmezse işletme geneli. */
  @ValidateIf(value) @IsUUID() branchId?: string | null;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => BulkEditFieldsDto) set!: BulkEditFieldsDto;
  /** Ön izlemedeki `changed`; tutmazsa hiçbir şey yazılmaz (409). */
  @IsOptional() @IsInt() @Min(0) expected?: number;
}

export const RESET_PARTS = ['PRICE', 'AVAILABLE', 'TAX'] as const;
export type ResetPart = (typeof RESET_PARTS)[number];

export class BranchResetDto extends BulkSelectionDto {
  /** Verilmezse işletmenin bütün açık şubeleri. */
  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ArrayUnique() @IsUUID('all', { each: true }) branchIds?: string[];
  /** Verilmezse fiyat ve satış durumu; KDV oranı (`TAX`) yalnız açıkça istenince döner. */
  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @IsIn(RESET_PARTS, { each: true }) parts?: ResetPart[];
  @ValidateIf(value) @Transform(trim) @IsString() @Length(0, 200) reason?: string | null;
  @IsOptional() @IsInt() @Min(0) expected?: number;
}
