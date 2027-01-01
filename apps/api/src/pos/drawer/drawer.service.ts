import { guardPosOpening } from '../../modules/pos-operation-lock';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { PosCashMovement, PosDrawer, PosDrawerSession } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Access } from '../../access/access';
import { isDeadlock } from '../../db/pool';
import { PrismaService, Tx } from '../../db/prisma.service';
import { carriedCollections } from '../../finance/carried-collections';
import { dayOf, DENOMINATIONS, MAX_DOCUMENTS_PER_OWNER, tl } from '../../finance/finance';
import { businessToday, coveredBranch, ensureCategories, visibleBranches } from '../../finance/finance-common';
import { detectDocument, FinanceDocumentStorage } from '../../finance/finance-document-storage';
import { tmsg } from '../../i18n/msg';
import { seesCost } from '../../stock/cost-access';
import { membersWithAccess } from '../members';
import { verifyPin } from '../pin-check';
import { approversFor } from '../ticket-ops';
import type { StaffCtx } from '../pos-auth.service';
import { terminalSettings } from '../profiles.service';
import { canTakePayment } from '../settings';
import { PosEventsService } from '../events.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { requestKey } from '../printing/print-terminal.service';
import { REPORT_SECTIONS, type ReportReceiptData } from '../printing/print-types';
import { dateTime } from '../printing/receipt-render';
import { PosReceiptsService } from '../printing/receipts.service';
import { reportLanguage, reportWords } from '../printing/report-words';
import { billPrinter } from '../printing/terminal-print';
import type { DayEnd, DrawerRules, ExpenseInput, FinishDay, Movement, Opening, ReopenDay, ReportFilter, ReportPrint, Resolution, SpotCount, SpotCountDecision } from './drawer.dto';
import { TICKET_STATES } from './drawer.dto';
import { countKinds, countLines, decideSpotCount, spotCounts, type CountDetail } from './spot-counts';
import { FiscalEnd, FiscalZ, zLabel, zNumber } from './fiscal';
import { paymentBreakdown } from './breakdown';
import { expenseAction, expenseKey, findRepeat, movementKey, openingKey, refuseReused, type RepeatKey } from './repeat';
import { checks, mismatches, offlineChecks, period, type Period, pulse, report, reportArea, sales } from './report';
import { reportLists, selectCategories } from './report-lists';
import { sessionWhy } from './session-why';
import { checkEnd, conflict, countedCash, dayClosed, declaration, expected, kindCounts, money, reason, refuse, sameSession, sum, tillRequired } from './rules';
import { cashLines, countForeign } from '../foreign-cash';
import { coverAtClose, dayExpired, tillState } from './session-day';
import { cashInTill, clearTillCash, onlySession, systemTotals, tillCash, tillCashView } from './till-cash';
import { listTills, mainTill, openMinutes, overdueTill, terminalTillId, tillName, tillNames, tillScope } from './tills';
import { cashTransfer, closedTills, transferTarget } from './transfers';
import { assignMoney, dayMoney, type Late, lateRefunds, lateSum, lateView, lockUnassigned, loose, type MoneyRows, oneUnit, outsideTotals, type OutsideTotals, sessionMoney, share, type Share } from './sessions';
import { isDayClosed, unfinishedDays } from './days';
import { seesAllTickets, visibleTickets } from '../ticket-visibility';
import { type Earlier, earlierParts, reopenDay } from './day-parts';
import { dayTotals, json, saveClosing, type DayTotals, type SessionCount } from './finance';
import { currencyCode, moneyUnit } from '../../sales/currency';
import { removeStockOuts } from '../stock-out-locks';

/** Köprünün baskı onayı süresine göre bir rapor fişinin en çok satırı. */
const REPORT_MAX_LINES = 600;
/** `billPrinter` ile aynı kural. */
const REPORT_PRINTER = { kind: 'PRINTER', deviceType: { not: 'LABEL' } };

type Stats = Awaited<ReturnType<typeof report>>['stats'];
/** Hareket kaydında birim yazmaz: birden çok birimin cirosu toplanıp yazılmaz, tutar boş (0) kalır. */
const logged = (stats: Stats) => stats.currencies.length > 1 ? 0 : stats.revenue;

const missing = () => new NotFoundException('Kasa kaydı bulunamadı.');
const permission = (ctx: StaffCtx, key: string) => ctx.access.coversBranch(key, { id: ctx.branchId, businessId: ctx.businessId });
const scope = (ctx: StaffCtx) => ({ accountId: ctx.accountId, branchId: ctx.branchId });
const active = (tx: Tx, branchId: string, drawerId: string) => tx.posDrawerSession.findFirst({ where: { branchId, drawerId, closedAt: null } });

/** Bildirim işareti sunucunun iç kaydıdır, yanıta girmez. */
const sessionView = <T extends { openWarnedAt: Date | null }>({ openWarnedAt: _, ...session }: T) => session;

type System = ReturnType<typeof expected>;
const NOTHING: MoneyRows = { payments: [], refunds: [], collections: [] };
/** Sayılmış açılışın saklanan ayrıntısı. */
type Snapshot = { system: System; dayCloseId?: string; fiscalZ?: unknown; lateRefunds?: Late } & SessionCount;
type DayEndInput = { summary: Awaited<ReturnType<typeof report>>; offline: Awaited<ReturnType<typeof offlineChecks>>; print?: boolean };
const snapshotOf = (s: { snapshot: unknown }) => s.snapshot as Snapshot | null;
/** Gün sonuyla birlikte, tek sayım olarak kapanan kasa: kasaya girmeyen para da o sayımın içindedir. */
const countedWholeDay = (s: { snapshot: unknown }) => !!s.snapshot && 'byLine' in (s.snapshot as object);
/** Kasada son sayımda bırakılan para ile açılışa yazılan tutar. Fark yalnız gösterilir, hiçbir toplama girmez. */
type Carried = { previousCarryOver: number | null; openingDifference: number | null };
async function carried(tx: Tx, s: PosDrawerSession, before?: PosDrawerSession): Promise<Carried> {
  const last = before ?? await tx.posDrawerSession.findFirst({ where: { accountId: s.accountId, branchId: s.branchId, drawerId: s.drawerId, closedAt: { not: null }, openedAt: { lt: s.openedAt } },
    orderBy: { openedAt: 'desc' }, select: { carryOver: true } });
  const left = last?.carryOver ?? null;
  return { previousCarryOver: left, openingDifference: left === null ? null : s.opening - left };
}
type Till = Carried & { cashierId: string; drawerId: string; name: string; sessionId: string; cashier: string; opening: number; cash: number; carryOver: number;
  diff: SessionCount['diff']; totalDiff: number; share: Share };
const tillView = (name: string, s: PosDrawerSession, count: Pick<SessionCount, 'cash' | 'diff' | 'totalDiff'>, carryOver: number, part: Share, before: Carried): Till => ({ drawerId: s.drawerId, name,
  sessionId: s.id, cashier: s.cashier, cashierId: s.cashierId, opening: s.opening, cash: count.cash, carryOver, diff: count.diff, totalDiff: count.totalDiff, share: part, ...before });
/**
 * Gün sonunun yanıtı. Başkasının sayımı ve onu ele veren gün toplamı yalnız rapor
 * yetkisi olana gider; kasiyer kendi kasasını ve şimdi saydığını (`counted`) görür.
 */
function dayView<T extends SessionCount & { tills: Till[]; system: System; z: { note: string | null } }>(ctx: StaffCtx, { tills, ...day }: T, counted?: string) {
  const all = permission(ctx, 'POS_REPORTS_VIEW');
  const seen = tills.map(({ cashierId, ...till }) => all || cashierId === ctx.membershipId || till.sessionId === counted ? till
    : { drawerId: till.drawerId, name: till.name, sessionId: till.sessionId, cashier: till.cashier, share: till.share });
  if (seen.every(till => 'cash' in till)) return { ...day, tills: seen };
  const { cash, banks, card, mobile, denominations, diff, note, totalDiff, system, foreign, ...rest } = day;
  void [cash, banks, card, mobile, denominations, diff, note, totalDiff, system, foreign];
  // Z kaydının notu da kasaların fark nedenlerini taşır.
  return { ...rest, z: { ...day.z, note: null }, tills: seen, countHidden: true as const };
}
const countView = ({ cash, banks, card, mobile, denominations, diff, note, totalDiff, foreign }: SessionCount) => ({ cash, banks, card, mobile, denominations, diff, note, totalDiff, ...(foreign ? { foreign } : {}) });

/** Açık kasayı kim sayabilir: onay yetkisi olan ya da ödeme alabilen kasiyerin kendisi. */
const canSpotCount = (ctx: StaffCtx, cashierId?: string) =>
  permission(ctx, 'POS_APPROVE') || (cashierId === ctx.membershipId && permission(ctx, 'POS_TAKE_PAYMENT'));
/** Kasayı kapatmak, açmak ve günü bitirmek ödeme alabilen kişi ve cihaz ister. */
const canPayHere = async (tx: Tx, ctx: StaffCtx) => permission(ctx, 'POS_TAKE_PAYMENT') && canTakePayment((await terminalSettings(tx, ctx.terminalId)).role);
const holdsTill = (ctx: StaffCtx, cashierId: string) => cashierId === ctx.membershipId || permission(ctx, 'POS_MANAGE');
/** Kasa raporu; stok değerini göremeyen kişiye ikramların reçete maliyeti boş gider. */
const withCosts = <T extends { operations: { cost: number | null }[] }>(access: Access, branch: { id: string; businessId: string }, stats: T): T =>
  (seesCost(access, [branch]) ? stats : { ...stats, operations: stats.operations.map(o => ({ ...o, cost: null })) });

/** Eski gün sonu kaydında ödeme dökümü yoktur; geçmiş alanı boş verir. */
const withBreakdown = (snapshot: PosDrawerSession['snapshot']) => snapshot && { paymentBreakdown: null, ...snapshot as object };

async function lock(tx: Tx, branchId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kasa:' + branchId},0))`;
}

