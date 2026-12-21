/** Cari kart içe aktarma ucu (k-cihaz). İzin denetimi serviste: INVOICE_CREATE ya da FINANCE_MANAGE. */
import { Body, Controller, HttpCode, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { importParties, PartyImportDto } from './party-import';

@Controller('finance')
export class PartyImportController {
  constructor(private readonly db: PrismaService) {}

  /** Önce `dryRun: true` ile dener; `false` hatasız satırları yazar. */
  @Post('parties/import')
  @HttpCode(200)
  importParties(@CurrentAccess() access: Access, @Body() dto: PartyImportDto) {
    return this.db.run(access, (tx) => importParties(tx, access, dto));
  }
}
