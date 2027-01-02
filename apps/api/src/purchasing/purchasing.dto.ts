import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

const nullable = (_: unknown, v: unknown) => v !== null;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const QTY = { maxDecimalPlaces: 4 };
const QTY_MSG = { message: 'Miktar en çok dört ondalık basamaklı bir sayı olmalı.' };
const MAX_QTY = 10_000_000;
const MAX_PRICE = 100_000_000_00;
const num = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : Number(value));

/** Teslimde geri çevirme nedenleri. */
export const REJECT_REASONS = ['DAMAGED', 'EXPIRED', 'WRONG_ITEM', 'QUALITY', 'TEMPERATURE', 'OTHER'] as const;
export const REQUEST_FILTERS = ['SUBMITTED', 'APPROVED', 'REJECTED', 'ORDERED', 'CANCELLED', 'OPEN', 'ALL'] as const;
export const ORDER_FILTERS = ['DRAFT', 'APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED', 'OPEN', 'OVERDUE', 'UNMATCHED', 'TO_RECEIVE', 'ALL'] as const;

export class ScopeQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class PeriodQueryDto extends ScopeQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

export class RequestQueryDto extends ScopeQueryDto {
  @IsOptional() @IsIn(REQUEST_FILTERS) status?: (typeof REQUEST_FILTERS)[number];
}

export class OrderQueryDto extends PeriodQueryDto {
  @IsOptional() @IsIn(ORDER_FILTERS) status?: (typeof ORDER_FILTERS)[number];
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class RequestLineDto {
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QTY) quantity!: number;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 200) note?: string | null;
}

export class CreateRequestDto {
  @IsUUID() warehouseId!: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) neededBy?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RequestLineDto) lines!: RequestLineDto[];
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class DecisionDto {
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class RequestSupplierDto {
  @IsUUID() requestLineId!: string;
  @IsUUID() supplierId!: string;
}

export class RequestsToOrdersDto {
  @IsArray() @ArrayMinSize(1, { message: 'En az bir talep seçin.' }) @ArrayMaxSize(100) @IsUUID('all', { each: true }) requestIds!: string[];
  /** Satır başına tedarikçi (verilmeyen satırda ürünün son tedarikçisi kullanılır). */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => RequestSupplierDto) suppliers?: RequestSupplierDto[];
}

export class OrderLineDto {
  @IsUUID() productId!: string;
  @IsUUID() unitId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QTY) quantity!: number;
  /** Satır birimi başına KDV hariç kuruş. Boşsa son alış fiyatı. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) unitPrice?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 200) note?: string | null;
}

/** Düzeltilen siparişin satırı. `id` ve `priceMode` verilmezse fiyat kuralı `OrderLineDto` ile aynıdır. */
export class OrderEditLineDto extends OrderLineDto {
  /** Siparişte kayıtlı satırın kimliği. Her düzeltmede yenilenir; eskisi 409 alır. */
  @IsOptional() @IsUUID() id?: string;
  /** KEEP: kayıtlı fiyat olduğu gibi kalır (`id` ister, `unitPrice` almaz). NEW: `unitPrice` yeni fiyattır, 0 da olabilir. */
  @IsOptional() @IsIn(['KEEP', 'NEW']) priceMode?: 'KEEP' | 'NEW';
}

export class CreateOrderDto {
  @IsUUID() warehouseId!: string;
  @IsUUID() supplierId!: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expectedDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => OrderLineDto) lines!: OrderLineDto[];
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class UpdateOrderDto {
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expectedDate?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsOptional() @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => OrderEditLineDto) lines?: OrderEditLineDto[];
}

/**
 * Siparişi gönderme. Gövde boşsa ya da `via` MANUAL ise sipariş yalnız
 * "gönderildi" diye işaretlenir (kişi kendisi göndermiştir). EMAIL ise PDF
 * ekiyle tedarikçiye e-postalanır.
 */
export class SendOrderDto {
  @IsOptional() @IsIn(['MANUAL', 'EMAIL']) via?: 'MANUAL' | 'EMAIL';
  /** Boşsa tedarikçinin sipariş adresi. */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 200) to?: string | null;
  /** Yeniden gönderim: siparişin son e-posta kaydının kimliği. */
  @IsOptional() @IsUUID() resendOf?: string;
}

export class CloseOrderDto {
  @IsString() @Length(3, 300, { message: 'Gerekçe en az 3 karakter olmalı.' }) reason!: string;
}

