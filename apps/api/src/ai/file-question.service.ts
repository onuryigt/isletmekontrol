/**
 * Dosyaya soru: fotoğraf ya da PDF hakkında tek soru, önceden onaylanan azami
 * krediyle.
 *
 *  - Denetim ücretsizdir; sağlayıcıya gitmez, kredi ayırmaz, dosyayı almaz.
 *  - Bir onay en çok bir kez çalışır ve en çok onaylanan kredi düşer. Yanıt,
 *    düşümle aynı işlemde kaydedilir; kaydedilemeyen yanıt için kredi düşmez.
 *  - Yalnız platform sağlayıcısı kullanılır; hesabın kendi anahtarı etkinse
 *    özellik kapalıdır.
 *  - Dosya yalnız bellekte durur. Soru, dosya adı, dosya özeti ve sağlayıcının
 *    yanıt gövdesi günlüğe ya da denetim kaydına yazılmaz.
 */
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, InternalServerErrorException, Logger, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';

import { Access } from '../access/access';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { detectDocument } from '../finance/finance-document-storage';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { NotificationsService } from '../notifications/notifications.service';
import type { FileQuestionDto, RunFileQuestionDto } from './ai.dto';
import { ApprovalClosedError, approvalOf, ApprovalRow, balanceOf, claimQuotedCall, ensureMonthlyGrant, memberUsage, quoteCall, releaseCall, settleApproved, walletLock } from './ai-ledger';
import { AiService, AiSettingsValue, FILE_QUESTION_OFF, loadAiSettings, orderFor } from './ai.service';
import { applyCitations } from './citations';
import { warnIfLow } from './credit-alert';
import { completionCredits } from './credits';
import { allowedTypes, APPROVAL_TTL_SEC, approvalStatus, cleanAnswer, fileQuestionLimits, maxPrice, normalizeQuestion, offReason, PDF, Price, questionInput, requestHash } from './file-question';
import { AI_PROVIDER, AiModel, AiProvider, platformError } from './provider';
import { fileLimit, prepareFile } from './question-file';

/** Son kayıt işleminin süresi; yanıt gelmişken kısa bir yoğunluk yüzünden kaybolmasın. */
const FINAL_WRITE_MS = 15_000;

const conflict = (code: string, message: string, extra: Record<string, unknown> = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });

@Injectable()
export class AiFileQuestionService {
  private readonly logger = new Logger('AiFileQuestion');
  /** Dosyası şu an denetlenen onaylar: aynı onay ikinci kez dosya çözdürmez. */
  private readonly preparing = new Set<string>();

