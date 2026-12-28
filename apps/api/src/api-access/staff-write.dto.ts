/** Dış programdan kasa personeli yazma gövdesi (docs/sozlesme/dis-personel.md). */
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf, ValidateNested } from 'class-validator';
import type { DepartureReason } from '@prisma/client';

import { TILL_MAX_BRANCHES } from '../members/till-rules';
import { DEPARTURE_REASONS } from '../personnel/personnel.dto';
import { Line, trim } from './order-write.dto';

export const MAX_STAFF_ROWS = 1000;
const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : v);
const Day = () => Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' });
/** Yok sayılmaz: `null` gönderilirse biçim hatasıdır. */
const Sent = () => ValidateIf((_, v) => v !== undefined);

/** Yalnız gönderilen alan değişir. Yeni kişide ad, rol ve şube gerekir. PIN dışarıdan verilmez. */
export class ExternalStaffDto {
  /** Dış programdaki kod; büyük küçük harf ayrılır. */
  @Transform(trim) @IsString() @Length(1, 100) @Line() externalId!: string;
  /** Panelde açılmış kasa personelini koda bağlamak için kimliği. */
  @Sent() @Transform(({ value }) => lower(value)) @IsUUID() id?: string;
  @Sent() @Transform(trim) @IsString() @Length(2, 120) @Line() fullName?: string;
  @Sent() @Transform(({ value }) => lower(value)) @IsUUID() roleId?: string;
  /** Tam liste. */
  @Sent() @Transform(({ value }) => (Array.isArray(value) ? value.map(lower) : value))
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(TILL_MAX_BRANCHES) @ArrayUnique() @IsUUID(undefined, { each: true })
  branchIds?: string[];
  /** null: tarihi siler. */
  @IsOptional() @Day() hiredOn?: string | null;
  @Sent() @IsBoolean() shiftEnabled?: boolean;
  /** Ayrıldığı gün: kişi kasaya giremez olur. */
  @Sent() @Day() leftOn?: string;
  @Sent() @IsIn(DEPARTURE_REASONS, { message: 'Ayrılış nedeni geçersiz.' }) leaveReason?: DepartureReason;
}

export class WriteStaffDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_STAFF_ROWS) @IsObject({ each: true })
  @ArrayUnique((r: ExternalStaffDto) => r?.externalId, { message: 'Aynı externalId bir istekte bir kez gönderilir.' })
  @ValidateNested({ each: true }) @Type(() => ExternalStaffDto)
  staff!: ExternalStaffDto[];
}
