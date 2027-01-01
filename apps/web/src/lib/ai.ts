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
import { currentLocale, numberFormat, t as translate, tx, signMark } from '../i18n';

export const AI_PATH = '/panel/yapay-zeka';
export const AI_INVALIDATE = ['ai', 'ai-conversations', 'ai-conversation', 'ai-usage', 'ai-connections', 'ai-own-keys', 'ai-model-comparison', 'ai-write-actions', 'ai-unread'];

export type PresetCategory = AiCategory | 'BRANCHES';
export type AiCategory = 'SALES' | 'FINANCE' | 'STAFF' | 'OPERATIONS';
export type AiFeature = 'ASSISTANT' | 'DOCUMENT' | 'SHIFT_EXPLAIN' | 'INVOICE_READ';
export type AiCreditKind = 'MONTHLY_GRANT' | 'USAGE' | 'ADJUSTMENT' | 'EXPIRY' | 'PURCHASE';

export interface AiModel {
  key: string;
  /** Sohbette seçilebilen derinlikler; eski sunucuda alan yok, ilk üçü geçerlidir. */
  efforts?: AiEffort[];
  /** Yöneticinin asistan için seçtiği derinlik. */
  defaultEffort?: AiEffort;
  /** Bu model seçiliyken PDF sorulabilir; eski sunucuda alan yok, `fileQuestions.types` geçerlidir. */
  readsPdf?: boolean;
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

/** Sunucu bir soruda en çok bu kadar model dener (docs/sozlesme/asistan-yedek-model.md). */
export const MODEL_TRIES = 3;

/** Önerilen sıra: önce sağlayıcının önerdiği, sonra daha az kredi harcayan; eşitlikte hızlı olan. */
export const recommendedOrder = (models: AiModel[]) =>
  [...models].sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.creditMultiplier - b.creditMultiplier || b.speed - a.speed).map((m) => m.key);

/** Sıradaki satırın adı ve düşünme derinliği. */
export interface AiModelRow { name?: string; effort?: AiEffort }
export type AiModelRows = Partial<Record<ModelTask | 'GENERAL', Record<string, AiModelRow>>>;

export interface AiSettings {
  modelOrder: string[];
  /** Eski sunucuda alan yok: satır adı ve derinliği gösterilmez. */
  modelRows?: AiModelRows;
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
  /** Bir soruya eklenebilen dosya sayısı; eski sunucularda alan yok ve bir dosya eklenir. */
  maxFiles?: number;
  /** PDF'lerin toplam boyutu; birden çok dosyada denetlenir. */
  pdfTotalBytes?: number;
  /** Metin belgesi fotoğraf ya da PDF'in yanında gidebilir; toplam boyutu. Eski sunucularda alan yok. */
  textTotalBytes?: number;
  pdfMaxPages: number;
  imageMaxPixels: number;
  imageMinSide: number;
}

export interface AiOverview {
  greeting: string;
  /** "Otomatik" seçimde ilk denenecek model; eski sunucuda alan yok. */
  autoModel?: string | null;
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
  /** `readTools`: raporlar tek tek seçilebilir; yoksa yalnız grup seçilir. */
  externalAssistants?: { canConnect: boolean; writeTools: AiWriteTool[]; readTools?: AiReadTool[] };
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
  /** Soru başka bir sorunun düzenlenmiş hâliyse o sorunun kimliği; eski sunucuda yoktur. */
  editedFrom?: string | null;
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
  /** Birden çok dosyayla sorulduysa sayısı. */
  fileCount?: number;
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
  /** Pencerenin dışında kalan eski iletiler. Eski sunucuda yoktur, bütün iletiler gelir. */
  older?: { count: number; inputTokens: number; outputTokens: number };
}

