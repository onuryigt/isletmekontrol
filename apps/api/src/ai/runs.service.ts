/**
 * Arka planda yanıtlanan asistan soruları.
 *
 * Soru konuşmaya hemen yazılır, yanıt sunucuda hazırlanır; sayfa kapansa da
 * kaydolur. Kurallar:
 *  - Aynı `requestId` ikinci bir iş açmaz.
 *  - İşi tek sunucu alır; sonucu yalnız işi elinde tutan deneme yazar. Kredi
 *    ayırması yanıtla aynı işlemde kapanır, bu yüzden bir kez düşer.
 *  - Sağlayıcıya gidildiği önceden yazılır: yarıda kalan iş sağlayıcıya ikinci
 *    kez sorulmaz, kredisi geri bırakılarak başarısız biter.
 *  - Yanıt, soranın o anki yetkisiyle hazırlanır.
 *  - Sonuç, sohbeti kapatan kişiye bir kez bildirilir; ekranda görülmüşse bildirilmez.
 *  - Eklenen belgenin metni ve yüklenen dosya saklanmaz; sunucu yeniden başlarsa yeniden istenir.
 *  - Dosyalı soruda onaylanan en yüksek kredi işe yazılır; düşüm onu aşmaz.
 */
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, OnApplicationShutdown } from '@nestjs/common';
import type { AiRun } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta, onCommit, requestMetaStorage } from '../db/request-context';
import { t } from '../i18n/dictionary';
import { prepareLanguage, requestLanguage } from '../i18n/language';
import { NotificationsService } from '../notifications/notifications.service';
import { releaseCall, walletLock } from './ai-ledger';
import type { AskDto, RetryFileRunDto, RetryRunDto, StartFileRunDto, StartRunDto } from './ai.dto';
import { type Answered, AiService, messageView, type RunHooks } from './ai.service';
import { AiFileQuestionService, type Upload } from './file-question.service';
import { normalizeQuestion, PDF } from './file-question';
import type { ReadyFile } from './question-file';
import { runView } from './run-view';
import { AiToolsService } from './tools';

type Attachment = NonNullable<AskDto['attachment']>;
/** İşle birlikte yalnız bellekte taşınan ek: metin belgesi ya da hazırlanmış dosya. */
type Input = Attachment | ReadyFile;
type Failure = { code: string; message: string };
type NewRun = Pick<AiRun, 'conversationId' | 'questionId' | 'requestId' | 'requestHash'> &
  Partial<Pick<AiRun, 'tool' | 'model' | 'effort' | 'fileType' | 'fileHash' | 'approvedCredits'>>;

/** Bir kişinin aynı anda hazırlanan en çok sorusu. */
const ACTIVE_PER_PERSON = 3;
/** Bir sunucunun aynı anda hazırladığı en çok yanıt; fazlası sırada bekler. */
const PARALLEL = 8;
const HEARTBEAT_MS = 20_000;
/** Bu kadar süre haber vermeyen iş yarıda kalmıştır. */
const STALE_MS = 90_000;
/** Sağlayıcıya gitmeden yarıda kalan iş en çok bu kadar kez alınır. */
const MAX_ATTEMPTS = 3;
/** Ekran durumu bu süre içinde sorduysa kişi yanıtı bekliyordur. */
const WATCHING_MS = 10_000;
const OPEN = ['PENDING', 'RUNNING'];

const FAILED: Failure = { code: 'AI_RUN_FAILED', message: 'Yanıt hazırlanamadı. Kredi düşülmedi; yeniden deneyin.' };
const INTERRUPTED: Failure = { code: 'AI_RUN_INTERRUPTED', message: 'Yanıt yarıda kaldı. Kredi düşülmedi; yeniden deneyin.' };
const NO_ATTACHMENT: Failure = { code: 'AI_ATTACHMENT_REQUIRED', message: 'Eklenen belge saklanmaz. Yeniden denemek için belgeyi tekrar ekleyin.' };
const NO_ACCESS: Failure = { code: 'AI_ACCESS_CHANGED', message: 'Asistanı kullanma izniniz değiştiği için yanıt hazırlanmadı.' };

