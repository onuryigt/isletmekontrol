/**
 * Yapay zekâ asistanı (56. aşama): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Asistan kişinin kendi yetkisiyle okur; hiçbir şey yazmaz.
 */
import { API_BASE } from '../config';
import { qs } from './notices';
import { useAccountQuery } from './queries';

export const AI_PATH = '/panel/yapay-zeka';
export const AI_INVALIDATE = ['ai', 'ai-conversations', 'ai-conversation', 'ai-usage', 'ai-connections', 'ai-own-keys'];

export type AiCategory = 'SALES' | 'FINANCE' | 'STAFF' | 'OPERATIONS';
export type AiFeature = 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';
export type AiCreditKind = 'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY';

export interface AiModel {
  key: string;
  label: string;
  provider: string;
  providerLabel: string;
  /** 1 yavaş … 3 hızlı. */
  speed: number;
  creditMultiplier: number;
  recommended: boolean;
  description: string;
}

export interface AiBalance {
  reserved?: number;
  period: string;
  balance: number;
  monthly: { granted: number; used: number; remaining: number };
  extra: number;
  low: boolean;
  exhausted: boolean;
}

export interface AiPreset {
  key: string;
  question: string;
  category: AiCategory;
  categoryLabel: string;
  featured: boolean;
}

export interface AiSettings {
  modelOrder: string[];
  assistantEnabled: boolean;
  freeTextEnabled: boolean;
  documentEnabled: boolean;
  shiftExplainEnabled: boolean;
  invoiceReadEnabled: boolean;
  connectionsEnabled: boolean;
  perUserMonthlyLimit: number | null;
  warnPercent: number;
  warnedPeriod: string | null;
}

export interface AiOverview {
  greeting: string;
  driver: string;
  providerAvailable: boolean;
  /** Hesabın kendi anahtarı etkinse özeti; yoksa null. Eski sunucularda alan olmayabilir. */
  ownKey?: OwnKeyActive | null;
  canManage: boolean;
  features: { assistant: boolean; freeText: boolean; document: boolean; shiftExplain: boolean; invoiceRead: boolean; connections: boolean };
  models: AiModel[];
  balance: AiBalance;
  monthlyCredits: number;
  me: { used: number; limit: number | null };
  presets: AiPreset[];
  categories: { key: AiCategory; label: string }[];
  retentionDays: number;
  settings: AiSettings | null;
}

export interface AiSource {
  label: string;
  path: string;
}

export interface AiMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  sources: AiSource[];
  table: { columns: string[]; rows: (string | number)[][] } | null;
  suggestions: { key: string; question: string }[] | null;
  intent: string | null;
  model: string | null;
  credits: number;
  attachmentName: string | null;
  createdAt: string;
}

export interface AiConversationRow {
  id: string;
  title: string;
  model: string | null;
  messageCount: number;
  creditsUsed: number;
  lastMessageAt: string;
  createdAt: string;
}

export interface AiConversation {
  id: string;
  title: string;
  model: string | null;
  creditsUsed: number;
  lastMessageAt: string;
  messages: AiMessage[];
}

export interface AskResponse {
  conversation: { id: string; title: string };
  messages: AiMessage[];
  credits: number;
  balance: AiBalance;
}

export interface UsageItem {
  id: string;
  createdAt: string;
  kind: AiCreditKind;
  kindLabel: string;
  feature: AiFeature | null;
  featureLabel: string | null;
  membershipId: string | null;
  personName: string | null;
  model: string | null;
  amount: number;
  balanceAfter: number;
  note: string | null;
}

export interface UsageList {
  from: string;
  to: string;
  items: UsageItem[];
  truncated: boolean;
  totals: { used: number; granted: number; expired: number; count: number };
  byPerson: { membershipId: string; personName: string; credits: number; count: number }[];
  byFeature: { feature: AiFeature; label: string; credits: number; count: number }[];
  people: { id: string; name: string }[];
}

export type ConnectionStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

export interface AiConnection {
  id: string;
  name: string;
  prefix: string;
  categories: AiCategory[];
  membershipId: string;
  personName: string;
  mine: boolean;
  status: ConnectionStatus;
  statusLabel: string;
  createdAt: string;
  expiresAt: string;
  daysLeft: number;
  lastUsedAt: string | null;
  lastTool: string | null;
  callCount: number;
  revokedAt: string | null;
  archivedAt: string | null;
}

export interface AiConnectionCall {
  id: string;
  connectionId: string;
  connectionName: string;
  personName: string;
  method: string;
  tool: string | null;
  ok: boolean;
  error: string | null;
  durationMs: number;
  createdAt: string;
}