/** s-ai: sohbete yüklenen faturadan taslak. */
export interface InvoiceDraftResponse {
  conversation: { id: string; title: string; topic: ConversationTopic };
  messages: AiMessage[];
  via: 'XML' | 'READER' | 'TEXT';
  result: { status: 'APPLIED' | 'FAILED'; code?: string; documentCurrency?: string; businessCurrency?: string; suggestedRate?: number | null; invoiceId?: string; path?: string | null; notes?: string[]; error?: string };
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
  /** Tek tek seçilen raporlar; boşsa gruptaki hepsi. */
  readTools?: string[];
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
  /** Bağlantının yenilikleri; eski sunucuda alan yok. */
  changes?: AssistantChange[];
}

export interface AssistantChange { key: string; /** Yayına giriş günü. */ at: string; tools: { name: string; title: string; needsApproval: boolean }[] }

export interface AiReadTool { name: string; title: string; category: AiCategory }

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
/** Sohbet açılışta son iletileriyle gelir; eskiler düğmeyle, aynı sayıda büyüyerek eklenir. */
export const CHAT_WINDOW = 40;
export function useConversation(id: string | null, last = CHAT_WINDOW) {
  const { api, accountId } = useSession();
  return useQuery<AiConversation>({
    queryKey: ['ai-conversation', accountId, id, last],
    queryFn: () => api.get<AiConversation>(`/ai/conversations/${id}?last=${last}`),
    enabled: !!accountId && !!id,
    // Eskiler gelirken okunan sohbet yerinde kalır; başka sohbete geçince kalmaz.
    placeholderData: (prev, before) => (before?.queryKey[1] === accountId && before.queryKey[2] === id ? prev : undefined),
  });
}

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
export type WriteKind = 'INVOICE_DRAFT' | 'COLLECTION_DRAFT' | 'PARTY_CREATE' | 'PARTY_UPDATE' | 'SHIFT_DRAFT' | 'LINE_MATCH' | 'STOCK_ITEM' | 'STOCK_CATEGORY' | 'RECIPE' | 'LINE_MATCH_UPDATE' | 'LINE_MATCH_REMOVE' | 'STOCK_COST' | 'RECIPE_UPDATE' | 'OPTION_RECIPE';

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
  /** "İşletme · Şube"; eski sunucuda yok. */
  target?: string | null;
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
export const fmtSignedCredits = (n: number) => (n > 0 ? `${signMark('+')}${credits.format(n)}` : n < 0 ? `${signMark('−')}${credits.format(-n)}` : '0');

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

export const ATTACHMENT_EXTENSIONS = ['.txt', '.csv', '.md', '.json', '.xlsx', '.html'];
export const ATTACHMENT_ACCEPT = `${ATTACHMENT_EXTENSIONS.join(',')},text/plain,text/csv,application/json`;
export const ATTACHMENT_MAX_BYTES = 100_000;
/** Bir soruya eklenebilen belge sayısı; toplamı sunucunun tek belge sınırını aşamaz. */
export const ATTACHMENT_MAX_FILES = 3;
const NAME_MAX = 120;

export interface Attachment {
  name: string;
  text: string;
}

export class AttachmentError extends Error {}

