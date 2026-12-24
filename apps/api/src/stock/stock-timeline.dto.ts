import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

import { GRANULARITIES, Granularity } from './stock-timeline';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

export class BreakdownQueryDto {
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
}

export class TimelineQueryDto extends BreakdownQueryDto {
  @IsOptional() @IsIn(GRANULARITIES, { message: 'Dönem gün, hafta ya da ay olmalı.' }) granularity?: Granularity;
  @IsOptional() @IsIn(['csv', 'xlsx']) format?: 'csv' | 'xlsx';
}
