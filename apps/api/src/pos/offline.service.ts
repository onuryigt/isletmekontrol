/**
 * POS-10a: çevrimdışı kuyruğun sunucu tarafı (docs/pos-cevrimdisi.md §7).
 *
 * `replay`: terminalin kalıcı kuyruğundaki işlemler (adisyon açma, komut)
 * sırayla, tek tek `PosTicketsService.open` / `command` ile uygulanır; yani
 * idempotentlik (`clientOpId`), sürüm denetimi, düzenleme kirası, rol,
 * onay ve canlı olaylar normal istekle birebir aynıdır. Her işlemin sonucu
 * ayrı döner. Bir adisyonda hata olursa aynı paketteki o adisyonun sonraki
 * işlemleri uygulanmaz (`skipped`): istemci çakışmayı çözüp yeniden gönderir.
 * Beklenmeyen (HTTP olmayan) bir hatada işleme durur, kalanlar `skipped`
 * döner; yanıt yine 200'dür ki istemci kuyruğu korusun.
 *
 * `report`: cihazın eşitleme günlüğü özeti (kopma/dönüş, sayılar, test kipi)
 * saklanır, terminalin `lastSyncAt`'i güncellenir ve işlem kaydına yazılır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { type PosCashDiff, Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { rejectedValue, saveableCopy } from '../common/unsaveable-value';
import { PrismaService, type Tx } from '../db/prisma.service';
import { relayMarkStorage } from '../db/request-context';
import { tmsg } from '../i18n/msg';
import { lockOperation, OP_CLOSED, operationClosed } from './operation-close';
import { tillRefusal } from './drawer/rules';
import { AbandonPaymentDto, CashDiffDto, QueueStatusDto, ReplayDto, ReplayOpDto, SyncReportDto } from './offline.dto';
import { clampRequestedAt } from './approvals';
import { clientTime } from './offline-time';
import { jobView } from './printing/print-queue.service';
import { requestStatus } from './printing/print-terminal.service';
import { OpenTicketDto, TicketCommandDto } from './pos.dto';
import { type MemberAccess, starterName } from './members';
import { DEVICE_RETURNED, PAYMENT_ABANDONED } from './ops-policy';
import { inCashDiffText, lockPayChain, remainingChain, remainingPaymentKey, restDiffKey, restDiffs, deviceReturn } from './pay-chain';
import { requireTakePayment } from './payments';
import { OWNER_FIELDS, seesTicket } from './ticket-visibility';
import { verifyPin } from './pin-check';
import type { StaffCtx, TerminalCtx } from './pos-auth.service';
import { terminalSettings } from './profiles.service';
import { type DroppedNote, PosTicketsService, type TicketView } from './tickets.service';

export { remainingPaymentKey, restDiffKey } from './pay-chain';

export type ReplayStatus = 'ok' | 'duplicate' | 'error' | 'skipped';

/** İşlemin kimin adına ve (ana kasa aktarımında) hangi anla uygulanacağı; hata dönerse işlem uygulanmaz (o adisyonun sonrakiler `skipped`). */
export type OriginResolver = (op: ReplayOpDto, index: number) => Promise<{ ctx: StaffCtx; at?: Date | null } | { error: ReplayError; hold?: { ctx: StaffCtx; reason: HeldReason } }>;

export interface ReplayError {
  status: number;
  code?: string;
  message: string;
  /** Hatanın ek alanları: ör. `ticket` (TICKET_VERSION, TICKET_LOCKED, TICKET_CLOSED), `lock`, `tickets` (TABLE_OCCUPIED). */
  details?: Record<string, unknown>;
}

export interface ReplayResult {
  /** İşlemin `clientOpId`'si. */
  opId: string;
  status: ReplayStatus;
  ticket?: TicketView;
  /** ADD_ITEM: eklenen/birleşen üst kalemler (sırayla); tekrar gelen istekte de. */
  addedLineIds?: string[];
  /** k5-kapanis (9): sunucunun ayıkladığı kapsam dışı hazır notlar (yalnız varsa). */
  droppedNotes?: DroppedNote[];
  error?: ReplayError;
  /**
   * Kesintide yapılmış masa taşıma ya da garson değişikliği uygulanamadı (dolu masa, yetki, başka kasada taşınmış):
   * işlem çözülmüş sayılır, adisyon eski masasında ve garsonunda kalır ve arkasındaki işlemler (nakit) sürer.
   */
  dropped?: { code?: string; message: string };
  /**
   * §24: ana kasa üzerinden gelen nakit ödeme adisyona (tamamı ya da bir kısmı)
   * işlenemedi; işlenemeyen tutar kasa farkına "fazla tahsilat, iade/kontrol
   * gerekli" olarak yazıldı. İşlem çözülmüş sayılır (`status: 'ok'`), para kaybolmaz.
   */
  held?: HeldPay;
  /**
   * §24: ana kasadan gelen nakit, cihazın gördüğünden farklı (güncel) kalanla
   * işlendi. Ana kasa ekranında kısa bilgi olarak gösterilir.
   */
  rebased?: { amount: number; expectedRemaining: number | null; remaining: number; change: number };
}

/** Ana kasadan gelen ödemenin işlenemeyen kısmı (kasa farkı). */
export interface HeldPay {
  /** Adisyona işlenen tutar (0: hiç işlenmedi). */
  applied: number;
  /** Kasa farkına yazılan tutar (kısmi farkla kapatılmış kimlikte bütün farkların toplamı). */
  amount: number;
  reason: HeldReason;
  cashDiffId: string;
  /** `KEPT`: para kasada, karar bekliyor. `REFUNDED`: müşteriye geri verilmiş, ikinci kez para verilmez. */
  resolution: 'KEPT' | 'REFUNDED';
  /** Alınan nakit, bahşiş ve verilen para üstü: adisyona işlenen + bahşiş + para üstü + fark = alınan. */
  tendered?: number;
  tip?: number;
  change?: number;
}

/** Kasa farkı nedenleri (`pos_cash_diffs.reason`); ilk ikisi dışındakiler yalnız ana kasa aktarımında. */
export type HeldReason = 'TICKET_CLOSED' | 'OVERPAID' | 'UNAUTHORIZED' | 'DAY_CLOSED' | 'DRAWER_REQUIRED' | 'REJECTED' | typeof PAYMENT_ABANDONED;

/**
 * §24: ana kasadan gelen ödemenin kalıcı (yeniden denemeyle düzelmeyen) hatası. Geçici olanlar
 * (oturum, bulunamadı, zaman aşımı, sıra, bekleyen kart, sürüm, sunucu hatası) yeniden denenir.
 */
function permanentPayError(err: ReplayError): boolean {
  if (err.status < 400 || err.status >= 500 || [401, 404, 408, 429].includes(err.status)) return false;
  return !['PAYMENT_PENDING', 'TICKET_VERSION', 'TICKET_LOCKED', 'TICKET_FISCAL_LOCKED'].includes(err.code ?? '');
}

/** Aktarılan ödemenin kasa farkı notu (yönetici ekranında ve gün sonu raporunda görünür). */
export const HELD_NOTE: Record<Exclude<HeldReason, typeof PAYMENT_ABANDONED>, string> = {
  OVERPAID: 'Ana kasa üzerinden alınan nakit: fazla tahsilat, iade/kontrol gerekli.',
  TICKET_CLOSED: 'Ana kasa üzerinden alınan nakit: adisyon başka yerde kapanmış, iade/kontrol gerekli.',
  UNAUTHORIZED: 'Ana kasa üzerinden alınan nakit: personelin ya da cihazın ödeme alma yetkisi yok, yetki kontrolü gerekli.',
  DAY_CLOSED: 'Ana kasa üzerinden alınan nakit: iş günü kapanmış, iade/kontrol gerekli.',
  DRAWER_REQUIRED: 'Ana kasa üzerinden alınan nakit: kasa oturumu kapalıyken geldi, kasaya işlenmeli/kontrol gerekli.',
  REJECTED: 'Ana kasa üzerinden alınan nakit: sunucu ödemeyi kabul etmedi, iade/kontrol gerekli.',
};

/** "Alınmadı" diye kapatılmış ödemenin notu: kapatan ve kapatma saati (şubenin saatiyle). */
function abandonedNote(closed: { actorName: string; createdAt: Date }, timeZone: string): string {
  const at = new Intl.DateTimeFormat('tr-TR', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(closed.createdAt);
  return `Ana kasa üzerinden alınan nakit: ${closed.actorName} bu ödemeyi ${at} saatinde "alınmadı" diye kapatmıştı; para gerçekten alındı mı kontrol edin, iade/kontrol gerekli.`;
}

/** Kayıtlı farka eklenen kasiyer kararı, kimlik başına. */
const DECLARED_LIMIT = 5;

/** Aynı ödemenin iki yoldan eşzamanlı yazımı çözülemedi: tek kayıt hatası (paket durmaz). */
class PayRace extends Error {}

/**
 * Aynı kimliği zincir kilidini almayan bir yol (yayın sırasında çalışan eski sürüm) yazdıysa işlem bir kez
 * daha koşar; ikinci deneme kazanan kaydı görür ve aynı denetimlerden geçirir.
 */
const retryClash = <T>(work: () => Promise<T>): Promise<T> =>
  work().catch((e) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return work();
    throw e;
  });

