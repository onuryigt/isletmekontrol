import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { requestLanguage } from '../i18n/language';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { LIMITS, RateLimit } from '../common/rate-limit';
import { KioskService } from './kiosk.service';
import { AttendanceGapsService } from './attendance-gaps.service';
import { AttendanceService } from './attendance.service';
import { AvailabilityService } from './availability.service';
import { BreaksService } from './breaks.service';
import {
  ApplyOpenShiftDto,
  ApplyShiftTemplateDto,
  CopyShiftWeekDto,
  SaveLaborTargetDto,
  OpeningTimesQueryDto,
  SolePeopleQueryDto,
  ShiftWeekSummaryQueryDto,
  CreateShiftTemplateDto,
  ShiftTemplateFromHistoryDto,
  ShiftTemplateFromWeekDto,
  ShiftTemplateQueryDto,
  UpdateShiftTemplateDto,
  BranchAvailabilityQueryDto,
  CreateOpenShiftDto,
  DateSlotDto,
  OpenShiftQueryDto,
  ReplaceWeeklyAvailabilityDto,
  SelectOpenShiftDto,
  AttendanceQueryDto,
  BreakQueryDto,
  BreakTypeQueryDto,
  ClockInDto,
  CreateBreakDto,
  CreateBreakTypeDto,
  CreateKioskDto,
  KioskQueryDto,
  PairKioskDto,
  QrScanDto,
  StartBreakDto,
  UpdateBreakDto,
  UpdateBreakTypeDto,
  UpdateKioskDto,
  CreateAttendanceDto,
  CreateLeaveDto,
  CheckShiftDto,
  ShiftCoverQueryDto,
  CreateShiftDto,
  CreateShiftRequestDto,
  CreateTaskDto,
  CreateUrgentTaskDto,
  CreateTaskRecurrenceDto,
  CreateTaskPoolItemsDto,
  CreateTaskTemplateDto,
  ChecklistItemUpdateDto,
  ReturnTaskDto,
  ReviewTaskDto,
  SingleTaskStatsQueryDto,
  TaskDayQueryDto,
  TaskLibraryQueryDto,
  TaskPhotoQueryDto,
  TaskQueueQueryDto,
  TaskStatsQueryDto,
  UpdateTaskPoolItemDto,
  UpdateTaskTemplateDto,
  TaskRecurrenceQueryDto,
  UpdateTaskRecurrenceDto,
  DecideLeaveDto,
  DecideShiftRequestDto,
  LeaveImpactQueryDto, LeaveQueryDto,
  MyBranchesQueryDto,
  PositionDto,
  RespondShiftRequestDto,
  ShiftQueryDto,
  ShiftRequestOptionsQueryDto,
  ShiftRequestQueryDto,
  TaskCalendarQueryDto,
  TaskDoneDto,
  TaskStartDto,
  TaskQueryDto,
  UpdateAttendanceDto,
  UpdateShiftDto,
  UpdateTaskDto,
} from './dto';
import { CodeEntryDto, ReasonDto } from './phase41.dto';
import { LeavesService } from './leaves.service';
import { OpenShiftsService } from './open-shifts.service';
import { ShiftRequestsService } from './shift-requests.service';
import { ShiftsService } from './shifts.service';
import { ShiftTemplatesService } from './shift-templates.service';
import { ShiftCoverService } from './shift-cover.service';
import { LaborTargetService } from './labor-target.service';
import { OpeningTimesService } from './opening-times.service';
import { SolePersonService } from './sole-person.service';
import { ShiftWeekSummaryService } from './shift-week-summary.service';
import { StaffService } from './staff.service';
import { TaskPhotoStorage } from './task-photo-storage';
import { TaskFileUploadInterceptor, UploadedTaskFile } from './task-file';
import { TaskPhotoUploadInterceptor } from './task-photo-upload.interceptor';
import { TaskRecurrenceScheduler } from './task-recurrence.scheduler';
import { TaskLibraryService } from './task-library.service';
import { TaskRecurrencesService } from './task-recurrences.service';
import { TaskExportFile, TaskReportsService } from './task-reports.service';
import { TaskStrandedService } from './task-stranded.service';
import { TasksService, UploadedPhoto } from './tasks.service';

