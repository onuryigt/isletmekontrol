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
import { AiFeatureKey, balanceOf, chargeCredits, ensureMonthlyGrant, FEATURE_LABEL, KIND_LABEL, memberUsage, walletLock } from './ai-ledger';
import { AskDto, ConversationQueryDto, ShiftExplainDto, UpdateAiSettingsDto, UsageQueryDto } from './ai.dto';
import { CATEGORY_LABEL, greetingFor, matchTool, TOOL_CATALOG, toolMeta } from './catalog';
import { completionCredits } from './credits';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, AiModel, AiProvider } from './provider';
import { AiToolsService, ToolResult } from './tools';

/** Konuşmaların saklanma süresi (gün). */
export const CONVERSATION_RETENTION_DAYS = 90;
/** Sağlayıcıya giden belge metninin üst sınırı (karakter). */
const DOCUMENT_LIMIT = 100_000;
/** Sağlayıcıya giden konuşma geçmişi (mesaj). */
const HISTORY = 10;
const DAY = 86_400_000;

export const SYSTEM_PROMPT =
  'Sen bir işletme yönetim panelinin Türkçe asistanısın. Yalnızca sana verilen veriye ve belgeye dayanarak kısa, açık yanıt ver. ' +
  'Bilmediğin bir şeyi uydurma; veri yoksa bunu söyle. Kişiler hakkında tahminde bulunma, cinsiyet varsayma. Hiçbir işlem yapamazsın, yalnızca okursun.';

type SettingsRow = NonNullable<Awaited<ReturnType<Tx['aiSettings']['findUnique']>>>;

