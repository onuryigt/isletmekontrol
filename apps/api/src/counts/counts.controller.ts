import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import {
  CountReportQueryDto,
  CountTemplateQueryDto,
  CreateCountTemplateDto,
  SubmitCountDto,
  UpdateCountTemplateDto,
  VoidCountDto,
} from './counts.dto';
import { CountsService } from './counts.service';

/** Gün sonu kör sayım (33. aşama). */
@Controller('counts')
export class CountsController {
  constructor(private readonly counts: CountsService) {}

  /** Personel: sayım girebileceği şubeler ve şablonlar (beklenen değer yok). */
  @Get('my')
  @RequirePermission('COUNT_SUBMIT')
  mine(@CurrentAccess() access: Access) {
    return this.counts.mine(access);
  }

  /** Personel: kör sayımı kaydet. */
  @Post()
  @RequirePermission('COUNT_SUBMIT')
  submit(@CurrentAccess() access: Access, @Body() dto: SubmitCountDto) {
    return this.counts.submit(access, dto);
  }

  @Get('templates')
  @RequirePermission('COUNT_MANAGE')
  templates(@CurrentAccess() access: Access, @Query() q: CountTemplateQueryDto) {
    return this.counts.templates(access, q);
  }

  @Post('templates')
  @RequirePermission('COUNT_MANAGE')
  createTemplate(@CurrentAccess() access: Access, @Body() dto: CreateCountTemplateDto) {
    return this.counts.createTemplate(access, dto);
  }

  @Put('templates/:id')
  @RequirePermission('COUNT_MANAGE')
  updateTemplate(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCountTemplateDto) {
    return this.counts.updateTemplate(access, id, dto);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  @RequirePermission('COUNT_MANAGE')
  async archiveTemplate(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    await this.counts.archiveTemplate(access, id);
  }

  /** Yönetici: sayımlar, beklenen değerler ve farklar. */
  @Get()
  @RequirePermission('COUNT_MANAGE')
  report(@CurrentAccess() access: Access, @Query() q: CountReportQueryDto) {
    return this.counts.report(access, q);
  }

  @Get(':id')
  @RequirePermission('COUNT_MANAGE')
  detail(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.counts.detail(access, id);
  }

  @Post(':id/void')
  @RequirePermission('COUNT_MANAGE')
  void(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidCountDto) {
    return this.counts.void(access, id, dto);
  }
}