export interface AiConnectionList {
  connectionsEnabled: boolean;
  canManage: boolean;
  maxActive: number;
  maxDays: number;
  items: AiConnection[];
  totals: { active: number; revoked: number; expired: number; archived: number };
  recentCalls: AiConnectionCall[];
}

export const CATEGORY_LABEL: Record<AiCategory, string> = {
  SALES: 'Satış ve ürünler',
  FINANCE: 'Gelir ve gider',
  STAFF: 'Personel',
  OPERATIONS: 'Operasyon',
};

export const FEATURE_LABEL: Record<AiFeature, string> = {
  ASSISTANT: 'Asistan',
  DOCUMENT: 'Belge okuma',
  SHIFT_EXPLAIN: 'Vardiya önerisi açıklaması',
  INVOICE_READ: 'Fatura okuma',
};

export const KIND_LABEL: Record<AiCreditKind, string> = {
  MONTHLY_GRANT: 'Aylık kredi',
  USAGE: 'Kullanım',
  ADJUSTMENT: 'Düzeltme',
  EXPIRY: 'Süresi dolan',
};

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export const useAiOverview = (enabled = true) => useAccountQuery<AiOverview>('ai', '/ai', enabled);
export const useConversations = (f: { q?: string; sort?: 'newest' | 'oldest' }, enabled = true) =>
  useAccountQuery<{ retentionDays: number; items: AiConversationRow[] }>('ai-conversations', `/ai/conversations${qs(f)}`, enabled, [f.q ?? '', f.sort ?? 'newest']);
export const useConversation = (id: string | null) => useAccountQuery<AiConversation>('ai-conversation', `/ai/conversations/${id}`, !!id, [id]);

export interface UsageFilter {
  from?: string;
  to?: string;
  kind?: string;
  feature?: string;
  membershipId?: string;
}
export const usageQuery = (f: UsageFilter) => qs({ from: f.from, to: f.to, kind: f.kind, feature: f.feature, membershipId: f.membershipId });
export const useUsage = (f: UsageFilter, enabled = true) => useAccountQuery<UsageList>('ai-usage', `/ai/usage${usageQuery(f)}`, enabled, [usageQuery(f)]);
export const useConnections = (f: { all?: boolean; archived?: boolean }, enabled = true) =>
  useAccountQuery<AiConnectionList>('ai-connections', `/ai/connections${qs({ all: f.all ? 'true' : undefined, archived: f.archived ? 'true' : undefined })}`, enabled, [!!f.all, !!f.archived]);

// ---------------------------------------------------------------------------
// Ortak hesaplar
// ---------------------------------------------------------------------------

const credits = new Intl.NumberFormat('tr-TR');

/** "1.240 kredi" */
export const fmtCredits = (n: number) => `${credits.format(n)} kredi`;

/** İşaretli kredi: "+500", "−12". */
export const fmtSignedCredits = (n: number) => (n > 0 ? `+${credits.format(n)}` : n < 0 ? `−${credits.format(-n)}` : '0');

/** Model hızının okunur hali. */
export const speedLabel = (speed: number) => (speed >= 3 ? 'Hızlı' : speed === 2 ? 'Dengeli' : 'Derin');

/** Kredi çarpanı: "×1", "×0,5". */
export const multiplierLabel = (m: number) => `×${m.toLocaleString('tr-TR')}`;

/** Sağlayıcıya göre gruplanmış modeller (açılır listede başlıklarla). */
export function modelsByProvider(models: AiModel[]): { provider: string; label: string; models: AiModel[] }[] {
  const out: { provider: string; label: string; models: AiModel[] }[] = [];
  for (const m of models) {
    let g = out.find((x) => x.provider === m.provider);
    if (!g) {
      g = { provider: m.provider, label: m.providerLabel, models: [] };
      out.push(g);
    }
    g.models.push(m);
  }
  return out;
}

/** Hazır soruları kategoriye göre süzer ve arar. */
export function filterPresets(presets: AiPreset[], q: string, category: AiCategory | 'ALL'): AiPreset[] {
  const n = q.trim().toLocaleLowerCase('tr');
  return presets.filter((p) => (category === 'ALL' || p.category === category) && (!n || p.question.toLocaleLowerCase('tr').includes(n)));
}

/** Kredi rozeti tonu. */
export function balanceTone(b: Pick<AiBalance, 'low' | 'exhausted'>): 'ahead' | 'behind' | 'critical' {
  return b.exhausted ? 'critical' : b.low ? 'behind' : 'ahead';
}

