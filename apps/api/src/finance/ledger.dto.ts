import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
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

import { MAX_DOC_AMOUNT, MAX_LINES, MAX_ROUNDING, MAX_TAGS_PER_RECORD, TAG_COLORS } from './ledger';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const METHODS = ['CASH_REGISTER', 'CASH', 'CARD', 'BANK_TRANSFER', 'OTHER'] as const;
const KINDS = ['SALES', 'PURCHASE', 'PAYMENT', 'DISPATCH', 'COLLECTION'] as const;
const STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
const PARTY_TYPES = ['SUPPLIER', 'CUSTOMER', 'BRANCH'] as const;
const DIRECTIONS = ['BOTH', 'INCOME', 'EXPENSE'] as const;
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const int = ({ value }: { value: unknown }) => (typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const TagIds = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsArray()(target, key);
  ArrayMaxSize(MAX_TAGS_PER_RECORD)(target, key);
  IsUUID(undefined, { each: true })(target, key);
};

// --- Cari kartlar ---

export class CreatePartyDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 120) name!: string;
  @IsOptional() @IsBoolean() isSupplier?: boolean;
  @IsOptional() @IsBoolean() isCustomer?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) contactName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) fax?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail({}, { message: 'E-posta adresi geçersiz.' }) @Length(0, 120) email?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) address?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) city?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) taxOffice?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) taxId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) iban?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(365) paymentTermDays?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  @TagIds() tagIds?: string[];
  // POS-5: satış ekranında cari (veresiye), eksi bakiyeye izin ve borç limiti (kuruş; boş: limitsiz).
  @IsOptional() @IsBoolean() posAccount?: boolean;
  @IsOptional() @IsBoolean() allowNegative?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) creditLimit?: number | null;
}

export class UpdatePartyDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional() @IsBoolean() isSupplier?: boolean;
  @IsOptional() @IsBoolean() isCustomer?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) contactName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 30) fax?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null && v !== '') @IsEmail({}, { message: 'E-posta adresi geçersiz.' }) @Length(0, 120) email?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) address?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 60) city?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) taxOffice?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 20) taxId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 40) iban?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(365) paymentTermDays?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 1000) note?: string | null;
  @TagIds() tagIds?: string[];
  // POS-5: satış ekranında cari (veresiye), eksi bakiyeye izin ve borç limiti (kuruş; boş: limitsiz).
  @IsOptional() @IsBoolean() posAccount?: boolean;
  @IsOptional() @IsBoolean() allowNegative?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) creditLimit?: number | null;
}

export class PartyListQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsIn(['SUPPLIER', 'CUSTOMER']) role?: 'SUPPLIER' | 'CUSTOMER';
  /** Ad, vergi numarası, telefon ya da ilgili kişide arama. */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsString() @Length(1, 60) city?: string;
  @IsOptional() @IsUUID() tagId?: string;
  /** OPEN: bakiyesi olanlar, CLEAR: bakiyesi sıfır, OVERDUE: vadesi geçmiş faturası olanlar. */
  @IsOptional() @IsIn(['OPEN', 'CLEAR', 'OVERDUE']) balance?: 'OPEN' | 'CLEAR' | 'OVERDUE';
  /** Yalnızca arşivdekiler. */
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class StatementQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['PAYABLE', 'RECEIVABLE']) side?: 'PAYABLE' | 'RECEIVABLE';
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class PartyProductsQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

// --- Etiketler ve KDV grupları ---

export class LedgerBusinessQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class CreateTagDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 40) name!: string;
  @IsOptional() @IsIn(DIRECTIONS) direction?: (typeof DIRECTIONS)[number];
  @IsOptional() @IsIn(TAG_COLORS) color?: (typeof TAG_COLORS)[number];
}

export class UpdateTagDto {
  @IsOptional() @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsIn(DIRECTIONS) direction?: (typeof DIRECTIONS)[number];
  @IsOptional() @IsIn(TAG_COLORS) color?: (typeof TAG_COLORS)[number];
}

