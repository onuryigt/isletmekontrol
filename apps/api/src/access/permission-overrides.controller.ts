import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';

import { CurrentAccess, RequirePermission } from '../common/decorators';
import { Access } from './access';
import { PermissionOverridesService, SetOverrideDto } from './permission-overrides';

const Perm = () => Param('permission');

/** Kişiye özel izin istisnaları (54. aşama). */
@Controller()
export class PermissionOverridesController {
  constructor(private readonly service: PermissionOverridesService) {}

  @RequirePermission('ROLE_VIEW')
  @Get('permission-overrides')
  listAll(@CurrentAccess() access: Access) {
    return this.service.listAll(access);
  }

  @RequirePermission('MEMBER_VIEW')
  @Get('members/:id/permission-overrides')
  forMember(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.forMember(access, id);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Put('members/:id/permission-overrides/:permission')
  set(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Perm() permission: string, @Body() dto: SetOverrideDto) {
    return this.service.set(access, id, permission, dto);
  }

  @RequirePermission('MEMBER_MANAGE')
  @Delete('members/:id/permission-overrides/:permission')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Perm() permission: string) {
    return this.service.remove(access, id, permission);
  }
}
