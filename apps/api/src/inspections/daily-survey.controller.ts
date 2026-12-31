import { Body, Controller, Get, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { SubmitSurveyDto, SurveyIssuesQueryDto, SurveySummaryQueryDto, SurveyTaskDto } from './daily-survey.dto';
import { DailySurveyService } from './daily-survey.service';

/** Günlük anket (u-personel). Doldurmak izin istemez; özet denetim izni ister (serviste). */
@Controller('inspection-surveys')
export class DailySurveyController {
  constructor(private readonly service: DailySurveyService) {}

  @Get('my')
  my(@CurrentAccess() access: Access) {
    return this.service.my(access);
  }

  @Post('my')
  submit(@CurrentAccess() access: Access, @Body() dto: SubmitSurveyDto) {
    return this.service.submit(access, dto);
  }

  @Get('summary')
  summary(@CurrentAccess() access: Access, @Query() q: SurveySummaryQueryDto) {
    return this.service.summary(access, q);
  }

  /** Aynı şubede tekrar tekrar "Hayır" denen sorular ve görevlerinin sonucu. */
  @Get('issues')
  issues(@CurrentAccess() access: Access, @Query() q: SurveyIssuesQueryDto) {
    return this.service.issues(access, q);
  }

  @Post('tasks')
  createTask(@CurrentAccess() access: Access, @Body() dto: SurveyTaskDto) {
    return this.service.createTask(access, dto);
  }
}
