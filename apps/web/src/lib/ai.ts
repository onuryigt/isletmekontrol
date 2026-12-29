/**
 * Yapay zekâ asistanı (56. aşama): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Asistan kişinin kendi yetkisiyle okur; hiçbir şey yazmaz.
 */
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import { API_BASE } from '../config';
import { qs } from './notices';
import { useAccountListQuery, useAccountQuery } from './queries';
import { useSession } from './session';
import { numberFormat, t as translate, tx } from '../i18n';

export const AI_PATH = '/panel/yapay-zeka';
export const AI_INVALIDATE = ['ai', 'ai-conversations', 'ai-conversation', 'ai-usage', 'ai-connections', 'ai-own-keys', 'ai-write-actions', 'ai-unread'];

export type PresetCategory = AiCategory | 'BRANCHES';
export type AiCategory = 'SALES' | 'FINANCE' | 'STAFF' | 'OPERATIONS';
export type AiFeature = 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';
export type AiCreditKind = 'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY' | 'PURCHASE';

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

export type AiRunStatus = 'PENDING' | 'RUNNING' | 'READY' | 'FAILED';
/** Arka planda hazırlanan yanıt: sayfa kapansa da sürer, `GET /ai/runs/:id` ile izlenir. */
export interface AiRun {
  id: string;
  requestId: string;
  conversationId: string;
  questionId: string;
  status: AiRunStatus;
  step: 'READING' | 'THINKING' | null;
  reading: { key: string; label: string } | null;
  errorCode: string | null;
  error: string | null;
  credits: number;
  attempts: number;
  totalCredits: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Sohbetin içindeki özet işte ileti yoktur. */
  question?: AiMessage;
  answer?: AiMessage | null;
}
export const runOpen = (r: Pick<AiRun, 'status'> | null | undefined) => r?.status === 'PENDING' || r?.status === 'RUNNING';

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
  category: PresetCategory;
  categoryLabel: string;
  featured: boolean;
}

export type ModelTask = 'ASSISTANT' | 'INVOICE_READ' | 'SHIFT_EXPLAIN';

export const MODEL_TASK_LABEL: Record<ModelTask, { label: string; help: string }> = {
  ASSISTANT: { label: tx('Asistan ve belge soruları'), help: tx('Serbest sorular ve eklenen belgeyle ilgili sorular.') },
  INVOICE_READ: { label: tx('Fatura okuma'), help: tx('Gelen e-fatura ve fotoğraftan fatura taslağı çıkarma.') },
  SHIFT_EXPLAIN: { label: tx('Vardiya önerisi açıklaması'), help: tx('Vardiya önerisinin gerekçesini düz metne çevirme.') },
};

/** Görevin kullanacağı model: kendi sırası varsa onun ilki, yoksa genel sıranın ilki. */
export function taskModel(settings: Pick<AiSettings, 'modelOrder' | 'taskModelOrder'>, models: AiModel[], task: ModelTask): { key: string | null; custom: boolean } {
  const own = settings.taskModelOrder?.[task];
  if (own && own.length) return { key: own[0], custom: true };
  return { key: models[0]?.key ?? null, custom: false };
}

