/** 56. aşama: kişi/rol planlama sınırları ve kural tabanlı vardiya önerisi (çekirdek, modülsüz). */
import { FixedShiftsController } from './fixed-shifts.controller';
import { FixedShiftDriftService } from './fixed-shift-drift.service';
import { ShiftCoverService } from './shift-cover.service';
import { TaskStrandedService } from './task-stranded.service';
import { FixedShiftsService } from './fixed-shifts.service';
import { PlanningLimitsController, ShiftSuggestController } from './phase56.controller';
import { PlanningLimitsService } from './planning-limits.service';
import { ShiftSuggestService } from './shift-suggest.service';

export const PHASE56_PLANNING_CONTROLLERS = [PlanningLimitsController, ShiftSuggestController, FixedShiftsController];
export const PHASE56_PLANNING_PROVIDERS = [PlanningLimitsService, ShiftSuggestService, FixedShiftsService, FixedShiftDriftService, ShiftCoverService, TaskStrandedService];
