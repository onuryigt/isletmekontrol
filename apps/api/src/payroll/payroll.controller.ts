import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { SetPayRateDto } from './dto';
import { PayrollService } from './payroll.service';

/** Personel ücretleri (maliyet hesabı için). */
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @RequirePermission('PAYROLL_VIEW')
  @Get('rates')
  current(@CurrentAccess() access: Access) {
    return this.payroll.current(access);
  }

  @RequirePermission('PAYROLL_VIEW')
  @Get('members/:membershipId/rates')
  history(@CurrentAccess() access: Access, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    return this.payroll.history(access, membershipId);
  }

  @RequirePermission('PAYROLL_MANAGE')
  @Post('members/:membershipId/rates')
  set(@CurrentAccess() access: Access, @Param('membershipId', ParseUUIDPipe) membershipId: string, @Body() dto: SetPayRateDto) {
    return this.payroll.set(access, membershipId, dto);
  }

  @RequirePermission('PAYROLL_MANAGE')
  @Delete('rates/:id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.remove(access, id);
  }
}
