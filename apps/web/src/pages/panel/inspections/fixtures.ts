/**
 * Operasyon denetimi ekran testlerinin ortak örnek verileri: izin setleri,
 * meta, sorular, formlar, denetim satırları ve ayrıntıları.
 */
import type { MyAccess } from '../../../api/types';
import type { InspectionAnswer, InspectionDetail, InspectionList, InspectionMeta, InspectionReport, InspectionRow, MyInspections, Question } from '../../../lib/inspections';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';

export const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
export const INSPECTION_ID = '66666666-6666-4666-8666-666666666666';
export const FORM_ID = 'f-1';

export function managerAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, INSPECTION_MANAGE: 'ACCOUNT', INSPECTION_PERFORM: 'ACCOUNT', INSPECTION_VIEW: 'ACCOUNT' } } as MyAccess;
}

/** Vardiya sorumlusu: yalnızca kendisine atanan denetimi yapar. */
export function performerAccess(): MyAccess {
  const a = staffAccess();
  return { ...a, role: { ...a.role, name: 'Vardiya Sorumlusu' }, permissions: { ...a.permissions, INSPECTION_PERFORM: 'OWN' } } as MyAccess;
}

export function meta(over: Partial<InspectionMeta> = {}): InspectionMeta {
  return {
    answerTypes: [
      { key: 'YES_NO', label: 'Evet / Hayır', help: 'Evet uygun, hayır uygunsuz.' }, // i18n-ignore: test verisi
      { key: 'SCALE', label: '1–5 puan', help: '3 ve üstü uygun.' }, // i18n-ignore: test verisi
      { key: 'NUMBER', label: 'Ölçüm', help: 'Aralık verilirse puanlanır.' }, // i18n-ignore: test verisi
      { key: 'TEXT', label: 'Metin', help: 'Puansız.' }, // i18n-ignore: test verisi
    ],
    photoRules: [
      { key: 'NONE', label: 'İstenmez' }, // i18n-ignore: test verisi
      { key: 'ALWAYS', label: 'Her zaman zorunlu' }, // i18n-ignore: test verisi
      { key: 'ON_FAIL', label: 'Uygunsuzsa zorunlu' }, // i18n-ignore: test verisi
    ],
    statuses: [],
    canEditLibrary: true,
    canPlan: true,
    canPerform: true,
    canViewReports: true,
    branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', canManage: true, canStart: true, canView: true }], // i18n-ignore: test verisi
    businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
    ...over,
  };
}

export function question(over: Partial<Question> = {}): Question {
  return {
    id: 'q-1',
    sectionId: 's-1',
    sectionName: 'Mutfak',
    text: 'Tezgâhlar temiz mi?', // i18n-ignore: test verisi
    guidance: null,
    answerType: 'YES_NO',
    weight: 2,
    critical: false,
    photoRule: 'NONE',
    noteOnFail: false,
    allowNa: true,
    numberMin: null,
    numberMax: null,
    numberUnit: null,
    sortOrder: 1,
    archived: false,
    scored: true,
    formCount: 1,
    answeredCount: 4,
    failedCount: 1,
    failRate: 25,
    ...over,
  };
}

export const form = {
  id: FORM_ID,
  name: 'Haftalık hijyen',
  description: null,
  questionIds: ['q-1', 'q-2'],
  passPct: 80,
  businessIds: [],
  businessNames: [],
  autoTasks: true,
  taskDueDays: 3,
  archived: false,
  questionCount: 2,
  criticalCount: 1,
  photoCount: 0,
  totalWeight: 5,
  archivedQuestionCount: 0,
  completedCount: 3,
  avgPct: 76.7,
  lastCompletedAt: '2026-12-10T10:00:00Z',
  scheduleCount: 1,
};

