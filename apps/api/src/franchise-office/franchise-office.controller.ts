import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { sendCaseFile, UploadedCaseFile } from '../finance/case-files';
import { FinanceDocumentUploadInterceptor } from '../finance/finance-document-upload.interceptor';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { XLSX_MIME } from '../sales/report-export';
import { franchiseDaily } from './franchise-daily';
import { franchiseDailyFile } from './franchise-daily-export';
import { addDays, FEE_BASES, isDay, spanDays, FEE_KINDS, type FeeBasis, type FeeKind } from './franchise-fees';
import { ENTRY_KINDS, FranchiseOfficeService, type ManualEntryKind } from './franchise-office.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
/** En çok 100 milyon TL (kuruş). */
const MAX_AMOUNT = 10_000_000_000;

export class RangeQueryDto {
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
}

export class EntryDto {
  @IsUUID() branchId!: string;
  @IsIn(ENTRY_KINDS) kind!: ManualEntryKind;
  @Matches(DAY) entryDate!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsOptional() @IsIn(['DEBIT', 'CREDIT']) side?: 'DEBIT' | 'CREDIT';
  @IsString() @MinLength(1) @MaxLength(300) description!: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class TransferDto {
  @IsUUID() fromBranchId!: string;
  @IsUUID() toBranchId!: string;
  @Matches(DAY) entryDate!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsString() @MinLength(1) @MaxLength(300) description!: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class SharedCostPreviewDto {
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(500) @IsUUID('all', { each: true }) branchIds!: string[];
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsIn(['EQUAL', 'REVENUE']) method!: 'EQUAL' | 'REVENUE';
  @IsOptional() @Matches(DAY) revenueFrom?: string;
  @IsOptional() @Matches(DAY) revenueTo?: string;
}

export class SharedCostDto extends SharedCostPreviewDto {
  @Matches(DAY) entryDate!: string;
  @IsString() @MinLength(1) @MaxLength(300) description!: string;
  @IsOptional() @IsString() @MaxLength(80) reference?: string | null;
  /** Yanıtı kaybolan isteğin tekrarını tanır (docs/istek-tekrari.md). */
  @IsOptional() @IsUUID() clientRequestId?: string | null;
}

export class VoidDto {
  @IsString() @MinLength(1) @MaxLength(300) reason!: string;
}

export class AnswerStatementDto {
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
  @IsIn(['CONFIRMED', 'DISPUTED']) status!: 'CONFIRMED' | 'DISPUTED';
  @IsOptional() @IsString() @MaxLength(1000) note?: string | null;
  /** İtirazda şubenin kendi hesabındaki bakiye (kuruş; eksi: merkez borçlu). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(-MAX_AMOUNT) @Max(MAX_AMOUNT) reportedBalance?: number | null;
  /** İtirazda hatalı bulunan ekstre satırları. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) entryIds?: string[];
}

export class FeeDto {
  @IsUUID() branchId!: string;
  @IsIn(FEE_KINDS) kind!: FeeKind;
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsIn(FEE_BASES) basis!: FeeBasis;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(50) percent?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AMOUNT) amount?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AMOUNT) minAmount?: number | null;
  @Matches(DAY) validFrom!: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY) validTo?: string | null;
}

export class FeeQueryDto {
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() archived?: boolean;
}

export class GenerateBillsDto {
  @Matches(MONTH) month!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) branchIds?: string[];
}

export class SettingsDto {
  @ValidateIf((_, v) => v !== null) @IsUUID() hqBranchId!: string | null;
  @Type(() => Number) @IsInt() @Min(0) @Max(100) vatRate!: number;
}

export class BillQueryDto {
  @IsOptional() @Matches(MONTH) month?: string;
  @IsOptional() @IsIn(['DRAFT', 'ISSUED', 'VOID']) status?: string;
}

export class BillPreviewQueryDto {
  @IsUUID() branchId!: string;
  @Matches(MONTH) month!: string;
}

export class DailyQueryDto {
  @IsOptional() @Matches(DAY) day?: string;
  /** Aralık (uçlar dahil, en çok 31 gün); ikisi birlikte verilir ve `day` yerine geçer. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
}

@Controller('franchise-office')
@RequirePermission('FINANCE_VIEW')
export class FranchiseOfficeController {
  constructor(private readonly svc: FranchiseOfficeService) {}

  @Get('settings')
  settings(@CurrentAccess() access: Access) {
    return this.svc.getSettings(access);
  }

  @Put('settings')
  @RequirePermission('FINANCE_MANAGE')
  saveSettings(@CurrentAccess() access: Access, @Body() dto: SettingsDto) {
    return this.svc.saveSettings(access, dto);
  }

  @Get('balances')
  balances(@CurrentAccess() access: Access) {
    return this.svc.balances(access);
  }

  @Get('branches/:branchId/statement')
  statement(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Query() q: RangeQueryDto) {
    return this.svc.statement(access, branchId, q);
  }

  @Put('branches/:branchId/statement/answer')
  answer(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Body() dto: AnswerStatementDto) {
    return this.svc.answerStatement(access, branchId, dto);
  }

  @Post('branches/:branchId/statement/files')
  @UseInterceptors(FinanceDocumentUploadInterceptor)
  addStatementFile(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Query() q: RangeQueryDto, @UploadedFile() file: UploadedCaseFile | undefined) {
    return this.svc.addStatementFile(access, branchId, q, file);
  }

  @Get('branches/:branchId/statement/files/:fileId')
  async statementFile(@CurrentAccess() access: Access, @Param('branchId', ParseUUIDPipe) branchId: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Res() res: Response) {
    sendCaseFile(res, await this.svc.statementFile(access, branchId, fileId));
  }

  @Post('entries')
  @RequirePermission('FINANCE_MANAGE')
  entry(@CurrentAccess() access: Access, @Body() dto: EntryDto) {
    return this.svc.createEntry(access, dto);
  }

  @Post('entries/:id/void')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  voidEntry(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto) {
    return this.svc.voidEntry(access, id, dto.reason);
  }

  @Post('transfers')
  @RequirePermission('FINANCE_MANAGE')
  transfer(@CurrentAccess() access: Access, @Body() dto: TransferDto) {
    return this.svc.createTransfer(access, dto);
  }

  @Post('shared-costs/preview')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  sharedPreview(@CurrentAccess() access: Access, @Body() dto: SharedCostPreviewDto) {
    return this.svc.previewSharedCost(access, dto);
  }

  @Post('shared-costs')
  @RequirePermission('FINANCE_MANAGE')
  shared(@CurrentAccess() access: Access, @Body() dto: SharedCostDto) {
    return this.svc.createSharedCost(access, dto);
  }

  @Get('fees')
  fees(@CurrentAccess() access: Access, @Query() q: FeeQueryDto) {
    return this.svc.fees(access, q);
  }

  @Post('fees')
  @RequirePermission('FINANCE_MANAGE')
  createFee(@CurrentAccess() access: Access, @Body() dto: FeeDto) {
    return this.svc.saveFee(access, null, dto);
  }

  @Put('fees/:id')
  @RequirePermission('FINANCE_MANAGE')
  updateFee(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FeeDto) {
    return this.svc.saveFee(access, id, dto);
  }

  @Delete('fees/:id')
  @HttpCode(204)
  @RequirePermission('FINANCE_MANAGE')
  archiveFee(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.archiveFee(access, id);
  }

  @Get('bills/preview')
  preview(@CurrentAccess() access: Access, @Query() q: BillPreviewQueryDto) {
    return this.svc.previewBill(access, q.branchId, q.month);
  }

  @Post('bills/generate')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  generate(@CurrentAccess() access: Access, @Body() dto: GenerateBillsDto) {
    return this.svc.generateBills(access, dto);
  }

  @Get('bills')
  bills(@CurrentAccess() access: Access, @Query() q: BillQueryDto) {
    return this.svc.bills(access, q);
  }

  @Get('bills/:id')
  bill(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.bill(access, id);
  }

  @Post('bills/:id/issue')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  issue(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.issueBill(access, id);
  }

  @Post('bills/:id/void')
  @HttpCode(200)
  @RequirePermission('FINANCE_MANAGE')
  voidBill(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto) {
    return this.svc.voidBill(access, id, dto.reason);
  }
}

/** Günlük raporda en uzun aralık. */
const DAILY_MAX_DAYS = 31;

/** Franchise günlük raporu: satış raporu izniyle. Gün ya da aralık verilmezse dün (İstanbul). */
@Controller('franchise-daily')
@RequirePermission('SALES_VIEW')
export class FranchiseDailyController {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  @Get()
  daily(@CurrentAccess() access: Access, @Query() q: DailyQueryDto) {
    return this.read(access, q);
  }

  /** Ekrandaki tablonun Excel dosyası: şubeler ve şehirler ayrı sayfada, toplamlar ekranla aynı. */
  @Get('export')
  async export(@CurrentAccess() access: Access, @Query() q: DailyQueryDto, @Res() res: Response) {
    const report = await this.read(access, q);
    const span = report.days > 1 ? `${report.from}_${report.to}` : report.day;
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'franchise-daily', meta: { from: report.from, to: report.to, rows: report.rows.length } });
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="franchise-gunluk-${span}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(franchiseDailyFile(report, await requestLanguage()));
  }

  private read(access: Access, q: DailyQueryDto) {
    if (q.from !== undefined || q.to !== undefined) {
      const { from, to } = q;
      if (!from || !to) throw new BadRequestException('Başlangıç ve bitiş gününü birlikte seçin.');
      if (!isDay(from) || !isDay(to)) throw new BadRequestException('Gün geçersiz.');
      if (to < from) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
      if (spanDays(from, to) > DAILY_MAX_DAYS) throw new BadRequestException(tmsg('Tarih aralığı en fazla {days} gün olabilir.', { days: DAILY_MAX_DAYS }));
      return this.db.run(access, (tx) => franchiseDaily(tx, access, from, undefined, to), { timeoutMs: 30_000 });
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const day = q.day ?? addDays(today, -1);
    if (!isDay(day)) throw new BadRequestException('Gün geçersiz.');
    return this.db.run(access, (tx) => franchiseDaily(tx, access, day));
  }
}
