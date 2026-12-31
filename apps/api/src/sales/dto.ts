import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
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

import { COST_METHODS, type CostMethod } from '../stock/daily-costs';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Saat dilimi içeren ISO 8601 anı. */
const TZ_RE = /(Z|[+-]\d{2}:?\d{2})$/;
/** Virgülle ayrılmış en fazla 150 kimlik. */
const UUID_LIST = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(,[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}){0,149}$/i;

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
  /** `1`: kapsamda birden çok para birimi varsa 409 yerine birim başına ayrı özet (`byCurrency`). */
  @IsOptional() @IsIn(['1']) byCurrency?: '1';
}

export class RevenueWhyQueryDto extends SalesQueryDto {
  /** `week`: haftanın aynı günleri (7 günün katı kadar geri). */
  @IsOptional() @IsIn(['week', 'previous', 'lastYear']) compare?: 'week' | 'previous' | 'lastYear';
  /** `1`: dönem bugün bitiyorsa kıyas dönemi de bu saatte kesilir. */
  @IsOptional() @IsIn(['1']) sameTime?: '1';
  /** `1`: arşivlenen şubeler sayılmaz (ana sayfadaki kart gibi). */
  @IsOptional() @IsIn(['1']) open?: '1';
  /** `1`: günü henüz başlamamış şube kendi süren iş günüyle sayılır (ana sayfadaki kart gibi). */
  @IsOptional() @IsIn(['1']) ownDay?: '1';
}

export const EXPORT_TABLES = ['branches', 'days', 'hours', 'payments', 'products', 'categories', 'staff', 'tax'] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export class SalesExportQueryDto extends SalesQueryDto {
  @IsIn(EXPORT_TABLES) table!: ExportTable;
}

export const SALES_LIST_SORTS = ['soldAt', 'total', 'discount', 'table', 'guests', 'openedAt', 'closedAt', 'receipt'] as const;
export type SalesListSort = (typeof SALES_LIST_SORTS)[number];

export const SALES_LIST_KINDS = ['ALL', 'SALE', 'CANCELLED', 'RETURN', 'DISCOUNTED', 'OPEN'] as const;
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
  /** Sıralama (57. aşama): satış zamanı (varsayılan), tutar, indirim, masa, kişi sayısı, açılış, kapanış. */
  @IsOptional() @IsIn(SALES_LIST_SORTS) sort?: SalesListSort;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
}

/** Fiş listesinin dışa aktarımı: listedeki süzgeç ve sıralama, bütün satırlar (en fazla 20.000). */
export class SalesListExportQueryDto extends SalesListQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** Tek ürünün satış ayrıntısı: ad, satış satırındaki adla birebir. */
export class SalesProductQueryDto extends SalesQueryDto {
  @IsString() @MinLength(1) @MaxLength(200) name!: string;
}

// ---- Şüpheli işlemler (37. aşama) ----