export interface AiSettings {
  modelOrder: string[];
  /** Görev başına model sırası; tanımsız görev genel sırayı izler. */
  taskModelOrder?: Partial<Record<ModelTask, string[]>>;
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

/** Fotoğraf ya da PDF ile soru: sağlayıcının okuduğu türler ve sınırlar. `types` boşsa bu hesapta kapalıdır. */
export interface AiFileQuestions {
  types: string[];
  maxBytes: number;
  pdfMaxPages: number;
  imageMaxPixels: number;
  imageMinSide: number;
}

export interface AiOverview {
  greeting: string;
  /** Kişi birden çok şubeyi görüyor; eski sunucularda alan yok. */
  manyBranches?: boolean;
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
  categories: { key: PresetCategory; label: string }[];
  retentionDays: number;
  settings: AiSettings | null;
  /** Yanıtlar arka planda hazırlanabiliyor mu ve ne sıklıkta yoklanacağı; eski sunucularda alan yok. */
  backgroundAnswers?: { pollSeconds: number };
  /** Eski sunucularda alan yok. */
  fileQuestions?: AiFileQuestions | null;
  /** Dış asistan izinleri tek tek seçilebiliyor; eski sunucularda alan yok. */
  externalAssistants?: { canConnect: boolean; writeTools: AiWriteTool[] };
  /** Yönetici özeti: son 30 günde yanıt puanları (yalnız yöneticide). */
  ratings?: { up: number; down: number; byModel: { model: string; up: number; down: number }[] } | null;
}

export interface AiSource {
  label: string;
  path: string;
  /** u-ai: numaralı kaynak kimliği (K1…); serbest soruda. */
  ref?: string;
  /** Model yanıtta bu kaynağa atıf yaptı mı. */
  cited?: boolean;
  /** k4-sadakat (78): kaynak tek bir kayıtsa türü ve kimliği; yol o kaydın ayrıntısını açar. */
  kind?: 'person' | 'stockProduct' | 'sale' | 'invoice' | 'party';
  id?: string;
}

/** Yanıtın dayanağı: panel verisi, eklenen belge, ikisi ya da hiçbiri. */
export type AiGrounding = 'data' | 'document' | 'mixed' | 'none';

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
  /** 1 beğenildi, -1 beğenilmedi, null puan yok. */
  rating?: 1 | -1 | null;
  /** u-ai: dayanak ve verinin okunduğu an (eski yanıtlarda yok). */
  grounding?: AiGrounding | null;
  asOf?: string | null;
  /** Arka plan yanıtının ayrıntısı; hazır soruda ve eski yanıtta alanlar boştur. */
  questionId?: string | null;
  /** Yanıtı hazırlayan iş; doluysa yanıt yeniden denenebilir. */
  runId?: string | null;
  provider?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  effort?: AiEffort | null;
  durationMs?: number | null;
  attempts?: number | null;
  totalCredits?: number | null;
  reports?: { key: string; label: string; path: string | null; ok: boolean; durationMs: number; /** Listenin bir kısmı okundu; toplam bilinmiyorsa null. */ partial?: { rows: number; of: number | null } }[] | null;
  /** Fotoğraf ya da PDF ile sorulduysa dosya türü. */
  fileType?: string | null;
  /** Yanıt uzunluk sınırında kesildi. */
  truncated?: boolean | null;
}

/** s-ai: konuşma konu sekmeleri (hazır soru kategorileri + Genel). */
export type ConversationTopic = AiCategory | 'GENERAL';
export const TOPIC_LABEL: Record<ConversationTopic, string> = {
  SALES: tx('Satış ve ürünler'),
  FINANCE: tx('Gelir ve gider'),
  STAFF: tx('Personel'),
  OPERATIONS: tx('Operasyon'),
  GENERAL: tx('Genel'),
};
export const TOPIC_KEYS = Object.keys(TOPIC_LABEL) as ConversationTopic[];

export interface AiConversationRow {
  id: string;
  title: string;
  model: string | null;
  topic: ConversationTopic;
  archivedAt: string | null;
  messageCount: number;
  creditsUsed: number;
  lastMessageAt: string;
  createdAt: string;
  /** Okunmamış yanıt sayısı ve hazırlanan yanıt; eski sunucularda alan yok. */
  unreadCount?: number;
  running?: boolean;
}

export interface AiConversationList {
  retentionDays: number;
  topics: { key: ConversationTopic; label: string; count: number }[];
  archivedCount: number;
  /** Okunmamış yanıtların toplamı; alan yoksa süzgeç gösterilmez. */
  unread?: number;
  items: AiConversationRow[];
}

export interface AiConversation {
  id: string;
  title: string;
  model: string | null;
  topic?: ConversationTopic;
  archivedAt?: string | null;
  creditsUsed: number;
  lastMessageAt: string;
  effort?: AiEffort | null;
  /** Son iş bitmediyse ya da başarısızsa durumu. */
  run?: AiRun | null;
  messages: AiMessage[];
}