export class CreateVatGroupDto {
  @IsUUID() businessId!: string;
  @IsString() @Length(1, 60) name!: string;
  @IsInt() @Min(0) @Max(100) rate!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class UpdateVatGroupDto {
  @IsOptional() @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) rate?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

// --- Faturalar ---

export class InvoiceLineDto {
  @IsString() @Length(1, 160) productName!: string;
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Miktar en çok üç ondalık hane alır.' }) @Min(0.001) @Max(10_000_000) quantity!: number;
  @IsString() @Length(1, 20) unit!: string;
  /** Birim fiyat, kuruş (en çok iki ondalık). */
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Birim fiyat kuruşun en çok yüzde birine kadar yazılabilir.' }) @Min(0) @Max(MAX_DOC_AMOUNT) unitPrice!: number;
  @IsInt() @Min(0) @Max(100) vatRate!: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() vatGroupId?: string | null;
  @IsOptional() @IsBoolean() vatIncluded?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) discount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) otv?: number;
  /** GİB tevkifat kodu (6xx kısmi, 8xx tam) ve KDV'nin onda kaçının alıcıda kaldığı (1-10). */
  @IsOptional() @ValidateIf(nullable) @Matches(/^[68]\d{2}$/, { message: 'Tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.' }) withholdingCode?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(10) withholdingRate?: number | null;
  /** GİB KDV istisna kodu; yalnız %0 KDV'li kalemde. */
  @IsOptional() @ValidateIf(nullable) @Matches(/^[23]\d{2}$/, { message: 'KDV istisna kodu 2 ya da 3 ile başlayan üç rakamdır.' }) exemptionCode?: string | null;
  @TagIds() tagIds?: string[];
  /** 50. aşama: kalemin bağlı olduğu stok kartı ve birimi (alış faturası onayında stoğa girer). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockProductId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockUnitId?: string | null;
}

export class AllocationDto {
  @IsUUID() invoiceId!: string;
  @IsInt() @Min(1) @Max(MAX_DOC_AMOUNT) amount!: number;
}

class InvoiceBodyDto {
  @IsOptional() @ValidateIf(nullable) @IsUUID() partyId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() counterBranchId?: string | null;
  /** Ödeme ve tahsilatta boş bırakılabilir: numara kendiliğinden verilir. */
  @IsOptional() @IsString() @Length(0, 60) documentNo?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) dueDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) description?: string | null;
  @IsOptional() @IsBoolean() isReturn?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsIn(METHODS) paymentMethod?: (typeof METHODS)[number] | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() expenseCategoryId?: string | null;
  /** 50. aşama: stok kalemleri hangi depoya girer (boşsa şubenin satış deposu). */
  @IsOptional() @ValidateIf(nullable) @IsUUID() stockWarehouseId?: string | null;
  /** Ödeme ve tahsilat tutarı (kuruş). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_DOC_AMOUNT) amount?: number;
  /**
   * Ödeme ve tahsilatta iskonto (kuruş): carinin borcunu kapatan tutar =
   * kasaya / bankaya giren tutar (`amount`) + iskonto.
   */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) settlementDiscount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) discount?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) shipping?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) shippingVatRate?: number;
  @IsOptional() @IsInt() @Min(-MAX_ROUNDING) @Max(MAX_ROUNDING) rounding?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINES) @ValidateNested({ each: true }) @Type(() => InvoiceLineDto) lines?: InvoiceLineDto[];
  @TagIds() tagIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => AllocationDto) allocations?: AllocationDto[];
  /** Ödeme / tahsilat: en eski açık faturadan başlayarak kendiliğinden eşle. */
  @IsOptional() @IsBoolean() autoAllocate?: boolean;
  /** Kaydedip onaya gönder. */
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class CreateInvoiceDto extends InvoiceBodyDto {
  @IsUUID() branchId!: string;
  @IsIn(KINDS) kind!: (typeof KINDS)[number];
  @IsIn(PARTY_TYPES) partyType!: (typeof PARTY_TYPES)[number];
  @Matches(DAY_RE, DAY_MSG) documentDate!: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateInvoiceDto extends InvoiceBodyDto {
  @IsOptional() @IsIn(PARTY_TYPES) partyType?: (typeof PARTY_TYPES)[number];
  @IsOptional() @Matches(DAY_RE, DAY_MSG) documentDate?: string;
}

export class InvoiceListQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  @IsOptional() @IsIn([...STATUSES, 'UNAPPROVED']) status?: (typeof STATUSES)[number] | 'UNAPPROVED';
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsUUID() tagId?: string;
  /** Fatura no, açıklama, cari adı ya da kalem adında arama. */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** Vade süzgeci: OVERDUE vadesi geçen, SOON yaklaşan, OPEN açık tutarı olan, PAID kapanan. */
  @IsOptional() @IsIn(['OVERDUE', 'SOON', 'OPEN', 'PAID']) due?: 'OVERDUE' | 'SOON' | 'OPEN' | 'PAID';
  /** Muhasebeye geçme süzgeci: NONE geçmemiş onaylı belge, EXPORTED geçmiş, CHANGED geçtikten sonra değişmiş, onayı kalkmış ya da iptal edilmiş. */
  @IsOptional() @IsIn(['NONE', 'EXPORTED', 'CHANGED']) accounting?: 'NONE' | 'EXPORTED' | 'CHANGED';
  @IsOptional() @IsIn(['date', 'amount', 'due']) sort?: 'date' | 'amount' | 'due';
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class OpenInvoicesQueryDto {
  @IsUUID() partyId!: string;
  @IsIn(['PAYMENT', 'COLLECTION']) kind!: 'PAYMENT' | 'COLLECTION';
  /** Düzenlenen ödemenin kendi eşlemeleri açık tutara geri eklenir. */
  @IsOptional() @IsUUID() paymentId?: string;
}

export class SummaryQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

/** Gelmeyen düzenli fatura için karar; `expectedDay` ekranda görünen beklenen gündür. */
export class ExpectedInvoiceDto {
  @IsUUID() branchId!: string;
  @IsUUID() partyId!: string;
  @IsIn(['SKIP', 'STOP', 'EXPECT']) decision!: 'SKIP' | 'STOP' | 'EXPECT';
  @ValidateIf((d: ExpectedInvoiceDto) => d.decision !== 'EXPECT') @Matches(DAY_RE, DAY_MSG) expectedDay?: string;
}

/** u-muhasebe A8: onaylayan, son alış fiyatından sapan kalemleri gördüğünü bildirir. */
export class ApproveInvoiceDto {
  @IsOptional() @IsBoolean() acknowledgePriceDeviation?: boolean;
  /** `false`: anlaşma fiyatından pahalı kalem varsa onaylama, 409 `AGREEMENT_PRICE_EXCEEDED` dön. Yoksa sorulmaz. */
  @IsOptional() @IsBoolean() confirmAgreementPrice?: boolean;
  /** Mal stoğa girerken açık sipariş varsa: false sorar (409 `OPEN_ORDER_EXISTS`), true bilerek devam eder. */
  @IsOptional() @IsBoolean() confirmOpenOrder?: boolean;
}

export class ReasonDto {
  @IsString() @Length(3, 300, { message: 'Gerekçe en az 3, en çok 300 karakter olmalı.' }) reason!: string;
}

export class ReturnLineDto {
  /** Asıl faturanın kalemi. */
  @IsUUID() lineId!: string;
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Miktar en çok üç ondalık hane alır.' }) @Min(0.001) @Max(10_000_000) quantity!: number;
}

/** Asıl faturadan iade: ya `all` ya da kalemler (ve istenirse kargo). */
export class CreateReturnDto {
  /** Yanıtı kaybolan isteğin tekrarı aynı kimlikle gelir; ikinci iade açılmaz. */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsString() @Length(1, 60) documentNo!: string;
  @Matches(DAY_RE, DAY_MSG) documentDate!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) description?: string | null;
  @IsOptional() @IsBoolean() all?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINES) @ValidateNested({ each: true }) @Type(() => ReturnLineDto) lines?: ReturnLineDto[];
  /** İade edilen kargo (kuruş, KDV hariç). Tam iadede yazılmazsa kalanın tamamıdır. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) shipping?: number;
  /** Ekranda görülen kalan tutar: bu arada değiştiyse 409 `RETURN_CHANGED`. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_DOC_AMOUNT) expectedTotal?: number;
  @TagIds() tagIds?: string[];
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class ReturnLineLinkDto {
  @IsUUID() returnLineId!: string;
  @IsUUID() lineId!: string;
}

export class LinkReturnDto {
  /** Asıl fatura. */
  @IsUUID() invoiceId!: string;
  /** Kendiliğinden bulunamayan kalemler için elle eşleme. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINES) @ValidateNested({ each: true }) @Type(() => ReturnLineLinkDto) lines?: ReturnLineLinkDto[];
}

/** Onaysız belgeyi başka şubeye taşır. */
export class MoveBranchDto {
  @IsUUID() branchId!: string;
  @IsString() @Length(3, 300, { message: 'Gerekçe en az 3, en çok 300 karakter olmalı.' }) reason!: string;
}

export class AllocationsDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => AllocationDto) allocations!: AllocationDto[];
}

// --- Fatura kalemleri ve KDV raporları ---

export class InvoiceLineQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['SALES', 'PURCHASE', 'DISPATCH']) kind?: 'SALES' | 'PURCHASE' | 'DISPATCH';
  @IsOptional() @IsUUID() partyId?: string;
  @IsOptional() @IsUUID() tagId?: string;
  @IsOptional() @Transform(int) @IsInt() @Min(0) @Max(100) vatRate?: number;
  /** Fatura no ya da ürün adında arama. */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** Tam ürün adı: fiyat geçmişi için. */
  @IsOptional() @IsString() @Length(1, 160) productName?: string;
  /** u-muhasebe A14: fiyat geçmişini stok kartına göre (tedarikçilerin farklı adlarıyla) karşılaştır. */
  @IsOptional() @IsUUID() stockProductId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class PriceHintQueryDto {
  @IsUUID() partyId!: string;
}

export class VatReportQueryDto {
  @IsIn(['SUPPLIER', 'CUSTOMER']) side!: 'SUPPLIER' | 'CUSTOMER';
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}
