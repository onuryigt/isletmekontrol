/**
 * Operasyon denetimi (44. aşama): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Soru bankası ve formlar hesabındır; denetim bir şubede,
 * bir günde, bir formdan açılır ve sorular o anki halleriyle kopyalanır.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { PermissionKey } from './permissions';
import { useSession } from './session';
import { numberFormat, t, tx, signMark } from '../i18n';

export type AnswerType = 'YES_NO' | 'SCALE' | 'NUMBER' | 'TEXT';
export type PhotoRule = 'NONE' | 'ALWAYS' | 'ON_FAIL';
export type InspectionStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type Gap = 'UNANSWERED' | 'PHOTO' | 'NOTE';

export const INSPECTION_ANY: readonly PermissionKey[] = ['INSPECTION_MANAGE', 'INSPECTION_PERFORM', 'INSPECTION_VIEW'];
export const INSPECTION_REPORT: readonly PermissionKey[] = ['INSPECTION_MANAGE', 'INSPECTION_VIEW'];

export const INSPECTION_PATHS = {
  list: '/panel/denetimler',
  questions: '/panel/denetimler/sorular',
  forms: '/panel/denetimler/formlar',
  plan: '/panel/denetimler/plan',
  report: '/panel/denetimler/rapor',
  staff: '/m/denetimler',
} as const;

export const inspectionPath = (id: string) => `${INSPECTION_PATHS.list}/${id}`;
export const staffInspectionPath = (id: string) => `${INSPECTION_PATHS.staff}/${id}`;

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export interface InspectionBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  canManage: boolean;
  canStart: boolean;
  canView: boolean;
}

export interface InspectionMeta {
  answerTypes: { key: AnswerType; label: string; help: string }[];
  photoRules: { key: PhotoRule; label: string }[];
  statuses: { key: InspectionStatus; label: string }[];
  canEditLibrary: boolean;
  canPlan: boolean;
  canPerform: boolean;
  canViewReports: boolean;
  /** Denetime itiraz (docs/sozlesme/denetim-itirazi.md); alan yoksa sunucu eskidir. */
  acceptsAppeals?: boolean;
  /** Şubenin yanıtı ve imza (docs/sozlesme/denetim-yaniti.md); alan yoksa sunucu eskidir. */
  acceptsResponses?: boolean;
  maxPhotosPerAnswer?: number;
  branches: InspectionBranch[];
  businesses: { id: string; name: string }[];
}

export interface Auditor {
  id: string;
  name: string;
  roleName: string;
}

export interface Section {
  id: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  questionCount: number;
}

export interface SectionList {
  canEdit: boolean;
  unsectioned: number;
  items: Section[];
}

export interface Question {
  id: string;
  sectionId: string | null;
  sectionName: string | null;
  text: string;
  guidance: string | null;
  answerType: AnswerType;
  weight: number;
  critical: boolean;
  photoRule: PhotoRule;
  noteOnFail: boolean;
  allowNa: boolean;
  numberMin: number | null;
  numberMax: number | null;
  numberUnit: string | null;
  sortOrder: number;
  archived: boolean;
  scored: boolean;
  formCount: number;
  answeredCount: number;
  failedCount: number;
  failRate: number | null;
}

export interface QuestionList {
  canEdit: boolean;
  totals: { count: number; archived: number; critical: number; weight: number; photo: number; unused: number };
  items: Question[];
}

export interface Form {
  id: string;
  name: string;
  description: string | null;
  questionIds: string[];
  passPct: number;
  businessIds: string[];
  businessNames: string[];
  autoTasks: boolean;
  taskDueDays: number;
  /** u-personel: günlük anket formu. */
  dailySurvey?: boolean;
  archived: boolean;
  questionCount: number;
  criticalCount: number;
  photoCount: number;
  totalWeight: number;
  archivedQuestionCount: number;
  completedCount: number;
  avgPct: number | null;
  lastCompletedAt: string | null;
  scheduleCount: number;
}

export interface FormDetail extends Form {
  canEdit: boolean;
  questions: Question[];
}