  constructor(
    private readonly db: PrismaService,
    private readonly ai: AiService,
    private readonly notifications: NotificationsService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  // -------------------------------------------------------------------------
  // 1. adım: ücretsiz denetim
  // -------------------------------------------------------------------------

  async check(access: Access, dto: FileQuestionDto) {
    const text = normalizeQuestion(dto.text);
    const conversationId = dto.conversationId?.toLowerCase() ?? null;
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const settings = await this.assertOpen(tx, access);
      this.assertSize(dto.size);
      this.assertType(dto.mimeType);
      await this.assertConversation(tx, access, conversationId);
      const model = this.ai.resolveModel(dto.model, orderFor(settings, 'ASSISTANT'), 'ASSISTANT');
      const maxCredits = maxPrice(this.provider.driver, model, dto.mimeType, text).credits;

      await walletLock(tx, access.accountId);
      const now = this.ai.now();
      await ensureMonthlyGrant(tx, access.accountId, this.pricing.aiMonthlyCredits, now);
      const balance = await balanceOf(tx, now, settings.warnPercent);
      const me = { used: await memberUsage(tx, access.membershipId, now), limit: settings.perUserMonthlyLimit };
      const blocked = maxCredits > balance.balance ? 'CREDITS' : me.limit !== null && maxCredits > me.limit - me.used ? 'USER_LIMIT' : null;
      const common = { maxCredits, model: { key: model.key, label: model.label }, balance, me };
      if (blocked) {
        const message =
          blocked === 'CREDITS'
            ? t(lang, 'Bu soru en çok {azami} kredi harcayabilir; kullanılabilir krediniz {kalan}.', { azami: maxCredits, kalan: balance.balance })
            : t(lang, 'Bu soru en çok {azami} kredi harcayabilir; bu ayki kişisel sınırınızdan {kalan} kredi kaldı.', { azami: maxCredits, kalan: Math.max(0, me.limit! - me.used) });
        return { approvalId: null, status: 'BLOCKED' as const, ...common, expiresAt: null, expiresInSec: null, blocked, message };
      }
      const quote = await quoteCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        credits: maxCredits,
        model: model.key,
        requestHash: requestHash({ sha256: dto.sha256, size: dto.size, mimeType: dto.mimeType, text, conversationId }),
        now,
      });
      return { approvalId: quote.id, status: 'QUOTED' as const, ...common, expiresAt: quote.expiresAt.toISOString(), expiresInSec: APPROVAL_TTL_SEC, blocked: null, message: null };
    });
  }

  // -------------------------------------------------------------------------
  // 2. adım: onaylanan soruyu çalıştırma
  // -------------------------------------------------------------------------

  async run(access: Access, id: string, dto: RunFileQuestionDto, file: Buffer | undefined) {
    const text = normalizeQuestion(dto.text);
    if (!file?.length) throw new BadRequestException('Dosya seçilmedi.');
    const conversationId = dto.conversationId?.toLowerCase() ?? null;

    // Önce onayın kendisi: bitmiş iş yinelenince aynı sonuç döner, hiçbir şey çalışmaz.
    const { row, view } = await this.load(access, id);
    if (view.status === 'DONE') return view;
    this.assertUsable(this.preparing.has(row.id) ? { ...view, ...this.runningFrom(this.ai.now()) } : view);
    this.preparing.add(row.id);
    let begun: Awaited<ReturnType<AiFileQuestionService['begin']>>;
    try {
      begun = await this.begin(access, row, { text, conversationId, approvedCredits: Number(dto.approvedCredits), file });
    } finally {
      this.preparing.delete(row.id);
    }
    const { mimeType, model, price, ready, claim } = begun;
    if (!claim.claimed) {
      const now = await this.status(access, id);
      if (now.status !== 'DONE') this.assertUsable(now);
      return now;
    }

    // Buradan sonra kredi ayrılmış durumda: her hata ayırmayı bırakır, sağlayıcı çağrısı yinelenmez.
    try {
      const input = { ...questionInput(model.key, text), ...ready };
      if (ready.mimeType === PDF) {
        const { inputUnits } = await this.provider.countDocument!(input);
        if (inputUnits > price.inputMax) throw fileLimit('PDF_TOKENS', inputUnits, { max: price.inputMax });
      }
      const out = await this.provider.askDocument!(input);
      const body = applyCitations(cleanAnswer(out.text), []).text;
      if (!body) throw platformError('EMPTY_RESPONSE');
      const lang = await requestLanguage();
      const answer = out.truncated ? `${body}\n\n${t(lang, 'Yanıt uzunluk sınırında kesildi.')}` : body;
      const attachmentName = dto.fileName ?? (mimeType === PDF ? t(lang, 'PDF belge') : t(lang, 'Fotoğraf'));
      await this.db.run(
        access,
        async (tx) => {
          await walletLock(tx, access.accountId);
          const now = this.ai.now();
          let monthChanged = false;
          await this.ai.appendFileAnswer(tx, access, { conversationId, question: text, attachmentName, answer, model: model.key, now }, async (conversation) => {
            const settled = await settleApproved(tx, {
              accountId: access.accountId,
              membershipId: access.membershipId,
              id: row.id,
              credits: completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier),
              conversationId: conversation,
              now,
            });
            monthChanged = settled.monthChanged;
            return settled.amount;
          });
          if (!monthChanged) await warnIfLow(tx, access.accountId, now, this.notifications);
        },
        { timeoutMs: FINAL_WRITE_MS },
      );
    } catch (e) {
      // Kayıt yazılmış ama onayı bize ulaşmamış olabilir: önce satırın gerçek durumu okunur.
      if (await this.releaseUnlessCharged(access, row.id)) throw this.safeError(e);
    }
    return this.status(access, id);
  }

  /** Dosyayı onayla karşılaştırır, sağlayıcıya gidecek hâle getirir ve krediyi ayırır. */
  private async begin(access: Access, row: ApprovalRow, o: { text: string; conversationId: string | null; approvedCredits: number; file: Buffer }) {
    const { text, conversationId, file } = o;
    const mimeType = await this.db.run(access, async (tx) => {
      await this.assertOpen(tx, access);
      const mismatch = () => conflict('AI_APPROVAL_MISMATCH', tmsg('Dosya, soru ya da tutar onaylananla aynı değil. Aynı dosya ve soruyla yeniden deneyin ya da yeni onay alın.'));
      if (o.approvedCredits !== row.credits) throw mismatch();
      this.assertSize(file.length);
      const type = this.assertType(detectDocument(file)?.mime ?? '');
      const sha256 = createHash('sha256').update(file).digest('hex');
      if (requestHash({ sha256, size: file.length, mimeType: type, text, conversationId }) !== row.request_hash) throw mismatch();
      await this.assertConversation(tx, access, conversationId);
      return type;
    });
    const { model, price } = this.priceOf(row, mimeType, text);
    const ready = await prepareFile(mimeType, file);
    const claim = await this.db.run(access, (tx) =>
      claimQuotedCall(tx, {
        accountId: access.accountId,
        membershipId: access.membershipId,
        id: row.id,
        monthlyCredits: this.pricing.aiMonthlyCredits,
        now: () => this.ai.now(),
        check: () => this.assertOpen(tx, access),
      }),
    );
    return { mimeType, model, price, ready, claim };
  }

  // -------------------------------------------------------------------------
  // Durum
  // -------------------------------------------------------------------------

  async status(access: Access, id: string) {
    if (currentRequestMeta().readOnly) {
      throw new ForbiddenException({ statusCode: 403, code: 'PLATFORM_VIEW_READ_ONLY', message: FILE_QUESTION_OFF.SUPPORT_VIEW });
    }
    return (await this.load(access, id)).view;
  }

  private async load(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await approvalOf(tx, access, id);
      if (!row) throw new NotFoundException('Onay bulunamadı.');
      return { row, view: await this.view(tx, access, row) };
    });
  }

  private async view(tx: Tx, access: Access, row: ApprovalRow) {
    const now = this.ai.now();
    const status = approvalStatus(row, now);
    let conversationId: string | null = null;
    if (status === 'DONE') {
      const usage = await tx.aiCreditEntry.findFirst({ where: { accountId: access.accountId, uniqueKey: `call:${row.id}` }, select: { conversationId: true } });
      // Konuşma sonradan silinmiş olabilir.
      const conv = usage?.conversationId ? await tx.aiConversation.findFirst({ where: { id: usage.conversationId, membershipId: access.membershipId }, select: { id: true } }) : null;
      conversationId = conv?.id ?? null;
    }
    const open = status === 'QUOTED' || status === 'RUNNING';
    const view = {
      approvalId: row.id,
      status,
      maxCredits: row.credits,
      credits: status === 'DONE' ? (row.charged ?? 0) : 0,
      conversationId,
      expiresAt: row.expires_at.toISOString(),
      expiresInSec: open ? Math.ceil((row.expires_at.getTime() - now.getTime()) / 1000) : 0,
    };
    return status === 'QUOTED' && this.preparing.has(row.id) ? { ...view, ...this.runningFrom(now) } : view;
  }

  /** Dosyası denetlenen onay kullanıcı için çalışıyordur; iş başlayınca süre zaten yenilenir. */
  private runningFrom(now: Date) {
    return { status: 'RUNNING' as const, expiresAt: new Date(now.getTime() + APPROVAL_TTL_SEC * 1000).toISOString(), expiresInSec: APPROVAL_TTL_SEC };
  }

  // -------------------------------------------------------------------------
  // Denetimler
  // -------------------------------------------------------------------------

  /** Özellik bu hesapta açık mı; iş başlarken cüzdan kilidi altında yeniden sorulur. */
  private async assertOpen(tx: Tx, access: Access): Promise<AiSettingsValue> {
    const settings = await loadAiSettings(tx, access.accountId);
    const own = await tx.aiOwnKey.findFirst({ where: { accountId: access.accountId, active: true }, select: { id: true } });
    const reason = offReason({ settings, ownKey: !!own, provider: this.provider });
    if (reason) throw new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', reason, message: FILE_QUESTION_OFF[reason] });
    return settings;
  }

  private assertSize(size: number) {
    const max = fileQuestionLimits(this.provider).maxBytes;
    if (size > max) throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(max / 1024 / 1024) }) });
  }

  private assertType(mimeType: string): string {
    const allowed = allowedTypes(this.provider);
    if (!allowed.includes(mimeType)) {
      throw new UnsupportedMediaTypeException({
        statusCode: 415,
        code: 'AI_FILE_TYPE',
        allowed,
        message: allowed.includes(PDF) ? 'Yalnız JPEG, PNG, WebP fotoğraf ya da PDF yüklenebilir.' : 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.',
      });
    }
    return mimeType;
  }

  private async assertConversation(tx: Tx, access: Access, id: string | null) {
    if (id && !(await tx.aiConversation.findFirst({ where: { id, membershipId: access.membershipId }, select: { id: true } }))) throw new NotFoundException('Konuşma bulunamadı.');
  }

  private assertUsable(view: { approvalId: string; status: string; expiresAt: string; expiresInSec: number }) {
    switch (view.status) {
      case 'QUOTED':
        return;
      case 'RUNNING':
        throw conflict('AI_APPROVAL_RUNNING', tmsg('Bu soru şu an yanıtlanıyor.'), { approvalId: view.approvalId, expiresAt: view.expiresAt, expiresInSec: view.expiresInSec });
      case 'EXPIRED':
        throw conflict('AI_APPROVAL_EXPIRED', tmsg('Onayın süresi doldu. Yeni onay alın; kredi düşülmedi.'));
      default:
        throw conflict('AI_APPROVAL_CLOSED', tmsg('Bu onay kapandı ve yeniden kullanılamaz. Yeni onay alın; kredi düşülmedi.'));
    }
  }

  /** Onaydaki modelin bugünkü azami tutarı onaylananla aynı olmalı. */
  private priceOf(row: ApprovalRow, mimeType: string, text: string): { model: AiModel; price: Price } {
    const model = this.provider.models().find((m) => m.key === row.model);
    const price = model && maxPrice(this.provider.driver, model, mimeType, text);
    if (!model || !price || price.credits !== row.credits) throw conflict('AI_PRICE_CHANGED', tmsg('Bu sorunun azami tutarı değişti. Yeni onay alın; kredi düşülmedi.'));
    return { model, price };
  }

  /** Düşüm yazılmadıysa ayırmayı bırakır ve true döner. Satır okunamazsa ayırma süresi dolunca kendiliğinden düşer. */
  private async releaseUnlessCharged(access: Access, id: string): Promise<boolean> {
    try {
      return await this.db.run(access, async (tx) => {
        await walletLock(tx, access.accountId);
        if ((await approvalOf(tx, access, id, true))?.state === 'charged') return false;
        await releaseCall(tx, access.accountId, id, this.ai.now());
        return true;
      });
    } catch {
      return true;
    }
  }

  /** Veritabanı hatası yazılan metni taşıyabilir: yalnız türü günlüğe düşer. */
  private safeError(e: unknown): Error {
    if (e instanceof HttpException) return e;
    if (e instanceof ApprovalClosedError) return conflict('AI_APPROVAL_CLOSED', tmsg('Bu onay kapandı ve yeniden kullanılamaz. Yeni onay alın; kredi düşülmedi.'));
    this.logger.error(`Dosya sorusu tamamlanamadı (${(e as { code?: string })?.code ?? (e as Error)?.name ?? 'bilinmeyen'}).`);
    return new InternalServerErrorException('Yanıt kaydedilemedi. Durumu yenileyip kontrol edin.');
  }
}
