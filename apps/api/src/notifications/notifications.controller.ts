import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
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
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess, RequirePermission } from '../common/decorators';
import { NotificationsService } from './notifications.service';
import { CATEGORY_CODES } from './preferences';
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

  @IsOptional()
  @IsDateString()
  before?: string;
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

export class SetPreferencesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CategoryChoiceDto)
  categories?: CategoryChoiceDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => QuietHoursDto)
  quietHours?: QuietHoursDto;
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
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: NotificationQueryDto) {
    return this.service.list(access, { unread: q.unread, limit: q.limit, before: q.before ? new Date(q.before) : undefined });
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
    return this.service.setPreferences(access, { categories: body.categories, quietHours: body.quietHours });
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
  registerDevice(@CurrentAccess() access: Access, @Body() body: RegisterDeviceDto) {
    return this.service.registerDevice(access, body.token, body.platform);
  }

  /** Telefon uygulaması: çıkış yapıldı, bu cihaza artık bildirim gitmesin. */
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('devices/unregister')
  unregisterDevice(@CurrentAccess() access: Access, @Body() body: UnregisterDeviceDto) {
    return this.service.unregisterDevice(access, body.token);
  }
}