export interface Schedule {
  id: string;
  formId: string;
  formName: string;
  formArchived: boolean;
  branchId: string;
  branchName: string;
  businessName: string;
  frequency: 'WEEKLY' | 'MONTHLY';
  weekdays: number[];
  monthDays: number[];
  dueTime: string;
  description: string;
  auditorId: string | null;
  auditorName: string | null;
  archived: boolean;
  nextDay: string | null;
  generated: number;
  completed: number;
  missed: number;
  lastPct: number | null;
  lastPassed: boolean | null;
  canManage: boolean;
}

export interface InspectionRow {
  id: string;
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  formId: string;
  formName: string;
  scheduled: boolean;
  status: InspectionStatus;
  statusLabel: string;
  overdue: boolean;
  plannedDay: string;
  dueAt: string | null;
  auditorId: string | null;
  auditorName: string | null;
  startedAt: string | null;
  completedAt: string | null;
  completedByName: string | null;
  passPct: number;
  earned: number;
  possible: number;
  scorePct: number | null;
  passed: boolean | null;
  criticalFailed: number;
  failedCount: number;
  questionCount: number;
  answeredCount: number;
  taskCount: number;
  openTaskCount: number;
  summary: string | null;
  cancelReason: string | null;
  archived: boolean;
  canPerform: boolean;
  canManage: boolean;
  canOversee: boolean;
  /** Bugünkü sonuca yapılan son itiraz. */
  appealStatus?: AppealStatus | null;
}

export type AppealStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN';

/** Düzeltilen yanıtın eski ve yeni değeri; yalnız sorunun türündeki alan gelir. */
export type AppealValue = Partial<Pick<InspectionAnswer, 'yes' | 'scale' | 'number' | 'textValue'>> & { na: boolean };

export interface InspectionAppeal {
  id: string;
  status: AppealStatus;
  reason: string;
  mine: boolean;
  items: { answerId: string; text: string | null; note: string | null }[];
  createdByName: string | null;
  createdAt: string;
  decidedByName: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  scoreBefore: number | null;
  scoreAfter: number | null;
  passedBefore: boolean | null;
  passedAfter: boolean | null;
  changes: { answerId: string; text: string; before: AppealValue; after: AppealValue }[];
}

export interface InspectionList {
  page: number;
  pageSize: number;
  count: number;
  totals: {
    count: number;
    completed: number;
    open: number;
    overdue: number;
    cancelled: number;
    avgPct: number | null;
    passRate: number | null;
    failed: number;
    criticalFails: number;
    openTasks: number;
  };
  items: InspectionRow[];
}

export interface LiveScore {
  earned: number;
  possible: number;
  pct: number | null;
  answered: number;
  total: number;
  passedCount?: number;
  failedCount: number;
  naCount?: number;
  criticalFailed: number;
  wouldPass: boolean;
}

export interface AnswerTask {
  id: string;
  title: string;
  status: 'OPEN' | 'DONE';
  dueAt: string | null;
  completedAt: string | null;
  urgent: boolean;
  assigneeName: string | null;
}

export interface InspectionAnswer {
  id: string;
  questionId: string | null;
  sortOrder: number;
  sectionName: string | null;
  text: string;
  guidance: string | null;
  answerType: AnswerType;
  weight: number;
  critical: boolean;
  photoRule: PhotoRule;
  noteOnFail: boolean;
  allowNa: boolean;
  numberMin: number | null;
  numberMax: number | null;
  numberUnit: string | null;
  answered: boolean;
  na: boolean;
  yes: boolean | null;
  scale: number | null;
  number: number | null;
  textValue: string | null;
  note: string | null;
  earned: number | null;
  possible: number | null;
  passed: boolean | null;
  gap: Gap | null;
  gapText: string | null;
  answeredAt: string | null;
  answeredByName: string | null;
  previousPassed: boolean | null;
  photos: { id: string; createdAt: string; mine: boolean }[];
  /** Şubenin tamamlanan denetimdeki notu ve fotoğrafları. */
  response?: { note: string; byName: string; updatedAt: string; canEdit: boolean } | null;
  branchPhotos?: { id: string; createdAt: string; canRemove: boolean }[];
  task: AnswerTask | null;
}