const Id = () => Param('id', ParseUUIDPipe);

@Controller('shifts')
export class ShiftsController {
  constructor(
    private readonly service: ShiftsService,
    private readonly weekSummary: ShiftWeekSummaryService,
    private readonly covers: ShiftCoverService,
    private readonly laborTarget: LaborTargetService,
    private readonly solePerson: SolePersonService,
  ) {}

  @RequirePermission('SHIFT_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ShiftQueryDto) {
    return this.service.list(access, q);
  }

  /** Haftalık özet: izinler, kişi başı haftalık saat, saat saat kapsama, maliyet ve beklenen ciro. */
  @RequirePermission('SHIFT_MANAGE')
  @Get('week-summary')
  summary(@CurrentAccess() access: Access, @Query() q: ShiftWeekSummaryQueryDto) {
    return this.weekSummary.summary(access, q);
  }

  /** Hep aynı kişinin yaptığı istasyon, açılış ve kapanış. */
  @RequirePermission('SHIFT_MANAGE')
  @Get('sole-people')
  solePeople(@CurrentAccess() access: Access, @Query() q: SolePeopleQueryDto) {
    return this.solePerson.find(access, q.branchId);
  }

  /** Şubenin personel maliyeti hedefi; `targetPct` null ise hedef kalkar. */
  @RequirePermission('SHIFT_MANAGE')
  @Put('labor-target')
  saveLaborTarget(@CurrentAccess() access: Access, @Body() dto: SaveLaborTargetDto) {
    return this.laborTarget.save(access, dto);
  }

  /** Yazmadan önce çakışma ve uyarı önizlemesi; bir şey kaydetmez (36. aşama). */
  @RequirePermission('SHIFT_MANAGE')
  @Post('check')
  @HttpCode(200)
  check(@CurrentAccess() access: Access, @Body() dto: CheckShiftDto) {
    return this.service.check(access, dto);
  }

  /** Süren vardiyasına gelmeyenin yerine o anda kim yazılabilir; bir şey kaydetmez. */
  @RequirePermission('SHIFT_MANAGE')
  @Get(':id/cover')
  cover(@CurrentAccess() access: Access, @Id() id: string, @Query() q: ShiftCoverQueryDto) {
    return this.covers.options(access, id, q.start);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateShiftDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateShiftDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remove(access, id);
  }
}

/**
 * Vardiya değişikliği ve takas talepleri (22. aşama). Personel kendi
 * vardiyası için talep açar (SHIFT_VIEW yeter); yönetici SHIFT_MANAGE ile
 * kapsadığı şubelerin taleplerini görür ve karar verir.
 */
@Controller('shift-requests')
export class ShiftRequestsController {
  constructor(private readonly service: ShiftRequestsService) {}

  @RequirePermission('SHIFT_VIEW')
  @Get('mine')
  mine(@CurrentAccess() access: Access) {
    return this.service.mine(access);
  }

  @RequirePermission('SHIFT_VIEW')
  @Get('options')
  options(@CurrentAccess() access: Access, @Query() q: ShiftRequestOptionsQueryDto) {
    return this.service.options(access, q.shiftId);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateShiftRequestDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post(':id/cancel')
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post(':id/respond')
  respond(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RespondShiftRequestDto) {
    return this.service.respond(access, id, dto.accept);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ShiftRequestQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/decide')
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideShiftRequestDto) {
    return this.service.decide(access, id, dto);
  }
}

/**
 * Personel müsaitliği (25. aşama). Personel kendi haftalık ve tek seferlik
 * müsaitliğini girer (SHIFT_VIEW); yönetici şubesindekilerin müsaitliğini
 * vardiya planında görür (SHIFT_MANAGE).
 */
@Controller('availability')
export class AvailabilityController {
  constructor(private readonly service: AvailabilityService) {}

