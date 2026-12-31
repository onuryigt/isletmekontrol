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
import { type Answered, AiService, chosenEffort, EFFORT, orderFor, rowFor, type RunHooks } from './ai.service';
import { applyCitations } from './citations';
import { conversationScope } from './conversation-scope';
import { completionCredits } from './credits';
import { cleanAnswer, fileLimits, fileTypes, maxPrice, normalizeQuestion, PDF, PDF_MAX_PAGES, PDF_TOTAL_BYTES, questionInput, TEXT, TEXT_TOTAL_BYTES, withTexts } from './file-question';
import type { Effort } from './own-key/effort';
import { OwnKeysService } from './own-key/own-keys.service';
import { AI_PROVIDER, type AiProvider, platformError } from './provider';
import { questionFiles } from './question-files';
import { fileLimit, prepareFile, type ReadyFile } from './question-file';

/** Yüklenen dosya; `text`: ekran metin belgesi olduğunu bildirdi (içerik yine denetlenir). */
export interface Upload { bytes: Buffer; text: boolean }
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
    const files = dto.files ?? [{ mimeType: dto.mimeType!, size: dto.size!, pages: dto.pages }];
    const plan = await this.plan(access, { ...dto, text: normalizeQuestion(dto.text) }, files);
    for (const f of files) {
      this.assertSize(f.size);
      this.assertType(plan.types, f.mimeType);
      if (f.mimeType === PDF && f.pages && f.pages > PDF_MAX_PAGES) throw fileLimit('PDF_PAGES', f.pages, { max: PDF_MAX_PAGES });
    }
    this.assertTotal(plan.types, files);
    const maxCredits = plan.price(files);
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
  async open(access: Access, choice: Choice, approvedCredits: number, uploads: Upload[]) {
    const kinds = uploads.map(({ bytes, text }) => ({ bytes, size: bytes.length, mimeType: detectDocument(bytes)?.mime ?? (text ? TEXT : '') }));
    // Metin belgeleri fotoğraf ve PDF'lerden sonra numaralanır.
    kinds.sort((a, b) => Number(a.mimeType === TEXT) - Number(b.mimeType === TEXT));
    const plan = await this.plan(access, choice, kinds);
    for (const k of kinds) {
      this.assertSize(k.size);
      this.assertType(plan.types, k.mimeType);
    }
    this.assertTotal(plan.types, kinds);
    const ready: ReadyFile[] = [];
    // Fotoğraflar birlikte çözülüp belleği doldurmasın: sırayla.
    for (const k of kinds) ready.push(await prepareFile(k.mimeType, k.bytes));
    const [first, ...more] = ready as [ReadyFile, ...ReadyFile[]];
    const file: ReadyFile = more.length ? { ...first, more } : first;
    // İçlerinde PDF varsa iş PDF sayılır (girdi sayımı ona göre yapılır).
    const mimeType = kinds.some((k) => k.mimeType === PDF) ? PDF : kinds[0]!.mimeType;
    const credits = plan.price(ready);
    if (credits > approvedCredits) throw priceChanged(credits);
    return { file, fileType: mimeType, approvedCredits: credits, model: plan.own ? (choice.model ?? null) : plan.model.key, effort: plan.effort };
  }

  /** İşin yanıtını hazırlar. Kredi, sağlayıcıya gidildiği kaydıyla aynı işlemde ayrılır. */
  async answer(access: Access, run: AiRun, text: string, file: ReadyFile, hooks: RunHooks): Promise<Answered> {
    const began = performance.now();
    const { settings, own, model, effort, input } = await this.plan(access, { ...run, text }, questionFiles(file));
    const approved = run.approvedCredits ?? 0;
    const media = questionFiles(file).filter((f) => f.mimeType !== TEXT);
    const texts = questionFiles(file).filter((f) => f.mimeType === TEXT).map((f) => f.bytes);
    const more = media.slice(1);
    const ask = { ...input, question: withTexts(input.question, media.length, texts), mimeType: file.mimeType, bytes: file.bytes, ...(more.length ? { more } : {}) };
    let holdId: string | undefined;
    if (!own) {
      const price = maxPrice(model.provider, model, input, questionFiles(file));
      // Onaydan sonra kendi anahtar kapandıysa ya da modelin tutarı arttıysa kişi yeniden onaylar.
      if (price.credits > approved) throw priceChanged(price.credits);
      if (questionFiles(file).some((f) => f.mimeType === PDF)) {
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
  private async plan(access: Access, o: Choice, files: { mimeType: string }[]) {
    const settings = await this.ai.assertAskable(access, { text: o.text, conversationId: o.conversationId ?? undefined });
    const off = (message: string) => new ForbiddenException({ statusCode: 403, code: 'AI_FEATURE_OFF', message });
    if (!settings.documentEnabled) throw off('Belge okuma yapay zekâ ayarlarında kapalı.');
    const route = await this.ownKeys.route(access, 'ASSISTANT', o.model);
    // Seçilen sağlayıcı PDF okumuyorsa etkin anahtarın modeli okur.
    const own = route?.spare && !route.client.readsPdf && route.spare.client.readsPdf && files.some((f) => f.mimeType === PDF) ? route.spare : route;
    if (!own && !(this.provider.available && this.provider.askDocument)) throw off('Yapay zekâ sağlayıcısı tanımlı değil.');
    const saved = o.effort || !o.conversationId ? null : await this.db.run(access, (tx) => tx.aiConversation.findUnique({ where: { id: o.conversationId! }, select: { effort: true } }));
    const model = own ? own.client.models()[0]! : this.ai.resolveModel(o.model ?? undefined, orderFor(settings, 'ASSISTANT'), 'ASSISTANT');
    const effort = chosenEffort(model, !!own, (o.effort ?? saved?.effort ?? (own ? own.effort : rowFor(settings, 'ASSISTANT', model.key).effort) ?? 'medium') as Effort);
    const input = questionInput(model.key, o.text, effort, EFFORT[effort], files.length, files.some((f) => f.mimeType === TEXT));
    return {
      settings, own, model, effort, input,
      types: fileTypes(own ? own.client.readsPdf : !!this.provider.readsPdf),
      price: (files: { mimeType: string; size?: number; bytes?: Buffer; pages?: number }[]) => (own ? 0 : maxPrice(model.provider, model, input, files).credits),
    };
  }

  private assertSize(size: number) {
    const max = fileLimits().maxBytes;
    if (size > max) throw new PayloadTooLargeException({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE', message: tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(max / 1024 / 1024) }) });
  }

  /** PDF küçültülmeden gider; toplamı sağlayıcının istek boyutunu aşmasın. Yalnız metin belgesi bu yolla sorulmaz. */
  private assertTotal(allowed: string[], files: { mimeType: string; size: number }[]) {
    const sizeOf = (type: string) => files.reduce((sum, f) => sum + (f.mimeType === type ? f.size : 0), 0);
    if (sizeOf(PDF) > PDF_TOTAL_BYTES) throw fileLimit('PDF_BYTES', sizeOf(PDF), { max: PDF_TOTAL_BYTES });
    if (sizeOf(TEXT) > TEXT_TOTAL_BYTES) throw fileLimit('TEXT_BYTES', sizeOf(TEXT), { max: TEXT_TOTAL_BYTES });
    if (files.every((f) => f.mimeType === TEXT)) throw this.wrongType(allowed);
  }

  private assertType(allowed: string[], mimeType: string): string {
    if (mimeType === TEXT || allowed.includes(mimeType)) return mimeType;
    throw this.wrongType(allowed);
  }

  private wrongType(allowed: string[]) {
    return new UnsupportedMediaTypeException({
      statusCode: 415,
      code: 'AI_FILE_TYPE',
      allowed,
      message: allowed.includes(PDF) ? 'Yalnız JPEG, PNG, WebP fotoğraf ya da PDF yüklenebilir.' : 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.',
    });
  }
}

const priceChanged = (maxCredits: number) =>
  new ConflictException({ statusCode: 409, code: 'AI_PRICE_CHANGED', maxCredits, message: tmsg('Bu soru en çok {azami} kredi harcayabilir; onaylanan tutar yetmiyor. Yeni tutarı onaylayın. Kredi düşülmedi.', { azami: maxCredits }) });