export const DEFAULT_AI_SETTINGS = {
  modelOrder: [] as string[],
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

  private resolveModel(requested: string | undefined, order: string[]): AiModel {
    const models = this.orderedModels(order);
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
    await ensureMonthlyGrant(tx, accountId, this.pricing.aiMonthlyCredits, now);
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
          { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'AI_USER_LIMIT', message: `Bu ay için kişi başı yapay zekâ kredisi sınırına (${settings.perUserMonthlyLimit}) ulaştınız. Hazır sorular kredi harcamadan çalışır.` },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return bal;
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
    const own = await this.ownKeys.route(access);
    if (!own && !this.provider.available) throw featureOff('Yapay zekâ sağlayıcısı tanımlı değil.');
    const now = this.now();
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (feature === 'INVOICE_READ' && !settings.invoiceReadEnabled) throw featureOff('Fatura okuma yapay zekâ ayarlarında kapalı.');
    if (feature === 'SHIFT_EXPLAIN' && !settings.shiftExplainEnabled) throw featureOff('Vardiya önerisi açıklaması yapay zekâ ayarlarında kapalı.');
    if (own) {
      // Kendi anahtarı: ücreti sağlayıcı alır, kredi düşmez; kullanım anahtarın satırına yazılır.
      const ownModel = own.client.models()[0]!;
      const out = await this.ownKeys.run(access, own, () => work(ownModel, own.client));
      return { result: out.result, credits: 0 };
    }
    await this.db.run(access, (tx) => this.assertCanSpend(tx, access, settings, now));
    const model = this.resolveModel(undefined, settings.modelOrder);
    const out = await work(model, this.provider);
    const credits = await this.db.run(access, async (tx) => {
      await walletLock(tx, access.accountId);
      const now = this.now();
      const bal = await this.credit(tx, access.accountId, settings, now);
      const spent = await chargeCredits(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        credits: completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier),
        feature,
        model: model.key,
        now,
        balance: bal.balance,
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
    return this.db.run(access, async (tx) => {
      const settings = await loadAiSettings(tx, access.accountId);
      const bal = await this.credit(tx, access.accountId, settings, now);
      const myUsage = await memberUsage(tx, access.membershipId, now);
      // Öne çıkan dört soru: yetkide olan öne çıkanlar, eksikse diğerleriyle tamamlanır.
      const avail = this.tools.available(access);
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
        models: models.map((m) => ({ ...m })),
        balance: bal,
        monthlyCredits: this.pricing.aiMonthlyCredits,
        me: { used: myUsage, limit: settings.perUserMonthlyLimit },
        presets,
        categories: Object.entries(CATEGORY_LABEL).map(([key, label]) => ({ key, label })),
        retentionDays: CONVERSATION_RETENTION_DAYS,
        settings: canManage ? { ...settings } : null,
      };
    });
  }

  async updateSettings(access: Access, dto: UpdateAiSettingsDto) {
    const known = new Set(this.provider.models().map((m) => m.key));
    if (dto.modelOrder) {
      const unknown = dto.modelOrder.filter((k) => !known.has(k));
      if (unknown.length) throw new BadRequestException(`Bilinmeyen model: ${unknown.join(', ')}`);
      if (new Set(dto.modelOrder).size !== dto.modelOrder.length) throw new BadRequestException('Model sırasında aynı model iki kez olamaz.');
    }
    await this.db.run(access, async (tx) => {
      const before = await loadAiSettings(tx, access.accountId);
      const data = {
        ...(dto.modelOrder !== undefined ? { modelOrder: dto.modelOrder } : {}),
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
      const rows = await tx.aiConversation.findMany({
        where: {
          membershipId: access.membershipId,
          ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' as const } }, { id: { in: await this.conversationsMatching(tx, access.membershipId, term) } }] } : {}),
        },
        orderBy: { lastMessageAt: q.sort === 'oldest' ? 'asc' : 'desc' },
        take: 200,
      });
      return {
        retentionDays: CONVERSATION_RETENTION_DAYS,
        items: rows.map((c) => ({ id: c.id, title: c.title, model: c.model, messageCount: c.messageCount, creditsUsed: c.creditsUsed, lastMessageAt: c.lastMessageAt, createdAt: c.createdAt })),
      };
    });
  }

  private async conversationsMatching(tx: Tx, membershipId: string, term: string): Promise<string[]> {
    const mine = await tx.aiConversation.findMany({ where: { membershipId }, select: { id: true } });
    if (!mine.length) return [];
    const hits = await tx.aiMessage.findMany({
      where: { conversationId: { in: mine.map((m) => m.id) }, content: { contains: term, mode: 'insensitive' } },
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
      return { id: c.id, title: c.title, model: c.model, creditsUsed: c.creditsUsed, lastMessageAt: c.lastMessageAt, messages: messages.map(messageView) };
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
  // Soru-yanıt
  // -------------------------------------------------------------------------

  async ask(access: Access, dto: AskDto) {
    const now = this.now();
    const settings = await this.db.run(access, (tx) => loadAiSettings(tx, access.accountId));
    if (!settings.assistantEnabled) throw featureOff('Asistan yapay zekâ ayarlarında kapalı.');
    if (dto.tool && !toolMeta(dto.tool)) throw new BadRequestException('Hazır soru bulunamadı.');
    if (dto.conversationId) await this.db.run(access, (tx) => this.ownConversation(tx, access, dto.conversationId!));
    const attachment = dto.attachment ? { name: dto.attachment.name, text: dto.attachment.text.slice(0, DOCUMENT_LIMIT) } : null;
    const toolKey = dto.tool ?? matchTool(dto.text);

    let reply: { content: string; sources: ToolResult['sources']; data: unknown; intent: string; model: string | null; credits: number };
    // Hazır soru sağlayıcı istemez; yalnız sağlayıcı gerektiren yolda kendi anahtarı aranır.
    const own = toolKey && !attachment ? null : await this.ownKeys.route(access);
    if (toolKey && !attachment) {
      // Kural tabanlı yanıt: sağlayıcı gerekmez, kredi harcamaz.
      const r = await this.tools.run(toolKey, access, now);
      reply = { content: r.text, sources: r.sources, data: r.table ? { table: r.table } : null, intent: toolKey, model: null, credits: 0 };
    } else if (!own && !this.provider.available) {
      reply = { content: this.helpText(access, !!attachment), sources: [], data: { suggestions: this.tools.available(access).slice(0, 6).map((t) => ({ key: t.key, question: t.question })) }, intent: 'help', model: null, credits: 0 };
    } else {
      if (attachment && !settings.documentEnabled) throw featureOff('Belge okuma yapay zekâ ayarlarında kapalı.');
      if (!attachment && !settings.freeTextEnabled) throw featureOff('Serbest soru yapay zekâ ayarlarında kapalı. Hazır soruları kullanabilirsiniz.');
      // Kendi anahtarıyla kredi ve kişi sınırı denetlenmez; ücreti sağlayıcı alır.
      const bal = own ? null : await this.db.run(access, (tx) => this.assertCanSpend(tx, access, settings, now));
      const model = own ? own.client.models()[0]! : this.resolveModel(dto.model, settings.modelOrder);
      const context = toolKey ? await this.tools.run(toolKey, access, now) : null;
      const history = dto.conversationId
        ? (await this.db.run(access, (tx) => tx.aiMessage.findMany({ where: { conversationId: dto.conversationId }, orderBy: { createdAt: 'desc' }, take: HISTORY }))).reverse()
        : [];
      const input = {
        model: model.key,
        system: SYSTEM_PROMPT,
        messages: [...history.map((m) => ({ role: m.role === 'USER' ? ('user' as const) : ('assistant' as const), content: m.content })), { role: 'user' as const, content: dto.text }],
        document: attachment,
        context: context && !context.denied ? { tool: context.tool, text: context.text, table: context.table ?? null, data: context.data ?? null } : null,
      };
      const out = own ? await this.ownKeys.run(access, own, () => own.client.complete(input)) : await this.provider.complete(input);
      const credits = bal ? completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier) : 0;
      reply = {
        content: out.text,
        sources: [...(context && !context.denied ? context.sources : []), ...(attachment ? [{ label: `Eklenen belge: ${attachment.name}`, path: '' }] : [])],
        data: null,
        intent: attachment ? 'document' : 'free',
        model: model.key,
        credits: bal ? Math.min(credits, bal.balance) : 0,
      };
    }

    return this.db.run(access, async (tx) => {
      if (reply.credits > 0) await walletLock(tx, access.accountId);
      const now = this.now();
      await this.purgeOld(tx, now);
      const conv = dto.conversationId
        ? await tx.aiConversation.findUniqueOrThrow({ where: { id: dto.conversationId } })
        : await tx.aiConversation.create({ data: { accountId: access.accountId, membershipId: access.membershipId, title: titleOf(dto.text), lastMessageAt: now } });
      let spent = 0;
      if (reply.credits > 0) {
        const bal = await this.credit(tx, access.accountId, settings, now);
        spent = await chargeCredits(tx, {
          accountId: access.accountId,
          membershipId: access.membershipId,
          credits: reply.credits,
          feature: reply.intent === 'document' ? 'DOCUMENT' : 'ASSISTANT',
          conversationId: conv.id,
          model: reply.model,
          now,
          balance: bal.balance,
        });
      }
      const userMsg = await tx.aiMessage.create({
        data: { accountId: access.accountId, conversationId: conv.id, role: 'USER', content: dto.text, attachmentName: attachment?.name ?? null, createdAt: now },
      });
      const answer = await tx.aiMessage.create({
        data: {
          accountId: access.accountId,
          conversationId: conv.id,
          role: 'ASSISTANT',
          content: reply.content,
          sources: reply.sources as unknown as Prisma.InputJsonValue,
          data: reply.data === null ? Prisma.JsonNull : (reply.data as Prisma.InputJsonValue),
          intent: reply.intent,
          model: reply.model,
          credits: spent,
          createdAt: new Date(now.getTime() + 1),
        },
      });
      await tx.aiConversation.update({
        where: { id: conv.id },
        data: { messageCount: { increment: 2 }, creditsUsed: { increment: spent }, lastMessageAt: now, ...(reply.model ? { model: reply.model } : {}) },
      });
      if (spent > 0) await warnIfLow(tx, access.accountId, now, this.notifications);
      const balance = await balanceOf(tx, now, settings.warnPercent);
      return { conversation: { id: conv.id, title: conv.title }, messages: [messageView(userMsg), messageView(answer)], credits: spent, balance };
    });
  }

  private helpText(access: Access, document: boolean): string {
    const presets = this.tools.available(access).slice(0, 6).map((t) => `• ${t.question}`);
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
        granted: items.filter((i) => i.kind === 'MONTHLY_GRANT').reduce((a, i) => a + i.amount, 0),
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

  async usageExport(access: Access, q: UsageQueryDto): Promise<ExportFile> {
    const now = this.now();
    const r = await this.db.run(access, (tx) => this.usageRows(tx, access, q, now));
    type R = (typeof r.items)[number];
    const columns: CsvColumn<R>[] = [
      { header: 'Tarih', value: (i) => i.createdAt.toISOString() },
      { header: 'Hareket', value: (i) => i.kindLabel },
      { header: 'Özellik', value: (i) => i.featureLabel ?? '' },
      { header: 'Kullanan', value: (i) => i.personName ?? '' },
      { header: 'Model', value: (i) => i.model ?? '' },
      { header: 'Kredi', value: (i) => i.amount },
      { header: 'Kalan', value: (i) => i.balanceAfter },
      { header: 'Ayrıntı', value: (i) => i.note ?? '' },
    ];
    return exportFile(`yapay-zeka-kredi-${r.from}_${r.to}`, 'Kredi hareketleri', q.format, columns, r.items, { from: r.from, to: r.to });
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

function titleOf(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}...` : t;
}

function messageView(m: { id: string; role: string; content: string; sources: unknown; data: unknown; intent: string | null; model: string | null; credits: number; attachmentName: string | null; createdAt: Date }) {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    sources: (m.sources ?? []) as { label: string; path: string }[],
    table: (m.data as { table?: unknown } | null)?.table ?? null,
    suggestions: (m.data as { suggestions?: unknown } | null)?.suggestions ?? null,
    intent: m.intent,
    model: m.model,
    credits: m.credits,
    attachmentName: m.attachmentName,
    createdAt: m.createdAt,
  };
}

export const ALL_TOOL_KEYS = TOOL_CATALOG.map((t) => t.key);
