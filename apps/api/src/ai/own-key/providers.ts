/**
 * Müşterinin kendi yapay zekâ anahtarıyla konuşan sağlayıcı istemcileri.
 *
 * Güvenlik kuralları:
 *  - Adresler sabittir (müşteri adres giremez); anahtar yalnız başlıkta gider,
 *    adreste ya da günlükte hiçbir zaman görünmez.
 *  - Yönlendirme izlenmez, yanıt boyutu ve süre sınırlıdır.
 *  - Sağlayıcının hata gövdesi ekrana, günlüğe ya da kayda taşınmaz; durum
 *    kodundan türetilen bir hata kodu döner. Yalnız geçersiz istek yanıtının
 *    başı, uzunluk sınırı mı diye taşıyıcının içinde okunup atılır.
 *
 * Proje bağımlılık eklemediği için sağlayıcıların resmî paketleri yerine
 * mevcut fatura/kurulum okuyucusundaki gibi doğrudan HTTPS çağrısı kullanılır.
 * Taşıyıcı (`HttpTransport`) testlerde sahtesiyle değiştirilir.
 */
import type { AiCompletion, AiCompletionInput, AiDocumentAnswer, AiDocumentQuestionInput, AiDocumentRead, AiDocumentReadInput, AiModel, AiProvider } from '../provider';
import { questionFiles } from '../question-files';
import { thinkingFor, thinkingLevels } from './effort';
import { tmsg } from '../../i18n/msg';

export const OWN_KEY_PROVIDERS = ['claude', 'openai', 'xai', 'gemini'] as const;
export type OwnKeyProvider = (typeof OWN_KEY_PROVIDERS)[number];

export type OwnKeyErrorCode = 'INVALID_KEY' | 'MODEL_NOT_FOUND' | 'RATE_LIMITED' | 'PROVIDER_ERROR' | 'UNREACHABLE' | 'REFUSED' | 'EMPTY_RESPONSE' | 'UNSUPPORTED_DOCUMENT' | 'CONTEXT_LIMIT';
export type OwnKeyStatus = 'UNTESTED' | 'OK' | 'INVALID_KEY' | 'MODEL_NOT_FOUND' | 'RATE_LIMITED' | 'PROVIDER_ERROR' | 'UNREACHABLE';

export const ERROR_TEXT: Record<OwnKeyErrorCode, string> = {
  INVALID_KEY: tmsg('Sağlayıcı anahtarı reddetti. Anahtarı yenileyin ya da kaldırın.'),
  MODEL_NOT_FOUND: tmsg('Seçilen model bu anahtarla kullanılamıyor. Başka bir model seçin.'),
  RATE_LIMITED: tmsg('Sağlayıcı istek ya da harcama sınırına ulaşıldı. Sağlayıcı hesabınızın kotasını kontrol edin.'),
  PROVIDER_ERROR: tmsg('Sağlayıcı şu an yanıt veremiyor. Biraz sonra yeniden deneyin.'),
  UNREACHABLE: tmsg('Sağlayıcıya bağlanılamadı. Biraz sonra yeniden deneyin.'),
  REFUSED: tmsg('Model bu isteği yanıtlamayı reddetti.'),
  EMPTY_RESPONSE: tmsg('Sağlayıcı boş ya da okunamayan bir yanıt döndürdü.'),
  UNSUPPORTED_DOCUMENT: tmsg('Bu sağlayıcı bu belge türünü okuyamıyor. Fotoğraf (JPEG/PNG) yükleyin ya da başka sağlayıcı seçin.'),
  CONTEXT_LIMIT: tmsg('Soru, sohbet geçmişi ve belge bu modelin okuyabileceğinden uzun. Yeni sohbet açın, belgeyi kısaltın ya da başka bir model seçin.'),
};

export class OwnKeyError extends Error {
  constructor(readonly code: OwnKeyErrorCode) {
    super(ERROR_TEXT[code]);
  }
}

