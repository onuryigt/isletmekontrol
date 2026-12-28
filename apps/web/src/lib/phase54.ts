/** 54. aşama sorguları ve yardımcıları (ayrı dosya: ortak `queries.ts` ile çakışmasın). */
import { useQuery } from '@tanstack/react-query';

import type {
  AccountOverride,
  AuditFacets,
  AuditTrailPage,
  BranchWorkingHours,
  HrScoreReport,
  HrScoreSettings,
  MemberOverrides,
  MyAccountOverview,
  SecurityEventItem,
  SettingsOverview,
  SupportTicketDetail,
  SupportTicketList,
  UserSessionList,
  WorkingDay,
} from '../api/phase54';
import { useAccountQuery } from './queries';
import { useSession } from './session';
import { currentLanguage, t as translate, tx } from '../i18n';

export function qs(params: Record<string, string | undefined | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

// ---- Hesabım (hesap seçilmeden, kişinin kendi verisi) ----

function useUserQuery<T>(name: string, path: string, enabled = true) {
  const { api, token } = useSession();
  return useQuery({ queryKey: [name, token], queryFn: () => api.get<T>(path, { account: false }), enabled: !!token && enabled });
}

export const MY_ACCOUNT_KEYS = ['my-account', 'my-sessions', 'my-security-events', 'me'];
export const useMyAccount = () => useUserQuery<MyAccountOverview>('my-account', '/me/account');
export const useMySessions = () => useUserQuery<UserSessionList>('my-sessions', '/me/sessions');
export const useMySecurityEvents = () => useUserQuery<{ items: SecurityEventItem[] }>('my-security-events', '/me/security-events');

// ---- Ayarlar merkezi ----

export const SETTINGS_KEYS = ['settings-overview', 'branch-working-hours', 'businesses', 'branches'];
export const useSettingsOverview = () => useAccountQuery<SettingsOverview>('settings-overview', '/settings/overview');
export const useBranchWorkingHours = (branchId: string | undefined) =>
  useAccountQuery<BranchWorkingHours>('branch-working-hours', `/branches/${branchId}/working-hours`, !!branchId, [branchId]);

export const WEEKDAY_LABELS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];

/** 540 → "09:00" */
export function minuteToTime(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** "09:30" → 570; geçersizse null. */
export function timeToMinute(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/** Bir günün kısa anlatımı: "Kapalı", "09:00 - 23:00", gece yarısını geçerse "(ertesi gün)". */
export function dayLabel(d: WorkingDay): string {
  if (d.closed) return translate('Kapalı');
  const crosses = d.closeMinute <= d.openMinute;
  return `${minuteToTime(d.openMinute)} - ${minuteToTime(d.closeMinute)}${crosses ? translate(' (ertesi gün)') : ''}`;
}

/** Haftayı kısa özetler: aynı saatli ardışık günleri birleştirir ("Pzt-Cum 09:00 - 22:00"). */
export function weekSummary(days: WorkingDay[]): string {
  const short = [translate('Pzt'), translate('Sal'), translate('Çar'), translate('Per'), translate('Cum'), translate('Cmt'), translate('Paz')];
  const sorted = [...days].sort((a, b) => a.weekday - b.weekday);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && dayLabel(sorted[j + 1]) === dayLabel(sorted[i])) j++;
    const name = i === j ? short[sorted[i].weekday] : `${short[sorted[i].weekday]}-${short[sorted[j].weekday]}`;
    parts.push(`${name} ${dayLabel(sorted[i])}`);
    i = j + 1;
  }
  return parts.join(', ');
}

// ---- Kişiye özel izin istisnası ----

export const OVERRIDE_KEYS = ['member-overrides', 'permission-overrides', 'me-access', 'access'];
export const useMemberOverrides = (membershipId: string | undefined, enabled = true) =>
  useAccountQuery<MemberOverrides>('member-overrides', `/members/${membershipId}/permission-overrides`, !!membershipId && enabled, [membershipId, currentLanguage()]);
export const useAccountOverrides = (enabled = true) => useAccountQuery<AccountOverride[]>('permission-overrides', '/permission-overrides', enabled, [currentLanguage()]);

/** Kişi başına etkin (süresi geçmemiş) istisna sayısı. */
export function overrideCountByMember(rows: AccountOverride[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows ?? []) if (!r.expired) out.set(r.membershipId, (out.get(r.membershipId) ?? 0) + 1);
  return out;
}

// ---- İşlem geçmişi ----

export interface AuditFilters {
  actorUserId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  q?: string;
}

export const AUDIT_FILTER_KEYS: (keyof AuditFilters)[] = ['actorUserId', 'action', 'entityType', 'entityId', 'branchId', 'from', 'to', 'q'];