export function row(over: Partial<InspectionRow> = {}): InspectionRow {
  return {
    id: INSPECTION_ID,
    branchId: BRANCH_ID,
    branchName: 'Kadıköy', // i18n-ignore: test verisi
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe', // i18n-ignore: test verisi
    formId: FORM_ID,
    formName: 'Haftalık hijyen', // i18n-ignore: test verisi
    scheduled: false,
    status: 'COMPLETED',
    statusLabel: 'Tamamlandı', // i18n-ignore: test verisi
    overdue: false,
    plannedDay: '2026-12-10',
    dueAt: null,
    auditorId: null,
    auditorName: null,
    startedAt: '2026-12-10T09:00:00Z',
    completedAt: '2026-12-10T10:00:00Z',
    completedByName: 'Deniz Kaya',
    passPct: 80,
    earned: 3,
    possible: 5,
    scorePct: 60,
    passed: false,
    criticalFailed: 0,
    failedCount: 1,
    questionCount: 2,
    answeredCount: 2,
    taskCount: 0,
    openTaskCount: 0,
    summary: null,
    cancelReason: null,
    archived: false,
    canPerform: true,
    canManage: true,
    canOversee: true,
    ...over,
  };
}

export function list(items: InspectionRow[] = [row()]): InspectionList {
  return {
    page: 1,
    pageSize: 50,
    count: items.length,
    totals: { count: items.length, completed: 1, open: 0, overdue: 0, cancelled: 0, avgPct: 60, passRate: 0, failed: 1, criticalFails: 0, openTasks: 0 },
    items,
  };
}

export function answer(over: Partial<InspectionAnswer> = {}): InspectionAnswer {
  return {
    id: 'a-1',
    questionId: 'q-1',
    sortOrder: 1,
    sectionName: 'Mutfak',
    text: 'Tezgâhlar temiz mi?', // i18n-ignore: test verisi
    guidance: null,
    answerType: 'YES_NO',
    weight: 2,
    critical: false,
    photoRule: 'NONE',
    noteOnFail: false,
    allowNa: true,
    numberMin: null,
    numberMax: null,
    numberUnit: null,
    answered: false,
    na: false,
    yes: null,
    scale: null,
    number: null,
    textValue: null,
    note: null,
    earned: null,
    possible: 2,
    passed: null,
    gap: 'UNANSWERED',
    gapText: 'yanıtlanmadı', // i18n-ignore: test verisi
    answeredAt: null,
    answeredByName: null,
    previousPassed: null,
    photos: [],
    task: null,
    ...over,
  };
}

export function openDetail(): InspectionDetail {
  return {
    ...row({ status: 'IN_PROGRESS', statusLabel: 'Sürüyor', completedAt: null, completedByName: null, scorePct: null, passed: null, earned: 0, failedCount: 0, answeredCount: 0 }), // i18n-ignore: test verisi
    live: { earned: 0, possible: 5, pct: null, answered: 0, total: 2, failedCount: 0, criticalFailed: 0, wouldPass: false },
    sections: [{ name: 'Mutfak', earned: 0, possible: 5, pct: null, answered: 0, total: 2, failed: 0 }],
    previous: null,
    answers: [
      answer(),
      answer({ id: 'a-2', questionId: 'q-2', sortOrder: 2, text: 'Buzdolabı sıcaklığı', answerType: 'NUMBER', weight: 3, critical: true, numberMin: 0, numberMax: 4, numberUnit: '°C', possible: 3, allowNa: false }), // i18n-ignore: test verisi
    ],
  };
}

export function completedDetail(): InspectionDetail {
  return {
    ...row(),
    live: { earned: 3, possible: 5, pct: 60, answered: 2, total: 2, failedCount: 1, criticalFailed: 0, wouldPass: false },
    sections: [{ name: 'Mutfak', earned: 3, possible: 5, pct: 60, answered: 2, total: 2, failed: 1 }],
    previous: { id: 'prev', plannedDay: '2026-12-03', scorePct: 80, passed: true },
    answers: [
      answer({ answered: true, yes: false, earned: 0, passed: false, gap: null, gapText: null, note: 'Un kalıntısı var' }), // i18n-ignore: test verisi
      answer({ id: 'a-2', questionId: 'q-2', sortOrder: 2, text: 'Buzdolabı sıcaklığı', answerType: 'NUMBER', weight: 3, numberMin: 0, numberMax: 4, numberUnit: '°C', answered: true, number: 3, earned: 3, possible: 3, passed: true, gap: null, gapText: null }), // i18n-ignore: test verisi
    ],
  };
}

