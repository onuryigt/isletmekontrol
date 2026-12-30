import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const API_SCOPES = ['READ', 'READ_WRITE', 'POS_READ'] as const;

/** Dış programın satış ekranına yazdıkları (docs/sozlesme/dis-siparis.md). Her biri ayrı izindir. */
export const ORDER_GROUPS = ['CUSTOMERS_WRITE', 'ORDERS_WRITE', 'TICKETS_WRITE', 'TICKETS_PAY', 'TICKETS_CANCEL'] as const;
/** Anahtara ayrı ayrı verilen veri grupları. `CATALOG_WRITE` okumayı da kapsar; yazma grupları `READ_WRITE` kapsam ister. */
export const API_DATA_GROUPS = ['SALES', 'STAFF', 'STOCK', 'CATALOG', 'CATALOG_WRITE', ...ORDER_GROUPS, 'PURCHASES', 'STAFF_WRITE', 'POS_ACTIVITY', 'TRANSFERS'] as const;
/** Grubu boş ("hepsi") anahtara da verilmeyenler: yalnız açıkça seçilirse açılır. */
export const EXPLICIT_DATA_GROUPS: readonly string[] = ['CATALOG', 'CATALOG_WRITE', ...ORDER_GROUPS, 'PURCHASES', 'STAFF_WRITE', 'POS_ACTIVITY', 'TRANSFERS'];
export type ApiDataGroup = (typeof API_DATA_GROUPS)[number];

/** Günlük tavanın üst sınırı (veritabanı kısıtıyla aynı). */
export const API_DAILY_LIMIT_MAX = 10_000_000;

/** İzleme kipi unutulup açık kalmasın diye en çok bu kadar gün sürer, sonra kendiliğinden engellemeye geçer. */
export const MONITOR_DAYS_MAX = 30;

export class CreateApiKeyDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsIn(API_SCOPES) scope!: (typeof API_SCOPES)[number];
  /** Boş ya da yok: bütün şubeler. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) branchIds?: string[];
  @IsOptional() @IsDateString() expiresAt?: string;
  /** Günlük kabul edilen istek tavanı; yok ya da null: tavan yok. */
  @IsOptional() @IsInt() @Min(1) @Max(API_DAILY_LIMIT_MAX) dailyLimit?: number | null;
  /** Verilen veri grupları; yok: açıkça seçilenler (`EXPLICIT_DATA_GROUPS`) dışında hepsi. POS_READ anahtarında gönderilmez. */
  @ValidateIf((_, v) => v !== undefined) @IsArray() @ArrayNotEmpty() @ArrayUnique() @IsIn(API_DATA_GROUPS, { each: true }) dataGroups?: ApiDataGroup[];
  /** İzleme kipi kaç gün sürsün; yok ya da null: hemen engeller. */
  @IsOptional() @IsInt() @Min(1) @Max(MONITOR_DAYS_MAX) monitorDays?: number | null;
}

export class RotateApiKeyDto {
  /** Eski anahtarın kapanacağı an; yok: 24 saat sonra. En çok 30 gün. */
  @ValidateIf((_, v) => v !== undefined) @IsDateString() closeOldAt?: string;
  /** Yeni anahtarın son kullanma anı; yok: eskisininki, null: süresiz. */
  @IsOptional() @IsDateString() expiresAt?: string | null;
}

export class UpdateApiKeyDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string | null;
  /** null: tavanı kaldır. */
  @IsOptional() @IsInt() @Min(1) @Max(API_DAILY_LIMIT_MAX) dailyLimit?: number | null;
  /** İzleme kipi bugünden kaç gün daha sürsün; null: hemen engellemeye geç. */
  @IsOptional() @IsInt() @Min(1) @Max(MONITOR_DAYS_MAX) monitorDays?: number | null;
}

export class ApiKeysQueryDto {
  /** "1": arşivlenmiş anahtarları da getir. */
  @IsOptional() @IsIn(['0', '1']) archived?: string;
}

export class ApiUsageQueryDto {
  @IsOptional() @Type(() => Number) @IsIn([7, 30, 90]) days?: number;
  @IsOptional() @IsUUID() keyId?: string;
}

export class ApiRequestsQueryDto {
  @IsOptional() @IsUUID() keyId?: string;
  @IsOptional() @IsIn(['ok', 'rejected', 'watched']) result?: string;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

export class ApiWritesQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Araç: kasa anahtarı ya da veri API'si anahtarı. */
  @IsOptional() @IsUUID() keyId?: string;
  /** Onaylayan: anahtarı oluşturan kişi. */
  @IsOptional() @IsUUID() approvedById?: string;
  @IsOptional() @IsIn(['PUSH', 'PRICE_CHANGES', 'Z_REPORTS', 'ROWS', 'API_WRITE']) kind?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

// ---------------------------------------------------------------------------
// /v1 sorguları
// ---------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class V1PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

export class V1BranchQueryDto extends V1PageQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class V1StaffQueryDto extends V1BranchQueryDto {
  @IsOptional() @IsIn(['ACTIVE', 'ALL']) status?: string;
}

export class V1RangeQueryDto extends V1BranchQueryDto {
  @IsString() @Matches(DATE, { message: 'from YYYY-AA-GG biçiminde olmalı.' }) from!: string;
  @IsString() @Matches(DATE, { message: 'to YYYY-AA-GG biçiminde olmalı.' }) to!: string;
}

export class V1WriteQueryDto {
  @IsOptional() @IsIn(['0', '1', 'true', 'false']) dryRun?: string;
}