export interface SectionScore {
  name: string;
  earned: number;
  possible: number;
  pct: number | null;
  answered: number;
  total: number;
  failed: number;
}

export interface InspectionSignature {
  id: string;
  role: 'AUDITOR' | 'BRANCH';
  name: string;
  /** Çizgiler: [[x, y, x, y, …], …]; boşsa kişi adıyla onayladı. */
  strokes: number[][];
  signedAt: string;
  scorePct: number | null;
  passed: boolean | null;
}

export interface InspectionDetail extends InspectionRow {
  live: LiveScore;
  sections: SectionScore[];
  previous: { id: string; plannedDay: string; scorePct: number | null; passed: boolean | null } | null;
  answers: InspectionAnswer[];
  appeals?: InspectionAppeal[];
  canAppeal?: boolean;
  canDecideAppeal?: boolean;
  canRespond?: boolean;
  canSignAs?: InspectionSignature['role'] | null;
  signatures?: InspectionSignature[];
}

export interface MyInspections {
  open: InspectionRow[];
  recent: InspectionRow[];
  branches: { id: string; name: string; businessId: string; businessName: string }[];
  forms: { id: string; name: string; description: string | null; businessIds: string[]; questionCount: number; passPct: number }[];
}

export interface ReportBranch {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  archived: boolean;
  count: number;
  avgPct: number | null;
  minPct: number | null;
  maxPct: number | null;
  passRate: number | null;
  failed: number;
  criticalFails: number;
  failedItems: number;
  prevAvgPct: number | null;
  delta: number | null;
  lastDay: string | null;
  lastPct: number | null;
  lastInspectionId: string | null;
  tasks: number;
  openTasks: number;
  rank: number;
}

export interface InspectionReport {
  range: { from: string; to: string; grain: 'week' | 'month'; previous: { from: string; to: string } };
  summary: {
    count: number;
    avgPct: number | null;
    minPct: number | null;
    maxPct: number | null;
    passRate: number | null;
    failed: number;
    criticalFails: number;
    failedItems: number;
    prevCount: number;
    prevAvgPct: number | null;
    deltaPct: number | null;
    prevPassRate: number | null;
    deltaPassRate: number | null;
    prevCriticalFails: number;
    missed: number;
    cancelled: number;
    openNow: number;
    completionRate: number | null;
    tasks: number;
    openTasks: number;
    overdueTasks: number;
    branchCount: number;
    best: { branchId: string; branchName: string; avgPct: number | null } | null;
    worst: { branchId: string; branchName: string; avgPct: number | null } | null;
  };
  branches: ReportBranch[];
  trend: { bucket: string; label: string; count: number; avgPct: number | null; passRate: number | null; criticalFails: number }[];
  series: { branchId: string; branchName: string; points: (number | null)[] }[];
  sections: { name: string; pct: number | null; byBranch: Record<string, number | null> }[];
  questions: {
    questionId: string | null;
    text: string;
    sectionName: string;
    critical: boolean;
    answered: number;
    failed: number;
    na: number;
    failRate: number | null;
    pct: number | null;
    branchCount: number;
    failBranchCount: number;
    lastFailedDay: string | null;
  }[];
  questionTotal: number;
}

// ---------------------------------------------------------------------------
// Biçim
// ---------------------------------------------------------------------------

/** "%86,5" ya da "–". */
export function pctText(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return `%${numberFormat({ maximumFractionDigits: 1 }).format(Math.round(v * 10) / 10)}`;
}

/** Puan farkı: "+4,2 puan" / "−3 puan". */
export function deltaText(v: number | null | undefined): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (v === 0) return t('{n} puan', { n: 0 });
  const abs = numberFormat({ maximumFractionDigits: 1 }).format(Math.abs(v));
  return t('{n} puan', { n: `${signMark(v > 0 ? '+' : '−')}${abs}` });
}

