/**
 * Yapay zekâ sağlayıcısı için takılabilir arayüz (56. aşama).
 *
 * Uygulama belirli bir sağlayıcıya bağlı değildir. Asistanın hazır soruları
 * sağlayıcı olmadan, kurallarla yanıtlanır (kredi harcamaz). Serbest soru,
 * belge okuma, vardiya önerisinin "neden bu öneri" açıklaması ve fatura
 * okuma gibi işler bir sağlayıcı ister; sağlayıcı bu arayüzü uygulayan bir
 * sınıftır ve `aiProviderFromEnv` içine bağlanır
 * (bkz. docs/yapay-zeka-saglayici.md).
 *
 * `AI_DRIVER`:
 *  - `none` (varsayılan): sağlayıcı yok. Yalnızca kural tabanlı yanıtlar.
 *  - `fake`: test ve geliştirme. Hiçbir yere gitmeyen, her zaman aynı
 *    yanıtı veren sahte sağlayıcı. Üretimde açılamaz.
 *
 *  - `claude`, `openai`, `xai`, `gemini` (u-ai): platform anahtarıyla gerçek
 *    sağlayıcı. İstemci, müşterinin kendi anahtarındaki istemcinin aynısıdır
 *    (`own-key/providers.ts`). Anahtar (k4-sadakat 5) tek kuraldan seçilir
 *    (`platform-key.ts`): platform panelinde o sağlayıcı için mühürlü açık
 *    anahtar varsa o, yoksa `AI_API_KEY`. Koda, günlüğe ya da yanıta yazılmaz.
 *    Ayarlar: `AI_MODELS` (virgüllü model listesi, ilki varsayılan),
 *    `AI_TASK_MODELS` (`INVOICE_READ=model,SHIFT_EXPLAIN=model`),
 *    `AI_MODEL_CREDITS` (`model=1.5,...` kredi çarpanı), `AI_TIMEOUT_MS`.
 *
 * `AI_PANEL_CATALOG=on`: `AI_DRIVER` yerine HQ > Yapay zekâ ekranında "Asistan" için
 * açılan modeller kullanılır (`panel-provider.ts`); anahtar ve çarpan da oradan gelir.
 */
import { HttpException, HttpStatus } from '@nestjs/common';

import { type Effort, thinkingLevels } from './own-key/effort';
import { driverPlatformKey, envPlatformKey, PanelKeys } from './platform-key';
import type { DocumentFile } from './question-files';
import { CHOICE_PROMPT } from './report-choice';
import { fetchTransport, HttpTransport, isOwnKeyProvider, MODEL_ID, OwnKeyClient, OwnKeyError, OwnKeyErrorCode, OwnKeyProvider, PROVIDER_INFO } from './own-key/providers';
import { tmsg } from '../i18n/msg';

export const AI_PROVIDER = Symbol('AI_PROVIDER');

export type AiDriver = 'none' | 'fake' | 'panel' | OwnKeyProvider;

export interface AiModel {
  /** Sağlayıcı içinde benzersiz anahtar (ör. `fake-hizli`). */
  key: string;
  label: string;
  provider: string;
  providerLabel: string;
  /** Hız: 1 (yavaş) – 3 (hızlı). */
  speed: 1 | 2 | 3;
  /** Kredi çarpanı: bir yanıtın temel kredisiyle çarpılır. */
  creditMultiplier: number;
  recommended: boolean;
  description: string;
  /** Sağlayıcının bu modelde kabul ettiği düşünme derinlikleri; boşsa seçim yalnız yanıtın uzunluğunu değiştirir. */
  thinkingLevels: Effort[];
}

export interface AiCompletionInput {
  model: string;
  /** Sistem yönergesi (Türkçe). */
  system: string;
  /** Konuşmanın son mesajları, eskiden yeniye. */
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** Soruya eklenen belge metni (kırpılmış). */
  document?: { name: string; text: string } | null;
  /** Modelin bakabileceği hazır veri (araçların çıktısı), JSON olarak. */
  context?: unknown;
  /** Yanıtın en çok uzunluğu (çıktı birimi); yoksa sürücünün varsayılanı. */
  maxOutputTokens?: number;
  /** Asistandaki çaba seçimi; sağlayıcı destekliyorsa düşünme çabası olarak da gider. */
  effort?: Effort;
}

