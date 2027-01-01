import { IsIn, IsInt, IsNumber, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { ReportQueryDto } from '../reports/reports.dto';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class SetPayRateDto {
  @IsIn(['HOURLY', 'MONTHLY']) payType!: 'HOURLY' | 'MONTHLY';
  /** TL, KDV yok; işverene toplam maliyet (en fazla 2 ondalık). */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(10_000_000) amount!: number;
  /** Aylık ücrette ayda çalışılan saat (varsayılan 225). */
  @IsOptional() @IsInt() @Min(1) @Max(744) monthlyHours?: number;
  /** Ücretin geçerli olduğu ilk gün (YYYY-AA-GG). Verilmezse bugün. */
  @IsOptional() @Matches(DAY_RE, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) effectiveFrom?: string;
}

export class LaborReportQueryDto extends ReportQueryDto {
  @IsOptional() @IsIn(['week', 'month']) groupBy?: 'week' | 'month';
  /** CSV satırları: şube ya da kişi. */
  @IsOptional() @IsIn(['branch', 'person']) by?: 'branch' | 'person';
}

export class WeakHoursQueryDto {
  @IsUUID() branchId!: string;
}
