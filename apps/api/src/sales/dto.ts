import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateSourceDto {
  @IsUUID() businessId!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsIn(['FILE', 'API']) kind!: 'FILE' | 'API';
  /** Dosya kaynağında bütün satışların yazılacağı şube (boşsa dosyadaki şube sütunu). */
  @IsOptional() @IsUUID() branchId?: string | null;
}

export class UpdateSourceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsObject() mapping?: Record<string, unknown>;
}

export class CreateKeyDto {
  @IsUUID() branchId!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
}

export class FileRowsDto {
  @IsString() @MinLength(1) @MaxLength(200) fileName!: string;
  /** İlk satır başlık. Hücreler metin, sayı ya da boş (ayrıca serviste denetlenir). */
  @IsArray() rows!: unknown[];
  /** Verilmezse kaynağa kayıtlı eşleme kullanılır. İçe aktarmada verilen eşleme kaynağa kaydedilir. */
  @IsOptional() @IsObject() mapping?: Record<string, unknown>;
}

export class SalesQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class SalesSummaryQueryDto extends SalesQueryDto {
  /** Karşılaştırma: önceki eşit uzunlukta dönem ya da geçen yılın aynı günleri. */
  @IsOptional() @IsIn(['previous', 'lastYear']) compare?: 'previous' | 'lastYear';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) top?: number;
}

export const EXPORT_TABLES = ['branches', 'days', 'hours', 'payments', 'products', 'categories', 'staff', 'tax'] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export class SalesExportQueryDto extends SalesQueryDto {
  @IsIn(EXPORT_TABLES) table!: ExportTable;
}

export const SALES_LIST_KINDS = ['ALL', 'SALE', 'CANCELLED', 'RETURN', 'DISCOUNTED'] as const;
export type SalesListKind = (typeof SALES_LIST_KINDS)[number];
const PAYMENT_FILTERS = ['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER'] as const;

export class SalesListQueryDto extends SalesQueryDto {
  /** ALL: hepsi; SALE: tamamlanmış satışlar; CANCELLED: iptaller; RETURN: iadeler; DISCOUNTED: indirimli fişler. */
  @IsOptional() @IsIn(SALES_LIST_KINDS) kind?: SalesListKind;
  @IsOptional() @IsIn(PAYMENT_FILTERS) method?: (typeof PAYMENT_FILTERS)[number];
  /** Fişin eşlenmiş personeli (üyelik). */
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
  /** Fiş numarasında ya da kasadaki fiş kimliğinde arar. */
  @IsOptional() @IsString() @MaxLength(60) q?: string;
}

/** Tek ürünün satış ayrıntısı: ad, satış satırındaki adla birebir. */
export class SalesProductQueryDto extends SalesQueryDto {
  @IsString() @MinLength(1) @MaxLength(200) name!: string;
}

// ---- Şüpheli işlemler (37. aşama) ----

export const SALE_ALERT_KINDS = ['ALL', 'CANCELLED', 'CANCELLED_AFTER_CLOSE', 'RETURN', 'HIGH_DISCOUNT'] as const;
export type SaleAlertKindFilter = (typeof SALE_ALERT_KINDS)[number];
export const SALE_REVIEW_FILTERS = ['ALL', 'PENDING', 'OK', 'ISSUE'] as const;
export type SaleReviewFilter = (typeof SALE_REVIEW_FILTERS)[number];

export class SaleAlertsSummaryQueryDto extends SalesQueryDto {
  @IsOptional() @IsUUID() staffId?: string;
}

export class SaleAlertsQueryDto extends SaleAlertsSummaryQueryDto {
  /** CANCELLED bütün iptalleri (sonradan iptaller dahil) getirir. */
  @IsOptional() @IsIn(SALE_ALERT_KINDS) kind?: SaleAlertKindFilter;
  /** PENDING: incelenmemiş; OK: sorun yok; ISSUE: sorunlu. */
  @IsOptional() @IsIn(SALE_REVIEW_FILTERS) review?: SaleReviewFilter;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

export const SALE_ALERT_EXPORTS = ['suspicious', 'discount-staff', 'discount-days'] as const;
export type SaleAlertExport = (typeof SALE_ALERT_EXPORTS)[number];

export class SaleAlertsExportQueryDto extends SaleAlertsQueryDto {
  @IsIn(SALE_ALERT_EXPORTS) table!: SaleAlertExport;
}

/** Şubenin şüpheli işlem kuralları. Tutarlar TL; verilmeyen alan olduğu gibi kalır. */
export class SetSaleAlertSettingsDto {
  @IsOptional() @IsBoolean() notifyEnabled?: boolean;
  @IsOptional() @IsBoolean() cancelEnabled?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) cancelMinTotal?: number;
  @IsOptional() @IsBoolean() returnEnabled?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) returnMinTotal?: number;
  @IsOptional() @IsBoolean() discountEnabled?: boolean;
  /** İndirimin indirimsiz tutara oranı bu yüzdeye ulaşınca şüpheli (1-100). */
  @IsOptional() @IsInt() @Min(1) @Max(100) discountMinPct?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) discountMinTotal?: number;
}