export const SALE_ALERT_KINDS = ['ALL', 'CANCELLED', 'CANCELLED_AFTER_CLOSE', 'RETURN', 'HIGH_DISCOUNT', 'UNPAID', 'TREAT'] as const;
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
  /** "Ödenmez" ile kapanan tutar bu tutara ulaşınca şüpheli. */
  @IsOptional() @IsBoolean() unpaidEnabled?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) unpaidMinTotal?: number;
  /** Fişin ikram değeri (liste fiyatıyla) bu tutara ulaşınca şüpheli. */
  @IsOptional() @IsBoolean() treatEnabled?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) treatMinTotal?: number;
  /** Bildirimin gideceği üyelikler; boş dizi: şubenin satışlarını gören herkes. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ArrayUnique() @IsUUID(undefined, { each: true }) notifyMemberIds?: string[];
}

/** Personelin iptal, iade ve indirim oranının kendi ve şube geçmişiyle karşılaştırması. */
export class StaffDeviationQueryDto extends SaleAlertsSummaryQueryDto {
  /** Dönemin başından geriye kaç gün geçmiş sayılır (varsayılan 90). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(28) @Max(366) historyDays?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

export class OddReceiptsQueryDto extends SaleAlertsSummaryQueryDto {
  /** En az puan (varsayılan 35). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) minScore?: number;
  @IsOptional() @IsIn(SALE_REVIEW_FILTERS) review?: SaleReviewFilter;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

export class ReviewSaleDto {
  /** OK: sorun yok; ISSUE: sorunlu (not zorunlu). */
  @IsIn(['OK', 'ISSUE']) status!: 'OK' | 'ISSUE';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** Sıra dışılık puanı listesinden inceleniyor: fiş şubenin şüpheli işlem kurallarına girmese de not yazılır. */
  @IsOptional() @IsBoolean() odd?: boolean;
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
  // ---- 38. aşama: isteğe bağlı ek alanlar ----
  /** İkram: müşteriden alınmaz. Satır tutarı ikramın değeri olarak saklanır, ciroya girmez. */
  @IsOptional() @IsBoolean() treat?: boolean;
  /** Menü (set) içinde satıldı. */
  @IsOptional() @IsBoolean() inBundle?: boolean;
  /** Satır indirimi (TL), adı ve sebebi. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) discount?: number;
  @IsOptional() @IsString() @MaxLength(120) discountName?: string;
  @IsOptional() @IsString() @MaxLength(200) discountReason?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  /** Fişten silinen kalem: satış sayılmaz; silinen ürün raporunda görünür. */
  @IsOptional() @IsBoolean() removed?: boolean;
  /** Silinen kalem atık mı (hazırlandıktan sonra silindi). */
  @IsOptional() @IsBoolean() waste?: boolean;
  @IsOptional() @IsBoolean() sentToKitchen?: boolean;
  @IsOptional() @IsString() @MaxLength(200) removeReason?: string;
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) removedBy?: PushStaffDto;
  @IsOptional() @IsDateString({ strict: true }) @Matches(TZ_RE, { message: 'removedAt saat dilimi içermeli (Z ya da +03:00).' }) removedAt?: string;
}

export class PushPaymentDto {
  /** CASH, CARD, MEAL_CARD, ONLINE, OTHER ya da kasadaki ad ("Multinet"). */
  @IsString() @MinLength(1) @MaxLength(60) method!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) amount!: number;
  // ---- 38. aşama: banka künyesi ve ödeme ayrıntısı (hepsi isteğe bağlı) ----
  @IsOptional() @IsString() @MaxLength(80) bank?: string;
  /** Yetki (provizyon) kodu. */
  @IsOptional() @IsString() @MaxLength(40) authCode?: string;
  /** Banka işlem / referans numarası. */
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsOptional() @IsString() @MaxLength(40) terminalId?: string;
  @IsOptional() @IsString() @MaxLength(40) batchNo?: string;
  /** Kartın yalnızca son dört hanesi. Tam kart numarası gönderilmez. */
  @IsOptional() @Matches(/^\d{4}$/, { message: 'cardLast4 dört hane olmalı.' }) cardLast4?: string;
  /** Ödemenin kaynağı (ör. "POS cihazı", "QR", "Elle"). */
  @IsOptional() @IsString() @MaxLength(60) origin?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(TZ_RE, { message: 'paidAt saat dilimi içermeli (Z ya da +03:00).' }) paidAt?: string;
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) staff?: PushStaffDto;
  /** SUCCESS (varsayılan), PENDING ya da FAILED. Başarılı olmayan ödeme toplamlara girmez. */
  @IsOptional() @IsIn(['SUCCESS', 'PENDING', 'FAILED']) status?: 'SUCCESS' | 'PENDING' | 'FAILED';
  /** Silinmiş ödeme: toplamlara girmez, ödemeler listesinde "silinmiş" görünür. */
  @IsOptional() @IsBoolean() removed?: boolean;
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) removedBy?: PushStaffDto;
}

