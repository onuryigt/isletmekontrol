/**
 * Fotoğraf ya da PDF ile soru: en yüksek tutar, dosya denetimi ve yanıt.
 * İşin kaydı, tek çalışması, bildirimi ve durumu `runs.service.ts`'tedir.
 *
 *  - Tutar ücretsiz öğrenilir; kişi onaylamadan soru başlamaz ve onaylanandan
 *    çok kredi düşmez. Karşılanamayan tutarın bir kısmıyla da başlanmaz.
 *  - Türü dosyanın içeriği belirler; adı ve bildirilen tür dikkate alınmaz.
 *  - Dosya yalnız bellekte durur. Sağlayıcıya yalnız yönerge, soru ve dosya
 *    gider; sohbet geçmişi ve işletme verisi gitmez.
 */
import { ConflictException, ForbiddenException, Inject, Injectable, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { AiRun } from '@prisma/client';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { detectDocument } from '../finance/finance-document-storage';
import { translateText } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { shortOf } from './ai-ledger';
import type { QuoteFileDto } from './ai.dto';
import { type Answered, AiService, EFFORT, orderFor, type RunHooks } from './ai.service';
import { applyCitations } from './citations';
import { conversationScope } from './conversation-scope';
import { completionCredits } from './credits';
import { cleanAnswer, fileLimits, fileTypes, maxPrice, normalizeQuestion, PDF, PDF_MAX_PAGES, questionInput } from './file-question';
import type { Effort } from './own-key/effort';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, type AiProvider, platformError } from './provider';
import { fileLimit, prepareFile, type ReadyFile } from './question-file';

interface Choice { text: string; conversationId?: string | null; model?: string | null; effort?: string | null }

@Injectable()
export class AiFileQuestionService {
  constructor(
    private readonly db: PrismaService,
    private readonly ai: AiService,
    private readonly ownKeys: OwnKeysService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
  ) {}

  /** Ücretsiz: soru en çok kaç kredi harcar, karşılanıyor mu. Dosya gönderilmez, hiçbir şey ayrılmaz. */
  async quote(access: Access, dto: QuoteFileDto) {
    const plan = await this.plan(access, { ...dto, text: normalizeQuestion(dto.text) });
    this.assertSize(dto.size);
    this.assertType(plan.types, dto.mimeType);
    if (dto.mimeType === PDF && dto.pages && dto.pages > PDF_MAX_PAGES) throw fileLimit('PDF_PAGES', dto.pages, { max: PDF_MAX_PAGES });
    const maxCredits = plan.price({ mimeType: dto.mimeType, pages: dto.pages });
    const { balance, me } = await this.ai.creditView(access, plan.settings);
    const short = maxCredits > 0 ? shortOf(maxCredits, balance.balance, me.limit === null ? null : me.limit - me.used) : null;
    return {
      maxCredits,
      /** Hesabın kendi anahtarı: kredi düşmez, ücreti sağlayıcı alır. */
      ownKey: !!plan.own,
      model: { key: plan.model.key, label: plan.model.label },
      effort: plan.effort,
      balance,
      me,
      blocked: short?.reason ?? null,
      message: short ? translateText(await requestLanguage(), short.message) : null,
    };
  }

  /** İş açılmadan: dosyayı denetleyip hazırlar, tutarı onaylananla karşılaştırır. */
  async open(access: Access, choice: Choice, approvedCredits: number, bytes: Buffer) {
    const plan = await this.plan(access, choice);
    this.assertSize(bytes.length);
    const mimeType = this.assertType(plan.types, detectDocument(bytes)?.mime ?? '');
    const file = await prepareFile(mimeType, bytes);
    const credits = plan.price({ mimeType, pages: file.pages });
    if (credits > approvedCredits) throw priceChanged(credits);
    return { file, fileType: mimeType, approvedCredits: credits, model: plan.own ? (choice.model ?? null) : plan.model.key, effort: plan.effort };
  }