/** Alınan nakit ve müşteriye verilen para üstü (cihazın beyanı). */
const cashOf = (body: TicketCommandDto) => {
  const due = (body.amount ?? 0) + (body.tip ?? 0);
  const tendered = typeof body.tendered === 'number' ? body.tendered : due;
  return { tendered, change: Math.max(0, tendered - due) };
};

/** Adisyon satırını kilitler. Kasadaki sıra: önce adisyon, sonra kasa oturumu ve ötekiler. */
const lockTicket = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM pos_tickets WHERE id = ${id}::uuid FOR UPDATE`;

/** Düzeltilmiş ödemede ilk yöntem: cihazın niyet kaydı onu tutar. Kimin neden düzelttiği söylenmez. */
function withOriginalMethod<P extends { edits: Prisma.JsonValue }>({ edits, ...payment }: P) {
  const [first] = (edits ?? []) as unknown as { from: { paymentMethodId: string | null } }[];
  return { ...payment, ...(first ? { originalPaymentMethodId: first.from.paymentMethodId } : {}) };
}

/** Yeniden denemeyle düzelebilen ya da istemcinin yeniden uygulayacağı ret: taşıma düşürülmez. */
const retryable = (err: ReplayError) => err.status >= 500 || [401, 408, 429].includes(err.status)
  || (err.code === 'TICKET_VERSION' && (err.details?.ticket as TicketView | undefined)?.status === 'OPEN');
const isOffline = (op: ReplayOpDto, type: TicketCommandDto['type']) => op.kind === 'COMMAND' && op.body.offline === true && (op.body as TicketCommandDto).type === type;
const isOfflineMove = (op: ReplayOpDto) => isOffline(op, 'MOVE_TABLE');
/** Kesintide yapılmış, tutarı değiştirmeyen işlem: dönüşte uygulanamazsa düşer, arkasındaki nakit durmaz. */
const droppable = (op: ReplayOpDto) => isOfflineMove(op) || isOffline(op, 'SET_WAITER');

const isPayOp = (op: ReplayOpDto) => op.kind === 'COMMAND' && (op.body as TicketCommandDto).type === 'PAY';

/** HttpException → istemciye dönen hata özeti. */
export function replayError(e: HttpException): ReplayError {
  const status = e.getStatus();
  const res = e.getResponse();
  if (typeof res === 'string') return { status, message: res };
  const { statusCode: _s, code, message, error: _e, ...rest } = res as Record<string, unknown>;
  const text = Array.isArray(message) ? message.join(' ') : typeof message === 'string' ? message : e.message;
  return { status, ...(typeof code === 'string' ? { code } : {}), message: text, ...(Object.keys(rest).length ? { details: rest } : {}) };
}

/** POS-8 `pos_check_drawer` tetikleyicisinin hatası → istemcinin çakışma kuralının anladığı 409. */
export function drawerGate(e: unknown): ReplayError | null {
  const refusal = tillRefusal(e);
  if (!refusal) return null;
  const { code, message, ...details } = refusal;
  return { status: 409, code, message, ...(Object.keys(details).length ? { details } : {}) };
}

@Injectable()
export class PosOfflineService {
  private readonly log = new Logger('PosOffline');

  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
  ) {}

  async replay(ctx: StaffCtx, dto: ReplayDto): Promise<{ results: ReplayResult[] }> {
    // Kökenli işlem yalnız ana kasanın aktarım ucundan gelir (§23.9).
    const own: OriginResolver = async (op) =>
      op.origin ? { error: { status: 400, code: 'HUB_ORIGIN_NOT_ALLOWED', message: 'Başka cihaz adına işlem yalnız ana kasa üzerinden aktarılır.' } }
        : op.approval ? { error: { status: 400, code: 'HUB_APPROVAL_NOT_ALLOWED', message: 'Onay komutun içinde gönderilir.' } } : { ctx };
    return this.apply(ctx, dto, own, null);
  }

  /**
   * Yerel merkez (§23.9): ana kasanın taşıdığı işlemler. Her işlem `origin`
   * ile çözülen cihaz ve personel adına uygulanır; ilk kez uygulanan işlemin
   * taşıyan ana kasası olayla aynı işlemde (transaction) `pos_relayed_ops`'a
   * yazılır (veritabanı tetikleyicisi). Aynı işlem başka yoldan önce geldiyse
   * `duplicate` döner ve kayıt değişmez.
   */
  replayRelayed(hub: TerminalCtx, dto: ReplayDto, origin: OriginResolver): Promise<{ results: ReplayResult[] }> {
    return this.apply(hub, dto, origin, hub.terminalId);
  }

  private async apply(owner: TerminalCtx, dto: ReplayDto, resolve: OriginResolver, relayTerminalId: string | null): Promise<{ results: ReplayResult[] }> {
    const results: ReplayResult[] = [];
    /** Bu pakette hata alan adisyonlar: sonraki işlemleri uygulanmaz. */
    const failed = new Set<string>();
    /** Bu pakette düşen taşımalar: cihaz sonraki işlemlerin sürümünü ve masasını taşıma uygulanmış gibi yazdı. */
    const missed = new Map<string, { moves: number; shown?: string; tableId: string | null }>();
    let halted = false;
    for (const [index, op] of dto.ops.entries()) {
      const opId = op.body.clientOpId;
      const ticketId = op.kind === 'OPEN' ? (op.body as OpenTicketDto).id : op.ticketId;
      if (halted || (ticketId && failed.has(ticketId))) {
        results.push({ opId, status: 'skipped' });
        continue;
      }
      try {
        const who = await resolve(op, index);
        if ('error' in who) {
          // §24: imzası geçerli ödemenin kalıcı reddi: alınan nakit kasa farkına (para izi kalır), kesin sonuç.
          if (who.hold && isPayOp(op)) {
            const held = (await this.heldBefore(who.hold.ctx, op)) ?? (await this.holdRest(who.hold.ctx, op)) ?? (await this.holdRefused(who.hold.ctx, op, who.hold.reason, who.error.code ?? 'REFUSED'));
            if (held) {
              await this.tickets.noteLatePay(who.hold.ctx, op.body as TicketCommandDto);
              results.push(held);
              continue;
            }
          }
          if (ticketId) failed.add(ticketId);
          results.push({ opId, status: 'error', error: who.error });
          continue;
        }
        const ctx = who.ctx;
        const at = who.at ?? null;
        const miss = op.kind === 'COMMAND' ? missed.get(op.ticketId!) : undefined;
        if (miss) {
          const body = op.body as TicketCommandDto;
          body.version -= miss.moves;
          if (isOfflineMove(op) && miss.shown && body.fromTableId === miss.shown) body.fromTableId = miss.tableId;
        }
        // §24: ana kasanın kasa farkına aldığı ödeme bir daha işlenmez (öteki yoldan, ör. cihazın kendi kuyruğundan gelse de).
        if (isPayOp(op)) {
          const held = (await this.heldBefore(ctx, op)) ?? (relayTerminalId ? ((await this.holdRest(ctx, op)) ?? (await this.resolvedOnDevice(ctx, op))) : null);
          if (held) {
            // Kimlik ayrıca "alınmadı" diye kapatılmışsa gerçek gönderen yine kayda geçer.
            await this.tickets.noteLatePay(ctx, op.body as TicketCommandDto);
            results.push(held);
            continue;
          }
        }
        const runBody = (body: TicketCommandDto | OpenTicketDto) => () =>
          op.kind === 'OPEN' ? this.tickets.open(ctx, body as OpenTicketDto, at) : this.tickets.command(ctx, op.ticketId!, body as TicketCommandDto, at);
        // Aktarımda taşıyan ana kasa, işlemin olayıyla aynı işlemde (transaction) yazılır (bkz. `relayMarkStorage`).
        const run = (body: TicketCommandDto | OpenTicketDto) => (relayTerminalId ? relayMarkStorage.run({ clientOpId: opId, relayTerminalId }, runBody(body)) : runBody(body)());
        // Satış kesintide yapıldı, personel metni artık düzeltemez: kaydedilemeyen karakter çıkarılıp işlem korunur.
        const exec = (body: TicketCommandDto | OpenTicketDto) =>
          run(body).catch((e) => {
            if (!(e instanceof Error) || rejectedValue(e, { body })?.code !== 'TEXT_INVALID') throw e;
            return run(saveableCopy(body));
          });
        let r: Awaited<ReturnType<typeof exec>>;
        try {
          r = await exec(op.body);
        } catch (e) {
          // §24: ana kasa üzerinden gelen nakit; para alınmıştır, ret yerine adisyona işlenir ya da kasa farkına yazılır.
          // Kimlik biz denerken kapatılıp nakdi farka yazıldıysa işlem çözülmüştür.
          if (droppable(op) && e instanceof HttpException && !retryable(replayError(e))) {
            const { code, message } = replayError(e);
            const ticket = await this.db.run({ accountId: ctx.accountId }, (tx) => this.tickets.viewIn(tx, ctx, op.ticketId!));
            // Adisyon başka kasada taşınmışsa sonraki taşıma o kararı geri almasın: çıkış masası düzeltilmez, o da düşer.
            const { fromTableId, tableId } = op.body as TicketCommandDto;
            missed.set(op.ticketId!, { moves: (miss?.moves ?? 0) + 1, shown: !isOfflineMove(op) ? miss?.shown : fromTableId === ticket.tableId ? tableId : undefined, tableId: ticket.tableId });
            results.push({ opId, status: 'ok', ticket, dropped: { ...(code ? { code } : {}), message } });
            continue;
          }
          const raced = isPayOp(op) ? await this.racedPay(ctx, op, e, !!relayTerminalId) : null;
          const held = raced ?? (relayTerminalId && isPayOp(op) ? await this.holdRelayedPay(ctx, op, e, exec) : null);
          if (!held) throw e;
          results.push(held);
          continue;
        }
        // Uygulanan taşımadan sonra adisyon gerçekten o masadadır; düşen taşımanın masası artık düzeltilmez.
        if (miss && isOfflineMove(op)) missed.set(op.ticketId!, { ...miss, shown: undefined });
        const ids = (r as { addedLineIds?: string[] }).addedLineIds;
        const added = ids?.length ? { addedLineIds: ids } : {};
        const dropped = (r as { droppedNotes?: DroppedNote[] }).droppedNotes;
        // Aynı ödeme öteki yoldan işlenmişse sonucu kayıtlı ödeme ve farktan verilir.
        const seen = r.duplicate && isPayOp(op) ? await this.recordedPay(ctx, op, !!relayTerminalId) : null;
        results.push(seen ?? { opId, status: r.duplicate ? 'duplicate' : 'ok', ticket: r.ticket, ...added, ...(dropped?.length ? { droppedNotes: dropped } : {}) });
      } catch (e) {
        if (ticketId) failed.add(ticketId);
        if (e instanceof PayRace) {
          // Tek kaydın yarışı paketi durdurmaz; kayıt görünür hata olarak kalır ve yeniden denenir.
          results.push({ opId, status: 'error', error: { status: 503, code: 'POS_HUB_PAY_RACE', message: 'Ödeme aynı anda iki yoldan geldi; kayıt yeniden denenecek.' } });
          continue;
        }
        if (e instanceof HttpException) {
          results.push({ opId, status: 'error', error: replayError(e) });
          continue;
        }
        // POS-8 veritabanı kuralı (tek uçta `DrawerErrors` çevirir): kasa kapalı / gün kapandı → 409, kuyruk durmaz.
        const gate = drawerGate(e);
        if (gate) {
          results.push({ opId, status: 'error', error: gate });
          continue;
        }
        this.log.error(`Kuyruk işlemi uygulanamadı (terminal ${owner.terminalId}, işlem ${opId}): ${(e as Error)?.stack ?? e}`);
        results.push({ opId, status: 'error', error: { status: 500, message: 'Beklenmeyen bir hata oluştu; işlem kuyrukta kaldı, yeniden denenecek.' } });
        halted = true;
      }
    }
    if (results.some((r) => r.status === 'ok' || r.status === 'duplicate')) await this.touch(owner);
    return { results };
  }

  /**
   * §24: bu ödeme daha önce (ana kasa aktarımında) tamamen kasa farkına alındı mı.
   * Ödeme satırı yoksa ve fark ödemenin tamamını kapsıyorsa işlem çözülmüştür:
   * aynı ödeme ikinci yoldan gelirse yeniden işlenmez, aynı sonuç döner.
   * (POS-10b'de kasiyerin fazla tutar için yazdığı fark ödemeden küçüktür ve
   * ardından ödeme aynı anahtarla gelir; o akış burada durmaz. Kimlik "alınmadı" diye kapatılıp
   * kalanı da farka yazılmışsa iki fark birlikte ödemenin tamamıdır. O kalan için cihazın türettiği
   * kimlik de aynı kayıtla çözülür.)
   */
  private async heldBefore(ctx: StaffCtx, op: ReplayOpDto): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId || typeof body.amount !== 'number') return null;
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const key = (clientOpId: string) => ({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } } });
      const diff = await tx.posCashDiff.findUnique(key(body.clientOpId));
      const rests = await restDiffs(tx, ctx, body.clientOpId);
      if (rests.length) return this.restHeld(tx, ctx, op, diff, rests);
      if (!diff || diff.branchId !== ctx.branchId) return null;
      if (diff.amount < (body.amount ?? 0)) return null;
      const paid = await tx.posTicketPayment.findUnique({ ...key(body.clientOpId), select: { id: true } });
      if (paid) return null;
      const ticket = await this.tickets.viewIn(tx, ctx, op.ticketId!);
      return { opId: body.clientOpId, status: 'ok' as const, ticket, held: { applied: 0, amount: diff.amount, reason: diff.reason as HeldReason, cashDiffId: diff.id, resolution: diff.resolution as HeldPay['resolution'], ...cashOf(body), tip: 0 } };
    }, { snapshot: true });
  }

  /**
   * Cihazın "kalanı işle" ile türettiği kimlikler: ödenen, farka yazılan ve ödenmemiş olanlar. Zincir
   * ödenen ya da hiç farkı olmayan kimlikte biter (sonraki kimlik ancak kısmi farkla doğar).
   */
  private async restChain(tx: Tx, ctx: StaffCtx, opId: string) {
    const chain = { amount: 0, tip: 0, diffs: 0, kept: false, unpaid: [] as string[] };
    for (const clientOpId of remainingChain(opId)) {
      const paid = await tx.posTicketPayment.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { amount: true, tip: true } });
      const diffs = await tx.posCashDiff.findMany({ where: { accountId: ctx.accountId, clientOpId: { in: [clientOpId, restDiffKey(clientOpId)] } }, select: { amount: true, resolution: true } });
      chain.diffs += diffs.reduce((sum, d) => sum + d.amount, 0);
      chain.kept ||= diffs.some((d) => d.resolution !== 'REFUNDED');
      if (paid) {
        chain.amount = paid.amount;
        chain.tip = paid.tip;
        break;
      }
      chain.unpaid.push(clientOpId);
      if (!diffs.length) break;
    }
    return chain;
  }

  /** Kimliğin kendi farkı, kalan farklar ve sonraki kimliklerin farkları tek yanıtta: hepsinin toplamı, en yakın kalan kaydın kimliği ve nedeniyle. */
  private async restHeld(tx: Tx, ctx: StaffCtx, op: ReplayOpDto, first: { amount: number; resolution: string } | null, rests: PosCashDiff[]): Promise<ReplayResult> {
    const body = op.body as TicketCommandDto;
    const chain = await this.restChain(tx, ctx, body.clientOpId);
    const amount = rests.reduce((sum, d) => sum + d.amount, (first?.amount ?? 0) + chain.diffs);
    return {
      opId: body.clientOpId,
      status: 'ok',
      ticket: await this.tickets.viewIn(tx, ctx, op.ticketId!),
      held: { applied: chain.amount, amount, reason: rests[0].reason as HeldReason, cashDiffId: rests[0].id, resolution: !chain.kept && [...(first ? [first] : []), ...rests].every((d) => d.resolution === 'REFUNDED') ? 'REFUNDED' : 'KEPT', ...cashOf(body), tip: chain.tip },
    };
  }

  /**
   * §24: ödemenin bir kısmı cihazda farka yazılmış, sonra kimlik "alınmadı" diye kapatılmış. Cihaz kalanı
   * artık bu kimlikle gönderemez; ana kasanın kopyası gelince alınan nakdin kalanı ikinci farka yazılır.
   * Cihazın o kalan için türettiği ödeme sonradan gelebilir: kimliği aynı işlemde kapatılır, nakit iki yerde görünmez.
   * Başka durumda (kapatılmamış, fark yok, kalan yok, nakit değil) null.
   */
  private async holdRest(ctx: StaffCtx, op: ReplayOpDto): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId || typeof body.amount !== 'number' || body.amount <= 0) return null;
    const ticketId = op.ticketId.toLowerCase();
    const due = body.amount + (body.tip ?? 0);
    return retryClash(() => this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const key = (clientOpId: string) => ({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } } });
      const closed = await tx.posTicketEvent.findUnique({ ...key(body.clientOpId), select: { type: true, ticketId: true, actorName: true, createdAt: true, payload: true, terminalId: true, membershipId: true } });
      if (closed?.type !== PAYMENT_ABANDONED || closed.ticketId !== ticketId || !(await this.isCashIn(tx, ctx, body.paymentMethodId))) return null;
      await lockTicket(tx, ticketId);
      await lockPayChain(tx, ctx.accountId, body.clientOpId);
      const first = await tx.posCashDiff.findUnique(key(body.clientOpId));
      if (!first || first.branchId !== ctx.branchId) return null;
      const seen = await restDiffs(tx, ctx, body.clientOpId);
      if (seen.length) return this.restHeld(tx, ctx, op, first, seen);
      const chain = await this.restChain(tx, ctx, body.clientOpId);
      const before = first.amount + chain.diffs;
      const left = due - before - chain.amount - chain.tip;
      if (left <= 0) return null;
      const rest = await this.saveHeld(tx, ctx, op, {
        clientOpId: restDiffKey(body.clientOpId), amount: left, applied: chain.amount, tipApplied: chain.tip, reason: PAYMENT_ABANDONED, cause: 'ABANDONED_PARTIAL', money: cashOf(body), closed, before,
      });
      const t = await tx.posTicket.findUniqueOrThrow({ where: { id: ticketId }, select: { version: true } });
      const { startedBy, startedByName } = (closed.payload ?? {}) as { startedBy?: string; startedByName?: string };
      for (const clientOpId of chain.unpaid) {
        if (await tx.posTicketEvent.findUnique({ ...key(clientOpId), select: { id: true } })) continue;
        await tx.posTicketEvent.create({
          data: {
            accountId: ctx.accountId, ticketId, clientOpId, type: PAYMENT_ABANDONED, versionAfter: t.version, amount: left,
            terminalId: closed.terminalId, membershipId: closed.membershipId, actorName: closed.actorName,
            payload: { amount: left, startedBy, startedByName, restOf: body.clientOpId.toLowerCase(), cashDiffId: rest.id },
          },
        });
      }
      return this.restHeld(tx, ctx, op, first, [rest]);
    }));
  }

  /**
   * §24: bu ödeme (aynı `clientOpId`) daha önce işlendi: sonuç kayıtlı ödeme satırı
   * ve varsa kasa farkından hesaplanır; yeni fark yazılmaz. Hiçbiri yoksa null.
   */
  private async recordedPay(ctx: StaffCtx, op: ReplayOpDto, relayed: boolean): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId) return null;
    if (relayed) {
      // Kısmi işlenip farkı yazılamadan kesilmiş aktarım: eksik kalan alınan nakit şimdi farka yazılır.
      const key = { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: body.clientOpId } };
      const [paid, diff] = await this.db.run({ accountId: ctx.accountId }, (tx) =>
        Promise.all([tx.posTicketPayment.findUnique({ where: key, select: { amount: true, tip: true } }), tx.posCashDiff.findUnique({ where: key, select: { id: true } })]),
      );
      const tip = body.tip ?? 0;
      const tendered = typeof body.tendered === 'number' ? body.tendered : (body.amount ?? 0) + tip;
      if (paid && !diff && typeof body.amount === 'number' && tendered >= body.amount + tip && paid.amount < body.amount)
        return this.writeHeld(ctx, op, body.amount - paid.amount, paid.amount, paid.tip, 'OVERPAID', 'PARTIAL_RESUMED', { tendered, change: tendered - body.amount - tip });
    }
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const key = { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: body.clientOpId } };
      const [paid, diff] = await Promise.all([
        tx.posTicketPayment.findUnique({ where: key, select: { amount: true, tip: true, tendered: true, change: true } }),
        tx.posCashDiff.findUnique({ where: key }),
      ]);
      if (!paid && !diff) return null;
      const ticket = await this.tickets.viewIn(tx, ctx, op.ticketId!);
      if (!diff || diff.branchId !== ctx.branchId) return { opId: body.clientOpId, status: 'duplicate' as const, ticket };
      const money = cashOf(body);
      const [applied, tip] = [paid?.amount ?? 0, paid?.tip ?? 0];
      // Tutarı olmayan istekte para üstü yalnız kayıtlardan çıkar.
      const change = typeof body.amount === 'number' ? money.change : Math.max(0, money.tendered - applied - tip - diff.amount);
      return {
        opId: body.clientOpId,
        status: 'duplicate' as const,
        ticket,
        held: { applied, amount: diff.amount, reason: diff.reason as HeldReason, cashDiffId: diff.id, resolution: diff.resolution as HeldPay['resolution'], tendered: money.tendered, tip, change },
      };
    }, { snapshot: true });
  }

  /**
   * §24: ana kasa üzerinden gelen nakit ödeme sunucuda uygulanamadı. Nakit
   * müşteriden alınmıştır, ret ile kaybolmaz:
   * - Kalan değişti ama alınan ≤ yeni kalan: ödeme güncel kalanla adisyona işlenir.
   * - Alınan > yeni kalan > 0: kalan kadarı adisyona işlenir, fazlası kasa farkı (OVERPAID).
   * - Kalan 0 / adisyon kapandı / gün kapandı / ödeme alma yetkisi yok: tamamı kasa farkı.
   * Kasa farkı `KEPT` (kasada fazla) yazılır, notu "iade/kontrol gerekli" der; panelde
   * Kasa farkı sekmesinde ve gün sonu uyarılarında görünür. Bilinmeyen hata için null (normal hata).
   */
  private async holdRelayedPay(
    ctx: StaffCtx,
    op: ReplayOpDto,
    e: unknown,
    exec: (body: TicketCommandDto) => Promise<{ ticket: TicketView; duplicate?: boolean }>,
  ): Promise<ReplayResult | null> {
    let body = op.body as TicketCommandDto;
    const amount = body.amount;
    if (!op.ticketId || typeof amount !== 'number' || amount <= 0) return null;
    // Alınan nakdin dökümü: adisyona işlenen + bahşiş + para üstü + kasa farkı = alınan.
    const tip = body.tip ?? 0;
    const tendered = typeof body.tendered === 'number' ? body.tendered : amount + tip;
    const change = Math.max(0, tendered - amount - tip);
    const money = { tendered, change };
    let err = e instanceof HttpException ? replayError(e) : drawerGate(e);
    if (!err?.code) return null;
    // Aynı ödeme bu arada öteki yoldan işlendiyse sonuç kayıtlı ödemeden hesaplanır (fark yazılmaz).
    const settled = async (r: { ticket: TicketView; duplicate?: boolean }, ok: () => ReplayResult) =>
      r.duplicate ? ((await this.recordedPay(ctx, op, true)) ?? { opId: body.clientOpId, status: 'duplicate' as const, ticket: r.ticket }) : ok();
    // Sürüm imzaya girmez (zarf alanı): ödeme kalemlere bağlı değil, güncel sürümle bir kez yeniden denenir.
    if (err.code === 'TICKET_VERSION') {
      const cur = (err.details as { ticket?: { version?: number; status?: string } } | undefined)?.ticket;
      if (typeof cur?.version !== 'number') return null;
      if (cur.status && cur.status !== 'OPEN') return this.writeHeld(ctx, op, amount + tip, 0, 0, 'TICKET_CLOSED', err.code, money);
      body = { ...body, version: cur.version } as TicketCommandDto;
      try {
        const r = await exec(body);
        return settled(r, () => ({ opId: body.clientOpId, status: 'ok', ticket: r.ticket }));
      } catch (again) {
        const raced = await this.racedPay(ctx, op, again, true);
        if (raced) return raced;
        err = again instanceof HttpException ? replayError(again) : drawerGate(again);
        if (!err?.code || err.code === 'TICKET_VERSION') throw again;
      }
    }
    const remainingOf = (x: ReplayError) => {
      const r = (x.details as { remaining?: unknown } | undefined)?.remaining;
      return typeof r === 'number' ? Math.max(0, r) : null;
    };
    let reason: HeldReason;
    if (err.code === 'POS_OFFLINE_PAY_STALE' || err.code === 'PAYMENT_EXCEEDS_REMAINING') {
      const remaining = remainingOf(err);
      if (remaining === null) return null;
      if (remaining > 0) {
        const part = Math.min(amount, remaining);
        // Kısmi: adisyona kalan kadarı, bahşiş olduğu gibi; verilen para üstü aynı kalsın diye alınan, farka giden kadar azaltılır.
        const partBody = { ...body, amount: part, expectedRemaining: remaining, tendered: tendered - (amount - part) } as TicketCommandDto;
        let done: { ticket: TicketView; duplicate?: boolean };
        try {
          done = await exec(partBody);
        } catch (again) {
          const raced = await this.racedPay(ctx, op, again, true);
          if (raced) return raced;
          // İkinci deneme de olmadıysa (kalan yine değişti) tamamı kasa farkına yazılır.
          const next = again instanceof HttpException ? replayError(again) : drawerGate(again);
          if (next?.code !== 'POS_OFFLINE_PAY_STALE' && next?.code !== 'PAYMENT_EXCEEDS_REMAINING') throw again;
          return this.writeHeld(ctx, op, amount + tip, 0, 0, 'OVERPAID', err.code, money);
        }
        if (done.duplicate) return settled(done, () => ({ opId: body.clientOpId, status: 'duplicate', ticket: done.ticket }));
        if (part === amount) {
          await this.db.run({ accountId: ctx.accountId }, (tx) =>
            audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
              action: 'pos.hub_pay_rebased',
              entityType: 'PosTicket',
              entityId: op.ticketId!,
              meta: { clientOpId: body.clientOpId, terminal: ctx.terminalName, staff: ctx.staffName, amount, tip, tendered, change, expectedRemaining: body.expectedRemaining ?? null, remaining },
            }),
          );
          return { opId: body.clientOpId, status: 'ok', ticket: done.ticket, rebased: { amount, expectedRemaining: body.expectedRemaining ?? null, remaining, change } };
        }
        return this.writeHeld(ctx, op, amount - part, part, tip, 'OVERPAID', err.code, money);
      }
      reason = 'OVERPAID';
    } else if (err.code === 'TICKET_CLOSED') reason = 'TICKET_CLOSED';
    else if (err.code === 'POS_PAYMENT_NOT_ALLOWED' || err.code === 'TERMINAL_ROLE') reason = 'UNAUTHORIZED';
    else if (err.code === 'DAY_CLOSED') reason = 'DAY_CLOSED';
    else if (err.code === 'DRAWER_REQUIRED') reason = 'DRAWER_REQUIRED';
    else if (permanentPayError(err) && (await this.isCash(ctx, body.paymentMethodId))) reason = 'REJECTED';
    else return null;
    // Hiçbir şey adisyona işlenmedi: bahşiş dahil kasada kalan nakdin tamamı farka yazılır.
    return this.writeHeld(ctx, op, amount + tip, 0, 0, reason, err.code, money);
  }

  /**
   * Kasa farkı yazar. `amount` farka giden, `applied` adisyona işlenen, `tipApplied`
   * bahşiş olarak işlenen; `money` alınan ve verilen para üstü (denetim kaydına girer).
   */
  private async writeHeld(
    ctx: StaffCtx,
    op: ReplayOpDto,
    amount: number,
    applied: number,
    tipApplied: number,
    reason: HeldReason,
    cause: string,
    money: { tendered: number; change: number },
  ): Promise<ReplayResult> {
    const body = op.body as TicketCommandDto;
    const ticketId = op.ticketId!;
    const save = () =>
      this.db.run({ accountId: ctx.accountId }, async (tx) => {
        await lockTicket(tx, ticketId);
        await lockPayChain(tx, ctx.accountId, body.clientOpId);
        // Kimlik "alınmadı" diye kapatılmışsa asıl neden odur (ret başka bir nedenle dönmüş olsa da).
        const ev = applied ? null : await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: body.clientOpId } }, select: { type: true, actorName: true, createdAt: true } });
        const closed = ev?.type === PAYMENT_ABANDONED ? ev : null;
        // Kapatılan kimliğin nakdi bu arada asıl ödemenin kalanıyla farka yazılmış olabilir.
        if (closed && (await restDiffs(tx, ctx, body.clientOpId)).length) return null;
        const diff = await this.saveHeld(tx, ctx, op, { clientOpId: body.clientOpId, amount, applied, tipApplied, reason: closed ? PAYMENT_ABANDONED : reason, cause, money, closed });
        return { diff, ticket: await this.tickets.viewIn(tx, ctx, ticketId) };
      });
    let saved: Awaited<ReturnType<typeof save>>;
    try {
      saved = await save();
    } catch (e) {
      // Aynı işlem eşzamanlı iki yoldan geldi: ilk yazılan kayıt geçerlidir.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const again = (await this.holdRest(ctx, op)) ?? (await this.recordedPay(ctx, op, false));
      if (again) return again;
      throw new PayRace();
    }
    if (!saved) {
      const held = await this.heldBefore(ctx, op);
      if (held) return held;
      throw new PayRace();
    }
    return { opId: body.clientOpId, status: 'ok', ticket: saved.ticket, held: { applied, amount, reason: saved.diff.reason as HeldReason, cashDiffId: saved.diff.id, resolution: saved.diff.resolution as HeldPay['resolution'], tendered: money.tendered, tip: tipApplied, change: money.change } };
  }

  /** Aktarılan nakdin kasa farkı satırı ve denetim kaydı; adisyon satırı kilitli olmalı. */
  private async saveHeld(
    tx: Tx,
    ctx: StaffCtx,
    op: ReplayOpDto,
    h: {
      clientOpId: string;
      amount: number;
      applied: number;
      tipApplied: number;
      reason: HeldReason;
      cause: string;
      money: { tendered: number; change: number };
      /** Kimliği "alınmadı" diye kapatan olay. */
      closed: { actorName: string; createdAt: Date } | null;
      /** Aynı ödeme için önceden yazılmış kısmi fark. */
      before?: number;
    },
  ): Promise<PosCashDiff> {
    const body = op.body as TicketCommandDto;
    const ticketId = op.ticketId!;
    const { amount, applied, tipApplied, reason, cause, money, closed } = h;
    const t = await tx.posTicket.findUnique({ where: { id: ticketId }, select: { branchId: true, number: true } });
    if (!t || t.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
    // Güvenilir bağ yoksa fark yazılır; aynı adisyonda aynı personelin başka ödemesi varsa not uyarır.
    // Kapatılan ödeme yerine hesabı başka biri yeniden tahsil etmiş olabilir: o zaman herkesin ödemesine bakılır.
    let dup = '';
    if (closed || reason === 'OVERPAID' || reason === 'TICKET_CLOSED') {
      const others = await tx.posTicketPayment.findMany({
        where: { ticketId, status: 'SUCCESS', ...(closed ? {} : { takenByMembershipId: ctx.membershipId }), NOT: { clientOpId: body.clientOpId } },
        select: { id: true, amount: true },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      if (others.length) dup = ` Olası mükerrer: aynı adisyonda ${closed ? 'alınan öteki ödemeyle' : 'aynı personelin ödemesiyle'} karşılaştırın (${others.map((p) => `${p.amount} kuruş, ödeme ${p.id.slice(0, 8)}`).join('; ')}).`;
    }
    const why = closed ? abandonedNote(closed, ctx.timezone) : HELD_NOTE[reason as keyof typeof HELD_NOTE];
    const earlier = h.before ? ` Daha önce ${h.before} kuruş kasa farkına yazılmıştı; bu kayıt kalan tutardır.` : '';
    const diff = await tx.posCashDiff.create({
      data: {
        accountId: ctx.accountId,
        businessId: ctx.businessId,
        branchId: ctx.branchId,
        terminalId: ctx.terminalId,
        ticketId,
        ticketNumber: t.number,
        clientOpId: h.clientOpId,
        paymentMethodId: body.paymentMethodId ?? null,
        amount,
        resolution: 'KEPT',
        reason,
        note: `${why}${earlier} Alınan ${money.tendered}, adisyona ${applied}, bahşiş ${tipApplied}, para üstü ${money.change}, fark ${amount} (kuruş). Personel: ${ctx.staffName ?? 'bilinmiyor'}.${dup}`,
        membershipId: ctx.membershipId,
        staffName: ctx.staffName,
        clientAt: clientTime(body.clientAt),
      },
    });
    await audit(tx, { accountId: ctx.accountId, userId: ctx.userId || null }, {
      action: 'pos.hub_pay_held',
      entityType: 'PosCashDiff',
      entityId: diff.id,
      meta: { clientOpId: body.clientOpId, ticketNumber: t.number, terminal: ctx.terminalName, staff: ctx.staffName, amount, applied, tip: tipApplied, tendered: money.tendered, change: money.change, reason, cause, ...(h.before ? { earlierDiff: h.before } : {}), ...(closed ? { abandonedBy: closed.actorName, abandonedAt: closed.createdAt.toISOString() } : {}) },
    });
    return diff;
  }

  /**
   * §24: kasiyer bu ödemenin çakışmasını cihazda zaten çözdü mü (güvenilir bağ): aynı anahtarla
   * cihazın yazdığı kasa farkı (ana kasa farkı değil) ya da POS-10b "kalanı işle, fazlasını iade et"
   * ile doğan türetilmiş anahtarlı ödeme. Öyleyse ana kasanın kopyası yeniden işlenmez, fark yazılmaz.
   */
  private async resolvedOnDevice(ctx: StaffCtx, op: ReplayOpDto): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId) return null;
    const key = body.clientOpId;
    const linked = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const diff = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: key } }, select: { id: true, createdAt: true } });
      if (diff && !(await this.writtenByHub(tx, ctx, diff))) return true;
      const next = remainingPaymentKey(key);
      return !!next && !!(await tx.posTicketPayment.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: next } }, select: { id: true } }));
    });
    if (!linked) return null;
    return (await this.recordedPay(ctx, op, false)) ?? { opId: key, status: 'duplicate', ticket: await this.db.run({ accountId: ctx.accountId }, (tx) => this.tickets.viewIn(tx, ctx, op.ticketId!), { snapshot: true }) };
  }

  /** Ödeme yoldayken kimliği kapatılmış ya da nakdi farka yazılmışsa kayıtlı sonuç; başka hatada ya da kayıt yoksa null. */
  private async racedPay(ctx: StaffCtx, op: ReplayOpDto, e: unknown, relayed: boolean): Promise<ReplayResult | null> {
    if (!(e instanceof HttpException) || replayError(e).code !== 'POS_PAYMENT_ABANDONED') return null;
    return (await this.heldBefore(ctx, op)) ?? (relayed ? ((await this.holdRest(ctx, op)) ?? (await this.resolvedOnDevice(ctx, op))) : null);
  }

  /** Farkı ana kasa kopyası mı yazdı. İz farkla aynı işlemde yazılır: işlem kaydının yalnız o anına bakılır. */
  private async writtenByHub(tx: Tx, ctx: StaffCtx, diff: { id: string; createdAt: Date }): Promise<boolean> {
    const at = diff.createdAt.getTime();
    const mark = await tx.auditLog.findFirst({
      where: { accountId: ctx.accountId, createdAt: { gte: new Date(at - 60_000), lte: new Date(at + 60_000) }, action: 'pos.hub_pay_held', entityId: diff.id },
      select: { id: true },
    });
    return !!mark;
  }

  /** Kalıcı retteki ödemenin tamamı (bahşiş dahil) kasa farkına; adisyon yoksa null (ret olarak kalır). */
  private async holdRefused(ctx: StaffCtx, op: ReplayOpDto, reason: HeldReason, cause: string): Promise<ReplayResult | null> {
    const body = op.body as TicketCommandDto;
    if (!op.ticketId || typeof body.amount !== 'number' || body.amount <= 0) return null;
    if (!(await this.isCash(ctx, body.paymentMethodId))) return null;
    const tip = body.tip ?? 0;
    const tendered = typeof body.tendered === 'number' ? body.tendered : body.amount + tip;
    try {
      return await this.writeHeld(ctx, op, body.amount + tip, 0, 0, reason, cause, { tendered, change: Math.max(0, tendered - body.amount - tip) });
    } catch (e) {
      if (e instanceof NotFoundException) return null;
      throw e;
    }
  }

  /** Yöntem bu işletmenin nakit yöntemi mi (kasa farkı yalnız nakit için). */
  private isCash(ctx: StaffCtx, methodId: string | undefined): Promise<boolean> {
    return this.db.run({ accountId: ctx.accountId }, (tx) => this.isCashIn(tx, ctx, methodId));
  }

  private async isCashIn(tx: Tx, ctx: StaffCtx, methodId: string | undefined): Promise<boolean> {
    if (!methodId) return false;
    const m = await tx.posPaymentMethod.findUnique({ where: { id: methodId }, select: { kind: true, businessId: true } });
    return m?.kind === 'CASH' && m.businessId === ctx.businessId;
  }

  /** Terminalin son eşitleme anı (sunucu saati). */
  private touch(ctx: TerminalCtx) {
    return this.db.run({ accountId: ctx.accountId }, (tx) => tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastSyncAt: new Date() } }));
  }

  async report(ctx: StaffCtx, dto: SyncReportDto): Promise<{ id: string; duplicate: boolean }> {
    try {
      return await this.saveReport(ctx, dto);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({ statusCode: 409, code: 'POS_SYNC_REPORT_ID_TAKEN', message: 'Bu rapor kimliği başka bir kayıtta kullanılmış; rapor yeni kimlikle gönderilmeli.' });
      }
      throw e;
    }
  }

  private saveReport(ctx: StaffCtx, dto: SyncReportDto): Promise<{ id: string; duplicate: boolean }> {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      if (dto.id) {
        const seen = await tx.posSyncReport.findUnique({ where: { id: dto.id }, select: { id: true, terminalId: true } });
        if (seen && seen.terminalId === ctx.terminalId) return { id: seen.id, duplicate: true };
      }
      const counts = { queued: dto.queued, sent: dto.sent, conflicts: dto.conflicts, discarded: dto.discarded ?? 0 };
      const row = await tx.posSyncReport.create({
        data: {
          ...(dto.id ? { id: dto.id } : {}),
          accountId: ctx.accountId,
          terminalId: ctx.terminalId,
          membershipId: ctx.membershipId,
          staffName: ctx.staffName,
          startedAt: new Date(dto.startedAt),
          endedAt: dto.endedAt ? new Date(dto.endedAt) : null,
          ...counts,
          test: !!dto.test,
          detail: (dto.detail ?? []).map((d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined))) as Prisma.InputJsonValue,
        },
      });
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { lastSyncAt: new Date() } });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
        action: 'pos.offline_sync',
        entityType: 'PosTerminal',
        entityId: ctx.terminalId,
        meta: { terminal: ctx.terminalName, staff: ctx.staffName, reportId: row.id, ...counts, test: !!dto.test, startedAt: dto.startedAt, endedAt: dto.endedAt ?? null },
      });
      return { id: row.id, duplicate: false };
    });
  }

  // ---- POS-10b ----

  /**
   * `GET /pos/ops/:clientOpId`: bu anahtarla işlem sunucuda uygulandı mı.
   * Yanıtı kaybolan (zaman aşımı, sayfa yenileme) ödeme yeniden denenmeden
   * önce sorulur: uygulandıysa adisyonun güncel hali ve (ödemeyse) ödeme
   * satırı döner; uygulanmadıysa `applied: false` (aynı anahtarla gönderilmesi
   * güvenlidir: sunucu tekrarı yine tek uygular). Kasa farkı yazıldıysa o da.
   * Bu işlemden doğan yazdırma işleri (`dedupeKey` = `<clientOpId>:…`) durumlarıyla.
   */
  async opStatus(ctx: StaffCtx, clientOpId: string) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const ev = await tx.posTicketEvent.findUnique({
        where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } },
        select: { ticketId: true, type: true, createdAt: true, offline: true, actorName: true, ticket: { select: { branchId: true, ...OWNER_FIELDS } } },
      });
      const diff = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } } });
      // Kalan fark: kimliğin kendi kalanı ya da (türetilmişse) asıl kimliğin kalanı.
      const [rest = null] = await restDiffs(tx, ctx, clientOpId);
      const jobs = await tx.posPrintJob.findMany({ where: { branchId: ctx.branchId, dedupeKey: { startsWith: `${clientOpId}:` } }, orderBy: { createdAt: 'asc' } });
      const names = new Map((await tx.posPrinter.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.printerId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      const printJobs = jobs.map((j) => jobView(j, names.get(j.printerId) ?? null));
      const diffView = (d: PosCashDiff | null) => (d && d.branchId === ctx.branchId ? { id: d.id, amount: d.amount, resolution: d.resolution, reason: d.reason, createdAt: d.createdAt } : null);
      const cashDiff = diffView(diff ?? rest);
      const cashDiffRest = diff ? diffView(rest) : null;
      // Başka şubenin işlemi görünmez (aynı hesapta da).
      if (!ev || ev.ticket.branchId !== ctx.branchId) return { clientOpId, applied: false as const, ...(!ev && (await operationClosed(tx, ctx.accountId, clientOpId)) ? { closed: true as const } : {}), acceptsClose: true as const, acceptsStartedBy: true as const, acceptsCashStarter: true as const, acceptsDeviceReturn: true as const, cashDiff, print: printJobs.length ? { status: requestStatus(printJobs), jobs: printJobs } : null };
      // Kişiye kapalı adisyonda (bu arada başkasına devredilmiş olabilir) paranın sonucu yine söylenir, adisyonun içeriği gelmez.
      const seen = seesTicket(ctx, ev.ticket);
      const ticket = seen ? await this.tickets.viewIn(tx, ctx, ev.ticketId) : null;
      const hidden = seen ? {} : { hidden: true as const };
      // "Alınmadı" diye kapatılmış ödeme uygulanmamıştır ve artık uygulanamaz.
      if (ev.type === PAYMENT_ABANDONED) return { clientOpId, applied: false as const, acceptsDeviceReturn: true as const, abandoned: { at: ev.createdAt, byName: ev.actorName, returnedOnDevice: await deviceReturn(tx, ev.ticketId, clientOpId) }, ticketId: ev.ticketId, ticket, ...hidden, cashDiff, ...(cashDiffRest ? { cashDiffRest } : {}), print: null };
      const row = await tx.posTicketPayment.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } }, select: { id: true, paymentMethodId: true, kind: true, name: true, amount: true, tip: true, tendered: true, change: true, status: true, offline: true, matchStatus: true, edits: true } });
      const payment = row && withOriginalMethod(row);
      const loose = seen ? await this.tickets.looseResult(tx, ev.ticketId, ev.type) : null;
      return { clientOpId, applied: true as const, type: ev.type, ticketId: ev.ticketId, appliedAt: ev.createdAt, offline: ev.offline, ticket, ...hidden, ...(loose ? { loose } : {}), payment, cashDiff, print: printJobs.length ? { status: requestStatus(printJobs), jobs: printJobs } : null };
    }, { snapshot: true });
  }

  /**
   * `POST /pos/ops/:clientOpId/close`: `applied: false` yanıtı kesin değildir, istek hâlâ yolda olabilir. Bu uç yazan
   * uçlarla (`waste`, `looseRefund`) aynı kilidi alır: işlem yazılmışsa sonucunu döner, yazılmamışsa kimliği kapatır.
   */
  async closeOperation(ctx: StaffCtx, clientOpId: string) {
    const id = clientOpId.toLowerCase();
    await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await lockOperation(tx, ctx.accountId, id);
      const seen = await tx.posTicketEvent.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: id } }, select: { id: true } });
      if (seen || (await operationClosed(tx, ctx.accountId, id))) return;
      await tx.posClosedOperation.create({ data: { accountId: ctx.accountId, clientOpId: id } });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId || null }, { action: OP_CLOSED, entityType: 'PosOperation', entityId: id, meta: { terminal: ctx.terminalName, staff: ctx.staffName } });
    });
    return this.opStatus(ctx, clientOpId);
  }

  /**
   * `POST /pos/ops/:clientOpId/abandon`: yanıtı kaybolan ödemeyi "alınmadı" diye kapatır.
   * `opStatus`un "uygulanmadı" yanıtı kesin değildir: istek hâlâ yolda olabilir. Bu uç, ödemeyle
   * aynı adisyon kilidinde ya işlenmiş ödemeyi döner ya da kimliği kapatır; sonra gelen aynı
   * ödeme 409 `POS_PAYMENT_ABANDONED` alır. Başkasının başlattığı ödemeyi onay yetkisi olan kapatır.
   * `returnedOnDevice`: çekilmiş kartın tutarı cihazdan geri verildi. Para hareketi beyan edildiği için her zaman bir
   * yetkilinin PIN'i istenir; önceden düz kapatılmış kimliğe sonradan da eklenir, geri alınmaz.
   */
  async abandonPayment(ctx: StaffCtx, clientOpId: string, dto: AbandonPaymentDto) {
    const startedBy = dto.startedByMembershipId.toLowerCase();
    const { role, starter, head } = await this.db.run({ accountId: ctx.accountId }, async (tx) => ({
      role: (await terminalSettings(tx, ctx.terminalId)).role,
      starter: await starterName(tx, ctx.accountId, startedBy),
      head: await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { id: true, number: true, branchId: true } }),
    }));
    requireTakePayment({ ctx, role });
    // İşten ayrılmış ya da hesaptan çıkarılmış kişi kapatmayı engellemez; hesapta izi olmayan kimlik kabul edilmez.
    if (!starter) throw new BadRequestException({ statusCode: 400, code: 'POS_ABANDON_STARTER_INVALID', message: tmsg('Ödemeyi başlatan kişi bu hesapta bulunamadı.') });
    let approver: MemberAccess | null = null;
    const returned = !!dto.returnedOnDevice;
    if (!dto.approval && returned) throw new ForbiddenException({ statusCode: 403, code: 'POS_ABANDON_APPROVAL_REQUIRED', message: tmsg('Tutarın ödeme cihazından iade edildiğini bir yetkili PIN ile onaylamalı.') });
    if (!dto.approval && startedBy !== ctx.membershipId && !ctx.access.coversBranch('POS_APPROVE', { id: ctx.branchId, businessId: ctx.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_ABANDON_APPROVAL_REQUIRED', message: tmsg('Bu ödemeyi başka biri başlatmış. Kapatmak için bir yetkili PIN girmeli.') });
    }
    if (dto.approval) {
      approver = await verifyPin(this.db, ctx, dto.approval.membershipId, dto.approval.pin, PAYMENT_ABANDONED, head?.branchId === ctx.branchId ? head : null);
    }
    await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await lockTicket(tx, dto.ticketId);
      const t = await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { id: true, branchId: true, number: true, version: true, total: true } });
      if (!t || t.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
      // Aynı kimlik başka adisyonda ödeniyor ya da asıl kimliğin kalanıyla kapanıyor olabilir.
      await lockPayChain(tx, ctx.accountId, clientOpId);
      const key = { accountId_clientOpId: { accountId: ctx.accountId, clientOpId } };
      // İşlenmiş ya da kapatılmış: sonuç `opStatus`tan okunur. Kasa farkı kapatmayı engellemez: tamamı farkta
      // olsa da yoldaki aynı ödeme sonradan işlenirse para iki yerde görünürdü. Yanıtta fark önceliklidir.
      const seen = await tx.posTicketEvent.findUnique({ where: key, select: { type: true, ticketId: true } });
      if (seen && !(returned && seen.type === PAYMENT_ABANDONED && seen.ticketId === t.id && !(await deviceReturn(tx, t.id, clientOpId)))) return;
      const approval = approver && (await tx.posApproval.create({
        data: {
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          branchId: ctx.branchId,
          ticketId: t.id,
          ticketNumber: t.number,
          action: PAYMENT_ABANDONED,
          amount: dto.amount,
          reasons: ['PERMISSION'],
          method: 'PIN',
          status: 'APPROVED',
          requestedByMembershipId: ctx.membershipId,
          requestedByName: ctx.staffName,
          approverMembershipId: approver.membershipId,
          approverName: approver.fullName,
          terminalId: ctx.terminalId,
          terminalName: ctx.terminalName,
          summary: `${returned ? 'Çekilen kart ödeme cihazından iade edildi, ödeme kapatıldı' : 'Ödeme "alınmadı" diye kapatıldı'}. Başlatan: ${starter}`.slice(0, 300),
          ...(clampRequestedAt(dto.approval?.requestedAt, new Date()) ?? {}),
          decidedVia: 'POS_PIN',
          snapshot: { command: PAYMENT_ABANDONED, ticketId: t.id, number: t.number, version: t.version, ticketTotal: t.total, lines: [] },
          applyStatus: 'APPLIED',
        },
      }));
      // Başlatan ve tutar cihazın beyanıdır; ödeme sonradan gelirse gerçeği `noteLatePay` yazar.
      const meta = { amount: dto.amount, startedBy, startedByName: starter, declared: ['startedBy', 'amount', ...(returned ? ['returnedOnDevice'] : [])], approvedBy: approver?.fullName ?? null };
      const event = { accountId: ctx.accountId, ticketId: t.id, versionAfter: t.version, terminalId: ctx.terminalId, membershipId: ctx.membershipId, actorName: ctx.staffName, amount: dto.amount, approvalId: approval?.id ?? null };
      // Sürüm artmaz: adisyonun kalemi ve tutarı değişmedi, kuyruktaki işlemler çakışmaya düşmesin.
      if (!seen) await tx.posTicketEvent.create({ data: { ...event, clientOpId, type: PAYMENT_ABANDONED, payload: meta } });
      if (returned) await tx.posTicketEvent.create({ data: { ...event, type: DEVICE_RETURNED, payload: { ...meta, of: clientOpId.toLowerCase() } } });
      if (approver) await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, { action: 'pos.approval_granted', entityType: 'PosTicket', entityId: t.id, meta: { action: PAYMENT_ABANDONED, amount: dto.amount, approver: approver.fullName, number: t.number } });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
        action: returned ? 'pos.payment_device_returned' : 'pos.payment_abandoned', entityType: 'PosTicket', entityId: t.id,
        meta: { terminal: ctx.terminalName, staff: ctx.staffName, ticketNumber: t.number, clientOpId: clientOpId.toLowerCase(), ...meta },
      });
    });
    return this.opStatus(ctx, clientOpId);
  }

  /**
   * Kasa farkı: kuyruktaki nakit ödeme adisyona işlenemedi (adisyon kapandı,
   * tutar değişti) ya da fazlası işlenemedi. Aynı `clientOpId` ile ikinci istek
   * ilk kaydı döner. Ödeme o anahtarla zaten işlendiyse yeni fark oluşturulmaz:
   * aynı para hem adisyona hem farka yazılmaz. Nakdi ana kasa kopyası farka yazdıysa ya da
   * nakit asıl kimliğin kalanı olarak zaten farktaysa da öyle: istemci bu kodda kaydı kuyruktan
   * siler. Var olan farkı `duplicate` dönmek yanlış olurdu: istemci "kalanı işle" seçeneğinde
   * kalanı yeni kimlikle ödeme olarak gönderirdi.
   */
  async cashDiff(ctx: StaffCtx, dto: CashDiffDto) {
    const saved = await retryClash(() => this.saveCashDiff(ctx, dto));
    if (!saved.covered) return saved;
    const { id, amount } = saved.covered;
    throw new ConflictException({ statusCode: 409, code: 'POS_OP_APPLIED', message: inCashDiffText(), cashDiffId: id, amount });
  }

  private diffConflict() {
    // POS_OP_APPLIED istemcide kuyruktan silme anlamına gelir. Başka bir
    // işleme ait sonuçla ödeme uzlaştırılmasın, şube dışı veri de dönmesin.
    return new ConflictException({ statusCode: 409, code: 'POS_CASH_DIFF_CONFLICT', message: 'İşlem kimliği farklı bir kayıtla eşleşiyor. Ödemeyi ve kasa farkını kontrol edin.' });
  }

  /**
   * Nakit kayıtlı farktayken kasiyer başka tutar ya da "iade edildi" yazdı: fark değişmez, karar farkın
   * notuna (panel raporu) ve işlem kaydına eklenir. Aynı karar bir kez, kimlik başına en çok beş kez yazılır.
   */
  private async noteDeclared(tx: Tx, ctx: StaffCtx, dto: CashDiffDto, diffId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM pos_cash_diffs WHERE id = ${diffId}::uuid FOR UPDATE`;
    const diff = await tx.posCashDiff.findUniqueOrThrow({ where: { id: diffId } });
    if (dto.amount === diff.amount && dto.resolution === diff.resolution) return;
    const clientOpId = dto.clientOpId.toLowerCase();
    const past = await tx.auditLog.findMany({
      where: { accountId: ctx.accountId, action: 'pos.cash_diff_declared', entityId: diff.id, createdAt: { gte: diff.createdAt }, meta: { path: ['clientOpId'], equals: clientOpId } },
      select: { meta: true },
      take: DECLARED_LIMIT,
    });
    const same = (m: Prisma.JsonValue) => { const x = m as { amount?: number; resolution?: string }; return x.amount === dto.amount && x.resolution === dto.resolution; };
    if (past.length >= DECLARED_LIMIT || past.some((p) => same(p.meta))) return;
    const said = dto.resolution === 'REFUNDED' ? 'müşteriye iade edildi' : 'kasada fazla kaldı';
    await tx.posCashDiff.update({ where: { id: diff.id }, data: { note: `${diff.note ?? ''} Kasada başka karar yazıldı: ${ctx.staffName}, ${dto.amount} kuruş ${said}. Yeni fark açılmadı; kontrol edin.`.trim() } });
    await audit(tx, { accountId: ctx.accountId, userId: ctx.userId || null }, {
      action: 'pos.cash_diff_declared',
      entityType: 'PosCashDiff',
      entityId: diff.id,
      meta: { clientOpId, ticketNumber: diff.ticketNumber, terminal: ctx.terminalName, staff: ctx.staffName, amount: dto.amount, resolution: dto.resolution, reason: dto.reason, note: dto.note?.trim() || null, recordedAmount: diff.amount, recordedResolution: diff.resolution },
    });
  }

  private saveCashDiff(ctx: StaffCtx, dto: CashDiffDto) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      // Ödeme ve "alınmadı" kapatmasıyla aynı kilitler: biri ötekinin sonucunu görür. İstek adisyonu
      // tanımayabilir ya da başka adisyonla gelebilir; o zaman sıraya zincir kilidi sokar.
      if (dto.ticketId) await lockTicket(tx, dto.ticketId);
      await lockPayChain(tx, ctx.accountId, dto.clientOpId);
      const methodId = dto.paymentMethodId?.toLowerCase() ?? null;
      const seen = await tx.posCashDiff.findUnique({ where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } } });
      if (seen && seen.branchId === ctx.branchId && seen.ticketId === (dto.ticketId?.toLowerCase() ?? null) && seen.paymentMethodId === methodId &&
        seen.amount === dto.amount && seen.resolution === dto.resolution && seen.reason === dto.reason) return { diff: seen, duplicate: true };
      // Cihazın kendi yazdığı farkta başka içerik çakışmadır. Farkı ana kasa kopyası yazdıysa cihaz içeriğini
      // bilemez; asıl kimliğin kalanı farktaysa nakit zaten oradadır. İkisinde de ikinci fark açılmaz.
      if (seen && (seen.branchId !== ctx.branchId || !(await this.writtenByHub(tx, ctx, seen)))) throw this.diffConflict();
      const covered = seen ?? (await restDiffs(tx, ctx, dto.clientOpId))[0];
      if (covered) {
        if (methodId && covered.paymentMethodId !== methodId) throw this.diffConflict();
        await this.noteDeclared(tx, ctx, dto, covered.id);
        return { covered };
      }
      const paid = await tx.posTicketPayment.findUnique({
        where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: dto.clientOpId } },
        select: { id: true, amount: true, paymentMethodId: true, status: true, ticketId: true, ticket: { select: { branchId: true } } },
      });
      if (paid && (paid.ticket.branchId !== ctx.branchId || (dto.ticketId && paid.ticketId !== dto.ticketId.toLowerCase()))) throw this.diffConflict();
      // Fazla tahsilatta fark önce kaydedilir. Tekrarı existingDiff karşılar.
      // Daha önce sonuçlanmış tam bir ödemenin üstüne yeni bir iade yazmayın.
      if (paid && (paid.status !== 'SUCCESS' || (dto.paymentMethodId && paid.paymentMethodId !== dto.paymentMethodId.toLowerCase())))
        throw this.diffConflict();
      if (paid) {
        throw new ConflictException({ statusCode: 409, code: 'POS_OP_APPLIED', message: 'Bu ödeme adisyona zaten işlenmiş; kasa farkı yazılmadı.', paymentId: paid.id, amount: paid.amount });
      }
      let ticketNumber: number | null = null;
      if (dto.ticketId) {
        const t = await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { branchId: true, number: true } });
        if (!t || t.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_TICKET_NOT_FOUND', message: 'Adisyon bulunamadı.' });
        ticketNumber = t.number;
      }
      const diff = await tx.posCashDiff.create({
        data: {
          accountId: ctx.accountId,
          businessId: ctx.businessId,
          branchId: ctx.branchId,
          terminalId: ctx.terminalId,
          ticketId: dto.ticketId ?? null,
          ticketNumber,
          clientOpId: dto.clientOpId,
          paymentMethodId: dto.paymentMethodId ?? null,
          amount: dto.amount,
          resolution: dto.resolution,
          reason: dto.reason,
          note: dto.note?.trim() || null,
          membershipId: ctx.membershipId,
          staffName: ctx.staffName,
          clientAt: clientTime(dto.clientAt),
        },
      });
      await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
        action: 'pos.offline_cash_diff',
        entityType: 'PosCashDiff',
        entityId: diff.id,
        meta: { terminal: ctx.terminalName, staff: ctx.staffName, ticketNumber, amount: dto.amount, resolution: dto.resolution, reason: dto.reason, clientOpId: dto.clientOpId },
      });
      return { diff, duplicate: false };
    });
  }

  /** Terminalin kuyruk özeti: gün sonunda "cihazda gönderilmemiş ödeme var" uyarısı buradan. */
  async queueStatus(ctx: StaffCtx, dto: QueueStatusDto) {
    if (dto.payments > dto.pending || (!dto.payments && dto.paymentTotal !== 0) || (!dto.pending && dto.oldestAt)) {
      throw new BadRequestException('Kuyruktaki işlem ve ödeme bilgileri tutarsız.');
    }
    if (!ctx.pairedAt) throw new ConflictException('Terminal eşlemesini kontrol edin.');
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const now = new Date();
      const result = await tx.posTerminal.updateMany({
        where: { id:ctx.terminalId, branchId:ctx.branchId, accountId:ctx.accountId, revokedAt:null,
          pairedAt:ctx.pairedAt, tokenHash:{not:null} },
        data: { queuePending: dto.pending, queuePayments: dto.payments, queuePaymentTotal: dto.paymentTotal,
          queueOldestAt: dto.oldestAt ? new Date(dto.oldestAt) : null, queueReportedAt: now,
          ...(dto.pending === 0 ? { lastSyncAt: now } : {}) },
      });
      if (!result.count) throw new ConflictException('Terminal eşlemesi değişti. Kasa bilgilerini kontrol edin.');
      return { ok: true };
    });
  }
}
