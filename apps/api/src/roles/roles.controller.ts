import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CreateRoleDto, UpdateRoleDto } from './dto';
import { RolesService } from './roles.service';

@Controller()
export class RolesController {
  constructor(private readonly service: RolesService) {}

  @RequirePermission('ROLE_VIEW')
  @Get('permissions')
  catalog() {
    return this.service.catalog();
  }

  @RequirePermission('ROLE_VIEW')
  @Get('roles')
  list(@CurrentAccess() access: Access) {
    return this.service.list(access);
  }

  @RequirePermission('ROLE_MANAGE')
  @Post('roles')
  create(@CurrentAccess() access: Access, @Body() dto: CreateRoleDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('ROLE_MANAGE')
  @Patch('roles/:id')
  update(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('ROLE_MANAGE')
  @Delete('roles/:id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(access, id);
  }
}
