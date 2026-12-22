import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ApprovalPinDto, UnitSelectionDto } from '../pos.dto';
import { FormAnswerDto } from '../qr/feedback-forms.dto';

export const PLATFORMS = ['GETIR', 'YEMEKSEPETI', 'DELIVERY_HERO', 'TRENDYOL', 'MIGROS', 'FUUDY', 'MOBILE'];
export const CARRIERS = ['HESAP_KURYE', 'MAXIJETT'];
export const PROVIDERS = [...PLATFORMS, ...CARRIERS];
export const KIOSK_TYPES = ['DINE_IN', 'TAKEAWAY'] as const;
export type KioskType = (typeof KIOSK_TYPES)[number];
export const CHANNELS = ['DINE_IN', 'DELIVERY', 'TAKEAWAY', 'QR_ORDER', ...PLATFORMS];
export const PAYMENTS = ['ONLINE', 'CASH', 'CARD'];

export class CartLineDto extends UnitSelectionDto {
  @IsUUID() menuItemId!: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(100) quantity!: number;
}
export class OrderDto {
  @IsUUID() clientOpId!: string;
  @IsIn(['DELIVERY', 'TAKEAWAY']) orderType!: string;
  @IsIn(PAYMENTS) paymentChannel!: string;
  // Staff attestation for this manual order only, never a gateway authorization.
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) confirmedOnlineKurus?: number;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/) promisedLocal?: string;
  @IsOptional() @IsIn(['OWN', 'PLATFORM', ...CARRIERS]) courier?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CartLineDto) items!: CartLineDto[];
}
export class PullDto extends OrderDto {
  @IsIn(PLATFORMS) platform!: string;
  @IsString() @Length(1, 100) externalId!: string;
  @IsOptional() @IsString() @Length(1, 80) productCode?: string;
}
export class ActionDto {
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) retryOf?: string;
  @IsString() @Length(1, 32) action!: string;
  @IsOptional() @IsInt() @Min(5) @Max(60) minutes?: number;
  @IsOptional() @IsUUID() shiftId?: string;
  @IsOptional() @IsString() @Length(1, 200) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}
