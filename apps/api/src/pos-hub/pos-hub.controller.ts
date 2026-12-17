import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  CategoryQueryDto,
  CreateCategoryDto,
  CreateConnectionDto,
  DayCloseQueryDto,
  FlaggedQueryDto,
  MappingListQueryDto,
  SaveDayCloseDto,
  TestConnectionDto,
  UpdateCategoryDto,
  UpdateMappingDto,
  UpdatePosSourceDto,
} from './pos-hub.dto';
import { adapterErrorToHttp, PosHubService } from './pos-hub.service';
import { PosSyncService } from './pos-sync.service';

/** Kasa bağlantı merkezi (34. aşama). */
@Controller('pos-hub')
@RequirePermission('POS_HUB_MANAGE')
export class PosHubController {
  constructor(
    private readonly hub: PosHubService,
    private readonly sync: PosSyncService,
  ) {}

  @Get()
  overview(@CurrentAccess() access: Access) {
    return this.hub.overview(access);
  }

  /** Bağlantıyı kaydetmeden dener (kasa firmasına yalnızca okuma isteği). */
  @Post('connections/test')
  @HttpCode(200)
  async testDraft(@CurrentAccess() access: Access, @Body() dto: TestConnectionDto) {
    const p = await this.hub.prepareDraftTest(access, dto);
    try {
      const r = await this.sync.testDraft(p.adapter, p.config, p.secret, p.tz, p.dayShift);
      return { message: r.message, branches: r.branches ?? null, requests: r.requests };
    } catch (e) {
      adapterErrorToHttp(e);
    }
  }

  @Post('connections')
  create(@CurrentAccess() access: Access, @Body() dto: CreateConnectionDto) {
    return this.hub.createConnection(access, dto);
  }

  @Patch('sources/:id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePosSourceDto) {
    return this.hub.updateSource(access, id, dto);
  }

  @Post('sources/:id/test')
  @HttpCode(200)
  async testSaved(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.hub.assertPullSource(access, id);
    try {
      return await this.sync.testSaved(access.accountId, id);
    } catch (e) {
      adapterErrorToHttp(e);
    }
  }

  @Post('sources/:id/sync')
  @HttpCode(200)
  async syncNow(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.hub.assertPullSource(access, id);
    return this.sync.syncNow(access, id);
  }

  @Get('sources/:id/mappings')
  mappings(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() q: MappingListQueryDto) {
    return this.hub.listMappings(access, id, q);
  }

  @Patch('sources/:id/mappings/:mappingId')
  updateMapping(
    @CurrentAccess() access: Access,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mappingId', ParseUUIDPipe) mappingId: string,
    @Body() dto: UpdateMappingDto,
  ) {
    return this.hub.updateMapping(access, id, mappingId, dto);
  }

  @Post('sources/:id/rescan')
  @HttpCode(200)
  rescan(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.hub.rescan(access, id);
  }

  @Get('categories')
  categories(@CurrentAccess() access: Access, @Query() q: CategoryQueryDto) {
    return this.hub.listCategories(access, q.businessId);
  }

  @Post('categories')
  createCategory(@CurrentAccess() access: Access, @Body() dto: CreateCategoryDto) {
    return this.hub.createCategory(access, dto);
  }

  @Patch('categories/:id')
  updateCategory(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.hub.updateCategory(access, id, dto);
  }

  @Delete('categories/:id')
  archiveCategory(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.hub.archiveCategory(access, id);
  }

  @Get('day-closes')
  dayCloses(@CurrentAccess() access: Access, @Query() q: DayCloseQueryDto) {
    return this.hub.listDayCloses(access, q);
  }

  @Post('day-closes')
  saveDayClose(@CurrentAccess() access: Access, @Body() dto: SaveDayCloseDto) {
    return this.hub.saveDayClose(access, dto);
  }

  @Delete('day-closes/:id')
  deleteDayClose(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.hub.deleteDayClose(access, id);
  }

  @Get('flagged')
  flagged(@CurrentAccess() access: Access, @Query() q: FlaggedQueryDto) {
    return this.hub.flaggedReceipts(access, q);
  }
}
