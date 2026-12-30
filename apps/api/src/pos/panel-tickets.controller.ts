/**
 * POS-5: panelden adisyon düzeltme ve satış ekranı ödeme raporları
 * (`/pos-admin/...`, JWT). POS modülü kapalıyken 403 MODULE_DISABLED.
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Max, Matches, Min, ValidateIf, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { requestLanguage } from '../i18n/language';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PosPanelTicketsService } from './panel-tickets.service';
import { ApprovalPinDto } from './pos.dto';
import { PDF_MIME } from '../pdf/pdf';
import { PAYMENT_REPORTS, PosPaymentReportsService, REVIEW_STATUSES, ReviewStatus } from './payment-reports.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (_: unknown, v: unknown) => v !== null;
const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PanelPaymentDto {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci ödeme yazılmaz (docs/pos-8.md "Panelden ödemenin tekrarı"). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
  @IsUUID() paymentMethodId!: string;
  /** Kuruş; verilmezse kalanın tamamı. Kalandan büyükse 422 PAYMENT_EXCEEDS_REMAINING. */
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) amount?: number;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 140) note?: string | null;
}

export class PanelReasonDto {
  @Transform(trim) @IsString() @Length(1, 80) reason!: string;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) reasonNote?: string | null;
}

/** Onay verilirken ekranda duran adisyon sürümü; tutmazsa 409 TICKET_VERSION döner, hiçbir şey yazılmaz. */
export class PanelRestorePaymentDto {
  @IsOptional() @IsInt() @Min(0) expectedVersion?: number;
}

/** Alınmış ödemeyi silmek ya da iade etmek onay isterse başka yetkili PIN'iyle onaylar. */
export class PanelVoidPaymentDto extends PanelReasonDto {
  @IsOptional() @IsInt() @Min(0) expectedVersion?: number;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

/** Kapanmış adisyonun iptali: ekranda duran sürüm zorunlu. */
export class PanelCancelDto extends PanelReasonDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

export class PanelRemoveLineDto extends PanelReasonDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) quantity?: number;
}

/** Satılmış kalemin ürününü değiştirme: önizleme. */
export class PanelChangePickDto {
  @IsUUID() menuItemId!: string;
  /** Kalemin eski tutarını koru (fiyat farkı yazılmaz). */
  @IsOptional() @IsBoolean() keepPrice?: boolean;
}

/** Satılmış kalemin ürününü değiştirme: uygulama (gerekçe zorunlu). */
export class PanelChangeProductDto extends PanelReasonDto {
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsBoolean() keepPrice?: boolean;
}

export class PanelProductSearchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(0, 60) q?: string;
}

/** Tutar hatalı adisyon işareti. */
export class MismatchReviewDto {
  @IsIn(REVIEW_STATUSES as unknown as string[]) status!: ReviewStatus;
  @IsOptional() @Transform(trim) @IsString() @Length(0, 500) note?: string;
}

