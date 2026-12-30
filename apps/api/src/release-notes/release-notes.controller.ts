import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { sendStoredFile } from '../account/account-files';
import { AllowWhenReadOnly, CurrentAccess, Public } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { ReleaseNoteListDto } from './release-notes.dto';
import { ReleaseNotesService } from './release-notes.service';

/** Hesap tarafı: yayımlanmış yenilikleri her üye okur; okundu işareti kişiseldir. */
@Controller('release-notes')
export class ReleaseNotesController {
  constructor(private readonly notes: ReleaseNotesService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ReleaseNoteListDto) {
    return this.notes.list(access, q);
  }

  /** Ana sayfadaki duyurular. */
  @Get('home')
  home(@CurrentAccess() access: Access) {
    return this.notes.home(access);
  }

  /** Kapak görseli: `<img>` oturumsuz okur; adres her yüklemede değişir. */
  @Get('covers/:file')
  @Public()
  @RateLimit({ name: 'yenilik-kapagi', limit: 600, windowSec: 60, by: ['ip'] })
  async cover(@Param('file') name: string, @Res() res: Response) {
    const data = await this.notes.coverImage(name);
    sendStoredFile(res, { data, mime: 'image/webp', name }, 'public, max-age=31536000, immutable');
  }

  @Get('unread-count')
  unread(@CurrentAccess() access: Access) {
    return this.notes.unreadCount(access);
  }

  @Post('read-all')
  @HttpCode(200)
  @AllowWhenReadOnly()
  readAll(@CurrentAccess() access: Access) {
    return this.notes.markAllRead(access);
  }

  @Post(':id/read')
  @HttpCode(200)
  @AllowWhenReadOnly()
  read(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.markRead(access, id);
  }

  @Get(':slug')
  detail(@CurrentAccess() access: Access, @Param('slug') slug: string) {
    return this.notes.detail(access, slug);
  }
}
