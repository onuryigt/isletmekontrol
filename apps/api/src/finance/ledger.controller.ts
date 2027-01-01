import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { InvoiceReturnsService } from './invoice-returns.service';
import { InvoicesService } from './invoices.service';
import { PDF_MIME } from '../pdf/pdf';
import { LedgerFile } from './ledger-common';
import { LedgerReportsService } from './ledger-reports.service';
import { LedgerSetupService } from './ledger-setup.service';
import {
  AllocationsDto,
  CreateInvoiceDto,
  CreatePartyDto,
  CreateReturnDto,
  CreateTagDto,
  CreateVatGroupDto,
  InvoiceLineQueryDto,
  InvoiceListQueryDto,
  LedgerBusinessQueryDto,
  LinkReturnDto,
  MoveBranchDto,
  OpenInvoicesQueryDto,
  PartyListQueryDto,
  PriceHintQueryDto,
  ReasonDto,
  PartyProductsQueryDto,
  StatementQueryDto,
  SummaryQueryDto,
  ExpectedInvoiceDto,
  UpdateInvoiceDto,
  UpdatePartyDto,
  UpdateTagDto,
  UpdateVatGroupDto,
  VatReportQueryDto,
  ApproveInvoiceDto,
} from './ledger.dto';
import { MissingInvoicesService } from './missing-invoices.service';
import { PartiesService } from './parties.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Cari hesaplar ve faturalar (48. aşama, FINANCE modülü). Tutarlar kuruştur.
 *
 * Tek izin isteyen uçlarda izin burada yazılıdır. Birkaç izinden birinin
 * yettiği uçlarda denetim serviste yapılır; modül kapalıysa orada da 403
 * MODULE_DISABLED döner.
 */
@Controller('finance')
export class LedgerController {
  constructor(
    private readonly setup: LedgerSetupService,
    private readonly parties: PartiesService,
    private readonly invoices: InvoicesService,
    private readonly reports: LedgerReportsService,
    private readonly audit: AuditService,
    private readonly returns: InvoiceReturnsService,
    private readonly missing: MissingInvoicesService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: LedgerFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (file.truncated) res.setHeader('X-Truncated', 'true');
    res.end(file.body);
  }

  @Get('ledger/meta')
  meta() {
    return this.setup.meta();
  }

  @Get('ledger/scope')
  scope(@CurrentAccess() access: Access) {
    return this.setup.scope(access);
  }

  // --- Cari kartlar ---

  @Get('parties')
  listParties(@CurrentAccess() access: Access, @Query() q: PartyListQueryDto) {
    return this.parties.list(access, q);
  }

  /** Açık faturası kendi ödeme alışkanlığını aşan müşteriler. */
  @Get('parties/late-payers')
  latePayers(@CurrentAccess() access: Access, @Query() q: LedgerBusinessQueryDto) {
    return this.parties.latePayers(access, q);
  }

  @Get('parties/export')
  async exportParties(@CurrentAccess() access: Access, @Query() q: PartyListQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-parties', await this.parties.export(access, q, await requestLanguage()));
  }

  @Post('parties')
  createParty(@CurrentAccess() access: Access, @Body() dto: CreatePartyDto) {
    return this.parties.create(access, dto);
  }

  @Get('parties/:id')
  party(@CurrentAccess() access: Access, @Id() id: string) {
    return this.parties.detail(access, id);
  }

  @Patch('parties/:id')
  updateParty(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePartyDto) {
    return this.parties.update(access, id, dto);
  }

  @Post('parties/:id/archive')
  @HttpCode(200)
  archiveParty(@CurrentAccess() access: Access, @Id() id: string) {
    return this.parties.setArchived(access, id, true);
  }

  @Post('parties/:id/restore')
  @HttpCode(200)
  restoreParty(@CurrentAccess() access: Access, @Id() id: string) {
    return this.parties.setArchived(access, id, false);
  }

  @Get('parties/:id/statement')
  statement(@CurrentAccess() access: Access, @Id() id: string, @Query() q: StatementQueryDto) {
    return this.parties.statement(access, id, q);
  }

  @Get('parties/:id/statement/export')
  async exportStatement(@CurrentAccess() access: Access, @Id() id: string, @Query() q: StatementQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-statement', await this.parties.statementExport(access, id, q, await requestLanguage()));
  }

