import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { LOGO_MAX_BYTES, sendStoredFile, singleFileUpload, TAX_CERTIFICATE_MAX_BYTES } from '../account/account-files';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { WorkingHoursDto } from './settings.dto';
import { SettingsService } from './settings.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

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
}