export interface ProviderInfo {
  id: OwnKeyProvider;
  label: string;
  /** Anahtarın alınacağı sağlayıcı sayfası. */
  keyUrl: string;
  /** Sağlayıcının model listesi sayfası. */
  modelsUrl: string;
  /** Anahtar biçimi (yalnız kaba denetim; asıl doğrulama sınamadır). */
  keyPattern: RegExp;
  keyPlaceholder: string;
  defaultModel: string;
  /** Önerilen modeller: liste yalnız öneridir, model adı elle de yazılabilir. */
  suggestions: { id: string; label: string; cost: 1 | 2 | 3; note: string }[];
  /** Fatura PDF'ini okuyabilir mi (fotoğraf hepsinde var). */
  readsPdf: boolean;
}

export const PROVIDER_INFO: Record<OwnKeyProvider, ProviderInfo> = {
  claude: {
    id: 'claude',
    label: 'Claude (Anthropic)',
    keyUrl: 'https://platform.claude.com/settings/keys',
    modelsUrl: 'https://platform.claude.com/docs/en/about-claude/models/overview',
    keyPattern: /^sk-ant-[A-Za-z0-9_-]{20,240}$/,
    keyPlaceholder: 'sk-ant-…',
    defaultModel: 'claude-opus-5-6',
    suggestions: [
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', cost: 2, note: 'Varsayılan; fatura okuma ve uzun sorularda en tutarlı.' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', cost: 2, note: 'Günlük sorular için hızlı.' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', cost: 1, note: 'Kısa sorular için en ucuz.' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', cost: 3, note: 'En yetenekli; pahalı.' },
    ],
    readsPdf: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    modelsUrl: 'https://platform.openai.com/docs/models',
    keyPattern: /^sk-(?!ant-)[A-Za-z0-9_-]{20,240}$/,
    keyPlaceholder: 'sk-…',
    defaultModel: 'gpt-6.2-sol',
    suggestions: [
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', cost: 2, note: 'Genel amaçlı.' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', cost: 1, note: 'Hızlı ve ucuz.' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', cost: 1, note: 'Kısa sorular için en ucuz.' },
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', cost: 3, note: 'En yetenekli; pahalı.' },
    ],
    readsPdf: true,
  },
  xai: {
    id: 'xai',
    label: 'xAI (Grok)',
    keyUrl: 'https://console.x.ai',
    modelsUrl: 'https://docs.x.ai/docs/models',
    keyPattern: /^xai-[A-Za-z0-9_-]{20,240}$/,
    keyPlaceholder: 'xai-…',
    defaultModel: 'grok-4.7',
    suggestions: [
      { id: 'grok-4.7', label: 'Grok 4.7', cost: 2, note: 'Genel amaçlı.' },
      { id: 'grok-4.3', label: 'Grok 4.3', cost: 1, note: 'Hızlı ve ucuz.' },
    ],
    readsPdf: false,
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini (Google)',
    keyUrl: 'https://aistudio.google.com/apikey',
    modelsUrl: 'https://ai.google.dev/gemini-api/docs/models',
    keyPattern: /^(?:AIza|AQ\.)[A-Za-z0-9_-]{20,240}$/,
    keyPlaceholder: 'AIza…',
    defaultModel: 'gemini-3.1-pro-preview',
    suggestions: [
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (önizleme)', cost: 2, note: 'Genel amaçlı.' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', cost: 2, note: 'Günlük sorular için hızlı.' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', cost: 1, note: 'Hızlı ve ucuz.' },
    ],
    readsPdf: true,
  },
};

/** Model adı yalnız bu biçimde olabilir: adres, yol ya da boşluk içeremez. */
export const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;

export const isOwnKeyProvider = (v: unknown): v is OwnKeyProvider => typeof v === 'string' && (OWN_KEY_PROVIDERS as readonly string[]).includes(v);

// ---------------------------------------------------------------------------
// Taşıyıcı
// ---------------------------------------------------------------------------

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
}
export interface HttpResponse {
  status: number;
  json: unknown;
  /** İstek reddedildi, çünkü girdi modelin okuyabileceğinden uzun. */
  contextLimit?: true;
}
export type HttpTransport = (req: HttpRequest) => Promise<HttpResponse>;

const MAX_BYTES = 4 * 1024 * 1024;
/** Hata gövdesinin sınıflamak için okunan başı. */
const ERROR_BYTES = 16 * 1024;

