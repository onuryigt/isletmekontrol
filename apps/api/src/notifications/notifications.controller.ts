import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess } from '../common/decorators';
import { NotificationsService } from './notifications.service';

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
}
