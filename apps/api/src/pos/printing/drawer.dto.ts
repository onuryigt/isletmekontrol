/** POS-6 para çekmecesi, tartı ve cihaz komutu istek gövdeleri. */
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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

export class DrawerLogQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class DeviceCommandDto {
  @IsIn(['BELL', 'BEEP', 'DISPLAY']) type!: 'BELL' | 'BEEP' | 'DISPLAY';
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
  @IsOptional() @IsUUID() clientRequestId?: string;
}
