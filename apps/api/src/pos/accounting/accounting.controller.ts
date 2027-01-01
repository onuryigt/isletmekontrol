import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';

import type { Access } from '../../access/access';
import type { PermissionKey } from '../../access/permissions';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, BranchScope } from '../delivery/settings';
import { AccountingFailedQuery, AccountingMappingsDto, AccountingResendDto, AccountingSettingsDto } from './accounting.dto';
import { PosAccountingService } from './accounting.service';

const Branch = () => Param('branchId', new ParseUUIDPipe());

/** Aktarımı izleyip gönderebilenler: kasayı ya da şubenin giderlerini yöneten. */
const SENDERS = ['POS_MANAGE', 'FINANCE_MANAGE'] as const;

/**
 * Muhasebe programına aktarım. Bağlantı ve hesap eşleme kasayı yönetenindir
 * (POS_MANAGE); listeyi görme ve gönderme muhasebeciye de açıktır, izin şube
 * kapsamıyla `run` içinde denetlenir.
 */
@Controller('pos/accounting/:branchId')
export class PosAccountingController {
  constructor(private readonly db: PrismaService, private readonly service: PosAccountingService) {}

  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>, anyOf: readonly PermissionKey[] = SENDERS) {
    return this.db.run(access, async (tx) => fn(tx, await adminScope(tx, access, id, anyOf)));
  }

  @Get()
  view(@CurrentAccess() a: Access, @Branch() b: string) {
    return this.run(a, b, async (tx, s) => ({ ...(await this.service.view(tx, s)), canManage: a.coversBranch('POS_MANAGE', { id: s.branchId, businessId: s.businessId }) }));
  }

  @Put('settings')
  @RequirePermission('POS_MANAGE')
  settings(@CurrentAccess() a: Access, @Branch() b: string, @Body() dto: AccountingSettingsDto) {
    return this.run(a, b, (tx, s) => this.service.saveSettings(tx, s, a, dto), ['POS_MANAGE']);
  }

  @Put('mappings')
  @RequirePermission('POS_MANAGE')
  mappings(@CurrentAccess() a: Access, @Branch() b: string, @Body() dto: AccountingMappingsDto) {
    return this.run(a, b, (tx, s) => this.service.saveMappings(tx, s, a, dto), ['POS_MANAGE']);
  }

  @Post('test')
  @RequirePermission('POS_MANAGE')
  test(@CurrentAccess() a: Access, @Branch() b: string) {
    return this.run(a, b, (tx, s) => this.service.test(tx, s, a), ['POS_MANAGE']);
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
