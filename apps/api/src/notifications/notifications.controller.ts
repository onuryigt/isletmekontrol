import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess } from '../common/decorators';
import { NotificationsService } from './notifications.service';
import { CATEGORY_CODES } from './preferences';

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
}

export class SetPreferencesDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CategoryChoiceDto)
  categories!: CategoryChoiceDto[];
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

  /** Hangi bildirimler uygulamada görünsün, hangileri telefona gelsin. */
  @Get('preferences')
  preferences(@CurrentAccess() access: Access) {
    return this.service.getPreferences(access);
  }

  @AllowWhenReadOnly()
  @Put('preferences')
  setPreferences(@CurrentAccess() access: Access, @Body() body: SetPreferencesDto) {
    return this.service.setPreferences(access, body.categories);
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
