import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

import { Access } from '../../access/access';
import { CurrentAccess } from '../../common/decorators';
import { VAT_CADENCES, VatCadence } from './controls';
import { FinanceControlsService } from './controls.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const nullable = (_: unknown, v: unknown) => v !== null;

export class ControlBusinessQueryDto {
  @IsUUID() businessId!: string;
}

export class ControlSettingsDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(500) priceDeviationPct?: number;
  @IsOptional() @IsInt() @Min(1) @Max(500) costJumpPct?: number;
  @IsOptional() @IsIn(VAT_CADENCES) vatCadence?: VatCadence;
  @IsOptional() @IsInt() @Min(0) @Max(14) dueReminderDays?: number;
  /** k4-muhasebe B13: borçlu cariye e-posta (varsayılan kapalı). */
  @IsOptional() @IsBoolean() dueReminderEmail?: boolean;
  /** k4-muhasebe B13: borçlu cariye SMS (varsayılan kapalı). */
  @IsOptional() @IsBoolean() dueReminderSms?: boolean;
}

export class DueReminderSendsQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @IsUUID() partyId?: string;
}

export class PartyDueReminderDto {
  @IsBoolean() noDueReminder!: boolean;
}

export class VatLockQueryDto {
  @IsUUID() businessId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/, { message: 'Dönem YYYY-AA biçiminde olmalı.' }) period?: string;
}

export class VatLockDto {
  @IsUUID() businessId!: string;
  @Matches(/^\d{4}-\d{2}$/, { message: 'Dönem YYYY-AA biçiminde olmalı.' }) period!: string;
  @IsOptional() @ValidateIf(nullable) @IsString() @Length(0, 300) note?: string | null;
}

export class VatUnlockDto {
  @IsString() @Length(5, 300) reason!: string;
}

/** Muhasebe denetimleri (u-muhasebe): eşikler, fiyat sapması, KDV beyanname kilidi. İzin denetimi serviste. */
@Controller('finance')
export class FinanceControlsController {
  constructor(private readonly svc: FinanceControlsService) {}

  @Get('control-settings')
  settings(@CurrentAccess() access: Access, @Query() q: ControlBusinessQueryDto) {
    return this.svc.settings(access, q.businessId);
  }

  @Put('control-settings')
  save(@CurrentAccess() access: Access, @Body() dto: ControlSettingsDto) {
    const { businessId, ...rest } = dto;
    return this.svc.saveSettings(access, businessId, rest);
  }

  @Get('due-reminder-sends')
  dueReminderSends(@CurrentAccess() access: Access, @Query() q: DueReminderSendsQueryDto) {
    return this.svc.dueReminderSends(access, q.businessId, q.partyId);
  }

  /** k5-finans B13: başarısız ya da takılı gönderimi elle yeniden dene (FINANCE_MANAGE / FINANCE_APPROVE). */
  @Post('due-reminder-sends/:id/retry')
  @HttpCode(200)
  retryDueReminderSend(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.retryDueReminderSend(access, id);
  }

  @Put('parties/:id/due-reminder')
  partyDueReminder(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PartyDueReminderDto) {
    return this.svc.setPartyNoDueReminder(access, id, dto.noDueReminder);
  }

  @Get('invoices/:id/price-deviations')
  deviations(@CurrentAccess() access: Access, @Id() id: string) {
    return this.svc.invoiceDeviations(access, id);
  }

  @Get('vat-locks')
  vatLocks(@CurrentAccess() access: Access, @Query() q: VatLockQueryDto) {
    return this.svc.vatLocks(access, q.businessId, q.period);
  }

  @Post('vat-locks')
  lock(@CurrentAccess() access: Access, @Body() dto: VatLockDto) {
    return this.svc.lockVat(access, dto.businessId, dto.period, dto.note);
  }

  @Post('vat-locks/:id/unlock')
  @HttpCode(200)
  unlock(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: VatUnlockDto) {
    return this.svc.unlockVat(access, id, dto.reason);
  }
}
