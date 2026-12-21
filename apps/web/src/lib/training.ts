/**
 * Eğitim modülü (kapanış turu, k-egitim): türler, adresler ve sorgular.
 *
 * Yönetici (Personel yönetimi) kurs hazırlar: metin, bağlantı ya da dosya
 * dersleri, kısa sınav, hedef kitle (herkes, işletme, şube, rol, kişi).
 * Personel `/m/egitim` ekranında dersleri bitirir, sınava girer, sertifikasını
 * indirir. Tamamlama raporu şube kırılımlı; CSV ve PDF iner.
 */
import type { PermissionKey } from './permissions';
import { useAccountMutation, useAccountQuery } from './queries';
import { t, tx } from '../i18n';

export const TRAINING_PATH = '/panel/egitim';
export const MY_TRAINING_PATH = '/m/egitim';
export const TRAINING_READERS: PermissionKey[] = ['PERSONNEL_MANAGE', 'PERSONNEL_VIEW'];
export const TRAINING_KEYS = ['training', 'my-training'];

export type CourseStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type LessonKind = 'TEXT' | 'LINK' | 'FILE';
export type TrainingState = 'NOT_STARTED' | 'IN_PROGRESS' | 'QUIZ' | 'FAILED' | 'COMPLETED' | 'EXPIRED';

export const COURSE_STATUS_LABEL: Record<CourseStatus, string> = { DRAFT: tx('Taslak'), PUBLISHED: tx('Yayında'), ARCHIVED: tx('Arşivde') };
export const LESSON_KIND_LABEL: Record<LessonKind, string> = { TEXT: tx('Metin'), LINK: tx('Bağlantı|ders'), FILE: tx('Dosya') };

export interface TrainingAudience {
  all: boolean;
  businessIds: string[];
  branchIds: string[];
  roleIds: string[];
  membershipIds: string[];
}

export interface TrainingCertificateRef {
  id: string;
  number: string;
  issuedAt: string;
  expiresAt: string | null;
}

export interface TrainingPersonStatus {
  membershipId: string;
  name: string;
  roleName: string;
  branchNames: string[];
  state: TrainingState;
  stateLabel: string;
  percent: number;
  lessonsDone: number;
  attempts: number;
  bestScore: number | null;
  startedAt: string | null;
  completedAt: string | null;
  dueDay: string | null;
  overdue: boolean;
  certificate: TrainingCertificateRef | null;
}

export interface TrainingCourseRow {
  id: string;
  title: string;
  category: string | null;
  status: CourseStatus;
  publishedAt: string | null;
  lessonCount: number;
  questionCount: number;
  minutes: number;
  audienceSummary: string;
  canManage: boolean;
  counts: { assigned: number; completed: number; inProgress: number; overdue: number; expired: number };
}

export interface TrainingLesson {
  id: string;
  title: string;
  kind: LessonKind;
  body: string;
  url: string | null;
  minutes: number;
  file: { name: string | null; mime: string | null; size: number | null } | null;
}

export interface TrainingQuestion {
  id?: string;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
}

export interface TrainingCourseDetail {
  id: string;
  title: string;
  description: string;
  category: string | null;
  status: CourseStatus;
  passScore: number;
  maxAttempts: number;
  dueDays: number | null;
  certificateValidDays: number | null;
  publishedAt: string | null;
  createdByName: string;
  audience: TrainingAudience;
  audienceSummary: string;
  canManage: boolean;
  lessons: TrainingLesson[];
  questions: TrainingQuestion[];
  people: TrainingPersonStatus[];
}

export interface TrainingOptions {
  accountScope: boolean;
  businesses: { id: string; name: string }[];
  branches: { id: string; name: string; businessId: string; businessName: string }[];
  roles: { id: string; name: string }[];
  people: { id: string; name: string; roleName: string }[];
}

export interface TrainingSummary {
  assigned: number;
  completed: number;
  inProgress: number;
  notStarted: number;
  expired: number;
  overdue: number;
  rate: number;
}

