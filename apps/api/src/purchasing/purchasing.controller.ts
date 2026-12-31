import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import type { ExportFile } from '../stock/stock-products.service';
import { PurchasingInsightsService } from './purchasing-insights.service';
import {
  StockRequestOrderDto,
  SaveInvoiceLinksDto,
  UnmatchQueryDto,
  CloseOrderDto,
  CreateOrderDto,
  CreateRequestDto,
  DecisionDto,
  MatchDto,
  OrderQueryDto,
  PeriodQueryDto,
  ReceiveDto,
  RequestQueryDto,
  RequestsToOrdersDto,
  ScheduleDto,
  ScopeQueryDto,
  SendOrderDto,
  SettingsDto,
  SuggestionOrderDto,
  SuggestionQueryDto,
  UpdateOrderDto,
} from './purchasing.dto';
import { OrderMailService } from './order-mail.service';
import { InvoiceLinksService } from './invoice-links.service';
import { PurchasingService } from './purchasing.service';
import { SupplierPricesService } from './supplier-prices.service';
import { ComparePricesQueryDto, CreateSupplierPricesDto, ImportSupplierPricesDto, PriceTemplateQueryDto, SupplierPriceQueryDto, UpdateSupplierPriceDto, YearlyPurchasesQueryDto } from './supplier-prices.dto';
import { YearlyPurchasesService } from './yearly-purchases.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Satın alma: talep, sipariş, teslim alma, fatura eşleme, öneri ve tedarikçi karnesi (izin denetimi serviste). */
@Controller('purchasing')
export class PurchasingController {
  constructor(
    private readonly purchasing: PurchasingService,
    private readonly insights: PurchasingInsightsService,
    private readonly mails: OrderMailService,
    private readonly prices: SupplierPricesService,
    private readonly yearlyPurchases: YearlyPurchasesService,
    private readonly invoiceLinks: InvoiceLinksService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile, inline = false) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @Get('meta')
  async meta(@CurrentAccess() access: Access, @Query() q: ScopeQueryDto) {
    return { ...(await this.purchasing.meta(access, q)), acceptsSupplierPrices: true, acceptsPriceImport: true, acceptsQuoteRequest: true, acceptsInvoiceLinks: true, acceptsRejected: true, orderMail: this.mails.availability(await requestLanguage()) };
  }

  @Put('settings')
  settings(@CurrentAccess() access: Access, @Body() dto: SettingsDto) {
    return this.purchasing.saveSettings(access, dto);
  }

  @Put('schedules/:supplierId')
  schedule(@CurrentAccess() access: Access, @Id('supplierId') supplierId: string, @Body() dto: ScheduleDto) {
    return this.purchasing.saveSchedule(access, supplierId, dto);
  }

  // --- Talepler ---

  @Get('requests')
  requests(@CurrentAccess() access: Access, @Query() q: RequestQueryDto) {
    return this.purchasing.requests(access, q);
  }

  @Post('requests')
  createRequest(@CurrentAccess() access: Access, @Body() dto: CreateRequestDto) {
    return this.purchasing.createRequest(access, dto);
  }

  @Post('requests/to-orders')
  toOrders(@CurrentAccess() access: Access, @Body() dto: RequestsToOrdersDto) {
    return this.purchasing.requestsToOrders(access, dto);
  }

  @Get('requests/:id')
  request(@CurrentAccess() access: Access, @Id() id: string) {
    return this.purchasing.requestDetail(access, id);
  }

