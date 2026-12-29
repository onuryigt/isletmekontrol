/**
 * Arka planda hazırlanan rapor dosyaları ve e-postayla rapor aboneliği:
 * sunucu türleri ve sorgular.
 */
import { useQuery } from '@tanstack/react-query';

import { useSession } from './session';
import { currentLocale, t, tx } from '../i18n';

export const REPORT_DELIVERY_PATH = '/panel/raporlar/dosyalar';
export const REPORT_FILES_KEY = 'report-files';
export const REPORT_SUBS_KEY = 'report-subscriptions';

export type ReportFormat = 'csv' | 'xlsx' | 'pdf';
export const FORMAT_LABEL: Record<ReportFormat, string> = { xlsx: tx('Excel'), csv: tx('CSV'), pdf: tx('PDF') };

export type ReportFileStatus = 'PENDING' | 'RUNNING' | 'READY' | 'FAILED';

export interface ReportFile {
  id: string;
  slug: string;
  title: string;
  format: ReportFormat;
  params: Record<string, string>;
  status: ReportFileStatus;
  fileName: string | null;
  sizeBytes: number | null;
  rowCount: number | null;
  error: string | null;
  createdByName: string;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
}

export interface ReportFileList {
  items: ReportFile[];
  counts: Partial<Record<ReportFileStatus, number>>;
  totalBytes: number;
  ttlDays: number;
}

export interface ReportFileCatalogEntry {
  slug: string;
  title: string;
  group: string;
  /** Hazırlanabilen dosya türleri; eski sunucuda yok (PDF yapılamaz). */
  exportFormats?: ReportFormat[];
}

