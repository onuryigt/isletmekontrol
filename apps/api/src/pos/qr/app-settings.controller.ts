import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, type BranchScope } from '../delivery/settings';
import { readApp, writeApp } from './app-settings';
import { AppSettingsDto } from './app-settings.dto';

const Branch = () => Param('branchId', new ParseUUIDPipe());

/** Üye uygulamasındaki menünün şube ayarı (gel-al anahtarı, görsel, fiyat kaynağı). */
@Controller('pos/delivery/:branchId/app')
@RequirePermission('POS_MANAGE')
export class AppSettingsController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)));
  }
  @Get()
  read(@CurrentAccess() a: Access, @Branch() id: string) { return this.run(a, id, readApp); }
  @Put()
  write(@CurrentAccess() a: Access, @Branch() id: string, @Body() dto: AppSettingsDto) { return this.run(a, id, (tx, s) => writeApp(tx, s, a, dto)); }
}
