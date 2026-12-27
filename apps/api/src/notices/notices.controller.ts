import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { requestLanguage } from '../i18n/language';
import { AnnouncementImageInterceptor } from './announcement-image-storage';
import { AnnouncementsService, UploadedImage } from './announcements.service';
import {
  AnnouncementAudienceDto,
  AnnouncementListQueryDto,
  AnnouncementTemplateDto,
  CreateAnnouncementDto,
  LateListQueryDto,
  NoticeLogQueryDto,
  SaveTemplateFromAnnouncementDto,
  SendAnnouncementDto,
  TemplateListQueryDto,
  UpdateAnnouncementDto,
  UpdateReminderPolicyDto,
} from './notices.dto';
import { ReminderPolicyService } from './reminder-policy.service';
import { RemindersService } from './reminders.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

function sendImage(res: Response, file: { data: Buffer; mime: string; name: string }) {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(file.data.length));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.end(file.data);
}

/** Otomatik hatırlatma ayarları ve çalışanın vardiya onayı. */
@Controller()
export class ReminderSettingsController {
  constructor(
    private readonly policies: ReminderPolicyService,
    private readonly reminders: RemindersService,
  ) {}

  @Get('reminder-settings')
  list(@CurrentAccess() access: Access) {
    return this.policies.list(access);
  }

  @Put('reminder-settings/:businessId')
  update(@CurrentAccess() access: Access, @Id('businessId') businessId: string, @Body() dto: UpdateReminderPolicyDto) {
    return this.policies.update(access, businessId, dto);
  }

  /** Çalışan kendi vardiyasını gördüğünü onaylar (izin istemez; yalnızca kendi vardiyası). */
  @Post('shifts/:id/confirm')
  @HttpCode(200)
  confirm(@CurrentAccess() access: Access, @Id() id: string) {
    return this.policies.confirmShift(access, id);
  }

  /** Bugün geç kalanlar ve giriş yapmayanlar (canlı ekran). */
  @Get('attendance/late')
  late(@CurrentAccess() access: Access, @Query() q: LateListQueryDto) {
    return this.reminders.lateList(access, q);
  }

  /** Giriş yapmayana elle hatırlatma (vardiya başına 15 dakikada bir). */
  @Post('attendance/late/:shiftId/remind')
  @HttpCode(200)
  @RequirePermission('ATTENDANCE_MANAGE')
  remind(@CurrentAccess() access: Access, @Id('shiftId') shiftId: string) {
    return this.reminders.remindNotStarted(access, shiftId);
  }

  /** Kendiliğinden giden bildirimlerin günlüğü. */
  @Get('notice-log')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  log(@CurrentAccess() access: Access, @Query() q: NoticeLogQueryDto) {
    return this.reminders.log(access, q);
  }

  /** Bir kişiye giden son otomatik bildirimler (personel kartı). */
  @Get('notice-log/members/:membershipId')
  personLog(@CurrentAccess() access: Access, @Id('membershipId') membershipId: string) {
    return this.reminders.personLog(access, membershipId);
  }
}

/** Personel: kendisine gelen duyurular. İzin istemez; herkes yalnızca kendisine gelenleri görür. */
@Controller('announcements/my')
export class MyAnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.service.my(access);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.myDetail(access, id);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.myRead(access, id);
  }

  @Get(':id/image')
  async image(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendImage(res, await this.service.myImage(access, id));
  }
}

/** Duyuru şablonları. */
@Controller('announcements/templates')
export class AnnouncementTemplatesController {
  constructor(private readonly service: AnnouncementsService) {}

  @Get()
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: TemplateListQueryDto) {
    return this.service.templates(access, q.archived === 'true');
  }

  @Post()
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: AnnouncementTemplateDto) {
    return this.service.createTemplate(access, dto);
  }

  @Put(':id')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: AnnouncementTemplateDto) {
    return this.service.updateTemplate(access, id, dto);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveTemplate(access, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveTemplate(access, id, false);
  }

  @Post(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  @UseInterceptors(AnnouncementImageInterceptor)
  setImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedImage | undefined) {
    return this.service.setTemplateImage(access, id, file);
  }

  @Delete(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  removeImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeTemplateImage(access, id);
  }

  @Get(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  async image(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendImage(res, await this.service.templateImage(access, id));
  }
}

/** Yönetici: duyuru hazırlama, gönderme, zamanlama ve okundu bilgisi. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  @Get('options')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  options(@CurrentAccess() access: Access) {
    return this.service.options(access);
  }

  /** Seçilen hedef kitle kaç kişiye gider (canlı sayı). */
  @Post('audience-preview')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  preview(@CurrentAccess() access: Access, @Body() dto: AnnouncementAudienceDto) {
    return this.service.preview(access, dto);
  }

  @Get()
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  list(@CurrentAccess() access: Access, @Query() q: AnnouncementListQueryDto) {
    return this.service.list(access, q);
  }

  @Post()
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateAnnouncementDto) {
    return this.service.create(access, dto);
  }

  @Get(':id')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Put(':id')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateAnnouncementDto) {
    return this.service.update(access, id, dto);
  }

  /** Taslak ve gönderilmiş duyuru silinir; zamanlanmış duyurunun önce zamanlaması kaldırılır. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  async remove(@CurrentAccess() access: Access, @Id() id: string) {
    await this.service.remove(access, id);
  }

  @Post(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  @UseInterceptors(AnnouncementImageInterceptor)
  setImage(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedImage | undefined) {
    return this.service.setImage(access, id, file);
  }

  @Delete(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  removeImage(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeImage(access, id);
  }

  @Get(':id/image')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  async image(@CurrentAccess() access: Access, @Id() id: string, @Res() res: Response) {
    sendImage(res, await this.service.image(access, id));
  }

  /** Hemen gönder ya da `sendAt` ile ileri bir zamana zamanla. */
  @Post(':id/send')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  send(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SendAnnouncementDto) {
    return this.service.send(access, id, dto.sendAt);
  }

  /** Zamanlamayı kaldırır; duyuru taslağa döner. */
  @Post(':id/unschedule')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  unschedule(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancelSchedule(access, id);
  }

  /** Okumayanlara hatırlatma (6 saatte bir). */
  @Post(':id/remind')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  remind(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remind(access, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id, false);
  }

  @Post(':id/duplicate')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  duplicate(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.duplicate(access, id);
  }

  @Post(':id/save-template')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  saveTemplate(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveTemplateFromAnnouncementDto) {
    return this.service.saveAsTemplate(access, id, dto.name);
  }

  /** Okundu bilgisi (CSV). */
  @Get(':id/receipts.csv')
  @RequirePermission('ANNOUNCEMENT_MANAGE')
  async receipts(@CurrentAccess() access: Access, @Id() id: string, @Res({ passthrough: true }) res: Response) {
    const out = await this.service.receiptsCsv(access, id, await requestLanguage());
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return out.content;
  }
}