async function log(tx: Tx, ctx: StaffCtx, session: PosDrawerSession | null, kind: string, amount = 0, note?: string, reference?: string, detail?: object, key?: RepeatKey) {
  const kept = key ? { ...detail, request: key.content } : detail;
  await tx.posCashMovement.create({ data: { ...scope(ctx), id: key?.id, memberId: ctx.membershipId, actor: ctx.staffName, sessionId: session?.id,
    kind, amount, reason: note, reference, detail: kept ? json(kept) : undefined } });
}

/** Hareketteki toplam fark; ara sayım tek tutar, kasa kapanışı ve Z ödeme türü başına yazar. */
function countDiff(kind: string, detail: unknown): number | null {
  if (!['COUNT', 'TILL_CLOSE', 'Z'].includes(kind)) return null;
  const diff = (detail as { diff?: number | SessionCount['diff'] } | null)?.diff;
  if (diff == null) return null;
  return typeof diff === 'number' ? diff : diff.cash + diff.card + diff.mobile;
}

async function history(tx: Tx, accountId: string, branchId: string, from: Date, to: Date) {
  const createdAt = { gte: from, lt: to };
  const moves = await tx.posCashMovement.findMany({ where: { branchId, createdAt },
    select: { id: true, kind: true, amount: true, actor: true, reason: true, createdAt: true, detail: true } });
  const commands = await tx.posDeviceCommand.findMany({ where: { accountId, branchId, createdAt, reason: 'NO_SALE', type: 'DRAWER_OPEN' } });
  const terminals = await tx.posTerminal.findMany({
    where: { accountId, branchId, id: { in: commands.flatMap(c => c.requestedTerminalId ? [c.requestedTerminalId] : []) } },
    select: { id: true, name: true },
  });
  const names = new Map(terminals.map(t => [t.id, t.name]));
  // Geçmişi yalnız rapor yetkisi olan görür; sayımın, kasa kapanışının ve Z'nin farkı bu yüzden satıra yazılabilir.
  const lines = moves.map(({ detail, ...m }) => {
    const diff = countDiff(m.kind, detail);
    const transfer = (detail as { transfer?: { from: unknown; to: unknown } } | null)?.transfer;
    return { ...m, ...(diff === null ? {} : { diff }), ...(transfer ? { transfer } : {}) };
  });
  return [...lines, ...commands.map(c => ({ id: c.id, actor: c.requestedByName, amount: 0, kind: 'NO_SALE',
    status: c.status, note: c.note, errorCode: c.errorCode, terminal: names.get(c.requestedTerminalId ?? ''),
    reason: [c.note, c.status].filter(Boolean).join(' · '), createdAt: c.createdAt }))].sort((a,b) => +a.createdAt - +b.createdAt || (a.id < b.id ? -1 : 1));
}

@Injectable()
export class DrawerService {
  constructor(private db: PrismaService, private fiscal: FiscalEnd, private receipts: PosReceiptsService,
    private queue: PosPrintQueueService, private storage: FinanceDocumentStorage, private events: PosEventsService) {}

  /**
   * İşlemin yapılacağı kasa: verilmezse bu cihazın kasası. Başka kasada yalnız yönetici işlem
   * yapar. Tek kasalı şubede cihazın kasası her zaman Ana kasadır.
   */
  private async till(tx: Tx, ctx: StaffCtx, id?: string) {
    const main = await mainTill(tx, scope(ctx));
    const tills = await listTills(tx, ctx.branchId);
    const ownId = await terminalTillId(tx, ctx) ?? main.id;
    const drawer = tills.find(t => t.id === (id ?? ownId));
    if (!drawer) throw missing();
    if (drawer.id !== ownId && !permission(ctx, 'POS_MANAGE'))
      throw new ForbiddenException({ statusCode: 403, code: 'TILL_OTHER', message: tmsg('Bu cihaz başka kasaya bağlı. O kasada yalnız yönetici işlem yapabilir.') });
    return { drawer, tills, multi: tills.length > 1 };
  }

  /** `seen`: işlemin girildiği ekranda açık görünen oturum. Verilmezse bakılmaz. */
  private async current(tx: Tx, ctx: StaffCtx, drawerId?: string, seen?: string) {
    const { drawer } = await this.till(tx, ctx, drawerId);
    const s = await active(tx, ctx.branchId, drawer.id);
    if (!s) refuse({ ...tillRequired(), message: tmsg('Önce kasayı başlatın.') });
    if (!await canPayHere(tx, ctx)) throw new ForbiddenException();
    // "Kasayı devralın" demeden önce: ekran eskiyse kişi işlemi yeni kasaya yazmasın.
    sameSession(s, seen);
    if (!holdsTill(ctx, s.cashierId)) throw new ForbiddenException('Önce kasayı devralın.');
    return s;
  }