/** s-ai: sohbete yüklenen faturadan taslak. */
export interface InvoiceDraftResponse {
  conversation: { id: string; title: string; topic: ConversationTopic };
  messages: AiMessage[];
  via: 'XML' | 'READER' | 'TEXT';
  result: { status: 'APPLIED' | 'FAILED'; invoiceId?: string; path?: string | null; notes?: string[]; error?: string };
  /** Eski sunucuda yok; konuşmaya kaydedilmez. */
  reading?: InvoiceReading | null;
}

export interface InvoiceReading {
  supplierName: string | null;
  documentNo: string | null;
  /** Belgede yazan ödenecek tutar (kuruş, belgenin para biriminde). */
  documentTotal: number | null;
  currency: string | null;
  lineCount: number;
  /** null: stok kartlarına bakılmadı. */
  unmatchedLineCount: number | null;
  uncertainFields: string[];
  /** Yalnız yapay zekâ okuduysa dolu. */
  model: string | null;
  durationMs: number;
}

/** s-ai: faturadan taslak için kabul edilen, soruya eklenemeyen dosyalar (okuyucu, e-Fatura XML ve sayfası). */
export const INVOICE_FILE_ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.pdf,.xml,.html,.htm,image/jpeg,image/png,image/webp,image/gif,application/pdf,text/xml,application/xml,text/html';
/** CSV, JSON ve düz metin fatura sunucuda okunur, kredi harcamaz. */
export const INVOICE_TEXT_ACCEPT = '.csv,.txt,.json,text/csv,text/plain,application/json';
/** Belge okuyucu bağlı olmasa da sunucunun okuduğu türler. */
export const INVOICE_LOCAL_ACCEPT = `.xml,.html,.htm,text/xml,application/xml,text/html,${INVOICE_TEXT_ACCEPT}`;
export const isInvoiceText = (f: { name: string; type?: string }) => /\.(csv|txt|json)$/i.test(f.name) || /^(text\/(csv|plain)|application\/json)$/.test(f.type ?? '');
export function isInvoiceFile(f: { name: string; type?: string }): boolean {
  const n = f.name.toLowerCase();
  return /\.(jpe?g|png|webp|gif|pdf|xml|html?)$/.test(n) || /^(image\/(jpeg|png|webp|gif)|application\/pdf|(text|application)\/xml|text\/html)$/.test(f.type ?? '');
}

