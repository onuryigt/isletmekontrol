import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsUUID, Matches } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { OverviewService } from './overview.service';
import { TodayService } from './today.service';

export class DailyOverviewQueryDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' }) day?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class TodayQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

/**
 * Genel bakış kartları. Uç tek bir izin istemez: SALES_VIEW ya da
 * PAYROLL_VIEW'dan biri yeter, hangi bölümün döneceğine servis karar verir.
 */
@Controller('overview')
export class OverviewController {
  constructor(
    private readonly overview: OverviewService,
    private readonly todayService: TodayService,
  ) {}

  @Get('daily')
  daily(@CurrentAccess() access: Access, @Query() q: DailyOverviewQueryDto) {
    return this.overview.daily(access, q);
  }

  /** Şu an içeride ve "Dikkat isteyenler". Her bölüm kendi izniyle gelir; izin yoksa boş. */
  @Get('today')
  today(@CurrentAccess() access: Access, @Query() q: TodayQueryDto) {
    return this.todayService.today(access, q);
  }
}
