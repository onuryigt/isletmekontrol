import { requirePosAddon } from '../branch-availability';
import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, type BranchScope } from '../delivery/settings';
import { kioskChoices, readKiosk, writeKiosk } from './kiosk-settings';
import { KioskSettingsDto } from './kiosk-settings.dto';

const Branch = () => Param('branchId', new ParseUUIDPipe());

/** Şubenin kiosk ayarları (hizmet dışı, boşta süresi, numara, kategori sırası, ana sayfa). */
@Controller('pos/delivery/:branchId/kiosk')
@RequirePermission('POS_MANAGE')
export class KioskSettingsController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => {
      const s = await adminScope(tx, access, id);
      await requirePosAddon(tx, s.accountId, s.branchId, 'QR');
      return fn(tx, s);
    });
  }
  @Get()
  read(@CurrentAccess() a: Access, @Branch() id: string) { return this.run(a, id, readKiosk); }
  @Get('choices')
  choices(@CurrentAccess() a: Access, @Branch() id: string) { return this.run(a, id, kioskChoices); }
  @Put()
  write(@CurrentAccess() a: Access, @Branch() id: string, @Body() dto: KioskSettingsDto) { return this.run(a, id, (tx, s) => writeKiosk(tx, s, a, dto)); }
}
