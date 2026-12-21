import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AckFileUploadInterceptor } from '../ack-documents/ack-file-upload.interceptor';
import type { UploadedDocumentFile } from '../ack-documents/ack-documents.service';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { CertificateVerifyQueryDto, CourseListQueryDto, CreateCourseDto, LessonDto, LessonOrderDto, QuestionsDto, QuizAnswerDto, TrainingReportQueryDto, UpdateCourseDto } from './training.dto';
import { TrainingService } from './training.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

function sendFile(res: Response, file: { data: Buffer; mime: string; name: string }, disposition: 'inline' | 'attachment' = 'inline') {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(file.data.length));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.end(file.data);
}

/** Personel: kendi eğitimleri. İzin istemez; kişi yalnız hedef kitlesinde olduğu kursları görür. */
@Controller('training/my')
export class MyTrainingController {
  constructor(private readonly service: TrainingService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.service.my(access);
  }

  @Get('certificates/:certId/pdf')
  async certificate(@CurrentAccess() access: Access, @Id('certId') certId: string, @Res() res: Response) {
    sendFile(res, await this.service.certificateFile(access, certId, await requestLanguage()));
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.myDetail(access, id);
  }

  @Get(':id/lessons/:lessonId/file')
  async file(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string, @Res() res: Response) {
    sendFile(res, await this.service.myLessonFile(access, id, lessonId));
  }

  @Post(':id/lessons/:lessonId/done')
  @HttpCode(200)
  lessonDone(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string) {
    return this.service.myLessonDone(access, id, lessonId);
  }

  @Post(':id/quiz')
  @HttpCode(200)
  quiz(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: QuizAnswerDto) {
    return this.service.myQuiz(access, id, dto);
  }

  @Post(':id/restart')
  @HttpCode(200)
  restart(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.myRestart(access, id);
  }
}

/**
 * Yönetici: kurslar, dersler, sınav, rapor ve sertifikalar. Yazma
 * PERSONNEL_MANAGE ister; okuma PERSONNEL_VIEW ya da PERSONNEL_MANAGE
 * (serviste denetlenir, kişi kapsamına göre süzülür).
 */
@Controller('training')
export class TrainingController {
  constructor(private readonly service: TrainingService) {}

  @Get('options')
  options(@CurrentAccess() access: Access) {
    return this.service.options(access);
  }

  /** Tamamlama raporu. `format`: json (varsayılan), csv, pdf. */
  @Get('report')
  async report(@CurrentAccess() access: Access, @Query() q: TrainingReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const r = await this.service.report(access, q);
    if (q.format === 'csv') {
      const f = this.service.reportCsv(r, await requestLanguage());
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      return f.body;
    }
    if (q.format === 'pdf') {
      const f = await this.service.reportPdf(r, await requestLanguage());
      sendFile(res, { data: f.data, mime: 'application/pdf', name: f.filename }, 'attachment');
      return;
    }
    return r;
  }

  @Get('certificates/verify')
  verify(@CurrentAccess() access: Access, @Query() q: CertificateVerifyQueryDto) {
    return this.service.verify(access, q.number);
  }

  @Get('certificates/:certId/pdf')
  async certificate(@CurrentAccess() access: Access, @Id('certId') certId: string, @Res() res: Response) {
    sendFile(res, await this.service.certificateFile(access, certId, await requestLanguage()));
  }

  @Post('certificates/:certId/revoke')
  @HttpCode(200)
  @RequirePermission('PERSONNEL_MANAGE')
  revoke(@CurrentAccess() access: Access, @Id('certId') certId: string) {
    return this.service.revoke(access, certId);
  }

  @Get('courses')
  list(@CurrentAccess() access: Access, @Query() q: CourseListQueryDto) {
    return this.service.list(access, q.status);
  }

  @Post('courses')
  @RequirePermission('PERSONNEL_MANAGE')
  create(@CurrentAccess() access: Access, @Body() dto: CreateCourseDto) {
    return this.service.create(access, dto);
  }

  @Get('courses/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Put('courses/:id')
  @RequirePermission('PERSONNEL_MANAGE')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCourseDto) {
    return this.service.update(access, id, dto);
  }

  @Delete('courses/:id')
  @HttpCode(204)
  @RequirePermission('PERSONNEL_MANAGE')
  async remove(@CurrentAccess() access: Access, @Id() id: string) {
    await this.service.remove(access, id);
  }

  @Post('courses/:id/publish')
  @HttpCode(200)
  @RequirePermission('PERSONNEL_MANAGE')
  publish(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.publish(access, id);
  }

  @Post('courses/:id/archive')
  @HttpCode(200)
  @RequirePermission('PERSONNEL_MANAGE')
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id);
  }

  @Post('courses/:id/lessons')
  @RequirePermission('PERSONNEL_MANAGE')
  addLesson(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LessonDto) {
    return this.service.addLesson(access, id, dto);
  }

  @Put('courses/:id/lesson-order')
  @RequirePermission('PERSONNEL_MANAGE')
  order(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LessonOrderDto) {
    return this.service.orderLessons(access, id, dto.ids);
  }

  @Put('courses/:id/lessons/:lessonId')
  @RequirePermission('PERSONNEL_MANAGE')
  updateLesson(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string, @Body() dto: LessonDto) {
    return this.service.updateLesson(access, id, lessonId, dto);
  }

  @Delete('courses/:id/lessons/:lessonId')
  @HttpCode(204)
  @RequirePermission('PERSONNEL_MANAGE')
  async removeLesson(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string) {
    await this.service.removeLesson(access, id, lessonId);
  }

  @Post('courses/:id/lessons/:lessonId/file')
  @RequirePermission('PERSONNEL_MANAGE')
  @UseInterceptors(AckFileUploadInterceptor)
  attach(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string, @UploadedFile() file: UploadedDocumentFile | undefined) {
    return this.service.attachFile(access, id, lessonId, file);
  }

  @Get('courses/:id/lessons/:lessonId/file')
  async file(@CurrentAccess() access: Access, @Id() id: string, @Id('lessonId') lessonId: string, @Res() res: Response) {
    sendFile(res, await this.service.lessonFile(access, id, lessonId));
  }

  @Put('courses/:id/questions')
  @RequirePermission('PERSONNEL_MANAGE')
  questions(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: QuestionsDto) {
    return this.service.setQuestions(access, id, dto);
  }

  @Post('courses/:id/people/:membershipId/reset-attempts')
  @HttpCode(200)
  @RequirePermission('PERSONNEL_MANAGE')
  resetAttempts(@CurrentAccess() access: Access, @Id() id: string, @Id('membershipId') membershipId: string) {
    return this.service.resetAttempts(access, id, membershipId);
  }
}

export const TRAINING_CONTROLLERS = [MyTrainingController, TrainingController];
