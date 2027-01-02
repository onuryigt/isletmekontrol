/**
 * Kardo üstünlük turu (sevkiyat): satır satır teslim alma, teslim farkı ve
 * şubeden ürün talebi istek gövdeleri.
 */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { MAX_QUANTITY } from './stock';
import { RULE_MODES, type RuleMode } from './stock-request-rules';
import { RangeQueryDto } from './stock.dto';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const QTY = { maxDecimalPlaces: 4 } as const;
const QTY_MSG = { message: 'Miktar en çok 4 ondalık haneli bir sayı olmalı.' };
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);

export const DIFFERENCE_REASONS = ['SHORT', 'OVER', 'DAMAGED', 'WRONG_ITEM', 'OTHER'] as const;
export type DifferenceReason = (typeof DIFFERENCE_REASONS)[number];
/** `NEXT_SHIPMENT`: eksik kaynağa geri alınır ve sevke hazır yeni talep olarak bekler. */
export const SHORTAGE_ACTIONS = ['RETURN_TO_SOURCE', 'WRITE_OFF', 'NEXT_SHIPMENT'] as const;
export type ShortageAction = (typeof SHORTAGE_ACTIONS)[number];
/** `SOURCE_DECIDES`: karar gönderene bırakılır, fark onun kararına kadar açık kalır. */
export const RECEIPT_ACTIONS = [...SHORTAGE_ACTIONS, 'SOURCE_DECIDES'] as const;
export type ReceiptAction = (typeof RECEIPT_ACTIONS)[number];

const nullable = (_: unknown, v: unknown) => v !== null;

// --- Sevkiyat planı ---

/** Gönderilmeyen alan değişmez, `null` boşaltır. */
export class ShipmentPlanDto {
  /** Planlanan teslim anı, saat dilimiyle (ör. `2027-03-04T09:00:00+03:00`). Geçince sevkiyat gecikir. */
  @IsOptional()
  @ValidateIf(nullable)
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/, { message: 'Planlanan teslim zamanı saat dilimiyle birlikte yazılmalı.' })
  plannedAt?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 80) vehicle?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 120) route?: string | null;
}

/** Hazırlanan sevkiyatı gönderir: stok bu anda düşer. */
export class DispatchTransferDto {
  /** Verilmezse şubenin bugünü. */
  @IsOptional() @Matches(DAY_RE, DAY_MSG) transferDate?: string;
  @IsOptional() @IsBoolean() receiveNow?: boolean;
  @IsOptional() @IsBoolean() invoiced?: boolean;
  @IsOptional() @IsBoolean() force?: boolean;
  /** `false`: son kullanması yakın partide 409 `LOT_SHORT_LIFE` ile sorulur. */
  @IsOptional() @IsBoolean() confirmShortLife?: boolean;
}

// --- Teslim alma ---

export class ReceiveLineDto {
  @IsUUID() lineId!: string;
  /** Sayılan miktar (satırın girilen birimiyle). */
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) receivedQuantity!: number;
  /** Gelenlerden hasarlı olan (aynı birimle); hedef stoğa girmez. */
  @IsOptional() @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) damagedQuantity?: number;
  @IsOptional() @IsIn(DIFFERENCE_REASONS) reason?: DifferenceReason;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

export class ReceiveTransferDto {
  /** Verilmeyen satır gönderildiği gibi alınmış sayılır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ReceiveLineDto) lines?: ReceiveLineDto[];
  /** Eksik gelen miktarın akıbeti. Eksik varsa zorunlu; kararı gönderenin verdiği sevkiyatta yalnız öneridir. */
  @IsOptional() @IsIn(RECEIPT_ACTIONS) shortageAction?: ReceiptAction;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

/** Gönderenin teslim farkı kararı. */
export class DifferenceDecisionDto {
  /** Eksik varsa zorunlu. Yalnız hasar ya da fazla varsa gönderilmez; karar farkı görüp kapatmaktır. */
  @IsOptional() @IsIn(SHORTAGE_ACTIONS) shortageAction?: ShortageAction;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}

export class TransferPhotoQueryDto {
  @IsOptional() @IsUUID() lineId?: string;
}

export class DifferenceQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsIn(DIFFERENCE_REASONS) reason?: DifferenceReason;
  /** Gönderenin kararını bekleyen ya da kararı verilmiş farklar. */
  @IsOptional() @IsIn(['PENDING', 'DECIDED']) decision?: 'PENDING' | 'DECIDED';
}

export class RepeatQueryDto extends RangeQueryDto {
  @IsOptional() @IsUUID() warehouseId?: string;
}

// --- Ürün talebi ---

export class RequestLineDto {
  @IsUUID() productId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
  @IsUUID() unitId!: string;
  @IsOptional() @IsString() @Length(0, 200) note?: string;
}

export class RequestBodyDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) neededDate?: string;
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  @IsArray() @ArrayMinSize(1, { message: 'En az bir ürün ekleyin.' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RequestLineDto) lines!: RequestLineDto[];
  /** Kural uyarısı: `false` sorar (409 `REQUEST_RULES`), `true` onaylar; verilmezse sorulmaz. Engelleyen kuralda işe yaramaz. */
  @IsOptional() @IsBoolean() confirmRules?: boolean;
}