/** Sonuç rozeti için durum. */
export function resultStatus(r: Pick<InspectionRow, 'status' | 'passed' | 'criticalFailed' | 'overdue'>): { status: 'ahead' | 'ontrack' | 'behind' | 'critical' | 'info' | 'locked'; label: string } {
  if (r.status === 'CANCELLED') return { status: 'locked', label: t('İptal edildi') };
  if (r.status === 'COMPLETED') {
    if (r.criticalFailed > 0) return { status: 'critical', label: t('Kritik uygunsuzluk') };
    return r.passed ? { status: 'ahead', label: t('Geçti') } : { status: 'behind', label: t('Kaldı|sınav') };
  }
  if (r.overdue) return { status: 'critical', label: t('Gecikti') };
  return r.status === 'IN_PROGRESS' ? { status: 'info', label: t('Sürüyor') } : { status: 'ontrack', label: t('Planlandı') };
}

/** Soru kurallarının kısa özeti: "Ağırlık 3 · Kritik · Uygunsuzsa fotoğraf". */
export function ruleSummary(q: Pick<Question, 'weight' | 'critical' | 'photoRule' | 'noteOnFail' | 'answerType' | 'numberMin' | 'numberMax' | 'numberUnit' | 'allowNa'>): string {
  const parts: string[] = [];
  if (q.answerType === 'TEXT') parts.push(t('Puansız'));
  else if (q.answerType === 'NUMBER' && q.numberMin === null && q.numberMax === null) parts.push(t('Puansız (aralık yok)'));
  else parts.push(t('Ağırlık {weight}', { weight: q.weight }));
  if (q.answerType === 'NUMBER' && (q.numberMin !== null || q.numberMax !== null)) parts.push(t('Uygun: {aralik}', { aralik: rangeText(q.numberMin, q.numberMax, q.numberUnit) }));
  if (q.critical) parts.push(t('Kritik'));
  if (q.photoRule === 'ALWAYS') parts.push(t('Fotoğraf zorunlu'));
  if (q.photoRule === 'ON_FAIL') parts.push(t('Uygunsuzsa fotoğraf'));
  if (q.noteOnFail) parts.push(t('Uygunsuzsa not'));
  if (!q.allowNa) parts.push(t('Uygulanmaz seçilemez'));
  return parts.join(' · ');
}

export function rangeText(min: number | null, max: number | null, unit: string | null): string {
  const u = unit ? ` ${unit}` : '';
  const n = (v: number) => numberFormat({ maximumFractionDigits: 2 }).format(v);
  if (min !== null && max !== null) return `${n(min)}–${n(max)}${u}`;
  if (min !== null) return t('en az {n}{u}', { n: n(min), u });
  if (max !== null) return t('en çok {n}{u}', { n: n(max), u });
  return t('aralık yok');
}

/** Yanıtın kısa metni: "Evet", "4 / 5", "6,5 °C", "Uygulanmaz". */
export function answerText(a: Pick<InspectionAnswer, 'answered' | 'na' | 'answerType' | 'yes' | 'scale' | 'number' | 'numberUnit' | 'textValue'>): string {
  if (!a.answered) return t('Yanıtlanmadı');
  if (a.na) return t('Uygulanmaz');
  if (a.answerType === 'YES_NO') return a.yes ? t('Evet') : t('Hayır');
  if (a.answerType === 'SCALE') return `${a.scale} / 5`;
  if (a.answerType === 'NUMBER') return `${numberFormat({ maximumFractionDigits: 2 }).format(a.number ?? 0)}${a.numberUnit ? ` ${a.numberUnit}` : ''}`;
  return a.textValue ?? '';
}

/** İtirazda düzeltilen değerin metni; soru denetimde duruyorsa birimiyle yazılır. */
export function appealValueText(v: AppealValue, a: InspectionAnswer | undefined): string {
  const answerType: AnswerType = a?.answerType ?? ('yes' in v ? 'YES_NO' : 'scale' in v ? 'SCALE' : 'number' in v ? 'NUMBER' : 'TEXT');
  return answerText({ answered: true, na: v.na, answerType, yes: v.yes ?? null, scale: v.scale ?? null, number: v.number ?? null, numberUnit: a?.numberUnit ?? null, textValue: v.textValue ?? null });
}