  /** İşin yanıtını hazırlar. Kredi, sağlayıcıya gidildiği kaydıyla aynı işlemde ayrılır. */
  async answer(access: Access, run: AiRun, text: string, file: ReadyFile, hooks: RunHooks): Promise<Answered> {
    const began = performance.now();
    const { settings, own, model, effort, input } = await this.plan(access, { ...run, text });
    const approved = run.approvedCredits ?? 0;
    const ask = { ...input, mimeType: file.mimeType, bytes: file.bytes };
    let holdId: string | undefined;
    if (!own) {
      const price = maxPrice(model.provider, model, input, file);
      // Onaydan sonra kendi anahtar kapandıysa ya da modelin tutarı arttıysa kişi yeniden onaylar.
      if (price.credits > approved) throw priceChanged(price.credits);
      if (file.mimeType === PDF) {
        const units = (await this.provider.countDocument?.(ask)) ?? null;
        if (units !== null && units > price.inputMax) throw fileLimit('PDF_TOKENS', units, { max: price.inputMax });
      }
      holdId = await this.ai.reserveApproved(access, settings, model, approved, hooks);
    } else await hooks.thinking(null);
    try {
      const out = own ? await this.ownKeys.run(access, own, () => own.client.askDocument(ask)) : await this.provider.askDocument!(ask);
      const content = applyCitations(cleanAnswer(out.text), []).text;
      if (!content) throw platformError('EMPTY_RESPONSE');
      return {
        content,
        sources: [],
        data: { grounding: 'document', asOf: this.ai.now().toISOString(), ...(out.truncated ? { truncated: true } : {}) },
        intent: 'document',
        model: model.key,
        credits: holdId ? completionCredits(out.inputUnits, out.outputUnits, model.creditMultiplier) : 0,
        holdId,
        capped: true,
        detail: { provider: own?.provider ?? model.provider, inputTokens: out.inputUnits || null, outputTokens: out.outputUnits || null, effort },
        scope: conversationScope(access),
        toolKey: null,
        reads: [],
        durationMs: Math.round(performance.now() - began),
      };
    } catch (e) {
      if (holdId) await this.ai.release(access, holdId);
      throw e;
    }
  }

  /** Özellik açık mı, hangi anahtar, model ve derinlikle; tutar aynı seçimden hesaplanır. */
  private async plan(access: Access, o: Choice) {
    const settings = await this.ai.assertAskable(access, { text: o.text, conversationId: o.conversationId ?? undefined });
    const off = (message: string) => new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', message });
    if (!settings.documentEnabled) throw off('Belge okuma yapay zekâ ayarlarında kapalı.');
    const own = await this.ownKeys.route(access, 'ASSISTANT');
    if (!own && !(this.provider.available && this.provider.askDocument)) throw off('Yapay zekâ sağlayıcısı tanımlı değil.');
    const saved = o.effort || !o.conversationId ? null : await this.db.run(access, (tx) => tx.aiConversation.findUnique({ where: { id: o.conversationId! }, select: { effort: true } }));
    const effort = (o.effort ?? saved?.effort ?? 'medium') as Effort;
    const model = own ? own.client.models()[0]! : this.ai.resolveModel(o.model ?? undefined, orderFor(settings, 'ASSISTANT'), 'ASSISTANT');
    const input = questionInput(model.key, o.text, effort, EFFORT[effort]);
    return {
      settings, own, model, effort, input,
      types: fileTypes(own ? own.client.readsPdf : !!this.provider.readsPdf),
      price: (file: { mimeType: string; pages?: number }) => (own ? 0 : maxPrice(model.provider, model, input, file).credits),
    };
  }

  private assertSize(size: number) {
    const max = fileLimits().maxBytes;
    if (size > max) throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(max / 1024 / 1024) }) });
  }

  private assertType(allowed: string[], mimeType: string): string {
    if (allowed.includes(mimeType)) return mimeType;
    throw new UnsupportedMediaTypeException({
      statusCode: 415,
      code: 'AI_FILE_TYPE',
      allowed,
      message: allowed.includes(PDF) ? 'Yalnız JPEG, PNG, WebP fotoğraf ya da PDF yüklenebilir.' : 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.',
    });
  }
}

const priceChanged = (maxCredits: number) =>
  new ConflictException({ statusCode: 409, code: 'AI_PRICE_CHANGED', maxCredits, message: tmsg('Bu soru en çok {azami} kredi harcayabilir; onaylanan tutar yetmiyor. Yeni tutarı onaylayın. Kredi düşülmedi.', { azami: maxCredits }) });