export interface AskResponse {
  conversation: { id: string; title: string; topic?: ConversationTopic };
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
  /** Yalnız kişinin kendi, silinmemiş sohbetinde dolu. */
  conversationId?: string | null;
  conversationTitle?: string | null;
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

/** Dış asistana verilebilen yazma işlemi; ad ve açıklama sunucudan istek dilinde gelir. */
export interface AiWriteTool {
  name: string;
  title: string;
  description: string;
  kind: WriteKind;
  needsApproval: boolean;
}

export interface AiConnection {
  /** Eski sunucularda alan yok. */
  allCategories?: boolean;
  /** İzinli araçlar; yazma kapalıyken de doludur. */
  writeTools?: string[];
  /** Yalnız yöneticiye dolu gelir. */
  approvedBy?: { membershipId: string; name: string; at: string } | null;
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
  /** Yazma araçları açık mı (taslak ve onaylı öneri). */
  writeEnabled?: boolean;
  /** TOKEN: elle anahtar; OAUTH: bağlayıcı onay ekranından. */
  clientKind?: 'TOKEN' | 'OAUTH';
  oauthClientName?: string | null;
  oauthRedirectHost?: string | null;
  oauthPending?: boolean;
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
  totals: { active: number; revoked: number; expired: number; archived: number; pendingWrites?: number };
  recentCalls: AiConnectionCall[];
}

export const CATEGORY_LABEL: Record<AiCategory, string> = {
  SALES: tx('Satış ve ürünler'),
  FINANCE: tx('Gelir ve gider'),
  STAFF: tx('Personel'),
  OPERATIONS: tx('Operasyon'),
};

export const FEATURE_LABEL: Record<AiFeature, string> = {
  ASSISTANT: tx('Asistan'),
  DOCUMENT: tx('Belge okuma'),
  SHIFT_EXPLAIN: tx('Vardiya önerisi açıklaması'),
  INVOICE_READ: tx('Fatura okuma'),
};

export const KIND_LABEL: Record<AiCreditKind, string> = {
  MONTHLY_GRANT: tx('Aylık kredi'),
  USAGE: tx('Kullanım'),
  ADJUSTMENT: tx('Düzeltme'),
  EXPIRY: tx('Süresi dolan'),
  PURCHASE: tx('Satın alınan paket'),
};

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export const useAiOverview = (enabled = true) => useAccountQuery<AiOverview>('ai', '/ai', enabled);
export const useConversations = (f: { q?: string; sort?: 'newest' | 'oldest'; topic?: ConversationTopic; archived?: boolean; unread?: boolean }, enabled = true) =>
  useAccountQuery<AiConversationList>(
    'ai-conversations',
    `/ai/conversations${qs({ q: f.q, sort: f.sort, topic: f.topic, archived: f.archived ? '1' : undefined, unread: f.unread ? '1' : undefined })}`,
    enabled,
    [f.q ?? '', f.sort ?? 'newest', f.topic ?? '', f.archived ? '1' : '0', f.unread ? '1' : '0'],
  );
export const useConversation = (id: string | null) => useAccountQuery<AiConversation>('ai-conversation', `/ai/conversations/${id}`, !!id, [id]);

/** İşin durumu: hazırlanırken yoklanır, sekme gizliyken durur. */
export function useRun(id: string | null, pollSeconds: number) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['ai-run', accountId, id],
    queryFn: () => api.get<AiRun>(`/ai/runs/${id}`),
    enabled: !!accountId && !!id,
    refetchInterval: (q) => (q.state.data && !runOpen(q.state.data) ? false : pollSeconds * 1000),
  });
}

/** Okunmamış yanıt sayısı; sayacı olmayan sunucu bir kez sorulur. */
export function useAiUnread(enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['ai-unread', accountId],
    queryFn: () => api.get<{ unread: number }>('/ai/unread-count'),
    enabled: !!accountId && enabled,
    retry: false,
    refetchInterval: (q) => (q.state.error instanceof ApiError && q.state.error.status === 404 ? false : 60_000),
  }).data?.unread ?? 0;
}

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
// Yazma işlemleri (dış asistan taslakları ve onay bekleyen öneriler)
// ---------------------------------------------------------------------------

export type WriteStatus = 'PENDING' | 'APPLIED' | 'REJECTED' | 'UNDONE' | 'FAILED';
export type WriteKind = 'INVOICE_DRAFT' | 'COLLECTION_DRAFT' | 'PARTY_CREATE' | 'PARTY_UPDATE' | 'SHIFT_DRAFT' | 'LINE_MATCH' | 'STOCK_ITEM';

export interface AiWriteAction {
  id: string;
  source: 'MCP' | 'ASSISTANT';
  connectionId: string | null;
  connectionName: string;
  personName: string;
  membershipId: string;
  tool: string;
  kind: WriteKind;
  kindLabel: string;
  status: WriteStatus;
  statusLabel: string;
  summary: string;
  payload: Record<string, unknown>;
  before: Record<string, unknown> | null;
  /** Satır eşlemesi ve stok kartı önerisinde okunur alanlar. */
  details?: { field: string; label: string; value: string }[] | null;
  entityId: string | null;
  path: string | null;
  error: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  undoneBy: string | null;
  undoneAt: string | null;
  createdAt: string;
}

export interface AiWriteActionList {
  items: AiWriteAction[];
  total: number;
  page: number;
  pageSize: number;
  pending: number;
  canManage: boolean;
  /** Süzgeç seçenekleri; eski sunucularda alan yok. */
  kinds?: { key: WriteKind; label: string }[];
  deciders?: { id: string; name: string }[];
}

export interface WriteFilter {
  from?: string;
  to?: string;
  kind?: WriteKind | '';
  decidedById?: string;
  all?: boolean;
  status?: WriteStatus | '';
  page?: number;
}

