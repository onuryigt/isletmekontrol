import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PRICE_SOURCES, type PriceSource } from './price-source';

/** Üye uygulamasının şube ayarı. Yalnız gönderilen alan değişir; null alanı kaldırır (varsayılana döner). */
export class AppSettingsDto {
  /** false: şube uygulamadan gel-al siparişi almaz; telefon siparişi ve QR menü etkilenmez. */
  @IsOptional() @IsBoolean() pickup?: boolean | null;
  /** true: uygulama menüsünde görsel gösterilmez. */
  @IsOptional() @IsBoolean() hideImages?: boolean | null;
  /** Uygulamada fiyatın kaynağı; boşsa QR menünün kaynağı. */
  @IsOptional() @IsIn(PRICE_SOURCES) priceSource?: PriceSource | null;
}
/** Şubenin teslimat ayarında duran kayıt: yalnız doldurulmuş alanlar. */
export type AppSettings = { [K in keyof AppSettingsDto]?: NonNullable<AppSettingsDto[K]> };