/** Sayfanın görünen metni; betik ve biçim yazılmaz. */
function pageText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,template').forEach((el) => el.remove());
  // Bitişik hücre ve satırlar tek söze yapışmasın.
  doc.querySelectorAll('td,th').forEach((el) => el.append('\t'));
  doc.querySelectorAll('br,p,div,li,tr,h1,h2,h3,h4,h5,h6').forEach((el) => el.append('\n'));
  return (doc.body?.textContent ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Eklenen belgeyi metin olarak okur (tarayıcıda; sunucuya yalnızca metin gider). */
export async function readAttachment(file: { name: string; size: number; text(): Promise<string>; arrayBuffer?(): Promise<ArrayBuffer> }): Promise<Attachment> {
  const lower = file.name.toLowerCase();
  if (!ATTACHMENT_EXTENSIONS.some((e) => lower.endsWith(e))) {
    throw new AttachmentError(translate('Yalnızca metin belgeleri eklenebilir ({liste}).', { liste: ATTACHMENT_EXTENSIONS.join(', ') }));
  }
  const name = file.name.slice(0, NAME_MAX);
  const page = lower.endsWith('.html');
  if (lower.endsWith('.xlsx')) {
    // Excel okuyucu yalnız gerektiğinde iner.
    const { MAX_FILE_BYTES, readXlsx } = await import('./sheet');
    if (file.size > MAX_FILE_BYTES) throw new AttachmentError(translate('Belge en çok {n} MB olabilir.', { n: MAX_FILE_BYTES / 1024 / 1024 }));
    let text: string;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer!());
      const first = await readXlsx(bytes);
      const parts: string[] = [];
      // Gizli sayfa kullanıcıya görünmez; içindekini bilmeden göndermesin.
      for (const i of first.visible) {
        const { table, sheetName } = i ? await readXlsx(bytes, undefined, i) : first;
        const rows = table.map((r) => r.map((c) => String(c ?? '').replace(/[\t\r\n]+/g, ' ').trim()).join('\t').trimEnd()).filter(Boolean);
        if (rows.length) parts.push(`[${sheetName}]\n${rows.join('\n')}`);
      }
      text = parts.join('\n\n');
    } catch {
      throw new AttachmentError(translate('Excel dosyası okunamadı.'));
    }
    if (!text) throw new AttachmentError(translate('Belge boş.'));
    if (text.length > ATTACHMENT_MAX_BYTES) throw new AttachmentError(translate('Bu tablo tek soruya sığmıyor. Gereken satırları ayrı bir dosyaya alıp ekleyin.'));
    return { name, text };
  }
  if (file.size > (page ? 10 : 1) * ATTACHMENT_MAX_BYTES) throw new AttachmentError(page ? translate('Belge en çok {n} MB olabilir.', { n: 1 }) : translate('Belge en çok 100 KB olabilir.'));
  const raw = await file.text();
  const text = page ? pageText(raw) : raw;
  if (!text.trim()) throw new AttachmentError(translate('Belge boş.'));
  if (text.length > ATTACHMENT_MAX_BYTES) throw new AttachmentError(translate('Belge en çok 100 KB olabilir.'));
  return { name, text };
}

