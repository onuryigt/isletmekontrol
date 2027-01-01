/**
 * Yapay zekâ asistanı (56. aşama): ayarlar, kredi, konuşmalar ve soru-yanıt.
 *
 * Kurallar:
 *  - Asistan, soranın kendi yetkisiyle okur (tools.ts); başkasının yetkisiyle
 *    hiçbir şey göremez ve hiçbir şey yazmaz.
 *  - Konuşmalar yalnızca sahibine görünür; yapay zekâ yöneticisi kullanımı
 *    (kim, hangi özellik, kaç kredi) görür, içeriği görmez.
 *  - Hazır soruların kural tabanlı yanıtları kredi harcamaz. Serbest soru,
 *    belge okuma ve açıklama bir sağlayıcı ister ve kredi harcar.
 *  - Konuşmalar 90 gün saklanır; kişi kendi konuşmasını silebilir.
 */
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type AiRun, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { assertSaveable } from '../common/unsaveable-value';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { warnIfLow } from './credit-alert';
import { NotificationsService } from '../notifications/notifications.service';
import { CsvColumn } from '../reports/csv';
import { accountZone, localStamp } from '../reports/local-stamp';
import { exportFile, ExportFile } from '../stock/stock-products.service';
import { dayIn } from '../workforce/dates';
import { ShiftSuggestService } from '../workforce/shift-suggest.service';
import { AiFeatureKey, balanceOf, ensureMonthlyGrant, estimateUnits, FEATURE_LABEL, KIND_LABEL, memberUsage, MONTHLY_CREDITS_OUT, releaseCall, reserveCall, settleCall, walletLock } from './ai-ledger';
import { AskDto, ConversationQueryDto, ShiftExplainDto, UpdateAiSettingsDto, UpdateConversationDto, UsageQueryDto } from './ai.dto';
import { analysisTool, answeredScope, type Basis, commentedReport, conversationScope, savedScope } from './conversation-scope';
import { asksWhy, isRevenue, PROFIT_WHY, WHY } from './report-questions';
import { rangeText } from './period';
import { TOPIC_LABEL, TOPICS, topicOf } from './topics';
import { greetingFor, questionText, reportText, presetGroup, presetGroups, suggestedQuestions, TOOL_CATALOG, toolMeta, type ToolMeta, toolQuery } from './catalog';
import { AnswerSource, applyCitations, CITATION_HINT, Grounding, groundingOf, numberSources } from './citations';
import { canOpenRecord, RecordKind } from './record-links';
import { completionCredits } from './credits';
import { runView, triesOf } from './run-view';
import { modelChain, tryInOrder } from './model-fallback';
import { type Effort, effortChoices, nearest, thinkingLevels } from './own-key/effort';
import { cleanAnswer, fileLimits, fileTypes } from './file-question';
import { cap, isOwnKeyProvider, PROVIDER_INFO } from './own-key/providers';
import { type OwnKeyRoute, OwnKeysService } from './own-key/own-keys.service';
import { readToolViews } from './connection-scope';
import { choiceRequest, choosable, chosenReports, MAX_REPORTS, NO_REPORT_HINT, REPORT_CHARS, reportContext, type ReportChoice, REPORTS_HINT, skipped, SKIPPED_CHARS, SKIPPED_HINT, type SkippedReport } from './report-choice';
import { AI_PROVIDER, type AiCompletion, type AiCompletionInput, AiModel, AiProvider } from './provider';
import { AiToolsService, type ReportRead, ToolResult } from './tools';
import { usableWriteTools, writeToolView } from './write-tools';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { currentLanguage, type Lang, prepareLanguage } from '../i18n/language';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

/** Konuşmaların saklanma süresi (gün). */
export const CONVERSATION_RETENTION_DAYS = 90;
/** Sağlayıcıya giden belge metninin üst sınırı (karakter). */
const DOCUMENT_LIMIT = 100_000;
/** Sağlayıcıya giden konuşma geçmişi (mesaj). */
const HISTORY = 10;
interface Reply { content: string; sources: ToolResult['sources']; data: unknown; intent: string; model: string | null; credits: number; holdId?: string; /** Ayrılan tutar kişinin onayladığı en yüksek tutardır. */ capped?: boolean; detail?: AnswerDetail }
/** Konuşmaya yazılmaya hazır yanıt. */
export type Answered = Reply & { scope: string; toolKey: string | null; durationMs: number; reads: ReportRead[] }
/** Arka plan işinin adımları; iş başkasına geçtiyse hata atar ve yanıt yarıda kalır. */
export interface RunHooks {
  /** Sorunun yazıldığı an: geçmişe yalnız öncesi girer. */
  askedAt: Date;
  reading(tool: string): Promise<void>;
  /** Sağlayıcıya gidilmeden hemen önce; `hold` varsa kredi ayırmayla aynı işlemde. */
  thinking(hold: { tx: Tx; holdId: string } | null): Promise<void>;
}
/** Sağlayıcının verdiği yanıtın ayrıntısı; hazır soruda yoktur. */
/** Belge okumada girdi uzunluğu bilinmez: bir sayfalık girdi ve çıktı sınırı kadar kredi ayrılır. */
const READ_CHARS = 8_000;
const READ_OUTPUT = 4096;

export interface InvoiceReadStatus {
  enabled: boolean;
  reason: string | null;
  /** Kapalılığın nedeni krediyse ekran çözümün olduğu sayfaya götürür. */
  code?: 'CREDITS';
  balance?: number;
  /** Hesabın kendi sağlayıcı anahtarıyla okunur: kredi düşmez, model anahtarın ayarındadır. */
  ownKey?: true;
  /** Okuma için seçilebilecek modeller ve her biri için ayrılacak kredi. Kendi anahtarında yoktur. */
  models?: { key: string; label: string; providerLabel: string; recommended: boolean; credits: number }[];
}

type AnswerDetail = { provider: string; inputTokens: number | null; outputTokens: number | null; effort: Effort }
/** Metindeki "bugün" ve "geçen ay" sözlerinin hangi güne göre yazıldığı. */
const datedNote = (at: Date) => {
  const day = dayIn(at, 'Europe/Istanbul');
  return `Yorumlanan yanıt ${rangeText({ from: day, to: day })} tarihinde verildi; "bugün" ve "geçen ay" gibi sözler o güne göredir.`;
};
/** İki rapor aynı sayfaya dayanıyorsa kaynak bir kez yazılır. */
const uniqueSources = (reports: ToolResult[]) => [...new Map(reports.flatMap((r) => r.sources).map((s) => [`${s.path}|${s.label}`, s])).values()];
const DAY = 86_400_000;

export const SYSTEM_PROMPT =
  'Sen bir işletme yönetim panelinin Türkçe asistanısın. Yalnızca sana verilen veriye ve belgeye dayanarak kısa, açık yanıt ver. ' +
  'Bilmediğin bir şeyi uydurma; veri yoksa bunu söyle. Kişiler hakkında tahminde bulunma, cinsiyet varsayma. Hiçbir işlem yapamazsın, yalnızca okursun.';

/** Yönergede geçen dil adları. */
export const LANGUAGE_NAME: Record<Lang, string> = { tr: 'Türkçe', en: 'İngilizce', de: 'Almanca', es: 'İspanyolca', fr: 'Fransızca', ru: 'Rusça', ar: 'Arapça', nl: 'Felemenkçe', uz: 'Özbekçe', pl: 'Lehçe', ro: 'Romence', sr: 'Sırpça' };
/** Serbest sorunun yönergesi: veri Türkçe olsa da yanıt sorunun dilinde yazılır. */
export const systemPrompt = (lang: Lang) =>
  lang === 'tr' ? SYSTEM_PROMPT : `${SYSTEM_PROMPT.replace('Türkçe asistanısın', 'asistanısın')} Yanıtı sorunun dilinde yaz; dil belli değilse ${LANGUAGE_NAME[lang]} yaz. Ürün, kişi ve şube adlarını çevirme.`;

/** Çaba seçimi: yanıt uzunluğu sınırı ve yönerge. Sağlayıcıya özel parametre gönderilmez. */
export const EFFORT: Record<Effort, { maxOutputTokens: number; hint: string }> = {
  off: { maxOutputTokens: 2048, hint: '' },
  low: { maxOutputTokens: 600, hint: ' Çok kısa yanıt ver: en çok üç cümle ya da kısa bir liste.' },
  medium: { maxOutputTokens: 2048, hint: '' },
  high: { maxOutputTokens: 4096, hint: ' Ayrıntılı yanıt ver: hesabı adım adım göster, varsayımlarını ve sınırlarını belirt.' },
  xhigh: { maxOutputTokens: 4096, hint: ' Ayrıntılı yanıt ver: hesabı adım adım göster, varsayımlarını ve sınırlarını belirt.' },
  max: { maxOutputTokens: 4096, hint: ' Ayrıntılı yanıt ver: hesabı adım adım göster, varsayımlarını ve sınırlarını belirt.' },
};

type SettingsRow = NonNullable<Awaited<ReturnType<Tx['aiSettings']['findUnique']>>>;

/** Kendi model sırası olabilen görevler (belge soruları asistanın sırasını izler). */
export const MODEL_TASKS = ['ASSISTANT', 'INVOICE_READ', 'SHIFT_EXPLAIN'] as const;
export type ModelTask = (typeof MODEL_TASKS)[number];
export type TaskModelOrder = Partial<Record<ModelTask, string[]>>;

/** Veritabanındaki JSON'dan yalnız tanınan görevler ve metin dizileri alınır. */
export function cleanTaskOrder(raw: unknown): TaskModelOrder {
  const out: TaskModelOrder = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const t of MODEL_TASKS) {
    const v = (raw as Record<string, unknown>)[t];
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) out[t] = v as string[];
  }
  return out;
}

/** Görevin sırası; tanımlı değilse genel sıra. */
export function orderFor(settings: { modelOrder: string[]; taskModelOrder: TaskModelOrder }, task: ModelTask): string[] {
  const own = settings.taskModelOrder[task];
  return own && own.length ? own : settings.modelOrder;
}

/** Sıradaki satırın adı ve düşünme derinliği; `GENERAL` genel sıradır. */
export interface ModelRow { name?: string; effort?: Effort }
export type ModelRows = Partial<Record<ModelTask | 'GENERAL', Record<string, ModelRow>>>;
export const ROW_LISTS = ['GENERAL', ...MODEL_TASKS] as const;
export const ROW_NAME_MAX = 60;

