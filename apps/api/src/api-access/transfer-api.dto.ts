import { Transform } from 'class-transformer';
import { IsIn, IsISO8601, IsOptional, IsString, Matches } from 'class-validator';

import { V1BranchQueryDto } from './api-access.dto';
import { Instant } from './purchase-api.dto';

export const TRANSFER_STATUSES = ['PREPARING', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const;

export class TransfersQueryDto extends V1BranchQueryDto {
  @IsOptional() @IsIn(TRANSFER_STATUSES) status?: (typeof TRANSFER_STATUSES)[number];
  /** Bu andan beri değişenler. */
  @IsOptional() @IsISO8601({ strict: true }) @Instant() updatedSince?: string;
}

export class TransferDespatchDto {
  /** Belge numarası: üç harf ya da rakam, yıl, dokuz haneli sıra. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9]{3}20\d{2}\d{9}$/, { message: 'e-İrsaliye numarası 16 karakter olmalı (ör. IRS2027000000001).' })
  number!: string;
  /** Belgenin düzenlendiği an; gönderilmezse şimdiki an. */
  @IsOptional() @IsISO8601({ strict: true }) @Instant() issuedAt?: string;
}