  @Get('parties/:id/pos-products')
  posProducts(@CurrentAccess() access: Access, @Id() id: string, @Query() q: PartyProductsQueryDto) {
    return this.parties.products(access, id, q);
  }

  @Get('parties/:id/pos-products/dropped')
  droppedProducts(@CurrentAccess() access: Access, @Id() id: string) {
    return this.parties.droppedProducts(access, id);
  }

  @Get('parties/:id/pos-products/export')
  async exportPosProducts(@CurrentAccess() access: Access, @Id() id: string, @Query() q: PartyProductsQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-pos-products', await this.parties.productsExport(access, id, q, await requestLanguage()));
  }

  // --- Etiketler ---

  @Get('tags')
  tags(@CurrentAccess() access: Access, @Query() q: LedgerBusinessQueryDto) {
    return this.setup.tags(access, q);
  }

  @Post('tags')
  @RequirePermission('FINANCE_MANAGE')
  createTag(@CurrentAccess() access: Access, @Body() dto: CreateTagDto) {
    return this.setup.createTag(access, dto);
  }

  @Patch('tags/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateTag(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTagDto) {
    return this.setup.updateTag(access, id, dto);
  }

  @Post('tags/:id/archive')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  archiveTag(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setTagArchived(access, id, true);
  }

  @Post('tags/:id/restore')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  restoreTag(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setTagArchived(access, id, false);
  }

  // --- Ürün KDV grupları ---

  @Get('vat-groups')
  vatGroups(@CurrentAccess() access: Access, @Query() q: LedgerBusinessQueryDto) {
    return this.setup.vatGroups(access, q);
  }

  @Post('vat-groups')
  @RequirePermission('FINANCE_MANAGE')
  createVatGroup(@CurrentAccess() access: Access, @Body() dto: CreateVatGroupDto) {
    return this.setup.createVatGroup(access, dto);
  }

  @Patch('vat-groups/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateVatGroup(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateVatGroupDto) {
    return this.setup.updateVatGroup(access, id, dto);
  }

  @Post('vat-groups/:id/archive')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  archiveVatGroup(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setVatGroupArchived(access, id, true);
  }

  @Post('vat-groups/:id/restore')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  restoreVatGroup(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setVatGroupArchived(access, id, false);
  }

  // --- Faturalar ---

  @Get('invoices')
  listInvoices(@CurrentAccess() access: Access, @Query() q: InvoiceListQueryDto) {
    return this.invoices.list(access, q);
  }

  @Get('invoices/export')
  async exportInvoices(@CurrentAccess() access: Access, @Query() q: InvoiceListQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-invoices', await this.invoices.export(access, q, await requestLanguage()));
  }

  @Get('invoices/summary')
  invoiceSummary(@CurrentAccess() access: Access, @Query() q: SummaryQueryDto) {
    return this.invoices.summary(access, q);
  }

  /** Düzenli fatura kesen tedarikçinin bu dönem girilmemiş faturası. */
  @Get('invoices/missing')
  missingInvoices(@CurrentAccess() access: Access, @Query() q: SummaryQueryDto) {
    return this.missing.list(access, q);
  }

  @Post('invoices/missing/decision')
  @HttpCode(200)
  decideMissing(@CurrentAccess() access: Access, @Body() dto: ExpectedInvoiceDto) {
    return this.missing.decide(access, dto);
  }

  @Get('invoices/open')
  openInvoices(@CurrentAccess() access: Access, @Query() q: OpenInvoicesQueryDto) {
    return this.invoices.open(access, q);
  }

  @Post('invoices')
  @RequirePermission('INVOICE_CREATE')
  createInvoice(@CurrentAccess() access: Access, @Body() dto: CreateInvoiceDto) {
    return this.invoices.create(access, dto);
  }

  @Get('invoices/:id')
  invoice(@CurrentAccess() access: Access, @Id() id: string) {
    return this.invoices.detail(access, id);
  }