const OTHER_ATTACHMENT: Failure = { code: 'AI_ATTACHMENT_DIFFERENT', message: 'Yeniden denemede sorudaki belgeyi ekleyin; başka bir belge için yeni soru sorun.' };

/** İş başka bir denemeye geçti ya da silindi: bu denemenin sonucu yazılmaz. */
class RunLost extends Error {}

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const badRequest = (f: Failure) => new BadRequestException({ statusCode: 400, ...f });
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
/** Veritabanı istemcisinin hatası yazılan metni taşıyabilir: günlüğe yalnız türü düşer. */
const reason = (e: unknown) => {
  const { name, code, message } = e as Error & { code?: string };
  return name?.startsWith('Prisma') ? `${name} ${code ?? ''}`.trim() : message;
};
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });
const failureOf = (e: unknown): Failure | null => {
  if (!(e instanceof HttpException)) return null;
  const code = (e.getResponse() as { code?: unknown } | string | null);
  return { code: (typeof code === 'object' && typeof code?.code === 'string' && code.code) || FAILED.code, message: e.message };
};

/** Dosyaların özeti; tek dosyada dosyanın kendi özetidir. `any`: yeniden denemede seçim sırası değişebilir. */
function digestOf(files: Upload[], order: 'given' | 'any' = 'given'): string {
  if (!files.length || files.some((f) => !f.bytes?.length)) throw new BadRequestException('Dosya seçilmedi.');
  const all = files.map((f) => sha256(f.bytes));
  if (order === 'any') all.sort();
  return all.length === 1 ? all[0]! : hashOf(all);
}

