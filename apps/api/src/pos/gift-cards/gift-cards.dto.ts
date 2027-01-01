import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, NotEquals, ValidateIf, ValidateNested } from 'class-validator';

import { COLLECT_METHODS, type CollectMethod } from '../accounts';
import { ENTRY_KINDS, type GiftEntryKind } from './gift-card-db';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };
const MAX_AMOUNT = 100_000_000;
export const BATCH_LIMIT = 5000;
const nullable = (_: unknown, v: unknown) => v !== null && v !== undefined;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class GroupFieldsDto {
  /** Kartın geçtiği şubeler; boş liste hepsi. */
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) branchIds?: string[];
  /** Yeni kartın geçerlilik süresi (gün); boş: süresiz. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(3650) validDays?: number | null;
  @IsOptional() @IsBoolean() smsRequired?: boolean;
  /** Bakiye her iş günü başında bu tutara döner (kuruş; 0: sıfırlanır). Boş: günlük değil. */
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(0) @Max(MAX_AMOUNT) dailyAmount?: number | null;
  /** Yüklenen paraya eklenen bedelsiz bakiye (1000 = %10; 0: bonus yok). */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) loadBonusBp?: number;
}

export class CreateGiftGroupDto extends GroupFieldsDto {
  @IsUUID() businessId!: string;
  @Transform(trim) @IsString() @Length(1, 80) name!: string;
}

export class UpdateGiftGroupDto extends GroupFieldsDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class GenerateCardsDto {
  @IsUUID() requestId!: string;
  @IsUUID() groupId!: string;
  @IsInt() @Min(1) @Max(BATCH_LIMIT) count!: number;
  /** Bedelsiz ilk bakiye (kuruş). Parayla satılan kart 0 ile üretilir, kasada yüklenir. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY, DAY_MESSAGE) expiresOn?: string | null;
}

export class ImportCardDto {
  @Transform(trim) @IsString() @Length(1, 60) number!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(120) holderName?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_AMOUNT) amount?: number;
}

export class ImportCardsDto {
  @IsUUID() requestId!: string;
  @IsUUID() groupId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BATCH_LIMIT) @ValidateNested({ each: true }) @Type(() => ImportCardDto) cards!: ImportCardDto[];
  @IsOptional() @ValidateIf(nullable) @Matches(DAY, DAY_MESSAGE) expiresOn?: string | null;
}

export class UpdateCardDto {
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(120) holderName?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @ValidateIf(nullable) @Matches(DAY, DAY_MESSAGE) expiresOn?: string | null;
  @IsOptional() @IsBoolean() blocked?: boolean;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(200) blockedReason?: string | null;
  /** Kayıp kartın yerine: bakiye ve hareketler yeni numaraya geçer, eski numara geçmez. */
  @IsOptional() @Transform(trim) @IsString() @Length(4, 60) number?: string;
}

export class GrantDto {
  @IsUUID() requestId!: string;
  @IsUUID() groupId!: string;
  /** Verilmezse grubun kullanılabilir bütün kartları. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BATCH_LIMIT) @IsUUID(undefined, { each: true }) cardIds?: string[];
  /** Kart başına (kuruş). Eksi tutar yalnız tek kartta. */
  @IsInt() @NotEquals(0) @Min(-MAX_AMOUNT) @Max(MAX_AMOUNT) amount!: number;
  @Transform(trim) @IsString() @Length(1, 200) note!: string;
}

export class GiftBusinessQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: 'true' | 'false';
}

/** `IDLE`: bakiyesi uzun süredir duran; `EXPIRING`: bakiyesi varken süresi yakında dolacak. */
export const CARD_STATES = ['ACTIVE', 'BLOCKED', 'EXPIRED', 'IDLE', 'EXPIRING'] as const;
export class CardListQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() groupId?: string;
  @IsOptional() @IsUUID() batchId?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(CARD_STATES) state?: (typeof CARD_STATES)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
}

export class MovementQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() groupId?: string;
  @IsOptional() @IsUUID() cardId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsIn(ENTRY_KINDS) kind?: GiftEntryKind;
  @IsOptional() @Matches(DAY, DAY_MESSAGE) from?: string;
  @IsOptional() @Matches(DAY, DAY_MESSAGE) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
}

const FORMATS = ['xlsx', 'csv', 'pdf'] as const;
export class CardExportQueryDto extends CardListQueryDto {
  @IsOptional() @IsIn(FORMATS) format?: (typeof FORMATS)[number];
}
export class MovementExportQueryDto extends MovementQueryDto {
  @IsOptional() @IsIn(FORMATS) format?: (typeof FORMATS)[number];
}

// ---- Satış ekranı ----

export class GiftLookupDto {
  @IsString() @Length(4, 60) number!: string;
}

export class GiftLoadDto {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci yükleme yazılmaz. */
  @IsUUID() clientRequestId!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsIn(COLLECT_METHODS) method!: CollectMethod;
  /** Ekranda açık görünen kasa oturumu. */
  @IsOptional() @IsUUID() sessionId?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @MaxLength(200) note?: string | null;
}
