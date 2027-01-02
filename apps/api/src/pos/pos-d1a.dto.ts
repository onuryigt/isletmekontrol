/**
 * D1a (satış ekranı geriye dönük düzeltmeleri) uçlarının girdileri:
 * önceki adisyonlar süzgeci, PIN'le doğrudan giriş, ödeme yöntemi sırası.
 */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';

const DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/;

/**
 * GET /pos/receipts/match: iade edilecek ürünler, virgülle. Her biri `<ürün>:<adet>`; seçenek ve menü bileşeni
 * seçildiyse `:<kimlik>_<kimlik>…`, fiyatı elle yazıldıysa `@<birim fiyat>` eklenir.
 */
const MATCH_ITEM = String.raw`[0-9a-f-]{36}:(?!0+(?:\.0+)?(?:[,:@]|$))\d{1,3}(?:\.\d{1,3})?(?::[0-9a-f-]{36}(?:_[0-9a-f-]{36}){0,39})?(?:@\d{1,9})?`;
export class ReceiptMatchQueryDto {
  @IsString() @Matches(new RegExp(`^${MATCH_ITEM}(?:,${MATCH_ITEM}){0,39}$`, 'i'), { message: 'Ürün ve adet okunamadı.' }) items!: string;
}

/** GET /pos/receipts: kapanmış adisyonlar (tarih aralığı şubenin saat diliminde, uçlar dahil). */
export class ReceiptQueryDto {
  @IsOptional() @IsDateString({ strict: true }) @Matches(DAY, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(DAY, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) to?: string;
  /** Masa kimliği ya da `QUICK` (masasız satışlar). */
  @IsOptional() @ValidateIf((o: ReceiptQueryDto) => o.table !== 'QUICK') @IsUUID() table?: string;
  /** Personel (açan, garson ya da ödemeyi alan). */
  @IsOptional() @IsUUID() staff?: string;
  /** Ödeme yöntemi. */
  @IsOptional() @IsUUID() method?: string;
  /** Adisyon numarası. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99_999_999) number?: number;
  @IsOptional() @IsIn(['ALL', 'PAID', 'CANCELLED']) status?: 'ALL' | 'PAID' | 'CANCELLED';
  /** POS-10b: yalnız çevrimdışı açılan ya da ödemesi çevrimdışı alınan adisyonlar. */
  @IsOptional() @IsIn(['only', 'exclude']) offline?: 'only' | 'exclude';
  /** Tutar aralığı (kuruş, uçlar dahil): adisyonun toplamı ya da tek bir ödemesi. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_000_000_000) amountMin?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_000_000_000) amountMax?: number;
  /** Hesabı bölünmüş, başka adisyon katılmış, servis ücretli, indirimli, iadeli. */
  @IsOptional() @IsIn(['yes']) split?: 'yes';
  @IsOptional() @IsIn(['yes']) merged?: 'yes';
  @IsOptional() @IsIn(['yes']) service?: 'yes';
  @IsOptional() @IsIn(['yes']) discount?: 'yes';
  @IsOptional() @IsIn(['yes']) refunded?: 'yes';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(50) pageSize?: number;
}

export class DailyLimitDto {
  @IsArray() @ArrayMinSize(7) @ArrayMaxSize(7)
  @IsInt({ each: true }) @Min(0, { each: true }) @Max(99_999, { each: true })
  limits!: number[];
}

/** POST /pos/session/pin: ad seçmeden PIN'le giriş. */
export class DirectPinLoginDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @Matches(/^\d{4,6}$/, { message: 'PIN 4 ile 6 arasında rakamdan oluşmalı.' }) pin!: string;
}