/** Birden çok belge sunucuya tek belge olarak gider; her birinin başında adı yazar. */
export function joinAttachments(list: readonly Attachment[]): Attachment | null {
  if (list.length < 2) return list[0] ?? null;
  const names = list.map((a) => a.name).join(', ');
  return {
    name: names.length <= NAME_MAX ? names : `${names.slice(0, NAME_MAX - 1)}…`,
    text: list.map((a, i) => `### ${i + 1}. ${a.name}\n${a.text.trim()}`).join('\n\n'),
  };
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
  /** Görev başına düşünme derinliği; eski sunucuda alan yok. */
  taskEfforts?: Partial<Record<OwnKeyTask, AiEffort>>;
  /** Sohbette ana modelden başka seçilebilen modeller; eski sunucuda alanlar yok. */
  chatModels?: string[];
  maxChatModels?: number;
  /** Kullanılan modellerden sağlayıcının kapattığı ya da kapatacağı. */
  closing?: ModelClosing[];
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

export interface ModelClosing {
  model: string;
  on: string;
  closed: boolean;
  replacement: string;
}

export interface ComparedModel {
  id: string;
  label: string;
  cost: 1 | 2 | 3 | null;
  note: string | null;
  /** 1 milyon birimin dolar fiyatı; `over` uzun istekte geçen fiyat. */
  price: { inputUsd: number; outputUsd: number; over?: { units: number; inputUsd: number; outputUsd: number } } | null;
  chat: { medianMs: number; count: number } | null;
  invoice: { medianMs: number; count: number } | null;
  closing: ModelClosing | null;
}

export interface ModelComparisonData {
  days: number;
  pricesReadOn: string;
  providers: { provider: OwnKeyProviderId; label: string; priceUrl: string; defaultModel: string; models: ComparedModel[] }[];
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

export const useModelComparison = (enabled = true) => useAccountQuery<ModelComparisonData>('ai-model-comparison', '/ai/own-keys/comparison', enabled);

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

export type AiEffort = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORT_LABEL: Record<AiEffort, string> = { off: tx('Düşünmeden'), low: tx('Kısa'), medium: tx('Dengeli'), high: tx('Ayrıntılı'), xhigh: tx('Derin'), max: tx('En derin') };
export const EFFORTS = Object.keys(EFFORT_LABEL) as AiEffort[];

/** Modelde seçilebilen derinlikler. */
export const effortsOf = (m: AiModel | undefined): AiEffort[] => m?.efforts ?? ['low', 'medium', 'high'];

/** Modelde olmayan derinlikte bir aşağısı, o da yoksa bir yukarısı (sunucuyla aynı kural). */
export function nearestEffort(choices: AiEffort[], effort: AiEffort): AiEffort {
  if (choices.includes(effort)) return effort;
  const i = EFFORTS.indexOf(effort);
  return EFFORTS.slice(0, i).reverse().find((e) => choices.includes(e)) ?? EFFORTS.slice(i + 1).find((e) => choices.includes(e)) ?? 'medium';
}

const CHART_UNITS = new Map([
  ['₺', 'TRY'], ['tl', 'TRY'], ['try', 'TRY'], ['€', 'EUR'], ['eur', 'EUR'],
  ['$', 'USD'], ['usd', 'USD'], ['£', 'GBP'], ['gbp', 'GBP'], ['%', '%'],
  ['sa', 'sa'], ['saat', 'sa'], ['dk', 'dk'], ['dakika', 'dk'], ['kişi', 'kişi'], ['adet', 'adet'],
  ['kg', 'kg'], ['g', 'g'], ['gr', 'g'], ['lt', 'l'], ['l', 'l'], ['ml', 'ml'],
]);

const STOCK_UNITS = new Set(['adet', 'kg', 'g', 'l', 'ml']);
const CURRENCIES = new Set(['TRY', 'USD', 'EUR', 'GBP']);
type ChartCell = { value: number; unit: string; dot?: 'group' | 'decimal' };

/** Nokta veya virgül tek başına binlik de ondalık da olabilir. Yazım tek anlamlı
 * değilse tabloyu olduğu gibi bırak. Sunucu stok miktarını birimiyle Türkçe verir. */
function chartCell(raw: string | number): ChartCell | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && Math.abs(raw) <= Number.MAX_SAFE_INTEGER ? { value: raw, unit: '' } : null;
  }
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const match = /^([+\-−]?)\s*(₺|€|\$|£|%|TL|TRY|EUR|USD|GBP)?\s*([+\-−]?)(\d[\d.,]*)\s*([₺€$£%a-zşİı]*)$/iu.exec(raw.trim());
  if (!match) return null;
  const [, leading, prefix, inner, digits, suffix] = match;
  if ((leading && inner) || (prefix && suffix)) return null;
  const unitText = prefix || suffix;
  const unit = unitText ? CHART_UNITS.get(unitText.replace(/İ/g, 'i').toLowerCase()) : '';
  if (unit === undefined || /^0\d/.test(digits)) return null;

  let normalized: string;
  let dot: ChartCell['dot'];
  if (/^\d+$/.test(digits)) {
    normalized = digits;
  } else if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(digits)
      && (unit === 'TRY' || STOCK_UNITS.has(unit) || digits.includes(',') || digits.split('.').length > 2)) {
    dot = 'group';
    normalized = digits.replace(/\./g, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(digits)
      && (digits.includes('.') || digits.split(',').length > 2)) {
    dot = 'decimal';
    normalized = digits.replace(/,/g, '');
  } else if (/^\d+[.,]\d+$/.test(digits) && (STOCK_UNITS.has(unit) || !/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits))) {
    dot = digits.includes('.') ? 'decimal' : 'group';
    normalized = digits.replace(',', '.');
  } else {
    return null;
  }
  if (normalized.includes('.') && normalized.replace('.', '').replace(/^0+/, '').length > 15) return null;
  const value = Number(normalized) * (/[−-]/.test(leading || inner) ? -1 : 1);
  return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? { value, unit, dot } : null;
}