@Injectable()
export class AiRunsService implements OnApplicationShutdown {
  private readonly logger = new Logger('AiRuns');
  /** Testler kapatır: iş kuyrukta kalır. */
  autoStart = true;
  /** Bu sunucunun elindeki işler: kimlik → hesap. */
  private readonly held = new Map<string, string>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;
  private pulse?: NodeJS.Timeout;
  /** Bekleyen ekranın sonucu göstermesi için tanınan süre; dolunca görülmemişse bildirilir. */
  noticeDelayMs = 15_000;
  private readonly notices = new Set<NodeJS.Timeout>();

  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly ai: AiService,
    private readonly tools: AiToolsService,
    private readonly notifications: NotificationsService,
    private readonly files: AiFileQuestionService,
  ) {}

  onApplicationShutdown() {
    if (this.pulse) clearInterval(this.pulse);
    for (const t of this.notices) clearTimeout(t);
  }

  // -------------------------------------------------------------------------
  // Uçlar
  // -------------------------------------------------------------------------

  async start(access: Access, dto: StartRunDto) {
    const { requestId, ...ask } = dto;
    const requestHash = hashOf([ask.conversationId ?? null, ask.text, ask.tool ?? null, ask.model ?? null, ask.effort ?? null, ask.attachment ?? null, ...(ask.editedFrom ? [ask.editedFrom] : [])]);
    const again = await this.repeated(access, requestId, requestHash);
    if (again) return this.get(access, again.id);
    await this.ai.assertAskable(access, ask);
    const topicTool = ask.tool ?? (await this.tools.match(access, ask.text));
    const id = await this.db.run(access, async (tx) => {
      const same = await this.admit(tx, access, requestId, requestHash, ask.conversationId);
      if (same) return same.id;
      const { conversationId, question } = await this.ai.writeQuestion(tx, access, ask, topicTool);
      return this.create(tx, access, { conversationId, questionId: question.id, requestId, requestHash, tool: ask.tool, model: ask.model, effort: ask.effort }, ask.attachment);
    });
    return this.get(access, id);
  }

  /** Fotoğraf ya da PDF ile soru: aynı iş düzeni; dosya ve onaylanan tutar iş açılmadan denetlenir. */
  async startFile(access: Access, dto: StartFileRunDto, files: Upload[]) {
    const { requestId, approvedCredits, conversationId } = dto;
    const text = normalizeQuestion(dto.text);
    const digest = digestOf(files);
    const requestHash = hashOf(['file', conversationId ?? null, text, dto.model ?? null, dto.effort ?? null, approvedCredits, digest, ...(dto.editedFrom ? [dto.editedFrom] : [])]);
    const again = await this.repeated(access, requestId, requestHash);
    if (again) return this.get(access, again.id);
    const { file, ...opened } = await this.files.open(access, { text, conversationId, model: dto.model, effort: dto.effort }, approvedCredits, files);
    const name = dto.fileName ?? (files.length > 1 ? t(await requestLanguage(), '{n} dosya', { n: files.length }) : t(await requestLanguage(), opened.fileType === PDF ? 'PDF belge' : 'Fotoğraf'));
    const id = await this.db.run(access, async (tx) => {
      const same = await this.admit(tx, access, requestId, requestHash, conversationId);
      if (same) return same.id;
      const { conversationId: conv, question } = await this.ai.writeQuestion(tx, access, { text, conversationId, effort: dto.effort, editedFrom: dto.editedFrom }, null, { name, type: opened.fileType, count: files.length });
      return this.create(tx, access, { ...opened, conversationId: conv, questionId: question.id, requestId, requestHash, fileHash: hashOf([question.id, digestOf(files, 'any')]) }, file);
    });
    return this.get(access, id);
  }

  /** Dosyalı sorunun yeni denemesi: aynı dosya ve yeni onay ister. */
  async retryFile(access: Access, id: string, dto: RetryFileRunDto, files: Upload[]) {
    const digest = digestOf(files);
    const requestHash = hashOf(['retry-file', id, dto.model ?? null, dto.effort ?? null, dto.approvedCredits, digest]);
    const again = await this.repeated(access, dto.requestId, requestHash);
    if (again) return this.get(access, again.id);
    const { previous, text } = await this.db.run(access, async (tx) => {
      const run = await this.mine(tx, access, id);
      const { content } = await tx.aiMessage.findUniqueOrThrow({ where: { id: run.questionId }, select: { content: true } });
      return { previous: run, text: content };
    });
    const fileHash = hashOf([previous.questionId, digestOf(files, 'any')]);
    if (previous.fileHash !== fileHash) throw badRequest(OTHER_ATTACHMENT);
    const { file, ...opened } = await this.files.open(
      access, { text, conversationId: previous.conversationId, model: dto.model ?? previous.model, effort: dto.effort ?? previous.effort }, dto.approvedCredits, files);
    return this.repeat(access, previous, { ...opened, requestId: dto.requestId, requestHash, fileHash }, dto.effort, file);
  }

  /** Aynı sorunun yeni denemesi: soru ikinci kez yazılmaz. */
  async retry(access: Access, id: string, dto: RetryRunDto) {
    const { requestId, attachment } = dto;
    const requestHash = hashOf(['retry', id, dto.model ?? null, dto.effort ?? null, attachment ?? null]);
    const again = await this.repeated(access, requestId, requestHash);
    if (again) return this.get(access, again.id);
    const previous = await this.db.run(access, async (tx) => {
      const run = await this.mine(tx, access, id);
      const question = await tx.aiMessage.findUniqueOrThrow({ where: { id: run.questionId } });
      if (question.attachmentName && !attachment) throw badRequest(NO_ATTACHMENT);
      if (attachment && (run.fileType || attachment.name !== question.attachmentName)) throw badRequest(OTHER_ATTACHMENT);
      return run;
    });
    return this.repeat(access, previous, { requestId, requestHash, tool: previous.tool, model: dto.model ?? previous.model, effort: dto.effort ?? previous.effort }, dto.effort, attachment);
  }

  /** Önceki denemenin sorusu için yeni iş; `effort` seçildiyse sohbette de saklanır. */
  private async repeat(access: Access, previous: AiRun, r: Omit<NewRun, 'conversationId' | 'questionId'>, effort: string | undefined, input?: Input) {
    const { conversationId, questionId } = previous;
    const newId = await this.db.run(access, async (tx) => {
      await this.mine(tx, access, previous.id);
      const same = await this.admit(tx, access, r.requestId, r.requestHash, conversationId);
      if (same) return same.id;
      // Yeni soru gibi yeniden deneme de sohbeti arşivden çıkarır; yoksa yanıtı okunmamış sayısında görünmezdi.
      await tx.aiConversation.update({ where: { id: conversationId }, data: { archivedAt: null, ...(effort ? { effort } : {}) } });
      return this.create(tx, access, { ...r, conversationId, questionId }, input);
    });
    return this.get(access, newId);
  }

  /** Durum: yanıt hazırsa iletisiyle birlikte. */
  async get(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const run = await this.mine(tx, access, id);
      const now = new Date();
      if (run.noticePending && now.getTime() - run.watchedAt.getTime() > WATCHING_MS / 3 && !currentRequestMeta().readOnly) await tx.aiRun.updateMany({ where: { id }, data: { watchedAt: now } });
      await prepareLanguage(tx);
      const conv = await tx.aiConversation.findUniqueOrThrow({ where: { id: run.conversationId }, select: { id: true, title: true, topic: true, effort: true } });
      const question = await tx.aiMessage.findUniqueOrThrow({ where: { id: run.questionId } });
      const answer = run.answerId ? await tx.aiMessage.findUnique({ where: { id: run.answerId } }) : null;
      const runs = await tx.aiRun.findMany({ where: { conversationId: run.conversationId, questionId: run.questionId } });
      return { ...runView(run, runs), conversation: conv, question: messageView(question), answer: answer && this.ai.visibleMessage(access, answer, runs) };
    });
  }

  // -------------------------------------------------------------------------
  // Kayıt
  // -------------------------------------------------------------------------

  private async mine(tx: Tx, access: Access, id: string): Promise<AiRun> {
    const run = await tx.aiRun.findUnique({ where: { id } });
    if (!run || run.membershipId !== access.membershipId) throw new NotFoundException('Yanıt bulunamadı.');
    return run;
  }

  private async sameRequest(tx: Tx, access: Access, requestId: string, requestHash: string) {
    const same = await tx.aiRun.findFirst({ where: { membershipId: access.membershipId, requestId } });
    if (same && same.requestHash !== requestHash) throw conflict('AI_REQUEST_REUSED', 'Bu istek kimliği başka bir soru için kullanıldı. Soruyu yeniden gönderin.');
    return same;
  }

  private repeated(access: Access, requestId: string, requestHash: string) {
    return this.db.run(access, (tx) => this.sameRequest(tx, access, requestId, requestHash));
  }

  /** Kişinin istekleri sırayla alınır; sınırlar ve yinelenen istek bu kilidin altında denetlenir. */
  private async admit(tx: Tx, access: Access, requestId: string, requestHash: string, conversationId?: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'ai-run:' + access.membershipId},0))`;
    const same = await this.sameRequest(tx, access, requestId, requestHash);
    if (same) return same;
    const open = await tx.aiRun.findMany({ where: { membershipId: access.membershipId, status: { in: OPEN } }, select: { conversationId: true } });
    if (conversationId && open.some((r) => r.conversationId === conversationId)) throw conflict('AI_RUN_ACTIVE', 'Bu sohbette bir yanıt hazırlanıyor. Bitince yeni soru sorabilirsiniz.');
    if (open.length >= ACTIVE_PER_PERSON) throw conflict('AI_RUN_LIMIT', 'Aynı anda en çok üç yanıt hazırlanır. Biri bitince yeniden deneyin.');
    return null;
  }

  private async create(tx: Tx, access: Access, r: NewRun, input?: Input) {
    // Yeni soru soran kişi önceki sonucu görmüştür.
    await tx.aiRun.updateMany({ where: { conversationId: r.conversationId, noticePending: true, finishedAt: { not: null } }, data: { noticePending: false } });
    const now = new Date();
    const { id } = await tx.aiRun.create({ data: { ...r, accountId: access.accountId, membershipId: access.membershipId, userId: access.userId, heartbeatAt: now, watchedAt: now, noticePending: true } });
    if (this.autoStart) onCommit(() => void this.process(access.accountId, id, input));
    return id;
  }

  // -------------------------------------------------------------------------
  // İş
  // -------------------------------------------------------------------------

  /**
   * İşi sırası gelince hazırlar; başka bir sunucu aldıysa hiçbir şey yapmaz.
   * Dönen: yanıt bu çağrıyla hazır oldu mu.
   */
  process(accountId: string, id: string, input?: Input): Promise<boolean> {
    // İsteğin bekleme payı ve salt okunur işareti işe geçmez.
    return this.db.trackBackground(requestMetaStorage.exit(async () => {
      this.hold(accountId, id);
      if (this.active >= PARALLEL) await new Promise<void>((go) => this.waiting.push(go));
      else this.active += 1;
      try {
        return await this.prepare(accountId, id, input);
      } catch (e) {
        this.logger.error(`Asistan yanıtı işlenemedi (${id}): ${(e as Error).message}`);
        return false;
      } finally {
        this.held.delete(id);
        const next = this.waiting.shift();
        if (next) next();
        else this.active -= 1;
      }
    }));
  }

  private hold(accountId: string, id: string) {
    this.held.set(id, accountId);
    if (this.pulse) return;
    this.pulse = setInterval(() => void this.beat(), HEARTBEAT_MS);
    this.pulse.unref();
  }

  /** Eldeki işlerin yaşadığını yazar; iş kalmayınca durur. */
  private async beat() {
    if (!this.held.size) {
      clearInterval(this.pulse);
      this.pulse = undefined;
      return;
    }
    const byAccount = new Map<string, string[]>();
    for (const [id, accountId] of this.held) byAccount.set(accountId, [...(byAccount.get(accountId) ?? []), id]);
    for (const [accountId, ids] of byAccount) {
      await this.db
        .run({ accountId }, (tx) => tx.aiRun.updateMany({ where: { id: { in: ids }, status: { in: OPEN } }, data: { heartbeatAt: new Date() } }))
        .catch((e: Error) => this.logger.warn(`Asistan işinin durumu yazılamadı: ${e.message}`));
    }
  }

  private async prepare(accountId: string, id: string, input?: Input): Promise<boolean> {
    // Kapanan sunucu yeni iş almaz; iş beklemede kalır ve sonra alınır.
    if (this.db.closing) return false;
    const claimed = await this.db.run({ accountId }, async (tx) => {
      const at = new Date();
      const n = await tx.aiRun.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'RUNNING', step: null, reading: null, startedAt: at, heartbeatAt: at, attempts: { increment: 1 } } });
      if (!n.count) return null;
      const run = await tx.aiRun.findUniqueOrThrow({ where: { id } });
      const question = await tx.aiMessage.findUniqueOrThrow({ where: { id: run.questionId } });
      const conv = await tx.aiConversation.findUniqueOrThrow({ where: { id: run.conversationId }, select: { effort: true } });
      return { run, question, effort: run.effort ?? conv.effort };
    });
    if (!claimed) return false;
    const { run, question } = claimed;
    const mine = { id, status: 'RUNNING', attempts: run.attempts };
    const step = async (tx: Tx, data: { step: string; reading?: string; holdId?: string }) => {
      const n = await tx.aiRun.updateMany({ where: mine, data: { ...data, heartbeatAt: new Date() } });
      if (!n.count) throw new RunLost();
      this.notifications.signal('ASSISTANT_REPLIES', [run.membershipId]);
    };
    let reply: Answered;
    let access: Access;
    try {
      const loaded = await this.accessService.load(run.userId, accountId);
      if (!loaded.ok || loaded.accountStatus === 'SUSPENDED' || loaded.access.membershipId !== run.membershipId || !loaded.access.has('AI_USE') || !loaded.access.moduleEnabled('AI')) return await this.fail(run, NO_ACCESS);
      access = loaded.access;
      if (question.attachmentName && !input) return await this.fail(run, NO_ATTACHMENT);
      const hooks: RunHooks = {
        askedAt: question.createdAt,
        reading: (tool) => this.db.run({ accountId }, (tx) => step(tx, { step: 'READING', reading: tool })),
        thinking: (hold) => (hold ? step(hold.tx, { step: 'THINKING', holdId: hold.holdId }) : this.db.run({ accountId }, (tx) => step(tx, { step: 'THINKING' }))),
      };
      if (input && 'bytes' in input) reply = await this.files.answer(access, run, question.content, input, hooks);
      else {
        const ask: AskDto = {
          conversationId: run.conversationId, text: question.content, tool: run.tool ?? undefined, model: run.model ?? undefined,
          effort: (claimed.effort as AskDto['effort']) ?? undefined, attachment: input,
        };
        reply = await this.ai.answer(access, ask, await this.ai.assertAskable(access, ask), hooks);
      }
    } catch (e) {
      if (e instanceof RunLost) return false;
      const known = failureOf(e);
      if (!known) this.logger.error(`Asistan yanıtı hazırlanamadı (${id}): ${reason(e)}`);
      // Kapanış işi yarıda kesti: zamanlayıcı yeniden alır ya da kapatır.
      if (!known && this.db.closing) return false;
      return this.fail(run, known ?? FAILED);
    }
    return this.finish(run, access, reply);
  }

  /** Yanıtı, krediyi ve durumu tek işlemde yazar. Kısa bir veritabanı kesintisi yanıtı düşürmez. */
  private async finish(run: AiRun, access: Access, reply: Answered): Promise<boolean> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const won = await this.db.run({ accountId: run.accountId, userId: run.userId }, async (tx) => {
          if (reply.holdId) await walletLock(tx, run.accountId);
          await this.lockConversation(tx, run.conversationId);
          const answerId = randomUUID();
          const at = new Date();
          const n = await tx.aiRun.updateMany({
            where: { id: run.id, status: 'RUNNING', attempts: run.attempts },
            data: { status: 'READY', step: null, reading: null, answerId, finishedAt: at, heartbeatAt: at },
          });
          if (!n.count) return false;
          const credits = await this.ai.writeRunAnswer(tx, access, run.conversationId, run.questionId, reply, answerId);
          if (credits) await tx.aiRun.update({ where: { id: run.id }, data: { credits } });
          this.settled(run);
          return true;
        });
        // Konuşma silindi ya da iş kapatıldı: ayrılan kredi askıda kalmasın.
        if (!won && reply.holdId) await this.release(run.accountId, reply.holdId);
        return won;
      } catch (e) {
        this.logger.error(`Asistan yanıtı kaydedilemedi (${run.id}): ${reason(e)}`);
        if (this.db.closing) return false;
        if (attempt >= 3) return this.fail(run, FAILED);
        await new Promise((r) => setTimeout(r, attempt * 500));
      }
    }
  }

  /** İşi başarısız kapatır; ayrılan kredi aynı işlemde geri bırakılır. */
  private async fail(run: Pick<AiRun, 'id' | 'accountId' | 'attempts' | 'conversationId' | 'membershipId'>, failure: Failure): Promise<false> {
    await this.db
      .run({ accountId: run.accountId }, async (tx) => {
        await walletLock(tx, run.accountId);
        await this.lockConversation(tx, run.conversationId);
        const at = new Date();
        const n = await tx.aiRun.updateMany({
          where: { id: run.id, status: { in: OPEN }, attempts: run.attempts },
          data: { status: 'FAILED', step: null, reading: null, errorCode: failure.code, error: failure.message.slice(0, 500), finishedAt: at, heartbeatAt: at },
        });
        if (!n.count) return;
        const { holdId } = await tx.aiRun.findUniqueOrThrow({ where: { id: run.id }, select: { holdId: true } });
        if (holdId) await releaseCall(tx, run.accountId, holdId, this.ai.now());
        this.settled(run);
      })
      .catch((e: Error) => this.logger.error(`Asistan işi kapatılamadı (${run.id}): ${e.message}`));
    return false;
  }

  // -------------------------------------------------------------------------
  // Bildirim
  // -------------------------------------------------------------------------

  /** İş bitti (işlemin içinde çağrılır): açık ekranlar tazelenir, bekleyen yoksa bildirim gider. */
  private settled(run: Pick<AiRun, 'id' | 'accountId' | 'membershipId'>) {
    this.notifications.signal('ASSISTANT_REPLIES', [run.membershipId]);
    onCommit(() => this.announce(run.accountId, run.id).catch((e: Error) => this.logger.error(`Asistan bildirimi gönderilemedi (${run.id}): ${e.message}`)));
  }

  /** Ekran yanıtı bekliyorsa göstermesi için kısa süre tanınır; süre dolunca hâlâ görülmemişse bildirilir. */
  private async announce(accountId: string, id: string, waited = false): Promise<void> {
    const run = await this.db.run({ accountId }, (tx) => tx.aiRun.findUnique({ where: { id } }));
    if (!run?.noticePending || !run.finishedAt) return;
    if (!waited && run.finishedAt.getTime() - run.watchedAt.getTime() < WATCHING_MS) {
      const timer = setTimeout(() => {
        this.notices.delete(timer);
        // Kapanışta kalan bildirimi zamanlayıcı gönderir.
        if (!this.db.closing) void this.db.trackBackground(this.announce(accountId, id, true)).catch((e: Error) => this.logger.error(`Asistan bildirimi gönderilemedi (${id}): ${e.message}`));
      }, this.noticeDelayMs);
      timer.unref();
      this.notices.add(timer);
      return;
    }
    const loaded = await this.accessService.load(run.userId, accountId);
    const canOpen = loaded.ok && loaded.access.membershipId === run.membershipId && loaded.access.has('AI_USE');
    await this.db.run({ accountId }, async (tx) => {
      // Sonucu yazan, gören ve toplayan aynı satırda yarışır: bildirim en çok bir kez gider.
      const n = await tx.aiRun.updateMany({ where: { id, noticePending: true }, data: { noticePending: false } });
      if (!n.count || !canOpen) return;
      const conv = await tx.aiConversation.findUniqueOrThrow({ where: { id: run.conversationId }, select: { title: true } });
      const ready = run.status === 'READY';
      await this.notifications.notifyLocalized(tx, accountId, {
        kind: ready ? 'AI_REPLY_READY' : 'AI_REPLY_FAILED',
        title: (lang) => t(lang, ready ? 'Asistan yanıtınız hazır' : 'Asistan yanıtı hazırlanamadı'),
        body: conv.title,
        entityType: 'AI_CONVERSATION',
        entityId: run.conversationId,
        link: `/panel/yapay-zeka?sekme=asistan&sohbet=${run.conversationId}&hesap=${accountId}`,
        recipients: [run.membershipId],
      });
    });
  }

  /** Silme konuşmadan işe doğru kilitler; aynı sıra izlenir. */
  private async lockConversation(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM ai_conversations WHERE id = ${id}::uuid AND account_id = app_current_account_id() FOR UPDATE`;
  }

  private async release(accountId: string, holdId: string) {
    await this.db.run({ accountId }, (tx) => releaseCall(tx, accountId, holdId, this.ai.now())).catch((e: Error) => this.logger.error(`Ayrılan kredi bırakılamadı: ${e.message}`));
  }

  // -------------------------------------------------------------------------
  // Zamanlayıcı
  // -------------------------------------------------------------------------

  /**
   * Yarıda kalan işler: sağlayıcıya gitmemişse yeniden sıraya girer, gitmişse
   * ikinci kez sorulmadan ve kredi düşmeden kapanır. Dönen: hazır olan yanıt sayısı.
   */
  async runAccount(accountId: string, now = new Date()): Promise<number> {
    const stale = await this.db.run({ accountId }, (tx) =>
      tx.aiRun.findMany({ where: { status: { in: OPEN }, heartbeatAt: { lt: new Date(now.getTime() - STALE_MS) } }, orderBy: { createdAt: 'asc' }, take: 20 }));
    let ready = 0;
    for (const run of stale) {
      if (this.held.has(run.id)) continue;
      if (run.status === 'RUNNING') {
        if (run.step === 'THINKING' || run.attempts >= MAX_ATTEMPTS) {
          await this.fail(run, INTERRUPTED);
          continue;
        }
        await this.db.run({ accountId }, (tx) => tx.aiRun.updateMany({ where: { id: run.id, status: 'RUNNING', attempts: run.attempts, step: run.step }, data: { status: 'PENDING', step: null, reading: null } }));
      }
      if (await this.process(accountId, run.id)) ready += 1;
    }
    // Biten ama ne görülen ne bildirilen sonuçlar: sunucu tam o sırada kapanmıştır.
    const silent = await this.db.run({ accountId }, (tx) =>
      tx.aiRun.findMany({ where: { noticePending: true, finishedAt: { lt: new Date(now.getTime() - 2 * this.noticeDelayMs) } }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true } }));
    for (const { id } of silent) await this.announce(accountId, id, true);
    return ready;
  }
}
