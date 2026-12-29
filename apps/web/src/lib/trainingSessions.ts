/**
 * Yüz yüze eğitim oturumu ve eğitim ihtiyacı (kapanış turu, k-egitim).
 */
import { useAccountMutation, useAccountQuery } from './queries';
import { TRAINING_PATH } from './training';
import { currentLocale, tx } from '../i18n';

export const SESSIONS_PATH = `${TRAINING_PATH}?sekme=oturumlar`;
export const NEEDS_PATH = `${TRAINING_PATH}?sekme=ihtiyaclar`;
export const SESSION_KEYS = ['training-sessions', 'my-training-sessions', 'training-needs', 'my-training-needs', 'training', 'my-training'];

export type SessionStatus = 'PLANNED' | 'DONE' | 'CANCELLED';
export type Rsvp = 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'WAITLIST';
export type NeedPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type NeedStatus = 'OPEN' | 'PLANNED' | 'DONE' | 'REJECTED';
export type NeedSource = 'INSPECTION' | 'COMPLAINT';

export const SESSION_STATUS_LABEL: Record<SessionStatus, string> = { PLANNED: tx('Planlandı'), DONE: tx('Bitti'), CANCELLED: tx('İptal|durum') };
export const RSVP_LABEL: Record<Rsvp, string> = { INVITED: tx('Yanıt bekleniyor'), ACCEPTED: tx('Katılacak'), DECLINED: tx('Katılmayacak'), WAITLIST: tx('Bekleme listesinde') };
export const NEED_PRIORITY_LABEL: Record<NeedPriority, string> = { LOW: tx('Düşük'), MEDIUM: tx('Orta'), HIGH: tx('Yüksek') };
export const NEED_STATUS_LABEL: Record<NeedStatus, string> = { OPEN: tx('Açık'), PLANNED: tx('Planlandı'), DONE: tx('Karşılandı'), REJECTED: tx('Reddedildi') };

export interface SessionCounts {
  invited: number;
  accepted: number;
  declined: number;
  waitlist: number;
  pending: number;
  attended: number;
  /** Yoksa sunucu eskidir: `absent` ve `score` gönderilmez. */
  absent?: number;
}

export type Attendance = 'PRESENT' | 'ABSENT' | null;

export interface SessionRow {
  id: string;
  title: string;
  description: string | null;
  courseId: string | null;
  courseTitle: string | null;
  branchId: string | null;
  branchName: string | null;
  location: string;
  trainerName: string;
  trainerMembershipId: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number | null;
  waitlist: boolean;
  certificate: boolean;
  status: SessionStatus;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  counts: SessionCounts;
  full: boolean;
  canManage: boolean;
}

export interface SessionAttendee {
  membershipId: string;
  personName: string;
  rsvp: Rsvp;
  rsvpLabel: string;
  respondedAt: string | null;
  declineReason: string | null;
  waitlistedAt: string | null;
  checkedInAt: string | null;
  checkInMethod: 'PANEL' | 'CODE' | null;
  attendance?: Attendance;
  score?: number | null;
  completedAt: string | null;
  certificateId: string | null;
}

export interface SessionDetail extends SessionRow {
  checkInCode: string | null;
  checkInOpen: boolean;
  attendees: SessionAttendee[];
  feedback: { count: number; average: number | null; counts: number[]; comments: string[] };
  needs: { id: string; subject: string; status: NeedStatus }[];
}

export interface MySession {
  id: string;
  title: string;
  description: string | null;
  courseId: string | null;
  courseTitle: string | null;
  branchName: string | null;
  location: string;
  trainerName: string;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
  cancelReason: string | null;
  capacity: number | null;
  seatsLeft: number | null;
  rsvp: Rsvp;
  rsvpLabel: string;
  waitlistPosition: number | null;
  attendance?: Attendance;
  score?: number | null;
  checkedInAt: string | null;
  completedAt: string | null;
  certificateId: string | null;
  rating: number | null;
  feedback: string | null;
  canRespond: boolean;
  canCheckIn: boolean;
  canRate: boolean;
}

