/**
 * Zamanlanmış bildirimler ve yönetici duyuruları (42. aşama): yanıt
 * tipleri, sorgular ve ekranların ortak hesapları.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { ShiftCover } from '../api/types';
import type { Status } from '../components/ui';
import { timeOf } from './format';
import type { PermissionKey } from './permissions';
import { useSession } from './session';
import { t, tx } from '../i18n';

export const ANNOUNCEMENTS_PATH = '/panel/duyurular';
export const LATE_PATH = '/panel/gec-kalanlar';
export const REMINDER_SETTINGS_PATH = '/panel/hatirlatmalar';
export const MY_ANNOUNCEMENTS_PATH = '/m/duyurular';

/** Hatırlatma ayarlarını görebilenler (değiştirmek için işletme düzenleme yetkisi gerekir). */
export const REMINDER_SETTINGS_READERS: readonly PermissionKey[] = ['BUSINESS_UPDATE', 'ATTENDANCE_VIEW', 'SHIFT_MANAGE', 'TASK_MANAGE', 'ANNOUNCEMENT_MANAGE'];

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export type AnnouncementAudience = 'ALL' | 'MEMBERS' | 'ON_SHIFT' | 'CLOCKED_IN';
export type AnnouncementStatus = 'DRAFT' | 'SCHEDULED' | 'SENT';
export type AnnouncementBucket = AnnouncementStatus | 'ARCHIVED';

export interface AnnouncementOptions {
  accountScope: boolean;
  /** Gönderme izni; eski sunucuda yok, açık sayılır. */
  canSend?: boolean;
  branches: { id: string; name: string; businessName: string; timeZone: string }[];
  people: { id: string; name: string; roleName: string; isOwner: boolean; branchIds: string[]; allBranches: boolean }[];
  templates: number;
  today: string;
  limits: { title: number; body: number; imageBytes: number; members: number; scheduleDays: number };
}

export interface AnnouncementSummary {
  id: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  audienceLabel: string;
  branchIds: string[];
  branchNames: string[];
  memberCount: number;
  status: AnnouncementStatus;
  archived: boolean;
  sendAt: string | null;
  sentAt: string | null;
  hasImage: boolean;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  lastReminderAt: string | null;
  recipientCount: number;
  readCount: number;
  unreadCount: number;
  readPercent: number;
}

export interface AnnouncementRecipient {
  membershipId: string;
  name: string;
  active: boolean;
  roleName: string | null;
  branchNames: string[];
  read: boolean;
  readAt: string | null;
}

export interface AnnouncementDetail extends AnnouncementSummary {
  memberIds: string[];
  members: { id: string; name: string }[];
  template: { id: string; name: string } | null;
  image: { mime: string; size: number } | null;
  remindWaitMinutes: number | null;
  canEdit: boolean;
  /** Gönderilmiş duyuruda yalnız başlık ve metin. Eski sunucuda yok. */
  canEditText?: boolean;
  /** Eski sunucuda yok: yalnız taslak silinir. */
  canDelete?: boolean;
  /** Arşivleme ve gönderme izinleri; eski sunucuda yok, açık sayılır. */
  canArchive?: boolean;
  canSend?: boolean;
  recipients: AnnouncementRecipient[];
  viewerIsSender: boolean;
}

export interface AnnouncementList {
  counts: Record<AnnouncementBucket, number>;
  summary: { sent: number; sentLast30: number; recipients: number; readPercent: number; unread: number };
  items: AnnouncementSummary[];
}

