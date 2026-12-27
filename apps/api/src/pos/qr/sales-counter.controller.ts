import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, type BranchScope } from '../delivery/settings';
import { readCounter, writeCounter } from './sales-counter';
import { SalesCounterDto } from './sales-counter.dto';

const Branch = () => Param('branchId', new ParseUUIDPipe());

/** Misafir menüsündeki "bugün satılan" sayacının şube ayarı. */
@Controller('pos/delivery/:branchId/sales-counter')
@RequirePermission('POS_MANAGE')
export class SalesCounterController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)));
  }
  @Get()
  read(@CurrentAccess() a: Access, @Branch() id: string) { return this.run(a, id, readCounter); }
  @Put()
  write(@CurrentAccess() a: Access, @Branch() id: string, @Body() dto: SalesCounterDto) { return this.run(a, id, (tx, s) => writeCounter(tx, s, a, dto)); }
}
