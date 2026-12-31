import { requirePosAddon } from '../branch-availability';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { fileSlug } from '../../pdf/pdf';
import { adminScope, type BranchScope } from '../delivery/settings';
import { MenuPdfQueryDto, QrSlugDto, QrViewDto } from './menu-admin.dto';
import { archiveView, changeSlug, createView, printedMenu, qrMenuOverview, updateView } from './menu-admin';
import { discardDraft, draftContent, publishDraft, readDraft, saveDraft, undoPublish } from './menu-draft';
import { DraftPreviewDto, PublishDraftDto, SaveDraftDto, UndoPublishDto } from './menu-draft.dto';
import { QrService } from './qr.service';
import { menuToken } from './menu';
import { renderMenuPdf } from './menu-print';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** qr2: özel menü adresi, menü görünümleri ve basılı menü PDF'i. */
@Controller('pos/delivery/:branchId/qr-menu')
@RequirePermission('POS_MANAGE')
export class QrMenuAdminController {
  constructor(private db: PrismaService, private qr: QrService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => {
      const s = await adminScope(tx, access, id);
      await requirePosAddon(tx, s.accountId, s.branchId, 'QR');
      return fn(tx, s);
    }, { timeoutMs: 30000 });
  }
  @Get()
  overview(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, qrMenuOverview); }
  /** Taslak, yayındaki içerik ve yayın geçmişi (docs/sozlesme/qr-menu-taslagi.md). */
  @Get('draft')
  draft(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, readDraft); }
  @Put('draft')
  saveDraft(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: SaveDraftDto) { return this.run(a, id, (tx, s) => saveDraft(tx, s, a, dto)); }
  @Delete('draft')
  discardDraft(@CurrentAccess() a: Access, @Id('branchId') id: string) { return this.run(a, id, (tx, s) => discardDraft(tx, s, a)); }
  /** Misafir menüsünün taslakla görüneceği hâli; sipariş anahtarı taşımaz. */
  @Get('draft/preview')
  async preview(@CurrentAccess() a: Access, @Id('branchId') id: string, @Query() q: DraftPreviewDto) {
    const { content, accountId, branchId } = await this.run(a, id, async (tx, s) => ({ ...s, content: await draftContent(tx, s) }));
    return this.qr.menu(menuToken({ accountId, branchId, tableId: null }), undefined, q.view, q.channel === 'APP' && 'PICKUP', content);
  }
  @Post('draft/publish')
  @HttpCode(200)
  publish(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: PublishDraftDto) { return this.run(a, id, (tx, s) => publishDraft(tx, s, a, dto)); }
  @Post('draft/undo')
  @HttpCode(200)
  undo(@CurrentAccess() a: Access, @Id('branchId') id: string, @Body() dto: UndoPublishDto) { return this.run(a, id, (tx, s) => undoPublish(tx, s, a, dto)); }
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
