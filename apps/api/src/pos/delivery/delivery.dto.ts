import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ApprovalPinDto, UnitSelectionDto } from '../pos.dto';
import { FormAnswerDto } from '../qr/feedback-forms.dto';
import { ItemChannelsDto } from '../qr/channel-content.dto';
import { PRICE_SOURCES, type PriceSource } from '../qr/price-source';

export const PLATFORMS = ['GETIR', 'YEMEKSEPETI', 'DELIVERY_HERO', 'TRENDYOL', 'MIGROS', 'FUUDY', 'MOBILE'];
/** Kasada ve panelde seçilebilen hazırlama süreleri (dakika). */
export const PREP_MINUTES = [10, 15, 20, 30];
/** Tek adımda aynı kuryeye verilebilen ya da yola çıkarılabilen paket; öneri listesi de burada kesilir. */
export const MAX_TOGETHER = 30;
export const CARRIERS = ['HESAP_KURYE', 'MAXIJETT'];
export const PROVIDERS = [...PLATFORMS, ...CARRIERS];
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
  /** İşletmenin kendi sipariş türü (`settings.orderTypes`), ör. kendi satış kanalı. Platform siparişinde okunmaz. */
  @IsOptional() @IsString() @MaxLength(30) typeName?: string;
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
  /** `call`: vardiya seçilmediyse en az paketi olan, sınırı dolmamış açık kuryeye atanır. */
  @IsOptional() @IsBoolean() auto?: boolean;
  /** `call` ve `handover`: aynı kuryeye verilecek ya da onunla yola çıkacak öteki paketler. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_TOGETHER) @IsUUID(undefined, { each: true }) together?: string[];
  @IsOptional() @IsString() @Length(1, 200) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}
/** Müşterinin fatura bilgisi. Vergi numarasında `title`, T.C. kimlik numarasında `firstName` ve `lastName` gerekir. */
export class CustomerTaxDto {
  @IsString() @Length(10, 40) taxId!: string;
  @IsOptional() @IsString() @MaxLength(140) title?: string;
  @IsOptional() @IsString() @MaxLength(60) firstName?: string;
  @IsOptional() @IsString() @MaxLength(60) lastName?: string;
  @IsOptional() @IsString() @MaxLength(100) taxOffice?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @MaxLength(80) district?: string;
  @IsOptional() @IsString() @MaxLength(400) address?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}
/** Kartın ana kaydı dışındaki fatura bilgisi; adıyla seçilir. */
export class CustomerTaxEntryDto extends CustomerTaxDto {
  @IsString() @MaxLength(40) @Matches(/\S/) label!: string;
}
/** İşletmenin kendi alanı, ör. "Araç plakası". */
export class CustomerExtraDto {
  @IsString() @MaxLength(40) @Matches(/\S/) label!: string;
  @IsString() @MaxLength(200) @Matches(/\S/) value!: string;
}
export const GENDERS = ['FEMALE', 'MALE'] as const;
/** Gönderilmeyen alan değişmez, `null` boşaltır. */
export class CardFields {
  @IsOptional() @Matches(/^\s*[A-Za-z0-9][A-Za-z0-9._/-]{0,29}\s*$/) code?: string | null;
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) @IsEmail() @MaxLength(254) email?: string | null;
  @IsOptional() @IsIn(GENDERS) gender?: (typeof GENDERS)[number] | null;
  /** Bütün olarak yazılır; boş dizi hepsini kaldırır. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => CustomerExtraDto) extra?: CustomerExtraDto[] | null;
  @IsOptional() @IsUUID() typeId?: string | null;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CustomerTaxDto) tax?: CustomerTaxDto | null;
  /** Ek fatura kayıtları; bütün olarak yazılır, boş dizi hepsini kaldırır. */
  @IsOptional() @IsArray() @ArrayMaxSize(9) @ValidateNested({ each: true }) @Type(() => CustomerTaxEntryDto) taxes?: CustomerTaxEntryDto[] | null;
  @IsOptional() @IsUUID() partyId?: string | null;
  @IsOptional() @IsUUID() memberId?: string | null;
}
export class UpdateCustomerDto extends CardFields {
  @ValidateIf((_, v) => v !== undefined) @IsString() @Length(1, 80) @Matches(/\S/) name?: string;
  @ValidateIf((_, v) => v !== undefined) @IsString() @Length(1, 35) @Matches(/\S/) kind?: string;
  @ValidateIf((_, v) => v !== undefined) @IsString() @Length(10, 24) phone?: string;
}
export class CustomerDto extends CardFields {
  @IsString() @Length(1, 80) name!: string;
  /** Tanımlı tür seçildiyse (`typeId`) gerekmez. */
  @ValidateIf((o: CustomerDto) => !o.typeId || o.kind !== undefined) @IsString() @Length(1, 35) kind!: string;
  @IsString() @Length(10, 24) phone!: string;
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsString() @Length(1, 300) address?: string;
  @IsOptional() @IsString() @MaxLength(140) note?: string;
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  @IsOptional() @IsString() @MaxLength(24) contact?: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string;
  /** Teslimat bölgesini belirler. Gönderilmezse ve adres metni değişmediyse kayıtlı değer kalır. */
  @IsOptional() @IsString() @MaxLength(80) neighborhood?: string;
  /** Telefon başka adla kayıtlıysa: UPDATE adı değiştirir, KEEP kayıtlı adı ve tipi korur. Boşsa 409 CUSTOMER_NAME_DIFFERENT. */
  @IsOptional() @IsIn(['UPDATE', 'KEEP']) onNameConflict?: 'UPDATE' | 'KEEP';
}
export class ZoneDto {
  @IsString() @Length(1, 60) name!: string;
  /** Mahallesi hiçbir açık bölgede yazmayan bütün adresler; `neighborhoods` okunmaz. */
  @IsOptional() @IsBoolean() everywhere?: boolean;
  @ValidateIf((o: ZoneDto) => !o.everywhere) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsString({ each: true }) @Length(1, 80, { each: true }) neighborhoods!: string[];
  /** Kuruş, teslimat ücreti hariç. Boşsa şubenin alt sınırı. */
  @IsOptional() @IsInt() @Min(0) @Max(100000000) minimum?: number | null;
  /** Kuruş, KDV dahil. */
  @IsOptional() @IsInt() @Min(0) @Max(10000000) fee?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) taxRateBp?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}