  @Patch('invoices/:id')
  @RequirePermission('INVOICE_CREATE')
  updateInvoice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateInvoiceDto) {
    return this.invoices.update(access, id, dto);
  }

  @Delete('invoices/:id')
  @HttpCode(204)
  @RequirePermission('INVOICE_DELETE')
  async removeInvoice(@CurrentAccess() access: Access, @Id() id: string) {
    await this.invoices.remove(access, id);
  }

  @Post('invoices/:id/submit')
  @HttpCode(200)
  @RequirePermission('INVOICE_CREATE')
  submitInvoice(@CurrentAccess() access: Access, @Id() id: string) {
    return this.invoices.submit(access, id);
  }

  @Post('invoices/:id/approve')
  @HttpCode(200)
  @RequirePermission('INVOICE_APPROVE')
  approveInvoice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApproveInvoiceDto) {
    return this.invoices.approve(access, id, dto?.acknowledgePriceDeviation === true, dto?.confirmAgreementPrice, dto?.confirmOpenOrder);
  }

  @Post('invoices/:id/reject')
  @HttpCode(200)
  @RequirePermission('INVOICE_APPROVE')
  rejectInvoice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.invoices.reject(access, id, dto);
  }

  @Post('invoices/:id/unapprove')
  @HttpCode(200)
  @RequirePermission('INVOICE_APPROVE')
  unapproveInvoice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.invoices.unapprove(access, id, dto);
  }

  @Post('invoices/:id/cancel')
  @HttpCode(200)
  @RequirePermission('INVOICE_APPROVE')
  cancelInvoice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.invoices.cancel(access, id, dto);
  }

  /** isletme-102: faturadan iade edilebilecek kalemler, miktarlar ve tutar. */
  @Get('invoices/:id/returnable')
  returnable(@CurrentAccess() access: Access, @Id() id: string) {
    return this.returns.returnable(access, id);
  }

  @Post('invoices/:id/returns')
  @RequirePermission('INVOICE_CREATE')
  createReturn(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateReturnDto) {
    return this.returns.create(access, id, dto);
  }

  /** Elle girilmiş iadeyi asıl faturasına bağlar. */
  @Put('invoices/:id/return-of')
  linkReturn(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LinkReturnDto) {
    return this.returns.link(access, id, dto);
  }

  @Delete('invoices/:id/return-of')
  unlinkReturn(@CurrentAccess() access: Access, @Id() id: string) {
    return this.returns.unlink(access, id);
  }

  /** cari2: onaysız belgeyi başka şubeye taşır (iki şubede de belge girme yetkisi gerekir). */
  @Post('invoices/:id/move-branch')
  @HttpCode(200)
  @RequirePermission('INVOICE_CREATE')
  moveInvoiceBranch(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: MoveBranchDto) {
    return this.invoices.moveBranch(access, id, dto);
  }

  /** cari2: belge PDF'i (irsaliyede fiyatsız sevk belgesi). */
  @Get('invoices/:id/pdf')
  async invoicePdf(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const file = await this.invoices.pdf(access, id, await requestLanguage());
    await this.send(access, res, 'ledger-invoice-pdf', { filename: file.filename, mime: PDF_MIME, body: file.body, meta: file.meta });
  }

  @Put('invoices/:id/allocations')
  setAllocations(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AllocationsDto) {
    return this.invoices.setAllocations(access, id, dto);
  }

  // --- Fatura kalemleri ---

  @Get('invoice-lines')
  lines(@CurrentAccess() access: Access, @Query() q: InvoiceLineQueryDto) {
    return this.reports.lines(access, q);
  }

  @Get('invoice-lines/export')
  async exportLines(@CurrentAccess() access: Access, @Query() q: InvoiceLineQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-invoice-lines', await this.reports.linesExport(access, q, await requestLanguage()));
  }

  @Get('invoice-lines/price-history')
  priceHistory(@CurrentAccess() access: Access, @Query() q: InvoiceLineQueryDto) {
    return this.reports.priceHistory(access, q);
  }

  @Get('invoice-lines/price-hints')
  priceHints(@CurrentAccess() access: Access, @Query() q: PriceHintQueryDto) {
    return this.reports.priceHints(access, q.partyId);
  }

  @Get('invoice-lines/product-names')
  productNames(@CurrentAccess() access: Access, @Query() q: LedgerBusinessQueryDto) {
    return this.reports.productNames(access, q);
  }

  // --- KDV raporları ---

  @Get('vat-report')
  @RequirePermission('FINANCE_VIEW')
  vatReport(@CurrentAccess() access: Access, @Query() q: VatReportQueryDto) {
    return this.reports.vat(access, q);
  }

  @Get('vat-report/export')
  @RequirePermission('FINANCE_VIEW')
  async exportVatReport(@CurrentAccess() access: Access, @Query() q: VatReportQueryDto, @Res() res: Response) {
    await this.send(access, res, 'ledger-vat', await this.reports.vatExport(access, q, await requestLanguage()));
  }
}
