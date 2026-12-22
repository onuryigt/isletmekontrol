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
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { PrismaService, Tx } from '../db/prisma.service';
import { warnIfLow } from './credit-alert';
import { NotificationsService } from '../notifications/notifications.service';
import { CsvColumn } from '../reports/csv';
import { exportFile, ExportFile } from '../stock/stock-products.service';
import { dayIn } from '../workforce/dates';
import { ShiftSuggestService } from '../workforce/shift-suggest.service';
import { AiFeatureKey, balanceOf, ensureMonthlyGrant, estimateUnits, FEATURE_LABEL, KIND_LABEL, memberUsage, releaseCall, reserveCall, settleCall, walletLock } from './ai-ledger';
import { fileQuestionLimits, offReason, OffReason } from './file-question';
import { AskDto, ConversationQueryDto, ShiftExplainDto, UpdateAiSettingsDto, UpdateConversationDto, UsageQueryDto } from './ai.dto';
import { analysisTool, answeredScope, type Basis, commentedReport, conversationScope, savedScope } from './conversation-scope';
import { isRevenue } from './report-questions';
import { rangeText } from './period';
import { TOPIC_LABEL, TOPICS, topicOf } from './topics';
import { CATEGORY_LABEL, greetingFor, suggestedQuestions, TOOL_CATALOG, toolMeta, toolQuery } from './catalog';
import { AnswerSource, applyCitations, CITATION_HINT, Grounding, groundingOf, numberSources } from './citations';
import { canOpenRecord, RecordKind } from './record-links';
import { completionCredits } from './credits';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, AiModel, AiProvider } from './provider';
import { AiToolsService, ToolResult } from './tools';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { type Lang, requestLanguage } from '../i18n/language';
import { currentRequestMeta } from '../db/request-context';
import { effectiveAccountState } from '../billing/account-state';

/** Konuşmaların saklanma süresi (gün). */
export const CONVERSATION_RETENTION_DAYS = 90;
/** Sağlayıcıya giden belge metninin üst sınırı (karakter). */
const DOCUMENT_LIMIT = 100_000;
/** Sağlayıcıya giden konuşma geçmişi (mesaj). */
const HISTORY = 10;
interface Reply { content: string; sources: ToolResult['sources']; data: unknown; intent: string; model: string | null; credits: number; holdId?: string }
/** Metindeki "bugün" ve "geçen ay" sözlerinin hangi güne göre yazıldığı. */
const datedNote = (at: Date) => {
  const day = dayIn(at, 'Europe/Istanbul');
  return `Yorumlanan yanıt ${rangeText({ from: day, to: day })} tarihinde verildi; "bugün" ve "geçen ay" gibi sözler o güne göredir.`;
};
const DAY = 86_400_000;

export const SYSTEM_PROMPT =
  'Sen bir işletme yönetim panelinin Türkçe asistanısın. Yalnızca sana verilen veriye ve belgeye dayanarak kısa, açık yanıt ver. ' +
  'Bilmediğin bir şeyi uydurma; veri yoksa bunu söyle. Kişiler hakkında tahminde bulunma, cinsiyet varsayma. Hiçbir işlem yapamazsın, yalnızca okursun.';

/** Çaba seçimi: yanıt uzunluğu sınırı ve yönerge. Sağlayıcıya özel parametre gönderilmez. */
export const EFFORT = {
  low: { maxOutputTokens: 600, hint: ' Çok kısa yanıt ver: en çok üç cümle ya da kısa bir liste.' },
  medium: { maxOutputTokens: 2048, hint: '' },
  high: { maxOutputTokens: 4096, hint: ' Ayrıntılı yanıt ver: hesabı adım adım göster, varsayımlarını ve sınırlarını belirt.' },
} as const;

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

