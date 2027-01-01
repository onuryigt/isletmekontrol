import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { requestLanguage } from '../i18n/language';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { FinanceDocumentUploadInterceptor } from '../finance/finance-document-upload.interceptor';
import { PDF_MIME } from '../pdf/pdf';
import { hrReportFilename, hrReportPdf } from './hr-report-pdf';
import { HrReportService } from './hr-report.service';
import { estimatePersonFilename, estimatePersonPdf, estimateSummaryFilename, estimateSummaryPdf } from './pay-estimate-pdf';
import { PayEstimatesService } from './pay-estimates.service';
import {
  AccruePayEstimateDto,
  AdvanceBasisQueryDto,
  CreateStaffPaymentDto,
  HrReportQueryDto,
  PayEstimateQueryDto,
  StaffBalanceQueryDto,
  StaffPaymentListQueryDto,
  UpdateStaffPaymentDto,
} from './staff-payments.dto';
import { StaffExportFile, StaffPaymentsService, UploadedDocument } from './staff-payments.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

async function recordExport(auditLog: AuditService, access: Access, entityId: string, meta: Record<string, unknown>) {
  await auditLog.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId, meta });
}

function sendFile(res: Response, file: StaffExportFile) {
  res.setHeader('Cache-Control', 'no-store');
  if (typeof file.body === 'string') {
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return file.body;
  }
  return new StreamableFile(file.body, { type: file.mime, disposition: `attachment; filename="${file.filename}"`, length: file.body.length });
}

/**
 * Personel ödemeleri (46. aşama): hak ediş ve ödeme defteri, kişi
 * bakiyeleri, belgeler. Tutarlar kuruştur. Görmek PAYROLL_VIEW, yazmak
 * PAYROLL_MANAGE; kişi kapsamı serviste denetlenir.
 */
@Controller('staff-payments')
export class StaffPaymentsController {
  constructor(
    private readonly payments: StaffPaymentsService,
    private readonly auditLog: AuditService,
  ) {}

  /** Liste. `format`: json (varsayılan), csv, xlsx. */
  @Get()
  @RequirePermission('PAYROLL_VIEW')
  async list(@CurrentAccess() access: Access, @Query() q: StaffPaymentListQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.payments.list(access, q);
    if (!q.format || q.format === 'json') return r;
    const file = this.payments.exportFile(r, q.format, q, await requestLanguage());
    await recordExport(this.auditLog, access, `staff-payments:${q.format}`, file.meta);
    return sendFile(res, file);
  }

  @Get('balances')
  @RequirePermission('PAYROLL_VIEW')
  balances(@CurrentAccess() access: Access, @Query() q: StaffBalanceQueryDto) {
    return this.payments.balances(access, q);
  }

  /** k5-finans A13: havale ödemesinde seçilebilecek banka hesapları. */
  @Get('bank-accounts')
  @RequirePermission('PAYROLL_VIEW')
  bankAccounts(@CurrentAccess() access: Access) {
    return this.payments.bankAccounts(access);
  }

  @Get('people/:membershipId')
  @RequirePermission('PAYROLL_VIEW')
  person(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.payments.personSummary(access, membershipId);
  }

  @Post()
  @RequirePermission('PAYROLL_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateStaffPaymentDto) {
    return this.payments.create(access, dto);
  }

  // --- Belgeler (dekont, makbuz; multipart, alan adı `file`) ---

