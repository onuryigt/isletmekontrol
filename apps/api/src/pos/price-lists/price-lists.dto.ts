import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

import { FOREIGN_CODES, type ForeignCode } from '../foreign-cash';

const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
export const MAX_LIST_PRICE = 1_000_000_000;

export class PriceListQueryDto {
  @IsUUID() businessId!: string;
}
export class PriceListNameDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(60) name!: string;
}
export class CreatePriceListDto extends PriceListNameDto {
  @IsUUID() businessId!: string;
  /** Fiyatları kopyalanacak liste. */
  @IsOptional() @IsUUID() copyFromId?: string;
}
export class ListPriceDto {
  @Matches(/^(item|option):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) target!: string;
  /** Listenin biriminde (kuruş ya da dövizin yüzde biri); null listeden çıkarır (bugünkü fiyat geçer). Seçenekte eksi olabilir. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(-MAX_LIST_PRICE) @Max(MAX_LIST_PRICE) price!: number | null;
  /** Ekranın okuduğu liste fiyatı; null listede yoktu. O arada değiştiyse hiçbir satır yazılmaz. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() was?: number | null;
}
export class ListPricesDto {
  @IsArray() @ArrayMaxSize(2000) @ArrayUnique((p: ListPriceDto | null) => p?.target) @ValidateNested({ each: true }) @Type(() => ListPriceDto) prices!: ListPriceDto[];
  /** Ekranın gördüğü liste birimi; dövizli listede zorunludur ki eski ekran dövize lira yazmasın. */
  @IsOptional() @IsIn(FOREIGN_CODES) currency?: ForeignCode;
}
export class PriceListCurrencyDto {
  /** `null`: liste işletmenin birimiyle yazılır, son hesaplanan fiyatlar kalır. */
  @ValidateIf((_, v) => v !== null) @IsIn(FOREIGN_CODES) currency!: ForeignCode | null;
  /** Hesaplanan karşılık bu katına yuvarlanır (kuruş). */
  @IsOptional() @IsIn([1, 5, 10, 25, 50, 100, 250, 500, 1000]) roundTo?: number;
}
export class FillPriceListDto {
  /** Baz puan: 1000 yüzde 10 zam, -500 yüzde 5 indirim. */
  @IsOptional() @IsInt() @Min(-10_000) @Max(100_000) percentBp?: number;
  /** Kuruş; yüzdeden sonra eklenir. */
  @IsOptional() @IsInt() @Min(-MAX_LIST_PRICE) @Max(MAX_LIST_PRICE) amount?: number;
  /** Sonuç bu katına yuvarlanır (kuruş). */
  @IsOptional() @IsIn([1, 5, 10, 25, 50, 100, 250, 500, 1000]) roundTo?: number;
  /** `CENTER`: merkez fiyatından; `LIST`: listedeki fiyattan, listede yoksa merkezden. */
  @IsIn(['CENTER', 'LIST']) from!: 'CENTER' | 'LIST';
  /** `LIST` ile zorunlu: listenin okunduğu andaki `updatedAt`. */
  @ValidateIf((d: FillPriceListDto) => d.from === 'LIST') @IsISO8601({ strict: true }) expectedUpdatedAt?: string;
  /** Ekranın gördüğü liste birimi; dövizli listede zorunludur. Tutar ve yuvarlama bu birimdedir. */
  @IsOptional() @IsIn(FOREIGN_CODES) currency?: ForeignCode;
  /** Yalnız bu kategorilerin ürünleri; boşsa hepsi. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) categoryIds?: string[];
}
export class PriceListLinksDto {
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsUUID('all', { each: true }) branchIds!: string[];
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsUUID('all', { each: true }) areaIds!: string[];
  /** İşletmenin kendi sipariş türleri (`settings.orderTypes`); gönderilmezse kayıtlı bağ kalır. */
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ArrayUnique() @IsString({ each: true }) orderTypes?: string[];
}
