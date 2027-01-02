import { Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { RequestDto } from '../pos/delivery/delivery.dto';
import { ApprovalPinDto } from '../pos/pos.dto';
import { type Topic, TOPICS } from '../pos/qr/feedback-topics';

const nullable = (_: unknown, v: unknown) => v !== null;

export class AppJoinDto {
  @IsString() @Length(2, 60) name!: string;
  @Equals(true, { message: 'Üyelik için açık rıza gerekli.' }) consent!: boolean;
}
export class AppCodeDto {
  @IsString() @Length(7, 20) phone!: string;
}
export class AppVerifyDto extends AppCodeDto {
  @IsString() @Length(4, 10) code!: string;
}
export class AppGiftDto {
  @IsString() @Length(4, 20) toCode!: string;
  @IsInt() @Min(1) @Max(10_000_000) points!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) note?: string | null;
  /** Yanıtı kaybolan isteğin tekrarı (bkz. mobile-repeat); boş değer gönderilmemiş sayılır. */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}
export class AppSubscribeDto {
  @IsString() @Length(10, 1000) endpoint!: string;
  @IsString() @Length(60, 120) p256dh!: string;
  @IsString() @Length(16, 60) auth!: string;
}
export class AppUnsubscribeDto {
  @IsString() @Length(10, 1000) endpoint!: string;
}
export class AppOpenedDto {
  @IsString() @Length(10, 200) token!: string;
}
export class AppPayDto {
  @IsInt() @Min(100) @Max(5_000_000) amount!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) note?: string | null;
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
}
export class FrameDto {
  @IsString() @Length(1, 560_000) imageUrl!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 140) caption?: string | null;
}
export class ContentDto extends BusinessQueryDto {
  @IsIn(['STORY', 'SLIDER', 'POPUP', 'ARTICLE', 'INTRO', 'GUIDE']) kind!: 'STORY' | 'SLIDER' | 'POPUP' | 'ARTICLE' | 'INTRO' | 'GUIDE';
  @IsString() @Length(1, 80) title!: string;
  /** Yazıda ve rehberde (ARTICLE, GUIDE) zengin metin; ötekilerde en çok 600 karakter düz metin. Yazının asıl sınırı düz metninde ölçülür. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 100_000) body?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) summary?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) coverUrl?: string | null;
  /** Yalnız yazıda ve rehberde: `POST /mobile-admin/videos` ile yüklenen dosyanın adresi. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) videoUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 560_000) imageUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => FrameDto) frames?: FrameDto[] | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) linkUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsISO8601() startsAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsISO8601() endsAt?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(999) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class AudienceDto extends BusinessQueryDto {
  @IsIn(['ALL', 'MIN_BALANCE', 'INACTIVE']) audience!: 'ALL' | 'MIN_BALANCE' | 'INACTIVE';
  @IsOptional() @ValidateIf(nullable) @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) audienceValue?: number | null;
}
/** Elle seçilen üyelerin sayımı. */
export class SelectedMembersDto extends BusinessQueryDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) memberIds!: string[];
}
export class ContentOrderDto extends BusinessQueryDto {
  @IsIn(['STORY', 'SLIDER', 'INTRO', 'GUIDE']) kind!: 'STORY' | 'SLIDER' | 'INTRO' | 'GUIDE';
  @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids!: string[];
}
export class ArticlesQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
}
export class SendCampaignDto extends BusinessQueryDto {
  /** Boşsa hemen gönderilir. Saat dilimi yazılmalıdır: 2027-03-01T18:30:00+03:00. */
  @IsOptional() @ValidateIf(nullable) @IsISO8601({ strict: true }) @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/, { message: 'Gönderim zamanını saat dilimiyle birlikte girin.' }) scheduledAt?: string | null;
}
export class CampaignDto extends BusinessQueryDto {
  @IsIn(['ALL', 'MIN_BALANCE', 'INACTIVE', 'MEMBERS']) audience!: 'ALL' | 'MIN_BALANCE' | 'INACTIVE' | 'MEMBERS';
  @IsOptional() @ValidateIf(nullable) @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) audienceValue?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) memberIds?: string[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) imageUrl?: string | null;
  @IsString() @Length(1, 60) title!: string;
  @IsString() @Length(1, 200) body!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) url?: string | null;
}
export class DeliveriesQueryDto extends BusinessQueryDto {
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsIn(['CAMPAIGN', 'GIFT', 'AUTO', 'REPLY', 'REDEMPTION', 'ORDER']) kind?: 'CAMPAIGN' | 'GIFT' | 'AUTO' | 'REPLY' | 'REDEMPTION' | 'ORDER';
}
export class ClosePaymentDto extends BusinessQueryDto {
  @IsIn(['REFUND', 'CANCEL']) action!: 'REFUND' | 'CANCEL';
  @IsString() @Length(2, 200) reason!: string;
  @IsOptional() @IsUUID() clientRequestId?: string | null;
  /** İade kuralı onay isterse başka bir yetkilinin satış ekranı PIN'i. */
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

// k4-sadakat 6: kısmi iade (tutar ya da adisyon kalemi).
export class PartialRefundLineDto {
  @IsUUID() lineId!: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) quantity!: number;
}
export class PartialRefundDto extends BusinessQueryDto {
  @IsOptional() @IsInt() @Min(1) @Max(100_000_000) amount?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PartialRefundLineDto) lines?: PartialRefundLineDto[];
  @IsString() @Length(2, 200) reason!: string;
  @IsOptional() @IsUUID() clientRequestId?: string | null;
  /** İade kuralı onay isterse başka bir yetkilinin satış ekranı PIN'i. */
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