// ---------------------------------------------------------------------------
// Dış asistan bağlantısı (MCP)
// ---------------------------------------------------------------------------

/** MCP sunucusunun tam adresi (tarayıcının bulunduğu adrese göre). */
export function mcpServerUrl(origin = typeof window === 'undefined' ? '' : window.location.origin): string {
  const base = API_BASE.startsWith('http') ? API_BASE : `${origin}${API_BASE}`;
  return `${base.replace(/\/$/, '')}/mcp`;
}

export const SERVER_NAME = 'isletmekontrol';

/** Claude Code için tek satırlık ekleme komutu. */
export function claudeCodeCommand(url: string, token: string): string {
  return `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`;
}

/** Claude Desktop ve benzeri istemciler için yapılandırma (uzak sunucuya köprüyle). */
export function desktopConfig(url: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [SERVER_NAME]: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${token}`],
        },
      },
    },
    null,
    2,
  );
}

// ---------------------------------------------------------------------------
// Belge ekleme
// ---------------------------------------------------------------------------

export const ATTACHMENT_EXTENSIONS = ['.txt', '.csv', '.md', '.json'];
export const ATTACHMENT_MAX_BYTES = 100_000;

export class AttachmentError extends Error {}

/** Eklenen belgeyi metin olarak okur (tarayıcıda; sunucuya yalnızca metin gider). */
export async function readAttachment(file: { name: string; size: number; text(): Promise<string> }): Promise<{ name: string; text: string }> {
  const lower = file.name.toLocaleLowerCase('tr');
  if (!ATTACHMENT_EXTENSIONS.some((e) => lower.endsWith(e))) {
    throw new AttachmentError(`Yalnızca metin belgeleri eklenebilir (${ATTACHMENT_EXTENSIONS.join(', ')}).`);
  }
  if (file.size > ATTACHMENT_MAX_BYTES) throw new AttachmentError('Belge en çok 100 KB olabilir.');
  const text = await file.text();
  if (!text.trim()) throw new AttachmentError('Belge boş.');
  return { name: file.name.slice(0, 120), text };
}

// ---------------------------------------------------------------------------
// Kendi yapay zekâ anahtarı
// ---------------------------------------------------------------------------

export type OwnKeyProviderId = 'claude' | 'openai' | 'xai' | 'gemini';
export type OwnKeyStatus = 'UNTESTED' | 'OK' | 'INVALID_KEY' | 'MODEL_NOT_FOUND' | 'RATE_LIMITED' | 'PROVIDER_ERROR' | 'UNREACHABLE';

export interface OwnKeyActive {
  provider: OwnKeyProviderId;
  label: string;
  model: string;
  status: OwnKeyStatus;
  statusLabel?: string;
}

export interface OwnKeyProvider {
  provider: OwnKeyProviderId;
  label: string;
  keyUrl: string;
  modelsUrl: string;
  keyPlaceholder: string;
  defaultModel: string;
  suggestions: { id: string; label: string; cost: 1 | 2 | 3; note: string }[];
  readsPdf: boolean;
  configured: boolean;
  hint: string | null;
  model: string | null;
  active: boolean;
  status: OwnKeyStatus | null;
  statusLabel: string;
  checkedAt: string | null;
  lastUsedAt: string | null;
  requestCount: number;
  errorCount: number;
  inputUnits: number;
  outputUnits: number;
  lastError: { code: string; message: string; at: string | null } | null;
}

export interface OwnKeyList {
  providers: OwnKeyProvider[];
  active: OwnKeyActive | null;
}

export interface OwnKeyTestResult {
  ok: boolean;
  status: OwnKeyStatus;
  statusLabel: string;
  message: string;
}

export function useOwnKeys(enabled = true) {
  return useAccountQuery<OwnKeyList>('ai-own-keys', '/ai/own-keys', enabled);
}

/** Durum rozeti tonu: çalışıyor yeşil, sınanmadı nötr, kota sarı, diğer hatalar kırmızı. */
export function ownKeyTone(status: OwnKeyStatus | null): 'ahead' | 'ontrack' | 'behind' | 'critical' | 'locked' {
  if (status === null) return 'locked';
  if (status === 'OK') return 'ahead';
  if (status === 'UNTESTED') return 'ontrack';
  if (status === 'RATE_LIMITED' || status === 'UNREACHABLE' || status === 'PROVIDER_ERROR') return 'behind';
  return 'critical';
}

export const COST_LABEL: Record<1 | 2 | 3, string> = { 1: 'Ucuz', 2: 'Orta', 3: 'Pahalı' };
