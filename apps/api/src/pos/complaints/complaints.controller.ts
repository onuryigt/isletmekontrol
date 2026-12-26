import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { FinanceDocumentUploadInterceptor } from '../../finance/finance-document-upload.interceptor';
import { MobileAppService } from '../../mobile-app/mobile-app.service';
import { notifySuggestionReply } from '../../mobile-app/mobile-suggestions.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { adminScope, BranchScope } from '../delivery/settings';
import { actOnComplaint, complaintDetail, complaintStaff, createComplaint, fromFeedback, listComplaints } from './complaints';
import { ComplaintActionDto, ComplaintCreateDto, ComplaintSettingsDto, ComplaintTemplateDto, ComplaintTemplatePatchDto } from './complaints.dto';
import { addAttachment, attachmentFile, attachmentStorage, removeAttachment, type UploadedAttachment } from './complaint-attachments';
import { createTemplate, deleteTemplate, escalateDue, escalatedAcrossBranches, listTemplates, type Notifier, readSettings, saveSettings, updateTemplate } from './complaint-extras';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos/complaints/:branchId')
@RequirePermission('POS_MANAGE')
export class PosComplaintsController {
  constructor(private db: PrismaService, private notifications: NotificationsService, private app: MobileAppService) { }
  private notify: Notifier = (tx, accountId, n) => this.notifications.notify(tx, accountId, n);
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)));
  }
  /** Okuma anında süre aşımı değerlendirilir: zamanlayıcı gecikse de liste doğru görünür. */
  private fresh<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.run(access, id, async (tx, s) => { await escalateDue(tx, s.accountId, new Date(), this.notify, s.branchId); return fn(tx, s); });
  }
  @Get()
  list(@CurrentAccess() a: Access, @Id('branchId') b: string, @Query('tab') tab?: string, @Query('q') q?: string) {
    return this.fresh(a, b, (tx, s) => listComplaints(tx, s, tab, q ?? ''));
  }
  @Get('staff')
  staff(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.run(a, b, complaintStaff); }

  // --- Ayarlar ---
  @Get('settings')
  settings(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.run(a, b, readSettings); }
  @Put('settings')
  saveSettings(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: ComplaintSettingsDto) {
    return this.run(a, b, (tx, s) => saveSettings(tx, s, a, dto));
  }

  // --- Yanıt şablonları ---
  @Get('templates')
  templates(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.run(a, b, (tx, s) => listTemplates(tx, s, a)); }
  @Post('templates')
  addTemplate(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: ComplaintTemplateDto) {
    return this.run(a, b, (tx, s) => createTemplate(tx, s, a, dto));
  }
  @Patch('templates/:id')
  editTemplate(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: ComplaintTemplatePatchDto) {
    return this.run(a, b, (tx, s) => updateTemplate(tx, s, a, id, dto));
  }
  @Delete('templates/:id')
  removeTemplate(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) {
    return this.run(a, b, (tx, s) => deleteTemplate(tx, s, a, id));
  }

  @Get(':id')
  detail(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.fresh(a, b, (tx, s) => complaintDetail(tx, s, id)); }
  @Post()
  create(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: ComplaintCreateDto) {
    return this.run(a, b, (tx, s) => createComplaint(tx, s, a, dto));
  }
  @Post('from-feedback/:id')
  convert(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) {
    return this.run(a, b, (tx, s) => fromFeedback(tx, s, id, a));
  }
  @Post(':id/action')
  async act(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: ComplaintActionDto) {
    const detail = await this.run(a, b, (tx, s) => actOnComplaint(tx, s, a, id, dto));
    if (dto.action !== 'REPLY' || dto.channel !== 'APP') return detail;
    return { ...detail, notified: await notifySuggestionReply(this.db, this.app, a.accountId, id, dto.note!.trim()) };
  }

  // --- Ekler (fotoğraf ya da PDF; multipart, alan adı `file`) ---
  @Post(':id/attachments')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  async attach(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @UploadedFile() file: UploadedAttachment | undefined) {
    let key: string | null = null;
    try {
      return await this.run(a, b, async (tx, s) => {
        await addAttachment(tx, s, a, id, file, k => { key = k; });
        return complaintDetail(tx, s, id);
      });
    } catch (e) {
      // İşlem geri alındıysa diske yazılmış dosya da silinir.
      if (key) await attachmentStorage.remove([key]);
      throw e;
    }
  }
  @Get(':id/attachments/:attachmentId')
  async attachment(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Id('attachmentId') att: string, @Res() res: Response) {
    const file = await this.run(a, b, (tx, s) => attachmentFile(tx, s, id, att));
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="sikayet-eki.${file.ext}"`);
    res.end(file.data);
  }
  @Delete(':id/attachments/:attachmentId')
  async detach(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Id('attachmentId') att: string) {
    let key = '';
    const detail = await this.run(a, b, async (tx, s) => { key = await removeAttachment(tx, s, a, id, att); return complaintDetail(tx, s, id); });
    await attachmentStorage.remove([key]);
    return detail;
  }
}

/** Devredilen şikâyetler: kişinin yönetebildiği bütün şubeler (genel merkez görünümü). */
@Controller('pos/complaints-escalated')
@RequirePermission('POS_MANAGE')
export class PosEscalatedComplaintsController {
  constructor(private db: PrismaService, private notifications: NotificationsService) { }
  @Get()
  list(@CurrentAccess() a: Access) {
    return this.db.run(a, tx => escalatedAcrossBranches(tx, a, new Date(), (t, acc, n) => this.notifications.notify(t, acc, n)));
  }
}
