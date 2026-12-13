/** 56. aşama: kişi/rol planlama sınırları ve kural tabanlı vardiya önerisi (çekirdek, modülsüz). */
import { PlanningLimitsController, ShiftSuggestController } from './phase56.controller';
import { PlanningLimitsService } from './planning-limits.service';
import { ShiftSuggestService } from './shift-suggest.service';

export const PHASE56_PLANNING_CONTROLLERS = [PlanningLimitsController, ShiftSuggestController];
export const PHASE56_PLANNING_PROVIDERS = [PlanningLimitsService, ShiftSuggestService];