export class ZoneQuoteDto {
  @IsOptional() @IsUUID() addressId?: string;
  @IsOptional() @IsString() @MaxLength(80) neighborhood?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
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
export class PrepTimeDto {
  @IsIn(PLATFORMS) platform!: string;
  @IsIn(PREP_MINUTES) minutes!: number;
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
  /** Kuryenin üstünde aynı anda en çok paket; 0: sınır yok. Gönderilmezse kayıtlı değer kalır. */
  @IsOptional() @IsInt() @Min(0) @Max(100) courierLimit?: number;
  /** Hazır paket bu kadar dakika kuryesiz kalırsa uyarılır; 0: kapalı. Gönderilmezse kayıtlı değer kalır. */
  @IsOptional() @IsInt() @Min(0) @Max(180) courierMinutes?: number;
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
export class ShiftCloseDto extends ShiftDto {
  /** Ekranda onaylanan vardiya ve kuruş tutarı. Gönderilmezse kişinin açık vardiyası kapanır (eski ekran). */
  @IsOptional() @IsUUID() shiftId?: string;
  @IsOptional() @IsInt() @Min(0) expectedCash?: number;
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
  /** Üye uygulamasında görünürlük; null ya da yoksa QR menüdeki `hidden` geçer. */
  @IsOptional() @IsBoolean() showOnApp?: boolean | null;
  @IsInt() @Min(0) @Max(10000) rank!: number;
  @IsString() @MaxLength(300) description!: string;
  @IsString() @MaxLength(160) allergens!: string;
  @IsOptional() @IsInt() @Min(0) @Max(50000) calories?: number;
  /** Şubeye özel hazırlama süresi (dakika); boşsa katalogdaki geçer. */
  @IsOptional() @IsInt() @Min(1) @Max(600) prepMinutes?: number | null;
  /** Listede kare görsel yerine geçebilecek geniş görsel; null kaldırır. */
  @IsOptional() @IsString() @MaxLength(200) wideImageUrl?: string | null;
  /** Ürünün bu menülerde görünen adı ve görseli. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ItemChannelsDto) channels?: ItemChannelsDto | null;
  // qr2: görünme saat aralığı (şube saatiyle) ve günler (1 Pazartesi … 7 Pazar).
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) from?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) to?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days?: number[];
}
/** Misafirin gördüğü içerik; taslakta durabilir (menu-draft.ts). */
export class MenuContentDto {
  @IsBoolean() showRequestPrice!: boolean;
  @Matches(/^#[a-fA-F0-9]{6}$/) color!: string;
  @IsIn(['LIGHT', 'DARK', 'OLIVE', 'SEA', 'SPICE']) theme!: string;
  /** false: QR menüde ürün önerisi gösterilmez. Gönderilmezse kayıtlı değer kalır. */
  @IsOptional() @IsBoolean() suggestions?: boolean;
  /** QR menüde misafir fiyatın döviz karşılığını seçebilir (kasanın kurları). Gönderilmezse kayıtlı değer kalır. */
  @IsOptional() @IsBoolean() foreignPrices?: boolean;
  /** Menüde ve siparişte geçen fiyatın kaynağı. Gönderilmezse kayıtlı değer kalır; null QR kanalına döner. */
  @IsOptional() @IsIn(PRICE_SOURCES) priceSource?: PriceSource | null;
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
/** Yayındaki menü: içerik ve hemen geçen işletim anahtarları. */
export class MenuDto extends MenuContentDto {
  @IsBoolean() published!: boolean;
  @IsBoolean() orders!: boolean;
  @IsBoolean() calls!: boolean;
  @IsBoolean() validateProductRequest!: boolean;
  @IsBoolean() gps!: boolean;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) start!: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) end!: string;
  @IsOptional() @IsBoolean() kiosk?: boolean;
  @IsOptional() @IsBoolean() direct?: boolean;
  /** qr2: siparişte misafir adı zorunlu. */
  @IsOptional() @IsBoolean() requireName?: boolean;
  /** Misafir masadaki adisyonu menüde görür (ürünler, ödenen, kalan) ve hesabı nasıl ödeyeceğini söyler. */
  @IsOptional() @IsBoolean() showBill?: boolean;
}
export class GuestDto {
  @IsUUID() session!: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number;
}
export class VisitDto extends GuestDto {
  @IsOptional() @IsUUID() itemId?: string;
  /** Menü yanıtındaki `menuId` (ana menüde null). Eski sayfa göndermez. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() menuId?: string | null;
}
/** Siparişe kadar gösterilen ve dokunularak eklenen öneriler; menü yanıtında `offerStats` varsa gönderilir. */
export class OffersDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID(undefined, { each: true }) shown!: string[];
  @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) taken!: string[];
}
export class RequestDto extends GuestDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => OffersDto) offers?: OffersDto;
  @IsUUID() requestId!: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CartLineDto) line?: CartLineDto;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => CartLineDto) lines?: CartLineDto[];
  @IsString() @MaxLength(64) ticketToken!: string;
  /** qr2: misafirin adı (yalnız ad; telefon alınmaz). */
  @IsOptional() @IsString() @MaxLength(40) guestName?: string;
  /** Yalnız kiosk: müşterinin girdiği işaretçi ya da masa numarası. */
  @IsOptional() @IsString() @MaxLength(40) callNumber?: string;
  /** Yalnız kiosk: burada mı yenecek, paket mi (`askPlace` açıkken), personel siparişi mi (`staffOrder` açıkken). */
  @IsOptional() @IsIn(['HERE', 'TAKEAWAY', 'STAFF']) place?: 'HERE' | 'TAKEAWAY' | 'STAFF';
  /** Yalnız kiosk: sipariş bu oturumda tanınan üyeye yazılır. */
  @IsOptional() @IsBoolean() member?: boolean;
  /** Yalnız kiosk: siparişte puanla (damga, üye indirimi) karşılanacak tutar, kuruş. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) loyaltyAmount?: number;
  /** Ürün puanında ödül alınacak kalemin sepetteki sırası (0'dan başlar). */
  @IsOptional() @IsInt() @Min(0) @Max(39) loyaltyLine?: number;
}
export class FeedbackDto extends GuestDto {
  @IsOptional() @IsInt() @Min(1) @Max(5) stars?: number;
  @IsOptional() @IsIn(['GOOD', 'OK', 'BAD']) mood?: string;
  @IsOptional() @IsBoolean() recommend?: boolean;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
  /** Menü yanıtındaki `ticketToken`: puanın hangi hesabın misafirinden geldiği. Yoksa masaya haber gitmez. */
  @IsOptional() @IsString() @MaxLength(200) ticketToken?: string;
  // qr2: etkin özel geri bildirim formunun yanıtları.
  @IsOptional() @IsUUID() formId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => FormAnswerDto) answers?: FormAnswerDto[];
}
export class TrackDto extends GuestDto {
  @IsUUID() id!: string;
}
export class CallDto extends GuestDto {
  @IsIn(['WAITER', 'WATER', 'BILL']) kind!: string;
  /** Yalnız hesap isterken: nasıl ödenecek ve kaç kişi bölüşecek. */
  @IsOptional() @IsIn(['CASH', 'CARD']) payBy?: string;
  @IsOptional() @IsInt() @Min(2) @Max(50) people?: number;
  /** Misafirin seçtiği payı (kuruş); `payBy` ile gelir. Bilgidir: adisyonu bölmez. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) share?: number;
  /** Sayfa yenilense de değişmeyen misafir kimliği: aynı misafirin payı ikinci kez yazılmaz. */
  @IsOptional() @IsUUID() guest?: string;
}
export class BillDto extends GuestDto {
  /** Menü yanıtındaki `ticketToken`. */
  @IsString() @MaxLength(200) ticketToken!: string;
}
export class DecisionDto {
  @IsBoolean() approve!: boolean;
}