export interface AiCompletion {
  text: string;
  model: string;
  /** Sağlayıcının saydığı birim (ör. sözcük parçası); krediye çevrilir. */
  inputUnits: number;
  outputUnits: number;
}

/** Belgeden yapılandırılmış veri okuma (ör. fatura fotoğrafı ya da PDF'i). */
export interface AiDocumentReadInput {
  model: string;
  /** Okunacak belge türü; sağlayıcı buna göre alanları çıkarır. */
  kind: 'INVOICE';
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  /** Seçilen düşünme derinliği; verilmezse sağlayıcının varsayılanı. */
  effort?: Effort;
}

export interface AiDocumentRead {
  /**
   * Sağlayıcının çıkardığı alanlar (JSON). Uygulama bunu doğrular ve
   * kendi biçimine çevirir; sağlayıcıya güvenmez.
   */
  data: unknown;
  model: string;
  inputUnits: number;
  outputUnits: number;
}

/** Dosyaya soru: istekte yalnız yönerge, soru ve dosya vardır. */
export interface AiDocumentQuestionInput {
  model: string;
  system: string;
  question: string;
  mimeType: string;
  bytes: Buffer;
  /** Aynı soruya eklenen öteki dosyalar (sırayla). */
  more?: DocumentFile[];
  maxOutputTokens: number;
  effort: Effort;
}

export interface AiDocumentAnswer extends AiCompletion {
  /** Yanıt çıktı sınırında kesildi. */
  truncated: boolean;
}

export interface AiProvider {
  readonly driver: AiDriver;
  /** Serbest metin üretebilir mi? `none` sağlayıcıda false. */
  readonly available: boolean;
  models(): AiModel[];
  complete(input: AiCompletionInput): Promise<AiCompletion>;
  /** Belgeden alan okur (56. aşama: fatura okuma sürücüsü bunu kullanır). */
  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead>;
  /** Dosyaya soru; yoksa özellik bu sağlayıcıda kapalıdır. */
  askDocument?(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer>;
  /** Fotoğraftan başka PDF de okuyabilir mi? */
  readonly readsPdf?: boolean;
  /** Aynı isteğin girdi birimini soruyu göndermeden sayar; sağlayıcıda sayım yoksa null. */
  countDocument?(input: AiDocumentQuestionInput): Promise<number | null>;
  /** Görevin platform varsayılan modeli (hesabın kendi sırası yoksa); yoksa null. */
  taskModel?(task: string): string | null;
}

export class NoAiProvider implements AiProvider {
  readonly driver = 'none' as const;
  readonly available = false;
  models(): AiModel[] {
    return [];
  }
  async complete(): Promise<AiCompletion> {
    throw new Error('Yapay zekâ sağlayıcısı tanımlı değil.');
  }
  async readDocument(): Promise<AiDocumentRead> {
    throw new Error('Yapay zekâ sağlayıcısı tanımlı değil.');
  }
}

/** Kelime sayısı: sahte sağlayıcının birimi. */
export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/**
 * Sahte sağlayıcı: test ve geliştirme içindir. Yanıtı belirlenimci üretir,
 * dışarıya bağlanmaz.
 */
export class FakeAiProvider implements AiProvider {
  readonly driver = 'fake' as const;
  readonly available = true;
  calls: AiCompletionInput[] = [];
  /** Serbest soruda rapor seçme adımları; testler seçimi `choice` ile verir, verilmezse hiçbir rapor seçilmez. */
  choices: AiCompletionInput[] = [];
  choice?: (input: AiCompletionInput) => string;
  documentCalls: Omit<AiDocumentReadInput, 'bytes'>[] = [];
  readonly readsPdf = true;

  models(): AiModel[] {
    return [
      {
        key: 'fake-dengeli',
        label: 'Deneme Dengeli',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 2,
        creditMultiplier: 1,
        recommended: true,
        description: 'Günlük sorular için dengeli hız ve maliyet.',
        thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
      },
      {
        key: 'fake-hizli',
        label: 'Deneme Hızlı',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 3,
        creditMultiplier: 0.5,
        recommended: false,
        description: 'Kısa sorular için hızlı ve ucuz.',
        thinkingLevels: [],
      },
      {
        key: 'fake-derin',
        label: 'Deneme Derin',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 1,
        creditMultiplier: 3,
        recommended: false,
        description: 'Uzun belge ve ayrıntılı açıklama için; daha çok kredi harcar.',
        thinkingLevels: ['low', 'high'],
      },
    ];
  }