  @RequirePermission('SHIFT_VIEW')
  @Get('mine')
  mine(@CurrentAccess() access: Access) {
    return this.service.mine(access);
  }

  @RequirePermission('SHIFT_VIEW')
  @Put('mine/weekly')
  replaceWeekly(@CurrentAccess() access: Access, @Body() dto: ReplaceWeeklyAvailabilityDto) {
    return this.service.replaceWeekly(access, dto);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post('mine/dates')
  addDate(@CurrentAccess() access: Access, @Body() dto: DateSlotDto) {
    return this.service.addDate(access, dto);
  }

  @RequirePermission('SHIFT_VIEW')
  @Delete('mine/:id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.removeMine(access, id);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  branch(@CurrentAccess() access: Access, @Query() q: BranchAvailabilityQueryDto) {
    return this.service.branchView(access, q);
  }
}

/**
 * Açık vardiyalar (25. aşama): yönetici yayınlar ve seçer (SHIFT_MANAGE),
 * personel başvurur (SHIFT_VIEW).
 */
@Controller('open-shifts')
export class OpenShiftsController {
  constructor(private readonly service: OpenShiftsService) {}

  @RequirePermission('SHIFT_VIEW')
  @Get('available')
  available(@CurrentAccess() access: Access) {
    return this.service.available(access);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post(':id/apply')
  apply(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApplyOpenShiftDto) {
    return this.service.apply(access, id, dto);
  }

  @RequirePermission('SHIFT_VIEW')
  @Post(':id/withdraw')
  withdraw(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.withdraw(access, id);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: OpenShiftQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateOpenShiftDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/select')
  select(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: SelectOpenShiftDto) {
    return this.service.select(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/cancel')
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }
}

/**
 * Vardiya şablonları (32. aşama): yönetici haftalık şablon kaydeder ve bir
 * haftaya uygular. Hepsi SHIFT_MANAGE ister.
 */
@Controller('shift-templates')
export class ShiftTemplatesController {
  constructor(private readonly service: ShiftTemplatesService) {}

  @RequirePermission('SHIFT_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ShiftTemplateQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateShiftTemplateDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('from-week')
  fromWeek(@CurrentAccess() access: Access, @Body() dto: ShiftTemplateFromWeekDto) {
    return this.service.fromWeek(access, dto);
  }

  /** Son N haftanın düzenli planını analiz edip şablon üretir (ya da yalnız önizler). */
  @RequirePermission('SHIFT_MANAGE')
  @Post('from-history')
  @HttpCode(200)
  fromHistory(@CurrentAccess() access: Access, @Body() dto: ShiftTemplateFromHistoryDto) {
    return this.service.fromHistory(access, dto);
  }

  /** Başka bir haftanın vardiyalarını bu haftaya kopyalamanın önizlemesi; bir şey kaydetmez. */
  @RequirePermission('SHIFT_MANAGE')
  @Post('copy-week/preview')
  @HttpCode(200)
  copyPreview(@CurrentAccess() access: Access, @Body() dto: CopyShiftWeekDto) {
    return this.service.copyPreview(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post('copy-week/apply')
  @HttpCode(200)
  copyApply(@CurrentAccess() access: Access, @Body() dto: CopyShiftWeekDto) {
    return this.service.copyApply(access, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateShiftTemplateDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remove(access, id);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/preview')
  @HttpCode(200)
  preview(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApplyShiftTemplateDto) {
    return this.service.preview(access, id, dto);
  }

  @RequirePermission('SHIFT_MANAGE')
  @Post(':id/apply')
  @HttpCode(200)
  apply(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApplyShiftTemplateDto) {
    return this.service.apply(access, id, dto);
  }
}

@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly service: AttendanceService,
    private readonly breaks: BreaksService,
    private readonly gapsService: AttendanceGapsService,
    private readonly openings: OpeningTimesService,
  ) {}

  @RequirePermission('ATTENDANCE_SELF')
  @Get('me')
  me(@CurrentAccess() access: Access) {
    return this.service.me(access);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post('clock-in')
  clockIn(@CurrentAccess() access: Access, @Body() dto: ClockInDto) {
    return this.service.clockIn(access, dto);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post('clock-out')
  clockOut(@CurrentAccess() access: Access, @Body() dto: PositionDto) {
    return this.service.clockOut(access, dto);
  }

  /** Şubedeki kioskun QR kodu: açık giriş varsa çıkış, yoksa giriş (28. aşama). */
  @RequirePermission('ATTENDANCE_SELF')
  @Post('qr')
  @HttpCode(200)
  @RateLimit(...LIMITS.qrScan)
  qr(@CurrentAccess() access: Access, @Body() dto: QrScanDto) {
    return this.service.qr(access, dto);
  }

  /** Sayısal kodla giriş-çıkış (41. aşama): kamerası olmayan telefon için. */
  @RequirePermission('ATTENDANCE_SELF')
  @Post('code')
  @HttpCode(200)
  @RateLimit(...LIMITS.qrScan)
  code(@CurrentAccess() access: Access, @Body() dto: CodeEntryDto) {
    return this.service.code(access, dto);
  }

  // ---- Mola (29. aşama) ----

  @RequirePermission('ATTENDANCE_SELF')
  @Post('break/start')
  startBreak(@CurrentAccess() access: Access, @Body() dto: StartBreakDto) {
    return this.breaks.start(access, dto);
  }

  @RequirePermission('ATTENDANCE_SELF')
  @Post('break/end')
  endBreak(@CurrentAccess() access: Access) {
    return this.breaks.end(access);
  }

  /** Başlamış ama girişi yapılmamış vardiyalar (gelmedi / henüz gelmedi). */
  @RequirePermission('ATTENDANCE_VIEW')
  @Get('missed')
  missed(@CurrentAccess() access: Access, @Query() q: AttendanceQueryDto) {
    return this.service.missed(access, q);
  }

  /** Yazılı saatinden geç açılan ya da erken kapanan şubeler. */
  @RequirePermission('ATTENDANCE_VIEW')
  @Get('opening-times')
  openingTimes(@CurrentAccess() access: Access, @Query() q: OpeningTimesQueryDto) {
    return this.openings.find(access, q.branchId);
  }

  /** Unutulan çıkışlar ve kasada çalıştığı görülen kayıtsız vardiyalar, saat önerisiyle. */
  @RequirePermission('ATTENDANCE_MANAGE')
  @Get('gaps')
  gaps(@CurrentAccess() access: Access, @Query() q: AttendanceQueryDto) {
    return this.gapsService.list(access, q);
  }

  @RequirePermission('ATTENDANCE_VIEW')
  @Get('breaks')
  listBreaks(@CurrentAccess() access: Access, @Query() q: BreakQueryDto) {
    return this.breaks.list(access, q);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Patch('breaks/:id')
  updateBreak(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateBreakDto) {
    return this.breaks.update(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Delete('breaks/:id')
  removeBreak(@CurrentAccess() access: Access, @Id() id: string) {
    return this.breaks.remove(access, id);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/breaks')
  createBreak(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CreateBreakDto) {
    return this.breaks.create(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: AttendanceQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateAttendanceDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateAttendanceDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.service.remove(access, id, dto?.reason);
  }
}

/** Mola türleri (29. aşama): işletme bazında. */
@Controller('break-types')
export class BreakTypesController {
  constructor(private readonly service: BreaksService) {}

  @RequirePermission('ATTENDANCE_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: BreakTypeQueryDto) {
    return this.service.listTypes(access, q);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateBreakTypeDto) {
    return this.service.createType(access, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateBreakTypeDto) {
    return this.service.updateType(access, id, dto);
  }

  @RequirePermission('BUSINESS_UPDATE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveType(access, id);
  }
}

@Controller('tasks')
export class TasksController {
  constructor(
    private readonly service: TasksService,
    private readonly stranded: TaskStrandedService,
  ) {}

  @RequirePermission('TASK_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: TaskQueryDto) {
    return this.service.list(access, q);
  }

  /** Günün görevleri (43. aşama): gün, hedef türü ve rol süzgeciyle. */
  @RequirePermission('TASK_VIEW')
  @Get('day')
  day(@CurrentAccess() access: Access, @Query() q: TaskDayQueryDto) {
    return this.service.day(access, q);
  }

  /** Görev takvimi: tarih aralığı, şube ve tek kişi süzgeciyle; planlı ve gerçek süreler. */
  @RequirePermission('TASK_VIEW')
  @Get('calendar')
  calendar(@CurrentAccess() access: Access, @Query() q: TaskCalendarQueryDto) {
    return this.service.calendar(access, q);
  }

  /** Rol tabanlı görevde seçilebilecek roller. */
  @RequirePermission('TASK_MANAGE')
  @Get('roles')
  roles(@CurrentAccess() access: Access) {
    return this.service.roles(access);
  }

  /** Değerlendirme bekleyen tamamlanmış görevler. */
  @RequirePermission('TASK_MANAGE')
  @Get('review-queue')
  reviewQueue(@CurrentAccess() access: Access, @Query() q: TaskQueueQueryDto) {
    return this.service.reviewQueue(access, q);
  }

  /** Merkez onayı bekleyen görevler (en çok bekleyen üstte). */
  @RequirePermission('TASK_MANAGE')
  @Get('approval-queue')
  approvalQueue(@CurrentAccess() access: Access, @Query() q: TaskQueueQueryDto) {
    return this.service.approvalQueue(access, q);
  }

  /** Süresi geçmiş açık görevler ve geciken değerlendirmeler (hatırlatma verisi). */
  @RequirePermission('TASK_MANAGE')
  @Get('overdue')
  overdue(@CurrentAccess() access: Access, @Query() q: TaskQueueQueryDto) {
    return this.service.overdue(access, q);
  }

  /** Sahibi bugün burada olmayan kişiye özel açık görevler ve o an kime verilebileceği. */
  @RequirePermission('TASK_MANAGE')
  @Get('stranded')
  strandedTasks(@CurrentAccess() access: Access, @Query() q: TaskQueueQueryDto) {
    return this.stranded.list(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateTaskDto) {
    return this.service.create(access, dto);
  }

  /** Yeni acil görev: tek seferlik açılır, hedefteki herkese hemen bildirilir. */
  @RequirePermission('TASK_MANAGE')
  @Post('urgent')
  createUrgent(@CurrentAccess() access: Access, @Body() dto: CreateUrgentTaskDto) {
    return this.service.create(access, dto, { urgentShortcut: true });
  }

  @RequirePermission('TASK_VIEW')
  @Get(':id')
  get(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.get(access, id);
  }

  @RequirePermission('TASK_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTaskDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remove(access, id);
  }

  /** Göreve başlandı (`started: false`: geri al). Tamamlamak için başlatmak gerekmez. */
  @RequirePermission('TASK_VIEW')
  @Post(':id/start')
  @HttpCode(200)
  start(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TaskStartDto) {
    return this.service.setStarted(access, id, dto.started !== false);
  }

  @RequirePermission('TASK_VIEW')
  @Post(':id/complete')
  complete(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TaskDoneDto) {
    return this.service.setDone(access, id, dto.done, dto.note);
  }

  /** Merkez onayı: görev kapanır. */
  @RequirePermission('TASK_MANAGE')
  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.decide(access, id, null);
  }

  /** Görevi gerekçeyle şubeye geri gönderir. */
  @RequirePermission('TASK_MANAGE')
  @Post(':id/return')
  @HttpCode(200)
  returnTask(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReturnTaskDto) {
    return this.service.decide(access, id, dto.reason);
  }

  /** Yönetici değerlendirmesi: 1 ile 5 arası puan ve yorum. */
  @RequirePermission('TASK_MANAGE')
  @Post(':id/review')
  review(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReviewTaskDto) {
    return this.service.review(access, id, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Delete(':id/review')
  clearReview(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.clearReview(access, id);
  }

  /** Süresi geçmiş görevi sorumlularına hatırlatır. */
  @RequirePermission('TASK_MANAGE')
  @Post(':id/remind')
  remind(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remind(access, id);
  }

  @RequirePermission('TASK_VIEW')
  @Post(':id/checklist/:index')
  checklist(
    @CurrentAccess() access: Access,
    @Id() id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() dto: ChecklistItemUpdateDto,
  ) {
    return this.service.setChecklistItem(access, id, index, { done: dto.done, note: dto.note });
  }

  /** Fotoğraf ekler (multipart, alan adı `photo`). Görevi tamamlayabilen kişi. `itemId` verilirse o maddeye bağlanır. */
  @RequirePermission('TASK_VIEW')
  @Post(':id/photos')
  @UseInterceptors(TaskPhotoUploadInterceptor)
  addPhoto(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedPhoto | undefined, @Query() q: TaskPhotoQueryDto) {
    return this.service.addPhoto(access, id, file, q.itemId);
  }

  @RequirePermission('TASK_VIEW')
  @Delete(':id/photos/:photoId')
  removePhoto(@CurrentAccess() access: Access, @Id() id: string, @Param('photoId', new ParseUUIDPipe()) photoId: string) {
    return this.service.removePhoto(access, id, photoId);
  }

  /** PDF ya da görsel dosya ekler (multipart, alan adı `file`). Tür içerikten doğrulanır. */
  @RequirePermission('TASK_VIEW')
  @Post(':id/files')
  @UseInterceptors(TaskFileUploadInterceptor)
  addFile(@CurrentAccess() access: Access, @Id() id: string, @UploadedFile() file: UploadedTaskFile | undefined) {
    return this.service.addFile(access, id, file);
  }

  @RequirePermission('TASK_VIEW')
  @Delete(':id/files/:fileId')
  removeFile(@CurrentAccess() access: Access, @Id() id: string, @Param('fileId', new ParseUUIDPipe()) fileId: string) {
    return this.service.removeFile(access, id, fileId);
  }

  /** Dosyanın kendisi. Görevi görebilen herkes. */
  @RequirePermission('TASK_VIEW')
  @Get(':id/files/:fileId')
  async file(@CurrentAccess() access: Access, @Id() id: string, @Param('fileId', new ParseUUIDPipe()) fileId: string, @Res() res: Response) {
    const file = await this.service.file(access, id, fileId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Dosya doğrudan açılırsa içindeki betikler çalışmasın (PDF dahil).
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.end(file.data);
  }

  /** Fotoğraf dosyası. Görevi görebilen herkes. */
  @RequirePermission('TASK_VIEW')
  @Get(':id/photos/:photoId')
  async photo(
    @CurrentAccess() access: Access,
    @Id() id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
    @Res() res: Response,
  ) {
    const file = await this.service.photoFile(access, id, photoId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.data.length));
    // Kişiye özel: ortak önbelleklerde tutulmaz. Fotoğraf değişmez (yeni fotoğraf yeni kimlik alır).
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(file.data);
  }
}

/** Tekrarlı görev kuralları (31. aşama). Yalnızca görev yöneticileri. */
@Controller('task-recurrences')
export class TaskRecurrencesController {
  constructor(private readonly service: TaskRecurrencesService) {}

  @RequirePermission('TASK_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: TaskRecurrenceQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateTaskRecurrenceDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTaskRecurrenceDto) {
    return this.service.update(access, id, dto);
  }

  /** Arşivler: yeni görev açmaz, açılmış görevler ve geçmiş kalır. Geri alınabilir. */
  @RequirePermission('TASK_MANAGE')
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archive(access, id);
  }

  @RequirePermission('TASK_MANAGE')
  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.restore(access, id);
  }

  @RequirePermission('TASK_MANAGE')
  @Delete(':id')
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remove(access, id);
  }
}

/** Kontrol listesi şablonları (43. aşama). Hesap geneli; görev yöneticileri. */
@Controller('task-templates')
export class TaskTemplatesController {
  constructor(private readonly service: TaskLibraryService) {}

  @RequirePermission('TASK_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: TaskLibraryQueryDto) {
    return this.service.templates(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateTaskTemplateDto) {
    return this.service.createTemplate(access, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTaskTemplateDto) {
    return this.service.updateTemplate(access, id, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archiveTemplate(access, id);
  }

  @RequirePermission('TASK_MANAGE')
  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.restoreTemplate(access, id);
  }
}

/** Madde havuzu (43. aşama): şablon ve görevlerde yeniden kullanılan maddeler. */
@Controller('task-pool-items')
export class TaskPoolItemsController {
  constructor(private readonly service: TaskLibraryService) {}

  @RequirePermission('TASK_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: TaskLibraryQueryDto) {
    return this.service.poolItems(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Post()
  add(@CurrentAccess() access: Access, @Body() dto: CreateTaskPoolItemsDto) {
    return this.service.addPoolItems(access, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateTaskPoolItemDto) {
    return this.service.updatePoolItem(access, id, dto);
  }

  @RequirePermission('TASK_MANAGE')
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archivePoolItem(access, id, true);
  }

  @RequirePermission('TASK_MANAGE')
  @Post(':id/restore')
  @HttpCode(200)
  restore(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.archivePoolItem(access, id, false);
  }
}

/** Görev raporları (43. aşama): genel rapor ve tek görev raporu; Excel ve CSV dışa aktarım. */
@Controller('task-reports')
export class TaskReportsController {
  constructor(
    private readonly service: TaskReportsService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: TaskExportFile) {
    await this.audit.record(
      { accountId: access.accountId, userId: access.userId },
      { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: { ...file.meta, format: file.filename.endsWith('.csv') ? 'csv' : 'xlsx' } },
    );
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  @RequirePermission('TASK_MANAGE')
  @Get('general')
  general(@CurrentAccess() access: Access, @Query() q: TaskStatsQueryDto) {
    return this.service.general(access, q);
  }

  /** Genel raporun bir tablosu (`table`: people, tasks, branches, reviewers) Excel ya da CSV olarak. */
  @RequirePermission('TASK_MANAGE')
  @Get('general/export')
  async generalExport(@CurrentAccess() access: Access, @Query() q: TaskStatsQueryDto, @Res() res: Response) {
    await this.send(access, res, 'tasks-general', this.service.generalExport(await this.service.general(access, q), q, await requestLanguage()));
  }

  @RequirePermission('TASK_MANAGE')
  @Get('single')
  single(@CurrentAccess() access: Access, @Query() q: SingleTaskStatsQueryDto) {
    return this.service.single(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Get('single/export')
  async singleExport(@CurrentAccess() access: Access, @Query() q: SingleTaskStatsQueryDto, @Res() res: Response) {
    await this.send(access, res, 'tasks-single', this.service.singleExport(await this.service.single(access, q), q, await requestLanguage()));
  }
}

@Controller('leaves')
export class LeavesController {
  constructor(private readonly service: LeavesService) {}

  @RequirePermission('LEAVE_REQUEST')
  @Get('mine')
  mine(@CurrentAccess() access: Access) {
    return this.service.mine(access);
  }

  @RequirePermission('LEAVE_REQUEST')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateLeaveDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('LEAVE_REQUEST')
  @Post(':id/cancel')
  cancel(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.cancel(access, id);
  }

  /** LEAVE_APPROVE ya da LEAVE_MANAGE; serviste denetlenir. */
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: LeaveQueryDto) {
    return this.service.list(access, q);
  }

  /** Onaylanırsa ne olur: boşalan vardiyalar, yerine yazılabilecekler, eksik kalan saatler. */
  @RequirePermission('LEAVE_APPROVE')
  @Get(':id/impact')
  impact(@CurrentAccess() access: Access, @Id() id: string, @Query() q: LeaveImpactQueryDto) {
    return this.service.impact(access, id, q);
  }

  @RequirePermission('LEAVE_APPROVE')
  @Post(':id/decide')
  decide(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideLeaveDto) {
    return this.service.decide(access, id, dto);
  }
}

@Controller('branches')
export class BranchStaffController {
  constructor(private readonly service: StaffService) {}

  @Get(':id/staff')
  staff(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.branchStaff(access, id);
  }
}

/**
 * Kişinin bir izinle iş yapabildiği şubeler (`GET /me/branches?permission=TASK_MANAGE`).
 * Tek bir izin istemez: hesabın aktif üyesi olmak yeter, liste izne göre süzülür.
 */
@Controller('me')
export class MyBranchesController {
  constructor(private readonly service: StaffService) {}

  @Get('branches')
  branches(@CurrentAccess() access: Access, @Query() q: MyBranchesQueryDto) {
    return this.service.myBranches(access, q.permission);
  }
}

/** Yönetici: şubelerin giriş-çıkış kioskları. */
@Controller('kiosks')
export class KiosksController {
  constructor(private readonly service: KioskService) {}

  @RequirePermission('ATTENDANCE_MANAGE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: KioskQueryDto) {
    return this.service.list(access, q.branchId);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateKioskDto) {
    return this.service.create(access, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Patch(':id')
  update(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateKioskDto) {
    return this.service.update(access, id, dto);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/pairing-code')
  pairingCode(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.pairingCode(access, id);
  }

  @RequirePermission('ATTENDANCE_MANAGE')
  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.revoke(access, id);
  }
}

/** Kiosk cihazı: oturum yok, eşleştirme kodu ya da cihaz anahtarıyla çalışır. */
@Controller('kiosk')
@Public()
export class KioskDeviceController {
  constructor(private readonly service: KioskService) {}

  @Post('pair')
  @HttpCode(200)
  @RateLimit(...LIMITS.kioskPair)
  pair(@Body() dto: PairKioskDto) {
    return this.service.pair(dto.code);
  }

  /** `mode=break`: kioskun mola başlat/bitir kodu (41. aşama). */
  @Get('qr')
  @RateLimit(...LIMITS.kioskQr)
  qr(@Headers('authorization') authorization: string | undefined, @Query('mode') mode?: string) {
    return this.service.currentQr(authorization, Date.now(), mode === 'break' ? 'break' : 'shift');
  }
}

export const WORKFORCE_CONTROLLERS = [
  KiosksController,
  KioskDeviceController,
  ShiftsController,
  ShiftRequestsController,
  AvailabilityController,
  OpenShiftsController,
  ShiftTemplatesController,
  AttendanceController,
  BreakTypesController,
  TasksController,
  TaskRecurrencesController,
  TaskTemplatesController,
  TaskPoolItemsController,
  TaskReportsController,
  LeavesController,
  BranchStaffController,
  MyBranchesController,
];
export const WORKFORCE_PROVIDERS = [
  KioskService,
  ShiftsService,
  ShiftRequestsService,
  AvailabilityService,
  OpenShiftsService,
  ShiftTemplatesService,
  ShiftWeekSummaryService,
  LaborTargetService,
  SolePersonService,
  OpeningTimesService,
  AttendanceService,
  BreaksService,
  TasksService,
  TaskRecurrencesService,
  TaskLibraryService,
  TaskReportsService,
  TaskRecurrenceScheduler,
  TaskPhotoStorage,
  LeavesService,
  StaffService,
];