export class CustomerDto {
  @IsString() @Length(1, 80) name!: string;
  @IsString() @Length(1, 35) kind!: string;
  @IsString() @Length(10, 24) phone!: string;
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsString() @Length(1, 300) address?: string;
  @IsOptional() @IsString() @MaxLength(140) note?: string;
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  @IsOptional() @IsString() @MaxLength(24) contact?: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string;
}
export class ImportDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => CustomerDto) rows!: CustomerDto[];
}
export class SearchDto {
  @IsString() @MaxLength(80) query!: string;
}
export class MappingDto {
  @IsString() @Length(1, 80) code!: string;
  @IsUUID() itemId!: string;
}
export class PlatformDto {
  @IsIn(PROVIDERS) platform!: string;
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsString() @Length(1, 300) key?: string;
  @IsString() @Length(1, 80) remoteBranch!: string;
  @IsBoolean() autoAccept!: boolean;
  @ValidateIf((_dto, value) => value !== undefined) @IsBoolean() serverWatch?: boolean;
  @IsInt() @Min(5) @Max(60) minutes!: number;
  @IsInt() @Min(1) @Max(180) alertMinutes!: number;
  /** Bugünkü oran; verilmezse kayıtlı oran değişmez. Pazaryerinde 0 "girilmedi" demektir (bkz. commission.ts). */
  @IsOptional() @IsInt() @Min(0) @Max(10000) commissionBp?: number;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => MappingDto) mappings!: MappingDto[];
}
export class SwitchDto {
  @IsIn(PROVIDERS) platform!: string;
  @IsBoolean() enabled!: boolean;
}
export class BranchDto {
  @IsBoolean() phone!: boolean;
  @IsBoolean() assign!: boolean;
  @IsBoolean() printOnAccept!: boolean;
  @IsBoolean() requireMinutes!: boolean;
  @IsOptional() @IsBoolean() scheduledOrders?: boolean;
  @IsInt() @Min(1) @Max(180) alertMinutes!: number;
  @IsInt() @Min(0) @Max(100000000) minimum!: number;
  @IsInt() @Min(1) @Max(3650) retention!: number;
  @IsArray() @ArrayMaxSize(300) @IsUUID('all', { each: true }) couriers!: string[];
}
export class PriceDto {
  @IsIn(CHANNELS) channel!: string;
  @IsString() @Length(1, 100) target!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100000000) price?: number;
}
export class ShiftDto {
  @IsUUID() membershipId!: string;
}
export class PhoneDto {
  @IsString() @Length(10, 24) phone!: string;
}
export class RegisterDto {
  @IsString() @Length(8, 300) token!: string;
}
export class QrItemDto {
  @IsUUID() itemId!: string;
  @IsOptional() @IsString() @MaxLength(48) tag?: string;
  @IsBoolean() hidden!: boolean;
  @IsInt() @Min(0) @Max(10000) rank!: number;
  @IsString() @MaxLength(300) description!: string;
  @IsString() @MaxLength(160) allergens!: string;
  @IsOptional() @IsInt() @Min(0) @Max(50000) calories?: number;
  // qr2: görünme saat aralığı (şube saatiyle) ve günler (1 Pazartesi … 7 Pazar).
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) from?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) to?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days?: number[];
}
export class MenuDto {
  @IsBoolean() published!: boolean;
  @IsBoolean() orders!: boolean;
  @IsBoolean() calls!: boolean;
  @IsBoolean() showRequestPrice!: boolean;
  @IsBoolean() validateProductRequest!: boolean;
  @IsBoolean() gps!: boolean;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) start!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) end!: string;
  @Matches(/^#[a-fA-F0-9]{6}$/) color!: string;
  @IsIn(['LIGHT', 'DARK', 'OLIVE', 'SEA', 'SPICE']) theme!: string;
  @IsOptional() @IsBoolean() kiosk?: boolean;
  /** Kioskun sunduğu türler. Boşsa bugünkü gibi yalnız paket. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(KIOSK_TYPES, { each: true }) kioskOrderTypes?: KioskType[];
  @IsOptional() @IsBoolean() direct?: boolean;
  /** qr2: siparişte misafir adı zorunlu. */
  @IsOptional() @IsBoolean() requireName?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(200, { each: true }) slides?: string[];
  @IsOptional() @Matches(/^(https:\/\/[^\s]+)?$/) @MaxLength(400) instagram?: string;
  @IsOptional() @Matches(/^(https:\/\/[^\s]+)?$/) @MaxLength(400) facebook?: string;
  @IsOptional() @Matches(/^(https:\/\/[^\s]+)?$/) @MaxLength(400) website?: string;
  @IsString() @MaxLength(120) wifi!: string;
  /** u-sadakat-qr 53: şubenin kayıtlı Wi-Fi ağlarını menüde karekodla göster (şifre misafire görünür). */
  @IsOptional() @IsBoolean() wifiQr?: boolean;
  @Matches(/^(https:\/\/[^\s]+)?$/) @MaxLength(400) social!: string;
  @Matches(/^(https:\/\/[^\s]+)?$/) @MaxLength(400) reviews!: string;
  @Matches(/^(\/pos\/images\/[\w./-]+)?$/) @MaxLength(200) logo!: string;
  @Matches(/^(\/pos\/images\/[\w./-]+)?$/) @MaxLength(200) cover!: string;
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => QrItemDto) products!: QrItemDto[];
}
export class GuestDto {
  @IsUUID() session!: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number;
}
export class VisitDto extends GuestDto {
  @IsOptional() @IsUUID() itemId?: string;
}
export class KioskQueryDto {
  @IsOptional() @IsIn(KIOSK_TYPES) orderType?: KioskType;
}
export class RequestDto extends GuestDto {
  @IsUUID() requestId!: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CartLineDto) line?: CartLineDto;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => CartLineDto) lines?: CartLineDto[];
  @IsString() @MaxLength(64) ticketToken!: string;
  /** Yalnız kiosk: burada ye ya da paket. Masadaki QR siparişinde yok sayılır (masa her zaman salondur). */
  @IsOptional() @IsIn(KIOSK_TYPES) orderType?: KioskType;
  /** qr2: misafirin adı (yalnız ad; telefon alınmaz). */
  @IsOptional() @IsString() @MaxLength(40) guestName?: string;
}
export class FeedbackDto extends GuestDto {
  @IsOptional() @IsInt() @Min(1) @Max(5) stars?: number;
  @IsOptional() @IsIn(['GOOD', 'OK', 'BAD']) mood?: string;
  @IsOptional() @IsBoolean() recommend?: boolean;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
  // qr2: etkin özel geri bildirim formunun yanıtları.
  @IsOptional() @IsUUID() formId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => FormAnswerDto) answers?: FormAnswerDto[];
}
export class TrackDto extends GuestDto {
  @IsUUID() id!: string;
}
export class CallDto extends GuestDto {
  @IsIn(['WAITER', 'WATER', 'BILL']) kind!: string;
}
export class DecisionDto {
  @IsBoolean() approve!: boolean;
}