export class PaymentReportQueryDto {
  @IsOptional() @IsUUID() businessId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) offset?: number;
  @IsOptional() @IsString() @Length(1, 120) status?: string;
  @IsOptional() @IsUUID() methodId?: string;
  @IsOptional() @IsString() @Length(1, 20) kind?: string;
  @IsOptional() @IsString() @Length(1, 80) bank?: string;
  @IsOptional() @IsString() @Length(1, 20) source?: string;
  @IsOptional() @IsString() @Length(1, 40) provider?: string;
  @IsOptional() @IsIn(['include', 'exclude', 'only']) deleted?: 'include' | 'exclude' | 'only';
  @IsOptional() @IsString() @Length(1, 60) q?: string;
  @IsOptional() @IsIn(['json', 'csv', 'xlsx', 'pdf']) format?: 'json' | 'csv' | 'xlsx' | 'pdf';
  /** POS-10b: çevrimdışı alınan ödemeler. */
  @IsOptional() @IsIn(['include', 'exclude', 'only']) offline?: 'include' | 'exclude' | 'only';
  /** POS-10b: kart "sonra eşle" durumu. */
  @IsOptional() @IsIn(['UNMATCHED', 'MATCHED', 'NOT_FOUND']) match?: string;
  /** Tutar hatalı: fazla ya da eksik ödenmiş. */
  @IsOptional() @IsIn(['over', 'under']) side?: 'over' | 'under';
  /** Tutar hatalı: yok sayılacak fark (kuruş, en çok 100 TL). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000) tolerance?: number;
  /** Tutar hatalı: open (işaretsiz), marked (işaretli), all. */
  @IsOptional() @IsIn(['open', 'marked', 'all']) review?: 'open' | 'marked' | 'all';
  /** Satılan ürünler: evet/hayır süzgeçleri. */
  @IsOptional() @IsIn(['yes', 'no']) treat?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) voided?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) waste?: 'yes' | 'no';
  @IsOptional() @IsIn(['yes', 'no']) discounted?: 'yes' | 'no';
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) staff?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 120) removedBy?: string;
}

/** POS-10b: "sonra eşle" kart ödemesinin eşlenmesi (cihaz gün sonu raporuyla karşılaştırıldı). */
export class PanelMatchDto {
  @IsIn(['MATCHED', 'NOT_FOUND']) result!: 'MATCHED' | 'NOT_FOUND';
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @Matches(/^\d{4}$/, { message: 'Kartın son 4 hanesi 4 rakam olmalı.' }) cardLast4?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(1, 40) authCode?: string | null;
  @IsOptional() @ValidateIf(nullable) @Transform(trim) @IsString() @Length(0, 200) note?: string | null;
}

@Controller('pos-admin')
export class PosPanelTicketsController {
  constructor(
    private readonly panel: PosPanelTicketsService,
    private readonly reports: PosPaymentReportsService,
    private readonly audit: AuditService,
  ) {}

  // ---- adisyon detayı ----

  @Get('tickets/by-sale/:saleId')
  @RequirePermission('SALES_VIEW')
  bySale(@CurrentAccess() access: Access, @Id('saleId') saleId: string) {
    return this.panel.bySale(access, saleId);
  }

