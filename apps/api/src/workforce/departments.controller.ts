import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CreateDepartmentDto, DepartmentListQueryDto, UpdateDepartmentDto } from './departments.dto';
import { DepartmentsService } from './departments.service';

/** Bölümler. Çalışan kendi seçeneklerini `GET /attendance/me` ile alır. */
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly service: DepartmentsService) {}

  /** Kapsam dışındaki işletme için boş liste döner. */
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: DepartmentListQueryDto) {
    return this.service.list(access, q.businessId, q.archived === 'true');
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateDepartmentDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDepartmentDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archive(access, id, true);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.archive(access, id, false);
  }
}
