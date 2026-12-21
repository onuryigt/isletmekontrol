/** Fiyat versiyonları: ayar, liste, kalem, yayın ve etki analizi istekleri. */
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

import { CHANNELS } from './delivery/delivery.dto';

const nullable = (_: unknown, v: unknown) => v !== null;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const VERSION_STATUSES = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'DISCARDED'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export class PriceVersionBusinessDto {
  @IsUUID() businessId!: string;
}

export class PriceVersionListDto extends PriceVersionBusinessDto {
  @IsOptional() @IsIn(VERSION_STATUSES) status?: VersionStatus;
}

export class PriceVersioningSettingDto extends PriceVersionBusinessDto {
  @IsBoolean() enabled!: boolean;
}

export class CreatePriceVersionDto extends PriceVersionBusinessDto {
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 80) name?: string | null;
}

export class UpdatePriceVersionDto {
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 80) name?: string | null;
}

export class PriceVersionItemDto {
  @IsUUID() itemId!: string;
  /** Boş: merkez (varsayılan) fiyat. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  @IsInt() @Min(0) @Max(100_000_000) price!: number;
  /** menu2: doluysa kanal fiyatı (ör. paket servis); şube zorunlu. Boş: ürün/şube fiyatı. */
  @IsOptional() @ValidateIf(nullable) @IsIn(CHANNELS) channel?: string | null;
}

export class PublishPriceVersionDto {
  /** Boş: hemen. Dolu: ileri tarih (en çok `MAX_SCHEDULE_DAYS` gün sonrası). */
  @IsOptional() @ValidateIf(nullable) @IsDateString() at?: string | null;
}

export class PriceVersionImpactDto {
  /** Son kaç günün satışı (varsayılan 30). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}