export interface TrainingReport {
  generatedAt: string;
  timeZone: string;
  scope: string;
  totals: TrainingSummary;
  courses: (TrainingSummary & { id: string; title: string; category: string | null })[];
  branches: (TrainingSummary & { id: string; name: string; businessName: string })[];
  people: (TrainingPersonStatus & { courseId: string; courseTitle: string })[];
  expiringSoon: (TrainingPersonStatus & { courseId: string; courseTitle: string })[];
}

export interface TrainingCertificateView {
  id: string;
  number: string;
  courseId: string;
  courseTitle: string;
  personName: string;
  score: number | null;
  issuedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  valid: boolean;
  validity: string;
  verification: string;
}

export interface MyTrainingRow extends TrainingPersonStatus {
  id: string;
  title: string;
  category: string | null;
  lessonCount: number;
  questionCount: number;
  minutes: number;
}

export interface MyTrainingList {
  courses: MyTrainingRow[];
  certificates: TrainingCertificateView[];
}

export interface MyTrainingDetail extends TrainingPersonStatus {
  id: string;
  title: string;
  description: string;
  category: string | null;
  passScore: number;
  maxAttempts: number;
  certificateValidDays: number | null;
  lessons: (TrainingLesson & { done: boolean })[];
  questionCount: number;
  quiz: { id: string; text: string; options: string[] }[] | null;
  attemptsLeft: number | null;
  attemptHistory: { score: number; passed: boolean; createdAt: string }[];
  certificates: TrainingCertificateView[];
}

export interface QuizResult {
  score: number;
  correct: number;
  total: number;
  passScore: number;
  passed: boolean;
  attemptsLeft: number | null;
  results: { id: string; correct: boolean; chosen: number | null; correctIndex: number | null; explanation: string | null }[];
  certificate: TrainingCertificateRef | null;
}

const qs = (o: Record<string, string | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v);
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&')}` : '';
};

export const trainingReportPath = (o: { courseId?: string; branchId?: string; format?: 'csv' | 'pdf' }) => `/training/report${qs(o)}`;

export const useTrainingCourses = () => useAccountQuery<TrainingCourseRow[]>('training', '/training/courses', true, ['courses']);
export const useTrainingCourse = (id: string | undefined) => useAccountQuery<TrainingCourseDetail>('training', `/training/courses/${id}`, !!id, ['course', id]);
export const useTrainingOptions = (enabled = true) => useAccountQuery<TrainingOptions>('training', '/training/options', enabled, ['options']);
export const useTrainingReport = (o: { courseId?: string; branchId?: string }) => useAccountQuery<TrainingReport>('training', trainingReportPath(o), true, ['report', o.courseId, o.branchId]);
export const useMyTraining = (enabled = true) => useAccountQuery<MyTrainingList>('my-training', '/training/my', enabled);
export const useMyTrainingCourse = (id: string | undefined) => useAccountQuery<MyTrainingDetail>('my-training', `/training/my/${id}`, !!id, [id]);

export const useTrainingMutation = <TVars, TRes = unknown>(fn: Parameters<typeof useAccountMutation<TVars, TRes>>[0]) => useAccountMutation<TVars, TRes>(fn, TRAINING_KEYS);

export const emptyAudience = (): TrainingAudience => ({ all: false, businessIds: [], branchIds: [], roleIds: [], membershipIds: [] });

/** Durum rozetinin tonu (tasarım dizgesindeki `StatusBadge` adları). */
export function stateTone(s: { state: TrainingState; overdue: boolean }): 'ahead' | 'ontrack' | 'behind' | 'critical' | 'info' | 'locked' {
  if (s.overdue) return 'critical';
  switch (s.state) {
    case 'COMPLETED':
      return 'ahead';
    case 'FAILED':
    case 'EXPIRED':
      return 'critical';
    case 'QUIZ':
    case 'IN_PROGRESS':
      return 'ontrack';
    default:
      return 'behind';
  }
}

export const minutesText = (m: number) => (m >= 60 ? (m % 60 ? t('{h} sa {m} dk', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} sa', { h: Math.floor(m / 60) })) : t('{n} dk', { n: m }));
