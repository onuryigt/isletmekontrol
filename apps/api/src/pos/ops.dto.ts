/** POS-4: işlem kuralları panelinin istek gövdeleri. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { tmsg } from '../i18n/msg';

import { APPROVAL_ACTIONS, CHARGE_RECORD, PAYMENT_ABANDONED, REASON_KINDS } from './ops-policy';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;

export class OpsQueryDto {
  @IsUUID() businessId!: string;
  /** POS-4b `GET /pos/ops`: arşivli indirim türleri de gelsin mi (varsayılan: evet, eski davranış). */
  @IsOptional() @IsIn(['true', 'false']) includeArchived?: 'true' | 'false';
}

export class CreateReasonDto {
  @IsUUID() businessId!: string;
  @IsIn(REASON_KINDS) kind!: (typeof REASON_KINDS)[number];
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsBoolean() needsNote?: boolean;
  /** Türün kendi listesi yoksa hazır liste de eklenir; yoksa tek sebep hazır listenin yerine geçerdi. */
  @IsOptional() @IsBoolean() keepDefaults?: boolean;
}

export class UpdateReasonDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsBoolean() needsNote?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class DiscountCategoryRateDto {
  @IsUUID() categoryId!: string;
  /** On binde; 0: bu kategori indirilmez. */
  @IsInt() @Min(0) @Max(10_000) value!: number;
}

export class CreateDiscountDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsIn(['PERCENT', 'AMOUNT']) type!: 'PERCENT' | 'AMOUNT';
  /** PERCENT: on binde (1000 = %10); AMOUNT: kuruş. 0 yalnız `categoryRates` ile. */
  @IsInt() @Min(0) @Max(100_000_000) value!: number;
  @IsOptional() @IsIn(['ANY', 'LINE', 'TICKET']) scope?: 'ANY' | 'LINE' | 'TICKET';
  // ---- POS-4b ----
  /** Yüzde türünde tek işlemde en çok indirim tutarı (kuruş); boş: sınırsız. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100_000_000) maxAmount?: number | null;
  /** Bu tür seçilince açıklama zorunlu. */
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  /** Hangi çalışan için yapıldığı ve referans numarası zorunlu. */
  @IsOptional() @IsBoolean() staffRequired?: boolean;
  @IsOptional() @IsBoolean() referenceRequired?: boolean;
  /** Bu türü kullanabilecek roller; boş: herkes. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) roleIds?: string[];
  /** Pasif tür terminalde görünmez ve kullanılamaz (arşivden ayrı). */
  @IsOptional() @IsBoolean() active?: boolean;
  /** Geçerli olduğu şubeler; boş: hepsi. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) branchIds?: string[];
  /** Yalnız yüzde türünde: kategoriye göre oran. Listede olmayan ürün `value` oranını alır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => DiscountCategoryRateDto) categoryRates?: DiscountCategoryRateDto[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
}

export class UpdateDiscountDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsIn(['PERCENT', 'AMOUNT']) type?: 'PERCENT' | 'AMOUNT';
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) value?: number;
  @IsOptional() @IsIn(['ANY', 'LINE', 'TICKET']) scope?: 'ANY' | 'LINE' | 'TICKET';
  @IsOptional() @IsInt() @Min(0) @Max(10_000) sortOrder?: number;
  @IsOptional() @IsBoolean() archived?: boolean;
  // ---- POS-4b ----
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100_000_000) maxAmount?: number | null;
  @IsOptional() @IsBoolean() noteRequired?: boolean;
  /** Hangi çalışan için yapıldığı ve referans numarası zorunlu. */
  @IsOptional() @IsBoolean() staffRequired?: boolean;
  @IsOptional() @IsBoolean() referenceRequired?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) roleIds?: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  /** Geçerli olduğu şubeler; boş: hepsi. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) branchIds?: string[];
  /** Yalnız yüzde türünde: kategoriye göre oran. Listede olmayan ürün `value` oranını alır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => DiscountCategoryRateDto) categoryRates?: DiscountCategoryRateDto[];
  @IsOptional() @ValidateIf(nullable) @IsObject() nameI18n?: Record<string, string> | null;
}

export class PutPolicyDto {
  @IsUUID() businessId!: string;
  @IsIn(['NONE', 'FIXED', 'PERCENT', 'PER_GUEST']) serviceChargeType!: 'NONE' | 'FIXED' | 'PERCENT' | 'PER_GUEST';
  @IsInt() @Min(0) @Max(100_000_000) serviceChargeValue!: number;
  @IsBoolean() serviceChargeAuto!: boolean;
  @IsArray() @ArrayMaxSize(3) @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], { each: true }) serviceChargeOrderTypes!: string[];
  @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) @Min(1, { each: true }) @Max(100, { each: true }) allowedDiscountRates!: number[];
  @IsBoolean() onlyDefinedDiscounts!: boolean;
  // ---- POS-5: ödeme ayarları (verilmeyen alan değişmez) ----
  @IsOptional() @IsBoolean() accountsEnabled?: boolean;
  @IsOptional() @IsBoolean() excludeAccountFromAvg?: boolean;
  @IsOptional() @IsBoolean() excludeTreatFromAvg?: boolean;
  @IsOptional() @IsIn(['TAKER', 'WAITER', 'POOL']) tipDistribution?: 'TAKER' | 'WAITER' | 'POOL';
  @IsOptional() @IsBoolean() branchStaffPoints?: boolean;
  @IsOptional() @IsBoolean() staffNoFreeExtras?: boolean;
}

export class RuleDto {
  @IsIn(APPROVAL_ACTIONS) action!: (typeof APPROVAL_ACTIONS)[number];
  /** POS-4b: yalnız şube kuralında; şube kuralı silinir, işletme kuralı geçerli olur (enabled/threshold gerekmez). */
  @IsOptional() @IsBoolean() inherit?: boolean;
  @ValidateIf((o: RuleDto) => !o.inherit) @IsBoolean() enabled!: boolean;
  @ValidateIf((o: RuleDto) => !o.inherit) @IsInt() @Min(0) @Max(100_000_000) threshold!: number;
}

