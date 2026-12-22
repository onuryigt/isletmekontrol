/** POS-6 para çekmecesi, tartı ve cihaz komutu istek gövdeleri. */
import { Transform, Type } from 'class-transformer';
import { IsArray, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Elle çekmece açma nedenleri (SALE yalnız ödeme yöntemi bayrağıyla). */
export const DRAWER_REASONS = ['NO_SALE', 'REFUND', 'CASH_IN', 'CASH_OUT'] as const;

export class DrawerOpenDto {
  @IsIn(DRAWER_REASONS) reason!: (typeof DRAWER_REASONS)[number];
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
  @IsUUID() clientRequestId!: string;
}

export class DrawerPaymentDto {
  @IsUUID() ticketId!: string;
  @IsUUID() paymentMethodId!: string;
  @IsOptional() @IsUUID() clientRequestId?: string;
}

/** Çekmece kaydındaki bütün açılış nedenleri (süzgeçte SALE de seçilebilir). */
export const DRAWER_LOG_REASONS = ['SALE', ...DRAWER_REASONS] as const;
export const DRAWER_LOG_RESULTS = ['opened', 'failed', 'waiting'] as const;
/** Bir sayfadaki en çok satır. */
export const DRAWER_LOG_PAGE = 200;

export class DrawerLogQueryDto {
  /** Verilmezse kişinin yetkili olduğu bütün şubeler (arşivdekiler dahil). */
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** Virgülle ayrılmış nedenler. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value))
  @IsArray()
  @IsIn(DRAWER_LOG_REASONS, { each: true })
  reason?: (typeof DRAWER_LOG_REASONS)[number][];
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @IsUUID() terminalId?: string;
  @IsOptional() @IsIn(DRAWER_LOG_RESULTS) result?: (typeof DRAWER_LOG_RESULTS)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(DRAWER_LOG_PAGE) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2_147_483_647) offset?: number;
}

export class DeviceCommandDto {
  @IsIn(['BELL', 'BEEP', 'DISPLAY']) type!: 'BELL' | 'BEEP' | 'DISPLAY';
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
  @IsOptional() @IsUUID() clientRequestId?: string;
}