export interface TrainingNeed {
  id: string;
  subject: string;
  reason: string;
  priority: NeedPriority;
  priorityLabel: string;
  status: NeedStatus;
  statusLabel: string;
  membershipId: string | null;
  personName: string | null;
  branchId: string | null;
  branchName: string | null;
  requestedByName: string;
  sourceType: NeedSource | null;
  sourceId: string | null;
  sourceLabel: string | null;
  courseId: string | null;
  courseTitle: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  note: string | null;
  createdAt: string;
  closedAt: string | null;
  canManage: boolean;
}

export interface NeedBranchSummary {
  branchId: string | null;
  branchName: string;
  open: number;
  planned: number;
  done: number;
  rejected: number;
  highOpen: number;
  topSubjects: { subject: string; count: number }[];
}

export interface NeedList {
  canManage: boolean;
  items: TrainingNeed[];
  summary: NeedBranchSummary[];
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const useTrainingSessions = (o: { status?: string; branchId?: string } = {}, enabled = true) =>
  useAccountQuery<{ canManage: boolean; items: SessionRow[] }>('training-sessions', `/training-sessions${qs(o)}`, enabled, ['list', o.status, o.branchId]);
/** Sunucu araması: oturum, eğitmen, yer, kurs ve katılımcı adı. Eski sunucu `400` verir. */
export const useTrainingSessionSearch = (o: { status?: string; q: string }) =>
  useAccountQuery<{ canManage: boolean; items: SessionRow[] }>('training-sessions', `/training-sessions${qs(o)}`, !!o.q, ['arama', o.status, o.q]);
export const useTrainingSession = (id: string | undefined) => useAccountQuery<SessionDetail>('training-sessions', `/training-sessions/${id}`, !!id, ['detail', id]);
export const useMyTrainingSessions = (enabled = true) => useAccountQuery<{ items: MySession[] }>('my-training-sessions', '/training-sessions/my', enabled);
export const useTrainingNeeds = (o: { status?: string; branchId?: string; sourceId?: string } = {}, enabled = true) =>
  useAccountQuery<NeedList>('training-needs', `/training-needs${qs(o)}`, enabled, ['list', o.status, o.branchId, o.sourceId]);
export const useMyTrainingNeeds = (enabled = true) => useAccountQuery<{ items: TrainingNeed[] }>('my-training-needs', '/training-needs/my', enabled);

export const useSessionMutation = <TVars, TRes = unknown>(fn: Parameters<typeof useAccountMutation<TVars, TRes>>[0]) => useAccountMutation<TVars, TRes>(fn, SESSION_KEYS);

/** Tarih ve saat aralığını kısa yazar: "12 Mart Cum 10:00–12:00". */
export function sessionWhen(s: { startsAt: string; endsAt: string }): string {
  const a = new Date(s.startsAt);
  const b = new Date(s.endsAt);
  const d = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'long', weekday: 'short' }).format(a);
  const t = (x: Date) => new Intl.DateTimeFormat(currentLocale(), { hour: '2-digit', minute: '2-digit' }).format(x);
  return `${d} ${t(a)}–${t(b)}`;
}

/** `datetime-local` alanı için yerel saat ("2027-03-01T10:00"). */
export function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const sessionTone = (s: { status: SessionStatus }): 'ontrack' | 'info' | 'locked' => (s.status === 'DONE' ? 'ontrack' : s.status === 'PLANNED' ? 'info' : 'locked');
export const needTone = (n: { status: NeedStatus; priority: NeedPriority }): 'critical' | 'behind' | 'info' | 'ontrack' | 'locked' =>
  n.status === 'DONE' ? 'ontrack' : n.status === 'REJECTED' ? 'locked' : n.status === 'PLANNED' ? 'info' : n.priority === 'HIGH' ? 'critical' : 'behind';
export const rsvpTone = (r: Rsvp): 'ontrack' | 'info' | 'locked' | 'behind' => (r === 'ACCEPTED' ? 'ontrack' : r === 'WAITLIST' ? 'behind' : r === 'DECLINED' ? 'locked' : 'info');

/** Denetim ya da şikâyet kaydından ihtiyaç açma bağlantısı (Eğitimler › İhtiyaçlar, form açık gelir). */
export const needFromSourcePath = (type: NeedSource, id: string, label?: string) =>
  `${NEEDS_PATH}&kaynak=${type}:${encodeURIComponent(id)}${label ? `&etiket=${encodeURIComponent(label)}` : ''}`;