export class PutRulesDto {
  @IsUUID() businessId!: string;
  /** POS-4b: verilirse kurallar o şubenin kuralıdır (işletme kuralını ezer). */
  @IsOptional() @IsUUID() branchId?: string;
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[];
  /** İade kuralı onay yetkisi olan kişiye de uygulansın (işletme ayarı; verilmezse değişmez). Yalnız hesap sahibi kapatır. */
  @IsOptional() @IsBoolean() refundSecondApproval?: boolean;
  /** Alınmış ödemeyi silmek de iade sınırında onay istesin (işletme ayarı; verilmezse değişmez). Yalnız hesap sahibi kapatır. */
  @IsOptional() @IsBoolean() paymentVoidApproval?: boolean;
}

export class PreviewRuleDto {
  @IsIn(APPROVAL_ACTIONS) action!: (typeof APPROVAL_ACTIONS)[number];
  @IsBoolean() enabled!: boolean;
  @IsInt() @Min(0) @Max(100_000_000) threshold!: number;
}

/** POS-4b: "son 30 günde kaç işlem onaya düşerdi". */
export class PreviewRulesDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ValidateNested({ each: true }) @Type(() => PreviewRuleDto) rules!: PreviewRuleDto[];
}

/** POS-4b: onay talepleri / onay geçmişi. */
export class ApprovalsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['APPROVED', 'PIN_FAILED']) status?: 'APPROVED' | 'PIN_FAILED';
  @IsOptional() @IsIn([...APPROVAL_ACTIONS, 'MOVE_TABLE', 'MERGE', 'MOVE_LINES', 'PRICE_INCREASE', PAYMENT_ABANDONED, CHARGE_RECORD]) action?: string;
  /** İsteyen personel (üyelik kimliği). */
  @IsOptional() @IsUUID() requester?: string;
  /** Onaylayan (üyelik kimliği). */
  @IsOptional() @IsUUID() approver?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsString() @Length(1, 200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

class LimitValuesDto {
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) maxDiscountPercent?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxDiscountAmount?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxTreatDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(10_000) maxVoidCountDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100_000_000) maxVoidAmountDaily?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(100) maxPriceDropPercent?: number | null;
}

export class LimitDto extends LimitValuesDto {
  @IsUUID() roleId!: string;
}

/** Kişiye özel limit; boş alan rolün limitini kullanır, hepsi boşsa kayıt kalkar. */
export class PutMemberLimitDto extends LimitValuesDto {
  @IsUUID() businessId!: string;
  @IsUUID() membershipId!: string;
}

export class PutLimitsDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LimitDto) limits!: LimitDto[];
}

export class OpsLogQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Yalnız şüpheli işaretliler. */
  @IsOptional() @IsIn(['true', 'false']) suspicious?: 'true' | 'false';
}

