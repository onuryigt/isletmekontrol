/** Genel merkez ↔ şube yazışması ve öneri kutusu: türler, sorgular, sabitler. */
import type { PermissionKey } from './permissions';
import { durationText } from './phase54';
import { useAccountListQuery, useAccountQuery } from './queries';
import { t, tx } from '../i18n';

export type HqSide = 'HQ' | 'BRANCH';

export interface HqConversation {
  id: string;
  number: number;
  branchId: string;
  branchName: string;
  subject: string;
  category: string;
  categoryLabel: string;
  urgent: boolean;
  status: 'OPEN' | 'CLOSED';
  startedBy: HqSide;
  createdByName: string;
  groupId: string | null;
  replyDueAt: string | null;
  messageCount: number;
  lastMessageAt: string;
  lastMessageSide: HqSide;
  hqReadAt: string | null;
  hqReadByName: string | null;
  branchReadAt: string | null;
  branchReadByName: string | null;
  taskId: string | null;
  supportTicketId: string | null;
  closedAt: string | null;
  createdAt: string;
  /** Yalnız okuyanda boştur. */
  mySide: HqSide | null;
  unread: boolean;
  waitingOn: HqSide | null;
  waitingOnMe: boolean;
  overdue: boolean;
  /** Bundan sonrası docs/sozlesme/merkez-yazismasi.md; `firstReply` yoksa sunucu eskidir. */
  firstReply?: { targetMinutes: number; replyMinutes: number | null; waitingMinutes: number | null; late: boolean };
  peerBranchId?: string | null;
  peerBranchName?: string | null;
  readOnly?: boolean;
  waitingOnName?: string | null;
  assignee?: HqPerson | null;
  otherAssignee?: HqPerson | null;
  assignees?: Record<HqSide, HqPerson | null>;
  resolveDueAt?: string | null;
  resolveOverdue?: boolean;
  /** Listede son mesajın başı. */
  preview?: string | null;
}

export interface HqPerson { membershipId: string; name: string }

export interface HqMessage {
  id: string;
  side: HqSide;
  sideLabel: string;
  mine: boolean;
  authorName: string;
  body: string;
  createdAt: string;
  file: { name: string; mime: string; size: number } | null;
  files?: { id: string; name: string; mime: string; size: number }[];
  seenAt: string | null;
  seenBy: string | null;
}

export interface HqConversationDetail extends HqConversation {
  canConvertToTask: boolean;
  canConvertToTicket: boolean;
  messages: HqMessage[];
}

export interface HqList {
  items: HqConversation[];
  counts: { open: number; unread: number; waitingOnMe: number; overdue: number; resolveOverdue?: number; overdueAll?: number; assignedToMe?: number };
  sides: HqSide[];
  page?: number;
  pageSize?: number;
  total?: number;
}

export const HQ_PATH = '/panel/sube-yazismalari';
/** Menü ve rotada: duyuru ya da görev yönetimi olan herkes (yan şubeye göre sunucuda belirlenir). */
export const HQ_PERMS: readonly PermissionKey[] = ['ANNOUNCEMENT_MANAGE', 'TASK_MANAGE', 'HQ_MESSAGE_VIEW', 'BRANCH_MESSAGE'];
export const HQ_KEYS = ['hq-messages', 'hq-message', 'hq-branches', 'hq-assignees'];

export const HQ_CATEGORY_OPTIONS = [
  { value: 'GENERAL', label: tx('Genel') },
  { value: 'OPERATIONS', label: tx('Operasyon') },
  { value: 'STOCK', label: tx('Stok ve sevkiyat') },
  { value: 'STAFF', label: tx('Personel') },
  { value: 'FINANCE', label: tx('Finans') },
  { value: 'TECHNICAL', label: tx('Teknik') },
];

export const SIDE_LABEL: Record<HqSide, string> = { HQ: tx('Genel merkez'), BRANCH: tx('Şube') };

