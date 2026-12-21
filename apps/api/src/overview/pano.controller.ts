import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ActivityService } from './activity.service';
import { PanoHomeService } from './pano-home.service';
import { PanoService } from './pano.service';
import { PERIOD_PRESETS, PeriodPreset } from './period-range';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

export class PanoQueryDto {
  @IsOptional() @IsIn(PERIOD_PRESETS, { message: 'Dönem geçersiz.' }) preset?: PeriodPreset;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class ActivityQueryDto {
  @IsOptional() @IsString() @MaxLength(30) category?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() actorUserId?: string;
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}

/**
 * Pano kartları (51. aşama): dönem seçicisi, kasa verisi tazeliği, canlı
 * şerit ve durum akışı. Genel bakış denetleyicisiyle aynı önek; her uç kendi
 * iznini serviste denetler.
 */
@Controller('overview')
export class PanoController {
  constructor(
    private readonly pano: PanoService,
    private readonly activity: ActivityService,
    private readonly home: PanoHomeService,
  ) {}

  @Get('period')
  @RequirePermission('PANO_VIEW')
  period(@CurrentAccess() access: Access, @Query() q: PanoQueryDto) {
    return this.pano.period(access, q);
  }

  @Get('freshness')
  @RequirePermission('PANO_VIEW')
  freshness(@CurrentAccess() access: Access, @Query() q: PanoQueryDto) {
    return this.pano.freshness(access, q);
  }

  @Get('pulse')
  pulse(@CurrentAccess() access: Access) {
    if (!access.has('BOSS_VIEW')) return { asOf: new Date().toISOString(), inside: null, todayNet: null, lastSaleAt: null };
    return this.pano.pulse(access);
  }

  /** Anasayfa stok nabzı: satış / zayi / ikram / personel tüketimi, maliyet ve kapsama. */
  @Get('stock-pulse')
  @RequirePermission('STOCK_VIEW')
  stockPulse(@CurrentAccess() access: Access, @Query() q: PanoQueryDto) {
    return this.home.stockPulse(access, q);
  }

  /** Anasayfa izinler ve doğum günleri; izni olmayan bölüm boş (null) gelir. */
  @Get('people')
  people(@CurrentAccess() access: Access, @Query() q: PanoQueryDto) {
    return this.home.people(access, q);
  }

  /** Anasayfa son muhasebe kayıtları (fatura, ödeme, tahsilat, gider). */
  @Get('recent-entries')
  recentEntries(@CurrentAccess() access: Access, @Query() q: PanoQueryDto) {
    return this.home.recentEntries(access, q);
  }

  @Get('activity')
  list(@CurrentAccess() access: Access, @Query() q: ActivityQueryDto) {
    return this.activity.list(access, q);
  }
}
