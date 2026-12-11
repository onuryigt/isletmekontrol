import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class ReportQueryDto {
  @IsOptional() @Matches(DAY_RE, { message: 'from YYYY-AA-GG olmalı.' }) from?: string;
  @IsOptional() @Matches(DAY_RE, { message: 'to YYYY-AA-GG olmalı.' }) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsIn(['json', 'csv']) format?: 'json' | 'csv';
}

export class PunctualityQueryDto extends ReportQueryDto {
  /** Geç sayılmadan önce tanınan süre (dakika). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120) graceMinutes?: number;
}

export class TaskReportQueryDto extends ReportQueryDto {
  @IsOptional() @IsIn(['assignee', 'branch']) groupBy?: 'assignee' | 'branch';
}

export class AuditQueryDto {
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsUUID() actorUserId?: string;
  @IsOptional() @Matches(DAY_RE) from?: string;
  @IsOptional() @Matches(DAY_RE) to?: string;
  @IsOptional() @Transform(({ value }) => (value ? new Date(value) : undefined)) before?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
