import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

import { Access } from '../access/access';
import { LiveSessionsService } from '../account/live-sessions.service';
import type { UsedSession } from '../account/member-session-gate';
import { CurrentAccess, CurrentSession, RequirePermission } from '../common/decorators';
import { openLiveResponse } from '../common/live-response';
import { PrismaService } from '../db/prisma.service';
import { PosEventsService } from '../pos/events.service';
import { ActivityService } from './activity.service';
import { ENTRY_KINDS, type EntryKind, PanoHomeService } from './pano-home.service';
import { PanoService } from './pano.service';
import { PERIOD_PRESETS, PeriodPreset } from './period-range';

/** Panoyu tazeleten satış ekranı olayları: adisyon (satış, iade, ödeme) ve menü/stok (tükendi). */
export const PANO_EVENTS: ReadonlySet<string> = new Set(['ticket', 'menu']);
export const PANO_THROTTLE_MS = 10_000;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MSG = { message: 'Tarih YYYY-AA-GG biçiminde olmalı.' };

export class PanoQueryDto {
  @IsOptional() @IsIn(PERIOD_PRESETS, { message: 'Dönem geçersiz.' }) preset?: PeriodPreset;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class PeriodQueryDto extends PanoQueryDto {
  /** Şube karşılaştırmasında aynı kaldı sayılacak en büyük değişim, yüzde. */
  @IsOptional() @Type(() => Number) @IsInt({ message: 'Eşik 0 ile 50 arasında tam sayı olmalı.' })
  @Min(0, { message: 'Eşik 0 ile 50 arasında tam sayı olmalı.' }) @Max(50, { message: 'Eşik 0 ile 50 arasında tam sayı olmalı.' }) flatPct?: number;
}

export class FreshnessQueryDto extends PanoQueryDto {
  /** Virgülle ayrılmış şubeler: ekranda görünenlerin satırı, 50 satır sınırına takılmadan. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsArray() @ArrayMaxSize(100, { message: 'En çok 100 şube seçilebilir.' }) @IsUUID('all', { each: true, message: 'Şube geçersiz.' }) branchIds?: string[];
}

export class RecentEntriesQueryDto extends PanoQueryDto {
  /** Belge türü ya da `EXPENSE` (gider); verilmezse hepsi. */
  @IsOptional() @IsIn(ENTRY_KINDS, { message: 'Tür geçersiz.' }) kind?: EntryKind;
}

/** u-pano: doğum günü kutlamasının isteğe bağlı kısa notu. */
export class CelebrateDto {
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MaxLength(200) message?: string;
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
    private readonly events: PosEventsService,
    private readonly db: PrismaService,
    private readonly liveSessions: LiveSessionsService,
  ) {}

  /**
   * s-rapor: panonun canlı akışı (SSE). Satış ekranının mevcut olay yolundan
   * (adisyon ve menü/stok olayları) yalnız "değişti" işareti gider; içerik
   * gitmez, pano kartları kendi uçlarından tazelenir. Aynı bağlantıya en çok
   * 10 sn'de bir işaret gönderilir. Yalnız kişinin satış ya da stok
   * kapsamındaki şubeler dinlenir.
   */
  @Get('pano-stream')
  @RequirePermission('PANO_VIEW')
  async stream(@CurrentAccess() access: Access, @CurrentSession() session: UsedSession | undefined, @Res() res: Response) {
    const where = access.branchWhere('SALES_VIEW') ?? access.branchWhere('STOCK_VIEW');
    if (!where) throw new ForbiddenException('Satış ya da stok görme yetkiniz yok.');
    const branches = await this.db.run(access, (tx) => tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true } }));
    let last = 0;
    let pending: NodeJS.Timeout | null = null;
    openLiveResponse(res, (send, end) => {
      const unfollow = this.liveSessions.follow(access, session, end);
      const flush = () => {
        pending = null;
        last = Date.now();
        send('changed');
      };
      const off = branches.map((b) =>
        this.events.subscribe(b.id, (e) => {
          if (!PANO_EVENTS.has(e.type) || pending) return;
          pending = setTimeout(flush, Math.max(0, last + PANO_THROTTLE_MS - Date.now()));
        }),
      );
      return () => {
        unfollow();
        off.forEach((stop) => stop());
        if (pending) clearTimeout(pending);
      };
    });
  }

  @Get('period')
  @RequirePermission('PANO_VIEW')
  period(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.pano.period(access, q);
  }

  @Get('freshness')
  @RequirePermission('PANO_VIEW')
  freshness(@CurrentAccess() access: Access, @Query() { branchIds, ...q }: FreshnessQueryDto) {
    return this.pano.freshness(access, q, branchIds);
  }

  @Get('pulse')
  pulse(@CurrentAccess() access: Access) {
    if (!access.has('BOSS_VIEW')) return { asOf: new Date().toISOString(), inside: null, todayNet: null, lastSaleAt: null, currency: null, currencies: [] };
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

  /** u-pano: doğum günü kartından kutlama bildirimi (kurallar serviste). */
  @Post('birthdays/:membershipId/celebrate')
  @HttpCode(200)
  celebrate(@CurrentAccess() access: Access, @Param('membershipId', new ParseUUIDPipe()) membershipId: string, @Body() dto: CelebrateDto) {
    return this.home.celebrate(access, membershipId, dto.message);
  }

  /** Anasayfa son muhasebe kayıtları (fatura, ödeme, tahsilat, gider). */
  @Get('recent-entries')
  recentEntries(@CurrentAccess() access: Access, @Query() q: RecentEntriesQueryDto) {
    return this.home.recentEntries(access, q, q.kind);
  }

  @Get('activity')
  list(@CurrentAccess() access: Access, @Query() q: ActivityQueryDto) {
    return this.activity.list(access, q);
  }
}