/** Kayıttaki satır bilgisi; bozuk ya da tanınmayan değer atlanır. */
export function cleanModelRows(raw: unknown): ModelRows {
  const out: ModelRows = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const list of ROW_LISTS) {
    const rows = (raw as Record<string, unknown>)[list];
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) continue;
    const kept: Record<string, ModelRow> = {};
    for (const [key, v] of Object.entries(rows)) {
      const { name, effort } = (v ?? {}) as Record<string, unknown>;
      const row: ModelRow = {
        ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, ROW_NAME_MAX) } : {}),
        ...(typeof effort === 'string' && (effort in EFFORT) ? { effort: effort as Effort } : {}),
      };
      if (row.name || row.effort) kept[key] = row;
    }
    if (Object.keys(kept).length) out[list] = kept;
  }
  return out;
}

/** Görevin izlediği sıradaki satır: kendi sırası yoksa genel sıranınki. */
export function rowFor(settings: { taskModelOrder: TaskModelOrder; modelRows: ModelRows }, task: ModelTask, model: string): ModelRow {
  return settings.modelRows[settings.taskModelOrder[task]?.length ? task : 'GENERAL']?.[model] ?? {};
}

/** Modelde seçilemeyen düzeyde en yakını. */
export const chosenEffort = (model: Pick<AiModel, 'thinkingLevels'>, ownKey: boolean, effort: Effort): Effort => nearest(effortChoices(model.thinkingLevels, ownKey), effort);

export const DEFAULT_AI_SETTINGS = {
  modelRows: {} as ModelRows,
  modelOrder: [] as string[],
  taskModelOrder: {} as TaskModelOrder,
  assistantEnabled: true,
  freeTextEnabled: true,
  documentEnabled: true,
  shiftExplainEnabled: true,
  invoiceReadEnabled: true,
  connectionsEnabled: true,
  perUserMonthlyLimit: null as number | null,
  warnPercent: 20,
  warnedPeriod: null as string | null,
};

export type AiSettingsValue = typeof DEFAULT_AI_SETTINGS;

const settingsValue = (r: SettingsRow | null): AiSettingsValue =>
  r
    ? {
        modelOrder: r.modelOrder,
        taskModelOrder: cleanTaskOrder(r.taskModelOrder),
        modelRows: cleanModelRows(r.modelRows),
        assistantEnabled: r.assistantEnabled,
        freeTextEnabled: r.freeTextEnabled,
        documentEnabled: r.documentEnabled,
        shiftExplainEnabled: r.shiftExplainEnabled,
        invoiceReadEnabled: r.invoiceReadEnabled,
        connectionsEnabled: r.connectionsEnabled,
        perUserMonthlyLimit: r.perUserMonthlyLimit,
        warnPercent: r.warnPercent,
        warnedPeriod: r.warnedPeriod,
      }
    : { ...DEFAULT_AI_SETTINGS };

export async function loadAiSettings(tx: Tx, accountId: string): Promise<AiSettingsValue> {
  return settingsValue(await tx.aiSettings.findUnique({ where: { accountId } }));
}

/**
 * Güncellemede gönderilen görevler: boş dizi o görevin özel sırasını siler,
 * dolu dizi yazar; gönderilmeyen görev olduğu gibi kalır.
 */
export function mergeTaskOrder(before: TaskModelOrder, sent: Partial<Record<ModelTask, string[]>>, cleaned: TaskModelOrder): TaskModelOrder {
  const out: TaskModelOrder = { ...before };
  for (const t of MODEL_TASKS) {
    if (sent[t] === undefined) continue;
    if (cleaned[t]) out[t] = cleaned[t];
    else delete out[t];
  }
  return out;
}

const featureOff = (message: string) => new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', message });

@Injectable()
export class AiService {
  /** Şimdiki an; testler değiştirebilir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tools: AiToolsService,
    private readonly notifications: NotificationsService,
    private readonly suggest: ShiftSuggestService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
    private readonly ownKeys: OwnKeysService,
  ) {}

  // -------------------------------------------------------------------------
  // Modeller
  // -------------------------------------------------------------------------

  /** Ayardaki sıraya göre modeller; sırada olmayanlar önerilen önce gelir. */
  private orderedModels(order: string[]): AiModel[] {
    const models = this.provider.models();
    const idx = (k: string) => {
      const i = order.indexOf(k);
      return i === -1 ? 1000 : i;
    };
    return [...models].sort((a, b) => idx(a.key) - idx(b.key) || Number(b.recommended) - Number(a.recommended) || a.label.localeCompare(b.label, 'tr'));
  }

  resolveModel(requested: string | undefined, order: string[], task?: ModelTask): AiModel {
    // Hesabın kendi sırası yoksa platformun görev varsayılanı öne alınır.
    const platformDefault = !order.length && task ? this.provider.taskModel?.(task) : null;
    const models = this.orderedModels(platformDefault ? [platformDefault] : order);
    if (!models.length) throw featureOff('Yapay zekâ sağlayıcısı tanımlı değil.');
    if (!requested || requested === 'auto') return models[0];
    const m = models.find((x) => x.key === requested);
    if (!m) throw new BadRequestException('Seçilen model bulunamadı.');
    return m;
  }

  /** İlk model hata verirse sırayla denenecekler; kişi modeli seçtiyse yalnız o. */
  private modelsToTry(requested: string | undefined, settings: AiSettingsValue, task: ModelTask): AiModel[] {
    const order = orderFor(settings, task);
    const first = this.resolveModel(requested, order, task);
    if (requested && requested !== 'auto') return [first];
    return modelChain([first, ...this.orderedModels(order).filter((m) => m.key !== first.key)], order);
  }

  // -------------------------------------------------------------------------
  // Kredi
  // -------------------------------------------------------------------------

  private async credit(tx: Tx, accountId: string, settings: AiSettingsValue, now: Date) {
    // Destek görüntülemesi hiçbir kayıt yazamaz: ayın ilk kaydı, müşteri girince oluşur.
    if (!currentRequestMeta().readOnly) await ensureMonthlyGrant(tx, accountId, this.pricing.aiMonthlyCredits, now);
    return balanceOf(tx, now, settings.warnPercent);
  }

