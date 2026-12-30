import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { PRICE_SOURCES, type PriceSource } from './price-source';

/** Yalnız uygulamada geçen indirim. Üründe 0, kategorisinin indirimine katılmaz demektir. */
export class AppDiscountDto {
  @IsString() @Matches(/^(item|category):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) target!: string;
  @IsInt() @Min(0) @Max(9000) percentBp!: number;
}

/** Üye uygulamasının şube ayarı. Yalnız gönderilen alan değişir; null alanı kaldırır (varsayılana döner). */
export class AppSettingsDto {
  /** false: şube uygulamadan gel-al siparişi almaz; telefon siparişi ve QR menü etkilenmez. */
  @IsOptional() @IsBoolean() pickup?: boolean | null;
  /** true: uygulama menüsünde görsel gösterilmez. */
  @IsOptional() @IsBoolean() hideImages?: boolean | null;
  /** Uygulamada fiyatın kaynağı; boşsa QR menünün kaynağı. */
  @IsOptional() @IsIn(PRICE_SOURCES) priceSource?: PriceSource | null;
  /** Liste bütünüyle yazılır; en yakın hedefin oranı geçer (ürün, kategorisi, üst kategorisi). */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ArrayUnique((r: AppDiscountDto) => r?.target) @ValidateNested({ each: true }) @Type(() => AppDiscountDto) discounts?: AppDiscountDto[] | null;
}
/** Şubenin teslimat ayarında duran kayıt: yalnız doldurulmuş alanlar. */
export type AppSettings = { [K in keyof AppSettingsDto]?: NonNullable<AppSettingsDto[K]> };