export class ApproversQueryDto {
  @IsIn([...APPROVAL_ACTIONS, 'MOVE_TABLE', 'MERGE', 'MOVE_LINES', 'PRICE_INCREASE', 'ACCOUNT_LIMIT', PAYMENT_ABANDONED, CHARGE_RECORD]) action!: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** POS-4b: kampanya koşulunun bir yanı (birincil ya da ikincil): ürün/kategori ve adet. */
export class PromoSideDto {
  @IsInt() @Min(1) @Max(99) qty!: number;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
}

/** POS-4b: kampanya koşulu (Kardo "n birincil → m ikincil"). */
export class PromoConditionDto {
  @Transform(trim) @IsString() @Length(1, 80) title!: string;
  @ValidateNested() @Type(() => PromoSideDto) primary!: PromoSideDto;
  @ValidateNested() @Type(() => PromoSideDto) secondary!: PromoSideDto;
  @IsIn(['PERCENT', 'AMOUNT', 'FIXED_PRICE']) effectType!: 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE';
  @IsInt() @Min(0) @Max(100_000_000) effectValue!: number;
}

/** POS-4b: haftalık programın bir satırı (başı ve sonu aynıysa o gün tüm gün). */
export class ScheduleSlotDto {
  @IsInt() @Min(1) @Max(7) weekday!: number;
  @IsString() @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/) start!: string;
  @IsString() @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/) end!: string;
}

/** POS-4: promosyon (kampanya, happy hour, süreli indirim). */
/** Kampanyanın müşteri uygulamasındaki görünümü; verilmeyen alan varsayılana döner. */
export class PromotionAppDto {
  @IsOptional() @IsBoolean() hidden?: boolean;
  @IsOptional() @IsBoolean() featured?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(99) pin?: number | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 500) text?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 2000) imageUrl?: string | null;
}

export class PromotionDto {
  @ValidateIf((_, v) => v !== undefined) @IsIn(['CAMPAIGN', 'HAPPY_HOUR', 'TIMED']) kind?: 'CAMPAIGN' | 'HAPPY_HOUR' | 'TIMED';
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 300) description?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(-1000) @Max(1000) priority?: number;
  @IsOptional() @IsBoolean() stackable?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) itemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) categoryIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) triggerItemIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) triggerCategoryIds?: string[];
  @IsOptional() @IsInt() @Min(1) @Max(999) triggerQty?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100_000_000) minSubtotal?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY'], { each: true }) orderTypes?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsBoolean() requireCustomer?: boolean;
  /** Yalnız bu müşteri türlerinde. Boş dizi: tür koşulu yok; güncellemede gönderilmezse kayıtlı koşul kalır. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) customerTypeIds?: string[];
  /** Kişiye özel: yalnız bu sadakat üyelerinde. Boş dizi: üye koşulu yok; güncellemede gönderilmezse kayıtlı koşul kalır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds?: string[];
  @IsOptional() @ValidateIf(nullable) @IsDateString() startsAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsDateString() endsAt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) weekdays?: number[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(5, 5) dailyStart?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(5, 5) dailyEnd?: string | null;
  @IsIn(['PERCENT', 'AMOUNT', 'FIXED_PRICE', 'BUY_X_PAY_Y', 'CONDITIONS', 'FREE_ITEM']) effectType!: 'PERCENT' | 'AMOUNT' | 'FIXED_PRICE' | 'BUY_X_PAY_Y' | 'CONDITIONS' | 'FREE_ITEM';
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) effectValue?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(2) @Max(99) buyQty?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(98) payQty?: number | null;
  @IsOptional() @IsIn(['LINE', 'TICKET']) scope?: 'LINE' | 'TICKET';
  // ---- POS-4b ----
  /** AUTO (varsayılan), MANUAL (adisyonda seçilir), COUPON (kupon koduyla). */
  @IsOptional() @IsIn(['AUTO', 'MANUAL', 'COUPON']) applyMode?: 'AUTO' | 'MANUAL' | 'COUPON';
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 32) couponCode?: string | null;
  /** SHARED (varsayılan): tek ortak kod. SINGLE: toplu üretilen tek kullanımlık kodlar. */
  @IsOptional() @IsIn(['SHARED', 'SINGLE']) couponKind?: 'SHARED' | 'SINGLE';
  /** Toplam kullanım (ödenmiş adisyon) sınırı; null: sınırsız. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1_000_000) usageLimit?: number | null;
  /** Müşteri başına sınır: 1 ve gün boş (tek sefer) ya da son `customerLimitDays` günde bu kadar kez. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1000) customerLimit?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(3650) customerLimitDays?: number | null;
  /** effectType CONDITIONS iken koşullar (1–20). */
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => PromoConditionDto) conditions?: PromoConditionDto[] | null;
  /** Haftalık program; doluysa weekdays/dailyStart/dailyEnd yerine geçer. */
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(28) @ValidateNested({ each: true }) @Type(() => ScheduleSlotDto) schedule?: ScheduleSlotDto[] | null;
  /** Gönderilmezse kayıtlı görünüm değişmez. */
  @IsOptional() @ValidateNested() @Type(() => PromotionAppDto) app?: PromotionAppDto;
}

export class CreatePromotionDto extends PromotionDto {
  @IsUUID() businessId!: string;
}

export class UpdatePromotionDto extends PromotionDto {
  @IsOptional() @IsBoolean() archived?: boolean;
}

