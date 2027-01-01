import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, BranchScope } from '../delivery/settings';
import { AccountingFailedQuery, AccountingMappingsDto, AccountingResendDto, AccountingSettingsDto } from './accounting.dto';
import { PosAccountingService } from './accounting.service';

const Branch = () => Param('branchId', new ParseUUIDPipe());

/** Muhasebe programına aktarım (şube yöneticisi; POS modülü açıkken POS_MANAGE). */
@Controller('pos/accounting/:branchId')
@RequirePermission('POS_MANAGE')
export class PosAccountingController {
  constructor(private readonly db: PrismaService, private readonly service: PosAccountingService) {}

  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async (tx) => fn(tx, await adminScope(tx, access, id)));
  }

  @Get()
  view(@CurrentAccess() a: Access, @Branch() b: string) {
    return this.run(a, b, (tx, s) => this.service.view(tx, s));
  }

  @Put('settings')
  settings(@CurrentAccess() a: Access, @Branch() b: string, @Body() dto: AccountingSettingsDto) {
    return this.run(a, b, (tx, s) => this.service.saveSettings(tx, s, a, dto));
  }

  @Put('mappings')
  mappings(@CurrentAccess() a: Access, @Branch() b: string, @Body() dto: AccountingMappingsDto) {
    return this.run(a, b, (tx, s) => this.service.saveMappings(tx, s, a, dto));
  }

  @Post('test')
  test(@CurrentAccess() a: Access, @Branch() b: string) {
    return this.run(a, b, (tx, s) => this.service.test(tx, s, a));
  }

  @Get('preview')
  preview(@CurrentAccess() a: Access, @Branch() b: string) {
    return this.run(a, b, (tx, s) => this.service.preview(tx, s));
  }

  /** Muhasebeye gitmeyen adisyonlar: gün gün sayı, istenen günün satırları ve nedenleri. */
  @Get('failed')
  failed(@CurrentAccess() a: Access, @Branch() b: string, @Query() q: AccountingFailedQuery) {
    return this.run(a, b, (tx, s) => this.service.failed(tx, s, q.day));
  }

  /** Yalnız seçilen başarısız kayıtları yeniden gönderir. */
  @Post('resend')
  async resend(@CurrentAccess() a: Access, @Branch() b: string, @Body() dto: AccountingResendDto) {
    const scope = await this.run(a, b, async (_tx, s) => s);
    return this.service.resend(scope, a, dto.items);
  }

  /** Şimdi aktar: bekleyen ve başarısız kayıtlar (deneme sınırı olmadan). */
  @Post('run')
  async transfer(@CurrentAccess() a: Access, @Branch() b: string) {
    const scope = await this.run(a, b, async (_tx, s) => s);
    return this.service.run(scope, 'MANUAL', a);
  }
}