/** Adres çubuğundaki süzgeçler (Türkçe anahtarlar). */
const AUDIT_PARAM: Record<keyof AuditFilters, string> = {
  actorUserId: 'kisi',
  action: 'eylem',
  entityType: 'tur',
  entityId: 'kayit',
  branchId: 'sube',
  from: 'baslangic',
  to: 'bitis',
  q: 'ara',
};

export function auditFiltersFromSearch(search: URLSearchParams): AuditFilters {
  const out: AuditFilters = {};
  for (const k of AUDIT_FILTER_KEYS) {
    const v = search.get(AUDIT_PARAM[k]);
    if (v) out[k] = v;
  }
  return out;
}

export function auditFiltersToSearch(f: AuditFilters): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of AUDIT_FILTER_KEYS) if (f[k]) p.set(AUDIT_PARAM[k], f[k]!);
  return p;
}

/** Sunucu sorgusu: tarih günleri yerel gün başı ve sonuna çevrilir. */
export function auditQuery(f: AuditFilters, extra: Record<string, string | undefined> = {}): string {
  const dayStart = (d?: string) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined);
  const dayEnd = (d?: string) => (d ? new Date(new Date(`${d}T00:00:00`).getTime() + 86_400_000 - 1).toISOString() : undefined);
  return qs({ ...f, from: dayStart(f.from), to: dayEnd(f.to), ...extra });
}

export const useAuditFacets = (enabled = true) => useAccountQuery<AuditFacets>('audit-facets', '/audit-trail/facets', enabled);
export const useAuditTrail = (f: AuditFilters, before: string | undefined, enabled = true) =>
  useAccountQuery<AuditTrailPage>('audit-trail', `/audit-trail${auditQuery(f, { before, limit: '50' })}`, enabled, [f, before]);

/** Kaydın panelde açılacağı yer (bilinen türler için). */
export function auditEntityLink(entityType: string | null, entityId: string | null): string | null {
  if (!entityType || !entityId || !/^[0-9a-f-]{36}$/i.test(entityId)) return null;
  const t = entityType.toUpperCase();
  if (t === 'MEMBER' || t === 'MEMBERSHIP' || t === 'PERSON') return `/panel/kisiler/${entityId}`;
  if (t === 'BUSINESS') return '/panel/isletmeler';
  if (t === 'BRANCH') return '/panel/subeler';
  if (t === 'ROLE') return '/panel/roller';
  if (t === 'INSPECTION') return `/panel/denetimler/${entityId}`;
  if (t === 'SUPPORT_TICKET') return `/panel/destek/${entityId}`;
  if (t === 'ACK_DOCUMENT') return `/panel/belge-onaylari/${entityId}`;
  if (t === 'STOCK_PRODUCT') return `/panel/stok/urunler/${entityId}`;
  if (t === 'PARTY') return `/panel/finans/cariler/${entityId}`;
  return null;
}

// ---- Destek ----

export const SUPPORT_KEYS = ['support-tickets', 'support-ticket'];
export const SUPPORT_CATEGORY_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: 'URGENT', label: tx('Acil'), hint: tx('İşiniz durduysa (giriş yapılamıyor, kasa veri göndermiyor).') },
  { value: 'TECHNICAL', label: tx('Teknik destek'), hint: tx('Bir ekran beklendiği gibi çalışmıyor.') },
  { value: 'SETUP', label: tx('Kurulum|destek'), hint: tx('Hesap, şube, kasa ya da cihaz kurulumu.') },
  { value: 'TRAINING', label: tx('Eğitim'), hint: tx('Bir özelliğin nasıl kullanıldığını öğrenmek.') },
  { value: 'FEATURE', label: tx('Yeni özellik isteği'), hint: tx('Olmasını istediğiniz bir şey.') },
  { value: 'BILLING', label: tx('Muhasebe ve ödeme'), hint: tx('Abonelik, fatura ve ödeme.') },
];
export const SUPPORT_STATUS_LABEL: Record<string, string> = { OPEN: tx('Açık'), ANSWERED: tx('Yanıtlandı'), CLOSED: tx('Kapandı'), CANCELLED: tx('İptal edildi') };

/** Dakikayı kısa süreye çevirir: 45 → "45 dk", 135 → "2 sa 15 dk", 3000 → "2 gün 2 sa". */
export function durationText(min: number): string {
  if (min < 60) return translate('{n} dk', { n: Math.max(0, Math.round(min)) });
  if (min < 1440) {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return m ? translate('{h} sa {m} dk', { h, m }) : translate('{h} sa', { h });
  }
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return h ? translate('{d} gün {h} sa', { d, h }) : translate('{d} gün', { d });
}

