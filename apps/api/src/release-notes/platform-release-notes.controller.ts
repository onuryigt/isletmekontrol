import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from '../platform/decorators';
import { PlatformReleaseNoteListDto, PublishDto, ReleaseNoteDto } from './release-notes.dto';
import { ReleaseNotesService } from './release-notes.service';

/**
 * Platform yönetimi: yenilik içeriği. Destek ekibi taslak yazar ve düzenler;
 * yayımlama, taslağa alma, arşiv ve silme yöneticidedir (bildirim
 * hesaplara gider, geri alınamaz).
 */
@Controller('platform/release-notes')
export class PlatformReleaseNotesController {
  constructor(private readonly notes: ReleaseNotesService) {}

  @Get()
  @PlatformOnly()
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PlatformReleaseNoteListDto) {
    return this.notes.listAdmin(actor, q);
  }

  @Post()
  @PlatformOnly()
  create(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: ReleaseNoteDto) {
    return this.notes.create(actor, dto);
  }

  @Put(':id')
  @PlatformOnly()
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseNoteDto) {
    return this.notes.update(actor, id, dto);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @PlatformOnly('ADMIN')
  publish(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PublishDto) {
    return this.notes.publish(actor, id, dto.at);
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  @PlatformOnly('ADMIN')
  unpublish(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.unpublish(actor, id);
  }

  @Patch(':id/archive')
  @PlatformOnly('ADMIN')
  archive(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.setArchived(actor, id, true);
  }

  @Patch(':id/restore')
  @PlatformOnly('ADMIN')
  restore(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.setArchived(actor, id, false);
  }

  @Delete(':id')
  @PlatformOnly('ADMIN')
  remove(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.remove(actor, id);
  }
}
