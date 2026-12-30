import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { AllowWhenReadOnly, CurrentAccess } from '../common/decorators';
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