  /** Kredi harcayacak bir işten önce: bakiye ve kişi sınırı. */
  private async assertCanSpend(tx: Tx, access: Access, settings: AiSettingsValue, now: Date) {
    const bal = await this.credit(tx, access.accountId, settings, now);
    if (bal.exhausted) {
      throw new HttpException(
        { statusCode: HttpStatus.PAYMENT_REQUIRED, code: 'AI_CREDITS_EXHAUSTED', message: MONTHLY_CREDITS_OUT },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    if (settings.perUserMonthlyLimit !== null) {
      const used = await memberUsage(tx, access.membershipId, now);
      if (used >= settings.perUserMonthlyLimit) {
        throw new HttpException(
          { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'AI_USER_LIMIT', message: tmsg('Bu ay için kişi başı yapay zekâ kredisi sınırına ({sinir}) ulaştınız. Hazır sorular kredi harcamadan çalışır.', { sinir: settings.perUserMonthlyLimit }) },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return bal;
  }

  /**
   * u-ai: platform sağlayıcısına gitmeden önce tahmini krediyi ayırır. Ayırma
   * ayrı işlemde yapılır; sağlayıcı çağrısı boyunca kilit tutulmaz.
   */
  private async reserve(access: Access, settings: AiSettingsValue, feature: AiFeatureKey, model: AiModel, chars: number, maxOutput: number, run?: RunHooks) {
    const est = estimateUnits(chars, maxOutput);
    return this.db.run(access, async (tx) => {
      const now = this.now();
      await this.assertCanSpend(tx, access, settings, now);
      const hold = await reserveCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        credits: completionCredits(est.input, est.output, model.creditMultiplier),
        feature,
        model: model.key,
        now,
        perUserMonthlyLimit: settings.perUserMonthlyLimit,
      });
      await run?.thinking({ tx, holdId: hold.holdId });
      return hold;
    });
  }

  /** Kişinin onayladığı en yüksek tutarı bütünüyle ayırır; karşılanmıyorsa hiçbir şey ayırmaz. */
  async reserveApproved(access: Access, settings: AiSettingsValue, model: AiModel, credits: number, run: RunHooks): Promise<string> {
    return this.db.run(access, async (tx) => {
      const now = this.now();
      await this.assertCanSpend(tx, access, settings, now);
      const { holdId } = await reserveCall(tx, { accountId: access.accountId, membershipId: access.membershipId, credits, feature: 'DOCUMENT', model: model.key, now, perUserMonthlyLimit: settings.perUserMonthlyLimit, full: true });
      await run.thinking({ tx, holdId });
      return holdId;
    });
  }

  /** Hesabın kullanılabilir kredisi ve kişinin bu ayki kullanımı. */
  async creditView(access: Access, settings: AiSettingsValue) {
    const now = this.now();
    return this.db.run(access, async (tx) => ({
      balance: await this.credit(tx, access.accountId, settings, now),
      me: { used: await memberUsage(tx, access.membershipId, now), limit: settings.perUserMonthlyLimit },
    }));
  }

  /** Sağlayıcı hata verdi ya da zaman aşımına uğradı: ayrılan kredi geri bırakılır. */
  async release(access: Access, holdId: string) {
    await this.db.run(access, (tx) => releaseCall(tx, access.accountId, holdId, this.now())).catch(() => undefined);
  }

  /**
   * Fatura okuma bu hesapta kullanılabilir mi (55. aşamanın okuyucu durumu
   * için). Kredi bitmişse de kapalı sayılır; neden metni ekranda gösterilir.
   */
  async invoiceReadStatus(access: Access): Promise<InvoiceReadStatus> {
    if (!access.moduleEnabled('AI')) return { enabled: false, reason: 'Belgeden okuma için Yapay zekâ asistanı modülü açık olmalı.' };
    const own = await this.ownKeys.activeInfo(access);
    if (!own && !this.provider.available) return { enabled: false, reason: 'Yapay zekâ sağlayıcısı tanımlı değil.' };
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      if (!settings.invoiceReadEnabled) return { enabled: false, reason: 'Fatura okuma yapay zekâ ayarlarında kapalı.' };
      // Kendi anahtarıyla kredi gerekmez; anahtarın durumu belirleyicidir.
      if (own) return own.status === 'OK' || own.status === 'UNTESTED' ? { enabled: true, reason: null, ownKey: true } : { enabled: false, reason: `Kendi anahtarınız (${own.label}): ${own.statusLabel}. Yapay zekâ ayarlarından anahtarı yenileyin.` };
      const bal = await this.credit(tx, access.accountId, settings, now);
      if (bal.balance <= 0) return { enabled: false, reason: 'Bu ayın yapay zekâ kredisi bitti; belgeden okuma ay başında açılır.', code: 'CREDITS' };
      const order = orderFor(settings, 'INVOICE_READ');
      const first = this.resolveModel(undefined, order, 'INVOICE_READ');
      const reserved = (m: AiModel) => {
        const est = estimateUnits(READ_CHARS, this.readOutput(m, rowFor(settings, 'INVOICE_READ', m.key).effort));
        return completionCredits(est.input, est.output, m.creditMultiplier);
      };
      return {
        enabled: true,
        reason: null,
        balance: bal.balance,
        // Seçim yapılmazsa ilk model okur; okuyamazsa sıradaki dener.
        models: [first, ...this.orderedModels(order).filter((m) => m.key !== first.key)].map((m) => ({ key: m.key, label: rowFor(settings, 'INVOICE_READ', m.key).name ?? m.label, providerLabel: m.providerLabel, recommended: m.recommended, credits: reserved(m) })),
      };
    });
  }

  /**
   * Başka bir özelliğin (ör. fatura okuma) sağlayıcı kullanımı: ayar açık mı,
   * kredi yeter mi; tamamlanınca krediyi düşer. Asistan dışındaki işler
   * bunu kullanır.
   */
  private readOutput(model: AiModel, effort: Effort | undefined): number {
    return effort && isOwnKeyProvider(model.provider) ? cap(model.provider, { model: model.key, maxOutputTokens: READ_OUTPUT, effort }) : READ_OUTPUT;
  }

  async spendFor<T>(
    access: Access,
    feature: AiFeatureKey,
    work: (model: AiModel, provider: AiProvider, effort?: Effort) => Promise<{ result: T; inputUnits: number; outputUnits: number }>,
    o: { model?: string; unreadable?: (e: unknown) => boolean; chars?: number } = {},
  ): Promise<{ result: T; credits: number }> {
    if (!access.moduleEnabled('AI')) throw featureOff('Yapay zekâ asistanı modülü kapalı.');
    const own = await this.ownKeys.route(access, feature === 'INVOICE_READ' || feature === 'SHIFT_EXPLAIN' ? feature : 'ASSISTANT');
    if (!own && !this.provider.available) throw featureOff('Yapay zekâ sağlayıcısı tanımlı değil.');
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (feature === 'INVOICE_READ' && !settings.invoiceReadEnabled) throw featureOff('Fatura okuma yapay zekâ ayarlarında kapalı.');
    if (feature === 'SHIFT_EXPLAIN' && !settings.shiftExplainEnabled) throw featureOff('Vardiya önerisi açıklaması yapay zekâ ayarlarında kapalı.');
    if (own) {
      // Kendi anahtarı: ücreti sağlayıcı alır, kredi düşmez; kullanım anahtarın satırına yazılır.
      const out = await tryInOrder(own.spare ? [own, own.spare] : [own], (route) => this.ownKeys.run(access, route, () => work(route.client.models()[0]!, route.client, feature === 'ASSISTANT' || feature === 'DOCUMENT' ? undefined : route.effort)), o.unreadable);
      return { result: out.result, credits: 0 };
    }
    const task: ModelTask = feature === 'DOCUMENT' ? 'ASSISTANT' : feature;
    const { model, hold, out } = await tryInOrder(this.modelsToTry(o.model, settings, task), async (model) => {
      // Belge okumada girdi uzunluğu bilinmez; çıktı sınırı kadar ve bir sayfalık girdi ayrılır.
      const row = feature === 'ASSISTANT' || feature === 'DOCUMENT' ? undefined : rowFor(settings, task, model.key).effort;
      const effort = row && chosenEffort(model, false, row);
      const hold = await this.reserve(access, settings, feature, model, o.chars ?? READ_CHARS, this.readOutput(model, effort));
      try {
        return { model, hold, out: await work(model, this.provider, effort) };
      } catch (e) {
        await this.release(access, hold.holdId);
        throw e;
      }
    }, o.unreadable);
    const credits = await this.db.run(access, async (tx) => {
      const now = this.now();
      const spent = await settleCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        holdId: hold.holdId,
        credits: completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier),
        feature,
        model: model.key,
        now,
      });
      await warnIfLow(tx, access.accountId, now, this.notifications);
      return spent;
    });
    return { result: out.result, credits };
  }

  // -------------------------------------------------------------------------
  // Genel bakış ve ayarlar
  // -------------------------------------------------------------------------

  async overview(access: Access) {
    const now = this.now();
    const own = await this.ownKeys.activeInfo(access);
    const { manyBranches, presets: avail } = await this.tools.shownPresets(access);
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      const bal = await this.credit(tx, access.accountId, settings, now);
      const myUsage = await memberUsage(tx, access.membershipId, now);
      // Öne çıkan dört soru: yetkide olan öne çıkanlar, eksikse diğerleriyle tamamlanır.
      const ordered = [...avail.filter((t) => t.featured), ...avail.filter((t) => !t.featured)];
      const featured = new Set(ordered.slice(0, 4).map((t) => t.key));
      const presets = ordered.map((t) => {
        const group = presetGroup(t, manyBranches);
        return { key: t.key, question: questionText(t), category: group.key, categoryLabel: group.label, featured: featured.has(t.key) };
      });
      const canManage = access.has('AI_MANAGE');
      const available = !!own || this.provider.available;
      const models = own
        ? [own, ...own.others].flatMap((k, n) => k.chatModels.map((key, i) => ({
            key,
            label: PROVIDER_INFO[k.provider].suggestions.find((s) => s.id === key)?.label ?? key,
            provider: k.provider, providerLabel: `${k.label} · ${labelText('kendi anahtarınız')}`, speed: 2 as const, creditMultiplier: 0, recommended: n === 0 && i === 0,
            description: 'Kendi anahtarınızla çalışır; yapay zekâ kredisi düşmez.', thinkingLevels: thinkingLevels(k.provider, key),
          })))
        : this.orderedModels(settings.modelOrder);
      return {
        greeting: greetingFor(now),
        /** Kişi birden çok şubeyi görüyor; ekran genel merkez metniyle karşılar. */
        manyBranches,
        driver: this.provider.driver,
        providerAvailable: available,
        ownKey: own,
        canManage,
        features: {
          assistant: settings.assistantEnabled,
          freeText: settings.freeTextEnabled && available,
          document: settings.documentEnabled && available,
          shiftExplain: settings.shiftExplainEnabled && available,
          invoiceRead: settings.invoiceReadEnabled && available,
          connections: settings.connectionsEnabled,
        },
        /** `efforts`: sohbette seçilebilen derinlikler; `defaultEffort`: yöneticinin asistan için seçtiği. */
        models: models.map((m) => {
          const row = own ? [own, ...own.others].find((k) => k.provider === m.provider)!.effort : rowFor(settings, 'ASSISTANT', m.key).effort;
          // PDF'i okuyamayan modelin sorusunu ana anahtar okuyabiliyorsa dosya eklenebilir.
          const readsPdf = own ? [m.provider as typeof own.provider, own.provider].some((p) => PROVIDER_INFO[p].readsPdf) : !!this.provider.readsPdf;
          return { ...m, readsPdf, description: labelText(m.description), efforts: effortChoices(m.thinkingLevels, !!own), defaultEffort: row ? chosenEffort(m, !!own, row) : ('medium' as const) };
        }),
        /** "Otomatik" seçimde ilk denenecek model. */
        autoModel: own ? own.assistantModel : this.provider.available ? this.resolveModel(undefined, orderFor(settings, 'ASSISTANT'), 'ASSISTANT').key : null,
        balance: bal,
        monthlyCredits: this.pricing.aiMonthlyCredits,
        me: { used: myUsage, limit: settings.perUserMonthlyLimit },
        presets,
        categories: presetGroups(manyBranches),
        retentionDays: CONVERSATION_RETENTION_DAYS,
        /** Soru arka planda yanıtlanabilir (`POST /ai/runs`); ekran durumu bu aralıkla yoklar. */
        backgroundAnswers: { pollSeconds: 3 },
        /** Fotoğraf ya da PDF ile soru (`POST /ai/runs/file`); `types` boşsa bu hesapta kapalıdır. PDF seçili modele göredir (`models[].readsPdf`). */
        fileQuestions: {
          types: settings.assistantEnabled && settings.documentEnabled && (own || (this.provider.available && this.provider.askDocument)) ? fileTypes(own ? [own, ...own.others].some((k) => PROVIDER_INFO[k.provider].readsPdf) : !!this.provider.readsPdf) : [],
          ...fileLimits(),
        },
        /** Dış asistan bağlantısı: bağlama izni ve araç başına verilebilen yazma izinleri. */
        externalAssistants: { canConnect: access.has('AI_CONNECT') && settings.connectionsEnabled, writeTools: usableWriteTools(access).map(writeToolView), readTools: readToolViews(this.tools.available(access)) },
        unread: await this.unread(tx, access),
        settings: canManage ? { ...settings } : null,
        ratings: canManage ? await this.ratingSummary(tx, now) : null,
      };
    });
  }

  /** Gönderilen sıraların satır bilgisi; ad kısa, derinlik modelde seçilebilir olmalı. */
  private checkRows(raw: Record<string, unknown>, known: Set<string>): Record<string, unknown> {
    const models = this.provider.models();
    for (const [list, rows] of Object.entries(raw)) {
      if (!(ROW_LISTS as readonly string[]).includes(list)) throw new BadRequestException('Bilinmeyen görev.');
      if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new BadRequestException('Model satırları geçersiz.');
      for (const [key, v] of Object.entries(rows)) {
        if (!known.has(key)) throw new BadRequestException(tmsg('Bilinmeyen model: {model}', { model: key.slice(0, 60) }));
        const { name, effort } = (v ?? {}) as Record<string, unknown>;
        if (name !== undefined && name !== null && (typeof name !== 'string' || name.length > ROW_NAME_MAX || /[\0\ud800-\udfff]/u.test(name))) throw new BadRequestException(tmsg('Satır adı en çok {n} karakter olabilir.', { n: ROW_NAME_MAX }));
        if (effort !== undefined && effort !== null && !effortChoices(models.find((m) => m.key === key)!.thinkingLevels, false).includes(effort as Effort)) throw new BadRequestException('Bu derinlik seçilen modelde yok.');
      }
    }
    return raw;
  }

  async updateSettings(access: Access, dto: UpdateAiSettingsDto) {
    const known = new Set(this.provider.models().map((m) => m.key));
    const checkOrder = (order: string[]) => {
      const unknown = order.filter((k) => !known.has(k));
      if (unknown.length) throw new BadRequestException(tmsg('Bilinmeyen model: {model}', { model: unknown.join(', ') }));
      if (new Set(order).size !== order.length) throw new BadRequestException('Model sırasında aynı model iki kez olamaz.');
    };
    if (dto.modelOrder) checkOrder(dto.modelOrder);
    let taskModelOrder: TaskModelOrder | undefined;
    if (dto.taskModelOrder) {
      taskModelOrder = {};
      for (const t of MODEL_TASKS) {
        const o = dto.taskModelOrder[t];
        if (o === undefined) continue;
        checkOrder(o);
        if (o.length) taskModelOrder[t] = o;
      }
    }
    const modelRows = dto.modelRows && this.checkRows(dto.modelRows, known);
    await this.db.run(access, async (tx) => {
      const before = await loadAiSettings(tx, access.accountId);
      const data = {
        ...(modelRows ? { modelRows: cleanModelRows({ ...before.modelRows, ...modelRows }) as Prisma.InputJsonObject } : {}),
        ...(dto.modelOrder !== undefined ? { modelOrder: dto.modelOrder } : {}),
        ...(taskModelOrder !== undefined ? { taskModelOrder: mergeTaskOrder(before.taskModelOrder, dto.taskModelOrder!, taskModelOrder) } : {}),
        ...(dto.assistantEnabled !== undefined ? { assistantEnabled: dto.assistantEnabled } : {}),
        ...(dto.freeTextEnabled !== undefined ? { freeTextEnabled: dto.freeTextEnabled } : {}),
        ...(dto.documentEnabled !== undefined ? { documentEnabled: dto.documentEnabled } : {}),
        ...(dto.shiftExplainEnabled !== undefined ? { shiftExplainEnabled: dto.shiftExplainEnabled } : {}),
        ...(dto.invoiceReadEnabled !== undefined ? { invoiceReadEnabled: dto.invoiceReadEnabled } : {}),
        ...(dto.connectionsEnabled !== undefined ? { connectionsEnabled: dto.connectionsEnabled } : {}),
        ...(dto.perUserMonthlyLimit !== undefined ? { perUserMonthlyLimit: dto.perUserMonthlyLimit } : {}),
        ...(dto.warnPercent !== undefined ? { warnPercent: dto.warnPercent } : {}),
        updatedById: access.userId,
      };
      await tx.aiSettings.upsert({ where: { accountId: access.accountId }, create: { accountId: access.accountId, ...data }, update: data });
      const after = await loadAiSettings(tx, access.accountId);
      const changed = (Object.keys(data) as (keyof AiSettingsValue)[]).filter((k) => k in before && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
      if (changed.length) {
        await audit(tx, access, {
          action: 'ai.settings_updated',
          entityType: 'AI_SETTINGS',
          entityId: access.accountId,
          meta: { changed, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])) },
        });
      }
    });
    return this.overview(access);
  }

  // -------------------------------------------------------------------------
  // Konuşmalar
  // -------------------------------------------------------------------------

  /** 90 günden eski konuşmalar silinir (hesap içinde, istek sırasında). */
  private async purgeOld(tx: Tx, now: Date) {
    await tx.aiConversation.deleteMany({ where: { lastMessageAt: { lt: new Date(now.getTime() - CONVERSATION_RETENTION_DAYS * DAY) } } });
  }

  async conversations(access: Access, q: ConversationQueryDto) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      await this.purgeOld(tx, now);
      const term = q.q?.trim();
      const archived = q.archived === '1';
      const base: Prisma.AiConversationWhereInput = {
        membershipId: access.membershipId,
        ...(term ? { OR: [trContains('title', term), { id: { in: await this.conversationsMatching(tx, access, term) } }] } : {}),
      };
      const rows = await tx.aiConversation.findMany({
        where: { ...base, archivedAt: archived ? { not: null } : null, ...(q.topic ? { topic: q.topic } : {}), ...(q.unread === '1' ? { unreadCount: { gt: 0 } } : {}) },
        orderBy: { lastMessageAt: q.sort === 'oldest' ? 'asc' : 'desc' },
        take: 200,
      });
      // Sekme sayıları aramaya uyar, konu süzgecinden bağımsızdır.
      const groups = await tx.aiConversation.groupBy({ by: ['topic'], where: { ...base, archivedAt: null }, _count: { _all: true } });
      const archivedCount = await tx.aiConversation.count({ where: { ...base, archivedAt: { not: null } } });
      const counts = new Map(groups.map((g) => [g.topic, g._count._all]));
      const running = new Set((await tx.aiRun.findMany({ where: { membershipId: access.membershipId, status: { in: ['PENDING', 'RUNNING'] } }, select: { conversationId: true } })).map((r) => r.conversationId));
      return {
        retentionDays: CONVERSATION_RETENTION_DAYS,
        topics: TOPICS.map((t) => ({ key: t, label: labelText(TOPIC_LABEL[t]), count: counts.get(t) ?? 0 })),
        archivedCount,
        unread: await this.unread(tx, access),
        items: rows.map((c) => ({
          id: c.id,
          title: c.title,
          model: c.model,
          topic: c.topic,
          archivedAt: c.archivedAt,
          messageCount: c.messageCount,
          creditsUsed: c.creditsUsed,
          effort: c.effort,
          unreadCount: c.unreadCount,
          /** Yanıtı şu an arka planda hazırlanıyor. */
          running: running.has(c.id),
          lastMessageAt: c.lastMessageAt,
          createdAt: c.createdAt,
        })),
      };
    });
  }

  private async conversationsMatching(tx: Tx, access: Access, term: string): Promise<string[]> {
    const membershipId = access.membershipId;
    const mine = await tx.aiConversation.findMany({ where: { membershipId }, select: { id: true } });
    if (!mine.length) return [];
    const hits = await tx.aiMessage.findMany({
      where: { conversationId: { in: mine.map((m) => m.id) }, ...trContains('content', term),
        OR: [{ role: 'USER' }, { data: { path: ['scope'], equals: conversationScope(access) } }] },
      select: { conversationId: true },
      distinct: ['conversationId'],
      take: 200,
    });
    return hits.map((h) => h.conversationId);
  }

  private async ownConversation(tx: Tx, access: Access, id: string) {
    const c = await tx.aiConversation.findUnique({ where: { id } });
    // Başkasının konuşması "yok" sayılır: varlığı bile söylenmez.
    if (!c || c.membershipId !== access.membershipId) throw new NotFoundException('Konuşma bulunamadı.');
    return c;
  }

  /** `last` verilirse yalnız son iletiler gelir; pencere bir soruyla başlar ve öncesinin sayısı `older` ile bildirilir. */
  async conversation(access: Access, id: string, last?: number) {
    return this.db.run(access, async (tx) => {
      const c = await this.ownConversation(tx, access, id);
      // Önce okundu sayılır, sonra iletiler okunur: araya giren yanıt okunmamış kalır.
      if (!currentRequestMeta().readOnly) await this.seen(tx, access, id);
      const { messages, older } = last ? await this.lastMessages(tx, id, last) : { messages: await tx.aiMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } }), older: undefined };
      const runs = await tx.aiRun.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } });
      const visible = messages.map((m) => this.visibleMessage(access, m, runs));
      const latest = runs.at(-1);
      await prepareLanguage(tx);
      return { id: c.id, title: c.title, model: c.model, topic: c.topic, archivedAt: c.archivedAt, creditsUsed: c.creditsUsed, effort: c.effort, lastMessageAt: c.lastMessageAt, messages: visible, ...(older ? { older } : {}), run: latest && latest.status !== 'READY' ? runView(latest, runs) : null };
    });
  }

  private async lastMessages(tx: Tx, conversationId: string, last: number) {
    const rows = (await tx.aiMessage.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: last })).reverse();
    // Sorusu dışarıda kalan yanıt gösterilmez; önceki parçayla birlikte gelir.
    const first = rows.length === last ? rows.findIndex((m) => m.role === 'USER') : 0;
    const messages = first > 0 ? rows.slice(first) : rows;
    const all = await tx.aiMessage.aggregate({ where: { conversationId }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } });
    const sum = (key: 'inputTokens' | 'outputTokens') => messages.reduce((n, m) => n + (m[key] ?? 0), 0);
    return { messages, older: { count: all._count._all - messages.length, inputTokens: (all._sum.inputTokens ?? 0) - sum('inputTokens'), outputTokens: (all._sum.outputTokens ?? 0) - sum('outputTokens') } };
  }

  private async unread(tx: Tx, access: Access): Promise<number> {
    const r = await tx.aiConversation.aggregate({ where: { membershipId: access.membershipId, archivedAt: null }, _sum: { unreadCount: true } });
    return r._sum.unreadCount ?? 0;
  }

  async unreadCount(access: Access) {
    return this.db.run(access, async (tx) => ({ unread: await this.unread(tx, access) }));
  }

  /** Sohbeti (verilmezse kişinin bütün sohbetlerini) okundu sayar. Dönen: okunmamış yanıtı olan sohbet sayısı. */
  private async seen(tx: Tx, access: Access, id?: string): Promise<number> {
    const { count } = await tx.aiConversation.updateMany({ where: { membershipId: access.membershipId, unreadCount: { gt: 0 }, ...(id ? { id } : {}) }, data: { unreadCount: 0 } });
    // Görülen sonuç için bildirim gitmez; gitmiş bildirim de okunmuş sayılır.
    await tx.aiRun.updateMany({ where: { membershipId: access.membershipId, noticePending: true, finishedAt: { not: null }, ...(id ? { conversationId: id } : {}) }, data: { noticePending: false } });
    const notes = await tx.notification.updateMany({
      where: { membershipId: access.membershipId, readAt: null, entityType: 'AI_CONVERSATION', ...(id ? { entityId: id } : {}) },
      data: { readAt: new Date() },
    });
    if (count || notes.count) this.notifications.signal('ASSISTANT_REPLIES', [access.membershipId], { inbox: notes.count > 0 });
    return count;
  }

  async markRead(access: Access, id?: string) {
    return this.db.run(access, async (tx) => {
      if (id) await this.ownConversation(tx, access, id);
      const updated = await this.seen(tx, access, id);
      return { updated, unread: await this.unread(tx, access) };
    });
  }

  /** Kişinin göreceği ileti: kapsam değiştiyse eski yanıtın içeriği verilmez, açılamayan kaynak bağlantısız kalır. */
  visibleMessage(access: Access, m: StoredMessage, runs: AiRun[]) {
    const tries = triesOf(runs, (m.data as { questionId?: string } | null)?.questionId ?? '');
    const runId = runs.find((r) => r.answerId === m.id)?.id ?? null;
    const previous = savedScope(m.data);
    if (m.role === 'ASSISTANT' && previous && previous !== conversationScope(access)) {
      return messageView({ ...m, content: 'Erişim kapsamınız değişti. Güncel veriler için soruyu tekrar sorun.', data: null, sources: [] }, tries, runId);
    }
    return withOpenableSources(access, messageView(m, tries, runId));
  }

  /** s-ai: yeniden adlandırma, konu değiştirme, arşivleme ve arşivden çıkarma (yalnız kendi konuşması). */
  async updateConversation(access: Access, id: string, dto: UpdateConversationDto) {
    return this.db.run(access, async (tx) => {
      const c = await this.ownConversation(tx, access, id);
      const data: Prisma.AiConversationUpdateInput = {};
      if (dto.title !== undefined && dto.title !== c.title) data.title = dto.title;
      if (dto.topic !== undefined && dto.topic !== c.topic) data.topic = dto.topic;
      if (dto.archived !== undefined && dto.archived !== !!c.archivedAt) data.archivedAt = dto.archived ? this.now() : null;
      if (dto.effort !== undefined && dto.effort !== c.effort) data.effort = dto.effort;
      if (Object.keys(data).length) {
        await tx.aiConversation.update({ where: { id }, data });
        // Başlık kişinin sorusundan türer: denetim kaydına yazılmaz.
        await audit(tx, access, {
          action: 'ai.conversation_updated',
          entityType: 'AI_CONVERSATION',
          entityId: id,
          meta: { renamed: 'title' in data, topic: (data.topic as string | undefined) ?? null, archived: 'archivedAt' in data ? !!data.archivedAt : null },
        });
      }
      const r = await tx.aiConversation.findUniqueOrThrow({ where: { id } });
      return { id: r.id, title: r.title, topic: r.topic, archivedAt: r.archivedAt, effort: r.effort };
    });
  }

  async deleteConversation(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const c = await this.ownConversation(tx, access, id);
      await tx.aiConversation.delete({ where: { id } });
      await audit(tx, access, { action: 'ai.conversation_deleted', entityType: 'AI_CONVERSATION', entityId: id, meta: { messages: c.messageCount } });
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------
  // Yanıt puanı
  // -------------------------------------------------------------------------

  /** Kişi kendi konuşmasındaki asistan yanıtını beğenir ya da beğenmez; aynı puan yeniden gelirse kaldırılır. */
  async rate(access: Access, messageId: string, rating: 1 | -1, note?: string) {
    return this.db.run(access, async (tx) => {
      const m = await tx.aiMessage.findUnique({ where: { id: messageId }, select: { id: true, role: true, rating: true, conversationId: true } });
      const conv = m && (await tx.aiConversation.findUnique({ where: { id: m.conversationId }, select: { membershipId: true } }));
      if (!m || !conv || conv.membershipId !== access.membershipId) throw new NotFoundException('Yanıt bulunamadı.');
      if (m.role !== 'ASSISTANT') throw new BadRequestException('Yalnız asistanın yanıtı puanlanabilir.');
      const clear = m.rating === rating && !note;
      await tx.aiMessage.update({
        where: { id: messageId },
        data: clear ? { rating: null, ratingNote: null, ratedAt: null } : { rating, ratingNote: note?.trim() || null, ratedAt: this.now() },
      });
      return { rating: clear ? null : rating };
    });
  }

  /** Yönetici özeti: son 30 günde beğenilen ve beğenilmeyen yanıtlar, model başına. */
  async ratingSummary(tx: Tx, now: Date) {
    const since = new Date(now.getTime() - 30 * DAY);
    const rows = await tx.aiMessage.groupBy({ by: ['model', 'rating'], where: { ratedAt: { gte: since }, rating: { not: null } }, _count: { _all: true } });
    let up = 0;
    let down = 0;
    const byModel = new Map<string, { model: string; up: number; down: number }>();
    for (const r of rows) {
      const key = r.model ?? 'Hazır soru';
      const cur = byModel.get(key) ?? { model: key, up: 0, down: 0 };
      if (r.rating === 1) {
        cur.up += r._count._all;
        up += r._count._all;
      } else {
        cur.down += r._count._all;
        down += r._count._all;
      }
      byModel.set(key, cur);
    }
    return { up, down, byModel: [...byModel.values()].sort((a, b) => b.up + b.down - (a.up + a.down)) };
  }

  // -------------------------------------------------------------------------
  // Soru-yanıt
  // -------------------------------------------------------------------------

  async ask(access: Access, dto: AskDto) {
    const settings = await this.assertAskable(access, dto);
    return this.saveReply(access, dto, settings, await this.answer(access, dto, settings));
  }

  /** Soru sorulabilir mi: ayar, hazır soru anahtarı ve konuşmanın sahibi. */
  async assertAskable(access: Access, dto: AskDto) {
    // Soru yanıttan sonra kaydedilir: kaydedilemeyecek metin sağlayıcıya gitmeden ve kredi ayrılmadan reddedilir.
    assertSaveable({ text: dto.text, model: dto.model, attachment: { name: dto.attachment?.name } });
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.assistantEnabled) throw featureOff('Asistan yapay zekâ ayarlarında kapalı.');
    if (dto.tool && !toolMeta(dto.tool)) throw new BadRequestException('Hazır soru bulunamadı.');
    if (dto.conversationId) await this.db.run(access, (tx) => this.ownConversation(tx, access, dto.conversationId!));
    return settings;
  }

  /**
   * Yanıtı hazırlar; konuşmaya yazmaz. `run`: arka plan işi. Okunan raporu ve
   * sağlayıcıya gidildiğini kaydeder; ayrılan kredi iş kaydıyla aynı işlemde yazılır.
   */
  async answer(access: Access, dto: AskDto, settings: AiSettingsValue, run?: RunHooks): Promise<Answered> {
    const began = performance.now();
    const now = this.now();
    const scope = conversationScope(access);
    const attachment = dto.attachment ? { name: dto.attachment.name, text: dto.attachment.text.slice(0, DOCUMENT_LIMIT) } : null;
    const matched = dto.tool ?? (await this.tools.match(access, dto.text));
    const why = !matched && !attachment ? await this.whyOfLast(access, dto, scope, now, run?.askedAt) : null;
    const toolKey = matched ?? (why && why.key);
    // k5-kapanis (78): tek kayıt aracının arama metni (fiş/belge numarası ya da cari adı).
    // Rapor araçları dönemi ve şube adını sorunun kendisinden okur.
    const toolInput = toolKey ? { q: toolQuery(toolKey, dto.text), text: dto.text, ...(why ? { answered: why.answered } : {}) } : {};
    const reads: ReportRead[] = [];

    const answered = (reply: Reply): Answered => ({ ...reply, scope, toolKey, reads, durationMs: Math.round(performance.now() - began) });
    // Hazır soru sağlayıcı istemez; yalnız sağlayıcı gerektiren yolda kendi anahtarı aranır.
    const own = toolKey && !attachment ? null : await this.ownKeys.route(access, 'ASSISTANT', dto.model);
    if (toolKey && !attachment) {
      // Kural tabanlı yanıt: sağlayıcı gerekmez, kredi harcamaz.
      await run?.reading(toolKey);
      const r = await this.tools.run(toolKey, access, now, { ...toolInput, reads });
      const suggestions = r.denied ? [] : suggestedQuestions(toolKey, (await this.tools.shownPresets(access)).presets, r.followUps);
      return answered({
        content: r.text, sources: r.sources, intent: toolKey, model: null, credits: 0,
        data: {
          ...(r.table ? { table: r.table } : {}), ...(suggestions.length ? { suggestions } : {}),
          grounding: r.denied ? 'none' : 'data', asOf: now.toISOString(),
          ...(r.answered ? { answered: r.answered } : {}),
        },
      });
    }
    if (!own && !this.provider.available) {
      const { presets } = await this.tools.shownPresets(access);
      return answered({ content: this.helpText(presets, !!attachment), sources: [], data: { suggestions: presets.slice(0, 6).map((t) => ({ key: t.key, question: questionText(t) })), grounding: 'none' }, intent: 'help', model: null, credits: 0 });
    }
    if (attachment && !settings.documentEnabled) throw featureOff('Belge okuma yapay zekâ ayarlarında kapalı.');
    if (!attachment && !settings.freeTextEnabled) throw featureOff('Serbest soru yapay zekâ ayarlarında kapalı. Hazır soruları kullanabilirsiniz.');
    const stored = dto.conversationId
      ? await this.db.run(access, (tx) => this.answeredMessages(tx, dto.conversationId!, run?.askedAt))
      : [];
    const last = stored[0];
    // Art arda yorumlar aynı rapora dayanır; dayanılan rapor da bugünkü yetkiyle verilmiş olmalı.
    const report = commentedReport(stored);
    const permitted = savedScope(last?.data) === scope && (!report || savedScope(report.data) === scope);
    // Kapsam değiştiyse aradaki yorumlar da modele gitmez; konuşmadaki son rapor aranır.
    const reportTool = report?.tool ?? (permitted ? null : stored.find((m) => analysisTool(dto.text, m.intent))?.intent);
    const previous = !toolKey && !attachment ? analysisTool(dto.text, reportTool) : null;
    // Yorum, önceki yanıtın saklanan tarihi ve şubesiyle yapılır; soru yeniden okunmaz.
    const basis = previous && permitted ? answeredScope(previous, report?.data, now) : null;
    // Kişi adı taşıyan rapor, ekli belgeyle birlikte sorulsa da modele gitmez.
    const selected = (toolKey && !toolMeta(toolKey)?.personal ? toolKey : null) ?? (basis && previous);
    // Günlük yanıt ve ciro ilk yanıtın anıyla kurulur; diğer raporların dönemi zaten saklıdır.
    if (selected) await run?.reading(selected);
    const context = selected ? await this.tools.run(selected, access, basis && (!('period' in basis.answered) || isRevenue(selected)) ? basis.at : now, { ...(basis ? { answered: basis.answered } : toolInput), reads }) : null;
    // Kapsam bilinmiyor ya da artık görülemiyorsa tahmin edilmez: kredi ayrılmadan yeni soru istenir.
    if (previous && (!context || context.denied)) return answered(this.askAgain((await this.tools.shownPresets(access)).presets, previous, !!savedScope(last?.data) && (!permitted || !!context?.denied)));
    const history = stored.slice(0, HISTORY).filter(m => savedScope(m.data) === scope).reverse();
    // Kendi anahtarıyla kredi ve kişi sınırı denetlenmez; ücreti sağlayıcı alır.
    // İlk model hata verirse sıradaki dener: kendi anahtarında ana model, platformda hesabın sırası.
    const tries: { route: OwnKeyRoute | null; model: AiModel }[] = own ? [own, ...(own.spare ? [own.spare] : [])].map((route) => ({ route, model: route.client.models()[0]! })) : this.modelsToTry(dto.model, settings, 'ASSISTANT').map((model) => ({ route: null, model }));
    // u-ai: kaynaklar numaralanır; model dayandığı yeri [K1] biçiminde gösterir.
    const usable = context && !context.denied ? context : null;
    // Hazır soruyla eşleşmeyen soru: model önce soranın açabildiği raporlardan okunacakları seçer.
    const offered = !toolKey && !attachment && !previous ? choosable((await this.tools.shownPresets(access)).presets) : [];
    const picking = offered.length ? choiceRequest(offered, dto.text, history.filter((m) => m.role === 'USER').slice(-2).map((m) => m.content)) : null;
    let reports: ToolResult[] | null = null;
    let unread: SkippedReport[] = [];
    const sourced = () => numberSources([...(usable ? usable.sources : []), ...uniqueSources(reports ?? []), ...(attachment ? [{ label: `Eklenen belge: ${attachment.name}`, path: '' }] : [])]);
    let numbered = sourced();
    const system = (effort: Effort) => systemPrompt(currentLanguage()) + EFFORT[effort].hint + (picking ? (reports?.length ? REPORTS_HINT : NO_REPORT_HINT) + (unread.length ? SKIPPED_HINT : '') : '') + (numbered.list.length ? CITATION_HINT : '');
    const contextOf = () => {
      const read = reports?.length ? { raporlar: reports.map(reportContext) } : usable ? { tool: usable.tool, text: usable.text, table: usable.table ?? null, data: basis ? null : usable.data ?? null, ...(basis ? { tarih: datedNote(basis.at) } : {}) } : {};
      return usable || numbered.list.length || reports?.length || unread.length ? { ...read, ...(unread.length ? { okunmayanlar: unread } : {}), kaynaklar: numbered.list } : null;
    };
    const input = {
      messages: [...history.map((m) => ({ role: m.role === 'USER' ? ('user' as const) : ('assistant' as const), content: m.content })), { role: 'user' as const, content: dto.text }],
      document: attachment,
      context: contextOf(),
    };
    // Platform yolunda kredi sağlayıcıya gitmeden ayrılır; hata ve zaman aşımında geri bırakılır.
    const feature: AiFeatureKey = attachment ? 'DOCUMENT' : 'ASSISTANT';
    const chars = system('high').length + input.messages.reduce((a, m) => a + m.content.length, 0) + (attachment?.text.length ?? 0) + (input.context ? Math.min(60_000, JSON.stringify(input.context).length) : 0)
      + (picking ? JSON.stringify(picking).length + REPORTS_HINT.length + SKIPPED_HINT.length + MAX_REPORTS * REPORT_CHARS + SKIPPED_CHARS : 0);
    const { model, hold, out, effort } = await tryInOrder(tries, async ({ route, model }) => {
      // Seçilen derinlik modelde yoksa en yakını kullanılır; yanıtta kullanılan yazar.
      const effort = chosenEffort(model, !!route, dto.effort ?? (route ? route.effort : rowFor(settings, 'ASSISTANT', model.key).effort) ?? 'medium');
      const ask = { ...input, system: system(effort), maxOutputTokens: EFFORT[effort].maxOutputTokens, effort, model: model.key };
      // Seçim kısa bir iştir; modelin en az düşünen hâli yeter.
      const pick = picking && { ...picking, effort: chosenEffort(model, !!route, 'off'), model: model.key };
      const complete = async (call: (i: AiCompletionInput) => Promise<AiCompletion>): Promise<AiCompletion> => {
        if (!pick || reports) return call({ ...ask, system: system(effort), context: contextOf() });
        const picked = await call(pick);
        const chosen = chosenReports(picked.text, offered, { question: dto.text, earlier: picking.context.oncekiSorular ?? [], names: await this.tools.unitNames(access) });
        const read = await this.readReports(access, chosen.read, now, reads);
        reports = read.reports;
        unread = [...read.unread, ...chosen.skipped].slice(0, MAX_REPORTS);
        numbered = sourced();
        const out = await call({ ...ask, system: system(effort), context: contextOf() });
        return { ...out, inputUnits: out.inputUnits + picked.inputUnits, outputUnits: out.outputUnits + picked.outputUnits };
      };
      if (route) {
        await run?.thinking(null);
        let started = false;
        const out = await complete(async (i) => {
          const done = await this.ownKeys.run(access, route, () => route.client.complete(i), started);
          started = true;
          return done;
        });
        return { model, effort, hold: null, out };
      }
      // Sağlayıcıya giden sınır düşünme payını da içerir; ayrılan kredi aynı sınırla hesaplanır.
      const most = (i: { model: string; maxOutputTokens: number; effort: Effort }) => (isOwnKeyProvider(model.provider) ? cap(model.provider, i) : i.maxOutputTokens);
      const outputMax = most(ask) + (pick && !reports ? most(pick) : 0);
      const hold = await this.reserve(access, settings, feature, model, chars, outputMax, run);
      try {
        return { model, effort, hold, out: await complete((i) => this.provider.complete(i)) };
      } catch (e) {
        await this.release(access, hold.holdId);
        throw e;
      }
    });
    const credits = hold ? completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier) : 0;
    const cited = applyCitations(out.text, numbered.sources);
    return answered({
      content: cited.text,
      sources: cited.sources,
      data: {
        grounding: groundingOf(!!usable || !!(reports as ToolResult[] | null)?.length, !!attachment), asOf: now.toISOString(),
        ...((reports as ToolResult[] | null)?.length ? { read: (reports as unknown as ToolResult[]).map((r) => r.tool) } : {}),
        // Sonraki yorum aynı rapora dönebilsin: aracı, anı ve çözülmüş kapsamı yorumla da saklanır.
        ...(basis && previous ? { basis: { tool: previous, at: basis.at.toISOString() } satisfies Basis, answered: basis.answered } : {}),
      },
      intent: attachment ? 'document' : 'free',
      model: model.key,
      credits,
      holdId: hold?.holdId,
      // Birim saymayan sağlayıcıda sıfır değil, bilinmiyor yazılır.
      detail: { provider: model.provider, inputTokens: out.inputUnits || null, outputTokens: out.outputUnits || null, effort },
    });
  }

  /** Seçilen raporlar soranın kendi yetkisiyle okunur; okunamayan raporun yalnız gerekçesi kalır. */
  private async readReports(access: Access, chosen: ReportChoice[], now: Date, reads: ReportRead[]) {
    const reports: ToolResult[] = [];
    const unread: SkippedReport[] = [];
    for (const { key, text } of chosen) {
      const r = await this.tools.run(key, access, now, { text, reads });
      if (r.denied) unread.push(skipped(key, text, r.text));
      else reports.push(r);
    }
    return { reports, unread };
  }

  /** "Neden düştü?" gibi kısa soru son ciro ya da kâr yanıtını soruyorsa aracı, dönemi ve şubesi; değilse boş. */
  private async whyOfLast(access: Access, dto: AskDto, scope: string, now: Date, before?: Date) {
    if (!dto.conversationId || !asksWhy(reportText(dto.text))) return null;
    const stored = await this.db.run(access, (tx) => this.answeredMessages(tx, dto.conversationId!, before));
    // Araya yorum girdiyse kısa soru yorumun devamıdır; modele gider.
    const last = stored.find((m) => m.role === 'ASSISTANT');
    const key = !last?.intent ? null : isRevenue(last.intent) ? WHY : last.intent === 'net_profit' ? PROFIT_WHY : null;
    if (!last?.intent || !key || savedScope(last.data) !== scope) return null;
    const answered = answeredScope(last.intent, last.data, now)?.answered;
    if (!answered || !('period' in answered)) return null;
    // Bugünün giderleri tamam değildir; kâr farkı bitmemiş tek günle aranmaz.
    if (key === PROFIT_WHY && answered.period.running && answered.period.from === answered.period.to) return null;
    return { key, answered };
  }

  /** Yanıtlanmış iletiler, yeniden eskiye. Yanıtı hazırlanan ya da alınamayan soru geçmişe girmez. */
  private async answeredMessages(tx: Tx, conversationId: string, before?: Date) {
    const runs = await tx.aiRun.findMany({ where: { conversationId }, select: { questionId: true, answerId: true } });
    const done = new Set(runs.filter((r) => r.answerId).map((r) => r.questionId));
    const open = [...new Set(runs.map((r) => r.questionId))].filter((id) => !done.has(id));
    return tx.aiMessage.findMany({
      where: { conversationId, ...(open.length ? { id: { notIn: open } } : {}), ...(before ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.max(HISTORY, 60),
    });
  }

  /** Yorumlanacak yanıtın kapsamı yoksa ya da görülemiyorsa verilen ücretsiz yanıt. */
  private askAgain(presets: ToolMeta[], key: string, changed: boolean): Reply {
    const same = presets.filter((t) => t.key === key).map((t) => ({ key: t.key, question: questionText(t) }));
    const suggestions = [...same, ...suggestedQuestions(key, presets)].slice(0, 3);
    return {
      content: changed
        ? t(currentLanguage(), 'Erişim kapsamınız değişti ya da önceki yanıtın şubeleri artık aynı değil; o yanıtı yorumlayamıyorum. Sorunuzu yeniden sorun, ardından yorumlamamı isteyin; başka bir konu için yeni sohbet açın. Kredi harcanmadı.')
        : t(currentLanguage(), 'Önceki yanıtın hangi tarih ve şube için olduğu artık bilinmiyor; tahmin ederek yorum yapmayayım. Sorunuzu tarihiyle yeniden sorun, ardından yorumlamamı isteyin; başka bir konu için yeni sohbet açın. Kredi harcanmadı.'),
      sources: [], intent: key, model: null, credits: 0,
      data: { ...(suggestions.length ? { suggestions } : {}), grounding: 'none' },
    };
  }

  private saveReply(access: Access, dto: AskDto, settings: AiSettingsValue, reply: Answered) {
    const { scope } = reply;
    return this.db.run(access, async (tx) => {
      if (reply.holdId) await walletLock(tx, access.accountId);
      const now = this.now();
      await this.purgeOld(tx, now);
      const conv = dto.conversationId
        ? await tx.aiConversation.findUniqueOrThrow({ where: { id: dto.conversationId } })
        : await tx.aiConversation.create({
            data: { accountId: access.accountId, membershipId: access.membershipId, title: titleOf(dto.text), topic: topicOf(dto.text, reply.toolKey), lastMessageAt: now },
          });
      const userMsg = await tx.aiMessage.create({
        data: { accountId: access.accountId, conversationId: conv.id, role: 'USER', content: dto.text, data: { scope, ...(await this.editedFrom(tx, conv.id, dto)) }, attachmentName: dto.attachment?.name ?? null, createdAt: now },
      });
      const { answer, spent } = await this.writeAnswer(tx, access, conv.id, userMsg.id, reply, new Date(now.getTime() + 1));
      await tx.aiConversation.update({
        where: { id: conv.id },
        // Arşivdeki konuşmaya yeni soru gelirse arşivden çıkar.
        data: { messageCount: { increment: 2 }, creditsUsed: { increment: spent }, lastMessageAt: now, archivedAt: null, ...(reply.model ? { model: reply.model, effort: dto.effort ?? 'medium' } : {}) },
      });
      const balance = await balanceOf(tx, now, settings.warnPercent);
      return { conversation: { id: conv.id, title: conv.title, topic: conv.topic }, messages: [messageView(userMsg), messageView(answer)], credits: spent, balance };
    });
  }

  /** Yanıtı konuşmaya yazar ve ayrılan krediyi kapatır; aynı ayırma ikinci kez düşülmez. */
  async writeAnswer(tx: Tx, access: Access, conversationId: string, questionId: string, reply: Answered, at: Date, id?: string) {
    const now = this.now();
    let spent = 0;
    if (reply.holdId) {
      spent = await settleCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        holdId: reply.holdId,
        credits: reply.credits,
        feature: reply.intent === 'document' ? 'DOCUMENT' : 'ASSISTANT',
        conversationId,
        model: reply.model ?? '',
        now,
        capped: reply.capped,
      });
    }
    const answer = await tx.aiMessage.create({
      data: {
        ...(id ? { id } : {}),
        accountId: access.accountId,
        conversationId,
        role: 'ASSISTANT',
        content: cleanAnswer(reply.content),
        sources: reply.sources as unknown as Prisma.InputJsonValue,
        data: { ...(reply.data as Prisma.InputJsonObject), reports: reply.reads as unknown as Prisma.InputJsonArray, questionId, scope: reply.scope },
        intent: reply.intent,
        model: reply.model,
        credits: spent,
        ...reply.detail,
        durationMs: reply.durationMs,
        createdAt: at,
      },
    });
    if (spent > 0) await warnIfLow(tx, access.accountId, now, this.notifications);
    return { answer, spent };
  }

  /** Düzenlenen soru aynı sohbette ve metni farklıysa saklanır; değilse etiketsiz yeni sorudur. */
  private async editedFrom(tx: Tx, conversationId: string, dto: AskDto) {
    if (!dto.editedFrom) return {};
    const old = await tx.aiMessage.findFirst({ where: { id: dto.editedFrom, conversationId, role: 'USER' }, select: { content: true } });
    return old && old.content !== dto.text ? { editedFrom: dto.editedFrom } : {};
  }

  /** Arka planda yanıtlanacak soruyu hemen konuşmaya yazar; konuşma yoksa açar. */
  async writeQuestion(tx: Tx, access: Access, dto: AskDto, toolKey: string | null, file?: { name: string; type: string; count: number }) {
    const now = this.now();
    await this.purgeOld(tx, now);
    const conv = dto.conversationId
      ? await this.ownConversation(tx, access, dto.conversationId)
      : await tx.aiConversation.create({
          data: { accountId: access.accountId, membershipId: access.membershipId, title: titleOf(dto.text), topic: topicOf(dto.text, toolKey), lastMessageAt: now },
        });
    const at = dto.conversationId ? after(conv.lastMessageAt, now) : now;
    const question = await tx.aiMessage.create({
      data: { accountId: access.accountId, conversationId: conv.id, role: 'USER', content: dto.text, data: { scope: conversationScope(access), ...(await this.editedFrom(tx, conv.id, dto)), ...(file ? { fileType: file.type, ...(file.count > 1 ? { fileCount: file.count } : {}) } : {}) }, attachmentName: file?.name ?? dto.attachment?.name ?? null, createdAt: at },
    });
    await tx.aiConversation.update({
      where: { id: conv.id },
      data: { messageCount: { increment: 1 }, lastMessageAt: at, archivedAt: null, ...(dto.effort ? { effort: dto.effort } : {}) },
    });
    return { conversationId: conv.id, question };
  }

  /** Arka planda hazırlanan yanıtı yazar. Konuşma satırı önce kilitlenir (silme ile aynı sıra). */
  async writeRunAnswer(tx: Tx, access: Access, conversationId: string, questionId: string, reply: Answered, id: string) {
    const conv = await tx.aiConversation.findUniqueOrThrow({ where: { id: conversationId } });
    const at = after(conv.lastMessageAt, this.now());
    const { spent } = await this.writeAnswer(tx, access, conversationId, questionId, reply, at, id);
    await tx.aiConversation.update({
      where: { id: conversationId },
      data: { messageCount: { increment: 1 }, unreadCount: { increment: 1 }, creditsUsed: { increment: spent }, lastMessageAt: at, ...(reply.model ? { model: reply.model } : {}) },
    });
    return spent;
  }

  /** s-ai: konuşmanın sahibi mi (yoksa 404). */
  async assertOwnConversation(access: Access, id: string) {
    await this.db.run(access, (tx) => this.ownConversation(tx, access, id));
  }

  /**
   * s-ai: sağlayıcıya gitmeden oluşan bir soru-yanıt çiftini (ör. faturadan
   * taslak) konuşmaya yazar. Kredi burada düşmez; okuma kredisi okuyucuda
   * (ya da kendi anahtarda sağlayıcıda) harcanır.
   */
  async appendExchange(
    access: Access,
    e: { conversationId?: string | null; userText: string; attachmentName: string | null; answer: string; sources: { label: string; path: string }[]; intent: string; topic: string },
  ) {
    return this.db.run(access, async (tx) => {
      const now = this.now();
      const scope = conversationScope(access);
      const conv = e.conversationId
        ? await this.ownConversation(tx, access, e.conversationId)
        : await tx.aiConversation.create({ data: { accountId: access.accountId, membershipId: access.membershipId, title: titleOf(e.userText), topic: e.topic, lastMessageAt: now } });
      const userMsg = await tx.aiMessage.create({
        data: { accountId: access.accountId, conversationId: conv.id, role: 'USER', content: e.userText, data: { scope }, attachmentName: e.attachmentName, createdAt: now },
      });
      const answer = await tx.aiMessage.create({
        data: {
          accountId: access.accountId,
          conversationId: conv.id,
          role: 'ASSISTANT',
          content: e.answer,
          sources: e.sources as unknown as Prisma.InputJsonValue,
          data: { scope },
          intent: e.intent,
          model: null,
          credits: 0,
          createdAt: new Date(now.getTime() + 1),
        },
      });
      await tx.aiConversation.update({ where: { id: conv.id }, data: { messageCount: { increment: 2 }, lastMessageAt: now, archivedAt: null } });
      return { conversation: { id: conv.id, title: conv.title, topic: conv.topic }, messages: [messageView(userMsg), messageView(answer)] };
    });
  }

  private helpText(shown: ToolMeta[], document: boolean): string {
    const presets = shown.slice(0, 6).map((t) => `• ${questionText(t)}`);
    const head = document
      ? t(currentLanguage(), 'Belge okumak için bir yapay zekâ sağlayıcısı tanımlı olmalı; şu an tanımlı değil.')
      : t(currentLanguage(), 'Bu soruyu hazır sorularla eşleştiremedim. Serbest soru için bir yapay zekâ sağlayıcısı tanımlı olmalı; şu an tanımlı değil.');
    return presets.length ? `${head} ${t(currentLanguage(), 'Şunları sorabilirsiniz:')}\n${presets.join('\n')}` : `${head} ${t(currentLanguage(), 'Yetkinizde yanıtlayabileceğim hazır soru yok.')}`;
  }

  // -------------------------------------------------------------------------
  // Kullanım geçmişi
  // -------------------------------------------------------------------------

  private async usageRows(tx: Tx, access: Access, q: UsageQueryDto, now: Date) {
    const settings = await loadAiSettings(tx, access.accountId);
    await this.credit(tx, access.accountId, settings, now);
    const today = dayIn(now, 'Europe/Istanbul');
    const from = q.from ?? `${today.slice(0, 7)}-01`;
    const to = q.to ?? today;
    if (from > to) throw new BadRequestException('Başlangıç tarihi bitişten sonra olamaz.');
    // Kalan bakiye her hareketten sonra hesaplanır: bütün defter sırayla okunur.
    const all = await tx.aiCreditEntry.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    let running = 0;
    const withBalance = all.map((e) => {
      running += e.amount;
      return { ...e, balanceAfter: Math.max(0, running) };
    });
    const fromAt = new Date(`${from}T00:00:00+03:00`);
    const toAt = new Date(new Date(`${to}T00:00:00+03:00`).getTime() + DAY);
    const rows = withBalance
      .filter((e) => e.createdAt >= fromAt && e.createdAt < toAt)
      .filter((e) => (!q.kind || e.kind === q.kind) && (!q.feature || e.feature === q.feature) && (!q.membershipId || e.membershipId === q.membershipId))
      .reverse();
    const memberIds = [...new Set(withBalance.map((e) => e.membershipId).filter((x): x is string => !!x))];
    const members = memberIds.length ? await tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
    const name = new Map(members.map((m) => [m.id, m.user.fullName]));
    const own = await tx.aiConversation.findMany({ where: { membershipId: access.membershipId }, select: { id: true, title: true } });
    const titles = new Map(own.map((c) => [c.id, c.title]));
    const items = rows.map((e) => ({
      id: e.id,
      createdAt: e.createdAt,
      kind: e.kind,
      kindLabel: labelText(KIND_LABEL[e.kind]),
      feature: e.feature,
      featureLabel: e.feature ? FEATURE_LABEL[e.feature] : null,
      membershipId: e.membershipId,
      // Başkasının sohbeti ne kimliğiyle ne başlığıyla görünür; silinen sohbet null olur.
      conversationId: e.conversationId && titles.has(e.conversationId) ? e.conversationId : null,
      conversationTitle: (e.conversationId && titles.get(e.conversationId)) || null,
      personName: e.membershipId ? (name.get(e.membershipId) ?? 'Ayrılan kişi') : null,
      model: e.model,
      amount: e.amount,
      balanceAfter: e.balanceAfter,
      note: e.note,
    }));
    const usage = items.filter((i) => i.kind === 'USAGE');
    const byPerson = new Map<string, { membershipId: string; personName: string; credits: number; count: number }>();
    for (const u of usage) {
      const k = u.membershipId ?? '-';
      const cur = byPerson.get(k) ?? { membershipId: k, personName: u.personName ?? '-', credits: 0, count: 0 };
      cur.credits += -u.amount;
      cur.count += 1;
      byPerson.set(k, cur);
    }
    const byFeature = new Map<string, { feature: string; label: string; credits: number; count: number }>();
    for (const u of usage) {
      const k = u.feature ?? 'ASSISTANT';
      const cur = byFeature.get(k) ?? { feature: k, label: labelText(FEATURE_LABEL[k as AiFeatureKey]), credits: 0, count: 0 };
      cur.credits += -u.amount;
      cur.count += 1;
      byFeature.set(k, cur);
    }
    return {
      from,
      to,
      items,
      totals: {
        used: usage.reduce((a, u) => a - u.amount, 0),
        granted: items.filter((i) => i.kind === 'MONTHLY_GRANT' || i.kind === 'PURCHASE').reduce((a, i) => a + i.amount, 0),
        expired: items.filter((i) => i.kind === 'EXPIRY').reduce((a, i) => a - i.amount, 0),
        count: items.length,
      },
      byPerson: [...byPerson.values()].sort((a, b) => b.credits - a.credits),
      byFeature: [...byFeature.values()].sort((a, b) => b.credits - a.credits),
      people: members.map((m) => ({ id: m.id, name: m.user.fullName })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    };
  }

  async usage(access: Access, q: UsageQueryDto) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const r = await this.usageRows(tx, access, q, now);
      return { ...r, items: r.items.slice(0, 1000), truncated: r.items.length > 1000 };
    });
  }

  async usageExport(access: Access, q: UsageQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    const now = this.now();
    const { r, zone } = await this.db.run(access, async (tx) => ({ r: await this.usageRows(tx, access, q, now), zone: await accountZone(tx) }));
    type R = (typeof r.items)[number];
    const columns: CsvColumn<R>[] = [
      { header: t(lang, 'Tarih'), value: (i) => localStamp(i.createdAt, zone, true) },
      { header: t(lang, 'Hareket'), value: (i) => i.kindLabel },
      { header: t(lang, 'Özellik'), value: (i) => i.featureLabel ?? '' },
      { header: t(lang, 'Kullanan'), value: (i) => i.personName ?? '' },
      { header: t(lang, 'Model'), value: (i) => i.model ?? '' },
      { header: t(lang, 'Kredi'), value: (i) => i.amount },
      { header: t(lang, 'Kalan'), value: (i) => i.balanceAfter },
      { header: t(lang, 'Ayrıntı'), value: (i) => i.note ?? '' },
    ];
    return exportFile(`yapay-zeka-kredi-${r.from}_${r.to}`, t(lang, 'Kredi hareketleri'), q.format, columns, r.items, { from: r.from, to: r.to });
  }

  // -------------------------------------------------------------------------
  // Vardiya önerisi açıklaması
  // -------------------------------------------------------------------------

  async assertAssistantOn(access: Access) {
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.assistantEnabled) throw featureOff('Asistan yapay zekâ ayarlarında kapalı.');
  }

  async assertCommentable(access: Access) {
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.assistantEnabled || !settings.freeTextEnabled) throw featureOff('Asistan yapay zekâ ayarlarında kapalı.');
  }

  /** Hazır veriye tek yorum; konuşmaya yazılmaz. */
  async comment(access: Access, input: { system: string; question: string; context: unknown; model?: string }) {
    const { result, credits } = await this.spendFor(access, 'ASSISTANT', async (model, provider) => {
      const out = await provider.complete({ model: model.key, system: input.system, messages: [{ role: 'user', content: input.question }], context: input.context });
      return { result: { text: out.text, model: model.key }, inputUnits: out.inputUnits, outputUnits: out.outputUnits };
    }, { model: input.model, chars: input.system.length + JSON.stringify(input.context).length });
    return { ...result, credits };
  }

  /** "Neden bu öneri": kural tabanlı önerinin yapay zekâyla açıklaması (kredi harcar). */
  async shiftExplain(access: Access, dto: ShiftExplainDto) {
    if (!access.has('SHIFT_MANAGE')) throw new ForbiddenException('Vardiya yönetimi yetkiniz yok.');
    const preview = await this.suggest.preview(access, { branchId: dto.branchId, weekStart: dto.weekStart });
    const { result, credits } = await this.spendFor(access, 'SHIFT_EXPLAIN', async (model, provider, effort) => {
      const out = await provider.complete({
        model: model.key,
        ...(effort ? { effort } : {}),
        system: `${SYSTEM_PROMPT} Kural tabanlı bir vardiya önerisini yöneticiye 3-5 cümleyle açıkla; öneriyi değiştirme. Yanıtı ${LANGUAGE_NAME[currentLanguage()]} yaz.`,
        messages: [{ role: 'user', content: 'Bu haftanın vardiya önerisini açıklar mısın?' }],
        context: {
          summary: preview.summary,
          items: preview.items.slice(0, 60).map((i) => ({ kisi: i.personName, gun: i.day, saat: `${i.start}–${i.end}`, neden: i.reasons })),
          kapanmayanAciklar: preview.uncovered,
          kisiler: preview.people,
        },
      });
      return { result: out.text, inputUnits: out.inputUnits, outputUnits: out.outputUnits };
    }, { model: dto.model });
    return { text: result, summary: preview.summary, credits };
  }
}