export class PushSaleDto {
  @IsString() @MinLength(1) @MaxLength(120) externalId!: string;
  @IsOptional() @IsString() @MaxLength(60) receiptNo?: string;
  /** ISO 8601, saat dilimiyle (ör. 2026-12-11T13:45:00+03:00). */
  @IsDateString({ strict: true }) @Matches(/(Z|[+-]\d{2}:?\d{2})$/, { message: 'soldAt saat dilimi içermeli (Z ya da +03:00).' }) soldAt!: string;
  @IsOptional() @IsIn(['SALE', 'RETURN']) type?: 'SALE' | 'RETURN';
  /** OPEN: açık adisyon (ciroya girmez; kapanınca aynı externalId ile COMPLETED gönderilir). */
  @IsOptional() @IsIn(['COMPLETED', 'CANCELLED', 'OPEN']) status?: 'COMPLETED' | 'CANCELLED' | 'OPEN';
  /** TL, KDV dahil, indirim düşülmüş fiş toplamı. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-10_000_000) @Max(10_000_000) total!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) discountTotal?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) taxTotal?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PushItemDto) items?: PushItemDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PushPaymentDto) payments?: PushPaymentDto[];
  /** Fişin garsonu/kasiyeri. Prim ve hedefte satış bu kişiye yazılır (eşlendiyse). */
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) staff?: PushStaffDto;
  // ---- 38. aşama: isteğe bağlı ek alanlar ----
  /** Masa adı ve bölümü (ör. "12", "Bahçe"). */
  @IsOptional() @IsString() @MaxLength(80) table?: string;
  @IsOptional() @IsString() @MaxLength(80) tableSection?: string;
  /** Kişi sayısı (kuver). */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) guestCount?: number;
  /** 55. aşama: sadakat müşterisi, telefon numarası ya da üye kart kodu. Ham telefon saklanmaz. */
  @IsOptional() @IsString() @MaxLength(40) customer?: string;
  /** Satış kanalı: kasadaki adı (ör. "Salon", "Paket", platform adı). */
  @IsOptional() @IsString() @MaxLength(80) channel?: string;
  /** DINE_IN (masa), TAKEAWAY (gel-al), DELIVERY (paket) ya da kasadaki yazısı ("Paket servis"). */
  @IsOptional() @IsString() @MaxLength(40) orderType?: string;
  /** Bahşiş (TL); fiş toplamına dahil değildir. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) tip?: number;
  /** Servis ücreti (TL); fiş toplamına dahildir. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) serviceCharge?: number;
  /** İkramların liste değeri (TL). Verilmezse ikram satırlarından toplanır. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) treatTotal?: number;
  @IsOptional() @IsString() @MaxLength(120) discountName?: string;
  @IsOptional() @IsString() @MaxLength(200) discountReason?: string;
  @IsOptional() @IsString() @MaxLength(300) cancelNote?: string;
  /** Fişi iptal eden (silen) kişi. */
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) cancelledBy?: PushStaffDto;
  /** Satışın yapıldığı cihaz (kasa, el terminali). */
  @IsOptional() @IsString() @MaxLength(80) device?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(TZ_RE, { message: 'openedAt saat dilimi içermeli (Z ya da +03:00).' }) openedAt?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(TZ_RE, { message: 'closedAt saat dilimi içermeli (Z ya da +03:00).' }) closedAt?: string;
  /** Kasanın kendi iş günü (YYYY-AA-GG). Verilmezse şubenin iş günü kuralıyla hesaplanır. */
  @IsOptional() @Matches(DAY_RE, { message: 'businessDate YYYY-AA-GG biçiminde olmalı.' }) businessDate?: string;
}