/** Yanıt süresi göstergesinin metni; gösterilecek bir şey yoksa null. */
export function timingText(t: { firstReplyMinutes: number | null; waitingMinutes: number | null; targetMinutes: number; overdue: boolean } | undefined): string | null {
  if (!t) return null;
  if (t.firstReplyMinutes !== null) return t.overdue ? translate('İlk yanıt {sure} (hedef {hedef})', { sure: durationText(t.firstReplyMinutes), hedef: durationText(t.targetMinutes) }) : translate('İlk yanıt {sure}', { sure: durationText(t.firstReplyMinutes) });
  if (t.waitingMinutes !== null) return t.overdue ? translate('{sure} yanıt bekliyor · hedef {hedef} aşıldı', { sure: durationText(t.waitingMinutes), hedef: durationText(t.targetMinutes) }) : translate('{sure} yanıt bekliyor · hedef {hedef}', { sure: durationText(t.waitingMinutes), hedef: durationText(t.targetMinutes) });
  return null;
}
export const SUPPORT_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf';
export function useSupportLimitMb(enabled = true) {
  const limits = useAccountQuery<{ supportFileMb: number }>('support-limits', '/support/limits', enabled);
  return limits.data?.supportFileMb ?? 10;
}

export const useSupportTickets = (status: string, enabled = true) =>
  useAccountQuery<SupportTicketList>('support-tickets', `/support/tickets?status=${status}`, enabled, [status]);
export const useSupportTicket = (id: string | undefined) =>
  useAccountQuery<SupportTicketDetail>('support-ticket', `/support/tickets/${id}`, !!id, [id]);

/** Talebe kendiliğinden eklenen ortam bilgisi (tarayıcıyı ve hesabı sunucu ekler). */
export function supportContext(page: string, win: Pick<Window, 'innerWidth' | 'innerHeight'> = window): Record<string, string> {
  const ctx: Record<string, string> = { page: page.slice(0, 300), screen: `${win.innerWidth}x${win.innerHeight}`, language: 'tr' };
  const version = (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim();
  ctx.appVersion = (version || 'web').slice(0, 40);
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) ctx.timeZone = tz.slice(0, 60);
  } catch {
    // yok say
  }
  return ctx;
}

export function fileSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

// ---- İK karnesi ----

export const HR_METRIC_ORDER = ['punctuality', 'attendance', 'breaks', 'tasks', 'taskRating', 'inspection', 'records'] as const;
export const HR_KEYS = ['hr-score', 'hr-score-settings', 'hr-score-me'];
export const useHrScore = (params: { businessId?: string; branchId?: string; membershipId?: string; from?: string; to?: string }, enabled = true) =>
  useAccountQuery<HrScoreReport>('hr-score', `/hr-score${qs(params)}`, enabled, [params]);
export const useMyHrScore = (params: { from?: string; to?: string }, enabled = true) =>
  useAccountQuery<HrScoreReport>('hr-score-me', `/hr-score/me${qs(params)}`, enabled, [params]);
export const useHrScoreSettings = (businessId: string | undefined) =>
  useAccountQuery<HrScoreSettings>('hr-score-settings', `/hr-score/settings?businessId=${businessId}`, !!businessId, [businessId]);

/** 0-5 puanı tek basamakla yazar: 4,3. */
export function fmtScore(v: number | null | undefined): string {
  return v === null || v === undefined ? '-' : v.toFixed(1).replace('.', ',');
}

/** Puanın rengi: 4 ve üstü iyi, 3'ün altı dikkat. */
export function scoreTone(v: number | null | undefined): 'success' | 'warning' | 'error' | 'default' {
  if (v === null || v === undefined) return 'default';
  if (v >= 4) return 'success';
  if (v >= 3) return 'warning';
  return 'error';
}

/** Dönem seçenekleri: bu ay, geçen ay, son 30 gün, son 90 gün (yerel günler). */
export function hrPeriod(key: 'thisMonth' | 'lastMonth' | 'last30' | 'last90', now = new Date()): { from: string; to: string } {
  const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (key === 'thisMonth') return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(today) };
  if (key === 'lastMonth') return { from: day(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: day(new Date(now.getFullYear(), now.getMonth(), 0)) };
  const back = key === 'last30' ? 29 : 89;
  return { from: day(new Date(today.getTime() - back * 86_400_000)), to: day(today) };
}
export const HR_PERIOD_LABEL = { thisMonth: tx('Bu ay'), lastMonth: tx('Geçen ay'), last30: tx('Son 30 gün'), last90: tx('Son 90 gün') } as const;

/** Başka bir ekrandan "destek talebi aç" bağlantısı: açılan sayfa talebe eklenir. */
export function supportLink(fromPath: string): string {
  return `/panel/destek?yeni=1&sayfa=${encodeURIComponent(fromPath)}`;
}
