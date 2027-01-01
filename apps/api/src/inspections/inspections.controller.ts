import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { TaskPhotoUploadInterceptor } from '../workforce/task-photo-upload.interceptor';
import { InspectionAppealsService } from './inspection-appeals.service';
import { InspectionLibraryService } from './inspection-library.service';
import { InspectionResponsesService } from './inspection-responses.service';
import { InspectionReportsService } from './inspection-reports.service';
import {
  AnswerDto,
  ArchivedQueryDto,
  BulkQuestionsDto,
  CompleteInspectionDto,
  CorrectiveTaskDto,
  CreateAppealDto,
  CreateInspectionDto,
  DecideAppealDto,
  InspectionListQueryDto,
  QuestionQueryDto,
  ReasonDto,
  ReorderDto,
  RepeatQueryDto,
  ReportQueryDto,
  ResponseNoteDto,
  SaveFormDto,
  SaveQuestionDto,
  SaveScheduleDto,
  SaveSectionDto,
  ScheduleQueryDto,
  SignInspectionDto,
  UpdateInspectionDto,
} from './inspections.dto';
import { InspectionsService, UploadedPhoto } from './inspections.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

interface ExportFile {
  filename: string;
  mime: string;
  body: Buffer | string;
}

function send(res: Response, file: ExportFile) {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.end(file.body);
}

/**
 * Operasyon denetimi (44. aşama, çekirdek özellik). Üç izin vardır:
 * INSPECTION_MANAGE (soru bankası, formlar, plan, düzeltici görev),
 * INSPECTION_PERFORM (denetim yapma) ve INSPECTION_VIEW (sonuç ve rapor).
 * Uçların çoğu bu izinlerden herhangi biriyle açılır; hangi şubede neyin
 * yapılabildiği serviste, şube kapsamıyla denetlenir.
 */
@Controller('inspections')
export class InspectionsController {
  constructor(
    private readonly library: InspectionLibraryService,
    private readonly inspections: InspectionsService,
    private readonly reports: InspectionReportsService,
    private readonly appeals: InspectionAppealsService,
    private readonly responses: InspectionResponsesService,
  ) {}

  @Get('meta')
  meta(@CurrentAccess() access: Access) {
    return this.library.meta(access);
  }

  @Get('auditors')
  auditors(@CurrentAccess() access: Access, @Query('branchId', new ParseUUIDPipe()) branchId: string) {
    return this.library.auditors(access, branchId);
  }

  // --- Bölümler ---

  @Get('sections')
  sections(@CurrentAccess() access: Access, @Query() q: ArchivedQueryDto) {
    return this.library.sections(access, q.includeArchived);
  }

  @Post('sections')
  createSection(@CurrentAccess() access: Access, @Body() dto: SaveSectionDto) {
    return this.library.createSection(access, dto);
  }

  @Post('sections/reorder')
  @HttpCode(200)
  reorderSections(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.library.reorderSections(access, dto);
  }

  @Patch('sections/:id')
  updateSection(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveSectionDto) {
    return this.library.updateSection(access, id, dto);
  }

  @Post('sections/:id/archive')
  @HttpCode(200)
  archiveSection(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveSection(access, id, true);
  }

  @Post('sections/:id/restore')
  @HttpCode(200)
  restoreSection(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveSection(access, id, false);
  }

  // --- Soru bankası ---

  @Get('questions')
  questions(@CurrentAccess() access: Access, @Query() q: QuestionQueryDto) {
    return this.library.questions(access, q);
  }

  @Post('questions')
  createQuestion(@CurrentAccess() access: Access, @Body() dto: SaveQuestionDto) {
    return this.library.createQuestion(access, dto);
  }

  @Post('questions/bulk')
  bulkQuestions(@CurrentAccess() access: Access, @Body() dto: BulkQuestionsDto) {
    return this.library.bulkQuestions(access, dto);
  }

  @Post('questions/reorder')
  @HttpCode(200)
  reorderQuestions(@CurrentAccess() access: Access, @Body() dto: ReorderDto) {
    return this.library.reorderQuestions(access, dto);
  }

  @Patch('questions/:id')
  updateQuestion(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveQuestionDto) {
    return this.library.updateQuestion(access, id, dto);
  }

  @Post('questions/:id/archive')
  @HttpCode(200)
  archiveQuestion(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveQuestion(access, id, true);
  }

  @Post('questions/:id/restore')
  @HttpCode(200)
  restoreQuestion(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveQuestion(access, id, false);
  }

  // --- Formlar ---

  @Get('forms')
  forms(@CurrentAccess() access: Access, @Query() q: ArchivedQueryDto) {
    return this.library.forms(access, q.includeArchived);
  }

  @Get('forms/:id')
  form(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.form(access, id);
  }

  @Post('forms')
  createForm(@CurrentAccess() access: Access, @Body() dto: SaveFormDto) {
    return this.library.createForm(access, dto);
  }

  @Patch('forms/:id')
  updateForm(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveFormDto) {
    return this.library.updateForm(access, id, dto);
  }

  @Post('forms/:id/duplicate')
  duplicateForm(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.duplicateForm(access, id);
  }

  @Post('forms/:id/archive')
  @HttpCode(200)
  archiveForm(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveForm(access, id, true);
  }

  @Post('forms/:id/restore')
  @HttpCode(200)
  restoreForm(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveForm(access, id, false);
  }

  // --- Plan (zamanlanmış denetimler) ---

  @Get('schedules')
  schedules(@CurrentAccess() access: Access, @Query() q: ScheduleQueryDto) {
    return this.library.schedules(access, q);
  }

  @Post('schedules')
  createSchedule(@CurrentAccess() access: Access, @Body() dto: SaveScheduleDto) {
    return this.library.createSchedule(access, dto);
  }

