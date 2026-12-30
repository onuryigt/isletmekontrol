import { Transform } from 'class-transformer';
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

import { EXTERNAL_STATUSES, type ExternalStatus } from '../purchasing/purchasing';
import { V1BranchQueryDto } from './api-access.dto';
import { Line, trim } from './order-write.dto';

/** Saat dilimi yazılmayan an kabul edilmez: sunucunun saatiyle okunup kaymasın. */
export const Instant = () => Matches(/T.*(Z|[+-]\d{2}:?\d{2})$/, { message: 'Tarih, saat ve saat dilimiyle yazılmalı (2027-01-05T09:30:00Z).' });
/** Taslak sipariş dışarıya verilmez. */
export const VISIBLE_ORDERS = ['APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const;

export class PurchaseOrdersQueryDto extends V1BranchQueryDto {
  @IsOptional() @IsIn(['OPEN', ...VISIBLE_ORDERS]) status?: 'OPEN' | (typeof VISIBLE_ORDERS)[number];
  /** Bu andan beri değişenler. */
  @IsOptional() @IsISO8601({ strict: true }) @Instant() updatedSince?: string;
  @IsOptional() @IsUUID() supplierId?: string;
}

export class PurchaseOrderStatusDto {
  @IsIn(Object.keys(EXTERNAL_STATUSES)) status!: ExternalStatus;
  /** Siparişin dış programdaki numarası; gönderilmezse eskisi kalır. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) @Line() reference?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(300) @Line() note?: string | null;
  /** Durumun dış programda değiştiği an; kayıtlı olandan eskiyse yok sayılır. */
  @IsOptional() @IsISO8601({ strict: true }) @Instant() occurredAt?: string;
}