export const FILE_STATUS: Record<ReportFileStatus, { label: string; color: 'default' | 'info' | 'success' | 'error' }> = {
  PENDING: { label: tx('Bekliyor'), color: 'default' },
  RUNNING: { label: tx('Hazırlanıyor'), color: 'info' },
  READY: { label: tx('Hazır'), color: 'success' },
  FAILED: { label: tx('Hata'), color: 'error' },
};

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })} MB`;
}

/** Dosya listesi; bekleyen ya da hazırlanan dosya varsa birkaç saniyede bir yenilenir. */
export function useReportFiles(filters: { slug?: string; status?: string; format?: string }) {
  const { api, accountId } = useSession();
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => !!v) as [string, string][]).toString();
  return useQuery<ReportFileList>({
    queryKey: [REPORT_FILES_KEY, accountId, qs],
    queryFn: () => api.get<ReportFileList>(`/report-files${qs ? `?${qs}` : ''}`),
    enabled: !!accountId,
    refetchInterval: (q) => (q.state.data?.items.some((f) => f.status === 'PENDING' || f.status === 'RUNNING') ? 3000 : false),
  });
}

export function useReportFileCatalog() {
  const { api, accountId } = useSession();
  return useQuery<ReportFileCatalogEntry[]>({
    queryKey: ['report-files-catalog', accountId],
    queryFn: () => api.get<ReportFileCatalogEntry[]>('/report-files/catalog'),
    enabled: !!accountId,
    staleTime: 10 * 60_000,
  });
}

/** Bildirimdeki dosya, en son 200 kaydın dışında kalmış olabilir. */
export function useNotifiedFile(id: string | null) {
  const { api, accountId } = useSession();
  return useQuery<ReportFile>({
    queryKey: [REPORT_FILES_KEY, accountId, 'notice', id],
    enabled: !!accountId && !!id,
    queryFn: () => api.get<ReportFile>(`/report-files/${id}`),
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: q => q.state.data?.status === 'PENDING' || q.state.data?.status === 'RUNNING' ? 3000 : false,
  });
}

// ---------------------------------------------------------------------------
// Abonelikler
// ---------------------------------------------------------------------------

export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

/** Aboneliğe eklenen satış raporu; dönemi abonelik, şubeyi aboneliğin kapsamı belirler. */
export interface SubscriptionReport {
  slug: string;
  title: string;
  format: ReportFormat;
  params: Record<string, string>;
}

export interface ReportSubscription {
  id: string;
  name: string;
  sections: string[];
  frequency: Frequency;
  weekday: number | null;
  /** `monthDay` ve `report` eski sunucuda gelmez. */
  monthDay?: number | null;
  report?: SubscriptionReport | null;
  sendHour: number;
  timeZone: string;
  scheduleLabel: string;
  businessId: string | null;
  branchId: string | null;
  memberIds: string[];
  emails: string[];
  active: boolean;
  /** E-postaya özetin XLSX eki (s-rapor). */
  attachXlsx?: boolean;
  ownerUserId: string;
  ownerName: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  editable: boolean;
}

export interface SubscriptionCatalog {
  sections: { key: string; label: string; description: string }[];
  weekdays: { value: number; label: string }[];
  defaultTimeZone: string;
  maxRecipients: number;
  /** Eklenebilecek satış raporları. Yoksa sunucu eskidir: aylık gönderim, rapor ve gönderilen dosyalar gösterilmez. */
  reports?: { slug: string; title: string; group: string; description: string; filters: string[] }[];
  reportFormats?: ReportFormat[];
  fileTtlDays?: number;
  mailEnabled?: boolean;
}

export interface RecipientOption {
  savedOnly?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  canSeeSales: boolean;
  canSeeStock?: boolean;
}

export interface DigestPreview {
  subject: string;
  text: string;
  html: string;
  period: { from: string; to: string };
  sendAt?: string;
  recipients?: { email: string; name: string | null; memberId: string | null; skip: string | null }[] | number;
  attachment?: { filename: string; bytes: number } | null;
  /** u-rapor-satis (28): "Satış grafiği" bölümü seçiliyse e-postaya eklenen SVG grafik. */
  chart?: { filename: string; bytes: number; svg: string } | null;
  /** Önizleyenin göremediği, bu yüzden yazılmayan bölümler. */
  hiddenSections?: string[];
  report?: { title: string; filename: string | null; bytes: number | null; rows: number | null; attached: boolean; error: string | null } | null;
}

/** E-postayla gönderilmiş dosya; `downloadable` kişinin bugünkü yetkisidir. */
export interface DeliveryFile {
  id: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  expiresAt: string;
  downloadable: boolean;
}

export interface ReceivedReport {
  id: string;
  name: string;
  subject: string;
  isTest: boolean;
  createdAt: string;
  periodFrom: string | null;
  periodTo: string | null;
  files: DeliveryFile[];
}

export interface Delivery {
  id: string;
  createdAt: string;
  recipient: string;
  memberId: string | null;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  error: string | null;
  subject: string;
  isTest: boolean;
  periodFrom: string | null;
  periodTo: string | null;
  /** Sunucu gönderirken kapandı; e-posta gitmiş olabilir. */
  uncertain?: boolean;
  files?: DeliveryFile[];
}

export const DELIVERY_STATUS: Record<Delivery['status'], { label: string; color: 'success' | 'error' | 'warning' }> = {
  SENT: { label: tx('Gönderildi'), color: 'success' },
  FAILED: { label: tx('Hata'), color: 'error' },
  SKIPPED: { label: tx('Atlandı'), color: 'warning' },
};

export const LAST_STATUS: Record<string, string> = {
  SENT: tx('Hepsine gitti'),
  PARTIAL: tx('Bir kısmına gitti'),
  FAILED: tx('Gönderilemedi'),
  NO_RECIPIENT: tx('Alıcı yok'),
};

export interface SubscriptionDraft {
  name: string;
  sections: string[];
  frequency: Frequency;
  weekday: number | null;
  monthDay: number | null;
  sendHour: number;
  timeZone?: string;
  businessId: string | null;
  branchId: string | null;
  memberIds: string[];
  emails: string[];
  active: boolean;
  /** E-postaya özetin XLSX eki (s-rapor). */
  attachXlsx?: boolean;
  report: Omit<SubscriptionReport, 'title'> | null;
}

function useAccountGet<T>(name: string, path: string | null) {
  const { api, accountId } = useSession();
  return useQuery<T>({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path!), enabled: !!accountId && !!path });
}

export const useSubscriptions = () => useAccountGet<ReportSubscription[]>(REPORT_SUBS_KEY, '/report-subscriptions');
export const useSubscriptionCatalog = () => useAccountGet<SubscriptionCatalog>('report-subscriptions-catalog', '/report-subscriptions/catalog');
export const useRecipientOptions = () => useAccountGet<RecipientOption[]>('report-subscriptions-recipients', '/report-subscriptions/recipients');
export const useSubscriptionPreview = (id: string) => useAccountGet<DigestPreview>('report-subscription-preview', `/report-subscriptions/${id}/preview`);
export const useDeliveries =(id: string | null) => useAccountGet<Delivery[]>(REPORT_SUBS_KEY, id ? `/report-subscriptions/${id}/deliveries` : null);

export const useReceivedReports = (enabled = true) => useAccountGet<{ ttlDays: number; items: ReceivedReport[] }>('report-deliveries-received', enabled ? '/report-deliveries/received' : null);

/** Dönemi abonelik, şubeyi aboneliğin kapsamı belirler; sayfa ve ekran durumu rapora ait değildir. */
const NOT_SAVED = ['from', 'to', 'from2', 'to2', 'day', 'day2', 'days', 'bos', 'limit', 'offset', 'businessId', 'branchId'];

/** Rapor sayfasının adresinden abonelikte saklanacak süzgeçler. */
export function savedReportParams(slug: string, params: Record<string, string>): Record<string, string> {
  // Personel tablosunun sütunları sıra numarasıdır; dönem değişince başka kategoriyi gösterir.
  const drop = slug === 'staff-matrix' ? [...NOT_SAVED, 'columns'] : NOT_SAVED;
  return Object.fromEntries(Object.entries(params).filter(([k, v]) => v && !drop.includes(k)));
}

/** Sunucunun `scheduleLabel` yazısı hep Türkçedir; ekran dilinde burada kurulur. */
export function scheduleText(s: Pick<ReportSubscription, 'frequency' | 'weekday' | 'monthDay' | 'sendHour' | 'scheduleLabel'>): string {
  const saat = `${String(s.sendHour).padStart(2, '0')}:00`;
  if (s.frequency === 'DAILY') return t('Her gün {saat}', { saat });
  // 5 Ocak 2026 pazartesidir.
  if (s.frequency === 'WEEKLY' && s.weekday) return t('Her {gun} {saat}', { gun: new Date(Date.UTC(2026, 0, 4 + s.weekday)).toLocaleDateString(currentLocale(), { weekday: 'long', timeZone: 'UTC' }), saat });
  if (s.frequency === 'MONTHLY' && s.monthDay) return s.monthDay >= 31 ? t('Her ayın son günü {saat}', { saat }) : t('Her ayın {gun}. günü {saat}', { gun: s.monthDay, saat });
  return s.scheduleLabel;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Virgül, noktalı virgül ya da satır sonuyla ayrılmış adresler; geçersiz olanlar ayrı döner. */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const valid = [...new Set(parts.filter((p) => EMAIL_RE.test(p)))];
  const invalid = parts.filter((p) => !EMAIL_RE.test(p));
  return { valid, invalid };
}

/** Destek için okunur referans: dosya kimliğinin ilk parçası. */
export const reportFileRef = (id: string) => id.slice(0, 8).toUpperCase();
