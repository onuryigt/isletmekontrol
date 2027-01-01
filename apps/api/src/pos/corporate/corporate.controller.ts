/**
 * Anlaşmalı şirket / kurumsal yemek uçları.
 *
 * Panel (`/finance/corporate/...`): cari okuma izinleriyle görülür, cari
 * kart yazma izinleriyle düzenlenir (serviste denetlenir, FINANCE modülü).
 * Satış ekranı (`/pos/corporate/lookup`): POS_TAKE_PAYMENT; harcama mevcut
 * ödeme komutuyla yazılır (PAY + ACCOUNT yöntemi + `employeeCode`).
 */
import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../../access/access';
import { AuditService } from '../../audit/audit.service';
import { CurrentAccess, Public } from '../../common/decorators';
import { requestLanguage } from '../../i18n/language';
import { PosAuthService } from '../pos-auth.service';
import { CompanyListQueryDto, CreateCompanyDto, CreateEmployeeDto, EmployeeDto, LookupDto, MonthQueryDto, StatementQueryDto, TrendQueryDto, UpdateCompanyDto, UsageQueryDto } from './corporate.dto';
import { CorporateService } from './corporate.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
type H = string | undefined;

@Controller('finance/corporate')
export class CorporatePanelController {
  constructor(
    private readonly corporate: CorporateService,
    private readonly audit: AuditService,
  ) {}

  @Get('companies')
  list(@CurrentAccess() access: Access, @Query() q: CompanyListQueryDto) {
    return this.corporate.list(access, q);
  }

  @Post('companies')
  create(@CurrentAccess() access: Access, @Body() dto: CreateCompanyDto) {
    return this.corporate.create(access, dto);
  }

  @Get('companies/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string, @Query() q: MonthQueryDto) {
    return this.corporate.detail(access, id, q.month);
  }

  @Patch('companies/:id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCompanyDto) {
    return this.corporate.update(access, id, dto);
  }

  @Post('companies/:id/employees')
  addEmployee(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateEmployeeDto) {
    return this.corporate.addEmployee(access, id, dto);
  }

  @Patch('employees/:id')
  updateEmployee(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: EmployeeDto) {
    return this.corporate.updateEmployee(access, id, dto);
  }

  @Get('usage')
  usage(@CurrentAccess() access: Access, @Query() q: UsageQueryDto) {
    return this.corporate.usage(access, q);
  }

  @Get('trend')
  trend(@CurrentAccess() access: Access, @Query() q: TrendQueryDto) {
    return this.corporate.trend(access, q);
  }

  @Get('companies/:id/statement')
  async statement(@CurrentAccess() access: Access, @Id() id: string, @Query() q: StatementQueryDto, @Res() res: Response) {
    const file = await this.corporate.statement(access, id, q, await requestLanguage());
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: 'corporate-statement', meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }
}

/** Satış terminali: cihaz anahtarı + personel oturumu. */
@Controller('pos/corporate')
@Public()
export class CorporateTerminalController {
  constructor(
    private readonly auth: PosAuthService,
    private readonly corporate: CorporateService,
  ) {}

  @Post('lookup')
  @HttpCode(200)
  async lookup(@Headers('authorization') a: H, @Headers('x-pos-session') s: H, @Body() dto: LookupDto) {
    return this.corporate.lookup(await this.auth.staff(a, s), dto);
  }
}
