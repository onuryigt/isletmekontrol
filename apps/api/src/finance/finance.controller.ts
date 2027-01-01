import { Body, Controller, Delete, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ClosingsService } from './closings.service';
import { BillJumpsService } from './bill-jumps.service';
import { DoubleExpensesService } from './double-expenses.service';
import { ExpenseBudgetsService } from './expense-budgets.service';
import { DocumentOwner, ExpensesService, UploadedDocument } from './expenses.service';
import { FinanceDocumentUploadInterceptor } from './finance-document-upload.interceptor';
import { ExportFile, FinanceReportsService } from './finance-reports.service';
import { FinanceSetupService } from './finance-setup.service';
import {
  ApproveClosingDto,
  BranchDayQueryDto,
  BranchSettingsDto,
  BusinessQueryDto,
  ClosingListQueryDto,
  CreateCategoryDto,
  CreateExpenseDto,
  CreateOtherPaymentDto,
  CreatePaymentLineDto,
  CreateRecurringCostDto,
  ExpenseBudgetQueryDto,
  CheckBillDto,
  NotDoubleDto,
  RemoveExpenseQueryDto,
  ExpenseListQueryDto,
  OccurrenceQueryDto,
  OtherPaymentQueryDto,
  PayOccurrenceDto,
  RangeQueryDto,
  RecurringAttentionQueryDto,
  RecurringListQueryDto,
  RejectDto,
  ReopenClosingDto,
  ProfitQueryDto,
  BreakEvenQueryDto, ProfitWhyQueryDto,
  ReportQueryDto,
  SaveClosingDto,
  SaveManualRevenueDto,
  SkipOccurrenceDto,
  UpdateCategoryDto,
  SaveExpenseBudgetsDto,
  UpdateExpenseDto,
  UpdateOtherPaymentDto,
  UpdatePaymentLineDto,
  UpdateRecurringCostDto,
} from './finance.dto';
import { OtherPaymentsService } from './other-payments.service';
import { RecurringCostsService } from './recurring.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const OWNER_TYPES = { EXPENSE: 'EXPENSE', RECURRING_COST: 'RECURRING_COST', OTHER_PAYMENT: 'OTHER_PAYMENT', INVOICE: 'INVOICE', CHEQUE: 'CHEQUE' } as const;

