import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsUUID,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { Access } from '../access/access';
import { LiveSessionsService } from '../account/live-sessions.service';
import type { UsedSession } from '../account/member-session-gate';
import { AllowWhenReadOnly, CurrentAccess, CurrentSession, CurrentSessionId, RequirePermission } from '../common/decorators';
import { openPersonStream } from './live-stream';
import { NotificationsService } from './notifications.service';
import { MAX_BRIEF_BRANCHES } from './assistant-brief';
import { CATEGORY_CODES, MUTE_DAYS } from './preferences';
import { QUIET_MODES, QuietModeCode } from './quiet';

export class NotificationQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  unread?: boolean;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  /** Son satırın `createdAt` değeri; `beforeId` ile birlikte aynı anda gelenler de kaçmaz. */
  @IsOptional()
  @IsDateString()
  before?: string;

  @IsOptional()
  @IsUUID()
  beforeId?: string;

  /** Okunmuşlar ya da okunmamışlar; verilmezse hepsi. */
  @IsOptional()
  @IsIn(['READ', 'UNREAD'])
  state?: 'READ' | 'UNREAD';

  /** `asc` eskiden yeniye; imleç aynı yönde ilerler. */
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  /** Kategoriler: virgülle ayrılır ya da yinelenir. */
  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(',')).filter(Boolean))
  @IsArray()
  @ArrayMaxSize(CATEGORY_CODES.length)
  @IsIn(CATEGORY_CODES, { each: true })
  category?: string[];
}

export class NotificationIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class DeleteNotificationsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids?: string[];

  /** READ: okunmuş bildirimlerin tümü. */
  @IsOptional()
  @IsIn(['READ'])
  scope?: 'READ';
}

export class RegisterDeviceDto {
  @IsString()
  @MaxLength(200)
  token!: string;

  @IsIn(['IOS', 'ANDROID'])
  platform!: 'IOS' | 'ANDROID';
}

export class UnregisterDeviceDto {
  @IsString()
  @MaxLength(200)
  token!: string;
}

export class CategoryChoiceDto {
  @IsIn(CATEGORY_CODES)
  code!: string;

  @IsBoolean()
  inApp!: boolean;

  @IsBoolean()
  push!: boolean;

  /** Eski uygulama sürümleri göndermez: gönderilmezse önceki seçim kalır. */
  @IsOptional()
  @IsBoolean()
  email?: boolean;
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class QuietHoursDto {
  @IsBoolean()
  enabled!: boolean;

  @Matches(HM, { message: 'Saat SS:DD biçiminde olmalı (ör. 22:00).' })
  start!: string;

  @Matches(HM, { message: 'Saat SS:DD biçiminde olmalı (ör. 08:00).' })
  end!: string;

  @IsString()
  @MaxLength(64)
  timeZone!: string;

  @IsIn(QUIET_MODES)
  mode!: QuietModeCode;
}

export class AssistantBriefDto {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsUUID() branchId?: string | null;
  /** Özete eklenen öteki şubeler. Verilmezse kayıtlı seçim kalır (eski ekran). */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_BRIEF_BRANCHES - 1) @IsUUID('all', { each: true }) moreBranchIds?: string[];
  @IsInt() @Min(0) @Max(23) sendHour!: number;
  @IsBoolean() risksOnly!: boolean;
}

export class AssistantMonthlyDto {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsBoolean() comment!: boolean;
}

export class SetPreferencesDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AssistantMonthlyDto)
  assistantMonthly?: AssistantMonthlyDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AssistantBriefDto)
  assistantBrief?: AssistantBriefDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CATEGORY_CODES.length)
  @ValidateNested({ each: true })
  @Type(() => CategoryChoiceDto)
  categories?: CategoryChoiceDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => QuietHoursDto)
  quietHours?: QuietHoursDto;
}

export class MuteKindDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/, { message: 'Geçersiz bildirim türü.' })
  kind!: string;

  /** Gün sayısı; verilmezse ya da null ise süresiz. */
  @IsOptional()
  @IsIn(MUTE_DAYS)
  days?: number | null;
}

export class AccessNeedDto {
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/, { each: true })
  permissions!: string[];

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  module?: string | null;

  @IsOptional()
  @IsBoolean()
  ownerOnly?: boolean;
}

export class AccessRequestDto extends AccessNeedDto {
  /** Açılmak istenen panel adresi. */
  @IsString()
  @MaxLength(200)
  @Matches(/^\/panel(\/[\w\-./]*)?$/, { message: 'Geçersiz sayfa adresi.' })
  path!: string;