/** Sağlayıcıların "girdi çok uzun" hatası: hepsi aynı durum kodunu (400) başka hatalar için de kullanır. */
export function isContextLimit(body: string): boolean {
  return /context_length_exceeded|prompt is too long|exceeds? (?:the )?context (?:limit|window)|maximum prompt length|maximum context length|input token count[^"]{0,40}exceeds/i.test(body);
}

async function readHead(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < ERROR_BYTES) {
      const part = await reader.read();
      if (part.done) break;
      chunks.push(part.value);
      size += part.value.length;
    }
    await reader.cancel();
  } catch {
    // Okunabilen kadarı sınıflanır.
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Gerçek taşıyıcı: yönlendirme yok, boyut ve süre sınırı var. */
export const fetchTransport: HttpTransport = async (req) => {
  let response: Response;
  try {
    response = await fetch(req.url, {
      method: req.method,
      redirect: 'error',
      signal: AbortSignal.timeout(req.timeoutMs),
      headers: { Accept: 'application/json', ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...req.headers },
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
    });
  } catch {
    throw new OwnKeyError('UNREACHABLE');
  }
  if ([400, 422].includes(response.status) && response.body && isContextLimit(await readHead(response.body))) {
    return { status: response.status, json: null, contextLimit: true };
  }
  if (response.status < 200 || response.status >= 300 || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return { status: response.status, json: null };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new OwnKeyError('EMPTY_RESPONSE');
      }
      chunks.push(part.value);
    }
  } catch (e) {
    if (e instanceof OwnKeyError) throw e;
    throw new OwnKeyError('UNREACHABLE');
  }
  try {
    return { status: response.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { status: response.status, json: null };
  }
};

/** Durum kodundan hata kodu. */
export function errorForStatus(status: number): OwnKeyErrorCode {
  if (status === 401 || status === 403) return 'INVALID_KEY';
  if (status === 404) return 'MODEL_NOT_FOUND';
  if (status === 413) return 'CONTEXT_LIMIT';
  if (status === 429 || status === 402) return 'RATE_LIMITED';
  if (status === 400 || status === 422) return 'MODEL_NOT_FOUND';
  return 'PROVIDER_ERROR';
}

/** Kalıcı durum: istek sırasındaki hata anahtarın durumunu değiştirir mi? */
export function statusForError(code: OwnKeyErrorCode): OwnKeyStatus | null {
  switch (code) {
    case 'INVALID_KEY':
    case 'MODEL_NOT_FOUND':
    case 'RATE_LIMITED':
    case 'PROVIDER_ERROR':
    case 'UNREACHABLE':
      return code;
    default:
      return null; // ret, belge türü ya da uzunluk anahtarın sağlığını göstermez
  }
}

// ---------------------------------------------------------------------------
// İstek biçimleri
// ---------------------------------------------------------------------------

const COMPLETION_TIMEOUT = 90_000;
/** En derin düzeylerde model dakikalarca düşünür. */
const DEEP_TIMEOUT = 280_000;
const CHECK_TIMEOUT = 10_000;
const COUNT_TIMEOUT = 15_000;
const MAX_OUTPUT = 4096;

type Msg = AiCompletionInput['messages'][number];
type Thinking = Pick<AiCompletionInput, 'model' | 'maxOutputTokens' | 'effort'>;
/** Belge okumanın çıktı sınırı. */
const readCap = (provider: OwnKeyProvider, input: Thinking) => cap(provider, { ...input, maxOutputTokens: MAX_OUTPUT });

/** Hazır veri ve belge modele düz metin olarak, son kullanıcı mesajına eklenir. */
function enrich(input: AiCompletionInput): Msg[] {
  const extra: string[] = [];
  if (input.context) extra.push(`Kullanıcının yetkisiyle okunan veri (JSON):\n${JSON.stringify(input.context).slice(0, 60_000)}`);
  if (input.document) extra.push(`Eklenen belge "${input.document.name}":\n${input.document.text}`);
  if (!extra.length) return input.messages;
  const msgs = [...input.messages];
  const last = msgs.length - 1;
  if (last >= 0 && msgs[last]!.role === 'user') msgs[last] = { role: 'user', content: `${extra.join('\n\n')}\n\nSoru: ${msgs[last]!.content}` };
  else msgs.push({ role: 'user', content: extra.join('\n\n') });
  return msgs;
}

