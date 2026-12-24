/** Nakit sınırı ayarı ve sınırı aşan nakit kayıtları (docs/pos-8.md "Nakit sınırı"). */
import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CASH_MODES, type CashMode } from './cash-limit';
import { CashLimitsService } from './cash-limits.service';

const MAX = 1_000_000_000;

export class CashLimitsQuery {
  @IsUUID() businessId!: string;
}

export class SingleLimitDto {
  @IsIn(CASH_MODES) mode!: CashMode;
  /** Kuruş. Kapalıyken gerekmez; gönderilirse saklanır. */
  @ValidateIf((o: SingleLimitDto) => o.mode !== 'OFF' || o.limit != null) @IsInt() @Min(1) @Max(MAX) limit?: number | null;
}

export class PutCashLimitsDto {
  @IsUUID() businessId!: string;
  /** Verilirse yalnız o şubenin sınırıdır. */
  @IsOptional() @IsUUID() branchId?: string;
  /** Verilmeyen alan değişmez. `null`: şubede işletmenin sınırına döner, işletmede kapanır. */
  @ValidateIf((_o, v) => v !== undefined && v !== null) @ValidateNested() @Type(() => SingleLimitDto) single?: SingleLimitDto | null;
  /** Kuruş; 0 kapalı. */
  @ValidateIf((_o, v) => v !== undefined && v !== null) @IsInt() @Min(0) @Max(MAX) tillLimit?: number | null;
}

export class CashBreachQuery {
  @IsUUID() branchId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
}

@Controller('pos-admin/cash-limits')
export class CashLimitsController {
  constructor(private readonly service: CashLimitsService) {}

  @Get() @RequirePermission('POS_MANAGE')
  get(@CurrentAccess() a: Access, @Query() q: CashLimitsQuery) { return this.service.get(a, q.businessId); }

  @Put() @RequirePermission('POS_MANAGE')
  put(@CurrentAccess() a: Access, @Body() b: PutCashLimitsDto) { return this.service.put(a, b); }

  @Get('breaches') @RequirePermission('POS_REPORTS_VIEW')
  breaches(@CurrentAccess() a: Access, @Query() q: CashBreachQuery) { return this.service.breaches(a, q); }
}
