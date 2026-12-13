import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsUUID, Matches } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { WeeklySummaryService } from '../workforce/weekly-summary.service';
import { MobileHomeService } from './mobile-home.service';

export class MobileQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
}

export class WeeklySummaryQueryDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Hafta YYYY-AA-GG biçiminde olmalı.' }) week?: string;
}

/**
 * Telefon uygulamasının yönetici "Durum" sekmesi (53. aşama). Tek bir izin
 * istemez; her bölüm kendi izniyle gelir, izni olmayan bölüm boş döner.
 */
@Controller('overview/mobile')
export class MobileOverviewController {
  constructor(private readonly mobile: MobileHomeService) {}

  @Get('home')
  home(@CurrentAccess() access: Access, @Query() q: MobileQueryDto) {
    return this.mobile.home(access, q);
  }

  @Get('status')
  status(@CurrentAccess() access: Access, @Query() q: MobileQueryDto) {
    return this.mobile.status(access, q);
  }
}

/** Haftalık kişisel özet (53. aşama): personel ve yönetici kendi özetini görür. */
@Controller('me/weekly-summary')
export class WeeklySummaryController {
  constructor(private readonly summary: WeeklySummaryService) {}

  @Get()
  mine(@CurrentAccess() access: Access, @Query() q: WeeklySummaryQueryDto) {
    return this.summary.mine(access, q.week);
  }
}
