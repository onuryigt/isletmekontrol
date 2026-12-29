/** POS-5: cari hesap, personel puanı ve ödeme raporları uçlarının istek gövdeleri. */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, NotEquals, ValidateIf, ValidateNested } from 'class-validator';

import { COLLECT_METHODS } from './accounts';
import { MoveLineDto } from './pos.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const bool = ({ value }: { value: unknown }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

// ---- Cari (satış ekranı) ----

export class TopUpDto {
  @IsInt() @Min(1) @Max(1_000_000_000) amount!: number;
}

export class PosAccountsQueryDto {
  @IsOptional() @Matches(/^[A-Za-zÇĞİÖŞÜçğıöşü]$/) initial?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 80) q?: string;
}

export class CreatePosAccountDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) surname?: string;
  @Transform(trim) @IsString() @Length(1, 120) name!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 30) phone?: string | null;
}

export class CollectTicketDto {
  /** `open-tickets` satırının kimliği. */
  @IsUUID() id!: string;
  /** Bu adisyona yazılacak tutar (kuruş); verilmezse kalanı. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) amount?: number;
  /** Ekranda görünen kalan borç; bu arada değiştiyse tahsilat yazılmaz. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) remaining?: number;
}

export class ReverseCollectionDto {
  @Transform(trim) @IsString() @Length(1, 200) reason!: string;
  /** İşlemin girildiği ekranda açık görünen kasa oturumu. */
  @IsOptional() @IsUUID() sessionId?: string | null;
}

export class MatchAccountDto {
  /** Kapatılacak adisyonlar; verilmezse en eski borçtan başlanır. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) tickets?: string[];
}

export class CollectDto {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci tahsilat ve indirim yazılmaz (docs/pos-8.md "Cari tahsilatın tekrarı"). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
  /** Tahsilatın girildiği ekranda açık görünen kasa oturumu. Açık kasa artık başkaysa hiçbir şey yazılmaz. */
  @IsOptional() @IsUUID() sessionId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) discount?: number;
  @IsInt() @Min(1) @Max(1_000_000_000) amount!: number;
  /** Seçilen adisyonlar, seçim sırasıyla. Boş dizi: en eski borçtan başla. Gönderilirse yanıta `matching` eklenir. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CollectTicketDto) tickets?: CollectTicketDto[];
  /** Ekranda görünen cari bakiyesi (borç eksi). Bu arada değiştiyse hiçbir şey yazılmaz. */
  @IsOptional() @IsInt() @Min(-1_000_000_000_000) @Max(1_000_000_000_000) expectedBalance?: number | null;
  @IsIn(COLLECT_METHODS) method!: (typeof COLLECT_METHODS)[number];
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) note?: string | null;
}

// ---- Personel puanı (satış ekranı) ----

export class StaffEligibleQueryDto {
  @IsUUID() ticketId!: string;
}

export class StaffPurchaseDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => MoveLineDto) lines!: MoveLineDto[];
}

// ---- Personel puanı (telefon) ----

export class MyStaffPointsQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
}

// ---- Personel puanı (panel) ----

export class StaffItemsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 80) q?: string;
  /** Şube puanı da gösterilsin (işletme ayarı açıkken düzenlenir). */
  @IsOptional() @IsUUID() branchId?: string;
}

export class PutStaffItemDto {
  @IsOptional() @IsBoolean() staffAllowed?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(1_000_000) staffPoints?: number | null;
  /** Verilirse şubenin puanı (`branchStaffPoints` açık olmalı); null puan şube puanını kaldırır. */
  @IsOptional() @IsUUID() branchId?: string;
}

export class ApplyCategoryDto {
  @IsUUID() businessId!: string;
  @IsUUID() categoryId!: string;
  @IsOptional() @IsBoolean() staffAllowed?: boolean;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(1_000_000) staffPoints?: number | null;
  /** true: yalnız etkilenecek ürünleri döner, yazmaz. */
  @IsOptional() @IsBoolean() preview?: boolean;
}

export class StaffLogsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() menuItemId?: string;
}

export class WalletsQueryDto {
  @IsUUID() businessId!: string;
}

export class PutWalletDto {
  @ValidateIf((_, v) => v !== undefined) @IsInt() @Min(0) @Max(100) freeItemLimit?: number;
  @IsOptional() @IsUUID() drinkItemId?: string | null;
  @IsUUID() businessId!: string;
  @IsInt() @Min(0) @Max(1_000_000) dailyPoints!: number;
  /** u-rapor-isletme: aylık personel indirimi limiti (TL); null: sınır yok; verilmezse değişmez. */
  @ValidateIf((_, v) => v !== undefined && v !== null) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) monthlyLimit?: number | null;
}

export class GrantPointsDto {
  @IsUUID() businessId!: string;
  /** Artı: puan ver (GRANT); eksi: puan düş (ADJUST). */
  @IsInt() @Min(-1_000_000) @Max(1_000_000) @NotEquals(0) points!: number;
  @Transform(trim) @IsString() @Length(1, 200) note!: string;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

// ---- Raporlar ----

export class PaymentReportQueryDto {
  @IsOptional() @IsIn(['yes', 'no', 'unknown']) verified?: string;
  @IsOptional() @IsIn(['yes', 'no', 'unknown']) campaign?: string;
  @IsOptional() @IsIn(['PENDING', 'FAILED', 'SUCCESS', 'VOIDED']) status?: string;
  @IsOptional() @IsString() @Length(0, 80) q?: string;
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() menuItemId?: string;
  /** Personel tüketimi: STAFF (kişi), ITEM (ürün), DAY (gün). */
  @IsOptional() @IsIn(['STAFF', 'ITEM', 'DAY']) groupBy?: 'STAFF' | 'ITEM' | 'DAY';
  /** Cari bakiyeleri: yalnız vadesi geçmiş. */
  @IsOptional() @Transform(bool) @IsBoolean() overdue?: boolean;
  /** Dışa aktarma: csv ya da xlsx (verilmezse JSON). */
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}
