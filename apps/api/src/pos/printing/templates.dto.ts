/** POS-6 fiş şablonu istek gövdeleri. */
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Min, ValidateIf } from 'class-validator';

import type { ReceiptKind } from './print-types';
import { RECEIPT_KINDS } from './receipt-blocks';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;

export class TemplateListQueryDto {
  @IsUUID() businessId!: string;
}

export class TemplateSchemaQueryDto {
  @IsIn([...RECEIPT_KINDS]) kind!: ReceiptKind;
}

export class CreateTemplateDto {
  @IsUUID() businessId!: string;
  @IsIn([...RECEIPT_KINDS]) kind!: ReceiptKind;
  /** Boşsa türün standart adı. */
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  /** Boş: işletmenin bütün şubeleri. */
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
  /** Verilmezse fabrika şablonu (ya da `fromTemplateId`'nin blokları). */
  @IsOptional() @IsArray() @ArrayMaxSize(20) blocks?: unknown[];
  @IsOptional() @IsUUID() fromTemplateId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) stationIds?: string[];
}

export class UpdateTemplateDto {
  /** İyimser eşzamanlılık: bilinen sürüm; tutmazsa 409 POS_TEMPLATE_VERSION. */
  @IsInt() @Min(1) version!: number;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) blocks?: unknown[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) stationIds?: string[];
}

export class TemplateVersionDto {
  @IsInt() @Min(1) version!: number;
}

export class CopyTemplateDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 60) name?: string;
  @IsOptional() @ValidateIf(nullable) @IsUUID() branchId?: string | null;
}

export class PreviewTemplateDto {
  @IsUUID() businessId!: string;
  @IsIn([...RECEIPT_KINDS]) kind!: ReceiptKind;
  /** Verilmezse `templateId`'nin ya da fabrika şablonunun blokları. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) blocks?: unknown[];
  @IsOptional() @IsUUID() templateId?: string;
  @IsOptional() @IsInt() @IsIn([32, 42, 48]) columns?: number;
  @IsOptional() @IsIn(['SAMPLE', 'LAST_TICKET']) source?: 'SAMPLE' | 'LAST_TICKET';
  @IsOptional() @IsUUID() branchId?: string;
}

export class TestTemplateDto extends PreviewTemplateDto {
  @IsUUID() printerId!: string;
  @IsUUID() clientRequestId!: string;
}
