/** Önceden ödenen ürün paketi uçları (docs/sozlesme/urun-paketi.md). Kullanım adisyon komutuyladır: USE_PACKAGE. */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';

import { Access } from '../../access/access';
import { CurrentAccess, Public, RequirePermission } from '../../common/decorators';
import { PosAuthService } from '../pos-auth.service';
import { ArchivePackageDto, GrantListQueryDto, PackageBusinessQueryDto, SavePackageDto, TerminalPackagesQueryDto, UpdateGrantDto } from './packages.dto';
import { ItemPackagesService } from './packages.service';

const Id = () => Param('id', new ParseUUIDPipe());

@Controller('pos/packages')
export class ItemPackagesController {
  constructor(private readonly packages: ItemPackagesService) {}

  @Get()
  @RequirePermission('POS_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: PackageBusinessQueryDto) {
    return this.packages.list(access, q.businessId);
  }

  @Get('grants')
  @RequirePermission('POS_MANAGE')
  grants(@CurrentAccess() access: Access, @Query() q: GrantListQueryDto) {
    return this.packages.grants(access, q);
  }

  @Patch('grants/:id')
  @RequirePermission('POS_MANAGE')
  updateGrant(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateGrantDto) {
    return this.packages.updateGrant(access, id, dto);
  }

  @Post()
  @RequirePermission('POS_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: SavePackageDto) {
    return this.packages.save(access, dto);
  }

  @Put(':id')
  @RequirePermission('POS_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SavePackageDto) {
    return this.packages.save(access, dto, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('POS_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ArchivePackageDto) {
    return this.packages.archive(access, id, dto.archived);
  }
}

@Controller('pos/terminal/packages')
@Public()
export class ItemPackagesTerminalController {
  constructor(private readonly auth: PosAuthService, private readonly packages: ItemPackagesService) {}

  @Get()
  async list(@Headers('authorization') a: string | undefined, @Headers('x-pos-session') s: string | undefined, @Query() q: TerminalPackagesQueryDto) {
    return this.packages.terminal(await this.auth.staff(a, s), q.ticketId);
  }
}