/** POS-4b: promosyon listesi. */
export class PromotionListQueryDto {
  @IsUUID() businessId!: string;
  /** Arşivdekiler de gelsin. */
  @IsOptional() @IsIn(['true', 'false']) includeArchived?: 'true' | 'false';
}

/** POS-4b: tek dokunuşla aç/kapa ve arşive al/çıkar. */
export class PatchPromotionDto {
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
}

/** Tek kullanımlık kod partisi. `requestId`: tekrar gönderilen istek aynı partiyi döner. */
export class GenerateCouponsDto {
  @IsUUID() requestId!: string;
  @IsInt() @Min(1) @Max(10_000) count!: number;
  /** Kodun başına gelen kısa ad, YAZ26 gibi. Boşluk ve tire atılır, büyük harfe çevrilir; boşsa kod ön eksizdir. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase().replace(/İ/g, 'I').replace(/[\s-]/g, '') : value))
  @Matches(/^[A-Z0-9]{0,8}$/, { message: tmsg('Ön ek en çok 8 harf ya da rakam olur; Türkçe harf ve işaret kullanılmaz.') }) prefix?: string | null;
}

export const COUPON_STATUSES = ['AVAILABLE', 'RESERVED', 'USED', 'CANCELLED'] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];
export const COUPON_SORTS = ['at', 'createdAt', 'usedAt', 'code'] as const;
export type CouponSort = (typeof COUPON_SORTS)[number];

/** Kod listesi süzgeci. Tarih: kodun son işlemi (iptal, adisyona girilme ya da üretim), işletmenin saatinde. */
export class CouponListQueryDto {
  @IsOptional() @IsIn(COUPON_STATUSES) status?: CouponStatus;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  /** Adisyon numarası. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2_000_000_000) ticket?: number;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 80) cashier?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 32) q?: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsIn(COUPON_SORTS) sort?: CouponSort;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
}

export class CouponResultQueryDto {
  @IsOptional() @IsUUID() batchId?: string;
}

export class CouponExportQueryDto extends CouponListQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** Seçilen kodlar ya da bir partinin kullanılmamışları. */
export class CancelCouponsDto {
  @ValidateIf((o: CancelCouponsDto) => !o.batchId) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids?: string[];
  @IsOptional() @IsUUID() batchId?: string;
}

/** POS-4b: öncelik sırası (ilk = en yüksek). */
export class PromotionOrderDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids!: string[];
}

export class PromotionSummaryQueryDto {
  /** Günlere göre dökümün kaç gün geriye gideceği (varsayılan 30). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(366) days?: number;
}

/** POS-4b: simülatör sepet satırı. */
export class SimulateLineDto {
  @IsUUID() itemId!: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(9999) quantity!: number;
  /** Birim fiyat (kuruş); boşsa ürünün (şubedeki) fiyatı. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) unitPrice?: number;
  /** Kategori; boşsa ürünün menü kategorisi. */
  @IsOptional() @IsUUID() categoryId?: string;
  /** Elle indirimli ya da ikram kalem (promosyon almaz). */
  @IsOptional() @IsBoolean() excluded?: boolean;
  /** Sipariş anı (boşsa `at`). */
  @IsOptional() @IsDateString() at?: string;
}

/** POS-4b: örnek sepet simülatörü (veritabanına yazmaz). */
export class SimulatePromotionDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsDateString() at?: string;
  @IsOptional() @IsIn(['DINE_IN', 'TAKEAWAY', 'DELIVERY']) orderType?: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
  @IsOptional() @IsBoolean() hasCustomer?: boolean;
  /** Denenen müşterinin türü. */
  @IsOptional() @IsUUID() customerTypeId?: string;
  /** Denenen müşterinin sadakat üyeliği. */
  @IsOptional() @IsUUID() memberId?: string;
  /** Kaydedilmemiş taslak tanım. */
  @IsOptional() @ValidateNested() @Type(() => PromotionDto) promotion?: PromotionDto;
  /** Kayıtlı (arşivde olmayan) promosyonlar da değerlendirilsin (varsayılan true). */
  @IsOptional() @IsBoolean() includeExisting?: boolean;
  /** Değerlendirmeye katılmayacak kayıtlı promosyonlar (ör. düzenlenen promosyonun kayıtlı hâli; taslak onun yerine geçer). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) excludePromotionIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(1, 32, { each: true }) couponCodes?: string[];
  /** Elle seçilmiş sayılacak MANUAL promosyonlar. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) selectedPromotionIds?: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => SimulateLineDto) lines!: SimulateLineDto[];
}

/** POS-4b terminal: elle seçilebilir promosyonlar (adisyona göre uygunluk). */
export class TerminalPromotionsQueryDto {
  @IsOptional() @IsUUID() ticketId?: string;
}

export { HHMM };
