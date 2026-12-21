import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import { LedgerFile } from '../finance/ledger-common';
import { BankService } from './bank.service';
import { ChequesService } from './cheques.service';
import { TaxCalendarService } from './tax-calendar.service';
import {
  ArchiveDto,
  BankAccountQueryDto,
  BankLineQueryDto,
  BusinessQueryDto,
  ChequeQueryDto,
  ChequeTransitionDto,
  ConfirmLinesDto,
  CreateBankAccountDto,
  CreateChequeDto,
  CreateTaxDto,
  GenerateTaxDto,
  ImportStatementDto,
  KnownIbanDto,
  LineExpenseDto,
  MatchLineDto,
  NoteDto,
  ReasonDto,
  TaxDoneDto,
  TaxQueryDto,
  TreasuryQueryDto,
  UpdateBankAccountDto,
  UpdateTaxDto,
} from './treasury.dto';
import { TreasuryService } from './treasury.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/**
 * Banka, çek/senet, hazine ve vergi takvimi (FINANCE modülü). İzin
 * denetimi serviste yapılır: birkaç izinden biri yeter, modül kapalıysa
 * 403 MODULE_DISABLED döner.
 */
@Controller('finance')
export class TreasuryController {
  constructor(
    private readonly bank: BankService,
    private readonly cheques: ChequesService,
    private readonly treasury: TreasuryService,
    private readonly taxes: TaxCalendarService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: LedgerFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // Banka hesapları
  @Get('bank-accounts')
  listAccounts(@CurrentAccess() a: Access, @Query() q: BankAccountQueryDto) {
    return this.bank.listAccounts(a, q);
  }

  @Post('bank-accounts')
  createAccount(@CurrentAccess() a: Access, @Body() dto: CreateBankAccountDto) {
    return this.bank.createAccount(a, dto);
  }

  @Patch('bank-accounts/:id')
  updateAccount(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateBankAccountDto) {
    return this.bank.updateAccount(a, id, dto);
  }

  @Post('bank-accounts/:id/archive')
  @HttpCode(200)
  archiveAccount(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ArchiveDto) {
    return this.bank.archiveAccount(a, id, dto.archived);
  }

  @Post('bank-accounts/:id/imports')
  importStatement(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ImportStatementDto) {
    return this.bank.importStatement(a, id, dto);
  }

  @Get('bank-accounts/:id/imports')
  listImports(@CurrentAccess() a: Access, @Id() id: string) {
    return this.bank.listImports(a, id);
  }

  @Delete('bank-imports/:importId')
  undoImport(@CurrentAccess() a: Access, @Id('importId') id: string) {
    return this.bank.undoImport(a, id);
  }

  // Ekstre satırları
  @Get('bank-lines')
  listLines(@CurrentAccess() a: Access, @Query() q: BankLineQueryDto) {
    return this.bank.listLines(a, q);
  }

  @Get('bank-lines/export')
  async exportLines(@CurrentAccess() a: Access, @Query() q: BankLineQueryDto, @Res() res: Response) {
    await this.send(a, res, 'bank-lines', await this.bank.exportLines(a, q, await requestLanguage()));
  }

  @Post('bank-lines/confirm')
  @HttpCode(200)
  confirm(@CurrentAccess() a: Access, @Body() dto: ConfirmLinesDto) {
    return this.bank.confirm(a, dto);
  }

  @Post('bank-lines/:id/match')
  @HttpCode(200)
  match(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: MatchLineDto) {
    return this.bank.match(a, id, dto);
  }

  @Post('bank-lines/:id/expense')
  @HttpCode(200)
  createExpense(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: LineExpenseDto) {
    return this.bank.createExpense(a, id, dto);
  }

  @Post('bank-lines/:id/ignore')
  @HttpCode(200)
  ignore(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: NoteDto) {
    return this.bank.ignore(a, id, dto.note);
  }

  @Post('bank-lines/:id/unmatch')
  @HttpCode(200)
  unmatch(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.bank.unmatch(a, id, dto.reason);
  }

  // Bilinen IBAN
  @Get('known-ibans')
  listKnown(@CurrentAccess() a: Access, @Query() q: BusinessQueryDto) {
    return this.bank.listKnown(a, q.businessId);
  }

  @Post('known-ibans')
  saveKnown(@CurrentAccess() a: Access, @Body() dto: KnownIbanDto) {
    return this.bank.saveKnown(a, dto);
  }

  @Delete('known-ibans/:id')
  @HttpCode(204)
  async removeKnown(@CurrentAccess() a: Access, @Id() id: string) {
    await this.bank.removeKnown(a, id);
  }

  // Çek ve senet
  @Get('cheques')
  listCheques(@CurrentAccess() a: Access, @Query() q: ChequeQueryDto) {
    return this.cheques.list(a, q);
  }

  @Get('cheques/export')
  async exportCheques(@CurrentAccess() a: Access, @Query() q: ChequeQueryDto, @Res() res: Response) {
    await this.send(a, res, 'cheques', await this.cheques.export(a, q, await requestLanguage()));
  }

  @Get('cheques/:id')
  getCheque(@CurrentAccess() a: Access, @Id() id: string) {
    return this.cheques.get(a, id);
  }

  @Post('cheques')
  createCheque(@CurrentAccess() a: Access, @Body() dto: CreateChequeDto) {
    return this.cheques.create(a, dto);
  }

  @Post('cheques/:id/transition')
  @HttpCode(200)
  transition(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ChequeTransitionDto) {
    return this.cheques.transition(a, id, dto);
  }

  // Hazine
  @Get('treasury')
  overview(@CurrentAccess() a: Access, @Query() q: TreasuryQueryDto) {
    return this.treasury.overview(a, q);
  }

  @Get('treasury/export')
  async exportTreasury(@CurrentAccess() a: Access, @Query() q: TreasuryQueryDto, @Res() res: Response) {
    await this.send(a, res, 'treasury', await this.treasury.export(a, q, await requestLanguage()));
  }

  // Vergi takvimi
  @Get('tax-calendar')
  listTax(@CurrentAccess() a: Access, @Query() q: TaxQueryDto) {
    return this.taxes.list(a, q);
  }

  @Get('tax-calendar/ics')
  async ics(@CurrentAccess() a: Access, @Query() q: TaxQueryDto, @Res() res: Response) {
    const f = await this.taxes.ics(a, q, await requestLanguage());
    await this.send(a, res, 'tax-calendar', { filename: f.filename, mime: 'text/calendar; charset=utf-8', body: f.body, meta: { entries: f.count, businessId: q.businessId ?? null } });
  }

  @Post('tax-calendar/generate')
  @HttpCode(200)
  generateTax(@CurrentAccess() a: Access, @Body() dto: GenerateTaxDto) {
    return this.taxes.generate(a, dto);
  }

  @Post('tax-calendar')
  createTax(@CurrentAccess() a: Access, @Body() dto: CreateTaxDto) {
    return this.taxes.create(a, dto);
  }

  @Patch('tax-calendar/:id')
  updateTax(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateTaxDto) {
    return this.taxes.update(a, id, dto);
  }

  @Post('tax-calendar/:id/done')
  @HttpCode(200)
  doneTax(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: TaxDoneDto) {
    return this.taxes.done(a, id, dto);
  }

  @Post('tax-calendar/:id/reopen')
  @HttpCode(200)
  reopenTax(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.taxes.reopen(a, id, dto.reason);
  }

  @Delete('tax-calendar/:id')
  @HttpCode(204)
  async removeTax(@CurrentAccess() a: Access, @Id() id: string) {
    await this.taxes.remove(a, id);
  }
}