  async complete(input: AiCompletionInput): Promise<AiCompletion> {
    if (input.system === CHOICE_PROMPT) {
      this.choices.push(input);
      const text = this.choice?.(input) ?? '{"raporlar":[]}';
      return { text, model: input.model, inputUnits: wordCount(input.system), outputUnits: wordCount(text) };
    }
    this.calls.push(input);
    const last = [...input.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const parts = [`Deneme yanıtı: "${last.slice(0, 120)}" sorusunu aldım.`];
    if (input.document) parts.push(`Eklenen belge "${input.document.name}" ${wordCount(input.document.text)} sözcük içeriyor.`);
    if (input.context) parts.push('Yetkinizdeki veriye baktım.');
    const text = parts.join(' ');
    const inputUnits = wordCount(input.system) + input.messages.reduce((a, m) => a + wordCount(m.content), 0) + (input.document ? wordCount(input.document.text) : 0);
    return { text, model: input.model, inputUnits, outputUnits: wordCount(text) };
  }

  /** Belgeden bağımsız, her zaman aynı fatura alanlarını döner (birimler sabit: 2 kredi). */
  async readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead> {
    const { bytes: _bytes, ...rest } = input;
    this.documentCalls.push(rest);
    return {
      model: input.model,
      inputUnits: 500,
      outputUnits: 100,
      data: {
        documentNo: 'YZ2027000000042',
        documentDate: '2027-01-15',
        supplierName: 'Yapay Zekâ Gıda Ltd.',
        supplierTaxId: '1234567890',
        lines: [
          { productName: 'Un (50 kg)', quantity: 2, unit: 'Çuval', unitPrice: 85_000, vatRate: 1 },
          { productName: 'Zeytinyağı', quantity: 4, unit: 'Lt', unitPrice: 32_500, vatRate: 10, vatIncluded: true },
        ],
        expectedTotal: 300_000,
      },
    };
  }

  async askDocument(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer> {
    const text = `Deneme yanıtı: "${input.question.slice(0, 120)}" sorusunu ve dosyayı aldım.`;
    return { text, model: input.model, inputUnits: 1500, outputUnits: wordCount(text), truncated: false };
  }

  async countDocument(input: AiDocumentQuestionInput): Promise<number> {
    return 1500 + wordCount(input.question);
  }
}

/** Platform sağlayıcısının hata metinleri: kullanıcıya anahtar ya da sağlayıcı gövdesi gösterilmez. */
export const PLATFORM_ERROR_TEXT: Record<OwnKeyErrorCode, string> = {
  INVALID_KEY: tmsg('Yapay zekâ hizmeti şu an kullanılamıyor (platform yapılandırması). Kredi düşülmedi.'),
  MODEL_NOT_FOUND: tmsg('Seçilen model şu an kullanılamıyor. Başka bir model seçin; kredi düşülmedi.'),
  RATE_LIMITED: tmsg('Yapay zekâ hizmeti şu an yoğun. Biraz sonra yeniden deneyin; kredi düşülmedi.'),
  PROVIDER_ERROR: tmsg('Yapay zekâ hizmeti şu an yanıt veremiyor. Biraz sonra yeniden deneyin; kredi düşülmedi.'),
  UNREACHABLE: tmsg('Yapay zekâ hizmetine ulaşılamadı ya da yanıt zaman aşımına uğradı. Kredi düşülmedi.'),
  REFUSED: tmsg('Model bu isteği yanıtlamayı reddetti. Kredi düşülmedi.'),
  EMPTY_RESPONSE: tmsg('Yapay zekâ hizmeti boş ya da okunamayan bir yanıt döndürdü. Kredi düşülmedi.'),
  UNSUPPORTED_DOCUMENT: tmsg('Bu belge türü okunamıyor. Fotoğraf (JPEG/PNG) yükleyin; kredi düşülmedi.'),
  CONTEXT_LIMIT: tmsg('Soru, sohbet geçmişi ve belge bu modelin okuyabileceğinden uzun. Yeni sohbet açın, belgeyi kısaltın ya da başka bir model seçin. Kredi düşülmedi.'),
};

export function platformError(code: OwnKeyErrorCode): HttpException {
  return new HttpException({ statusCode: HttpStatus.BAD_GATEWAY, code: `AI_PROVIDER_${code}`, message: PLATFORM_ERROR_TEXT[code] }, HttpStatus.BAD_GATEWAY);
}

/** Sayım ücretsiz ve kısadır; soru bu sırada bekler. */
const COUNT_TIMEOUT = 15_000;

/** Önerideki maliyet sınıfından kredi çarpanı ve hız. */
const COST_MULTIPLIER = { 1: 0.5, 2: 1, 3: 3 } as const;
const COST_SPEED = { 1: 3, 2: 2, 3: 1 } as const;

function parsePairs(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (raw ?? '').split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

export interface PlatformAiConfig {
  provider: OwnKeyProvider;
  /** Ortamdaki anahtar (`AI_API_KEY`); panel anahtarı varsa o önce gelir. */
  apiKey: string | null;
  models: string[];
  taskModels: Record<string, string>;
  multipliers: Record<string, number>;
  timeoutMs: number | null;
}

/**
 * Ortam değişkenlerinden platform sağlayıcısı ayarı; hatalı ayar sunucuyu
 * başlatmaz. `panelKeys` verilmişse (sunucu) anahtar panelden de gelebilir;
 * o zaman `AI_API_KEY` zorunlu değildir.
 */
export function platformConfigFromEnv(provider: OwnKeyProvider, env: NodeJS.ProcessEnv, opts: { panelKeys?: boolean } = {}): PlatformAiConfig {
  const info = PROVIDER_INFO[provider];
  // Çağıran sağlayıcıyı seçmiştir (AI_DRIVER); ortam okuması platform-key.ts'teki tek kuraldan.
  const apiKey = envPlatformKey(provider, { ...env, AI_DRIVER: provider }) ?? null;
  if (!apiKey && !opts.panelKeys) throw new Error(`AI_DRIVER=${provider} için AI_API_KEY tanımlı olmalı.`);
  if (apiKey && !info.keyPattern.test(apiKey)) throw new Error(`AI_API_KEY bir ${info.label} anahtarına benzemiyor.`);
  const listed = (env.AI_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  const models = [...new Set(listed.length ? listed : info.suggestions.map((s) => s.id))];
  const bad = models.find((m) => !MODEL_ID.test(m));
  if (bad) throw new Error(`AI_MODELS içinde geçersiz model adı: ${bad}`);
  const taskModels: Record<string, string> = {};
  for (const [task, model] of parsePairs(env.AI_TASK_MODELS)) {
    if (!['ASSISTANT', 'INVOICE_READ', 'SHIFT_EXPLAIN'].includes(task)) throw new Error(`AI_TASK_MODELS içinde bilinmeyen görev: ${task}`);
    if (!models.includes(model)) throw new Error(`AI_TASK_MODELS: ${model} modeli AI_MODELS listesinde yok.`);
    taskModels[task] = model;
  }
  const multipliers: Record<string, number> = {};
  for (const [model, v] of parsePairs(env.AI_MODEL_CREDITS)) {
    const n = Number(v);
    if (!models.includes(model) || !Number.isFinite(n) || n <= 0 || n > 100) throw new Error(`AI_MODEL_CREDITS içinde geçersiz değer: ${model}=${v}`);
    multipliers[model] = n;
  }
  const t = env.AI_TIMEOUT_MS ? Number(env.AI_TIMEOUT_MS) : null;
  if (t !== null && (!Number.isInteger(t) || t < 1000 || t > 300_000)) throw new Error('AI_TIMEOUT_MS 1000 ile 300000 arasında olmalı.');
  return { provider, apiKey, models, taskModels, multipliers, timeoutMs: t };
}

/**
 * Platform sağlayıcısı: kredi satın alan, kendi anahtarı olmayan hesabın
 * serbest sorusu, belge okuması ve açıklamaları buradan gider. Kredi
 * düşümü sağlayıcının döndürdüğü gerçek kullanım sayılarıyla yapılır
 * (`AiService`); hata ve zaman aşımında ayrılan kredi geri bırakılır.
 */
export class PlatformAiProvider implements AiProvider {
  readonly available = true;
  /** Testler sahte taşıyıcıyla değiştirir; gerçek çağrı yapılmaz. */
  transport: HttpTransport = fetchTransport;

  /**
   * @param panel k4-sadakat (5): panelde mühürlü anahtarları okur (sunucuda
   *   `PlatformKeyStore`). Verilmezse yalnız ortam anahtarı kullanılır.
   */
  constructor(
    private readonly config: PlatformAiConfig,
    private readonly panel?: () => Promise<PanelKeys | null>,
  ) {}

  /** Bu çağrının anahtarı: panel önce, sonra ortam. Yoksa platform yapılandırma hatası. */
  private async apiKey(): Promise<string> {
    let panel: PanelKeys | null = null;
    try {
      panel = this.panel ? await this.panel() : null;
    } catch {
      panel = null;
    }
    const picked = driverPlatformKey(this.config.provider, panel, { AI_DRIVER: this.config.provider, AI_API_KEY: this.config.apiKey ?? '' });
    if (!picked || !PROVIDER_INFO[this.config.provider].keyPattern.test(picked.key)) throw platformError('INVALID_KEY');
    return picked.key;
  }

  get driver(): OwnKeyProvider {
    return this.config.provider;
  }

  get readsPdf(): boolean {
    return PROVIDER_INFO[this.config.provider].readsPdf;
  }

  models(): AiModel[] {
    const info = PROVIDER_INFO[this.config.provider];
    return this.config.models.map((key, i) => {
      const s = info.suggestions.find((x) => x.id === key);
      const cost = s?.cost ?? 2;
      return {
        key,
        label: s?.label ?? key,
        provider: this.config.provider,
        providerLabel: info.label,
        speed: COST_SPEED[cost],
        creditMultiplier: this.config.multipliers[key] ?? COST_MULTIPLIER[cost],
        recommended: i === 0,
        description: s?.note ?? 'Platform modeli; yapay zekâ kredisi harcar.',
        thinkingLevels: thinkingLevels(this.config.provider, key),
      };
    });
  }

  taskModel(task: string): string | null {
    return this.config.taskModels[task] ?? null;
  }

  private async client(model: string, maxTimeoutMs = Infinity): Promise<OwnKeyClient> {
    if (!this.config.models.includes(model)) throw platformError('MODEL_NOT_FOUND');
    const timeout = this.config.timeoutMs && Math.min(this.config.timeoutMs, maxTimeoutMs);
    const transport: HttpTransport = timeout ? (req) => this.transport({ ...req, timeoutMs: timeout }) : (req) => this.transport(req);
    return new OwnKeyClient(this.config.provider, await this.apiKey(), model, transport);
  }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof OwnKeyError) throw platformError(e.code);
      throw e;
    }
  }

  complete(input: AiCompletionInput): Promise<AiCompletion> {
    return this.guard(async () => (await this.client(input.model)).complete(input));
  }

  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead> {
    return this.guard(async () => (await this.client(input.model)).readDocument(input));
  }

  askDocument(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer> {
    return this.guard(async () => (await this.client(input.model)).askDocument(input));
  }

  countDocument(input: AiDocumentQuestionInput): Promise<number | null> {
    return this.guard(async () => (await this.client(input.model, COUNT_TIMEOUT)).countDocument(input));
  }
}

/**
 * @param panel k4-sadakat (5): sunucuda panel okuyucusu verilir; anahtar
 *   panelde ya da ortamda olabilir (ikisi de yoksa çağrı "platform
 *   yapılandırması" hatasıyla, kredi düşmeden döner).
 */
export function aiProviderFromEnv(env: NodeJS.ProcessEnv = process.env, panel?: () => Promise<PanelKeys | null>): AiProvider {
  const driver = (env.AI_DRIVER ?? 'none').trim().toLowerCase();
  switch (driver) {
    case '':
    case 'none':
      return new NoAiProvider();
    case 'fake':
      if (env.NODE_ENV === 'production') throw new Error('AI_DRIVER=fake üretimde kullanılamaz.');
      return new FakeAiProvider();
    default:
      if (isOwnKeyProvider(driver)) return new PlatformAiProvider(platformConfigFromEnv(driver, env, { panelKeys: !!panel }), panel);
      throw new Error(`Bilinmeyen AI_DRIVER: ${driver}. Geçerli değerler: none, fake, claude, openai, xai, gemini.`);
  }
}
