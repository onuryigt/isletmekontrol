import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AttendanceService } from './attendance.service';
import {
  AttendanceQueryDto,
  ClockInDto,
  CreateAttendanceDto,
  CreateLeaveDto,
  CreateShiftDto,
  CreateShiftRequestDto,
  CreateTaskDto,
  DecideLeaveDto,
  DecideShiftRequestDto,
  LeaveQueryDto,
  MyBranchesQueryDto,
  PositionDto,
  RespondShiftRequestDto,
  ShiftQueryDto,
  ShiftRequestOptionsQueryDto,
  ShiftRequestQueryDto,
  TaskDoneDto,
  TaskQueryDto,
  UpdateAttendanceDto,
  UpdateShiftDto,
  UpdateTaskDto,
} from './dto';
import { LeavesService } from './leaves.service';
import { ShiftRequestsService } from './shift-requests.service';
import { ShiftsService } from './shifts.service';
import { StaffService } from './staff.service';
import { TasksService } from './tasks.service';

const Id = () => Param('id', ParseUUIDPipe);

@Controller('shifts')
export class ShiftsController {
  constructor(private readonly service: ShiftsService) {}

  @RequirePermission('SHIFT_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ShiftQueryDto) {
    return this.service.list(access, q);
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

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly service: AttendanceService) {}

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
  remove(@CurrentAccess() access: Access, @Id() id: string) {
    return this.service.remove(access, id);
  }
}

@Controller('tasks')
export class TasksController {
  constructor(private readonly service: TasksService) {}

  @RequirePermission('TASK_VIEW')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: TaskQueryDto) {
    return this.service.list(access, q);
  }

  @RequirePermission('TASK_MANAGE')
  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateTaskDto) {
    return this.service.create(access, dto);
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

  @RequirePermission('TASK_VIEW')
  @Post(':id/complete')
  complete(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: TaskDoneDto) {
    return this.service.setDone(access, id, dto.done);
  }

  @RequirePermission('TASK_VIEW')
  @Post(':id/checklist/:index')
  checklist(
    @CurrentAccess() access: Access,
    @Id() id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() dto: TaskDoneDto,
  ) {
    return this.service.setChecklistItem(access, id, index, dto.done);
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

  @RequirePermission('LEAVE_APPROVE')
  @Get()
  list(@CurrentAccess() access: Access, @Query() q: LeaveQueryDto) {
    return this.service.list(access, q);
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

export const WORKFORCE_CONTROLLERS = [
  ShiftsController,
  ShiftRequestsController,
  AttendanceController,
  TasksController,
  LeavesController,
  BranchStaffController,
  MyBranchesController,
];
export const WORKFORCE_PROVIDERS = [ShiftsService, ShiftRequestsService, AttendanceService, TasksService, LeavesService, StaffService];