const INVOICE_PROMPT =
  'Ekteki faturayı oku ve yalnız şu biçimde tek bir JSON nesnesi döndür, başka metin yazma: ' +
  '{"documentNo": string|null, "documentDate": "YYYY-AA-GG"|null, "supplierName": string|null, "supplierTaxId": string|null, "currency": "TRY"|"USD"|"EUR" gibi üç harfli kod|null, ' +
  '"lines": [{"productName": string, "quantity": number, "unit": string|null, "unitPrice": number (kuruş, KDV hariç birim fiyat), "vatRate": number (yüzde), "vatIncluded": boolean}], ' +
  '"expectedTotal": number|null (kuruş, genel toplam), ' +
  '"uncertain": [string] (okuyup emin olmadığın alanların adı; kalemde "lines.0.quantity" gibi, sıra 0\'dan başlar)}. ' +
  'Tutarları belgenin kendi para biriminde, çevirmeden yaz. Okuyamadığın alanı null bırak, tahmin etme.';

/** Çaba seçimi düşünme ayarına dönüşüyorsa çıktı sınırı düşünme payını da kapsar. */
export function cap(provider: OwnKeyProvider, input: Thinking): number {
  const base = input.maxOutputTokens ?? MAX_OUTPUT;
  return Math.max(base, thinkingFor(provider, input.model, input.effort)?.maxOutputTokens ?? 0);
}

function timeout(provider: OwnKeyProvider, input: Thinking): number {
  return (thinkingFor(provider, input.model, input.effort)?.maxOutputTokens ?? 0) > 16_000 ? DEEP_TIMEOUT : COMPLETION_TIMEOUT;
}

function thinkingBody(provider: OwnKeyProvider, input: Thinking): Record<string, unknown> {
  return thinkingFor(provider, input.model, input.effort)?.body ?? {};
}

/** Metinden ilk JSON nesnesini ayıklar (model kod bloğu içine yazmış olabilir). */
export function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new OwnKeyError('EMPTY_RESPONSE');
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new OwnKeyError('EMPTY_RESPONSE');
  }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const asRecord = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const dataUrl = (mime: string, bytes: Buffer) => `data:${mime};base64,${bytes.toString('base64')}`;
const isImage = (mime: string) => /^image\/(jpeg|png|webp|gif)$/.test(mime);
const isPdf = (mime: string) => mime === 'application/pdf';

interface Call {
  completion: (input: AiCompletionInput) => HttpRequest;
  parseCompletion: (json: unknown) => { text: string; input: number; output: number };
  document: (input: AiDocumentReadInput) => HttpRequest;
  /** Dosyaya soru: yalnız yönerge, soru ve dosya gider. */
  question: (input: AiDocumentQuestionInput) => HttpRequest;
  /** Yanıt çıktı sınırında kesildi mi? */
  truncated: (json: unknown) => boolean;
  /** Birimleri önceden sayan istek; yalnız bu ucu olan sağlayıcıda var. */
  count?: (input: AiDocumentQuestionInput) => HttpRequest;
  check: (model: string) => HttpRequest;
  list: () => HttpRequest;
  parseList: (json: unknown) => string[];
}

