/**
 * Arka planda hazırlanan rapor dosyaları ve e-postayla rapor aboneliği:
 * sunucu türleri ve sorgular.
 */
import { useQuery } from '@tanstack/react-query';

import { useSession } from './session';
import { currentLocale, tx } from '../i18n';

export const REPORT_DELIVERY_PATH = '/panel/raporlar/dosyalar';
export const REPORT_FILES_KEY = 'report-files';
export const REPORT_SUBS_KEY = 'report-subscriptions';

export type ReportFileStatus = 'PENDING' | 'RUNNING' | 'READY' | 'FAILED';

export interface ReportFile {
  id: string;
  slug: string;
  title: string;
  format: 'csv' | 'xlsx';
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

export type Frequency = 'DAILY' | 'WEEKLY';

export interface ReportSubscription {
  id: string;
  name: string;
  sections: string[];
  frequency: Frequency;
  weekday: number | null;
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
}

export interface RecipientOption {
  savedOnly?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  canSeeSales: boolean;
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
  sendHour: number;
  timeZone?: string;
  businessId: string | null;
  branchId: string | null;
  memberIds: string[];
  emails: string[];
  active: boolean;
  /** E-postaya özetin XLSX eki (s-rapor). */
  attachXlsx?: boolean;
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