export class ReviewSaleDto {
  /** OK: sorun yok; ISSUE: sorunlu (not zorunlu). */
  @IsIn(['OK', 'ISSUE']) status!: 'OK' | 'ISSUE';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// ---- Kasa bağlantısı (push) ----

/** Garson/kasiyer: kasadaki kimliği ve/veya adı (en az biri). 34. aşama. */
export class PushStaffDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) id?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
}

export class PushItemDto {
  @IsString() @MinLength(1) @MaxLength(200) name!: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(-1_000_000) @Max(1_000_000) quantity!: number;
  /** TL, KDV dahil. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) unitPrice!: number;
  /** TL, KDV dahil, satır indirimi düşülmüş. Verilmezse miktar × birim fiyat. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) total?: number;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(100) code?: string;
  /** KDV oranı yüzde olarak (ör. 10) ve/veya kasadaki KDV adı (ör. "KDV1"). 34. aşama. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate?: number;
  @IsOptional() @IsString() @MaxLength(60) taxLabel?: string;
  /** Satırı giren garson (fişin garsonundan farklıysa). */
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) staff?: PushStaffDto;
}

export class PushPaymentDto {
  /** CASH, CARD, MEAL_CARD, ONLINE, OTHER ya da kasadaki ad ("Multinet"). */
  @IsString() @MinLength(1) @MaxLength(60) method!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) amount!: number;
}

export class PushSaleDto {
  @IsString() @MinLength(1) @MaxLength(120) externalId!: string;
  @IsOptional() @IsString() @MaxLength(60) receiptNo?: string;
  /** ISO 8601, saat dilimiyle (ör. 2026-12-11T13:45:00+03:00). */
  @IsDateString({ strict: true }) @Matches(/(Z|[+-]\d{2}:?\d{2})$/, { message: 'soldAt saat dilimi içermeli (Z ya da +03:00).' }) soldAt!: string;
  @IsOptional() @IsIn(['SALE', 'RETURN']) type?: 'SALE' | 'RETURN';
  @IsOptional() @IsIn(['COMPLETED', 'CANCELLED']) status?: 'COMPLETED' | 'CANCELLED';
  /** TL, KDV dahil, indirim düşülmüş fiş toplamı. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) total!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) discountTotal?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) taxTotal?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PushItemDto) items?: PushItemDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PushPaymentDto) payments?: PushPaymentDto[];
  /** Fişin garsonu/kasiyeri. Prim ve hedefte satış bu kişiye yazılır (eşlendiyse). */
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) staff?: PushStaffDto;
}

/** Gün sonu (Z) raporu gönderimi. 34. aşama. */
export class PushZReportDto {
  /** İş günü, YYYY-AA-GG (şubenin günü). */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'businessDate YYYY-AA-GG biçiminde olmalı.' }) businessDate!: string;
  /** Z numarası; aynı gün birden çok kasa (yazarkasa) varsa ayırt eder. */
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) zNo?: string;
  /** TL, KDV dahil net satış (iadeler düşülmüş). */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) total!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) receiptCount?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) cashTotal?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(-100_000_000) @Max(100_000_000) cardTotal?: number;
}

export class PushZReportsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(62) @ValidateNested({ each: true }) @Type(() => PushZReportDto) zReports!: PushZReportDto[];
}

export class PushSalesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PushSaleDto) sales!: PushSaleDto[];
}

export class SetSalesTargetDto {
  /**
   * Haftanın her günü için hedef net ciro (TL, KDV dahil), pazartesiden
   * pazara 7 değer. 0: o gün hedef yok (ör. kapalı gün).
   */
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @IsNumber({ maxDecimalPlaces: 2 }, { each: true })
  @Min(0, { each: true })
  @Max(100_000_000, { each: true })
  dailyAmounts!: number[];
  @IsOptional() @IsBoolean() alertEnabled?: boolean;
  /** Net ciro hedefin yüzde kaçının altında kalırsa bildirim gitsin (1-100, varsayılan 100). */
  @IsOptional() @IsInt() @Min(1) @Max(100) alertThresholdPct?: number;
  /** Dünün kontrol edileceği saat, şubenin saatiyle (0-23, varsayılan 9). */
  @IsOptional() @IsInt() @Min(0) @Max(23) checkHour?: number;
  /** Açılış saati (0-23, varsayılan 9) ve kapanış saati (1-24, varsayılan 23), şubenin saatiyle. */
  @IsOptional() @IsInt() @Min(0) @Max(23) openHour?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24) closeHour?: number;
  /** Gün içinde hedefin gerisinde kalınca uyarı (varsayılan kapalı). */
  @IsOptional() @IsBoolean() intradayEnabled?: boolean;
  /** Bu saate kadar beklenen cironun yüzde kaçının altında uyarı (1-100, varsayılan 80). */
  @IsOptional() @IsInt() @Min(1) @Max(100) intradayThresholdPct?: number;
  /** Gün içi kontrolün başladığı saat (varsayılan 13; açılış ile kapanış arasında). */
  @IsOptional() @IsInt() @Min(0) @Max(23) intradayFromHour?: number;
  /** Açık saatte bu kadar dakika satış gelmezse uyarı (0: kapalı, ya da 30-720). */
  @IsOptional() @IsInt() @Min(0) @Max(720) noSalesMinutes?: number;
}
