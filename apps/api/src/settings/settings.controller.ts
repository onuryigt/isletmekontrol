import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { LOGO_MAX_BYTES, sendStoredFile, singleFileUpload, TAX_CERTIFICATE_MAX_BYTES } from '../account/account-files';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { HolidayPolicyDto, SpecialDayDto, WorkingHoursDto } from './settings.dto';
import { SettingsService } from './settings.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const Day = () => Param('date', { transform: (v: string) => { if (!DAY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new BadRequestException('Gün YYYY-AA-GG biçiminde olmalı.'); return v; } });

/** Ayarlar merkezi, işletme logosu ve şube çalışma saatleri (54. aşama). */
@Controller()
export class SettingsController {
  constructor(private readonly service: SettingsService) {}

  /** Ayar kartlarının sayıları ve son değişiklikler. Panel ayar ekranını görebilen herkes. */
  @Get('settings/overview')
  overview(@CurrentAccess() access: Access) {
    return this.service.overview(access);
  }

  @RequirePermission('BUSINESS_VIEW')
  @Get('businesses/:id/logo')
  async logo(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendStoredFile(res, await this.service.readLogo(access, id), 'private, max-age=300');
  }

  @RequirePermission('BUSINESS_UPDATE')
  @HttpCode(200)
  @Post('businesses/:id/logo')
  @UseInterceptors(singleFileUpload(LOGO_MAX_BYTES))
  uploadLogo(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file?: { buffer: Buffer; size: number }) {
    return this.service.uploadLogo(access, id, file);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Delete('businesses/:id/logo')
  removeLogo(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeLogo(access, id);
  }

  @RequirePermission('BUSINESS_VIEW')
  @Get('businesses/:id/tax-certificate')
  async taxCertificate(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendStoredFile(res, await this.service.readTaxCertificate(access, id));
  }

  @RequirePermission('BUSINESS_UPDATE')
  @HttpCode(200)
  @Post('businesses/:id/tax-certificate')
  @UseInterceptors(singleFileUpload(TAX_CERTIFICATE_MAX_BYTES))
  uploadTaxCertificate(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file?: { buffer: Buffer; size: number }) {
    return this.service.uploadTaxCertificate(access, id, file);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Delete('businesses/:id/tax-certificate')
  removeTaxCertificate(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeTaxCertificate(access, id);
  }

  @RequirePermission('BRANCH_VIEW')
  @Get('branches/:id/working-hours')
  workingHours(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.workingHours(access, id);
  }

  @RequirePermission('BRANCH_UPDATE')
  @Put('branches/:id/working-hours')
  setWorkingHours(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: WorkingHoursDto) {
    return this.service.setWorkingHours(access, id, dto);
  }

  /** u-merkez F4: resmi tatillerde kendiliğinden kapalı. */
  @RequirePermission('BRANCH_UPDATE')
  @Put('branches/:id/working-hours/holiday-policy')
  setHolidayPolicy(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: HolidayPolicyDto) {
    return this.service.setHolidayPolicy(access, id, dto);
  }

  /** u-merkez F4: "bu tatilde açığız" ya da "bu gün kapalıyız". */
  @RequirePermission('BRANCH_UPDATE')
  @Put('branches/:id/working-hours/special-days/:date')
  setSpecialDay(@CurrentAccess() access: Access, @Id() id: string, @Day() date: string, @Body() dto: SpecialDayDto) {
    return this.service.setSpecialDay(access, id, date, dto);
  }

  @RequirePermission('BRANCH_UPDATE')
  @Delete('branches/:id/working-hours/special-days/:date')
  removeSpecialDay(@CurrentAccess() access: Access, @Id() id: string, @Day() date: string) {
    return this.service.removeSpecialDay(access, id, date);
  }
}