export const APPEAL_BADGE: Record<AppealStatus, { status: 'info' | 'ahead' | 'behind' | 'locked'; label: string }> = {
  PENDING: { status: 'info', label: tx('İtiraz bekliyor') },
  ACCEPTED: { status: 'ahead', label: tx('İtiraz kabul edildi') },
  REJECTED: { status: 'behind', label: tx('İtiraz reddedildi') },
  WITHDRAWN: { status: 'locked', label: tx('İtiraz geri alındı') },
};

export const WEEKDAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];

export function inspectionQs(params: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params) as [string, unknown][]) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Bölümlere göre gruplar; bölümsüz sorular "Genel" altında. */
export function groupBySection<T extends { sectionName: string | null }>(rows: T[]): { name: string; rows: T[] }[] {
  const out: { name: string; rows: T[] }[] = [];
  for (const r of rows) {
    const name = r.sectionName ?? t('Genel');
    const g = out.find((x) => x.name === name);
    if (g) g.rows.push(r);
    else out.push({ name, rows: [r] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export const INSPECTION_INVALIDATE = [
  'inspection-repeats',
  'inspection-meta',
  'inspection-sections',
  'inspection-questions',
  'inspection-forms',
  'inspection-form',
  'inspection-schedules',
  'inspections',
  'inspection',
  'inspection-my',
  'inspection-report',
  'tasks',
  'notifications',
  'notifications-count',
];

function useInspectionQuery<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useInspectionMeta = () => useInspectionQuery<InspectionMeta>('inspection-meta', '/inspections/meta');
export const useAuditors = (branchId: string | undefined) => useInspectionQuery<Auditor[]>('inspection-auditors', `/inspections/auditors${inspectionQs({ branchId })}`, !!branchId);
export const useSections = (includeArchived = false) => useInspectionQuery<SectionList>('inspection-sections', `/inspections/sections${inspectionQs({ includeArchived })}`);
export const useQuestions = (f: { includeArchived?: boolean; sectionId?: string; q?: string }) =>
  useInspectionQuery<QuestionList>('inspection-questions', `/inspections/questions${inspectionQs(f)}`, true, true);
export const useForms = (includeArchived = false) => useInspectionQuery<{ canEdit: boolean; items: Form[] }>('inspection-forms', `/inspections/forms${inspectionQs({ includeArchived })}`);
export const useForm = (id: string | null) => useInspectionQuery<FormDetail>('inspection-form', `/inspections/forms/${id}`, !!id);
export const useSchedules = (f: { includeArchived?: boolean; branchId?: string }) =>
  useInspectionQuery<{ items: Schedule[] }>('inspection-schedules', `/inspections/schedules${inspectionQs(f)}`);
export const useInspections = (f: Record<string, string | number | boolean | undefined>) =>
  useInspectionQuery<InspectionList>('inspections', `/inspections${inspectionQs(f)}`, true, true);
export const useInspection = (id: string | undefined) => useInspectionQuery<InspectionDetail>('inspection', `/inspections/${id}`, !!id);
/** Aynı şubede üst üste kalan madde: docs/sozlesme/denetimde-duzelmeyen-madde.md */
export interface RepeatFail {
  questionId: string;
  text: string;
  sectionName: string | null;
  critical: boolean;
  branchId: string;
  branchName: string;
  formName: string;
  nextDay: string | null;
  streak: number;
  since: string;
  last: { inspectionId: string; day: string; note: string | null };
  state: 'NONE' | 'OPEN' | 'CHECKING' | 'RETURNED';
  failedFixes: number;
}
export const useRepeatFails = (f: { branchId?: string; formId?: string }) => useInspectionQuery<{ days: number; items: RepeatFail[] }>('inspection-repeats', `/inspections/repeat-fails${inspectionQs(f)}`);
export const useMyInspections = () => useInspectionQuery<MyInspections>('inspection-my', '/inspections/my');
export const useInspectionReport = (f: Record<string, string | undefined>, enabled = true) =>
  useInspectionQuery<InspectionReport>('inspection-report', `/inspections/report${inspectionQs(f)}`, enabled, true);