/**
 * Gider ve kasa (47. aşama, FINANCE modülü). Tutarlar kuruştur.
 *
 * Tek izin isteyen uçlarda izin burada yazılıdır. Birkaç izinden birinin
 * yettiği uçlarda (ör. kapanış formu) denetim serviste yapılır; modül
 * kapalıysa orada da 403 MODULE_DISABLED döner.
 */
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly setup: FinanceSetupService,
    private readonly expenses: ExpensesService,
    private readonly recurring: RecurringCostsService,
    private readonly others: OtherPaymentsService,
    private readonly closings: ClosingsService,
    private readonly reports: FinanceReportsService,
    private readonly audit: AuditService,
    private readonly budgets: ExpenseBudgetsService,
    private readonly doubles: DoubleExpensesService,
    private readonly billJumps: BillJumpsService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // --- Ayarlar ---

  @Get('meta')
  meta() {
    return this.setup.meta();
  }

  @Get('categories')
  categories(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.categories(access, q);
  }

  @Post('categories')
  @RequirePermission('FINANCE_MANAGE')
  createCategory(@CurrentAccess() access: Access, @Body() dto: CreateCategoryDto) {
    return this.setup.createCategory(access, dto);
  }

  @Patch('categories/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCategoryDto) {
    return this.setup.updateCategory(access, id, dto);
  }

  @Post('categories/:id/archive')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  archiveCategory(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setCategoryArchived(access, id, true);
  }

  @Post('categories/:id/restore')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  restoreCategory(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setCategoryArchived(access, id, false);
  }

  @Get('payment-lines')
  paymentLines(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.paymentLines(access, q);
  }

  @Post('payment-lines')
  @RequirePermission('FINANCE_MANAGE')
  createPaymentLine(@CurrentAccess() access: Access, @Body() dto: CreatePaymentLineDto) {
    return this.setup.createPaymentLine(access, dto);
  }

  @Patch('payment-lines/:id')
  @RequirePermission('FINANCE_MANAGE')
  updatePaymentLine(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdatePaymentLineDto) {
    return this.setup.updatePaymentLine(access, id, dto);
  }

  @Post('payment-lines/:id/archive')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  archivePaymentLine(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setPaymentLineArchived(access, id, true);
  }

  @Post('payment-lines/:id/restore')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  restorePaymentLine(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.setPaymentLineArchived(access, id, false);
  }

  @Get('branch-settings')
  branchSettings(@CurrentAccess() access: Access, @Query() q: RecurringListQueryDto) {
    return this.setup.branchSettings(access, q);
  }

  @Put('branch-settings/:branchId')
  @RequirePermission('FINANCE_MANAGE')
  updateBranchSettings(@CurrentAccess() access: Access, @Id('branchId') branchId: string, @Body() dto: BranchSettingsDto) {
    return this.setup.updateBranchSettings(access, branchId, dto);
  }

  // --- Giderler ---

  @Get('expenses')
  listExpenses(@CurrentAccess() access: Access, @Query() q: ExpenseListQueryDto) {
    return this.expenses.list(access, q);
  }

  @Get('expenses/export')
  async exportExpenses(@CurrentAccess() access: Access, @Query() q: ExpenseListQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-expenses', await this.expenses.export(access, q, await requestLanguage()));
  }

  /** İki kez yazılmış olabilecek giderler. */
  @Get('expenses/doubles')
  listDoubleExpenses(@CurrentAccess() access: Access, @Query() q: ExpenseBudgetQueryDto) {
    return this.doubles.list(access, q);
  }

  @Post('expenses/doubles/keep')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  keepDoubleExpenses(@CurrentAccess() access: Access, @Body() dto: NotDoubleDto) {
    return this.doubles.keep(access, dto);
  }

  /** Olağanından yüksek gelen aylık giderler. */
  @Get('expenses/jumps')
  listBillJumps(@CurrentAccess() access: Access, @Query() q: ExpenseBudgetQueryDto) {
    return this.billJumps.list(access, q);
  }

  @Post('expenses/jumps/ok')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  checkBillJump(@CurrentAccess() access: Access, @Body() dto: CheckBillDto) {
    return this.billJumps.check(access, dto);
  }

  @Get('expense-budgets')
  listExpenseBudgets(@CurrentAccess() access: Access, @Query() q: ExpenseBudgetQueryDto) {
    return this.budgets.list(access, q);
  }

  @Put('expense-budgets')
  @RequirePermission('FINANCE_MANAGE')
  saveExpenseBudgets(@CurrentAccess() access: Access, @Body() dto: SaveExpenseBudgetsDto) {
    return this.budgets.save(access, dto);
  }

  @Post('expenses')
  createExpense(@CurrentAccess() access: Access, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(access, dto);
  }

  @Patch('expenses/:id')
  updateExpense(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateExpenseDto) {
    return this.expenses.update(access, id, dto);
  }

  @Delete('expenses/:id')
  @HttpCode(204)
  async removeExpense(@CurrentAccess() access: Access, @Id() id: string, @Query() q: RemoveExpenseQueryDto) {
    await this.expenses.remove(access, id, q.keeps);
  }

  // --- Belgeler (fiş, fatura görseli ya da PDF; multipart, alan adı `file`) ---

  @Post('documents/:ownerType/:ownerId')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  addDocument(
    @CurrentAccess() access: Access,
    @Param('ownerType', new ParseEnumPipe(OWNER_TYPES)) ownerType: DocumentOwner,
    @Id('ownerId') ownerId: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ) {
    return this.expenses.addDocument(access, ownerType, ownerId, file);
  }

  @Get('documents/:id')
  async document(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    const file = await this.expenses.documentFile(access, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }

  @Delete('documents/:id')
  @HttpCode(204)
  async removeDocument(@CurrentAccess() access: Access, @Id() id: string) {
    await this.expenses.removeDocument(access, id);
  }

  // --- Sabit maliyetler ---

  @Get('recurring-costs')
  listRecurring(@CurrentAccess() access: Access, @Query() q: RecurringListQueryDto) {
    return this.recurring.list(access, q);
  }

  @Get('recurring-costs/occurrences')
  occurrences(@CurrentAccess() access: Access, @Query() q: OccurrenceQueryDto) {
    return this.recurring.occurrences(access, q);
  }

  /** Gözden geçirilecekler: ödemesi tanımdan ayrılan, artan ya da süresi biten sabit maliyetler. */
  @Get('recurring-costs/attention')
  recurringAttention(@CurrentAccess() access: Access, @Query() q: RecurringAttentionQueryDto) {
    return this.recurring.attention(access, q);
  }

  /** Sabit gider detayı: tanım, ödeme takvimi, belgeler, bağlı cari, geçmiş (57. aşama). */
  @Get('recurring-costs/:id')
  recurringDetail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recurring.detail(access, id);
  }

  @Post('recurring-costs')
  @RequirePermission('FINANCE_MANAGE')
  createRecurring(@CurrentAccess() access: Access, @Body() dto: CreateRecurringCostDto) {
    return this.recurring.create(access, dto);
  }

  @Patch('recurring-costs/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateRecurring(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateRecurringCostDto) {
    return this.recurring.update(access, id, dto);
  }

  @Post('recurring-costs/:id/archive')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  archiveRecurring(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recurring.setArchived(access, id, true);
  }

  @Post('recurring-costs/:id/restore')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  restoreRecurring(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recurring.setArchived(access, id, false);
  }

  @Post('recurring-costs/occurrences/:id/pay')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  payOccurrence(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PayOccurrenceDto) {
    return this.recurring.pay(access, id, dto);
  }

  /** Beklenen ödeme için taslak fatura açar; açık faturası varsa onu döndürür. */
  @Post('recurring-costs/occurrences/:id/invoice')
  @RequirePermission('FINANCE_MANAGE')
  @HttpCode(200)
  invoiceOccurrence(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recurring.openInvoice(access, id);
  }

  @Post('recurring-costs/occurrences/:id/skip')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  skipOccurrence(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SkipOccurrenceDto) {
    return this.recurring.skip(access, id, dto);
  }

  @Post('recurring-costs/occurrences/:id/reset')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  resetOccurrence(@CurrentAccess() access: Access, @Id() id: string) {
    return this.recurring.reset(access, id);
  }

  // --- Diğer ödemeler / tahsilatlar ---

  @Get('other-payments')
  listOthers(@CurrentAccess() access: Access, @Query() q: OtherPaymentQueryDto) {
    return this.others.list(access, q);
  }

  @Get('other-payments/export')
  async exportOthers(@CurrentAccess() access: Access, @Query() q: OtherPaymentQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-other-payments', await this.others.export(access, q, await requestLanguage()));
  }

  @Post('other-payments')
  @RequirePermission('FINANCE_MANAGE')
  createOther(@CurrentAccess() access: Access, @Body() dto: CreateOtherPaymentDto) {
    return this.others.create(access, dto);
  }

  @Patch('other-payments/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateOther(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateOtherPaymentDto) {
    return this.others.update(access, id, dto);
  }

  @Delete('other-payments/:id')
  @HttpCode(204)
  @RequirePermission('FINANCE_MANAGE')
  async removeOther(@CurrentAccess() access: Access, @Id() id: string) {
    await this.others.remove(access, id);
  }

  @Post('other-payments/:id/approve')
  @HttpCode(200)
  @RequirePermission('FINANCE_APPROVE')
  approveOther(@CurrentAccess() access: Access, @Id() id: string) {
    return this.others.decide(access, id, 'APPROVED');
  }

  @Post('other-payments/:id/reject')
  @HttpCode(200)
  @RequirePermission('FINANCE_APPROVE')
  rejectOther(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RejectDto) {
    return this.others.decide(access, id, 'REJECTED', dto.reason);
  }

  @Post('other-payments/:id/reset')
  @HttpCode(200)
  @RequirePermission('FINANCE_APPROVE')
  resetOther(@CurrentAccess() access: Access, @Id() id: string) {
    return this.others.decide(access, id, 'PENDING');
  }

  // --- Elle günlük ciro ---

  @Get('manual-revenue')
  manualRevenue(@CurrentAccess() access: Access, @Query() q: RangeQueryDto) {
    return this.closings.manualRevenueList(access, q);
  }

  @Get('manual-revenue/day')
  manualRevenueDay(@CurrentAccess() access: Access, @Query() q: BranchDayQueryDto) {
    return this.closings.manualRevenueDay(access, q);
  }

  @Put('manual-revenue')
  @RequirePermission('FINANCE_MANAGE')
  saveManualRevenue(@CurrentAccess() access: Access, @Body() dto: SaveManualRevenueDto) {
    return this.closings.saveManualRevenue(access, dto);
  }

  @Delete('manual-revenue/:id')
  @HttpCode(204)
  @RequirePermission('FINANCE_MANAGE')
  async removeManualRevenue(@CurrentAccess() access: Access, @Id() id: string) {
    await this.closings.removeManualRevenue(access, id);
  }

  // --- Kasa kapanışı ---

  @Get('closings')
  listClosings(@CurrentAccess() access: Access, @Query() q: ClosingListQueryDto) {
    return this.closings.list(access, q);
  }

  @Get('closings/form')
  closingForm(@CurrentAccess() access: Access, @Query() q: BranchDayQueryDto) {
    return this.closings.form(access, q);
  }

  @Put('closings')
  saveClosing(@CurrentAccess() access: Access, @Body() dto: SaveClosingDto) {
    return this.closings.save(access, dto);
  }

  @Get('closings/:id')
  closing(@CurrentAccess() access: Access, @Id() id: string) {
    return this.closings.detail(access, id);
  }

  @Post('closings/:id/approve')
  @HttpCode(200)
  @RequirePermission('FINANCE_APPROVE')
  approveClosing(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApproveClosingDto) {
    return this.closings.approve(access, id, dto);
  }

  @Post('closings/:id/reopen')
  @HttpCode(200)
  @RequirePermission('FINANCE_APPROVE')
  reopenClosing(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReopenClosingDto) {
    return this.closings.reopen(access, id, dto);
  }

  @Delete('closings/:id')
  @HttpCode(204)
  @RequirePermission('CASH_CLOSE_DELETE')
  async removeClosing(@CurrentAccess() access: Access, @Id() id: string) {
    await this.closings.remove(access, id);
  }

  // --- Raporlar ---

  @Get('reports/daily')
  @RequirePermission('FINANCE_VIEW')
  daily(@CurrentAccess() access: Access, @Query() q: RangeQueryDto) {
    return this.reports.daily(access, q);
  }

  @Get('reports/daily/export')
  @RequirePermission('FINANCE_VIEW')
  async dailyExport(@CurrentAccess() access: Access, @Query() q: RangeQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-daily', await this.reports.dailyExport(access, q, await requestLanguage()));
  }

  @Get('reports/daily/day')
  @RequirePermission('FINANCE_VIEW')
  day(@CurrentAccess() access: Access, @Query() q: BranchDayQueryDto) {
    return this.reports.day(access, q);
  }

  @Get('reports/expenses')
  @RequirePermission('FINANCE_VIEW')
  expenseChart(@CurrentAccess() access: Access, @Query() q: ReportQueryDto) {
    return this.reports.expenseChart(access, q);
  }

  @Get('reports/expenses/export')
  @RequirePermission('FINANCE_VIEW')
  async expenseChartExport(@CurrentAccess() access: Access, @Query() q: ReportQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-income-expense', await this.reports.expenseChartExport(access, q, await requestLanguage()));
  }

  @Get('reports/closing-expenses')
  @RequirePermission('FINANCE_VIEW')
  closingExpenses(@CurrentAccess() access: Access, @Query() q: RangeQueryDto) {
    return this.reports.closingExpenses(access, q);
  }

  @Get('reports/closing-expenses/export')
  @RequirePermission('FINANCE_VIEW')
  async closingExpensesExport(@CurrentAccess() access: Access, @Query() q: RangeQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-closing-expenses', await this.reports.closingExpensesExport(access, q, await requestLanguage()));
  }

  @Get('reports/profit')
  @RequirePermission('FINANCE_VIEW')
  profit(@CurrentAccess() access: Access, @Query() q: ProfitQueryDto) {
    return this.reports.profit(access, q);
  }

  @Get('reports/profit-why')
  @RequirePermission('FINANCE_VIEW')
  profitWhy(@CurrentAccess() access: Access, @Query() q: ProfitWhyQueryDto) {
    return this.reports.profitWhy(access, q);
  }

  @Get('reports/break-even')
  @RequirePermission('FINANCE_VIEW')
  breakEven(@CurrentAccess() access: Access, @Query() q: BreakEvenQueryDto) {
    return this.reports.breakEven(access, q);
  }

  @Get('reports/profit/export')
  @RequirePermission('FINANCE_VIEW')
  async profitExport(@CurrentAccess() access: Access, @Query() q: ProfitQueryDto, @Res() res: Response) {
    await this.send(access, res, 'finance-profit', await this.reports.profitExport(access, q, await requestLanguage()));
  }
}