export class ReceiptLineDto {
  @IsUUID() orderLineId!: string;
  /** Kabul edilen miktar; stoğa bu girer. */
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QTY) quantity!: number;
  /** Geri çevrilen miktar (`quantity`ye dahil değildir) ve nedeni. */
  @IsOptional() @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QTY) rejectedQuantity?: number;
  @IsOptional() @ValidateIf(nullable) @IsIn(REJECT_REASONS) rejectReason?: (typeof REJECT_REASONS)[number] | null;
  /** Ekranda görülen teslim alınmış miktar. Verilir ve güncel değerden farklıysa 409: yinelenen istek ikinci kez işlenmez. */
  @IsOptional() @IsNumber(QTY, QTY_MSG) @Min(0) receivedBefore?: number;
  /** Teslimde gerçekleşen fiyat (satır birimi başına kuruş). Boşsa sipariş fiyatı. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) unitPrice?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(1, 60) lotNo?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY_RE, DAY_MSG) expiryDate?: string | null;
}

export class ReceiveDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) receiptDate?: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines!: ReceiptLineDto[];
  /** Ekranda görülen teslim kaydı sayısı (geri alınanlar dahil). Geri çevrilen mal varsa zorunlu: yinelenen istek ikinci kez işlenmez. */
  @IsOptional() @IsInt() @Min(0) receiptCount?: number;
  /** Son alış fiyatından sapma uyarısı görüldü (409 `PRICE_DEVIATION` sonrası yineleme). */
  @IsOptional() @IsBoolean() confirmPriceDeviation?: boolean;
  /** Siparişten fazla teslim uyarısı görüldü (409 `QUANTITY_DEVIATION` sonrası yineleme). */
  @IsOptional() @IsBoolean() confirmQuantityDeviation?: boolean;
}

export class MatchDto {
  @IsUUID() invoiceId!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
}

export class InvoiceLinkDto {
  @IsUUID() invoiceLineId!: string;
  @IsUUID() orderLineId!: string;
  /** Fatura satırının birimiyle. */
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QTY) quantity!: number;
}

/** Faturanın sipariş bağlarının tamamı: gönderilmeyen bağ kalkar. */
export class SaveInvoiceLinksDto {
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => InvoiceLinkDto) links!: InvoiceLinkDto[];
  /** Fiyat farkının nedeni (fark varsa zorunlu). */
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 500) note?: string | null;
  /** Ekranın gösterdiği bağların sürümü; arada değiştiyse 409. */
  @IsOptional() @IsString() @Length(1, 40) revision?: string;
  /** 409 `UNLINK_STOCK_WARNING` görüldü. */
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export class SettingsDto {
  @IsUUID() businessId!: string;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) approvalLimit?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(90) coverDays?: number;
  @IsOptional() @IsInt() @Min(7) @Max(180) historyDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) priceTolerance?: number;
  /** Karne puanı bu eşiğin altına inince bildirim (boş: kapalı). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(100) scoreAlert?: number | null;
  /** Stok girişinde son alış fiyatından sapma eşiği, yüzde (boş: kapalı). */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(500) entryPriceAlert?: number | null;
}

export class ScheduleDto {
  @IsUUID() businessId!: string;
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) weekdays!: number[];
  @IsInt() @Min(0) @Max(60) leadDays!: number;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_PRICE) minOrderAmount?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 200) email?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class SuggestionQueryDto {
  @IsUUID() warehouseId!: string;
  /** Yalnız bu tedarikçinin ürünleri. */
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @Transform(num) @IsInt() @Min(1) @Max(90) coverDays?: number;
  /** Gelmeyecek sayılan gecikmiş siparişler (virgülle). Gecikmemiş sipariş verilirse yok sayılır. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value)) @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) withoutOrders?: string[];
}

export class SuggestionLineDto {
  @IsUUID() productId!: string;
  @IsUUID() supplierId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QTY) quantity!: number;
}

export class SuggestionOrderDto {
  @IsUUID() warehouseId!: string;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir öneri seçin.' }) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => SuggestionLineDto) lines!: SuggestionLineDto[];
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

/** Bekleyen ürün taleplerinin eksiğinden satın alma siparişi (tedarik deposuna). */
export class StockRequestOrderDto extends SuggestionOrderDto {
  /** Eksiğe yol açan ürün talepleri (siparişin notuna yazılır). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) requestIds?: string[];
}

/**
 * Eşlemeyi kaldırma. Sipariş teslimle stoğa girmişse kaldırma uyarı ister
 * (`confirm`). `stock`: KEEP (varsayılan) faturanın stoğa ikinci kez girmesini
 * engeller; RELEASE "fatura bu siparişin malı değil" der, yeniden onayda stoğa girer.
 */
export class UnmatchQueryDto {
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() confirm?: boolean;
  @IsOptional() @IsIn(['KEEP', 'RELEASE']) stock?: 'KEEP' | 'RELEASE';
}