export function qs(params: Record<string, string | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useHqList = (f: { status: string; branchId?: string; q?: string; kind?: string; assignee?: string; page?: string; pageSize?: string }) =>
  useAccountListQuery<HqList>('hq-messages', `/hq-messages${qs(f)}`);
/** Şubeler arası yazışma başlatabilen kişinin şubeleri; `from` boşsa başlatamaz. */
export const useHqPeers = (enabled: boolean) =>
  useAccountQuery<{ from: { id: string; name: string }[]; to: { id: string; name: string; reachable: boolean }[] }>('hq-peers', '/hq-messages/peers', enabled);
export const useHqAssignees = (id: string, enabled: boolean) =>
  useAccountQuery<{ items: (HqPerson & { role: string; me: boolean })[] }>('hq-assignees', `/hq-messages/${id}/assignees`, enabled, [id]);
export const useHqConversation = (id: string | undefined) =>
  useAccountQuery<HqConversationDetail>('hq-message', `/hq-messages/${id}`, !!id, [id]);
export const useHqBranches = () => useAccountQuery<{ items: { id: string; name: string; side: HqSide }[] }>('hq-branches', '/hq-messages/branches');

/** Yanın adı: şubeler arası yazışmada iki yan da şube adıyla anılır. */
export function sideName(c: Pick<HqConversation, 'branchName' | 'peerBranchId' | 'peerBranchName'>, side: HqSide): string {
  if (!c.peerBranchId) return t(SIDE_LABEL[side]);
  return side === 'HQ' ? (c.peerBranchName ?? t('Şube')) : c.branchName;
}

/** İlk yanıtın süresi ya da bekleyişi, hedefiyle. */
export function firstReplyText(r: HqConversation['firstReply']): string | null {
  if (!r) return null;
  const hedef = durationText(r.targetMinutes);
  if (r.replyMinutes !== null) return t('İlk yanıt {sure} (hedef {hedef})', { sure: durationText(r.replyMinutes), hedef });
  if (r.waitingMinutes === null) return null;
  return r.late
    ? t('{sure} yanıt bekliyor · hedef {hedef} aşıldı', { sure: durationText(r.waitingMinutes), hedef })
    : t('{sure} yanıt bekliyor · hedef {hedef}', { sure: durationText(r.waitingMinutes), hedef });
}

/** ISO zamanı `datetime-local` kutusunun yerel biçimine çevirir. */
export function localInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Yazışma satırındaki durum metni: kim bekliyor, gecikti mi. */
export function waitText(c: Pick<HqConversation, 'status' | 'waitingOn' | 'waitingOnMe' | 'overdue' | 'mySide' | 'waitingOnName' | 'peerBranchId'>): string | null {
  if (c.status !== 'OPEN' || !c.waitingOn) return null;
  if (c.waitingOnMe) return c.overdue ? t('Yanıtınız gecikti') : t('Yanıtınızı bekliyor');
  const taraf = c.peerBranchId && c.waitingOnName ? c.waitingOnName : t(SIDE_LABEL[c.waitingOn]);
  return c.overdue ? t('{taraf} yanıtı bekleniyor (gecikti)', { taraf }) : t('{taraf} yanıtı bekleniyor', { taraf });
}

// ---- Öneri ve geri bildirim ----

export interface Feedback {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  body: string;
  page: string | null;
  rating: number | null;
  status: string;
  statusLabel: string;
  teamNote: string | null;
  teamNoteAt: string | null;
  createdByName: string;
  createdAt: string;
}

export const FEEDBACK_PATH = '/panel/oneriler';
export const FEEDBACK_KINDS = [
  { value: 'IDEA', label: tx('Öneri'), hint: tx('Yeni bir özellik ya da iyileştirme') },
  { value: 'BUG', label: tx('Hata bildirimi'), hint: tx('Bir şey beklendiği gibi çalışmıyor') },
  { value: 'PRAISE', label: tx('Beğeni'), hint: tx('Beğendiğiniz bir şey') },
  { value: 'OTHER', label: tx('Diğer'), hint: '' },
];
export const FEEDBACK_STATUS_COLOR: Record<string, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  NEW: 'default',
  REVIEWING: 'info',
  PLANNED: 'warning',
  DONE: 'success',
  DECLINED: 'default',
};
export const FEEDBACK_STATUS_OPTIONS = [
  { value: 'NEW', label: tx('Yeni') },
  { value: 'REVIEWING', label: tx('İnceleniyor') },
  { value: 'PLANNED', label: tx('Planlandı') },
  { value: 'DONE', label: tx('Yayında') },
  { value: 'DECLINED', label: tx('Şimdilik yok') },
];
export const FEEDBACK_KEYS = ['feedback'];
export const useFeedback = () => useAccountQuery<{ items: Feedback[]; seesAll: boolean }>('feedback', '/feedback');

export interface PlatformFeedbackRow {
  id: string;
  account_id: string;
  account_name: string;
  kind: string;
  kindLabel: string;
  title: string;
  body: string;
  page: string | null;
  rating: number | null;
  status: string;
  statusLabel: string;
  team_note: string | null;
  created_by_name: string;
  created_at: string;
}