/** Ürün fiyatı değişikliği gönderimi (38. aşama). */
export class PushPriceChangeDto {
  /** Kasadaki kayıt kimliği. Aynı kimlik ikinci kez gelirse atlanır. */
  @IsString() @MinLength(1) @MaxLength(160) externalId!: string;
  @IsString() @MinLength(1) @MaxLength(200) product!: string;
  @IsOptional() @IsString() @MaxLength(100) code?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  /** TL, KDV dahil. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) oldPrice!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) newPrice!: number;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => PushStaffDto) changedBy?: PushStaffDto;
  @IsDateString({ strict: true }) @Matches(TZ_RE, { message: 'changedAt saat dilimi içermeli (Z ya da +03:00).' }) changedAt!: string;
}

export class PushPriceChangesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PushPriceChangeDto) priceChanges!: PushPriceChangeDto[];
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

// ---------------------------------------------------------------------------
// 38. aşama: derin satış raporları
// ---------------------------------------------------------------------------

export const DEPTH_REPORTS = [
  'items',
  'payments',
  'ledger',
  'ledger-day',
  'ledger-receipts',
  'branches',
  'register',
  'open-checks',
  'sell-counts',
  'matrix',
  'category-compare',
  'day-compare',
  'days-side',
  'covers',
  'tables',
  'tables-none',
  'table-history',
  'removed',
  'price-changes',
  'discounts',
  'treats',
  'staff-matrix',
  // POS-2: seçenek ve set menü raporları (satış ekranı).
  'option-sales',
  'product-options',
  'set-components',
  'option-groups',
  // t-rapor2: kanal payları (salon, gel-al, self servis, paket; pazaryeri ve komisyonsuz).
  'channels',
  // Kampanyaların aynı uzunluktaki önceki dönemle kıyası (campaign-report.ts).
  'campaigns',
  // Ürünün kategorisindeki satış ve kâr sınıfı (menu-engineering.ts).
  'menu-engineering',
] as const;
/**
 * rapor3: personel ve şube ağı raporları (network-reports.ts). Ayrı listede
 * durur: bazıları yalnız şubeli işletmede, bazıları ek izinle açılır.
 */
export const NETWORK_REPORTS = ['staff-hours', 'unusual-treats', 'branch-sell-counts', 'staff-demographics', 'royalty', 'branch-count-diff', 'branch-vat', 'branch-invoices'] as const;
export type NetworkReport = (typeof NETWORK_REPORTS)[number];
export type DepthReport = (typeof DEPTH_REPORTS)[number] | NetworkReport;

/** Derin satış raporlarının ortak süzgeçleri. Her rapor kendi kullandığını okur, kalanını yok sayar. */
export class DepthQueryDto extends SalesQueryDto {
  /** Bölge (alanları dahil) ve şube formatı; her biri çoklu, ikisi birlikte verilirse ikisine de uyan şubeler. */
  @IsOptional() @Matches(UUID_LIST, { message: 'Bölge seçimi okunamadı.' }) regions?: string;
  @IsOptional() @Matches(UUID_LIST, { message: 'Format seçimi okunamadı.' }) formats?: string;
  /** Rapordan çıkarılan şubeler. */
  @IsOptional() @Matches(UUID_LIST, { message: 'Çıkarılan şube seçimi okunamadı.' }) excludeBranches?: string;
  /** Dosyaya yazılacak sütunların anahtarları, istenen sırayla. Ekran yanıtını değiştirmez. */
  @IsOptional() @IsString() @MaxLength(6000) columns?: string;
  @IsOptional() @IsIn(['yes']) weekly?: 'yes';
  /** Tutar aralığı (kuruş, uçlar dahil): fişin toplamı ya da tek bir ödemesi. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_000_000_000) amountMin?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_000_000_000) amountMax?: number;
  /** Hesabı bölünmüş, başka adisyon katılmış, servis ücretli, indirimli, iadeli fişler. */
  @IsOptional() @IsIn(['yes']) split?: 'yes';
  @IsOptional() @IsIn(['yes']) merged?: 'yes';
  @IsOptional() @IsIn(['yes']) service?: 'yes';
  @IsOptional() @IsIn(['yes']) discount?: 'yes';
  @IsOptional() @IsIn(['yes']) refunded?: 'yes';
  @IsOptional() @IsIn(['pos', 'delivery']) segment?: 'pos' | 'delivery';
  @IsOptional() @IsString() @MaxLength(120) platform?: string;
  @IsOptional() @IsString() @MaxLength(6000) categories?: string;
  @IsOptional() @IsString() @MaxLength(6000) methods?: string;
  @IsOptional() @IsString() @MaxLength(6000) integrations?: string;
  @IsOptional() @IsIn(['name', 'reason', 'staff']) discountGroup?: string;
  @IsOptional() @IsString() @MaxLength(200) discountLabel?: string;
  @IsOptional() @IsIn(['yes', 'no']) treated?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) discounted?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) deleted?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) waste?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) unposted?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes']) unknownKitchen?: 'yes';
  @IsOptional() @IsIn(['yes', 'no']) approved?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) excludeStaff?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) includeBundle?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) archived?: 'yes' | 'no';
  /** Şube satış adetlerinde menü içi adet ve menü ek ücreti sütunları. */
  @IsOptional() @IsIn(['yes']) bundle?: 'yes';
  /** Seçim grubu satışlarında şube başına adet sütunları. */
  @IsOptional() @IsIn(['yes']) byBranch?: 'yes';
  /** Şubelere göre fatura: alış (varsayılan) ya da satış faturaları. */
  @IsOptional() @IsIn(['purchase', 'sales']) side?: 'purchase' | 'sales';
  /** Karşılaştırmanın ikinci aralığı (kategori karşılaştırma). */
  @IsOptional() @Matches(DAY_RE, { message: 'from2 YYYY-AA-GG olmalı.' }) from2?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to2 YYYY-AA-GG olmalı.' }) to2?: string;
  /** Tek gün (gün defteri ayrıntısı, gün karşılaştırma). */
  @IsOptional() @Matches(DAY_RE, { message: 'day YYYY-AA-GG olmalı.' }) day?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'day2 YYYY-AA-GG olmalı.' }) day2?: string;
  /** Yan yana günler: virgülle ayrılmış en fazla 10 gün. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}(,\d{4}-\d{2}-\d{2}){0,9}$/, { message: 'days virgülle ayrılmış en fazla 10 gün olmalı (YYYY-AA-GG).' }) days?: string;
  /** "Bu saate kadar" (SS:DD, şubenin saatiyle). */
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'until SS:DD olmalı.' }) until?: string;
  /** Kasadaki personel anahtarı (seçenekler ucundan gelir). */
  @IsOptional() @IsString() @MaxLength(200) staff?: string;
  @IsOptional() @IsString() @MaxLength(200) category?: string;
  @IsOptional() @IsString() @MaxLength(200) product?: string;
  /**
   * Çoklu ürün seçimi (57. aşama): ürün anahtarları virgülle ayrılır, her
   * anahtar ayrıca adres kodlamasıyla yazılır (anahtarın içindeki virgül %2C olur).
   */
  @IsOptional() @IsString() @MaxLength(6000) products?: string;
  @IsOptional() @IsUUID() groupId?: string;
  /** d1c: seçenek raporlarında seçim grubu çoklu süzgeci (virgülle ayrılmış kimlikler). */
  @IsOptional() @IsString() @MaxLength(4000) optionGroups?: string;
  /** Geçmiş satışlar varsayılan olarak arşivdeki tanımları da içerir. */
  @IsOptional() @IsIn(['all', 'active']) optionArchive?: 'all' | 'active';
  @IsOptional() @IsString() @MaxLength(120) device?: string;
  @IsOptional() @IsString() @MaxLength(120) channel?: string;
  /** t-rapor2: çoklu personel ve cihaz süzgeci (anahtarlar virgülle, her biri adres kodlamasıyla). */
  @IsOptional() @IsString() @MaxLength(6000) staffs?: string;
  @IsOptional() @IsString() @MaxLength(6000) devices?: string;
  /** t-rapor2: seçim grupları raporu; "yes" verilmezse yalnız tanımlar (tarihsiz yapı raporu). */
  @IsOptional() @IsIn(['yes']) usage?: 'yes';
  /** Excel sayfaları. `day`: zaman kırılımında gün başına; `branch`: şube raporunda şube başına gün gün ciro. */
  @IsOptional() @IsIn(['day', 'branch']) sheets?: 'day' | 'branch';
  @IsOptional() @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY']) orderType?: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  /** Masa anahtarı (masa raporundaki satırdan gelir). */
  @IsOptional() @IsString() @MaxLength(200) table?: string;
  /** Masa geçmişi: seçilen masanın ilk adisyonundan bugüne; tarih alanları yok sayılır. */
  @IsOptional() @IsIn(['yes']) allTime?: 'yes';
  @IsOptional() @IsIn([...PAYMENT_FILTERS, 'MOBILE', 'ACCOUNT', 'LOYALTY', 'UNPAID', 'STAFF_POINTS']) method?: (typeof PAYMENT_FILTERS)[number] | 'MOBILE' | 'ACCOUNT' | 'LOYALTY' | 'UNPAID' | 'STAFF_POINTS';
  /** Ödeme durumu: geçerli, başarısız, bekleyen, silinen. */
  @IsOptional() @IsIn(['ok', 'failed', 'pending', 'removed']) payState?: 'ok' | 'failed' | 'pending' | 'removed';
  /** Fiş durumu: tamamlanan (varsayılan), hepsi, iptal, açık. */
  @IsOptional() @IsIn(['done', 'all', 'cancelled', 'open']) state?: 'done' | 'all' | 'cancelled' | 'open';
  /** Kalem türü: ikram, indirimli, menü içinde; silinenlerde atık ya da atık olmayan. */
  @IsOptional() @IsIn(['treat', 'discounted', 'bundle', 'waste', 'plain']) line?: 'treat' | 'discounted' | 'bundle' | 'waste' | 'plain';
  @IsOptional() @IsString() @MaxLength(30) groupBy?: string;
  @IsOptional() @IsIn(['hour', 'weekday', 'day', 'week', 'month', 'year']) bucket?: 'hour' | 'weekday' | 'day' | 'week' | 'month' | 'year';
  @IsOptional() @IsIn(['total', 'branch', 'channel', 'staff', 'section', 'revenueCenter', 'revenueCenterGroup', 'payment', 'category', 'product']) dim?: 'total' | 'branch' | 'channel' | 'staff' | 'section' | 'revenueCenter' | 'revenueCenterGroup' | 'payment' | 'category' | 'product';
  @IsOptional() @IsIn(['revenue', 'quantity', 'receipts']) measure?: 'revenue' | 'quantity' | 'receipts';
  /** Asgari satış adedi (satış sayıları). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1_000_000) minQty?: number;
  /** rapor3, olağandışı ikram: personel-gün ortalamasının kaç katı olağandışı sayılır (1,2–10; varsayılan 2). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1.2) @Max(10) factor?: number;
  /** rapor3, olağandışı ikram: bu tutarın (TL) altındaki ikram işaretlenmez (varsayılan 50). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1_000_000) minTreat?: number;
  /** Satış sayılarında maliyet ve brüt kâr sütunları. */
  @IsOptional() @IsIn(['yes', 'no']) cost?: 'yes' | 'no';
  /** Maliyet yöntemi; verilmezse işletmenin ayarı. */
  @IsOptional() @IsIn(COST_METHODS) costMethod?: CostMethod;
  /** Malzeme fiyatı işletmenin mi, satışı yapan şubenin mi; verilmezse işletmenin ayarı. */
  @IsOptional() @IsIn(['BUSINESS', 'BRANCH']) costScope?: 'BUSINESS' | 'BRANCH';
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
}

/** Satış raporlarının dosya biçimleri. */
export const REPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export class DepthExportQueryDto extends DepthQueryDto {
  @IsOptional() @IsIn(REPORT_FORMATS) format?: ReportFormat;
}

/** Şubenin iş günü kesim saati: 0-12; boş bırakılırsa çalışma saatlerinden türetilir. */
export class SetDayRuleDto {
  @IsOptional() @IsInt() @Min(0) @Max(12) cutoffHour?: number | null;
}

export class ReportGroupItemDto {
  @IsString() @MinLength(1) @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(100) code?: string;
}

export class SaveReportGroupDto {
  @IsOptional() @IsIn(['PRODUCT', 'OPTION', 'BOTH']) reportType?: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** Muhasebe grup kodu (ör. "600.01"). */
  @IsOptional() @IsString() @MaxLength(40) accountingCode?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => ReportGroupItemDto) items!: ReportGroupItemDto[];
}

/** Ciro hedefi içe aktarma: tarayıcıda okunan tablo (ilk satır başlık). */
export class ImportSalesTargetsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(501)
  @IsArray({ each: true })
  rows!: (string | number | null)[][];
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
}
