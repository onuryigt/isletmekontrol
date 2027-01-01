/** 41. aşamanın denetleyici ve sağlayıcı kayıtları (app.module.ts tek satırla ekler). */
import { AttendanceGapsService } from './attendance-gaps.service';
import { APPROVAL_CONTROLLERS } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { AttendanceCorrectionsService } from './attendance-corrections.service';
import { BreakMonitorScheduler } from './break-monitor.scheduler';
import { BreakPolicyService } from './break-policy.service';
import { OperationalRequestsService } from './operational-requests.service';
import { OVERTIME_CONTROLLERS } from './overtime.controller';
import { OvertimeService } from './overtime.service';
import { OvertimeYearService } from './overtime-year.service';
import { PHASE41_CONTROLLERS as BREAK_CONTROLLERS } from './phase41.controller';
import { PLANNING_CONTROLLERS } from './planning.controller';
import { DepartmentsController } from './departments.controller';
import { DepartmentsService } from './departments.service';
import { HandoversController } from './handovers.controller';
import { HandoversService } from './handovers.service';
import { PlanningService } from './planning.service';
import { SHIFT_DRAFT_CONTROLLERS } from './shift-drafts.controller';
import { ShiftDraftsService } from './shift-drafts.service';
import { WORKING_HOURS_CONTROLLERS } from './working-hours.controller';
import { WorkingHoursService } from './working-hours.service';
import { ShiftListSendService } from './shift-list-send.service';

export const PHASE41_CONTROLLERS = [...BREAK_CONTROLLERS, ...OVERTIME_CONTROLLERS, ...APPROVAL_CONTROLLERS, ...WORKING_HOURS_CONTROLLERS, ...PLANNING_CONTROLLERS, ...SHIFT_DRAFT_CONTROLLERS, DepartmentsController, HandoversController];
export const PHASE41_PROVIDERS = [BreakPolicyService, BreakMonitorScheduler, OvertimeService, OvertimeYearService, AttendanceCorrectionsService, OperationalRequestsService, ApprovalsService, WorkingHoursService, PlanningService, ShiftDraftsService, ShiftListSendService, DepartmentsService, HandoversService, AttendanceGapsService];
