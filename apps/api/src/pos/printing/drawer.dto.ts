/** POS-6 para çekmecesi, tartı ve cihaz komutu istek gövdeleri. */
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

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
  /** Çekmeceyi açtıran ödeme; boşsa kişinin bu yöntemle aldığı son ödeme. */
  @IsOptional() @IsUUID() paymentId?: string;
  @IsOptional() @IsUUID() clientRequestId?: string;
}

export class DrawerLogQueryDto {
  /** Boşsa `businessId`nin (o da boşsa hesabın) yetkili olunan bütün şubeleri. */
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsIn(['SALE', ...DRAWER_REASONS]) reason?: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) skip?: number;
}

export class DeviceCommandDto {
  @IsIn(['BELL', 'BEEP', 'DISPLAY']) type!: 'BELL' | 'BEEP' | 'DISPLAY';
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
  @IsOptional() @IsUUID() clientRequestId?: string;
}