  /** Süresi dolan kasaya yeni para hareketi yazılmaz; devir ve gün sonu açık kalır. */
  private async accepting(tx: Tx, ctx: StaffCtx, session: PosDrawerSession) {
    const { site } = await period(tx, await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_TAKE_PAYMENT']), new Date());
    const till = tillState(site, session, new Date());
    if (till.expired) refuse(tillRequired(till.businessDate));
  }

  /** Kasadan para çıktı: sınırın altına inen kasanın uyarısı aynı işlemde kapanır. */
  private async cashLeft(tx: Tx, ctx: StaffCtx, session: PosDrawerSession) {
    await clearTillCash(tx, await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_TAKE_PAYMENT']), session, new Date());
  }

  status(ctx: StaffCtx) {
    return this.db.run(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_TAKE_PAYMENT']);
      const now = new Date();
      const p = await period(tx, site, now);
      const own = await terminalTillId(tx, ctx);
      const tills = await listTills(tx, ctx.branchId);
      const s = own && await active(tx, ctx.branchId, own);
      const till = s && tillState(p.site, s, now);
      const drawer = tills.length > 1 ? { drawerId: own, drawerName: tillName(tills.find(t => t.id === own)) } : {};
      return till ? { ...drawer, open: !till.expired, ...till, overdue: overdueTill(s, businessToday(p.site, now)), ...tillCashView(await tillCash(tx, site, s, now), permission(ctx, 'POS_REPORTS_VIEW')) } : { ...drawer, open: false, overdue: false };
    });
  }

  /** `drawerId`: yöneticinin bakmak istediği başka kasa. Verilmezse cihazın kasası. */
  state(ctx: StaffCtx, drawerId?: string) {
    return this.db.run(ctx, async tx => {
      const { branchId, accountId, businessId } = ctx;
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT','POS_REPORTS_VIEW']);
      const { drawer, tills, multi } = await this.till(tx, ctx, drawerId);
      const opens = await tx.posDrawerSession.findMany({ where: { accountId, branchId, closedAt: null } });
      const session = opens.find(s => s.drawerId === drawer.id) ?? null;
      const now = new Date();
      const p = await period(tx, site, now, session ? dayOf(session.businessDate) : undefined);
      const previous = await tx.cashClosing.findFirst({ where: { branchId, businessDate: { lt: new Date(p.day) } }, orderBy: { businessDate: 'desc' } });
      const days = await tx.posDrawerSession.findMany({ where: { accountId, branchId, businessDate: new Date(p.day), closedAt: { not: null } }, orderBy: { closedAt: 'desc' } });
      const closed = !session && await isDayClosed(tx, accountId, branchId, p.day);
      const parts = await earlierParts(tx, accountId, branchId, p.day);
      const lastPart = parts.days.at(-1)?.dayCloseId ? await tx.posDayClose.findFirst({ where: { accountId, branchId, id: parts.days.at(-1)!.dayCloseId! }, select: { fiscalZ: true } }) : null;
      const todays = closed ? await tx.cashClosing.findFirst({ where: { accountId, branchId, businessDate: new Date(p.day) }, select: { status: true } }) : null;
      const last = await tx.posDrawerSession.findFirst({ where: { accountId, branchId, drawerId: drawer.id, businessDate: { lte: new Date(p.day) }, closedAt: { not: null } },
        orderBy: [{ businessDate: 'desc' }, { closedAt: 'desc' }], select: { businessDate: true, carryOver: true } });
      // Gün sonu bekleyen sayımda bırakılan para, eski finans kapanışından yenidir. Çok kasada kapanış bütün kasaların toplamıdır, önerilmez.
      const counted = multi ? last : last && !(closed && dayOf(last.businessDate) === p.day) && (!previous || last.businessDate > previous.businessDate) ? last : null;
      const unmatched = await tx.posFiscalTicket.findMany({ where: { accountId, branchId, state: 'UNMATCHED' },
        select: { ticketId: true, reason: true } });
      const numbers = unmatched.length ? await tx.posTicket.findMany({ where: { accountId, branchId, id: { in: unmatched.map(t => t.ticketId) },
        closedAt: { gte: p.from, lt: p.to } }, select: { id: true, number: true }, orderBy: [{ number: 'asc' }, { id: 'asc' }] }) : [];
      const reasons = new Map(unmatched.map(t => [t.ticketId, t.reason]));
      const canReport = permission(ctx, 'POS_REPORTS_VIEW');
      const till = session && tillState(p.site, session, now);
      const people = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_TAKE_PAYMENT', site));
      const control = await checks(tx, p, now);
      const open = await this.ownOnly(tx, ctx, control.open);
      const issues = await mismatches(tx, branchId, await sales(tx, p));
      const expenses = await tx.expense.findMany({ where: { branchId, businessDate: new Date(p.day), paymentMethod: 'CASH_REGISTER', deletedAt: null, ...(multi ? { drawerSessionId: { in: session ? [session.id] : [] } } : {}) },
        select: { id: true, categoryId: true, description: true, amount: true, createdByName: true, createdAt: true, source: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
      const categories = await tx.expenseCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }] });
      const terminals = await tx.posTerminal.findMany({ where: { branchId, revokedAt: null }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
      const { counts, toDecide } = await spotCounts(tx, ctx.access, site, session ? [session] : []);
      const offline = await offlineChecks(tx, p);
      const today = businessToday(p.site, now);
      const payer = await canPayHere(tx, ctx);
      // Kasadan bağımsızdır: günün bütün kasaları aynı süreyi kullanır (docs/pos-8.md "Açık adisyonun devri").
      const expired = dayExpired(p.site, p.day, now);
      // Günün başka kasası açıksa gün bitmez.
      const openToday = opens.filter(s => dayOf(s.businessDate) === p.day);
      const tillScopeHere = await tillScope(tx, { branchId, drawerId: drawer.id });
      const own = tillScopeHere ? await checks(tx, p, now, { scope: tillScopeHere, sessionId: session?.id ?? randomUUID() }) : control;
      // Tek kasada şubeninki zaten bu kasanındır; yalnız kuyruk yinelenir.
      const ownOffline = tillScopeHere ? await offlineChecks(tx, p, tillScopeHere) : { queues: offline.queues };
      const block = await this.finishBlock(tx, p, { tillsOpen: openToday.length > 0, counted: days.length, closed, control, past: p.day < today, expired });
      const unfinished = (await unfinishedDays(tx, accountId, [branchId])).map(d => d.businessDate).filter(d => d < today && !opens.some(s => dayOf(s.businessDate) === d));
      const late = session ? await tx.posTicketPayment.findMany({ where: { accountId, drawerSessionId: session.id, offline: true, status: 'SUCCESS',
        clientAt: { lt: session.openedAt } }, select: { kind: true, amount: true, tip: true } }) : [];
      const canReopenDay = closed && parts.days.length > 0 && p.day === today && payer && todays?.status !== 'APPROVED';
      // Alanın varlığı `expected` desteğini gösterir; ekran gördüğü günü ve bölümü geri yollar.
      const needsApproval = !permission(ctx, 'POS_MANAGE');
      const dayReopen = canReopenDay && { day: p.day, part: parts.days.at(-1)!.part, needsApproval,
        approvers: needsApproval ? await approversFor(tx, ctx, 'POS_MANAGE') : [] };
      const expectedCash = session && canReport ? (await cashInTill(tx, p, session)).cash : undefined;
      return { id: drawer.id, session: session && { ...sessionView(session), overdue: overdueTill(session, today), openedMinutes: openMinutes(session, now), ...await carried(tx, session) },
        spotCounts: counts.map(c => c.view), spotCountKinds: await countKinds(tx, accountId, businessId), foreignCurrencies: (await tx.posCurrencyRate.findMany({ where: { businessId }, select: { code: true }, orderBy: { code: 'asc' } })).map(r => r.code).filter(c => c !== currencyCode(ctx.currency)), spotCountsToDecide: toDecide, currency: currencyCode(ctx.currency), day: p.day, timezone: site.tz, from: p.from, to: p.to, closed, till,
        fiscalZ: closed ? lastPart?.fiscalZ ?? days.map(d => snapshotOf(d)?.fiscalZ).find(Boolean) : undefined,
        unmatched: numbers.map(t => ({ ...t, reason: reasons.get(t.id) })), suggested: (counted ?? (multi ? null : previous))?.carryOver ?? null,
        canReport, canSpotCount: !!session && canSpotCount(ctx, session.cashierId), acceptsRequestId: true, acceptsSessionId: true, canOpenDrawer: permission(ctx, 'POS_CASH_DRAWER'), canApprove: permission(ctx, 'POS_APPROVE'),
        people: people.map(m => ({ id: m.membershipId, name: m.fullName, approve: m.access.coversBranch('POS_APPROVE', site) })),
        terminals, control: { ...control, open, issues: issues.length, offline }, expenses, categories, denominations: DENOMINATIONS,
        timeline: canReport ? await history(tx, accountId, branchId, p.from, p.to) : [],
        drawer: { id: drawer.id, name: tillName(drawer), main: drawer.main }, multi, part: session?.part ?? (closed ? Math.max(1, parts.part - 1) : parts.part),
        canReopenDay, ...(dayReopen ? { dayReopen } : {}), reopened: parts.days.filter(d => d.reopenedAt).map(d => ({ part: d.part, at: d.reopenedAt, by: d.reopenedBy, reason: d.reopenReason })),
        tills: tills.map(d => {
          const s = opens.find(x => x.drawerId === d.id);
          return { id: d.id, name: tillName(d), main: d.main, countedToday: days.filter(x => x.drawerId === d.id).length, session: s ? { id: s.id, cashier: s.cashier,
            openedAt: s.openedAt, businessDate: dayOf(s.businessDate), overdue: overdueTill(s, today) } : null };
        }),
        canFinishDay: !openToday.length && !closed && days.length > 0, finishBlock: block, carriesOpenTickets: expired,
        canCloseTill: !!session && payer && holdsTill(ctx, session.cashierId), canFinalizeDay: payer,
        unfinishedDays: unfinished, carryOpenTicketDays: unfinished.filter(d => dayExpired(p.site, d, now)),
        tillControl: { pending: own.pending, pendingVoid: own.pendingVoid, couriers: own.couriers, offline: ownOffline,
          lateOffline: { count: late.length, cash: sum(late, y => y.kind === 'CASH' ? y.amount : 0) } },
        ...(canReport ? await this.reportChoices(tx, accountId, branchId) : {}),
        ...(expectedCash === undefined ? {} : { expectedCash }),
        ...(session ? tillCashView(await tillCash(tx, site, session, now, expectedCash), canReport) : {}) };
    });
  }

  /** Raporun yazıcı ve salon seçenekleri. */
  private async reportChoices(tx: Tx, accountId: string, branchId: string) {
    const where = { accountId, branchId, archivedAt: null };
    const printers = await tx.posPrinter.findMany({ where: { ...where, ...REPORT_PRINTER }, orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, isDefault: true } });
    const areas = await tx.posArea.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true } });
    return { reportPrinters: printers, reportAreas: areas, reportTicketStates: TICKET_STATES };
  }

  /** İstekte seçilen yazıcı; seçilmediyse boş. Etiket yazıcısı ve mutfak ekranı rapor basmaz. */
  private async chosenPrinter(tx: Tx, ctx: StaffCtx, id?: string | null) {
    if (!id) return null;
    const printer = await tx.posPrinter.findFirst({ where: { ...scope(ctx), id, archivedAt: null, ...REPORT_PRINTER } });
    if (!printer) throw new BadRequestException({ statusCode: 400, code: 'POS_PRINTER_INVALID', message: tmsg('Seçilen yazıcı bu şubede bulunamadı ya da rapor basamaz.') });
    return printer;
  }

  /** Gün sonunun önündeki ilk engel; sıra `finish` ile aynıdır. */
  /** Başkasının adisyonunu göremeyen kişiye onun tutarı ve sahibi gitmez; satır, günün neden bitmediğini anlatmak için kalır. */
  private async ownOnly(tx: Tx, ctx: StaffCtx, open: Awaited<ReturnType<typeof checks>>['open']) {
    if (seesAllTickets(ctx) || !open.length) return open;
    const own = new Set((await tx.posTicket.findMany({ where: { id: { in: open.map(t => t.id) }, ...visibleTickets(ctx) }, select: { id: true } })).map(t => t.id));
    return open.map(t => own.has(t.id) ? t : { ...t, total: 0, unpaid: 0, terminalId: null, memberId: null, hidden: true });
  }

  private async finishBlock(tx: Tx, p: Period, { tillsOpen, counted, closed, control, past, expired }: { tillsOpen: boolean; counted: number; closed: boolean;
    control: Awaited<ReturnType<typeof checks>>; past: boolean; expired: boolean }) {
    if (closed) return 'DAY_CLOSED';
    if (tillsOpen) return 'TILLS_OPEN';
    if (!counted) return 'NO_SESSION';
    if (control.pending || control.pendingVoid) return 'PENDING_PAYMENTS';
    if (control.couriers) return 'COURIER_CASH_PENDING';
    if (control.approvals) return 'PENDING_APPROVALS';
    if (control.open.length && !expired) return 'OPEN_TICKETS';
    return (await loose(tx, p, past)).uncounted.count ? 'UNCOUNTED_PAYMENTS' : null;
  }

  open(ctx: StaffCtx, id: string, body: Opening) {
    const key = openingKey(id, body);
    return refuseReused(this.db.run(ctx, async tx => {
      const { branchId, accountId, businessId, terminalId } = ctx;
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT']);
      if (!canTakePayment((await terminalSettings(tx, terminalId)).role)) throw new ForbiddenException();
      await lock(tx, branchId);
      const { multi } = await this.till(tx, ctx, id);
      const repeat = await findRepeat(tx, branchId, key, async () => true);
      if (repeat) {
        // Kasa bu arada sayılmış olabilir: yalnız açılışta yazılan alanlar döner, sayım ve fark dönmez.
        const first = await tx.posDrawerSession.findUniqueOrThrow({ where: { id: repeat.sessionId! },
          select: { id: true, drawerId: true, businessDate: true, opening: true, openedAt: true } });
        return { ...first, duplicate: true };
      }
      const now = new Date();
      const p = await period(tx, site, now);
      const { day } = p;
      const open = await active(tx, branchId, id);
      if (open) {
        const till = tillState(p.site, open, now);
        conflict('ALREADY_OPEN', till.expired ? tillRequired(till.businessDate).message : multi ? tmsg('Bu kasa zaten açık.') : tmsg('Şubede açık bir kasa var.'), { ...till, cashier: open.cashier });
      }
      if (await isDayClosed(tx, accountId, branchId, day)) refuse(dayClosed(day));
      await ensureCategories(tx, accountId, businessId);
      await guardPosOpening(tx,ctx);
      // Birim değişikliğiyle sıraya girer: açılan kasa ya görülür ya da yeni birimde açılır.
      await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR SHARE`;
      const s = await tx.posDrawerSession.create({ data: { ...scope(ctx), drawerId: id, terminalId, cashierId: ctx.membershipId,
        cashier: ctx.staffName, openedBy: ctx.staffName, openedAt: now, businessDate: new Date(day), opening: body.opening,
        part: (await earlierParts(tx, accountId, branchId, day)).part } });
      await log(tx, ctx, s, 'OPEN', s.opening, undefined, undefined, undefined, key);
      return sessionView(s);
    }));
  }

  /** Yanıtı kaybolan isteğin sonucu; hiçbir şey yazmaz. Kasa kilidi, o anda süren isteğin bitmesini bekletir. */
  requestResult(ctx: StaffCtx, clientRequestId: string) {
    return this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      if (!await canPayHere(tx, ctx)) throw new ForbiddenException();
      const row = await tx.posCashMovement.findFirst({ where: { id: clientRequestId, branchId: ctx.branchId }, select: { kind: true, amount: true, createdAt: true, sessionId: true, reference: true, detail: true } });
      if (!row) return { recorded: false };
      const { reference, detail, ...saved } = row;
      const transfer = await transferTarget(tx, ctx.branchId, { kind: saved.kind, reference, detail });
      return { recorded: true, ...saved, ...(transfer ? { transfer } : {}) };
    });
  }

  move(ctx: StaffCtx, id: string, body: Movement) {
    const key = movementKey(id, body);
    return refuseReused(this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      // Kasa bu arada devredilmiş ya da kapanmış olabilir; tekrar bu yüzden açık kasadan önce aranır.
      if (await findRepeat(tx, ctx.branchId, key, () => canPayHere(tx, ctx))) return { ok: true, duplicate: true };
      const session = await this.current(tx, ctx, id, body.sessionId);
      const why = reason(body.reason);
      if (body.kind === 'HANDOVER') {
        if (!body.cashierId || session.cashierId === body.cashierId) throw new BadRequestException('Yeni kasiyeri seçin.');
        const [person] = await membersWithAccess(tx, ctx.accountId, { ids: [body.cashierId] });
        if (!person?.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) throw missing();
        await tx.posDrawerSession.update({ where: { id: session.id }, data: { cashierId: body.cashierId, cashier: person.fullName, terminalId: ctx.terminalId } });
        await log(tx, ctx, session, body.kind, 0, session.cashier + ' → ' + person.fullName + ' · ' + why, body.cashierId, undefined, key);
      } else {
        if (!body.amount) throw new BadRequestException('Pozitif tutar girin.');
        await this.accepting(tx, ctx, session);
        if (body.kind === 'TRANSFER') {
          const { target, reference, detail } = await cashTransfer(tx, session, body, key?.id);
          await log(tx, ctx, session, 'OUT', body.amount, why, reference, detail, key);
          await log(tx, ctx, target, 'IN', body.amount, why, reference, detail);
        } else await log(tx, ctx, session, body.kind, body.amount, why, undefined, undefined, key);
        await this.cashLeft(tx, ctx, session);
      }
      return { ok: true };
    }));
  }

  /** Ara sayımın kararı, kasa ekranından. */
  decideCount(ctx: StaffCtx, countId: string, body: SpotCountDecision) {
    return this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      return decideSpotCount(tx, ctx.access, { id: ctx.branchId, businessId: ctx.businessId }, countId, body, async () => ctx.staffName);
    });
  }

  /** Aynı karar, panelden. */
  decideCountInPanel(access: Access, branchId: string, countId: string, body: SpotCountDecision) {
    return this.db.run(access, async tx => {
      const site = await coveredBranch(tx, access, branchId, ['POS_APPROVE']);
      await lock(tx, branchId);
      return decideSpotCount(tx, access, site, countId, body, async () =>
        (await tx.membership.findUniqueOrThrow({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } })).user.fullName);
    });
  }

  /** Ara sayım: kasayı kapatmaz, beklenen parayı ve gün sonunu değiştirmez; yalnız kaydeder. */
  spotCount(ctx: StaffCtx, id: string, body: SpotCount) {
    return refuseReused(this.db.run(ctx, async tx => {
      const { branchId, membershipId } = ctx;
      await lock(tx, branchId);
      if (!await tx.posDrawer.findFirst({ where: { id, branchId, archivedAt: null } })) throw missing();
      const allowed = (cashierId?: string) => canSpotCount(ctx, cashierId);
      const denied = () => new ForbiddenException({ statusCode: 403, code: 'SPOT_COUNT_NOT_ALLOWED', message: tmsg('Ara sayımı kasiyer ya da onay yetkisi olan kişi yapabilir.') });
      const answer = (row: PosCashMovement) => {
        const detail = row.detail as unknown as CountDetail;
        const { expected, diff, courierOutside } = detail;
        const reports = permission(ctx, 'POS_REPORTS_VIEW');
        return { id: row.id, createdAt: row.createdAt, cash: row.amount,
          ...(reports ? { expected, diff, courierOutside } : { recorded: true }), ...countLines(detail, reports, row.memberId === membershipId) };
      };
      const earlier = await tx.posCashMovement.findFirst({ where: { branchId, kind: 'COUNT', reference: body.clientRequestId } });
      if (earlier) {
        // Yanıtı alamayan cihaz aynı isteği yineler. Kasa bu arada devredilmiş ya da kapanmış olabilir.
        if (!allowed(earlier.memberId)) throw denied();
        return answer(earlier);
      }
      const session = await active(tx, branchId, id);
      if (!allowed(session?.cashierId)) {
        if (session || !permission(ctx, 'POS_TAKE_PAYMENT')) throw denied();
      }
      if (!session) refuse({ ...tillRequired(), message: tmsg('Önce kasayı başlatın.') });
      if (session.id !== body.sessionId) conflict('SPOT_COUNT_SESSION_CHANGED', tmsg('Kasa bu arada kapanıp yeniden açıldı. Parayı yeniden sayın.'));
      const { cash: local, denominations } = countedCash(body);
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT', 'POS_APPROVE']);
      const p = await period(tx, site, new Date(), dayOf(session.businessDate));
      const { cash: inTill, outside, rows } = await cashInTill(tx, p, session);
      const foreign = countForeign(rows.payments, body.foreign);
      const cash = money(local + foreign.value);
      const row = await tx.posCashMovement.create({ data: { ...scope(ctx), id: body.clientRequestId, memberId: membershipId, actor: ctx.staffName, sessionId: session.id,
        kind: 'COUNT', amount: cash, reason: body.note?.trim() || null, reference: body.clientRequestId,
        detail: json({ expected: inTill, diff: cash - inTill, courierOutside: outside, denominations, cashierId: session.cashierId, ...(foreign.lines.length ? { foreign: foreign.lines } : {}),
          ...(body.counts?.length ? kindCounts({ expected: inTill, counted: cash }, body.counts, rows) : {}) }) } });
      return answer(row);
    }, { timeoutMs: 20000 }));
  }

  async expense(ctx: StaffCtx, id: string, body: ExpenseInput) {
    const action = expenseAction(body);
    if (body.remove && !body.id) throw missing();
    if (!body.remove && (!body.amount || !body.description?.trim() || !body.categoryId)) throw new BadRequestException('Kategori, açıklama ve pozitif tutar gerekli.');
    const key = expenseKey(id, body);
    const repeat = async (tx: Tx) => {
      const row = await findRepeat(tx, ctx.branchId, key, () => canPayHere(tx, ctx));
      return row && { id: row.reference!, duplicate: true };
    };
    const pin = body.approval;
    // Kaydedilmiş düzeltmenin tekrarı onay kodu yeniden sorulmadan yanıtlanır; eski ekranın isteğinde de kod denenmez.
    const earlier = body.id && pin && (key || body.sessionId) ? await this.db.run(ctx, async tx => {
      if (body.sessionId) await lock(tx, ctx.branchId);
      const saved = await repeat(tx);
      if (!saved && body.sessionId) await this.current(tx, ctx, id, body.sessionId);
      return saved;
    }) : null;
    if (earlier) return earlier;
    const approver = body.id && pin && pin.membershipId !== ctx.membershipId
      ? await verifyPin(this.db, ctx, pin.membershipId, pin.pin, action, null) : null;
    return refuseReused(this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      const saved = await repeat(tx);
      if (saved) return saved;
      const session = await this.current(tx, ctx, id, body.sessionId);
      const { accountId, businessId, branchId, membershipId, staffName } = ctx;
      const scopeDay = { accountId, businessId, branchId, businessDate: session.businessDate };
      const data = { categoryId: body.categoryId!, description: body.description?.trim(), amount: body.amount! };
      if (!body.remove && !await tx.expenseCategory.findFirst({ where: { id: data.categoryId, businessId, archivedAt: null } })) throw missing();
      if (!body.id) {
        await this.accepting(tx, ctx, session);
        const row = await tx.expense.create({ data: { ...scopeDay, ...data, source: 'POS', paymentMethod: 'CASH_REGISTER', createdByName: staffName, createdById: membershipId, drawerSessionId: session.id } });
        await log(tx, ctx, session, action, row.amount, row.description!, row.id, undefined, key);
        await this.cashLeft(tx, ctx, session);
        return { id: row.id };
      }
      if (!approver && !permission(ctx, 'POS_APPROVE')) throw new ForbiddenException('Gider değişikliği için yönetici onayı gerekli.');
      const why = reason(body.reason);
      const old = await tx.expense.findFirst({ where: { ...scopeDay, id: body.id, source: 'POS', deletedAt: null } });
      if (!old) throw missing();
      if (old.drawerSessionId && old.drawerSessionId !== session.id) conflict('TILL_CLOSED', tmsg('Bu giderin kasası sayılıp kapandı. Gider artık değiştirilemez.'));
      const approval = await tx.posApproval.create({ data: { accountId, businessId, branchId, terminalId: ctx.terminalId, action, status: 'APPROVED',
        amount: body.remove ? old.amount : data.amount, reasons: ['RULE'], requestedByMembershipId: membershipId, requestedByName: staffName,
        approverMembershipId: approver?.membershipId ?? membershipId, approverName: approver?.fullName ?? staffName,
        method: approver ? 'PIN' : 'DIRECT', summary: why, snapshot: json({ id: old.id, amount: old.amount, description: old.description }), applyStatus: 'APPLIED' } });
      await tx.expense.update({ where: { id: old.id }, data: body.remove ? { deletedAt: new Date(), deletedByName: staffName, deletedById: membershipId }
        : { ...data, updatedByName: staffName, updatedById: membershipId } });
      await log(tx, ctx, session, action, approval.amount, why, old.id, { before: old.amount, approval: approval.id }, key);
      await this.cashLeft(tx, ctx, session);
      return { id: old.id };
    }));
  }

  async photo(ctx: StaffCtx, id: string, file?: { buffer: Buffer }) {
    const format = file && detectDocument(file.buffer);
    if (!file || !format) throw new BadRequestException('Geçerli bir fiş görseli seçin.');
    const docId = randomUUID();
    const storageKey = FinanceDocumentStorage.keyFor(ctx.accountId, id, docId, format.ext);
    try {
      return await this.db.run(ctx, async tx => {
        await lock(tx, ctx.branchId);
        const s = await this.current(tx, ctx);
        if (!await tx.expense.findFirst({ where: { id, branchId: ctx.branchId, businessDate: s.businessDate, source: 'POS', deletedAt: null } })) throw missing();
        if (await tx.financeDocument.count({ where: { ownerId: id } }) >= MAX_DOCUMENTS_PER_OWNER) throw new BadRequestException(tmsg('En fazla {sayi} fiş eklenebilir.', { sayi: MAX_DOCUMENTS_PER_OWNER }));
        await this.storage.save(storageKey, file.buffer);
        return tx.financeDocument.create({ data: { id: docId, accountId: ctx.accountId, ownerId: id, ownerType: 'EXPENSE', storageKey,
          mimeType: format.mime, sizeBytes: file.buffer.length, uploadedById: ctx.membershipId, uploadedByName: ctx.staffName }, select: { id: true } });
      });
    } catch (e) { await this.storage.remove([storageKey]); throw e; }
  }

  private reportData(ctx: StaffCtx, stats: Stats, title: string, extra: { label: string; value: string }[] = []): ReportReceiptData {
    const { currency, openCurrency, paymentCurrencies, voidCurrencies } = stats;
    const mixed = stats.currencies.length > 1;
    const paymentsMixed = mixed || paymentCurrencies.length > 1;
    const voidsMixed = mixed || voidCurrencies.length > 1;
    const inUnit = (value: string, code: string) => code === 'TRY' ? value : value.replace(/ TL$/, ' ' + moneyUnit(code));
    const unit = currency ?? openCurrency;
    // Ödeme ve iptal ciroya girmeyen adisyondan da gelir; kendi birimiyle yazılır.
    const paymentUnit = paymentCurrencies[0] ?? unit;
    const line = (label: string, value: number, code = unit) => ({ label, value: inUnit(tl(value), code) });
    // Birden çok birim varsa adetler, birim başına ciro ve tek birimdeki açık masa tutarı basılır; toplanmış tutar basılmaz.
    const cards = stats.cards.flatMap(c => {
      if (c.count) return [{ label: c.label, value: String(c.value) }];
      if (c.label === 'Açık masa tutarı') return [line(c.label, c.value, openCurrency)];
      if (c.label === 'Ödeme tutarı') return paymentsMixed ? [] : [line(c.label, c.value, paymentUnit)];
      if (c.label === 'İptal ve iade tutarı') return voidsMixed ? [] : [line(c.label, c.value, voidCurrencies[0] ?? unit)];
      if (!mixed) return [line(c.label, c.value)];
      return c.label === 'Toplam ciro' ? stats.currencyTotals.map(t => line(`${c.label} (${moneyUnit(t.currency)})`, t.total, t.currency)) : [];
    });
    // Türlerin brüt tutarının altına, iade varsa iadeler ve net basılır. Tahsil edilmeyen türler brüt listede kaldığından ayrıca düşülür.
    const breakdown = paymentsMixed ? null : stats.paymentBreakdown;
    const refunds = (breakdown?.rows ?? []).filter(r => r.refunded).map(r => ({ name: r.name, total: r.refunded }));
    const uncollected = sum(stats.methods, m => m.total) - sum(breakdown?.rows ?? [], r => r.gross);
    const blank = <T extends { total: number }>(rows: T[], empty: boolean) => rows.map(r => ({ ...r, total: empty ? null : r.total }));
    return {
      title, branchName: ctx.branchName, businessName: ctx.businessName, from: stats.from.toISOString(), to: stats.to.toISOString(),
      printedAt: new Date().toISOString(), timezone: ctx.timezone, currency, paymentCurrency: paymentsMixed ? null : paymentUnit,
      mixed: paymentsMixed || voidsMixed, showUnit: [currency, openCurrency, ...paymentCurrencies, ...voidCurrencies].some(c => c !== 'TRY'),
      categories: blank(stats.categories, mixed), payments: blank(stats.methods, paymentsMixed),
      ...(refunds.length ? { refunds, uncollected } : {}),
      summary: [...cards,
        ...(mixed ? [] : [line('Net fiş toplamı', stats.receiptTotal)]),
        { label: 'Açık adisyon', value: String(stats.open.length) },
        { label: 'Tartılı ürün (kg)', value: String(stats.kg) },
        ...(paymentsMixed ? [] : [line('Ödenmez', sum(stats.payments, t => t.kind === 'UNPAID' ? t.amount : 0), paymentUnit)]),
        ...extra.map(l => ({ ...l, value: inUnit(l.value, unit) }))],
    };
  }

  private async print(tx: Tx, ctx: StaffCtx, stats: Stats, title: string, extra: { label: string; value: string }[] = [], printerId?: string) {
    const printer = await this.chosenPrinter(tx, ctx, printerId) ?? await tx.posPrinter.findFirst({ where: { branchId: ctx.branchId, archivedAt: null, isDefault: true, kind: { not: 'KDS' } } });
    if (!printer) throw new BadRequestException('Şubeye varsayılan yazıcı atayın veya yazdırmadan kapatın.');
    const doc = await this.receipts.document(tx, ctx, 'REPORT', this.reportData(ctx, stats, title, extra), { columns: printer.columns });
    return this.queue.enqueue(tx, { ...scope(ctx), printerId: printer.id, ...doc, kind: 'REPORT', createdByName: ctx.staffName, createdTerminalId: ctx.terminalId });
  }

  /** X raporunun kapsamı, aralığı ve listeleri. Ekran ve fiş aynı hesabı kullanır. */
  private async collect(tx: Tx, ctx: StaffCtx, site: Awaited<ReturnType<typeof coveredBranch>>, query: ReportFilter) {
    const { accountId, branchId } = ctx;
    const { drawer } = await this.till(tx, ctx);
    const session = await active(tx, branchId, drawer.id);
    const now = new Date();
    // Açık kasa varsa onun günü: süresi dolan kasada da kapatılacak gün okunur, takvim günü değil.
    const p = await period(tx, site, now, session ? dayOf(session.businessDate) : undefined, query);
    const area = await reportArea(tx, accountId, branchId, query.areaId);
    const filter = { memberId: query.memberId ?? (query.scope === 'branch' ? undefined : ctx.membershipId), terminalId: query.terminalId, tables: area?.tables, ticketState: query.ticketState };
    if (!query.from && session && query.scope !== 'branch') {
      const handover = await tx.posCashMovement.findFirst({ where: { sessionId: session.id, kind: 'HANDOVER' }, orderBy: { createdAt: 'desc' } });
      p.from = handover?.createdAt ?? session.openedAt;
    }
    const { stats, rows } = await report(tx, p, now, filter);
    const lists = await reportLists(tx, p, rows, stats.openCurrency, { ...filter, memberId: query.memberId });
    const { memberId, terminalId } = filter;
    const member = memberId && memberId !== ctx.membershipId
      ? await tx.membership.findFirst({ where: { id: memberId, accountId }, select: { user: { select: { fullName: true } } } }) : null;
    const terminal = terminalId ? await tx.posTerminal.findFirst({ where: { id: terminalId, accountId, branchId }, select: { name: true } }) : null;
    const applied = { scope: query.scope === 'branch' ? 'branch' : 'shift', terminalName: terminal?.name ?? null,
      memberName: memberId === ctx.membershipId ? ctx.staffName : member?.user.fullName ?? null, ...(area && { areaName: area.name }), ...(query.ticketState && { ticketState: query.ticketState }) };
    return { session, stats, applied, ...lists };
  }

  x(ctx: StaffCtx, query: ReportFilter) {
    return this.db.run(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_REPORTS_VIEW']);
      const { session: s, stats, applied, products, couriers } = await this.collect(tx, ctx, site, query);
      // Süzgeçli fiş, hangi süzgeçle alındığını yazar.
      const named = [{ label: 'Personel', value: query.memberId && applied.memberName }, { label: 'Terminal', value: applied.terminalName }, { label: 'Salon', value: applied.areaName },
        { label: 'Adisyonlar', value: applied.ticketState && (applied.ticketState === 'OPEN' ? 'Açık' : 'Kapalı') }]
        .flatMap(({ label, value }) => value ? [{ label, value }] : []);
      const job = query.print ? await this.print(tx, ctx, stats, 'X · Ara rapor', named, query.printerId) : undefined;
      await log(tx, ctx, s, 'X', logged(stats), job ? 'Yazdırıldı' : undefined, job?.id);
      return { ...withCosts(ctx.access, site, stats), applied, products, couriers, job };
    }, { timeoutMs: 20000 });
  }

  printX(ctx: StaffCtx, body: ReportPrint) {
    const { clientRequestId, scope: view, sections: wanted } = body;
    const language = reportLanguage(body.language);
    const w = reportWords(language);
    return this.db.run(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_REPORTS_VIEW']);
      const dedupeKey = requestKey(clientRequestId);
      const answer = async (job: { id: string; status: string; printerId: string }, duplicate: boolean) => {
        const printer = await tx.posPrinter.findFirst({ where: { id: job.printerId, branchId: ctx.branchId }, select: { name: true } });
        return { clientRequestId, jobId: job.id, status: job.status, duplicate, printerName: printer?.name ?? '', language };
      };
      const sent = () => tx.posPrintJob.findFirst({ where: { ...scope(ctx), dedupeKey }, select: { id: true, status: true, printerId: true } });
      const earlier = await sent();
      if (earlier) return answer(earlier, true);
      const printer = await this.chosenPrinter(tx, ctx, body.printerId) ?? await billPrinter(tx, ctx);
      if (!printer) throw new BadRequestException({ statusCode: 400, code: 'POS_NO_BILL_PRINTER',
        message: tmsg('Şubede varsayılan (adisyon) yazıcısı yok. Panelden bir yazıcıyı varsayılan yapın.') });
      const query: ReportFilter = { scope: view, from: body.from ?? undefined, to: body.to ?? undefined,
        memberId: body.memberId ?? undefined, terminalId: body.terminalId ?? undefined, areaId: body.areaId ?? undefined, ticketState: body.ticketState ?? undefined };
      const { session, stats, applied, ...lists } = await this.collect(tx, ctx, site, query);
      const products = selectCategories(lists.products, body.categories);
      const sections = REPORT_SECTIONS.filter(s => wanted.includes(s));
      const empty = !sections.includes('SUMMARY')
        && !(sections.includes('PRODUCTS') && products.categories.length) && !(sections.includes('COURIERS') && lists.couriers.rows.length);
      if (empty) throw new UnprocessableEntityException({ statusCode: 422, code: 'POS_REPORT_EMPTY', message: tmsg('Bu aralıkta yazdırılacak kayıt yok.') });
      const selected = !!body.categories?.length && sections.includes('PRODUCTS');
      const data = this.reportData(ctx, stats, sections.includes('SUMMARY') ? 'X · Ara rapor' : w.report);
      const scopeLines = [
        applied.scope === 'shift' ? `${w.shift}: ${applied.memberName ?? '-'}` : w.branch,
        ...(applied.scope === 'branch' && query.memberId ? [`${w.staff}: ${applied.memberName ?? '-'}`] : []),
        ...(query.terminalId ? [`${w.terminal}: ${applied.terminalName ?? '-'}`] : []),
        ...(applied.areaName ? [`${w.area}: ${applied.areaName}`] : []),
        ...(applied.ticketState ? [`${w.tickets}: ${applied.ticketState === 'OPEN' ? w.ticketsOpen : w.ticketsClosed}`] : []),
        ...(selected ? [`${w.category}: ${products.categories.map(c => c.name).join(', ') || '-'}`] : []),
        `${w.printed}: ${dateTime(data.printedAt, ctx.timezone)} · ${ctx.staffName}`,
        ...(applied.scope === 'shift' || query.memberId ? [w.sharedNote] : []),
      ];
      const doc = await this.receipts.document(tx, ctx, 'REPORT', { ...data, showUnit: data.showUnit || [products, lists.couriers].some(l => l.currency !== 'TRY'),
        sections, scopeLines, products, selected, openTickets: applied.ticketState === 'OPEN', couriers: lists.couriers,
        withOptions: body.options ?? true, language }, { columns: printer.columns });
      const lines = doc.document.lines.length;
      if (lines > REPORT_MAX_LINES) throw new UnprocessableEntityException({ statusCode: 422, code: 'POS_REPORT_TOO_LONG',
        message: tmsg('Liste bir fiş için çok uzun ({satir} satır, en çok {sinir}). Kategori seçin ya da seçenekleri kapatın.', { satir: lines, sinir: REPORT_MAX_LINES }),
        lines, limit: REPORT_MAX_LINES });
      const job = await this.queue.enqueue(tx, { ...scope(ctx), printerId: printer.id, ...doc, kind: 'REPORT', dedupeKey,
        createdByName: ctx.staffName, createdTerminalId: ctx.terminalId });
      if (job.duplicate) return answer((await sent())!, true);
      await log(tx, ctx, session, 'X', logged(stats), 'Yazdırıldı', job.id);
      return answer({ ...job, printerId: printer.id }, false);
    }, { timeoutMs: 20000 });
  }

  /**
   * Cihazda gönderilmemiş çevrimdışı ödeme varken kasa ancak bilerek kapatılır.
   * Ekran gördüğü listeyi gönderdiyse onay yalnız o liste içindir: yeni cihaz ya
   * da değişen tutar varsa kayıt yapılmaz, güncel liste döner.
   */
  private assertQueues(queues: Awaited<ReturnType<typeof offlineChecks>>['queues'], { offlineQueueAck, offlineQueueSeen: seen }: Pick<DayEnd, 'offlineQueueAck' | 'offlineQueueSeen'>) {
    if (seen && queues.some(q => !seen.some(s => s.terminalId.toLowerCase() === q.terminalId && s.payments === q.payments && s.amount === q.amount))) {
      conflict('POS_OFFLINE_QUEUE_CHANGED', tmsg('Gönderilmemiş çevrimdışı ödemeler değişti. Güncel listeyi inceleyip yeniden onaylayın.'), { queues });
    }
    // POS-10b: Z alınırsa o ödemeler bu güne yazılamaz (kasa farkına düşer).
    if (queues.length && !offlineQueueAck) {
      conflict('POS_OFFLINE_QUEUE', tmsg('Cihazda gönderilmemiş çevrimdışı ödeme var ({liste}). Cihazı internete bağlayıp kuyruğun gitmesini bekleyin ya da bilerek kapatın.', { liste: queues.map(q => `${q.name}: ${q.payments} ödeme, ${tl(q.amount)}`).join('; ') }));
    }
  }

  close(ctx: StaffCtx, input: DayEnd, drawerId?: string) {
    return this.locked(ctx, async tx => {
      const { branchId } = ctx;
      const s = await this.current(tx, ctx, drawerId);
      if (s.id !== input.sessionId) throw missing();
      if (input.endDay !== false) await closedTills(tx, branchId, s.businessDate, s.id);
      const now = new Date();
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT']);
      const running = await period(tx, site, now, dayOf(s.businessDate));
      // Gününü aşan kasanın aralığı sayıldığı anda biter; sonradan alınan gün sonu ve mali Z de yeni kasanın fişlerini saymaz.
      const coversUntil = coverAtClose(running.site, s, now);
      const p = { ...running, to: coversUntil ?? running.to };
      const result = input.endDay === false ? await this.countOnly(tx, ctx, s, p, input, now, coversUntil) : await this.countAndFinish(tx, ctx, s, p, input, now, coversUntil);
      await this.endStaff(tx, ctx, now);
      return result;
    });
  }

  /** Bu cihazdaki personel girişlerini bitirir. */
  private async endStaff(tx: Tx, ctx: StaffCtx, now: Date) {
    await tx.posAccessGrant.deleteMany({ where: { terminalId: ctx.terminalId, kind: 'SESSION', membershipId: ctx.membershipId } });
    await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { staffSessionsValidAfter: now } });
  }

  /** Şubenin kasa kilidi altında çalışır; ödeme silen işlemle karşılıklı beklemede baştan dener. */
  private async locked<T>(ctx: StaffCtx, work: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await this.db.run(ctx, async tx => {
          await lockUnassigned(tx, ctx.branchId);
          await lock(tx, ctx.branchId);
          return work(tx);
        }, { timeoutMs: 20000 });
        // Öteki kasa ve garson ekranları kapanış uyarısını hemen göstersin.
        this.events.publish(ctx.branchId, { type: 'floor' });
        return result;
      } catch (e) {
        if (attempt === 3 || !isDeadlock(e)) throw e;
      }
    }
  }

  /** Bu açılışa ait parayı kesinleştirir ve sayımla karşılaştırır. */
  private async countSession(tx: Tx, s: PosDrawerSession, p: Period, input: DayEnd, currency: string) {
    const unit = currencyCode(currency);
    const till = await tillScope(tx, s);
    const late = lateView(await lateRefunds(tx, p, till), unit);
    await assignMoney(tx, s, p, false, till);
    const rows = await sessionMoney(tx, s.branchId, [s.id]);
    const system = await systemTotals(tx, s, rows, 'counted');
    return { system, count: declaration(input, system, rows.payments), part: share(rows, unit), late, paymentBreakdown: paymentBreakdown(rows.payments, rows.refunds, unit) };
  }

  /** Yalnız kasayı kapatır; açık adisyon ve onay beklemesi gün sonuna kalır, gün sürer. */
  private async countOnly(tx: Tx, ctx: StaffCtx, s: PosDrawerSession, p: Period, input: DayEnd, now: Date, coversUntil: Date | null) {
    const till = await tillScope(tx, s);
    checkEnd({ ...await checks(tx, p, now, { scope: till, sessionId: s.id }), approvals: 0, open: [] });
    const { queues } = await offlineChecks(tx, p, till);
    this.assertQueues(queues, input);
    const counted = await this.countSession(tx, s, p, input, ctx.currency);
    const { system, count, part, late } = counted;
    await this.saveCount(tx, ctx, s, counted, input.carryOver, now, coversUntil);
    await log(tx, ctx, s, 'TILL_CLOSE', count.cash, count.note, undefined, { diff: count.diff, totalDiff: count.totalDiff, ...(queues.length ? { offlineQueue: queues } : {}) });
    return { dayEnded: false as const, sessionId: s.id, drawer: { id: s.drawerId, name: (await tillNames(tx, s.branchId)).get(s.drawerId) }, ...countView(count), note: count.note ?? null, system, share: part, job: null, ...late, paymentBreakdown: counted.paymentBreakdown };
  }

  private saveCount(tx: Tx, ctx: StaffCtx, s: PosDrawerSession, { system, count, part, late, paymentBreakdown }: Awaited<ReturnType<DrawerService['countSession']>>, carryOver: number, now: Date, coversUntil: Date | null) {
    return tx.posDrawerSession.update({ where: { id: s.id }, data: { closedAt: now, coversUntil, closedBy: ctx.staffName, counted: count.cash, carryOver,
      snapshot: json({ source: 'TILL', pos: true, system, ...count, share: part, ...late, paymentBreakdown }) } });
  }

  /** Bugünkü tek adım: kasa sayılır ve gün sonu alınır. */
  private async countAndFinish(tx: Tx, ctx: StaffCtx, s: PosDrawerSession, p: Period, input: DayEnd, now: Date, coversUntil: Date | null) {
    const summary = await report(tx, p, now);
    checkEnd(summary.control, tillState(p.site, s, now).expired);
    const offline = await offlineChecks(tx, p);
    this.assertQueues(offline.queues, input);
    if (await tillScope(tx, s) || !await onlySession(tx, s)) {
      await this.saveCount(tx, ctx, s, await this.countSession(tx, s, p, input, ctx.currency), input.carryOver, now, coversUntil);
      return this.finishDay(tx, ctx, p, { summary, offline, print: input.print }, now, s.id);
    }
    // Günün tek sayımı: hesap gün aralığından yapılır, kasaya girmeyen para da bu sayımdadır.
    const { stats } = summary;
    const late = await lateRefunds(tx, p, null);
    const rows = await dayMoney(tx, p);
    rows.refunds.push(...late);
    const system = await systemTotals(tx, s, rows, 'day');
    const count = declaration(input, system, rows.payments);
    await assignMoney(tx, s, p, true, null);
    const part = share(rows, stats.openCurrency);
    const result = await this.writeDay(tx, ctx, p, { summary, offline, print: input.print }, now, {
      earlier: await earlierParts(tx, ctx.accountId, ctx.branchId, p.day), sessions: [s], closes: true, coversUntil, rows, uncounted: NOTHING, late: lateView(late, stats.openCurrency), totals: { opening: s.opening, carryOver: input.carryOver, system, count, noTillMobile: 0 },
      tills: [tillView(tillName(await mainTill(tx, s)), s, count, input.carryOver, part, await carried(tx, s))], shares: [part], noTill: null, unassignedExpenses: 0,
    });
    return dayView(ctx, result, s.id);
  }

  /** Kasaları sayılmış günün gün sonu. */
  finish(ctx: StaffCtx, input: FinishDay) {
    return this.locked(ctx, async tx => {
      const { branchId, accountId } = ctx;
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT']);
      if (!await canPayHere(tx, ctx)) throw new ForbiddenException();
      const now = new Date();
      const p = await period(tx, site, now, input.businessDate);
      if (await isDayClosed(tx, accountId, branchId, p.day)) refuse(dayClosed(p.day));
      const sessions = await tx.posDrawerSession.findMany({ where: { accountId, branchId, businessDate: new Date(p.day) } });
      await closedTills(tx, branchId, new Date(p.day));
      if (!sessions.length) conflict('NO_SESSION', tmsg('Bu gün için sayılmış kasa yok.'));
      const summary = await report(tx, p, now);
      // Süre kasadan değil günden okunur: sonraki iş gününün sonunda açık adisyon devredilir, öteki engeller kalır.
      checkEnd(summary.control, dayExpired(p.site, p.day, now));
      const offline = await offlineChecks(tx, p);
      this.assertQueues(offline.queues, input);
      const result = await this.finishDay(tx, ctx, p, { summary, offline, print: input.print }, now);
      // Unutulan gün kapanırken bugünün kasası ve kasiyeri çalışmayı sürdürür.
      if (p.day === businessToday(p.site, now)) await this.endStaff(tx, ctx, now);
      return result;
    });
  }

  /** Erken alınan gün sonunu aynı iş günü içinde geri açar. Alınmış Z değişmez, sonraki satış yeni bölüme yazılır. */
  async reopen(ctx: StaffCtx, body: ReopenDay) {
    const why = reason(body.reason);
    let by = { membershipId: ctx.membershipId, name: ctx.staffName };
    if (!permission(ctx, 'POS_MANAGE')) {
      const pin = body.approval;
      const approver = pin && await verifyPin(this.db, ctx, pin.membershipId, pin.pin, 'DAY_REOPEN', null);
      if (!approver?.access.coversBranch('POS_MANAGE', { id: ctx.branchId, businessId: ctx.businessId }))
        throw new ForbiddenException({ statusCode: 403, code: 'DAY_REOPEN_NOT_ALLOWED', message: tmsg('Günü yalnız yönetici yeniden açabilir.') });
      by = { membershipId: approver.membershipId, name: approver.fullName };
    }
    return this.locked(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_TAKE_PAYMENT']);
      if (!await canPayHere(tx, ctx)) throw new ForbiddenException();
      await guardPosOpening(tx, ctx);
      const now = new Date();
      const { day } = await period(tx, site, now);
      const opened = await reopenDay(tx, ctx, day, why, by, now, body.expected);
      await log(tx, ctx, null, 'DAY_REOPEN', 0, why, undefined, { part: opened.part, businessDate: day, by: by.name });
      return opened;
    });
  }

  /** Bütün sayımlar tamam: günün toplamı açılışların saklanan sayımlarından kurulur, kasa yeniden sayılmaz. */
  private async finishDay(tx: Tx, ctx: StaffCtx, p: Period, day: DayEndInput, now: Date, counted?: string) {
    const { branchId, accountId } = ctx;
    const { stats } = day.summary;
    const businessDate = new Date(p.day);
    const { uncounted, noTill } = await loose(tx, p, p.day < businessToday(p.site, now));
    const names = await tillNames(tx, branchId);
    if (uncounted.count) {
      const list = await listTills(tx, branchId);
      const main = await mainTill(tx, { accountId, branchId });
      // Kaldırılan kasanın sayılmamış parasını Ana kasa üstlenir.
      const tills = uncounted.byTill(id => list.find(d => d.id === id)?.id ?? main.id).map(({ drawerId, count, rows }) => {
        const { total: amount, currencyTotals } = share(rows, stats.openCurrency);
        return { drawerId, name: names.get(drawerId)!, count, amount, currencyTotals };
      });
      conflict('UNCOUNTED_PAYMENTS', tmsg('{kasa} kapalıyken {n} ödeme alındı. Kasayı açıp sayın.', { kasa: tills.map(x => x.name).join(', '), n: uncounted.count }), { tills });
    }
    const sessions = await tx.posDrawerSession.findMany({ where: { accountId, branchId, businessDate }, orderBy: [{ openedAt: 'asc' }, { closedAt: 'asc' }] });
    const earlier = await earlierParts(tx, accountId, branchId, p.day);
    // Günün ilk sayımı gün sonuyla birlikte yapıldıysa kasa dışı iade parçası orada sayılmıştır; ikinci kez kasa dışına yazılmaz.
    const ids = (whole: boolean) => sessions.filter(s => countedWholeDay(s) === whole).map(s => s.id);
    const first = await sessionMoney(tx, branchId, ids(true));
    const rest = await sessionMoney(tx, branchId, ids(false));
    const own = { payments: [...first.payments, ...rest.payments], refunds: [...first.refunds, ...first.outside, ...rest.refunds], collections: [...first.collections, ...rest.collections], outside: rest.outside };
    // Kasadaki iadenin, kasaya hiç girmemiş ödemeye ait parçası da kasa dışında sayılır.
    noTill.rows.refunds.push(...own.outside);
    noTill.count += own.outside.length;
    const rows: MoneyRows = { payments: [...own.payments, ...noTill.rows.payments], refunds: [...own.refunds, ...noTill.rows.refunds], collections: [...own.collections, ...noTill.rows.collections] };
    const tills = [];
    for (const s of sessions) {
      const count = snapshotOf(s);
      // Sayım kaydı olmayan kapalı açılış ancak elle yazılmış eski kayıttır; gün toplamına katılamaz.
      if (!count?.system) throw missing();
      const taken = await sessionMoney(tx, branchId, [s.id]);
      if (countedWholeDay(s)) {
        taken.refunds.push(...taken.outside);
        // Bu sayımın geç iadesi kendi üstünde değil, kapattığı bölümün satırındadır.
        const part = earlier.days.find(d => d.dayCloseId && d.dayCloseId === count.dayCloseId);
        count.lateRefunds ??= (part?.snapshot as { lateRefunds?: Late } | null)?.lateRefunds;
      }
      tills.push({ s, count, view: tillView(names.get(s.drawerId)!, s, count, s.carryOver ?? 0, share(taken, stats.openCurrency), await carried(tx, s)) });
    }
    const loan = await tx.expense.aggregate({ where: { branchId, businessDate, paymentMethod: 'CASH_REGISTER', deletedAt: null, drawerSessionId: null }, _sum: { amount: true } });
    const unassignedExpenses = loan._sum.amount ?? 0;
    const outside = expected(0, [], 0, noTill.rows.payments, noTill.rows.refunds, noTill.rows.collections);
    const totals = dayTotals(tills.map(({ s, count }) => ({ drawerId: s.drawerId, opening: s.opening, carryOver: s.carryOver ?? 0, system: count.system, count })), outside, unassignedExpenses);
    const late = tills.flatMap(x => x.count.lateRefunds ?? []);
    const outsideShare = share(noTill.rows, stats.openCurrency);
    const result = await this.writeDay(tx, ctx, p, day, now, { earlier, sessions, closes: false, coversUntil: null, rows, uncounted: noTill.rows, late: lateSum(late, stats.openCurrency), totals, tills: tills.map(x => x.view),
      shares: [...tills.map(x => x.view.share), outsideShare], unassignedExpenses,
      noTill: noTill.count ? { count: noTill.count, ...outsideTotals(noTill.rows, stats.openCurrency), share: outsideShare } : null });
    return dayView(ctx, result, counted);
  }

  /** Z, finans kapanışı, gün satırı, fiş ve geçmiş; iki gün sonu yolu da burada biter. */
  private async writeDay(tx: Tx, ctx: StaffCtx, p: Period, { summary, offline, print }: DayEndInput, now: Date, d: {
    earlier: Earlier; sessions: PosDrawerSession[]; closes: boolean; coversUntil: Date | null; rows: MoneyRows; uncounted: MoneyRows; late: { lateRefunds?: Late }; totals: DayTotals; tills: Till[]; shares: Share[];
    noTill: ({ count: number; share: Share } & OutsideTotals) | null; unassignedExpenses: number;
  }) {
    const { branchId } = ctx;
    const { stats, control } = summary;
    const { system, count } = d.totals;
    const between = await carriedCollections(tx, branchId, p);
    // Fişi kapalı günde kalan geç ödeme ve geç iade, kasa paylarıyla fiş toplamını ayırır. Günler arası adisyon tahsilatı ayrıca
    // gösterildiği için buraya girmez. Birimler karışıksa fark hesaplanmaz.
    const dayDifference = oneUnit(d.shares, stats.currencies, stats.openCurrency) ? stats.receiptTotal + (between?.total ?? 0) - sum(d.shares, x => x.total!) : null;
    const lines = { tills: d.tills, unassignedExpenses: d.unassignedExpenses, noTill: d.noTill, dayDifference, ...d.late };
    const fiscalZ = await this.fiscal.close(tx, ctx, summary, d.earlier.part > 1 ? d.earlier : undefined);
    const job = print ? await this.print(tx, ctx, stats, 'Z · Kasa kapanışı', [
      ...(d.earlier.part > 1 ? [{ label: `${d.earlier.part}. gün sonu satışı`, value: tl(stats.receiptTotal - d.earlier.total) }] : []),
      { label: 'ÖKC', value: zLabel(fiscalZ) },
      ...(fiscalZ.difference ? [{ label: 'ÖKC farkı', value: tl(fiscalZ.difference) }] : []),
      { label: 'Açılış', value: tl(d.totals.opening) }, { label: 'Gider', value: tl(system.expenses) }, { label: 'Cari tahsilat', value: tl(system.collections) },
      { label: 'Kurye nakdi', value: tl(system.courier) }, ...cashLines(count.cash, count.foreign, tl), { label: 'Kart', value: tl(count.card) },
      ...count.banks.map(b => ({ label: b.name, value: tl(b.amount) })), { label: 'Mobil', value: tl(count.mobile) }, { label: 'Fark', value: tl(count.totalDiff) },
    ]) : undefined;
    const saved = await saveClosing(tx, ctx, { businessDate: new Date(p.day), sessions: d.sessions, stats, money: d.rows, totals: d.totals, fiscalZ, closes: d.closes,
      coversUntil: d.coversUntil, uncounted: d.uncounted, carried: between, detail: lines, earlier: d.earlier }, now);
    await log(tx, ctx, d.sessions.at(-1)!, 'Z', saved.z.total, count.note ?? undefined, saved.z.id, { diff: count.diff, manual: control.manual, job: job?.id, ...(offline.queues.length ? { offlineQueue: offline.queues } : {}), offline: offline.payments,
      ...(control.open.length ? { carriedTickets: control.open.map(t => t.id) } : {}) });
    if ((await mainTill(tx, scope(ctx))).resetStock) {
      await removeStockOuts(tx, ctx.accountId, { branchId, OR: [{ remaining: null }, { remaining: 0, remainingMilli: 0 }] }, 'day_end', ctx.staffName);
    }
    return { ...saved, system, ...count, job, dayEnded: true as const, part: d.earlier.part, ...lines, carriedTickets: control.open.length, paymentBreakdown: stats.paymentBreakdown };
  }

  /** Sayımın kendi Z'si tamamsa, günün hiçbir sayıma bağlı olmayan (kasa açılmadan alınan) bölümünün eksik Z'si alınır. */
  private async zToTake(tx: Tx, { accountId, branchId, businessDate }: PosDrawerSession, own: string) {
    const { days } = await earlierParts(tx, accountId, branchId, dayOf(businessDate));
    if (days.length < 2) return own;
    const closes = await tx.posDayClose.findMany({ where: { accountId, branchId, id: { in: days.flatMap(d => d.dayCloseId ? [d.dayCloseId] : []) } }, orderBy: { createdAt: 'asc' } });
    const missingZ = (id: string) => (closes.find(c => c.id === id)?.fiscalZ as unknown as FiscalZ | null)?.status !== 'OK';
    if (missingZ(own)) return own;
    const bound = new Set((await tx.posDrawerSession.findMany({ where: { accountId, branchId, businessDate } })).map(s => snapshotOf(s)?.dayCloseId));
    return closes.find(c => !bound.has(c.id) && missingZ(c.id))?.id ?? own;
  }

  /** Kapanan kasanın farkını parçalarına ayırır; yalnız okur. */
  why(access: Access, branchId: string, sessionId: string) {
    return this.db.run(access, tx => sessionWhy(tx, access, branchId, sessionId), { timeoutMs: 20000 });
  }

  retryZ(access: Access, branchId: string, sessionId: string) {
    return this.db.run(access, async tx => {
      const site = await coveredBranch(tx, access, branchId, ['POS_MANAGE'], { active: true });
      if (!access.coversBranch('POS_REPORTS_VIEW', site)) throw new ForbiddenException();
      await lock(tx, branchId);
      const { accountId, membershipId } = access;
      const scope = { accountId, branchId };
      const session = await tx.posDrawerSession.findFirst({ where: { ...scope, id: sessionId, closedAt: { not: null } } });
      const snapshot = session?.snapshot as { dayCloseId?: string } | null;
      if (!session || !snapshot?.dayCloseId) throw missing();
      const id = await this.zToTake(tx, session, snapshot.dayCloseId);
      const where = { ...scope, id, businessDate: session.businessDate };
      const day = await tx.posDayClose.findFirst({ where });
      const plan = day?.fiscalZ as unknown as FiscalZ | null;
      if (!day || !plan || plan.expected !== day.total) throw missing();
      if (plan.status === 'OK') return plan;
      const ctx = { ...scope, businessId: site.businessId, access, membershipId };
      const fiscalZ = await this.fiscal.retry(tx, ctx, plan, session.terminalId);
      const zNo = zNumber(fiscalZ);
      await tx.posDayClose.update({ where, data: { zNo, fiscalZ: json(fiscalZ) } });
      // Gün birden çok sayımla kapandıysa Z hepsinin ortak kaydıdır.
      const same = await tx.posDrawerSession.findMany({ where: { ...scope, businessDate: session.businessDate, snapshot: { path: ['dayCloseId'], equals: id } } });
      for (const s of same) await tx.posDrawerSession.update({ where: { ...scope, id: s.id }, data: { snapshot: json({ ...(s.snapshot as object), fiscalZ, zNo }) } });
      return fiscalZ;
    }, { timeoutMs: 20000 });
  }

  dashboard(access: Access, branchId?: string) {
    return this.db.run(access, async tx => {
      const branches = await visibleBranches(tx, access, ['POS_REPORTS_VIEW'], { branchId });
      const now = new Date();
      return Promise.all(branches.map(async b => pulse(tx, await period(tx, b, now), now)));
    }, { timeoutMs: 30000 });
  }

  panel(access: Access, id: string, q: ReportFilter) {
    return this.db.run(access, async tx => {
      const site = await coveredBranch(tx, access, id, ['POS_REPORTS_VIEW']);
      const now = new Date();
      const p = await period(tx, site, now, undefined, q);
      const all = await sales(tx, p);
      const filter = { memberId: q.memberId, terminalId: q.terminalId, tables: (await reportArea(tx, access.accountId, id, q.areaId))?.tables, ticketState: q.ticketState };
      const { stats, rows } = await report(tx, p, now, filter, all);
      const lists = await reportLists(tx, p, rows, stats.openCurrency, filter);
      const issues = await mismatches(tx, id, all);
      const sessions = await tx.posDrawerSession.findMany({ where: { branchId: id, openedAt: { gte: p.from, lt: p.to } }, orderBy: [{ openedAt: 'desc' }, { id: 'asc' }] });
      const closings = await tx.cashClosing.findMany({ where: { branchId: id, businessDate: { in: sessions.map(s => s.businessDate) } }, select: { businessDate: true, status: true } });
      const { counts, toDecide } = await spotCounts(tx, access, site, sessions);
      const today = businessToday(site, now);
      const names = await tillNames(tx, id);
      return { stats: { ...withCosts(access, site, stats), ...lists }, issues, sessions: await Promise.all(sessions.map(async (s, i) => ({ ...sessionView(s), drawerName: names.get(s.drawerId),
        // Önceki sayım çoğunlukla listededir; yalnız aralığın ilk açılışı için aranır.
        ...await carried(tx, s, sessions.find((x, j) => j > i && x.drawerId === s.drawerId && x.closedAt)), snapshot: withBreakdown(s.snapshot), overdue: !s.closedAt && overdueTill(s, today),
        spotCounts: counts.filter(c => c.sessionId === s.id).map(c => ({ ...c.view, note: c.note })), status: closings.find(c => +c.businessDate === +s.businessDate)?.status }))),
        days: await this.dayParts(tx, access.accountId, id, sessions.map(s => s.businessDate)),
        timeline: await history(tx, access.accountId, id, p.from, p.to), manage: access.coversBranch('POS_MANAGE', site), spotCountsToDecide: toDecide };
    }, { timeoutMs: 20000 });
  }

  /** Listelenen kasaların günlerinde alınan gün sonları; yeniden açılan günde bölüm başına bir satır. */
  private async dayParts(tx: Tx, accountId: string, branchId: string, dates: Date[]) {
    const days = await tx.posDrawerDay.findMany({ where: { accountId, branchId, businessDate: { in: dates } }, orderBy: [{ businessDate: 'desc' }, { part: 'asc' }] });
    const closes = await tx.posDayClose.findMany({ where: { accountId, branchId, id: { in: days.flatMap(d => d.dayCloseId ? [d.dayCloseId] : []) } }, select: { id: true, total: true, zNo: true, fiscalZ: true } });
    return days.map(({ businessDate, part, closedAt, closedBy, reopenedAt, reopenedBy, reopenReason, dayCloseId, snapshot }) => {
      const z = closes.find(c => c.id === dayCloseId);
      return { businessDate: dayOf(businessDate), part, closedAt, closedBy, reopenedAt, reopenedBy, reopenReason, dayCloseId, total: z?.total ?? null, zNo: z?.zNo ?? null, fiscalZ: z?.fiscalZ ?? null,
        unassignedExpenses: (snapshot as { unassignedExpenses?: number } | null)?.unassignedExpenses ?? 0 };
    });
  }

  rules(access: Access, id: string, input: DrawerRules) {
    return this.db.run(access, async tx => {
      await coveredBranch(tx, access, id, ['POS_MANAGE']);
      const { id: drawerId } = await mainTill(tx, { accountId: access.accountId, branchId: id });
      return tx.posDrawer.update({ where: { id: drawerId }, data: input });
    });
  }

  resolve(access: Access, id: string, body: Resolution) {
    return this.db.run(access, async tx => {
      await coveredBranch(tx, access, id, ['POS_MANAGE']);
      if (!await tx.sale.findFirst({ where: { id: body.saleId, branchId: id } })) throw missing();
      const m = await tx.membership.findUniqueOrThrow({ where: { id: access.membershipId }, include: { user: true } });
      return tx.posCashMovement.create({ data: { accountId: access.accountId, branchId: id, kind: 'RESOLVE', memberId: m.id,
        actor: m.user.fullName, reason: reason(body.note), reference: body.saleId } });
    });
  }
}