// ---- ikinci tur ----
export class AppRedeemDto {
  @IsUUID() productId!: string;
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}
export class AppCouponDto {
  @IsString() @Length(4, 40) code!: string;
}
export class AppRateDto {
  @IsIn(['VISIT', 'ORDER']) kind!: 'VISIT' | 'ORDER';
  @IsUUID() refId!: string;
  @IsInt() @Min(1) @Max(5) stars!: number;
  /** İsteğe bağlı ayrı puanlar. */
  @IsOptional() @IsInt() @Min(1) @Max(5) productStars?: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) serviceStars?: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) comment?: string | null;
}
export class AppSuggestionDto {
  @IsString() @Length(5, 1000) message!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}
export class AppProfileDto {
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(12) birthMonth?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(31) birthDay?: number | null;
  @IsOptional() @IsBoolean() autoOff?: boolean;
}
/** k5-kapanis: üyenin ticari ileti izni (kendi kart ekranından). */
export class AppConsentDto {
  @IsBoolean() consent!: boolean;
}
export class AppOrderDto {
  @IsString() @Length(10, 200) menuToken!: string;
  @IsString() @Length(4, 100) session!: string;
  @IsUUID() requestId!: string;
  @IsOptional() @IsIn(['CASHIER', 'APP']) payMode?: 'CASHIER' | 'APP';
  /** Karttan hesapla birlikte çekilecek bahşiş (kuruş); yalnız `appTips` dönen teklifte. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) tip?: number;
}
export class GiftProductDto {
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) description?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 550_000) imageUrl?: string | null;
  @IsInt() @Min(1) @Max(10_000_000) points!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(1_000_000) stock?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(1000) perMemberLimit?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(365) validDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) minVisits?: number;
  @IsOptional() @IsInt() @Min(-1000) @Max(1000) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() menuItemId?: string | null;
}
export class RedeemCodeDto extends BusinessQueryDto {
  @IsString() @Length(6, 12) code!: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
}
export class ReplyDto extends BusinessQueryDto {
  @IsString() @Length(1, 500) reply!: string;
}
export class AutoRuleDto {
  @IsBoolean() active!: boolean;
  @IsInt() @Min(1) @Max(365) days!: number;
  @IsString() @Length(1, 80) title!: string;
  @IsString() @Length(1, 200) body!: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) bonusPoints?: number;
  @IsOptional() @IsInt() @Min(8) @Max(21) sendHour?: number;
}
export class HoursDto {
  @IsInt() @Min(0) @Max(6) day!: number;
  @IsString() @Length(5, 5) open!: string;
  @IsString() @Length(5, 5) close!: string;
}
export class BranchInfoDto {
  @IsOptional() @IsArray() @ArrayMaxSize(21) @ValidateNested({ each: true }) @Type(() => HoursDto) hours?: HoursDto[];
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 200) note?: string | null;
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) appName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) appAddress?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 2000) imageUrl?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) reviewUrl?: string | null;
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
export class RatingCausesDto extends BusinessQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
}
export class RatingQueryDto extends BusinessQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Yalnız bu ve daha az yıldızlı kayıtlar listelenir; ortalamayı ve sayıyı değiştirmez. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) maxStars?: number;
  /** Memnun kalmayanların yorumlarında bu konunun geçtiği kayıtlar listelenir; ortalamayı ve sayıyı değiştirmez. */
  @IsOptional() @IsIn(TOPICS) topic?: Topic;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
export class ReportQueryDto extends BusinessQueryDto {
  /** Bugün dahil son gün sayısı; `from` ya da `to` verilince okunmaz. */
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90, 365]) days?: number;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['day', 'week', 'month', 'year']) group?: 'day' | 'week' | 'month' | 'year';
}
export class ReportExportQueryDto extends ReportQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

// ---- k-mobil üçüncü geçiş: gel-al ve satış ekranında hediye kodu ----

/** Eve servis adresi: üyenin kendi siparişlerindeki kayıtlı adres ya da yeni yazılan. */
export class AppDeliveryDto {
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(80) neighborhood?: string;
  /** Kuryeye not. */
  @IsOptional() @IsString() @MaxLength(140) note?: string;
  @IsOptional() @IsString() @MaxLength(24) phone?: string;
}
export class AppDeliveryCheckDto {
  @IsDefined() @ValidateNested() @Type(() => AppDeliveryDto) delivery!: AppDeliveryDto;
}
/** Uygulama menüsünden hesap: `delivery` yoksa gel-al. */
export class PickupQuoteDto extends RequestDto {
  @IsOptional() @ValidateNested() @Type(() => AppDeliveryDto) delivery?: AppDeliveryDto;
}
export class PickupOrderDto extends PickupQuoteDto {
  @IsOptional() @IsIn(['CASHIER', 'APP']) payMode?: 'CASHIER' | 'APP';
  /** Üyenin ekranında yazan toplam; değiştiyse sipariş 409 alır. */
  @IsOptional() @IsInt() @Min(0) seenTotal?: number;
  /** Karttan hesapla birlikte çekilecek bahşiş (kuruş); yalnız `appTips` dönen teklifte. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) tip?: number;
}

export class PosGiftCodeDto {
  @IsString() @Length(6, 12) code!: string;
  /** Verilirse aynı kodun aynı adisyonda yinelenen isteği ilk sonucu alır. */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}
