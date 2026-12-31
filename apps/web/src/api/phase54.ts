/** 54. aşama tipleri: hesabım, ayarlar merkezi, izin istisnası, işlem geçmişi, destek, İK karnesi. */
import type { Scope } from './types';

// ---- Hesabım ----

export interface DeviceInfo {
  browser: string;
  os: string;
  kind: 'desktop' | 'mobile' | 'tablet' | 'app' | 'unknown' | string;
  label: string;
}

export interface MyAccountOverview {
  user: {
    id: string;
    email: string;
    fullName: string;
    phone: string | null;
    emailVerified: boolean;
    phoneVerified: boolean;
    createdAt: string;
    /** Tanıtım e-postası izni; eski sunucu göndermez. */
    marketingEmails?: boolean;
  };
  memberships: { accountId: string; accountName: string; roleName: string; isOwner: boolean; since: string }[];
  pendingEmailChange: { newEmail: string; requestedAt: string; expiresAt: string } | null;
  security: {
    passwordChangedAt: string | null;
    openSessions: number;
    currentSession: { id: string; createdAt: string; device: DeviceInfo } | null;
    previousLoginAt: string | null;
  };
}

export interface UserSessionItem {
  id: string;
  current: boolean;
  device: DeviceInfo;
  userAgent: string | null;
  ip: string | null;
  lastIp: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface UserSessionList {
  currentSessionId: string | null;
  legacyToken: boolean;
  items: UserSessionItem[];
}

export interface SecurityEventItem {
  id: string;
  kind: string;
  label: string;
  meta: Record<string, unknown> | null;
  ip: string | null;
  device: DeviceInfo;
  createdAt: string;
}

// ---- Ayarlar merkezi, logo, çalışma saatleri ----

export interface WorkingDay {
  /** 0 = Pazartesi ... 6 = Pazar */
  weekday: number;
  closed: boolean;
  openMinute: number;
  closeMinute: number;
}

export interface BranchWorkingHours {
  branchId: string;
  branchName: string;
  businessName: string;
  configured: boolean;
  days: WorkingDay[];
  updatedAt: string | null;
  salesTarget: { openHour: number; closeHour: number } | null;
  dayCutoffHour: number | null;
  suggestedCutoffHour: number | null;
  canEdit: boolean;
  salesTargetSynced?: boolean;
  /** u-merkez F4: resmi tatil kuralı, bugünün geçerli saati ve önümüzdeki tatil/istisna günleri. */
  closedOnHolidays?: boolean;
  today?: ResolvedDay;
  specialDays?: ResolvedDay[];
}

export type DaySource = 'WEEK' | 'HOLIDAY_CLOSED' | 'SPECIAL_OPEN' | 'SPECIAL_CLOSED' | 'ALWAYS';

export interface ResolvedDay {
  date: string;
  weekday: number;
  closed: boolean;
  openMinute: number;
  closeMinute: number;
  source: DaySource;
  holidayName: string | null;
  note: string | null;
}

export interface SettingsOverview {
  counts: Partial<Record<string, number>>;
  modules: { key: string; enabled: boolean }[] | null;
  recentChanges:
    | { id: string; action: string; label: string; actorName: string | null; entityType: string | null; entityId: string | null; createdAt: string }[]
    | null;
  branches: { id: string; name: string; businessId: string; dayCutoffHour: number | null; workingHoursConfigured: boolean }[];
}

// ---- Kişiye özel izin istisnası ----

export type OverrideEffect = 'GRANT' | 'REVOKE';

export interface PermissionOverride {
  id: string;
  permission: string;
  label: string;
  group: string;
  effect: OverrideEffect;
  scope: Scope | null;
  expiresAt: string | null;
  expired: boolean;
  note: string | null;
  sensitive: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface MemberOverrides {
  membershipId: string;
  fullName: string;
  role: { id: string; name: string; isOwner: boolean };
  rolePermissions: Partial<Record<string, Scope>>;
  effectivePermissions: Partial<Record<string, Scope>>;
  overrides: PermissionOverride[];
  canManage: boolean;
  sensitivePermissions: string[];
}

export interface AccountOverride extends PermissionOverride {
  membershipId: string;
  roleId: string;
  fullName: string;
}

// ---- İşlem geçmişi ----

export interface AuditChangeRow {
  field: string;
  label: string;
  kind: 'money' | 'rateBp' | 'percent' | 'number' | 'bool' | 'date' | 'list' | 'text' | 'code';
  /** Değişen satır (ürün, rol, izin…); kaydın kendisi değiştiyse `null`. */
  item: string | null;
  branchId: string | null;
  branchName: string | null;
  channel: string | null;
  from: unknown;
  to: unknown;
  fromText: string | null;
  toText: string | null;
}

export interface AuditTrailItem {
  id: string;
  action: string;
  label: string;
  entityType: string | null;
  entityTypeLabel?: string | null;
  entityId: string | null;
  meta: Record<string, unknown> | null;
  actor: { id: string | null; fullName: string; email: string | null } | null;
  branch: { id: string; name: string | null } | null;
  ip: string | null;
  createdAt: string;
  /** Eski sunucuda gelmez. */
  changes?: AuditChangeRow[];
  /** Saklanmayanlar dahil. */
  changesTotal?: number;
}

export interface AuditTrailPage {
  items: AuditTrailItem[];
  nextBefore: string | null;
}

export interface AuditFacets {
  actions: { action: string; label: string; count: number }[];
  actionGroups: string[];
  /** `entityType`: aynı türün yazımları virgülle birlikte. */
  entityTypes: { entityType: string; label?: string; count: number }[];
  actors: { id: string; fullName: string }[];
}

// ---- Destek ----

export type SupportCategory = 'URGENT' | 'TECHNICAL' | 'SETUP' | 'TRAINING' | 'FEATURE' | 'BILLING';
export type SupportStatus = 'OPEN' | 'ANSWERED' | 'CLOSED' | 'CANCELLED';

/** Yanıt süresi göstergesi (sunucu hesaplar). */
export interface SupportTiming {
  targetMinutes: number;
  firstReplyMinutes: number | null;
  waitingMinutes: number | null;
  overdue: boolean;
}

export interface SupportTicket {
  id: string;
  number: number;
  category: SupportCategory;
  categoryLabel: string;
  subject: string;
  status: SupportStatus;
  phone: string | null;
  createdByName: string;
  createdByEmail: string | null;
  createdByMembershipId: string | null;
  context: Record<string, unknown> | null;
  messageCount: number;
  lastMessageAt: string;
  lastSupportReplyAt: string | null;
  closedAt: string | null;
  closedBySupport: boolean;
  firstSupportReplyAt?: string | null;
  cancelledAt?: string | null;
  timing?: SupportTiming;
  createdAt: string;
  /** Hesap tarafı: talebi açan kişi, destek henüz yanıt vermemişken iptal edebilir. */
  cancellable?: boolean;
}

export interface SupportMessage {
  id: string;
  fromSupport: boolean;
  authorName: string;
  channel: string;
  body: string;
  createdAt: string;
  attachments: { id: string; fileName: string; mime: string; sizeBytes: number }[];
}

export interface SupportTicketDetail extends SupportTicket {
  messages: SupportMessage[];
  account?: { id: string; name: string; status: string };
}

export interface SupportTicketList {
  items: SupportTicket[];
  seesAll: boolean;
  /** Süzgeçten bağımsız sayaçlar (kişinin görebildiği tüm talepler). */
  counts?: { open: number; answered: number; closed: number; cancelled?: number; total: number };
  /** Son 90 günde ortalama ilk yanıt süresi (dakika). */
  avgFirstReplyMinutes?: number | null;
}

export interface PlatformSupportRow {
  id: string;
  account_id: string;
  account_name: string;
  number: number;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  created_by_name: string;
  created_by_email: string | null;
  phone: string | null;
  message_count: number;
  last_message_at: string;
  last_support_reply_at: string | null;
  created_at: string;
  first_support_reply_at?: string | null;
  timing?: SupportTiming;
}

export interface PlatformSupportList {
  items: PlatformSupportRow[];
  total: number;
  limit: number;
  offset: number;
  openCount: number;
  urgentOpenCount: number;
}

// ---- İK karnesi ----

export type HrMetric = 'punctuality' | 'attendance' | 'breaks' | 'tasks' | 'taskRating' | 'inspection' | 'records';

export interface HrScoreRow {
  membershipId: string;
  personName: string;
  score: number | null;
  metrics: Record<HrMetric, number | null>;
  facts: {
    shifts: number;
    onTime: number;
    late: number;
    absent: number;
    onLeave: number;
    breaks: number;
    overrunBreaks: number;
    tasksDue: number;
    tasksOnTime: number;
    ratings: number;
    warnings: number;
    reprimands: number;
    commendations: number;
  };
}

export interface HrScoreReport {
  from: string;
  to: string;
  timeZone: string;
  business: { id: string; name: string; timezone: string };
  branches: { id: string; name: string }[];
  settings: { weights: Record<HrMetric, number>; graceMinutes: number; staffCanSee: boolean };
  metricLabels: Record<HrMetric, string>;
  rows: HrScoreRow[];
  best: { membershipId: string; personName: string; score: number } | null;
  bestMinShifts: number;
}

export interface HrScoreSettings {
  businessId: string;
  weights: Record<HrMetric, number>;
  graceMinutes: number;
  staffCanSee: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  defaults: Record<HrMetric, number>;
  metricLabels: Record<HrMetric, string>;
  canEdit: boolean;
}