export class CreateRequestDto extends RequestBodyDto {
  /** Talep eden depo (şubenin deposu). */
  @IsUUID() warehouseId!: string;
  /** Malı verecek depo (merkez ya da başka depo). */
  @IsUUID() supplyWarehouseId!: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class ApproveLineDto {
  @IsUUID() lineId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0) @Max(MAX_QUANTITY) approvedQuantity!: number;
}

export class ApproveRequestDto {
  /** Verilmeyen satır istendiği kadar onaylanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ApproveLineDto) lines?: ApproveLineDto[];
  @IsOptional() @IsString() @Length(0, 300) note?: string;
  /** Düşürülen miktar sonraki sevkiyata bırakılır: sevke hazır tek taslak açılır. */
  @IsOptional() @IsBoolean() deferShortage?: boolean;
}

export class RequestIdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
}

/** Sevkte elle seçilen parti ve ondan gidecek miktar (satırın birimiyle). */
export class ShipLotDto {
  @IsUUID() lotId!: string;
  @IsNumber(QTY, QTY_MSG) @Min(0.0001) @Max(MAX_QUANTITY) quantity!: number;
}

/** Kısmi sevk satırı: satırın birimiyle şimdi gönderilecek miktar (0: bu sevkte yok). */
export class ShipLineDto {
  @IsUUID() lineId!: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(MAX_QUANTITY) quantity!: number;
  /** Ekranda görülen sevk edilmiş miktar. Verilir ve güncel değerden farklıysa 409: yinelenen istek ikinci kez sevk etmez. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) shippedBefore?: number;
  /** Elle seçilen partiler; seçilmeyen miktar ilk biten partiden gider. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ShipLotDto) lots?: ShipLotDto[];
}

export class ShipRequestsDto extends ShipmentPlanDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
  /** Sevkiyat hazırlanır, stok `transfers/:id/dispatch` ile gönderilince düşer. */
  @IsOptional() @IsBoolean() prepare?: boolean;
  @IsOptional() @IsBoolean() sourceDecides?: boolean;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) transferDate?: string;
  /** Kısmi sevk: verilmeyen satırların kalanının tamamı gönderilir. */
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => ShipLineDto) lines?: ShipLineDto[];
  @IsOptional() @IsString() @Length(0, 500) note?: string;
  /** Tedarik deposunda yeterli stok yoksa da gönder. */
  @IsOptional() @IsBoolean() force?: boolean;
  /** Son kullanması yakın parti: `false` sorar (409 `LOT_SHORT_LIFE`), `true` onaylar; verilmezse sorulmaz. */
  @IsOptional() @IsBoolean() confirmShortLife?: boolean;
}

export const REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PARTIAL', 'SHIPPED', 'RECEIVED', 'WAITING'] as const;
/** WAITING: karşılanması bitmemiş olanlar. */
export const WAITING_REQUESTS = ['PENDING', 'APPROVED', 'PARTIAL'] as const;
export type RequestStatusFilter = (typeof REQUEST_STATUSES)[number];

export class RequestQueryDto extends RangeQueryDto {
  /** OUT: tedarik eden taraf (bana gelen talepler), IN: talep eden taraf. */
  @IsOptional() @IsIn(['IN', 'OUT']) direction?: 'IN' | 'OUT';
  @IsOptional() @IsIn(REQUEST_STATUSES) status?: RequestStatusFilter;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  /** Yalnız arşivdekiler; verilmezse arşivdekiler gelmez. */
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

export class PendingDemandQueryDto {
  @IsOptional() @IsUUID() supplyWarehouseId?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  /** Onay bekleyenleri de say. */
  @IsOptional() @Transform(bool) @IsBoolean() includePending?: boolean;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}

/** Paylaşım önerisi: bir talebin bütün ürünleri ya da bir depodaki tek ürün. */
export class RequestShareQueryDto {
  @ValidateIf((q: RequestShareQueryDto) => q.requestId !== undefined || !q.supplyWarehouseId) @IsUUID() requestId?: string;
  @ValidateIf((q: RequestShareQueryDto) => q.requestId === undefined) @IsUUID() supplyWarehouseId?: string;
  @ValidateIf((q: RequestShareQueryDto) => q.requestId === undefined) @IsUUID() productId?: string;
}

export class RequestCatalogQueryDto {
  @IsUUID() supplyWarehouseId!: string;
  /** Talep eden depo: verilirse şubesine geçerli sipariş kuralı ve teslim günleri de gelir. */
  @IsOptional() @IsUUID() warehouseId?: string;
}

export class RequestSourcesQueryDto {
  @IsUUID() warehouseId!: string;
}

export class RequestNoteDto {
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

/** Tedarik deposunun sipariş kuralı; depo ve şube başına tek kayıttır, gönderilen değerler eskisinin yerine geçer. */
export class RequestRuleDto {
  @IsUUID() supplyWarehouseId!: string;
  /** Yalnız bu şubeye özel kural; boşsa bütün şubelere. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsIn(RULE_MODES) mode!: RuleMode;
  /** 1 = Pazartesi … 7 = Pazar. Boş: her gün. */
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) weekdays?: number[];
  /** Son sipariş saati teslim gününden kaç gün önce. */
  @IsOptional() @IsInt() @Min(0) @Max(30) leadDays?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Saat SS:DD biçiminde olmalı (ör. 22:00).' }) cutoffTime?: string | null;
  /** Kuruş, KDV hariç. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(2_000_000_000) minAmount?: number | null;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}