  @IsString()
  @MaxLength(120)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class BranchQuietHoursDto {
  @IsBoolean()
  enabled!: boolean;

  /** Çalışma saatleri dışında sessiz (çalışma saatleri ciro hedefinden). */
  @IsBoolean()
  useOpenHours!: boolean;

  @Matches(HM, { message: 'Saat SS:DD biçiminde olmalı (ör. 23:00).' })
  start!: string;

  @Matches(HM, { message: 'Saat SS:DD biçiminde olmalı (ör. 08:00).' })
  end!: string;

  @IsIn(QUIET_MODES)
  mode!: QuietModeCode;
}

/**
 * Kişinin kendi bildirimleri. İzin gerekmez: her üye yalnızca kendisine
 * gelenleri görür. Okundu işaretlemek salt okunur hesapta da açıktır.
 */
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly service: NotificationsService,
    private readonly liveSessions: LiveSessionsService,
  ) {}

  /**
   * Canlı akış (SSE): kişiye bildirim düşünce ve onu ilgilendiren bir şey
   * değişince işaret gelir. İçerik gitmez; ekran kendi uçlarından tazeler.
   */
  @Get('stream')
  stream(@CurrentAccess() access: Access, @CurrentSession() session: UsedSession | undefined, @Res() res: Response) {
    openPersonStream(res, (fn, end) => this.liveSessions.follow(access, session, end, fn));
  }

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: NotificationQueryDto) {
    return this.service.list(access, {
      state: q.state ?? (q.unread ? 'UNREAD' : undefined),
      categories: q.category,
      limit: q.limit,
      before: q.before ? new Date(q.before) : undefined,
      beforeId: q.beforeId,
      oldestFirst: q.order === 'asc',
    });
  }

  @Get('unread-count')
  unreadCount(@CurrentAccess() access: Access) {
    return this.service.unreadCount(access);
  }

  /** Hangi bildirimler uygulamada görünsün, hangileri telefona ve e-postaya gelsin; sessiz saatler. */
  @Get('preferences')
  preferences(@CurrentAccess() access: Access) {
    return this.service.getPreferences(access);
  }

  @AllowWhenReadOnly()
  @Put('preferences')
  setPreferences(@CurrentAccess() access: Access, @Body() body: SetPreferencesDto) {
    return this.service.setPreferences(access, { categories: body.categories, quietHours: body.quietHours, assistantBrief: body.assistantBrief, assistantMonthly: body.assistantMonthly });
  }

  /** "Bu sayfayı neden göremiyorum?" (izin gerekmez: kişi kendi eksiğini görür). */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('access-explain')
  accessExplain(@CurrentAccess() access: Access, @Body() body: AccessNeedDto) {
    return this.service.explainAccess(access, body);
  }

  /** Hesap sahibine erişim isteği gönder. */
  @HttpCode(200)
  @Post('access-request')
  accessRequest(@CurrentAccess() access: Access, @Body() body: AccessRequestDto) {
    return this.service.requestAccess(access, body);
  }

  /** Bir bildirim türünü sessize al (bildirim satırındaki "Bu türü sessize al"). */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('mute-kind')
  muteKind(@CurrentAccess() access: Access, @Body() body: MuteKindDto) {
    return this.service.setKindMute(access, body.kind, { days: body.days ?? null });
  }

  /** Türün sessizini kaldır. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('unmute-kind')
  unmuteKind(@CurrentAccess() access: Access, @Body() body: MuteKindDto) {
    return this.service.setKindMute(access, body.kind, 'unmute');
  }

  /** Şubenin sessiz saatleri: bu şubeyle ilgili bildirimler o saatlerde telefona ve e-postaya gitmez. */
  @RequirePermission('BRANCH_UPDATE')
  @Get('branch-quiet-hours/:branchId')
  branchQuietHours(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string) {
    return this.service.getBranchQuietHours(access, branchId);
  }

  @RequirePermission('BRANCH_UPDATE')
  @Put('branch-quiet-hours/:branchId')
  setBranchQuietHours(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() body: BranchQuietHoursDto) {
    return this.service.setBranchQuietHours(access, branchId, body);
  }

  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('read-all')
  readAll(@CurrentAccess() access: Access) {
    return this.service.markAllRead(access);
  }

  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post(':id/read')
  read(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.markRead(access, id);
  }

  /** Okunmadıya geri çevir: sayaçta yeniden görünür, telefona tekrar gitmez. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post(':id/unread')
  unread(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.markUnread(access, id);
  }

  /** Bildirimler sayfası: seçilenleri okunmadı yap. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('unread-selected')
  unreadSelected(@CurrentAccess() access: Access, @Body() body: NotificationIdsDto) {
    return this.service.markManyUnread(access, body.ids);
  }

  /** Bildirimler sayfası: seçilenleri okundu yap. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('read-selected')
  readSelected(@CurrentAccess() access: Access, @Body() body: NotificationIdsDto) {
    return this.service.markManyRead(access, body.ids);
  }

  /** Bildirimler sayfası: seçilenleri ya da okunmuşların tümünü sil. Yalnız kişinin kendi bildirimleri. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('delete')
  removeMany(@CurrentAccess() access: Access, @Body() body: DeleteNotificationsDto) {
    return this.service.removeMany(access, { ids: body.ids, scope: body.scope });
  }

  @AllowWhenReadOnly()
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(access, id);
  }

  /** Telefon uygulaması: bu cihaza bildirim gönderilsin. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('devices')
  registerDevice(@CurrentAccess() access: Access, @CurrentSessionId() sessionId: string | undefined, @Body() body: RegisterDeviceDto) {
    return this.service.registerDevice(access, body.token, body.platform, sessionId);
  }

  /** Telefon uygulaması: çıkış yapıldı, bu cihaza artık bildirim gitmesin. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('devices/unregister')
  unregisterDevice(@CurrentAccess() access: Access, @Body() body: UnregisterDeviceDto) {
    return this.service.unregisterDevice(access, body.token);
  }
}