  @Get('tickets/:id')
  @RequirePermission('SALES_VIEW')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.panel.detail(access, id);
  }

  @Post('tickets/:id/payments')
  @HttpCode(200)
  @RequirePermission('POS_TAKE_PAYMENT')
  addPayment(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PanelPaymentDto) {
    return this.panel.addPayment(access, id, dto);
  }

  @Post('tickets/:id/payments/:paymentId/match')
  @HttpCode(200)
  @RequirePermission('POS_PAYMENT_EDIT')
  matchPayment(@CurrentAccess() access: Access, @Id() id: string, @Id('paymentId') paymentId: string, @Body() dto: PanelMatchDto) {
    return this.panel.matchPayment(access, id, paymentId, dto);
  }

  @Post('tickets/:id/payments/:paymentId/void')
  @HttpCode(200)
  @RequirePermission('POS_PAYMENT_VOID')
  voidPayment(@CurrentAccess() access: Access, @Id() id: string, @Id('paymentId') paymentId: string, @Body() dto: PanelVoidPaymentDto) {
    return this.panel.voidPayment(access, id, paymentId, dto);
  }

  @Post('tickets/:id/payments/:paymentId/restore')
  @HttpCode(200)
  @RequirePermission('POS_PAYMENT_VOID')
  restorePayment(@CurrentAccess() access: Access, @Id() id: string, @Id('paymentId') paymentId: string, @Body() dto: PanelRestorePaymentDto) {
    return this.panel.restorePayment(access, id, paymentId, dto.expectedVersion);
  }

  @Post('tickets/:id/payments/:paymentId/return')
  @HttpCode(200)
  @RequirePermission('POS_REFUND')
  returnPayment(@CurrentAccess() access: Access, @Id() id: string, @Id('paymentId') paymentId: string, @Body() dto: PanelVoidPaymentDto) {
    return this.panel.returnPayment(access, id, paymentId, dto);
  }

  @Post('tickets/:id/lines/:lineId/remove')
  @HttpCode(200)
  @RequirePermission('POS_VOID')
  removeLine(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string, @Body() dto: PanelRemoveLineDto) {
    return this.panel.removeLine(access, id, lineId, dto);
  }

  @Post('tickets/:id/lines/:lineId/restore')
  @HttpCode(200)
  @RequirePermission('POS_VOID')
  restoreLine(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string) {
    return this.panel.restoreLine(access, id, lineId);
  }

  @Get('tickets/:id/lines/:lineId/products')
  @RequirePermission('POS_VOID')
  productCandidates(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string, @Query() q: PanelProductSearchDto) {
    return this.panel.productCandidates(access, id, lineId, q.q);
  }

  @Post('tickets/:id/lines/:lineId/change-product/preview')
  @HttpCode(200)
  @RequirePermission('POS_VOID')
  previewChangeProduct(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string, @Body() dto: PanelChangePickDto) {
    return this.panel.previewChangeProduct(access, id, lineId, dto);
  }

  @Post('tickets/:id/lines/:lineId/change-product')
  @HttpCode(200)
  @RequirePermission('POS_VOID')
  changeProduct(@CurrentAccess() access: Access, @Id() id: string, @Id('lineId') lineId: string, @Body() dto: PanelChangeProductDto) {
    return this.panel.changeProduct(access, id, lineId, dto);
  }

  @Post('tickets/:id/close')
  @HttpCode(200)
  @RequirePermission('POS_TAKE_PAYMENT')
  close(@CurrentAccess() access: Access, @Id() id: string) {
    return this.panel.close(access, id);
  }

  @Post('tickets/:id/reopen')
  @HttpCode(200)
  @RequirePermission('POS_REOPEN')
  reopen(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PanelReasonDto) {
    return this.panel.reopen(access, id, dto);
  }

  @Post('tickets/:id/cancel')
  @HttpCode(200)
  @RequirePermission('POS_TICKET_CANCEL')
  cancel(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PanelCancelDto) {
    return this.panel.cancel(access, id, dto);
  }

  // ---- ödeme raporları ----

  @Post('reports/mismatch-count/:ticketId/review')
  @HttpCode(200)
  @RequirePermission('SALES_VIEW')
  markMismatch(@CurrentAccess() access: Access, @Id('ticketId') ticketId: string, @Body() dto: MismatchReviewDto) {
    return this.reports.markMismatch(access, ticketId, dto);
  }

  @Delete('reports/mismatch-count/:ticketId/review')
  @RequirePermission('SALES_VIEW')
  clearMismatchMark(@CurrentAccess() access: Access, @Id('ticketId') ticketId: string) {
    return this.reports.clearMismatchMark(access, ticketId);
  }

  @Get('reports/:report')
  @RequirePermission('SALES_VIEW')
  async report(@CurrentAccess() access: Access, @Param('report') report: string, @Query() q: PaymentReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const { format, ...rest } = q;
    if (format === 'pdf') {
      const pdf = await this.reports.exportPdf(access, report, rest, await requestLanguage());
      await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: `pos-${report}`, meta: pdf.meta });
      res.setHeader('Content-Type', PDF_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      return new StreamableFile(pdf.body, { type: PDF_MIME, length: pdf.body.length });
    }
    if (format !== 'csv' && format !== 'xlsx') return this.reports.run(access, report, rest);
    if (!(PAYMENT_REPORTS as string[]).includes(report)) return this.reports.run(access, report, rest);
    const file = await this.reports.exportCsv(access, report, rest, format, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: `pos-${report}`, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return Buffer.isBuffer(file.body) ? new StreamableFile(file.body, { type: file.mime, length: file.body.length }) : file.body;
  }
}