  @Get('documents/:id')
  @RequirePermission('PAYROLL_VIEW')
  async document(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const file = await this.payments.documentFile(access, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }

  @Delete('documents/:id')
  @HttpCode(204)
  @RequirePermission('PAYROLL_MANAGE')
  async removeDocument(@CurrentAccess() access: Access, @Id() id: string) {
    await this.payments.removeDocument(access, id);
  }

  @Post(':id/documents')
  @RequirePermission('PAYROLL_MANAGE')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  addDocument(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedDocument | undefined) {
    return this.payments.addDocument(access, id, file);
  }

  @Patch(':id')
  @RequirePermission('PAYROLL_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateStaffPaymentDto) {
    return this.payments.update(access, id, dto);
  }

  /** Geri alınabilir silme: kayıt "Silinenler"e geçer. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('PAYROLL_MANAGE')
  async remove(@CurrentAccess() access: Access, @Id() id: string) {
    await this.payments.remove(access, id);
  }

  @Post(':id/restore')
  @RequirePermission('PAYROLL_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.payments.restore(access, id);
  }
}

/**
 * Tahmini maaş (46. aşama). Resmi bordro değildir. `format`: json
 * (varsayılan), csv, xlsx, pdf; kişi dökümü json ya da pdf.
 */
@Controller('pay-estimates')
export class PayEstimatesController {
  constructor(
    private readonly estimates: PayEstimatesService,
    private readonly auditLog: AuditService,
  ) {}

  @Get()
  @RequirePermission('PAYROLL_VIEW')
  async summary(@CurrentAccess() access: Access, @Query() q: PayEstimateQueryDto, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    const r = await this.estimates.summary(access, q, now);
    if (!q.format || q.format === 'json') return r;
    const meta = { from: r.from, to: r.to, businessId: r.business.id, branchId: q.branchId ?? null, overtimeMode: r.overtimeMode, format: q.format };
    if (q.format === 'pdf') {
      const body = await estimateSummaryPdf(r, now);
      await recordExport(this.auditLog, access, 'pay-estimates:pdf', meta);
      return sendFile(res, { filename: estimateSummaryFilename(r), mime: PDF_MIME, body, meta });
    }
    const file = this.estimates.exportFile(r, q.format, await requestLanguage());
    await recordExport(this.auditLog, access, `pay-estimates:${q.format}`, meta);
    return sendFile(res, file);
  }

  @Get(':membershipId')
  @RequirePermission('PAYROLL_VIEW')
  async person(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Query() q: PayEstimateQueryDto, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    const r = await this.estimates.person(access, membershipId, q, now);
    if (!q.format || q.format === 'json') return r;
    const meta = { from: r.from, to: r.to, businessId: r.business.id, membershipId, overtimeMode: r.overtimeMode, format: 'pdf' };
    const body = await estimatePersonPdf(r, now);
    await recordExport(this.auditLog, access, 'pay-estimate-person:pdf', meta);
    return sendFile(res, { filename: estimatePersonFilename(r), mime: PDF_MIME, body, meta });
  }

  /** Avans yazılırken: kişinin o güne kadar tahmini hak ettiği, aldığı ve kalanı. */
  @Get(':membershipId/advance')
  @RequirePermission('PAYROLL_VIEW')
  advance(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string, @Query() q: AdvanceBasisQueryDto) {
    return this.estimates.advance(access, membershipId, q);
  }

  /** Tahmini maaşı seçilen kişilere hak ediş olarak yazar (aynı dönem ikinci kez yazılmaz). */
  @Post('accrue')
  @RequirePermission('PAYROLL_MANAGE')
  accrue(@CurrentAccess() access: Access, @Body() dto: AccruePayEstimateDto) {
    return this.estimates.accrue(access, dto);
  }
}

/** İK raporu (46. aşama). REPORT_VIEW; ücret bölümü yalnızca PAYROLL_VIEW ile. */
@Controller('reports/hr')
export class HrReportController {
  constructor(
    private readonly hr: HrReportService,
    private readonly auditLog: AuditService,
  ) {}

  @Get()
  @RequirePermission('REPORT_VIEW')
  async report(@CurrentAccess() access: Access, @Query() q: HrReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const now = new Date();
    const r = await this.hr.report(access, q, now);
    if (q.format !== 'pdf') return r;
    const meta = { from: r.from, to: r.to, businessId: r.business.id, branchId: q.branchId ?? null, membershipId: q.membershipId ?? null, format: 'pdf', pay: !!r.pay };
    const body = await hrReportPdf(r, now);
    await recordExport(this.auditLog, access, 'hr:pdf', meta);
    return sendFile(res, { filename: hrReportFilename(r), mime: PDF_MIME, body, meta });
  }
}

export const STAFF_PAYMENT_CONTROLLERS = [StaffPaymentsController, PayEstimatesController, HrReportController];