/** "1.234,56 ₺", "%12", "12,5 sa" gibi sayıları okur. */
export function parseTrNumber(v: string | number): number | null {
  return chartCell(v)?.value ?? null;
}

export interface ChartData {
  column: string;
  points: { label: string; value: number; text?: string }[];
}

export interface ChartSeries {
  data: ChartData;
  /** Gösterimde özgün birimi ve hassasiyeti koru. Yalnız çubuk boyu sayısaldır. */
  display: string[];
}

// Yalın sayılarda bir ölçü başlığı da iste. Numara, sıra ve barkodları çizme.
const identifiers = new Set([
  '#', 'id', 'no', 'numara', 'numarası', 'kod', 'kodu', 'barkod', 'sku', 'sıra', 'rank', 'barcode',
  'telefon', 'tel', 'vkn', 'tckn', 'tarih', 'date', 'kimlik',
]);
const measures = new Set([
  'ciro', 'satış', 'satışlar', 'kuver', 'gelir', 'gider', 'tutar', 'tutarı', 'fiyat', 'fiyatı', 'adet', 'miktar',
  'miktarı', 'sayı', 'sayısı', 'toplam', 'stok', 'kalan', 'zayi', 'maliyet', 'kar', 'kâr', 'zarar',
  'marj', 'pay', 'oran', 'oranı', 'değişim', 'fark', 'indirim', 'iade', 'tahsilat', 'nakit', 'kart',
  'fiş', 'bekleyen', 'kayıt', 'başvuru', 'borç', 'alacak', 'fazla', 'sınır', 'planlı', 'süre', 'gecikme', 'mesai', 'dakika', 'çalışma', 'mola', 'sipariş', 'misafir', 'değer', 'yüzde',
  'revenue', 'sales', 'amount', 'total', 'quantity', 'count', 'price', 'profit', 'margin', 'cost', 'change',
  'umsatz', 'betrag', 'anzahl', 'menge', 'gewinn', 'ventas', 'cantidad', 'importe', 'margen', 'precio',
  'ventes', 'montant', 'quantité', 'marge', 'prix', 'выручка', 'продажи', 'сумма', 'количество', 'прибыль',
  'المبيعات', 'الإيرادات', 'المبلغ', 'الكمية', 'الربح', 'السعر',
]);
const headerWords = (column: string) => column.replace(/İ/g, 'i').toLowerCase().split(/[\s._/()-]+/u);

/** Her ölçü ayrı çizilir. Karma birimler, eksik değerler ve belirsiz başlıklar
 * tablo olarak kalır. On iki satır sınırı yalnızca çizim içindir. */
