import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const nullable = (_: unknown, v: unknown) => v !== null;
const int = ({ value }: { value: unknown }) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value);

/** Ödeme şekli eşlemesinin türleri: Nakit, Kart, Yemek kartı, Havale/EFT, Açık hesap. */
export const PAYMENT_TYPES = ['CASH', 'CARD', 'MEAL_CARD', 'BANK_TRANSFER', 'OPEN_ACCOUNT'] as const;
export type EInvoicePaymentType = (typeof PAYMENT_TYPES)[number];

export class PaymentMappingDto {
  /** Faturadaki ödeme şekli (kod ya da açıklama, ör. "Kredi kartı (48)"). */
  @IsString() @Length(1, 80) method!: string;
  @IsIn(PAYMENT_TYPES) type!: EInvoicePaymentType;
}

export class EInvoiceSettingsDto {
  @IsUUID() businessId!: string;
  /** NONE ya da sunucuda açık bir sürücünün anahtarı. */
  @IsString() @Length(1, 30) provider!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) username?: string | null;
  /** Yeni parola ya da API anahtarı. Boş bırakılırsa eskisi kalır; null silinir. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 500) secret?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => PaymentMappingDto) paymentMappings?: PaymentMappingDto[];
}

export const INCOMING_RESPONSE_FILTERS = ['NONE', 'ACCEPTED', 'REJECTED', 'AWAITING', 'UNSENT'] as const;
export type IncomingResponseFilter = (typeof INCOMING_RESPONSE_FILTERS)[number];

export class BusinessQueryDto {
  @IsUUID() businessId!: string;
}

export class ReadDocumentQueryDto extends BusinessQueryDto {
  /** Okuyacak model; yoksa hesabın ayarındaki sıra. */
  @IsOptional() @IsString() @Length(1, 60) model?: string;
}

export class IncomingQueryDto {
  @IsUUID() businessId!: string;
  /** Aktarılmamışlar (NEW, varsayılan), aktarılmışlar (CONVERTED), yok sayılanlar (IGNORED) ya da tümü (ALL). */
  @IsOptional() @IsIn(['NEW', 'CONVERTED', 'IGNORED', 'ALL']) status?: 'NEW' | 'CONVERTED' | 'IGNORED' | 'ALL';
  /** Gönderen adı ya da fatura numarası. */
  @IsOptional() @IsString() @Length(0, 80) q?: string;
  @IsOptional() @IsString() @Length(0, 20) senderTaxId?: string;
  /** Eşlenen tedarikçi kartı. */
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  /**
   * Yanıt durumu: yanıt yok (NONE), kabul (ACCEPTED), ret (REJECTED),
   * süresi içinde yanıt bekleyen ticari fatura (AWAITING), yanıtı
   * entegratöre iletilmemiş (UNSENT).
   */
  @IsOptional() @IsIn(INCOMING_RESPONSE_FILTERS) response?: IncomingResponseFilter;
  @IsOptional() @Transform(int) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

/** Gelen kutusunu dışa aktarma: listedeki süzgeçler ve dosya biçimi. */
export class IncomingExportQueryDto extends IncomingQueryDto {
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class ConvertLineDto {
  /** Belgedeki sıra (0'dan). */
  @IsInt() @Min(0) @Max(199) index!: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockProductId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockUnitId?: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) multiplier?: number;
}

export class ConvertDto {
  @IsUUID() branchId!: string;
  /** Tedarikçi kartı. Boşsa VKN ile bulunur; bulunamazsa `createParty` ile açılır. */
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsBoolean() createParty?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockWarehouseId?: string | null;
  /** Ödeme şekli eşlemesi ödenmiş diyorsa ödemesini de taslak olarak ekle. */
  @IsOptional() @IsBoolean() createPayment?: boolean;
  /** Belge başka para birimindeyse kur (1 birim = ? işletme parası). */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) exchangeRate?: number;
  /** Para birimi farkı görüldü; tutarlar çevrilmeden aktarılır. */
  @IsOptional() @IsBoolean() acknowledgeCurrency?: boolean;
  /** Satır eşleşmelerinin elle düzeltilmesi (yalnızca değişenler). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ConvertLineDto) lines?: ConvertLineDto[];
}

export class ConvertAmountsLineDto {
  /** Kuruş, iki ondalık. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-1_000_000_000_000) @Max(1_000_000_000_000) unitPrice!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000_000) discount?: number;
}

/** Okunan tek belgenin tutarlarını işletmenin para birimine çevirir; hiçbir şey kaydetmez. */
export class ConvertAmountsDto {
  @IsUUID() businessId!: string;
  @Matches(/^[A-Z]{3}$/) currency!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0.000001) @Max(100_000) exchangeRate?: number;
  @IsOptional() @IsBoolean() acknowledgeCurrency?: boolean;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ConvertAmountsLineDto) lines!: ConvertAmountsLineDto[];
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000_000) discount?: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(-1_000_000_000_000) @Max(1_000_000_000_000) expectedTotal?: number | null;
}

export class LinkInvoiceDto {
  @IsUUID() invoiceId!: string;
}

/** Ticari faturaya kabul ya da ret yanıtı. Retde gerekçe zorunludur. */
export class RespondDto {
  @IsIn(['ACCEPT', 'REJECT']) decision!: 'ACCEPT' | 'REJECT';
  @ValidateIf((o: RespondDto) => o.decision === 'REJECT' || (o.note !== undefined && o.note !== null))
  @IsString()
  @Matches(/\S/, { message: 'Ret gerekçesi yazılmalı.' })
  @Length(1, 500)
  note?: string | null;
}
