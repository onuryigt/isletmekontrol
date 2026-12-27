import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MAX_FOOTER } from '../printing/print-types';
import { PRICE_SOURCES, type PriceSource } from './price-source';

export const CALL_NUMBER_MODES = ['OFF', 'OPTIONAL', 'REQUIRED'] as const;
export const CALL_NUMBER_KINDS = ['MARKER', 'TABLE'] as const;
export const MEMBER_LOGINS = ['OFF', 'CARD', 'SMS', 'BOTH'] as const;
export const HOME_KINDS = ['CATEGORY', 'ITEM'] as const;

export class KioskHomeDto {
  @IsIn(HOME_KINDS) kind!: (typeof HOME_KINDS)[number];
  @IsUUID() id!: string;
}

/** Yalnız gönderilen alan değişir; null alanı kaldırır (bugünkü davranışa döner). */
export class KioskSettingsDto {
  /** Kiosk açık kalır ama sipariş almaz. */
  @IsOptional() @IsBoolean() outOfService?: boolean | null;
  /** Dokunulmazsa başa dönme süresi (sn). */
  @IsOptional() @IsInt() @Min(15) @Max(600) idleSeconds?: number | null;
  /** Müşteri işaretçi ya da masa numarası girer mi. */
  @IsOptional() @IsIn(CALL_NUMBER_MODES) callNumber?: (typeof CALL_NUMBER_MODES)[number] | null;
  /** MARKER: aynı numara iki açık adisyonda olamaz. TABLE: aynı masadan birden çok sipariş alınır. */
  @IsOptional() @IsIn(CALL_NUMBER_KINDS) callNumberKind?: (typeof CALL_NUMBER_KINDS)[number] | null;
  /** Müşteriye "burada mı, paket mi" sorulur; kapalıyken her sipariş pakettir. */
  @IsOptional() @IsBoolean() askPlace?: boolean | null;
  /** Sadakat üyesi kioskta nasıl tanınır: kart koduyla, telefona gelen SMS koduyla ya da ikisiyle. */
  @IsOptional() @IsIn(MEMBER_LOGINS) memberLogin?: (typeof MEMBER_LOGINS)[number] | null;
  /** false: üye kioskta yalnız kazanır, harcamaz. */
  @IsOptional() @IsBoolean() memberSpend?: boolean | null;
  /** false: kioskta ürün önerisi gösterilmez. */
  @IsOptional() @IsBoolean() suggestions?: boolean | null;
  /** Kioskta fiyatın kaynağı; boşsa QR menünün kaynağı. */
  @IsOptional() @IsIn(PRICE_SOURCES) priceSource?: PriceSource | null;
  @IsOptional() @IsIn(['LIGHT', 'DARK', 'OLIVE', 'SEA', 'SPICE']) theme?: string | null;
  @IsOptional() @Matches(/^#[a-fA-F0-9]{6}$/) color?: string | null;
  /** Kiosk siparişinin fişindeki alt metin; boşsa şubenin fiş metni basılır. */
  @IsOptional() @IsString() @MaxLength(MAX_FOOTER) receiptFooter?: string | null;
  /** Kioska özel kategori sırası; yazılmayan kategori sona kalır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ArrayUnique() @IsUUID('all', { each: true }) categoryIds?: string[] | null;
  @IsOptional() @IsArray() @ArrayMaxSize(9) @ArrayUnique((h: KioskHomeDto) => h?.kind + ':' + h?.id) @ValidateNested({ each: true }) @Type(() => KioskHomeDto) home?: KioskHomeDto[] | null;
}
/** Şubenin teslimat ayarında duran kayıt: yalnız doldurulmuş alanlar. */
export type KioskSettings = { [K in keyof KioskSettingsDto]?: NonNullable<KioskSettingsDto[K]> };
