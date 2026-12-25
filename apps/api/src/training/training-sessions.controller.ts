import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import {
  AttendeeScoreDto,
  CancelSessionDto,
  CodeCheckInDto,
  CreateNeedDto,
  CreateSessionDto,
  FeedbackDto,
  InviteDto,
  MyNeedDto,
  NeedListQueryDto,
  PanelCheckInDto,
  RespondDto,
  SessionListQueryDto,
  UpdateNeedDto,
  UpdateSessionDto,
} from './training-sessions.dto';
import { TrainingSessionService } from './training-sessions.service';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Takvim daveti (.ics): telefon takvimine eklenir. */
function sendIcs(res: Response, f: { filename: string; body: string }) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
  return f.body;
}

/** Personel: davet edildiği oturumlar, yanıt, kodla yoklama, değerlendirme. İzin istemez. */
@Controller('training-sessions/my')
export class MyTrainingSessionsController {
  constructor(private readonly service: TrainingSessionService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.service.my(access);
  }

  @Get(':id/ics')
  async ics(@CurrentAccess() access: Access, @Id() id: string, @Res({ passthrough: true }) res: Response) {
    return sendIcs(res, await this.service.myIcs(access, id, await requestLanguage()));
  }

  @Post('check-in')
  @HttpCode(200)
  checkIn(@CurrentAccess() access: Access, @Body() dto: CodeCheckInDto) {
    return this.service.codeCheckIn(access, dto.code);
  }

  @Post(':id/respond')
  @HttpCode(200)
  respond(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RespondDto) {
    return this.service.respond(access, id, dto);
  }

  @Post(':id/feedback')
  @HttpCode(200)
  feedback(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: FeedbackDto) {
    return this.service.feedback(access, id, dto);
  }
}

/** Yönetici: oturumlar (PERSONNEL_VIEW / PERSONNEL_MANAGE; kapsam serviste denetlenir). */
@Controller('training-sessions')
export class TrainingSessionsController {
  constructor(private readonly service: TrainingSessionService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: SessionListQueryDto) {
    return this.service.list(access, q);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateSessionDto) {
    return this.service.create(access, dto);
  }

  @Get(':id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.detail(access, id);
  }

  @Get(':id/ics')
  async ics(@CurrentAccess() access: Access, @Id() id: string, @Res({ passthrough: true }) res: Response) {
    return sendIcs(res, await this.service.ics(access, id, await requestLanguage()));
  }

  @Put(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateSessionDto) {
    return this.service.update(access, id, dto);
  }

  @Post(':id/invite')
  @HttpCode(200)
  invite(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: InviteDto) {
    return this.service.invite(access, id, dto);
  }

  @Delete(':id/attendees/:membershipId')
  removeAttendee(@CurrentAccess() access: Access, @Id() id: string, @Id('membershipId') membershipId: string) {
    return this.service.removeAttendee(access, id, membershipId);
  }

  /** Katılanın puanı (0-100). Oturum bittikten sonra da düzeltilir; belgesindeki puan da değişir. */
  @Put(':id/attendees/:membershipId/score')
  score(@CurrentAccess() access: Access, @Id() id: string, @Id('membershipId') membershipId: string, @Body() dto: AttendeeScoreDto) {
    return this.service.setScore(access, id, membershipId, dto.score);
  }

  @Post(':id/check-in')
  @HttpCode(200)
  checkIn(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PanelCheckInDto) {
    return this.service.panelCheckIn(access, id, dto);
  }

  @Post(':id/code')
  @HttpCode(200)
  code(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.newCode(access, id);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.close(access, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CancelSessionDto) {
    return this.service.cancel(access, id, dto);
  }
}

/** Personel: kendi eğitim ihtiyaçları. İzin istemez. */
@Controller('training-needs/my')
export class MyTrainingNeedsController {
  constructor(private readonly service: TrainingSessionService) {}

  @Get()
  list(@CurrentAccess() access: Access) {
    return this.service.myNeeds(access);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: MyNeedDto) {
    return this.service.createMyNeed(access, dto);
  }
}

/** Yönetici: eğitim ihtiyaçları ve şube özeti. */
@Controller('training-needs')
export class TrainingNeedsController {
  constructor(private readonly service: TrainingSessionService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: NeedListQueryDto) {
    return this.service.needs(access, q);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateNeedDto) {
    return this.service.createNeed(access, dto);
  }

  @Put(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateNeedDto) {
    return this.service.updateNeed(access, id, dto);
  }
}

export const TRAINING_SESSION_CONTROLLERS = [MyTrainingSessionsController, TrainingSessionsController, MyTrainingNeedsController, TrainingNeedsController];