export interface AnnouncementTemplate {
  id: string;
  name: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  audienceLabel: string;
  hasImage: boolean;
  useCount: number;
  lastUsedAt: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MyAnnouncement {
  id: string;
  title: string;
  body: string;
  hasImage: boolean;
  sentAt: string | null;
  createdByName: string;
  read: boolean;
  readAt: string | null;
}

export type LateStatus = 'LATE' | 'NOT_STARTED' | 'ON_TIME' | 'ABSENT' | 'ON_LEAVE' | 'UPCOMING';

export interface LateRow {
  shiftId: string;
  membershipId: string;
  personName: string;
  active: boolean;
  branchId: string;
  branchName: string;
  businessId: string;
  timeZone: string;
  startsAt: string;
  endsAt: string;
  confirmed: boolean;
  status: LateStatus;
  statusLabel: string;
  lateMinutes: number;
  toleranceMinutes: number;
  firstClockIn: string | null;
  clockInBranchName: string | null;
  lastClockOut: string | null;
  lastNoticeAt: string | null;
  lastNoticeKind: string | null;
  canRemind: boolean;
  remindWaitMinutes: number;
  /** Yerine yazılan kişi; eski sunucu alanı göndermez. */
  cover?: ShiftCover | null;
}

export interface LateSummary {
  scheduled: number;
  started: number;
  onTime: number;
  late: number;
  severe: number;
  notStarted: number;
  absent: number;
  onLeave: number;
  upcoming: number;
  averageLateMinutes: number | null;
  onTimePercent: number | null;
}

export interface LateList {
  day: string;
  today: string;
  isToday: boolean;
  generatedAt: string;
  branches: { id: string; name: string; businessName: string }[];
  summary: LateSummary;
  perBranch: { branchId: string; branchName: string; businessName: string; scheduled: number; late: number; notStarted: number; absent: number; onTimePercent: number | null }[];
  rows: LateRow[];
}

export interface ReminderPolicy {
  shiftEveningEnabled: boolean;
  shiftEveningMinute: number;
  shiftBeforeEnabled: boolean;
  shiftBeforeMinutes: number;
  remindUnconfirmed: boolean;
  lateToleranceMinutes: number;
  notStartedEnabled: boolean;
  notStartedMinutes: number;
  /** Gün bitince mesaiye gelmeyenleri bildir. Eski sunucu göndermez. */
  noShowEnabled?: boolean;
  lateArrivalEnabled: boolean;
  lateArrivalMinutes: number;
  clockOutEnabled: boolean;
  clockOutMinutes: number;
  clockOutEscalateMinutes: number;
  taskDueEnabled: boolean;
  taskDueMinutes: number;
  taskOverdueEnabled: boolean;
  taskDigestEnabled: boolean;
  taskDigestMinute: number;
}

export interface ReminderSettings {
  defaults: ReminderPolicy;
  items: {
    businessId: string;
    businessName: string;
    timeZone: string;
    policy: ReminderPolicy;
    customized: boolean;
    updatedAt: string | null;
    updatedByName: string | null;
    canEdit: boolean;
  }[];
}

export interface NoticeLogItem {
  id: string;
  kind: string;
  kindLabel: string;
  summary: string | null;
  recipients: number;
  branchId: string | null;
  branchName: string | null;
  entityType: string | null;
  entityId: string | null;
  membershipId: string | null;
  createdAt: string;
}

export interface NoticeLog {
  from: string;
  to: string;
  kinds: { code: string; label: string }[];
  total: number;
  reached: number;
  byKind: { kind: string; label: string; count: number }[];
  items: NoticeLogItem[];
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Bu aşamanın sorgularının anahtarları: değişiklikten sonra tazelenir. */
export const NOTICE_INVALIDATE = ['announcements', 'announcement', 'announcement-templates', 'announcement-options', 'my-announcements', 'notice-log'];

function useNoticeQuery<T>(name: string, path: string, opts: { enabled?: boolean; keep?: boolean; refetchMs?: number } = {}) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && (opts.enabled ?? true),
    placeholderData: opts.keep ? keepPreviousData : undefined,
    refetchInterval: opts.refetchMs,
  });
}

export const useAnnouncementOptions = (enabled = true) => useNoticeQuery<AnnouncementOptions>('announcement-options', '/announcements/options', { enabled });
export const useAnnouncements = (f: { status?: AnnouncementBucket; q?: string; branchId?: string; from?: string; to?: string }) =>
  useNoticeQuery<AnnouncementList>('announcements', `/announcements${qs(f)}`, { keep: true });
export const useAnnouncement = (id: string | null) => useNoticeQuery<AnnouncementDetail>('announcement', `/announcements/${id}`, { enabled: !!id });
export const useAnnouncementTemplates = (archived = false, enabled = true) =>
  useNoticeQuery<AnnouncementTemplate[]>('announcement-templates', `/announcements/templates${qs({ archived })}`, { enabled });
export const useMyAnnouncements = () => useNoticeQuery<{ unread: number; items: MyAnnouncement[] }>('my-announcements', '/announcements/my');
export const useMyAnnouncement = (id: string | undefined) => useNoticeQuery<MyAnnouncement>('my-announcements', `/announcements/my/${id}`, { enabled: !!id });
/** Canlı ekran: bugün seçiliyse dakikada bir tazelenir. */
export const useLateList = (f: { day?: string; branchId?: string }, live: boolean) =>
  useNoticeQuery<LateList>('late-list', `/attendance/late${qs(f)}`, { keep: true, refetchMs: live ? 60_000 : undefined });
export const useReminderSettings = () => useNoticeQuery<ReminderSettings>('reminder-settings', '/reminder-settings');
export const useNoticeLog = (f: { from?: string; to?: string; kind?: string; branchId?: string; q?: string }, enabled = true) =>
  useNoticeQuery<NoticeLog>('notice-log', `/notice-log${qs(f)}`, { keep: true, enabled });

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

export const AUDIENCE_LABEL: Record<AnnouncementAudience, string> = {
  ALL: tx('Herkes'),
  MEMBERS: tx('Seçili kişiler'),
  ON_SHIFT: tx('O gün vardiyası olanlar'),
  CLOCKED_IN: tx('Şu an mesaide olanlar'),
};