export function report(): InspectionReport {
  const b = (id: string, name: string, avg: number, rank: number) => ({
    branchId: id,
    branchName: name,
    businessId: BUSINESS_ID,
    businessName: 'Yılmaz Kafe', // i18n-ignore: test verisi
    archived: false,
    count: 2,
    avgPct: avg,
    minPct: avg - 10,
    maxPct: avg + 10,
    passRate: 50,
    failed: 1,
    criticalFails: 0,
    failedItems: 2,
    prevAvgPct: avg - 5,
    delta: 5,
    lastDay: '2026-12-10',
    lastPct: avg,
    lastInspectionId: INSPECTION_ID,
    tasks: 1,
    openTasks: 1,
    rank,
  });
  return {
    range: { from: '2026-09-15', to: '2026-12-13', grain: 'week', previous: { from: '2026-06-17', to: '2026-09-14' } },
    summary: {
      count: 4, avgPct: 75, minPct: 60, maxPct: 90, passRate: 50, failed: 2, criticalFails: 1, failedItems: 4, prevCount: 3, prevAvgPct: 70, deltaPct: 5,
      prevPassRate: 33.3, deltaPassRate: 16.7, prevCriticalFails: 2, missed: 1, cancelled: 0, openNow: 1, completionRate: 80, tasks: 2, openTasks: 2, overdueTasks: 0, branchCount: 2,
      best: { branchId: 'b-2', branchName: 'Moda', avgPct: 85 }, worst: { branchId: BRANCH_ID, branchName: 'Kadıköy', avgPct: 65 }, // i18n-ignore: test verisi
    },
    branches: [b('b-2', 'Moda', 85, 1), b(BRANCH_ID, 'Kadıköy', 65, 2)], // i18n-ignore: test verisi
    trend: [{ bucket: '2026-12-07', label: '7 Ara', count: 2, avgPct: 75, passRate: 50, criticalFails: 1 }], // i18n-ignore: test verisi
    series: [
      { branchId: 'b-2', branchName: 'Moda', points: [85] },
      { branchId: BRANCH_ID, branchName: 'Kadıköy', points: [65] }, // i18n-ignore: test verisi
    ],
    sections: [{ name: 'Mutfak', pct: 70, byBranch: { 'b-2': 80, [BRANCH_ID]: 60 } }],
    questions: [{ questionId: 'q-1', text: 'Tezgâhlar temiz mi?', sectionName: 'Mutfak', critical: false, answered: 4, failed: 2, na: 0, failRate: 50, pct: 50, branchCount: 2, failBranchCount: 1, lastFailedDay: '2026-12-10' }], // i18n-ignore: test verisi
    questionTotal: 1,
  };
}

export function my(): MyInspections {
  return {
    open: [row({ status: 'PLANNED', statusLabel: 'Planlandı', completedAt: null, completedByName: null, scorePct: null, passed: null, answeredCount: 0 })], // i18n-ignore: test verisi
    recent: [],
    branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }], // i18n-ignore: test verisi
    forms: [{ id: FORM_ID, name: 'Haftalık hijyen', description: null, businessIds: [], questionCount: 2, passPct: 80 }],
  };
}

export const baseRoutes = (access: MyAccess) => ({
  ...signedInRoutes(access),
  'GET /inspections/meta': meta(),
  'GET /inspections/forms': { canEdit: true, items: [form] },
  'GET /inspections/sections': { canEdit: true, unsectioned: 0, items: [{ id: 's-1', name: 'Mutfak', sortOrder: 1, archived: false, questionCount: 2 }] },
  'GET /notifications': { items: [], unread: 0 },
});
