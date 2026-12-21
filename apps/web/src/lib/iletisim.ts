/** Genel merkez ↔ şube yazışması ve öneri kutusu: türler, sorgular, sabitler. */
import type { PermissionKey } from './permissions';
import { useAccountQuery } from './queries';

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
  mySide: HqSide;
  unread: boolean;
  waitingOn: HqSide | null;
  waitingOnMe: boolean;
  overdue: boolean;
}

export interface HqMessage {
  id: string;
  side: HqSide;
  sideLabel: string;
  mine: boolean;
  authorName: string;
  body: string;
  createdAt: string;
  file: { name: string; mime: string; size: number } | null;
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
  counts: { open: number; unread: number; waitingOnMe: number; overdue: number };
  sides: HqSide[];
}

export const HQ_PATH = '/panel/sube-yazismalari';
/** Menü ve rotada: duyuru ya da görev yönetimi olan herkes (yan şubeye göre sunucuda belirlenir). */
export const HQ_PERMS: readonly PermissionKey[] = ['ANNOUNCEMENT_MANAGE', 'TASK_MANAGE'];
export const HQ_KEYS = ['hq-messages', 'hq-message', 'hq-branches'];

export const HQ_CATEGORY_OPTIONS = [
  { value: 'GENERAL', label: 'Genel' },
  { value: 'OPERATIONS', label: 'Operasyon' },
  { value: 'STOCK', label: 'Stok ve sevkiyat' },
  { value: 'STAFF', label: 'Personel' },
  { value: 'FINANCE', label: 'Finans' },
  { value: 'TECHNICAL', label: 'Teknik' },
];

export const SIDE_LABEL: Record<HqSide, string> = { HQ: 'Genel merkez', BRANCH: 'Şube' };

export function qs(params: Record<string, string | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useHqList = (status: string, branchId?: string, q?: string) =>
  useAccountQuery<HqList>('hq-messages', `/hq-messages${qs({ status, branchId, q })}`, true, [status, branchId, q]);
export const useHqConversation = (id: string | undefined) =>
  useAccountQuery<HqConversationDetail>('hq-message', `/hq-messages/${id}`, !!id, [id]);
export const useHqBranches = () => useAccountQuery<{ items: { id: string; name: string; side: HqSide }[] }>('hq-branches', '/hq-messages/branches');

/** Yazışma satırındaki durum metni: kim bekliyor, gecikti mi. */
export function waitText(c: Pick<HqConversation, 'status' | 'waitingOn' | 'waitingOnMe' | 'overdue' | 'mySide'>): string | null {
  if (c.status !== 'OPEN' || !c.waitingOn) return null;
  if (c.waitingOnMe) return c.overdue ? 'Yanıtınız gecikti' : 'Yanıtınızı bekliyor';
  return `${SIDE_LABEL[c.waitingOn]} yanıtı bekleniyor${c.overdue ? ' (gecikti)' : ''}`;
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
  { value: 'IDEA', label: 'Öneri', hint: 'Yeni bir özellik ya da iyileştirme' },
  { value: 'BUG', label: 'Hata bildirimi', hint: 'Bir şey beklendiği gibi çalışmıyor' },
  { value: 'PRAISE', label: 'Beğeni', hint: 'Beğendiğiniz bir şey' },
  { value: 'OTHER', label: 'Diğer', hint: '' },
];
export const FEEDBACK_STATUS_COLOR: Record<string, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  NEW: 'default',
  REVIEWING: 'info',
  PLANNED: 'warning',
  DONE: 'success',
  DECLINED: 'default',
};
export const FEEDBACK_STATUS_OPTIONS = [
  { value: 'NEW', label: 'Yeni' },
  { value: 'REVIEWING', label: 'İnceleniyor' },
  { value: 'PLANNED', label: 'Planlandı' },
  { value: 'DONE', label: 'Yayında' },
  { value: 'DECLINED', label: 'Şimdilik yok' },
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