export const DEFAULT_AI_SETTINGS = {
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

/** Dosyaya soru neden kapalı: ekranda ve 403 yanıtında gösterilen metin. */
export const FILE_QUESTION_OFF: Record<OffReason, string> = {
  SUPPORT_VIEW: tmsg('Destek görüntülemesinde dosyaya soru sorulamaz.'),
  ACCOUNT_READ_ONLY: tmsg('Hesap salt okunur; dosyaya soru sorulamaz.'),
  ASSISTANT_OFF: tmsg('Asistan yapay zekâ ayarlarında kapalı.'),
  DOCUMENT_OFF: tmsg('Belge okuma yapay zekâ ayarlarında kapalı.'),
  OWN_KEY: tmsg('Kendi yapay zekâ anahtarınız etkinken dosyaya soru sorulamaz; bu özellik yalnız yapay zekâ kredisiyle çalışır.'),
  NO_PROVIDER: tmsg('Yapay zekâ sağlayıcısı tanımlı değil.'),
};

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

  // -------------------------------------------------------------------------
  // Kredi
  // -------------------------------------------------------------------------

  private async credit(tx: Tx, accountId: string, settings: AiSettingsValue, now: Date) {
    // Destek görüntülemesinin işlemi salt okunurdur; ayın kredisi orada yazılamaz.
    if (!currentRequestMeta().readOnly) await ensureMonthlyGrant(tx, accountId, this.pricing.aiMonthlyCredits, now);
    return balanceOf(tx, now, settings.warnPercent);
  }

  /** Kredi harcayacak bir işten önce: bakiye ve kişi sınırı. */
  private async assertCanSpend(tx: Tx, access: Access, settings: AiSettingsValue, now: Date) {
    const bal = await this.credit(tx, access.accountId, settings, now);
    if (bal.exhausted) {
      throw new HttpException(
        { statusCode: HttpStatus.PAYMENT_REQUIRED, code: 'AI_CREDITS_EXHAUSTED', message: 'Bu ayın yapay zekâ kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder; kredi ay başında yenilenir.' },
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
  private async reserve(access: Access, settings: AiSettingsValue, feature: AiFeatureKey, model: AiModel, chars: number, maxOutput: number) {
    const est = estimateUnits(chars, maxOutput);
    return this.db.run(access, async (tx) => {
      const now = this.now();
      await this.assertCanSpend(tx, access, settings, now);
      return reserveCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        credits: completionCredits(est.input, est.output, model.creditMultiplier),
        feature,
        model: model.key,
        now,
        perUserMonthlyLimit: settings.perUserMonthlyLimit,
      });
    });
  }

  /** Sağlayıcı hata verdi ya da zaman aşımına uğradı: ayrılan kredi geri bırakılır. */
  private async release(access: Access, holdId: string) {
    await this.db.run(access, (tx) => releaseCall(tx, access.accountId, holdId, this.now())).catch(() => undefined);
  }

  /**
   * Fatura okuma bu hesapta kullanılabilir mi (55. aşamanın okuyucu durumu
   * için). Kredi bitmişse de kapalı sayılır; neden metni ekranda gösterilir.
   */
  async invoiceReadStatus(access: Access): Promise<{ enabled: boolean; reason: string | null }> {
    if (!access.moduleEnabled('AI')) return { enabled: false, reason: 'Belgeden okuma için Yapay zekâ asistanı modülü açık olmalı.' };
    const own = await this.ownKeys.activeInfo(access);
    if (!own && !this.provider.available) return { enabled: false, reason: 'Yapay zekâ sağlayıcısı tanımlı değil.' };
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      if (!settings.invoiceReadEnabled) return { enabled: false, reason: 'Fatura okuma yapay zekâ ayarlarında kapalı.' };
      // Kendi anahtarıyla kredi gerekmez; anahtarın durumu belirleyicidir.
      if (own) return own.status === 'OK' || own.status === 'UNTESTED' ? { enabled: true, reason: null } : { enabled: false, reason: `Kendi anahtarınız (${own.label}): ${own.statusLabel}. Yapay zekâ ayarlarından anahtarı yenileyin.` };
      const bal = await this.credit(tx, access.accountId, settings, now);
      if (bal.balance <= 0) return { enabled: false, reason: 'Bu ayın yapay zekâ kredisi bitti; belgeden okuma ay başında açılır.' };
      return { enabled: true, reason: null };
    });
  }

  /**
   * Başka bir özelliğin (ör. fatura okuma) sağlayıcı kullanımı: ayar açık mı,
   * kredi yeter mi; tamamlanınca krediyi düşer. Asistan dışındaki işler
   * bunu kullanır.
   */
  async spendFor<T>(
    access: Access,
    feature: AiFeatureKey,
    work: (model: AiModel, provider: AiProvider) => Promise<{ result: T; inputUnits: number; outputUnits: number }>,
  ): Promise<{ result: T; credits: number }> {
    if (!access.moduleEnabled('AI')) throw featureOff('Yapay zekâ asistanı modülü kapalı.');
    const own = await this.ownKeys.route(access, feature === 'INVOICE_READ' || feature === 'SHIFT_EXPLAIN' ? feature : 'ASSISTANT');
    if (!own && !this.provider.available) throw featureOff('Yapay zekâ sağlayıcısı tanımlı değil.');
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (feature === 'INVOICE_READ' && !settings.invoiceReadEnabled) throw featureOff('Fatura okuma yapay zekâ ayarlarında kapalı.');
    if (feature === 'SHIFT_EXPLAIN' && !settings.shiftExplainEnabled) throw featureOff('Vardiya önerisi açıklaması yapay zekâ ayarlarında kapalı.');
    if (own) {
      // Kendi anahtarı: ücreti sağlayıcı alır, kredi düşmez; kullanım anahtarın satırına yazılır.
      const ownModel = own.client.models()[0]!;
      const out = await this.ownKeys.run(access, own, () => work(ownModel, own.client));
      return { result: out.result, credits: 0 };
    }
    const task: ModelTask = feature === 'DOCUMENT' ? 'ASSISTANT' : feature;
    const model = this.resolveModel(undefined, orderFor(settings, task), task);
    // Belge okumada girdi bilinmez; çıktı sınırı kadar ve bir sayfalık girdi ayrılır.
    const hold = await this.reserve(access, settings, feature, model, 8_000, 4096);
    let out: Awaited<ReturnType<typeof work>>;
    try {
      out = await work(model, this.provider);
    } catch (e) {
      await this.release(access, hold.holdId);
      throw e;
    }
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
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      const account = await tx.account.findUniqueOrThrow({
        where: { id: access.accountId },
        select: { status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true },
      });
      const fileOff = offReason({
        supportView: currentRequestMeta().readOnly,
        accountReadOnly: effectiveAccountState(account).status !== 'ACTIVE' && effectiveAccountState(account).status !== 'TRIAL',
        settings,
        ownKey: !!own,
        provider: this.provider,
      });
      const bal = await this.credit(tx, access.accountId, settings, now);
      const myUsage = await memberUsage(tx, access.membershipId, now);
      // Öne çıkan dört soru: yetkide olan öne çıkanlar, eksikse diğerleriyle tamamlanır.
      const avail = this.tools.presets(access);
      const ordered = [...avail.filter((t) => t.featured), ...avail.filter((t) => !t.featured)];
      const featured = new Set(ordered.slice(0, 4).map((t) => t.key));
      const presets = ordered.map((t) => ({ key: t.key, question: t.question, category: t.category, categoryLabel: CATEGORY_LABEL[t.category], featured: featured.has(t.key) }));
      const canManage = access.has('AI_MANAGE');
      const available = !!own || this.provider.available;
      const models = own
        ? [{ key: own.model, label: own.model, provider: own.provider, providerLabel: `${own.label} · kendi anahtarınız`, speed: 2 as const, creditMultiplier: 0, recommended: true, description: 'Kendi anahtarınızla çalışır; yapay zekâ kredisi düşmez.' }]
        : this.orderedModels(settings.modelOrder);
      return {
        greeting: greetingFor(now),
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
        fileQuestion: { enabled: !fileOff, reason: fileOff, message: fileOff && t(lang, FILE_QUESTION_OFF[fileOff]), limits: fileQuestionLimits(this.provider) },
        models: models.map((m) => ({ ...m })),
        balance: bal,
        monthlyCredits: this.pricing.aiMonthlyCredits,
        me: { used: myUsage, limit: settings.perUserMonthlyLimit },
        presets,
        categories: Object.entries(CATEGORY_LABEL).map(([key, label]) => ({ key, label })),
        retentionDays: CONVERSATION_RETENTION_DAYS,
        settings: canManage ? { ...settings } : null,
        ratings: canManage ? await this.ratingSummary(tx, now) : null,
      };
    });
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
    await this.db.run(access, async (tx) => {
      const before = await loadAiSettings(tx, access.accountId);
      const data = {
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
        ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' as const } }, { id: { in: await this.conversationsMatching(tx, access, term) } }] } : {}),
      };
      const rows = await tx.aiConversation.findMany({
        where: { ...base, archivedAt: archived ? { not: null } : null, ...(q.topic ? { topic: q.topic } : {}) },
        orderBy: { lastMessageAt: q.sort === 'oldest' ? 'asc' : 'desc' },
        take: 200,
      });
      // Sekme sayıları aramaya uyar, konu süzgecinden bağımsızdır.
      const groups = await tx.aiConversation.groupBy({ by: ['topic'], where: { ...base, archivedAt: null }, _count: { _all: true } });
      const archivedCount = await tx.aiConversation.count({ where: { ...base, archivedAt: { not: null } } });
      const counts = new Map(groups.map((g) => [g.topic, g._count._all]));
      return {
        retentionDays: CONVERSATION_RETENTION_DAYS,
        topics: TOPICS.map((t) => ({ key: t, label: TOPIC_LABEL[t], count: counts.get(t) ?? 0 })),
        archivedCount,
        items: rows.map((c) => ({
          id: c.id,
          title: c.title,
          model: c.model,
          topic: c.topic,
          archivedAt: c.archivedAt,
          messageCount: c.messageCount,
          creditsUsed: c.creditsUsed,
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
      where: { conversationId: { in: mine.map((m) => m.id) }, content: { contains: term, mode: 'insensitive' },
        OR: [
          { role: 'USER' },
          { data: { path: ['scope'], equals: conversationScope(access) } },
          // Dosya yanıtı hesap verisi taşımaz ve kapsamsız yazılır.
          { AND: [{ data: { path: ['grounding'], equals: 'document' } }, { data: { path: ['scope'], equals: Prisma.DbNull } }] },
        ] },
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

  async conversation(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const c = await this.ownConversation(tx, access, id);
      const messages = await tx.aiMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } });
      const scope = conversationScope(access);
      const visible = messages.map(m => {
        const previous = savedScope(m.data);
        if (m.role === 'ASSISTANT' && previous && previous !== scope) {
          return messageView({ ...m, content: 'Erişim kapsamınız değişti. Güncel veriler için soruyu tekrar sorun.', data: null, sources: [] });
        }
        return withOpenableSources(access, messageView(m));
      });
      return { id: c.id, title: c.title, model: c.model, topic: c.topic, archivedAt: c.archivedAt, creditsUsed: c.creditsUsed, lastMessageAt: c.lastMessageAt, messages: visible };
    });
  }

  /** s-ai: yeniden adlandırma, konu değiştirme, arşivleme ve arşivden çıkarma (yalnız kendi konuşması). */
  async updateConversation(access: Access, id: string, dto: UpdateConversationDto) {
    return this.db.run(access, async (tx) => {
      const c = await this.ownConversation(tx, access, id);
      const data: Prisma.AiConversationUpdateInput = {};
      if (dto.title !== undefined && dto.title !== c.title) data.title = dto.title;
      if (dto.topic !== undefined && dto.topic !== c.topic) data.topic = dto.topic;
      if (dto.archived !== undefined && dto.archived !== !!c.archivedAt) data.archivedAt = dto.archived ? this.now() : null;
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
      return { id: r.id, title: r.title, topic: r.topic, archivedAt: r.archivedAt };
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
    const now = this.now();
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.assistantEnabled) throw featureOff('Asistan yapay zekâ ayarlarında kapalı.');
    if (dto.tool && !toolMeta(dto.tool)) throw new BadRequestException('Hazır soru bulunamadı.');
    if (dto.conversationId) await this.db.run(access, (tx) => this.ownConversation(tx, access, dto.conversationId!));
    const scope = conversationScope(access);
    const attachment = dto.attachment ? { name: dto.attachment.name, text: dto.attachment.text.slice(0, DOCUMENT_LIMIT) } : null;
    const toolKey = dto.tool ?? (await this.tools.match(access, dto.text));
    // k5-kapanis (78): tek kayıt aracının arama metni (fiş/belge numarası ya da cari adı).
    // Rapor araçları dönemi ve şube adını sorunun kendisinden okur.
    const toolInput = toolKey ? { q: toolQuery(toolKey, dto.text), text: dto.text } : {};

    let reply: Reply;
    // Hazır soru sağlayıcı istemez; yalnız sağlayıcı gerektiren yolda kendi anahtarı aranır.
    const own = toolKey && !attachment ? null : await this.ownKeys.route(access, 'ASSISTANT');
    if (toolKey && !attachment) {
      // Kural tabanlı yanıt: sağlayıcı gerekmez, kredi harcamaz.
      const r = await this.tools.run(toolKey, access, now, toolInput);
      const suggestions = r.denied ? [] : suggestedQuestions(toolKey, this.tools.presets(access), r.followUps);
      reply = {
        content: r.text, sources: r.sources, intent: toolKey, model: null, credits: 0,
        data: {
          ...(r.table ? { table: r.table } : {}), ...(suggestions.length ? { suggestions } : {}),
          grounding: r.denied ? 'none' : 'data', asOf: now.toISOString(),
          ...(r.answered ? { answered: r.answered } : {}),
        },
      };
    } else if (!own && !this.provider.available) {
      reply = { content: this.helpText(access, !!attachment), sources: [], data: { suggestions: this.tools.presets(access).slice(0, 6).map((t) => ({ key: t.key, question: t.question })), grounding: 'none' }, intent: 'help', model: null, credits: 0 };
    } else {
      if (attachment && !settings.documentEnabled) throw featureOff('Belge okuma yapay zekâ ayarlarında kapalı.');
      if (!attachment && !settings.freeTextEnabled) throw featureOff('Serbest soru yapay zekâ ayarlarında kapalı. Hazır soruları kullanabilirsiniz.');
      const stored = dto.conversationId
        ? await this.db.run(access, (tx) => tx.aiMessage.findMany({ where: { conversationId: dto.conversationId }, orderBy: { createdAt: 'desc' }, take: Math.max(HISTORY, 60) }))
        : [];
      const last = stored[0];
      // Art arda yorumlar aynı rapora dayanır; dayanılan rapor da bugünkü yetkiyle verilmiş olmalı.
      const report = commentedReport(stored);
      const permitted = savedScope(last?.data) === scope && (!report || savedScope(report.data) === scope);
      // Kapsam değiştiyse aradaki yorumlar da modele gitmez; konuşmadaki son rapor aranır.
      const reportTool = report?.tool ?? (permitted ? null : stored.find((m) => analysisTool(dto.text, m.intent))?.intent);
      const previous = !toolKey && !attachment ? analysisTool(dto.text, reportTool) : null;
      // Yorum, önceki yanıtın saklanan tarihi ve şubesiyle yapılır; soru yeniden okunmaz.
      const answered = previous && permitted ? answeredScope(previous, report?.data, now) : null;
      // Kişi adı taşıyan rapor, ekli belgeyle birlikte sorulsa da modele gitmez.
      const selected = (toolKey && !toolMeta(toolKey)?.personal ? toolKey : null) ?? (answered && previous);
      // Günlük yanıt ve ciro ilk yanıtın anıyla kurulur; diğer raporların dönemi zaten saklıdır.
      const context = selected ? await this.tools.run(selected, access, answered && (!('period' in answered.answered) || isRevenue(selected)) ? answered.at : now, answered ? { answered: answered.answered } : toolInput) : null;
      // Kapsam bilinmiyor ya da artık görülemiyorsa tahmin edilmez: kredi ayrılmadan yeni soru istenir.
      if (previous && (!context || context.denied)) return this.saveReply(access, dto, scope, settings, toolKey, attachment, this.askAgain(access, previous, !!savedScope(last?.data) && (!permitted || !!context?.denied)));
      const history = stored.slice(0, HISTORY).filter(m => savedScope(m.data) === scope).reverse();
      // Kendi anahtarıyla kredi ve kişi sınırı denetlenmez; ücreti sağlayıcı alır.
      const model = own ? own.client.models()[0]! : this.resolveModel(dto.model, orderFor(settings, 'ASSISTANT'), 'ASSISTANT');
      // u-ai: kaynaklar numaralanır; model dayandığı yeri [K1] biçiminde gösterir.
      const usable = context && !context.denied ? context : null;
      const numbered = numberSources([...(usable ? usable.sources : []), ...(attachment ? [{ label: `Eklenen belge: ${attachment.name}`, path: '' }] : [])]);
      const input = {
        model: model.key,
        system: SYSTEM_PROMPT + EFFORT[dto.effort ?? 'medium'].hint + (numbered.list.length ? CITATION_HINT : ''),
        maxOutputTokens: EFFORT[dto.effort ?? 'medium'].maxOutputTokens,
        effort: dto.effort ?? 'medium',
        messages: [...history.map((m) => ({ role: m.role === 'USER' ? ('user' as const) : ('assistant' as const), content: m.content })), { role: 'user' as const, content: dto.text }],
        document: attachment,
        context: usable || numbered.list.length ? { ...(usable ? { tool: usable.tool, text: usable.text, table: usable.table ?? null, data: answered ? null : usable.data ?? null, ...(answered ? { tarih: datedNote(answered.at) } : {}) } : {}), kaynaklar: numbered.list } : null,
      };
      // Platform yolunda kredi sağlayıcıya gitmeden ayrılır; hata ve zaman aşımında geri bırakılır.
      const feature: AiFeatureKey = attachment ? 'DOCUMENT' : 'ASSISTANT';
      const chars = input.system.length + input.messages.reduce((a, m) => a + m.content.length, 0) + (attachment?.text.length ?? 0) + (input.context ? Math.min(60_000, JSON.stringify(input.context).length) : 0);
      const hold = own ? null : await this.reserve(access, settings, feature, model, chars, input.maxOutputTokens);
      let out: Awaited<ReturnType<AiProvider['complete']>>;
      try {
        out = own ? await this.ownKeys.run(access, own, () => own.client.complete(input)) : await this.provider.complete(input);
      } catch (e) {
        if (hold) await this.release(access, hold.holdId);
        throw e;
      }
      const credits = hold ? completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier) : 0;
      const cited = applyCitations(out.text, numbered.sources);
      reply = {
        content: cited.text,
        sources: cited.sources,
        data: {
          grounding: groundingOf(!!usable, !!attachment), asOf: now.toISOString(),
          // Sonraki yorum aynı rapora dönebilsin: aracı, anı ve çözülmüş kapsamı yorumla da saklanır.
          ...(answered && previous ? { basis: { tool: previous, at: answered.at.toISOString() } satisfies Basis, answered: answered.answered } : {}),
        },
        intent: attachment ? 'document' : 'free',
        model: model.key,
        credits,
        holdId: hold?.holdId,
      };
    }

    return this.saveReply(access, dto, scope, settings, toolKey, attachment, reply);
  }

  /** Yorumlanacak yanıtın kapsamı yoksa ya da görülemiyorsa verilen ücretsiz yanıt. */
  private askAgain(access: Access, key: string, changed: boolean): Reply {
    const presets = this.tools.presets(access);
    const same = presets.filter((t) => t.key === key).map((t) => ({ key: t.key, question: t.question }));
    const suggestions = [...same, ...suggestedQuestions(key, presets)].slice(0, 3);
    return {
      content: changed
        ? 'Erişim kapsamınız değişti ya da önceki yanıtın şubeleri artık aynı değil; o yanıtı yorumlayamıyorum. Sorunuzu yeniden sorun, ardından yorumlamamı isteyin; başka bir konu için yeni sohbet açın. Kredi harcanmadı.'
        : 'Önceki yanıtın hangi tarih ve şube için olduğu artık bilinmiyor; tahmin ederek yorum yapmayayım. Sorunuzu tarihiyle yeniden sorun, ardından yorumlamamı isteyin; başka bir konu için yeni sohbet açın. Kredi harcanmadı.',
      sources: [], intent: key, model: null, credits: 0,
      data: { ...(suggestions.length ? { suggestions } : {}), grounding: 'none' },
    };
  }

  private saveReply(
    access: Access, dto: AskDto, scope: string, settings: Awaited<ReturnType<typeof loadAiSettings>>,
    toolKey: string | null | undefined, attachment: { name: string } | null, reply: Reply,
  ) {
    return this.db.run(access, async (tx) => {
      if (reply.holdId) await walletLock(tx, access.accountId);
      const now = this.now();
      await this.purgeOld(tx, now);
      const conv = dto.conversationId
        ? await tx.aiConversation.findUniqueOrThrow({ where: { id: dto.conversationId } })
        : await tx.aiConversation.create({
            data: { accountId: access.accountId, membershipId: access.membershipId, title: titleOf(dto.text), topic: topicOf(dto.text, toolKey), lastMessageAt: now },
          });
      let spent = 0;
      if (reply.holdId) {
        spent = await settleCall(tx, {
          accountId: access.accountId,
          membershipId: access.membershipId,
          holdId: reply.holdId,
          credits: reply.credits,
          feature: reply.intent === 'document' ? 'DOCUMENT' : 'ASSISTANT',
          conversationId: conv.id,
          model: reply.model ?? '',
          now,
        });
      }
      const userMsg = await tx.aiMessage.create({
        data: { accountId: access.accountId, conversationId: conv.id, role: 'USER', content: dto.text, data: { scope }, attachmentName: attachment?.name ?? null, createdAt: now },
      });
      const answer = await tx.aiMessage.create({
        data: {
          accountId: access.accountId,
          conversationId: conv.id,
          role: 'ASSISTANT',
          content: reply.content,
          sources: reply.sources as unknown as Prisma.InputJsonValue,
          data: { ...(reply.data as Prisma.InputJsonObject), scope },
          intent: reply.intent,
          model: reply.model,
          credits: spent,
          createdAt: new Date(now.getTime() + 1),
        },
      });
      await tx.aiConversation.update({
        where: { id: conv.id },
        // Arşivdeki konuşmaya yeni soru gelirse arşivden çıkar.
        data: { messageCount: { increment: 2 }, creditsUsed: { increment: spent }, lastMessageAt: now, archivedAt: null, ...(reply.model ? { model: reply.model } : {}) },
      });
      if (spent > 0) await warnIfLow(tx, access.accountId, now, this.notifications);
      const balance = await balanceOf(tx, now, settings.warnPercent);
      return { conversation: { id: conv.id, title: conv.title, topic: conv.topic }, messages: [messageView(userMsg), messageView(answer)], credits: spent, balance };
    });
  }

  /** s-ai: konuşmanın sahibi mi (yoksa 404). */
  async assertOwnConversation(access: Access, id: string) {
    await this.db.run(access, (tx) => this.ownConversation(tx, access, id));
  }

  /**
   * Dosyaya sorulan soruyu ve yanıtını, düşümle aynı işlemde konuşmaya yazar.
   * Konuşma çağrı sırasında silindiyse yenisi açılır. `settle` konuşma
   * belli olunca tek düşümü yapar; hata atarsa hiçbir şey yazılmaz.
   */
  async appendFileAnswer(
    tx: Tx,
    access: Access,
    e: { conversationId: string | null; question: string; attachmentName: string; answer: string; model: string; now: Date },
    settle: (conversationId: string) => Promise<number>,
  ): Promise<string> {
    const { accountId, membershipId } = access;
    const [kept] = e.conversationId
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM ai_conversations WHERE id = ${e.conversationId}::uuid AND account_id = ${accountId}::uuid AND membership_id = ${membershipId}::uuid FOR UPDATE`
      : [];
    const conversationId =
      kept?.id ??
      (await tx.aiConversation.create({ data: { accountId, membershipId, title: titleOf(e.question), topic: topicOf(e.question), lastMessageAt: e.now } })).id;
    const credits = await settle(conversationId);
    // `scope` bilerek yazılmaz: kapsamı olmayan mesaj sonraki soruların geçmişine
    // girmez; dosyanın sorusu ve yanıtı modele bir daha gönderilmez.
    await tx.aiMessage.create({
      data: { accountId, conversationId, role: 'USER', content: e.question, attachmentName: e.attachmentName, createdAt: e.now },
    });
    await tx.aiMessage.create({
      data: {
        accountId,
        conversationId,
        role: 'ASSISTANT',
        content: e.answer,
        sources: [],
        data: { grounding: 'document', asOf: null },
        intent: 'document',
        model: e.model,
        credits,
        createdAt: new Date(e.now.getTime() + 1),
      },
    });
    await tx.aiConversation.update({
      where: { id: conversationId },
      data: { messageCount: { increment: 2 }, creditsUsed: { increment: credits }, lastMessageAt: e.now, archivedAt: null, model: e.model },
    });
    return conversationId;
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

  private helpText(access: Access, document: boolean): string {
    const presets = this.tools.presets(access).slice(0, 6).map((t) => `• ${t.question}`);
    const head = document
      ? 'Belge okumak için bir yapay zekâ sağlayıcısı tanımlı olmalı; şu an tanımlı değil.'
      : 'Bu soruyu hazır sorularla eşleştiremedim. Serbest soru için bir yapay zekâ sağlayıcısı tanımlı olmalı; şu an tanımlı değil.';
    return presets.length ? `${head} Şunları sorabilirsiniz:\n${presets.join('\n')}` : `${head} Yetkinizde yanıtlayabileceğim hazır soru yok.`;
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
    const items = rows.map((e) => ({
      id: e.id,
      createdAt: e.createdAt,
      kind: e.kind,
      kindLabel: KIND_LABEL[e.kind],
      feature: e.feature,
      featureLabel: e.feature ? FEATURE_LABEL[e.feature] : null,
      membershipId: e.membershipId,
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
      const cur = byFeature.get(k) ?? { feature: k, label: FEATURE_LABEL[k as AiFeatureKey], credits: 0, count: 0 };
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
    const r = await this.db.run(access, (tx) => this.usageRows(tx, access, q, now));
    type R = (typeof r.items)[number];
    const columns: CsvColumn<R>[] = [
      { header: t(lang, 'Tarih'), value: (i) => i.createdAt.toISOString() },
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

  /** "Neden bu öneri": kural tabanlı önerinin yapay zekâyla açıklaması (kredi harcar). */
  async shiftExplain(access: Access, dto: ShiftExplainDto) {
    if (!access.has('SHIFT_MANAGE')) throw new ForbiddenException('Vardiya yönetimi yetkiniz yok.');
    const preview = await this.suggest.preview(access, { branchId: dto.branchId, weekStart: dto.weekStart });
    const { result, credits } = await this.spendFor(access, 'SHIFT_EXPLAIN', async (model, provider) => {
      const own = provider !== this.provider;
      const out = await provider.complete({
        model: !own && dto.model && dto.model !== 'auto' ? this.resolveModel(dto.model, []).key : model.key,
        system: `${SYSTEM_PROMPT} Kural tabanlı bir vardiya önerisini yöneticiye 3-5 cümleyle açıkla; öneriyi değiştirme.`,
        messages: [{ role: 'user', content: 'Bu haftanın vardiya önerisini açıklar mısın?' }],
        context: {
          summary: preview.summary,
          items: preview.items.slice(0, 60).map((i) => ({ kisi: i.personName, gun: i.day, saat: `${i.start}–${i.end}`, neden: i.reasons })),
          kapanmayanAciklar: preview.uncovered,
          kisiler: preview.people,
        },
      });
      return { result: out.text, inputUnits: out.inputUnits, outputUnits: out.outputUnits };
    });
    return { text: result, summary: preview.summary, credits };
  }
}

/** Karakter olarak kesilir: yarım kalan emojiyi veritabanı kabul etmez. */
function titleOf(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > 60 ? `${chars.slice(0, 57).join('')}...` : chars.join('');
}

function messageView(m: { id: string; role: string; content: string; sources: unknown; data: unknown; intent: string | null; model: string | null; credits: number; attachmentName: string | null; createdAt: Date; rating?: number | null }) {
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
    intent: m.intent,
    model: m.model,
    credits: m.credits,
    attachmentName: m.attachmentName,
    createdAt: m.createdAt,
  };
}

/** k4-sadakat (78): kayıtlı yanıtı yeniden açarken izni kalkan kaydın bağlantısı söndürülür (im etiket olarak kalır). */
function withOpenableSources<T extends { sources: AnswerSource[] }>(access: Access, m: T): T {
  return { ...m, sources: m.sources.map((s) => (s.kind && s.path && !canOpenRecord(access, { kind: s.kind as RecordKind }) ? { ...s, path: '' } : s)) };
}

export const ALL_TOOL_KEYS = TOOL_CATALOG.map((t) => t.key);