export function chartSeries(table: AiMessage['table']): ChartSeries[] {
  if (!table || table.rows.length < 2 || table.columns.length < 2) return [];
  const { rows, columns } = table;
  const headers = columns.map(headerWords);
  const isId = headers.map((words) => words.some((word) => identifiers.has(word)));
  const isMeasure = headers.map((words) => words.some((word) => measures.has(word) || CHART_UNITS.has(word)));
  const quantityUnit = columns.findIndex((name) => /^(birim|unit)$/iu.test(name.trim()));
  const currency = columns.findIndex((name) => /^(para birimi|currency)$/iu.test(name.trim()));
  // "Sıra / Ürün / Adet" tablosunda etiket sıralama numarası değil ürün adıdır.
  const dimension = isId[0] && !headers[0].some((word) => word === 'tarih' || word === 'date')
    ? columns.findIndex((_, i) => i !== quantityUnit && i !== currency && !isId[i] && rows.every((row) => typeof row[i] === 'string' && !chartCell(row[i])))
    : 0;
  const labelIndex = Math.max(0, dimension);
  const labels = rows.slice(0, 12).map((row) => String(row[labelIndex] ?? '').trim());
  if (labels.some((label) => !label)) return [];
  const series: ChartSeries[] = [];
  const fmt = new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 15 });
  for (let c = 1; c < columns.length; c++) {
    const column = columns[c].trim();
    if (c === labelIndex || c === quantityUnit || c === currency || !column || isId[c] || columns.filter((name) => name.trim() === column).length !== 1) continue;
    const cells = rows.map((r) => chartCell(r[c]));
    if (!cells.every((cell): cell is ChartCell => cell !== null)) continue;
    const unit = cells[0].unit;
    if (cells.some((cell) => cell.unit !== unit)) continue;
    // Aynı sütunda nokta hem binlik hem ondalık görünüyorsa bir yorumu dayatma.
    if (cells.some(cell => cell.dot === 'group') && cells.some(cell => cell.dot === 'decimal')) continue;
    // "Kişi başı satış" ve "Geçen hafta aynı saat" ölçünün bağlamını anlatır.
    // "(kişi)" ve "(saat)" gibi açık birimler ise hücreyle uyuşmalıdır.
    const explicit = column.match(/\([^()]*\)/g)?.flatMap(headerWords) ?? [];
    const headerUnits = new Set(headers[c]
      .filter(w => !['kişi', 'saat'].includes(w) || headers[c].length === 1 || explicit.includes(w))
      .flatMap(word => CHART_UNITS.get(word) ?? []));
    if (headerUnits.size > 1 || (unit && headerUnits.size && !headerUnits.has(unit))) continue;
    const headerUnit = headerUnits.values().next().value;
    if (!unit && !isMeasure[c]) continue;
    // Birim sütunu miktarı niteler. Ciroya kg, miktara para birimi ekleme.
    const declared = unit || headerUnit || '';
    const quantity = STOCK_UNITS.has(declared) || headers[c].some(w => /^(miktar[ı]?|adet|quantity|menge|cantidad|quantité|количество|الكمية)$/.test(w));
    const monetary = CURRENCIES.has(declared) || headers[c].some(w => /^(ciro|tutar[ı]?|kâr|kar|zarar|profit|gewinn|прибыль|الربح|fiyat[ı]?|maliyet|gelir|gider|tahsilat|revenue|amount|price|cost|umsatz|betrag|importe|precio|montant|prix|выручка|сумма|المبلغ|السعر)$/.test(w));
    if (quantity && monetary) continue;
    const unitColumn = monetary ? currency : quantity ? quantityUnit : -1;
    let suffix = '';
    if (unitColumn >= 0) {
      const units = new Set(rows.map(row => CHART_UNITS.get(String(row[unitColumn] ?? '').trim().toLowerCase())));
      const shared = units.values().next().value;
      if (!shared || units.size !== 1 || (unit && unit !== shared) || (headerUnit && headerUnit !== shared)) continue;
      if (monetary ? !CURRENCIES.has(shared) : CURRENCIES.has(shared)) continue;
      if (!unit && !headerUnit) suffix = ' ' + String(rows[0][unitColumn]).trim();
    }
    series.push({
      data: { column, points: labels.map((label, i) => ({ label, value: cells[i].value })) },
      display: labels.map((_, i) => {
        const raw = rows[i][c];
        return (typeof raw === 'number' ? fmt.format(raw) : raw) + suffix;
      }),
    });
  }
  return series;
}

/** Görünür satırları tümüyle sıfır olan serileri seçeneklere koyma. */
export function chartOptions(table: AiMessage['table']): ChartData[] {
  return chartSeries(table)
    .filter(({ data }) => data.points.some(point => point.value !== 0))
    .map(({ data, display }) => ({
      column: data.column,
      points: data.points.map((point, i) => ({ ...point, text: display[i] })),
    }));
}

export function chartable(table: AiMessage['table']): ChartData | null {
  return chartOptions(table)[0] ?? null;
}

/** Bir soruda en çok karakter; sunucudaki sınırla aynıdır. */
export const MAX_QUESTION = 8000;

/** Tarayıcının konuşma tanıma desteği (yoksa düğme gösterilmez). */
export function speechRecognitionCtor(w: unknown = typeof window === 'undefined' ? undefined : window): (new () => unknown) | null {
  const x = w as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown } | undefined;
  return x?.SpeechRecognition ?? x?.webkitSpeechRecognition ?? null;
}