export function writeQuery(f: WriteFilter): string {
  return qs({ all: f.all ? 'true' : undefined, status: f.status || undefined, from: f.from || undefined, to: f.to || undefined, kind: f.kind || undefined, decidedById: f.decidedById || undefined, page: f.page && f.page > 1 ? String(f.page) : undefined });
}

export interface AiCallList {
  page: number;
  pageSize: number;
  total: number;
  errors: number;
  days: { day: string; calls: number; errors: number }[];
  items: AiConnectionCall[];
}
export const useConnectionCalls = (f: { from: string; to: string; connectionId: string; result: string; all: boolean; page: number }) =>
  useAccountListQuery<AiCallList>('ai-connections', `/ai/connections/calls${qs({ from: f.from || undefined, to: f.to || undefined, connectionId: f.connectionId || undefined, result: f.result || undefined, all: f.all ? 'true' : undefined, page: f.page > 1 ? String(f.page) : undefined })}`);

export const useWriteActions = (f: WriteFilter, enabled = true) =>
  useAccountListQuery<AiWriteActionList>('ai-write-actions', `/ai/write-actions${writeQuery(f)}`, enabled);

export const WRITE_STATUS_TONE: Record<WriteStatus, 'ahead' | 'ontrack' | 'behind' | 'critical' | 'locked'> = {
  PENDING: 'behind',
  APPLIED: 'ahead',
  REJECTED: 'locked',
  UNDONE: 'locked',
  FAILED: 'critical',
};

/** Hangi işlem geri alınabilir (sunucu ayrıca belge durumunu denetler). */
export const canUndo = (a: Pick<AiWriteAction, 'status' | 'entityId'>) => a.status === 'APPLIED' && !!a.entityId;

/** Cari güncelleme önerisinde değişen alanlar: önce → sonra. */
export const PARTY_FIELD_LABEL: Record<string, string> = {
  name: tx('Ad'),
  contactName: tx('Yetkili'),
  city: tx('Şehir'),
  taxId: tx('Vergi no'),
  taxOffice: tx('Vergi dairesi'),
  phone: tx('Telefon'),
  email: tx('E-posta'),
  address: tx('Adres'),
  iban: 'IBAN',
  note: tx('Not'),
  isSupplier: tx('Tedarikçi'),
  isCustomer: tx('Müşteri'),
  paymentTermDays: tx('Vade (gün)'),
};

export function partyDiff(a: Pick<AiWriteAction, 'payload' | 'before'>): { field: string; label: string; before: string; after: string }[] {
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? translate('Evet') : translate('Hayır')) : String(v));
  return Object.entries(a.payload ?? {}).map(([field, after]) => ({ field, label: PARTY_FIELD_LABEL[field] ? translate(PARTY_FIELD_LABEL[field]) : field, before: show(a.before?.[field]), after: show(after) }));
}

// ---------------------------------------------------------------------------
// Ortak hesaplar
// ---------------------------------------------------------------------------

const credits = { format: (n: number) => numberFormat().format(n) };

/** "1.240 kredi" */
export const fmtCredits = (n: number) => translate('{n} kredi', { n: credits.format(n) });

/** Yanıt süresi: "8,4 sn". */
export const fmtSeconds = (ms: number) => translate('{n} sn', { n: numberFormat({ maximumFractionDigits: 1 }).format(ms / 1000) });

export const PROVIDER_LABEL: Record<string, string> = { claude: 'Claude', openai: 'OpenAI', gemini: 'Gemini', xai: 'xAI' };

/** İşaretli kredi: "+500", "−12". */
export const fmtSignedCredits = (n: number) => (n > 0 ? `+${credits.format(n)}` : n < 0 ? `−${credits.format(-n)}` : '0');

/** Model hızının okunur hali. */
export const speedLabel = (speed: number) => (speed >= 3 ? translate('Hızlı') : speed === 2 ? translate('Dengeli') : translate('Derin'));

