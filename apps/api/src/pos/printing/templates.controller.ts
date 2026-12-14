/** POS-6: fiş şablonları uçları (panel, POS_MANAGE). Bkz. templates.service.ts. */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { TestTemplateDto, CopyTemplateDto, CreateTemplateDto, PreviewTemplateDto, TemplateListQueryDto, TemplateSchemaQueryDto, TemplateVersionDto, UpdateTemplateDto } from './templates.dto';
import { PosTemplatesService } from './templates.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos/receipt-templates')
export class PosTemplatesController {
  constructor(private readonly templates: PosTemplatesService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: TemplateListQueryDto) {
    return this.templates.list(access, q.businessId);
  }

  /** Tasarımcının blok kataloğu, ortak seçenekler ve örnek veri. */
  @Get('schema')
  @RequirePermission('POS_MANAGE')
  schema(@Query() q: TemplateSchemaQueryDto) {
    return this.templates.schema(q.kind);
  }

  /** Ön izleme: belge + metin çıktı (örnek veriyle ya da şubenin son adisyonuyla). */
  @Post('preview')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  preview(@CurrentAccess() access: Access, @Body() dto: PreviewTemplateDto) {
    return this.templates.preview(access, dto);
  }

  @Post('test')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  test(@CurrentAccess() access: Access, @Body() dto: TestTemplateDto) {
    return this.templates.test(access, dto);
  }

  @Post()
  @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateTemplateDto) {
    return this.templates.create(access, dto);
  }

  @Get(':id')
  @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() access: Access, @Id() id: string) {
    return this.templates.get(access, id);
  }

  @Put(':id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTemplateDto) {
    return this.templates.update(access, id, dto);
  }

  @Delete(':id')
  @RequirePermission('POS_MANAGE')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.templates.remove(access, id);
  }

  @Post(':id/copy')
  @RequirePermission('POS_MANAGE')
  copy(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CopyTemplateDto) {
    return this.templates.copy(access, id, dto);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  activate(@CurrentAccess() access: Access, @Id() id: string) {
    return this.templates.activate(access, id);
  }

  /** Varsayılana dön (yeni sürüm olarak kaydedilir). */
  @Post(':id/reset')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  reset(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TemplateVersionDto) {
    return this.templates.reset(access, id, dto.version);
  }

  @Get(':id/versions')
  @RequirePermission('POS_MANAGE')
  versions(@CurrentAccess() access: Access, @Id() id: string) {
    return this.templates.versions(access, id);
  }

  @Post(':id/versions/:v/restore')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string, @Param('v', ParseIntPipe) v: number, @Body() dto: TemplateVersionDto) {
    return this.templates.restore(access, id, v, dto.version);
  }
}
