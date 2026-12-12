import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { IsBoolean } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { isModuleKey } from './modules';
import { ModulesService } from './modules.service';

export class SetModuleDto {
  @IsBoolean({ message: 'enabled true ya da false olmalı.' })
  enabled!: boolean;
}

/**
 * Ayarlar > Modüller. Listeyi hesabın her üyesi görür (menüler buna göre
 * çizilir); açıp kapatmak hesap ayarlarını yönetme iznini ister.
 */
@Controller('modules')
export class ModulesController {
  constructor(private readonly modules: ModulesService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.modules.list(access);
  }

  @Put(':key')
  @RequirePermission('ACCOUNT_MANAGE')
  set(@CurrentAccess() access: Access, @Param('key') key: string, @Body() dto: SetModuleDto) {
    if (!isModuleKey(key)) throw new NotFoundException('Böyle bir modül yok.');
    return this.modules.set(access, key, dto.enabled);
  }
}
