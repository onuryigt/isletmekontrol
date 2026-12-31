import { Type } from 'class-transformer';
import { IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PRICE_SOURCES, type PriceSource } from './price-source';

/** Uygulamadan gel-al indiriminde tek hedefin oranı. Üründe 0, kategorisinin indirimine katılmaz demektir; null indirimi kaldırır. */
export class AppDiscountDto {
  @IsString() @Matches(/^(item|category):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) target!: string;
  @ValidateIf((r: AppDiscountDto) => r.percentBp !== null) @IsInt() @Min(0) @Max(9000) percentBp!: number | null;
}

export interface AppDiscount { target: string; percentBp: number }

/** Üye uygulamasının şube ayarı. Yalnız gönderilen alan değişir; null alanı kaldırır (varsayılana döner). */
export class AppSettingsDto {
  /** false: şube uygulamadan gel-al siparişi almaz; telefon siparişi ve QR menü etkilenmez. */
  @IsOptional() @IsBoolean() pickup?: boolean | null;
  /** true: şube uygulamadan eve servis siparişi alır. Ücret, bölge ve en az tutar paket ayarlarından gelir. */
  @IsOptional() @IsBoolean() delivery?: boolean | null;
  /** true: uygulama menüsünde görsel gösterilmez. */
  @IsOptional() @IsBoolean() hideImages?: boolean | null;
  /** Uygulamada fiyatın kaynağı; boşsa QR menünün kaynağı. */
  @IsOptional() @IsIn(PRICE_SOURCES) priceSource?: PriceSource | null;
  /** Yalnız bu hedefin indirimi değişir: açık kalmış eski bir ekran ötekileri geri getiremez. */
  @ValidateIf((d: AppSettingsDto) => d.discount !== undefined) @IsDefined() @ValidateNested() @Type(() => AppDiscountDto) discount?: AppDiscountDto;
}
/** Şubenin teslimat ayarında duran kayıt: yalnız doldurulmuş alanlar. */
export type AppSettings = { [K in Exclude<keyof AppSettingsDto, 'discount'>]?: NonNullable<AppSettingsDto[K]> } & {
  /** En yakın hedefin oranı geçer (ürün, kategorisi, üst kategorisi). */
  discounts?: AppDiscount[];
};