  @Patch('schedules/:id')
  updateSchedule(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SaveScheduleDto) {
    return this.library.updateSchedule(access, id, dto);
  }

  @Post('schedules/:id/archive')
  @HttpCode(200)
  archiveSchedule(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveSchedule(access, id, true);
  }

  @Post('schedules/:id/restore')
  @HttpCode(200)
  restoreSchedule(@CurrentAccess() access: Access, @Id() id: string) {
    return this.library.archiveSchedule(access, id, false);
  }

  // --- Rapor ---

  @Get('report')
  report(@CurrentAccess() access: Access, @Query() q: ReportQueryDto) {
    return this.reports.report(access, q);
  }

  /** Bir şubede üst üste kalan maddeler. */
  @Get('repeat-fails')
  repeatFails(@CurrentAccess() access: Access, @Query() q: RepeatQueryDto) {
    return this.reports.repeats(access, q);
  }

  @Get('report/export')
  async reportExport(@CurrentAccess() access: Access, @Query() q: ReportQueryDto, @Res() res: Response) {
    send(res, await this.reports.export(access, q, undefined, await requestLanguage()));
  }

  // --- Denetimler ---

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: InspectionListQueryDto) {
    return this.inspections.list(access, q);
  }

  @Get('export')
  async listExport(@CurrentAccess() access: Access, @Query() q: InspectionListQueryDto, @Res() res: Response) {
    send(res, await this.inspections.exportList(access, q));
  }

  /** Personel ekranı: bana düşen açık denetimler ve başlatabileceklerim. */
  @Get('my')
  my(@CurrentAccess() access: Access) {
    return this.inspections.my(access);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateInspectionDto) {
    return this.inspections.create(access, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.inspections.detail(access, id);
  }

  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateInspectionDto) {
    return this.inspections.update(access, id, dto);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(@CurrentAccess() access: Access, @Id() id: string) {
    return this.inspections.start(access, id);
  }

  @Patch(':id/answers/:answerId')
  answer(@CurrentAccess() access: Access, @Id() id: string, @Id('answerId') answerId: string, @Body() dto: AnswerDto) {
    return this.inspections.answer(access, id, answerId, dto);
  }

  /** Soruya fotoğraf (`multipart/form-data`, alan adı `photo`). */
  @Post(':id/answers/:answerId/photos')
  @UseInterceptors(TaskPhotoUploadInterceptor)
  addPhoto(@CurrentAccess() access: Access, @Id() id: string, @Id('answerId') answerId: string, @UploadedFile() file: UploadedPhoto | undefined) {
    return this.inspections.addPhoto(access, id, answerId, file);
  }

  @Get(':id/photos/:photoId')
  async photo(@CurrentAccess() access: Access, @Id() id: string, @Id('photoId') photoId: string, @Res() res: Response) {
    const file = await this.inspections.photoFile(access, id, photoId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }

  @Delete(':id/photos/:photoId')
  @HttpCode(204)
  async removePhoto(@CurrentAccess() access: Access, @Id() id: string, @Id('photoId') photoId: string) {
    await this.inspections.removePhoto(access, id, photoId);
  }

  @Get(':id/people')
  people(@CurrentAccess() access: Access, @Id() id: string) {
    return this.inspections.people(access, id);
  }

  @Post(':id/answers/:answerId/task')
  correctiveTask(@CurrentAccess() access: Access, @Id() id: string, @Id('answerId') answerId: string, @Body() dto: CorrectiveTaskDto) {
    return this.inspections.correctiveTask(access, id, answerId, dto);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CompleteInspectionDto) {
    return this.inspections.complete(access, id, dto);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.inspections.reopen(access, id, dto);
  }

  /** Şube tamamlanan denetimin maddesine not yazar; boş not kaldırır. */
  @Put(':id/answers/:answerId/response')
  respond(@CurrentAccess() access: Access, @Id() id: string, @Id('answerId') answerId: string, @Body() dto: ResponseNoteDto) {
    return this.responses.note(access, id, answerId, dto);
  }

  /** Şubenin maddeye fotoğrafı (`multipart/form-data`, alan adı `photo`); `DELETE :id/photos/:photoId` ile kaldırılır. */
  @Post(':id/answers/:answerId/response/photos')
  @UseInterceptors(TaskPhotoUploadInterceptor)
  respondPhoto(@CurrentAccess() access: Access, @Id() id: string, @Id('answerId') answerId: string, @UploadedFile() file: UploadedPhoto | undefined) {
    return this.responses.photo(access, id, answerId, file);
  }

  /** Şube ya da denetimi yapan sonucu imzalar. */
  @Post(':id/signatures')
  sign(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SignInspectionDto) {
    return this.responses.sign(access, id, dto);
  }

  /** Şube tamamlanan denetime gerekçeyle itiraz eder. */
  @Post(':id/appeals')
  appeal(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateAppealDto) {
    return this.appeals.create(access, id, dto);
  }

  /** Denetimi yapmamış bir yönetici itirazı kabul eder (yanıtı düzeltir, puan yenilenir) ya da reddeder. */
  @Post(':id/appeals/:appealId/decide')
  @HttpCode(200)
  decideAppeal(@CurrentAccess() access: Access, @Id() id: string, @Id('appealId') appealId: string, @Body() dto: DecideAppealDto) {
    return this.appeals.decide(access, id, appealId, dto);
  }

  @Post(':id/appeals/:appealId/withdraw')
  @HttpCode(200)
  withdrawAppeal(@CurrentAccess() access: Access, @Id() id: string, @Id('appealId') appealId: string) {
    return this.appeals.withdraw(access, id, appealId);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.inspections.cancel(access, id, dto);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.inspections.archive(access, id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.inspections.archive(access, id, false);
  }
}