/** İletiler yazılış sırasıyla dizilir: sonraki ileti öncekiyle aynı ana düşmez. */
const after = (last: Date, now: Date) => new Date(Math.max(now.getTime(), last.getTime() + 2));

function titleOf(text: string): string {
  // Kod noktasıyla sayılır: emoji ortadan bölünmez.
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > 60 ? `${chars.slice(0, 57).join('')}...` : chars.join('');
}

export type StoredMessage = { id: string; role: string; content: string; sources: unknown; data: unknown; intent: string | null; model: string | null; credits: number; attachmentName: string | null; createdAt: Date; rating?: number | null; provider: string | null; inputTokens: number | null; outputTokens: number | null; effort: string | null; durationMs: number | null };

export function messageView(m: StoredMessage, tries: ReturnType<typeof triesOf> = null, runId: string | null = null) {
  const answer = m.role === 'ASSISTANT';
  return {
    id: m.id,
    rating: m.rating ?? null,
    role: m.role,
    content: m.content,
    sources: (m.sources ?? []) as AnswerSource[],
    table: (m.data as { table?: unknown } | null)?.table ?? null,
    suggestions: (m.data as { suggestions?: unknown } | null)?.suggestions ?? null,
    /** u-ai: yanıtın dayanağı ve verinin okunduğu an (eski kayıtlarda yok). */
    grounding: ((m.data as { grounding?: string } | null)?.grounding ?? null) as Grounding | null,
    asOf: (m.data as { asOf?: string } | null)?.asOf ?? null,
    /** Okunan raporlar, okunma sırasıyla; eski kayıtlarda null. */
    reports: ((m.data as { reports?: ReportRead[] } | null)?.reports ?? null) as ReportRead[] | null,
    intent: m.intent,
    model: m.model,
    credits: m.credits,
    /** Yanıtın ayrıntısı; eski kayıtlarda ve kişinin sorusunda null. */
    provider: m.provider,
    inputTokens: m.inputTokens,
    outputTokens: m.outputTokens,
    effort: m.effort,
    durationMs: m.durationMs,
    /** Aynı soru kaç kez denendi ve bütün denemelerde kaç kredi harcandı; kişinin sorusunda null. */
    attempts: answer ? (tries?.attempts ?? 1) : null,
    totalCredits: answer ? (tries?.totalCredits ?? m.credits) : null,
    attachmentName: m.attachmentName,
    /** Fotoğraf ya da PDF ile sorulan sorunun dosya türü; metin belgesinde ve eski kayıtlarda null. */
    fileType: (m.data as { fileType?: string } | null)?.fileType ?? null,
    /** Bir soruya birden çok dosya eklendiyse sayısı. */
    ...((m.data as { fileCount?: number } | null)?.fileCount ? { fileCount: (m.data as { fileCount: number }).fileCount } : {}),
    /** Yanıt uzunluk sınırında kesildi. */
    truncated: (m.data as { truncated?: boolean } | null)?.truncated ?? false,
    /** Yanıtın sorusu; eski kayıtlarda ve kişinin sorusunda null. */
    questionId: (m.data as { questionId?: string } | null)?.questionId ?? null,
    /** Bu sorunun düzenlenmeden önceki hâli (sohbette durur); düzenlenmediyse ve yanıtta null. */
    editedFrom: (m.data as { editedFrom?: string } | null)?.editedFrom ?? null,
    /** Yanıtı hazırlayan iş: yeniden deneme bununla istenir. Ekranın beklediği yanıtta, eski kayıtta ve soruda null. */
    runId,
    createdAt: m.createdAt,
  };
}

/** k4-sadakat (78): kayıtlı yanıtı yeniden açarken izni kalkan kaydın bağlantısı söndürülür (im etiket olarak kalır). */
function withOpenableSources<T extends { sources: AnswerSource[] }>(access: Access, m: T): T {
  return { ...m, sources: m.sources.map((s) => (s.kind && s.path && !canOpenRecord(access, { kind: s.kind as RecordKind }) ? { ...s, path: '' } : s)) };
}

export const ALL_TOOL_KEYS = TOOL_CATALOG.map((t) => t.key);