function calls(provider: OwnKeyProvider, key: string): Call {
  switch (provider) {
    case 'claude': {
      const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
      const parse = (json: unknown) => {
        const r = asRecord(json);
        if (r.stop_reason === 'refusal') throw new OwnKeyError('REFUSED');
        const text = (Array.isArray(r.content) ? r.content : [])
          .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
          .map((b: any) => b.text)
          .join('')
          .trim();
        if (!text && r.stop_reason === 'model_context_window_exceeded') throw new OwnKeyError('CONTEXT_LIMIT');
        return { text, input: num(r.usage?.input_tokens), output: num(r.usage?.output_tokens) };
      };
      const asked = (input: AiDocumentQuestionInput) => {
        const blocks = questionFiles(input).map((f) => ({ type: isPdf(f.mimeType) ? 'document' : 'image', source: { type: 'base64', media_type: f.mimeType, data: f.bytes.toString('base64') } }));
        return { model: input.model, system: input.system, messages: [{ role: 'user', content: [...blocks, { type: 'text', text: input.question }] }] };
      };
      return {
        question: (input) => ({
          method: 'POST',
          url: 'https://api.anthropic.com/v1/messages',
          headers,
          timeoutMs: timeout('claude', input),
          body: { ...asked(input), max_tokens: cap('claude', input), ...thinkingBody('claude', input) },
        }),
        truncated: (json) => asRecord(json).stop_reason === 'max_tokens',
        count: (input) => ({ method: 'POST', url: 'https://api.anthropic.com/v1/messages/count_tokens', headers, timeoutMs: COUNT_TIMEOUT, body: asked(input) }),
        completion: (input) => ({
          method: 'POST',
          url: 'https://api.anthropic.com/v1/messages',
          headers,
          timeoutMs: timeout('claude', input),
          body: { model: input.model, max_tokens: cap('claude', input), system: input.system, messages: enrich(input), ...thinkingBody('claude', input) },
        }),
        parseCompletion: parse,
        document: (input) => {
          const source = { type: 'base64', media_type: input.mimeType, data: input.bytes.toString('base64') };
          const block = isPdf(input.mimeType) ? { type: 'document', source } : { type: 'image', source };
          return {
            method: 'POST',
            url: 'https://api.anthropic.com/v1/messages',
            headers,
            timeoutMs: timeout('claude', input),
            body: { model: input.model, max_tokens: readCap('claude', input), messages: [{ role: 'user', content: [block, { type: 'text', text: INVOICE_PROMPT }] }], ...thinkingBody('claude', input) },
          };
        },
        check: (model) => ({ method: 'GET', url: `https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, headers, timeoutMs: CHECK_TIMEOUT }),
        list: () => ({ method: 'GET', url: 'https://api.anthropic.com/v1/models?limit=100', headers, timeoutMs: CHECK_TIMEOUT }),
        parseList: (json) => (Array.isArray(asRecord(json).data) ? asRecord(json).data.map((m: any) => m?.id) : []),
      };
    }
    case 'openai': {
      const headers = { Authorization: `Bearer ${key}` };
      return {
        question: (input) => ({
          method: 'POST',
          url: 'https://api.openai.com/v1/responses',
          headers,
          timeoutMs: timeout('openai', input),
          body: {
            model: input.model,
            store: false,
            instructions: input.system,
            max_output_tokens: cap('openai', input),
            input: [
              {
                role: 'user',
                content: [
                  ...questionFiles(input).map((f) => (isPdf(f.mimeType)
                    ? { type: 'input_file', filename: 'belge.pdf', file_data: dataUrl(f.mimeType, f.bytes) }
                    : { type: 'input_image', image_url: dataUrl(f.mimeType, f.bytes) })),
                  { type: 'input_text', text: input.question },
                ],
              },
            ],
            ...thinkingBody('openai', input),
          },
        }),
        // Süzgece takılan yanıt da "incomplete" gelir; o uzunluktan kesilmiş değildir.
        truncated: (json) => asRecord(json).status === 'incomplete' && asRecord(asRecord(json).incomplete_details).reason !== 'content_filter',
        completion: (input) => ({
          method: 'POST',
          url: 'https://api.openai.com/v1/responses',
          headers,
          timeoutMs: timeout('openai', input),
          body: { model: input.model, store: false, instructions: input.system, max_output_tokens: cap('openai', input), input: enrich(input).map((m) => ({ role: m.role, content: m.content })), ...thinkingBody('openai', input) },
        }),
        parseCompletion: (json) => {
          const r = asRecord(json);
          const parts: string[] = [];
          for (const item of Array.isArray(r.output) ? r.output : []) {
            for (const c of Array.isArray(item?.content) ? item.content : []) {
              if (c?.type === 'refusal') throw new OwnKeyError('REFUSED');
              if (c?.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
            }
          }
          return { text: parts.join('').trim(), input: num(r.usage?.input_tokens), output: num(r.usage?.output_tokens) };
        },
        document: (input) => ({
          method: 'POST',
          url: 'https://api.openai.com/v1/responses',
          headers,
          timeoutMs: timeout('openai', input),
          body: {
            model: input.model,
            store: false,
            max_output_tokens: readCap('openai', input),
            ...thinkingBody('openai', input),
            input: [
              {
                role: 'user',
                content: [
                  isPdf(input.mimeType)
                    ? { type: 'input_file', filename: input.fileName.slice(0, 120) || 'fatura.pdf', file_data: dataUrl(input.mimeType, input.bytes) }
                    : { type: 'input_image', image_url: dataUrl(input.mimeType, input.bytes) },
                  { type: 'input_text', text: INVOICE_PROMPT },
                ],
              },
            ],
          },
        }),
        check: (model) => ({ method: 'GET', url: `https://api.openai.com/v1/models/${encodeURIComponent(model)}`, headers, timeoutMs: CHECK_TIMEOUT }),
        list: () => ({ method: 'GET', url: 'https://api.openai.com/v1/models', headers, timeoutMs: CHECK_TIMEOUT }),
        parseList: (json) => (Array.isArray(asRecord(json).data) ? asRecord(json).data.map((m: any) => m?.id) : []),
      };
    }
    case 'xai': {
      const headers = { Authorization: `Bearer ${key}` };
      return {
        question: (input) => ({
          method: 'POST',
          url: 'https://api.x.ai/v1/chat/completions',
          headers,
          timeoutMs: timeout('xai', input),
          body: {
            model: input.model,
            max_tokens: cap('xai', input),
            messages: [
              { role: 'system', content: input.system },
              { role: 'user', content: [...questionFiles(input).map((f) => ({ type: 'image_url', image_url: { url: dataUrl(f.mimeType, f.bytes) } })), { type: 'text', text: input.question }] },
            ],
            ...thinkingBody('xai', input),
          },
        }),
        truncated: (json) => {
          const choices = asRecord(json).choices;
          return asRecord(Array.isArray(choices) ? choices[0] : null).finish_reason === 'length';
        },
        completion: (input) => ({
          method: 'POST',
          url: 'https://api.x.ai/v1/chat/completions',
          headers,
          timeoutMs: timeout('xai', input),
          body: { model: input.model, max_tokens: cap('xai', input), messages: [{ role: 'system', content: input.system }, ...enrich(input)], ...thinkingBody('xai', input) },
        }),
        parseCompletion: (json) => {
          const r = asRecord(json);
          const msg = asRecord(asRecord(Array.isArray(r.choices) ? r.choices[0] : null).message);
          if (typeof msg.refusal === 'string' && msg.refusal) throw new OwnKeyError('REFUSED');
          return { text: typeof msg.content === 'string' ? msg.content.trim() : '', input: num(r.usage?.prompt_tokens), output: num(r.usage?.completion_tokens) };
        },
        document: (input) => {
          if (!isImage(input.mimeType)) throw new OwnKeyError('UNSUPPORTED_DOCUMENT');
          return {
            method: 'POST',
            url: 'https://api.x.ai/v1/chat/completions',
            headers,
            timeoutMs: timeout('xai', input),
            body: {
              model: input.model,
              max_tokens: readCap('xai', input),
              ...thinkingBody('xai', input),
              messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: dataUrl(input.mimeType, input.bytes) } }, { type: 'text', text: INVOICE_PROMPT }] }],
            },
          };
        },
        check: (model) => ({ method: 'GET', url: `https://api.x.ai/v1/models/${encodeURIComponent(model)}`, headers, timeoutMs: CHECK_TIMEOUT }),
        list: () => ({ method: 'GET', url: 'https://api.x.ai/v1/models', headers, timeoutMs: CHECK_TIMEOUT }),
        parseList: (json) => (Array.isArray(asRecord(json).data) ? asRecord(json).data.map((m: any) => m?.id) : []),
      };
    }
    case 'gemini': {
      const headers = { 'x-goog-api-key': key };
      const base = 'https://generativelanguage.googleapis.com/v1beta/models/';
      const parse = (json: unknown) => {
        const r = asRecord(json);
        if (r.promptFeedback?.blockReason) throw new OwnKeyError('REFUSED');
        const cand = asRecord(Array.isArray(r.candidates) ? r.candidates[0] : null);
        if (cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT') throw new OwnKeyError('REFUSED');
        const text = (Array.isArray(cand.content?.parts) ? cand.content.parts : [])
          .filter((p: any) => !p?.thought && typeof p?.text === 'string')
          .map((p: any) => p.text)
          .join('')
          .trim();
        return { text, input: num(r.usageMetadata?.promptTokenCount), output: num(r.usageMetadata?.candidatesTokenCount) };
      };
      return {
        question: (input) => ({
          method: 'POST',
          url: `${base}${encodeURIComponent(input.model)}:generateContent`,
          headers,
          timeoutMs: timeout('gemini', input),
          body: {
            systemInstruction: { parts: [{ text: input.system }] },
            contents: [{ role: 'user', parts: [...questionFiles(input).map((f) => ({ inlineData: { mimeType: f.mimeType, data: f.bytes.toString('base64') } })), { text: input.question }] }],
            generationConfig: { maxOutputTokens: cap('gemini', input), ...((thinkingBody('gemini', input).generationConfig as object | undefined) ?? {}) },
          },
        }),
        truncated: (json) => {
          const candidates = asRecord(json).candidates;
          return asRecord(Array.isArray(candidates) ? candidates[0] : null).finishReason === 'MAX_TOKENS';
        },
        completion: (input) => ({
          method: 'POST',
          url: `${base}${encodeURIComponent(input.model)}:generateContent`,
          headers,
          timeoutMs: timeout('gemini', input),
          body: {
            systemInstruction: { parts: [{ text: input.system }] },
            contents: enrich(input).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
            generationConfig: { maxOutputTokens: cap('gemini', input), ...((thinkingBody('gemini', input).generationConfig as object | undefined) ?? {}) },
          },
        }),
        parseCompletion: parse,
        document: (input) => ({
          method: 'POST',
          url: `${base}${encodeURIComponent(input.model)}:generateContent`,
          headers,
          timeoutMs: timeout('gemini', input),
          body: {
            contents: [{ role: 'user', parts: [{ inlineData: { mimeType: input.mimeType, data: input.bytes.toString('base64') } }, { text: INVOICE_PROMPT }] }],
            generationConfig: { maxOutputTokens: readCap('gemini', input), responseMimeType: 'application/json', ...((thinkingBody('gemini', input).generationConfig as object | undefined) ?? {}) },
          },
        }),
        check: (model) => ({ method: 'GET', url: `${base}${encodeURIComponent(model)}`, headers, timeoutMs: CHECK_TIMEOUT }),
        list: () => ({ method: 'GET', url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', headers, timeoutMs: CHECK_TIMEOUT }),
        parseList: (json) =>
          (Array.isArray(asRecord(json).models) ? asRecord(json).models : [])
            .filter((m: any) => !Array.isArray(m?.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
            .map((m: any) => (typeof m?.name === 'string' ? m.name.replace(/^models\//, '') : null)),
      };
    }
  }
}

/** Sağlayıcının kendi model listesinden yalnız sohbet modelleri (öneri listesine eklenir). */
const CHAT_MODEL: Record<OwnKeyProvider, RegExp> = {
  claude: /^claude-/,
  openai: /^(gpt-(?!image|audio|realtime)|o\d)/,
  xai: /^grok-(?!.*image)/,
  gemini: /^gemini-(?!.*(embedding|image|tts|audio))/,
};

/**
 * Bir anahtarla konuşan istemci. `AiProvider` arayüzünü uygular; asistan ve
 * fatura okuyucu bu nesneyi platform sağlayıcısı yerine kullanır.
 */
export class OwnKeyClient implements AiProvider {
  readonly driver = 'none' as const;
  readonly available = true;
  private readonly call: Call;

  constructor(
    readonly provider: OwnKeyProvider,
    key: string,
    readonly model: string,
    private readonly transport: HttpTransport = fetchTransport,
  ) {
    this.call = calls(provider, key);
  }

  get readsPdf(): boolean {
    return PROVIDER_INFO[this.provider].readsPdf;
  }

  models(): AiModel[] {
    const info = PROVIDER_INFO[this.provider];
    const s = info.suggestions.find((x) => x.id === this.model);
    return [
      {
        key: this.model,
        label: s?.label ?? this.model,
        provider: this.provider,
        providerLabel: `${info.label} · kendi anahtarınız`,
        speed: 2,
        creditMultiplier: 0,
        recommended: true,
        description: 'Kendi anahtarınızla çalışır; ücreti sağlayıcı alır, yapay zekâ kredisi düşmez.',
        thinkingLevels: thinkingLevels(this.provider, this.model),
      },
    ];
  }

  private async send(req: HttpRequest): Promise<unknown> {
    const res = await this.transport(req);
    if (res.status < 200 || res.status >= 300) throw new OwnKeyError(res.contextLimit ? 'CONTEXT_LIMIT' : errorForStatus(res.status));
    if (res.json === null || res.json === undefined) throw new OwnKeyError('EMPTY_RESPONSE');
    return res.json;
  }

  async complete(input: AiCompletionInput): Promise<AiCompletion> {
    const json = await this.send(this.call.completion({ ...input, model: this.model }));
    const out = this.call.parseCompletion(json);
    if (!out.text) throw new OwnKeyError('EMPTY_RESPONSE');
    return { text: out.text, model: this.model, inputUnits: out.input, outputUnits: out.output };
  }

  async readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead> {
    if (!isImage(input.mimeType) && !isPdf(input.mimeType)) throw new OwnKeyError('UNSUPPORTED_DOCUMENT');
    if (isPdf(input.mimeType) && !PROVIDER_INFO[this.provider].readsPdf) throw new OwnKeyError('UNSUPPORTED_DOCUMENT');
    const json = await this.send(this.call.document({ ...input, model: this.model }));
    const out = this.call.parseCompletion(json);
    return { data: parseJsonObject(out.text), model: this.model, inputUnits: out.input, outputUnits: out.output };
  }

  /**
   * Dosyaya soru istekleri: 400/413/422 burada dosyanın kabul edilmediğini
   * gösterir (model adı daha önce doğrulanmıştır). Yanlış kodla anahtarın durumu bozuk yazılmaz.
   */
  private async sendFile(req: HttpRequest): Promise<unknown> {
    const res = await this.transport(req);
    if (!res.contextLimit && [400, 413, 422].includes(res.status)) throw new OwnKeyError('UNSUPPORTED_DOCUMENT');
    if (res.status < 200 || res.status >= 300) throw new OwnKeyError(res.contextLimit ? 'CONTEXT_LIMIT' : errorForStatus(res.status));
    if (res.json === null || res.json === undefined) throw new OwnKeyError('EMPTY_RESPONSE');
    return res.json;
  }

  private assertReadable(mimeType: string) {
    if (!isImage(mimeType) && !(isPdf(mimeType) && this.readsPdf)) throw new OwnKeyError('UNSUPPORTED_DOCUMENT');
  }

  async askDocument(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer> {
    for (const f of questionFiles(input)) this.assertReadable(f.mimeType);
    const json = await this.sendFile(this.call.question({ ...input, model: this.model }));
    const out = this.call.parseCompletion(json);
    if (!out.text) throw new OwnKeyError('EMPTY_RESPONSE');
    return { text: out.text, model: this.model, inputUnits: out.input, outputUnits: out.output, truncated: this.call.truncated(json) };
  }

  async countDocument(input: AiDocumentQuestionInput): Promise<number | null> {
    for (const f of questionFiles(input)) this.assertReadable(f.mimeType);
    if (!this.call.count) return null;
    const inputUnits = asRecord(await this.sendFile(this.call.count({ ...input, model: this.model }))).input_tokens;
    // Sayı gelmediyse bütçe denetlenmiş sayılmaz.
    if (typeof inputUnits !== 'number' || !Number.isFinite(inputUnits) || inputUnits <= 0) throw new OwnKeyError('EMPTY_RESPONSE');
    return inputUnits;
  }

  /** Ücretsiz sınama: anahtarla seçilen modelin bilgisini ister (jeton harcamaz). */
  async check(): Promise<void> {
    await this.send(this.call.check(this.model));
  }

  /** Anahtarın erişebildiği sohbet modelleri (sağlayıcının güncel listesi). */
  async listModels(): Promise<string[]> {
    const json = await this.send(this.call.list());
    const ids = this.call.parseList(json).filter((id): id is string => typeof id === 'string' && MODEL_ID.test(id) && CHAT_MODEL[this.provider].test(id));
    return [...new Set(ids)].sort().slice(0, 200);
  }
}
