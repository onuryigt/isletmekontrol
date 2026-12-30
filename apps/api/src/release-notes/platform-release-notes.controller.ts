import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';

import { singleFileUpload } from '../account/account-files';
import { MOBILE_IMAGE_MAX_BYTES } from '../mobile-app/mobile-files';
import { CurrentPlatformAdmin, PlatformActor, PlatformOnly } from '../platform/decorators';
import { PlatformReleaseNoteListDto, PublishDto, ReleaseNoteDto } from './release-notes.dto';
import { ReleaseNotesService } from './release-notes.service';

/** Yenilik içeriğini ve yayınını yalnızca şirket sahibi yönetir. */
@Controller('platform/release-notes')
export class PlatformReleaseNotesController {
  constructor(private readonly notes: ReleaseNotesService) {}

  @Get()
  @PlatformOnly('ADMIN')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Query() q: PlatformReleaseNoteListDto) {
    return this.notes.listAdmin(actor, q);
  }

  @Post()
  @PlatformOnly('ADMIN')
  create(@CurrentPlatformAdmin() actor: PlatformActor, @Body() dto: ReleaseNoteDto) {
    return this.notes.create(actor, dto);
  }

  @Put(':id')
  @PlatformOnly('ADMIN')
  update(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReleaseNoteDto) {
    return this.notes.update(actor, id, dto);
  }

  /** Kapak görseli (multipart, alan adı `file`). */
  @Post(':id/cover')
  @HttpCode(200)
  @PlatformOnly('ADMIN')
  @UseInterceptors(singleFileUpload(MOBILE_IMAGE_MAX_BYTES))
  cover(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.notes.setCover(actor, id, file?.buffer);
  }

  @Delete(':id/cover')
  @PlatformOnly('ADMIN')
  removeCover(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.setCover(actor, id, undefined, true);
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
