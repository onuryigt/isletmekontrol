import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { fileSlug } from '../../pdf/pdf';
import { adminScope, type BranchScope } from '../delivery/settings';
import { MenuPdfQueryDto, QrSlugDto, QrViewDto } from './menu-admin.dto';
import { archiveView, changeSlug, createView, printedMenu, qrMenuOverview, updateView } from './menu-admin';
import { renderMenuPdf } from './menu-print';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** qr2: özel menü adresi, menü görünümleri ve basılı menü PDF'i. */
@Controller('pos/delivery/:branchId/qr-menu')
@RequirePermission('POS_MANAGE')
export class QrMenuAdminController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)), { timeoutMs: 30000 });
  }
  @Get()
  overview(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, qrMenuOverview); }
  @Post('slug')
  @HttpCode(200)
  slug(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: QrSlugDto) {
    return this.run(a, id, (tx, s) => changeSlug(tx, s, a, dto.viewId ?? null, dto.slug ?? null));
  }
  @Post('views')
  create(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: QrViewDto) { return this.run(a, id, (tx, s) => createView(tx, s, a, dto)); }
  @Post('views/:id')
  @HttpCode(200)
  update(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string, @Body() dto: QrViewDto) {
    return this.run(a, branch, (tx, s) => updateView(tx, s, a, id, dto));
  }
  @Post('views/:id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() a: Access, @Id('branchId') branch: string, @Id() id: string) { return this.run(a, branch, (tx, s) => archiveView(tx, s, a, id)); }
  @Get('pdf')
  async pdf(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query() q: MenuPdfQueryDto) {
    const on = (v?: string) => v === '1';
    const menu = await this.run(a, id, async (tx, s) => {
      const data = await printedMenu(tx, s, { lang: q.lang ?? 'tr', description: on(q.description), allergens: on(q.allergens), calories: on(q.calories), qr: on(q.qr), viewId: q.view });
      await audit(tx, a, { action: 'pos.qr_menu_printed', entityType: 'Branch', entityId: s.branchId, meta: { lang: data.lang, viewId: q.view ?? null } });
      return data;
    });
    const name = 'menu-' + (fileSlug(menu.subtitle || menu.title) || 'qr') + '-' + menu.lang + '.pdf';
    return new StreamableFile(await renderMenuPdf(menu), { type: 'application/pdf', disposition: `attachment; filename="${name}"` });
  }
}