  @Post('requests/:id/approve')
  approveRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecisionDto) {
    return this.purchasing.decideRequest(access, id, true, dto);
  }

  @Post('requests/:id/reject')
  rejectRequest(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecisionDto) {
    return this.purchasing.decideRequest(access, id, false, dto);
  }

  @Post('requests/:id/cancel')
  cancelRequest(@CurrentAccess() access: Access, @Id() id: string) {
    return this.purchasing.cancelRequest(access, id);
  }

  // --- Siparişler ---

  @Get('orders')
  orders(@CurrentAccess() access: Access, @Query() q: OrderQueryDto) {
    return this.purchasing.orders(access, q);
  }

  @Get('orders/export')
  async ordersExport(@CurrentAccess() access: Access, @Query() q: OrderQueryDto, @Res() res: Response) {
    await this.send(access, res, 'purchase-orders', await this.insights.ordersExport(access, q, await requestLanguage()));
  }

  @Post('orders')
  createOrder(@CurrentAccess() access: Access, @Body() dto: CreateOrderDto) {
    return this.purchasing.createOrder(access, dto);
  }

  @Get('orders/:id')
  order(@CurrentAccess() access: Access, @Id() id: string) {
    return this.purchasing.orderDetail(access, id);
  }

  @Put('orders/:id')
  updateOrder(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateOrderDto) {
    return this.purchasing.updateOrder(access, id, dto);
  }

  @Post('orders/:id/approve')
  approveOrder(@CurrentAccess() access: Access, @Id() id: string) {
    return this.purchasing.approveOrder(access, id);
  }

  @Post('orders/:id/send')
  sendOrder(@CurrentAccess() access: Access, @Id() id: string, @Body() dto?: SendOrderDto) {
    return dto?.via === 'EMAIL' ? this.mails.send(access, id, dto) : this.purchasing.markSent(access, id);
  }

  @Post('orders/:id/close')
  closeOrder(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CloseOrderDto) {
    return this.purchasing.closeOrder(access, id, dto);
  }

  @Get('orders/:id/pdf')
  async orderPdf(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    await this.send(access, res, 'purchase-order-pdf', await this.insights.pdf(access, id, await requestLanguage()));
  }

  @Get('orders/:id/message')
  async orderMessage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.insights.message(access, id, await requestLanguage());
  }

  @Post('orders/:id/receipts')
  receive(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReceiveDto) {
    return this.purchasing.receive(access, id, dto);
  }

  @Post('receipts/:id/cancel')
  cancelReceipt(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CloseOrderDto) {
    return this.purchasing.cancelReceipt(access, id, dto);
  }

  @Get('orders/:id/match-candidates')
  candidates(@CurrentAccess() access: Access, @Id() id: string) {
    return this.purchasing.matchCandidates(access, id);
  }

  @Post('orders/:id/matches')
  match(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: MatchDto) {
    return this.purchasing.match(access, id, dto);
  }

  @Delete('matches/:id')
  unmatch(@CurrentAccess() access: Access, @Id() id: string, @Query() q: UnmatchQueryDto) {
    return this.purchasing.unmatch(access, id, q);
  }

  /** Faturanın satırları, bağlanabilecek sipariş satırları ve kurulu bağlar. */
  @Get('invoices/:id/links')
  linksOf(@CurrentAccess() access: Access, @Id() id: string) {
    return this.invoiceLinks.detail(access, id);
  }

  @Put('invoices/:id/links')
  saveLinks(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveInvoiceLinksDto) {
    return this.invoiceLinks.save(access, id, dto);
  }

  // --- Tedarikçi fiyatları ---

  @Get('prices')
  priceList(@CurrentAccess() access: Access, @Query() q: SupplierPriceQueryDto) {
    return this.prices.list(access, q);
  }

  @Get('prices/compare')
  comparePrices(@CurrentAccess() access: Access, @Query() q: ComparePricesQueryDto) {
    return this.prices.compare(access, q);
  }

  @Post('prices')
  createPrices(@CurrentAccess() access: Access, @Body() dto: CreateSupplierPricesDto) {
    return this.prices.create(access, dto);
  }

  /** Tedarikçiye doldurtulacak fiyat listesi dosyası (`format=csv|xlsx`). */
  @Get('prices/template')
  async priceTemplate(@CurrentAccess() access: Access, @Query() q: PriceTemplateQueryDto, @Res() res: Response) {
    await this.send(access, res, 'supplier-price-template', await this.prices.template(access, q));
  }

  /** Fiyat listesini dosyadan alır; `dryRun` yalnız önizler. */
  @Post('prices/import')
  @HttpCode(200)
  importPrices(@CurrentAccess() access: Access, @Body() dto: ImportSupplierPricesDto) {
    return this.prices.import(access, dto);
  }

  @Put('prices/:id')
  updatePrice(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateSupplierPriceDto) {
    return this.prices.update(access, id, dto);
  }

  @Delete('prices/:id')
  removePrice(@CurrentAccess() access: Access, @Id() id: string) {
    return this.prices.remove(access, id);
  }

  // --- Yıllık alış ---

  @Get('yearly')
  yearly(@CurrentAccess() access: Access, @Query() q: YearlyPurchasesQueryDto) {
    return this.yearlyPurchases.report(access, q);
  }

  @Get('yearly/export')
  async yearlyExport(@CurrentAccess() access: Access, @Query() q: YearlyPurchasesQueryDto, @Res() res: Response) {
    await this.send(access, res, 'purchase-yearly', await this.yearlyPurchases.export(access, q, await requestLanguage()));
  }

  // --- Öneri ve karne ---

  @Get('suggestions')
  suggestions(@CurrentAccess() access: Access, @Query() q: SuggestionQueryDto) {
    return this.insights.suggestions(access, q);
  }

  @Post('suggestions/order')
  fromSuggestions(@CurrentAccess() access: Access, @Body() dto: SuggestionOrderDto) {
    return this.insights.orderFromSuggestions(access, dto);
  }

  @Post('orders/from-stock-requests')
  fromStockRequests(@CurrentAccess() access: Access, @Body() dto: StockRequestOrderDto) {
    return this.insights.orderFromStockRequests(access, dto);
  }

  @Get('summary')
  summary(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.insights.summary(access, q);
  }

  @Get('savings')
  savings(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.insights.savings(access, q);
  }

  @Get('scorecard')
  scorecard(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto) {
    return this.insights.scorecard(access, q);
  }

  @Get('scorecard/export')
  async scorecardExport(@CurrentAccess() access: Access, @Query() q: PeriodQueryDto, @Res() res: Response) {
    await this.send(access, res, 'purchase-scorecard', await this.insights.scorecardExport(access, q, await requestLanguage()));
  }

  @Get('scorecard/:supplierId')
  supplierCard(@CurrentAccess() access: Access, @Id('supplierId') supplierId: string, @Query() q: PeriodQueryDto) {
    return this.insights.supplierCard(access, supplierId, q);
  }
}