/** Kredi çarpanı: "×1", "×0,5". */
export const multiplierLabel = (m: number) => `×${numberFormat().format(m)}`;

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
export function filterPresets(presets: AiPreset[], q: string, category: PresetCategory | 'ALL'): AiPreset[] {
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
    throw new AttachmentError(translate('Yalnızca metin belgeleri eklenebilir ({liste}).', { liste: ATTACHMENT_EXTENSIONS.join(', ') }));
  }
  if (file.size > ATTACHMENT_MAX_BYTES) throw new AttachmentError(translate('Belge en çok 100 KB olabilir.'));
  const text = await file.text();
  if (!text.trim()) throw new AttachmentError(translate('Belge boş.'));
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

export type OwnKeyTask = 'ASSISTANT' | 'INVOICE_READ' | 'SHIFT_EXPLAIN';
export const OWN_KEY_TASK_LABEL: Record<OwnKeyTask, string> = { ASSISTANT: tx('Asistan soruları'), INVOICE_READ: tx('Fatura okuma'), SHIFT_EXPLAIN: tx('Vardiya açıklaması') };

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
  /** Görev başına model; boş görev ana modeli kullanır. */
  taskModels?: Partial<Record<OwnKeyTask, string>>;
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
  /** u-ai: aylık harcama tavanı ve bu ayki tahmini harcama. */
  cap?: OwnKeyCap | null;
}

export interface OwnKeyCap {
  monthlyCapUsd: number | null;
  inputPricePerMillionUsd: number | null;
  outputPricePerMillionUsd: number | null;
  warnPercent: number;
  period: string;
  spentUsd: number;
  percent: number | null;
  reached: boolean;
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

export const COST_LABEL: Record<1 | 2 | 3, string> = { 1: tx('Ucuz'), 2: tx('Orta'), 3: tx('Pahalı') };

// ---------------------------------------------------------------------------
// Asistan yanıtı: grafik, çaba, sesli soru
// ---------------------------------------------------------------------------

export type AiEffort = 'low' | 'medium' | 'high';
export const EFFORT_LABEL: Record<AiEffort, string> = { low: tx('Kısa'), medium: tx('Dengeli'), high: tx('Ayrıntılı') };

/** "1.234,56 ₺", "%12", "12,5 sa" gibi Türkçe sayıları okur; sayı değilse null. */
export function parseTrNumber(v: string | number): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = v.replace(/[\s₺%]|TL|sa|dk|adet|kişi/gi, '');
  if (!/^-?[\d.]+(,\d+)?$/.test(t) || !/\d/.test(t)) return null;
  const n = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export interface ChartData {
  column: string;
  /** `text`: tablodaki yazılışı (para birimi ya da birimiyle). */
  points: { label: string; value: number; text?: string }[];
}

/**
 * Tablo grafiğe uygun mu: en az iki satır, ilk sütun etiket ve sayısal en az
 * bir sütun. İlk sayısal sütun çizilir; en çok 12 satır.
 */
export function chartable(table: AiMessage['table']): ChartData | null {
  if (!table || table.rows.length < 2 || table.columns.length < 2) return null;
  const rows = table.rows.slice(0, 12);
  for (let c = 1; c < table.columns.length; c++) {
    const values = rows.map((r) => parseTrNumber(r[c] ?? ''));
    // Hepsi sıfırsa çizilecek bir şey yoktur; sonraki sayısal sütuna bakılır.
    if (values.every((v): v is number => v !== null) && values.some((v) => v !== 0)) {
      return { column: table.columns[c]!, points: rows.map((r, i) => ({ label: String(r[0] ?? ''), value: values[i] as number, text: String(r[c]) })) };
    }
  }
  return null;
}

/** Bir soruda en çok karakter; sunucudaki sınırla aynıdır. */
export const MAX_QUESTION = 8000;

/** Tarayıcının konuşma tanıma desteği (yoksa düğme gösterilmez). */
export function speechRecognitionCtor(w: unknown = typeof window === 'undefined' ? undefined : window): (new () => unknown) | null {
  const x = w as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown } | undefined;
  return x?.SpeechRecognition ?? x?.webkitSpeechRecognition ?? null;
}
