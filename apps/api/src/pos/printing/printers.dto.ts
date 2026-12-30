/** POS-6 yazıcı yönetimi istek gövdeleri (`/panel/satis-ekrani/yazicilar`). */
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { SERIAL_PORT } from './bridge-registry';
import { PRINT_ERROR_CODES, type PrintErrorCode } from './print-types';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const bool = ({ value }: { value: unknown }) => value === 'true' || value === true;

export const PRINTER_KINDS = ['PRINTER', 'KDS'] as const;
export const DEVICE_TYPES = ['THERMAL', 'LABEL', 'DOT_MATRIX'] as const;
export const CONNECTIONS = ['NETWORK', 'USB', 'CLOUD', 'NONE'] as const;
export const PRINTER_COLUMNS = [32, 42, 48] as const;

export class PrinterQueryDto {
  @IsUUID() branchId!: string;
  /** true: arşivdekiler de listelenir. */
  @IsOptional() @Transform(bool) @IsBoolean() archived?: boolean;
}

export class TerminalPrintDto {
  @IsUUID() branchId!: string;
  @ValidateIf(nullable) @IsUUID() billPrinterId!: string | null;
  @ValidateIf(nullable) @IsUUID() printBridgeId!: string | null;
  @IsBoolean() paymentDrawerEnabled!: boolean;
  /** Kasadan basılan ürün etiketinin yazıcısı. Gönderilmezse kayıtlı seçim kalır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() labelPrinterId?: string | null;
  /** Mutfak cihazının açılış ekranı. Gönderilmezse kayıtlı seçim kalır. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() kitchenScreenId?: string | null;
}

class PrinterFields {
  /** Boşsa "Yazıcı adı boş olamaz" (serviste). */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) name?: string;
  @IsOptional() @IsIn(PRINTER_KINDS) kind?: (typeof PRINTER_KINDS)[number];
  @IsOptional() @IsIn(DEVICE_TYPES) deviceType?: (typeof DEVICE_TYPES)[number];
  @IsOptional() @IsIn(CONNECTIONS) connection?: (typeof CONNECTIONS)[number];
  @IsOptional()
  @ValidateIf(nullable)
  @Transform(trim)
  @IsString()
  @MaxLength(253)
  host?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsInt() @Min(1) @Max(65535) port?: number | null;
  @IsOptional()
  @ValidateIf(nullable)
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  usbName?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() bridgeTerminalId?: string | null;
  @IsOptional() @IsInt() columns?: number;
  @IsOptional() @ValidateIf(nullable) @IsUUID() stationId?: string | null;
  @IsOptional() @ValidateIf(nullable) @IsUUID() backupPrinterId?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) copies?: number;
  /** Sürücü ayrıntıları: kesici, kod sayfası, sahte sürücü kipi (`fakeMode`). */
  @IsOptional() @ValidateIf(nullable) @IsObject() settings?: Record<string, unknown> | null;
}

export class CreatePrinterDto extends PrinterFields {
  @IsUUID() branchId!: string;
}

export class UpdatePrinterDto extends PrinterFields {
  @IsOptional() @IsUUID() branchId?: string;
}

export class PrinterOrderDto {
  @IsUUID() branchId!: string;
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
}

export class MoveRoutesDto {
  @IsUUID() toPrinterId!: string;
}

export class PrintJobQueryDto {
  @IsUUID() branchId!: string;
  @IsOptional()
  @IsIn(['PENDING', 'DISPATCHED', 'PRINTED', 'FAILED', 'CANCELLED'])
  status?: string;
  @IsOptional() @IsIn(PRINT_ERROR_CODES) errorCode?: PrintErrorCode;
  @IsOptional() @IsUUID() printerId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class BridgeQueryDto {
  @IsUUID() branchId!: string;
}

export class BridgeScaleDto {
  /** Boş: panelde terazi seçimi yok. */
  @ValidateIf((o: BridgeScaleDto) => o.port !== null) @Matches(SERIAL_PORT) port!: string | null;
  @IsOptional() @IsIn([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200]) baud?: number;
  @IsOptional() @IsIn([7, 8]) dataBits?: number;
  @IsOptional() @IsIn(['NONE', 'EVEN', 'ODD']) parity?: string;
  @IsOptional() @IsIn([1, 2]) stopBits?: number;
}

export class PrintReviewDto {
  @IsOptional() @IsString() @MaxLength(150) expectedRevision?: string;
}

export class AdminRerouteDto extends PrintReviewDto {
  @IsUUID() printerId!: string;
}