export const AUDIENCE_HELP: Record<AnnouncementAudience, string> = {
  ALL: tx('Seçtiğiniz şubelerde çalışan herkes (hesap sahipleri hariç).'),
  MEMBERS: tx('Yalnızca adını seçtiğiniz kişiler.'),
  ON_SHIFT: tx('Duyurunun gittiği gün, seçtiğiniz şubelerde vardiyası olanlar. Kişiler gönderim anında belirlenir.'),
  CLOCKED_IN: tx('Gönderim anında seçtiğiniz şubelerde mesaiye giriş yapmış, henüz çıkmamış olanlar (molada olanlar dahil).'),
};

export const BUCKET_LABEL: Record<AnnouncementBucket, string> = {
  SENT: tx('Gönderilenler'),
  SCHEDULED: tx('Zamanlanmış'),
  DRAFT: tx('Taslaklar'),
  ARCHIVED: tx('Arşiv'),
};

export function announcementState(a: Pick<AnnouncementSummary, 'status' | 'archived'>): { label: string; status: Status } {
  if (a.archived) return { label: t('Arşivde'), status: 'locked' };
  if (a.status === 'SENT') return { label: t('Gönderildi'), status: 'ahead' };
  if (a.status === 'SCHEDULED') return { label: t('Zamanlandı'), status: 'info' };
  return { label: t('Taslak'), status: 'ontrack' };
}

/** Okunma oranının rengi: yarıdan azı okuduysa uyarı. */
export function readStatus(a: Pick<AnnouncementSummary, 'recipientCount' | 'readPercent'>): Status {
  if (!a.recipientCount) return 'info';
  if (a.readPercent >= 80) return 'ahead';
  if (a.readPercent >= 50) return 'ontrack';
  return 'behind';
}

export const LATE_STATE: Record<LateStatus, { label: string; status: Status }> = {
  NOT_STARTED: { label: tx('Henüz gelmedi'), status: 'critical' },
  LATE: { label: tx('Geç geldi'), status: 'behind' },
  ABSENT: { label: tx('Gelmedi'), status: 'critical' },
  ON_TIME: { label: tx('Zamanında'), status: 'ahead' },
  UPCOMING: { label: tx('Vardiyası başlamadı'), status: 'info' },
  ON_LEAVE: { label: tx('İzinli'), status: 'locked' },
};

/** "45 dk" / "1 sa 20 dk" */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return t('{n} dk', { n: m });
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? t('{h} sa {m} dk', { h, m: r }) : t('{h} sa', { h });
}

/** Dakika → "20:00" */
export function minuteToHm(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** "20:00" → dakika; geçersizse null. */
export function hmToMinute(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

export function lateRowNote(r: Pick<LateRow, 'status' | 'lateMinutes' | 'firstClockIn' | 'clockInBranchName'>): string {
  if (r.status === 'LATE') return t('{durationText} geç, giriş {saat}{deger}', { durationText: durationText(r.lateMinutes), saat: timeOf(r.firstClockIn!), deger: r.clockInBranchName ? ` (${r.clockInBranchName})` : '' });
  if (r.status === 'ON_TIME') return t('Giriş {saat}{deger}', { saat: timeOf(r.firstClockIn!), deger: r.clockInBranchName ? ` (${r.clockInBranchName})` : '' });
  if (r.status === 'NOT_STARTED') return t('{durationText} geçti, giriş yok', { durationText: durationText(r.lateMinutes) });
  if (r.status === 'ABSENT') return t('Vardiya bitti, giriş yapılmadı');
  if (r.status === 'ON_LEAVE') return t('Onaylı izinde');
  return '';
}

export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsvText(header: string[], rows: string[][]): string {
  return `﻿${[header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

/** `datetime-local` değeri (tarayıcının saatine göre) → ISO; boş ya da geçersizse null. */
export function localInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** ISO → `datetime-local` değeri (tarayıcının saatine göre). */
export function isoToLocalInput(iso: string | Date): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Yetkiyle indirilen görseli ekranda gösterir (geçici adres). */
export function useAuthImage(path: string | null, version: unknown = '') {
  const { api, accountId } = useSession();
  const blob = useQuery({
    queryKey: ['announcement-image', accountId, path, version],
    queryFn: async () => (await api.download(path!, 'gorsel')).blob,
    enabled: !!accountId && !!path,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data || typeof URL.createObjectURL !== 'function') {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);
  return path ? url : null;
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Görsel seçiminde tarayıcıda yapılan ön denetim; sunucu içeriği ayrıca denetler. */
export function imageProblem(file: File): string | null {
  if (!IMAGE_TYPES.includes(file.type)) return t('Görsel JPG, PNG ya da WebP olmalı.');
  if (file.size > MAX_IMAGE_BYTES) return t('Görsel en fazla 5 MB olabilir.');
  return null;
}
