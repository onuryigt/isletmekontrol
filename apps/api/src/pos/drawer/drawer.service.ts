import { guardPosOpening } from '../../modules/pos-operation-lock';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PosDrawerSession } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { dayOf, DENOMINATIONS, MAX_DOCUMENTS_PER_OWNER, tl } from '../../finance/finance';
import { coveredBranch, ensureCategories, visibleBranches } from '../../finance/finance-common';
import { detectDocument, FinanceDocumentStorage } from '../../finance/finance-document-storage';
import { tmsg } from '../../i18n/msg';
import { seesCost } from '../../stock/cost-access';
import { membersWithAccess } from '../members';
import { verifyPin } from '../pin-check';
import type { StaffCtx } from '../pos-auth.service';
import { terminalSettings } from '../profiles.service';
import { canTakePayment } from '../settings';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { PosReceiptsService } from '../printing/receipts.service';
import type { DayEnd, DrawerRules, ExpenseInput, Movement, Opening, ReportFilter, Resolution } from './drawer.dto';
import { FiscalEnd, FiscalZ, zNumber } from './fiscal';
import { checks, mismatches, offlineChecks, period, pulse, report, sales } from './report';
import { checkEnd, conflict, declaration, expected, reason, sum } from './rules';
import { json, saveClosing } from './finance';

const missing = () => new NotFoundException('Kasa kaydı bulunamadı.');
const permission = (ctx: StaffCtx, key: string) => ctx.access.coversBranch(key, { id: ctx.branchId, businessId: ctx.businessId });
const scope = (ctx: StaffCtx) => ({ accountId: ctx.accountId, branchId: ctx.branchId });
const active = (tx: Tx, branchId: string) => tx.posDrawerSession.findFirst({ where: { branchId, closedAt: null } });

/** Kasa raporu; stok değerini göremeyen kişiye ikramların reçete maliyeti boş gider. */
const withCosts = <T extends { operations: { cost: number | null }[] }>(access: Access, branch: { id: string; businessId: string }, stats: T): T =>
  (seesCost(access, [branch]) ? stats : { ...stats, operations: stats.operations.map(o => ({ ...o, cost: null })) });

async function lock(tx: Tx, branchId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kasa:' + branchId},0))`;
}

async function log(tx: Tx, ctx: StaffCtx, session: PosDrawerSession | null, kind: string, amount = 0, note?: string, reference?: string, detail?: unknown) {
  await tx.posCashMovement.create({ data: { ...scope(ctx), memberId: ctx.membershipId, actor: ctx.staffName, sessionId: session?.id,
    kind, amount, reason: note, reference, detail: detail ? json(detail) : undefined } });
}

async function history(tx: Tx, accountId: string, branchId: string, from: Date, to: Date) {
  const createdAt = { gte: from, lt: to };
  const moves = await tx.posCashMovement.findMany({ where: { branchId, createdAt },
    select: { id: true, kind: true, amount: true, actor: true, reason: true, createdAt: true } });
  const commands = await tx.posDeviceCommand.findMany({ where: { accountId, branchId, createdAt, reason: 'NO_SALE', type: 'DRAWER_OPEN' } });
  const terminals = await tx.posTerminal.findMany({
    where: { accountId, branchId, id: { in: commands.flatMap(c => c.requestedTerminalId ? [c.requestedTerminalId] : []) } },
    select: { id: true, name: true },
  });
  const names = new Map(terminals.map(t => [t.id, t.name]));
  return [...moves, ...commands.map(c => ({ id: c.id, actor: c.requestedByName, amount: 0, kind: 'NO_SALE',
    status: c.status, note: c.note, errorCode: c.errorCode, terminal: names.get(c.requestedTerminalId ?? ''),
    reason: [c.note, c.status].filter(Boolean).join(' · '), createdAt: c.createdAt }))].sort((a,b) => +a.createdAt - +b.createdAt);
}

@Injectable()
export class DrawerService {
  constructor(private db: PrismaService, private fiscal: FiscalEnd, private receipts: PosReceiptsService,
    private queue: PosPrintQueueService, private storage: FinanceDocumentStorage) {}

  private async current(tx: Tx, ctx: StaffCtx, drawerId?: string) {
    const s = await active(tx, ctx.branchId);
    if (!s) conflict('DRAWER_REQUIRED', tmsg('Önce kasayı başlatın.'));
    if (drawerId && drawerId !== s.drawerId) throw missing();
    if (!permission(ctx, 'POS_TAKE_PAYMENT') || !canTakePayment((await terminalSettings(tx, ctx.terminalId)).role)) throw new ForbiddenException();
    if (s.cashierId !== ctx.membershipId && !permission(ctx, 'POS_MANAGE')) throw new ForbiddenException('Önce kasayı devralın.');
    return s;
  }

  status(ctx: StaffCtx) {
    return this.db.run(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_TAKE_PAYMENT']);
      const { day } = await period(tx, site, new Date());
      const s = await active(tx, ctx.branchId);
      return { open: !!s && dayOf(s.businessDate) === day };
    });
  }

  state(ctx: StaffCtx) {
    return this.db.run(ctx, async tx => {
      const { branchId, accountId, businessId } = ctx;
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT','POS_REPORTS_VIEW']);
      const drawer = await tx.posDrawer.upsert({ where: { branchId }, create: scope(ctx), update: {} });
      const session = await active(tx, branchId);
      const now = new Date();
      const p = await period(tx, site, now, session ? dayOf(session.businessDate) : undefined);
      const previous = await tx.cashClosing.findFirst({ where: { branchId, businessDate: { lt: new Date(p.day) } }, orderBy: { businessDate: 'desc' } });
      const closed = session ? null : await tx.posDrawerSession.findFirst({
        where: { accountId, branchId, businessDate: new Date(p.day), closedAt: { not: null } }, select: { snapshot: true } });
      const unmatched = await tx.posFiscalTicket.findMany({ where: { accountId, branchId, state: 'UNMATCHED' },
        select: { ticketId: true, reason: true } });
      const numbers = unmatched.length ? await tx.posTicket.findMany({ where: { accountId, branchId, id: { in: unmatched.map(t => t.ticketId) },
        closedAt: { gte: p.from, lt: p.to } }, select: { id: true, number: true } }) : [];
      const reasons = new Map(unmatched.map(t => [t.ticketId, t.reason]));
      const canReport = permission(ctx, 'POS_REPORTS_VIEW');
      const people = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_TAKE_PAYMENT', site));
      const control = await checks(tx, p, now);
      const issues = await mismatches(tx, branchId, await sales(tx, p));
      const expenses = await tx.expense.findMany({ where: { branchId, businessDate: new Date(p.day), paymentMethod: 'CASH_REGISTER', deletedAt: null },
        select: { id: true, categoryId: true, description: true, amount: true, createdByName: true, createdAt: true, source: true }, orderBy: { createdAt: 'desc' } });
      const categories = await tx.expenseCategory.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } });
      const terminals = await tx.posTerminal.findMany({ where: { branchId, revokedAt: null }, select: { id: true, name: true } });
      return { id: drawer.id, session, day: p.day, timezone: site.tz, from: p.from, to: p.to, closed: !!closed,
        fiscalZ: (closed?.snapshot as { fiscalZ?: unknown } | null)?.fiscalZ,
        unmatched: numbers.map(t => ({ ...t, reason: reasons.get(t.id) })), suggested: previous?.carryOver ?? null,
        canReport, canOpenDrawer: permission(ctx, 'POS_CASH_DRAWER'), canApprove: permission(ctx, 'POS_APPROVE'),
        people: people.map(m => ({ id: m.membershipId, name: m.fullName, approve: m.access.coversBranch('POS_APPROVE', site) })),
        terminals, control: { ...control, issues: issues.length, offline: await offlineChecks(tx, p) }, expenses, categories, denominations: DENOMINATIONS,
        timeline: canReport ? await history(tx, accountId, branchId, p.from, p.to) : [] };
    });
  }

  open(ctx: StaffCtx, id: string, body: Opening) {
    return this.db.run(ctx, async tx => {
      const { branchId, accountId, businessId, terminalId } = ctx;
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT']);
      if (!canTakePayment((await terminalSettings(tx, terminalId)).role)) throw new ForbiddenException();
      await lock(tx, branchId);
      const drawer = await tx.posDrawer.findFirst({ where: { id, branchId } });
      if (!drawer) throw missing();
      const { day } = await period(tx, site, new Date());
      if (await active(tx, branchId)) conflict('ALREADY_OPEN', tmsg('Şubede açık bir kasa var.'));
      if (await tx.posDrawerSession.findFirst({ where: { branchId, businessDate: new Date(day) } })) conflict('DAY_CLOSED', tmsg('Bu iş günü kapandı.'));
      await ensureCategories(tx, accountId, businessId);
      await guardPosOpening(tx,ctx);
      const s = await tx.posDrawerSession.create({ data: { ...scope(ctx), drawerId: id, terminalId, cashierId: ctx.membershipId,
        cashier: ctx.staffName, openedBy: ctx.staffName, businessDate: new Date(day), opening: body.opening } });
      await log(tx, ctx, s, 'OPEN', s.opening);
      return s;
    });
  }

  move(ctx: StaffCtx, id: string, body: Movement) {
    return this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      const session = await this.current(tx, ctx, id);
      const why = reason(body.reason);
      if (body.kind === 'HANDOVER') {
        if (!body.cashierId || session.cashierId === body.cashierId) throw new BadRequestException('Yeni kasiyeri seçin.');
        const [person] = await membersWithAccess(tx, ctx.accountId, { ids: [body.cashierId] });
        if (!person?.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) throw missing();
        await tx.posDrawerSession.update({ where: { id: session.id }, data: { cashierId: body.cashierId, cashier: person.fullName, terminalId: ctx.terminalId } });
        await log(tx, ctx, session, body.kind, 0, session.cashier + ' → ' + person.fullName + ' · ' + why, body.cashierId);
      } else {
        if (!body.amount) throw new BadRequestException('Pozitif tutar girin.');
        await log(tx, ctx, session, body.kind, body.amount, why);
      }
      return { ok: true };
    });
  }

  async expense(ctx: StaffCtx, id: string, body: ExpenseInput) {
    const action = body.remove ? 'EXPENSE_DELETE' : body.id ? 'EXPENSE_EDIT' : 'EXPENSE';
    if (body.remove && !body.id) throw missing();
    if (!body.remove && (!body.amount || !body.description?.trim() || !body.categoryId)) throw new BadRequestException('Kategori, açıklama ve pozitif tutar gerekli.');
    const pin = body.approval;
    const approver = body.id && pin && pin.membershipId !== ctx.membershipId
      ? await verifyPin(this.db, ctx, pin.membershipId, pin.pin, action, null) : null;
    return this.db.run(ctx, async tx => {
      await lock(tx, ctx.branchId);
      const session = await this.current(tx, ctx, id);
      const { accountId, businessId, branchId, membershipId, staffName } = ctx;
      const scopeDay = { accountId, businessId, branchId, businessDate: session.businessDate };
      const data = { categoryId: body.categoryId!, description: body.description?.trim(), amount: body.amount! };
      if (!body.remove && !await tx.expenseCategory.findFirst({ where: { id: data.categoryId, businessId, archivedAt: null } })) throw missing();
      if (!body.id) {
        const row = await tx.expense.create({ data: { ...scopeDay, ...data, source: 'POS', paymentMethod: 'CASH_REGISTER', createdByName: staffName, createdById: membershipId } });
        await log(tx, ctx, session, action, row.amount, row.description!, row.id);
        return { id: row.id };
      }
      if (!approver && !permission(ctx, 'POS_APPROVE')) throw new ForbiddenException('Gider değişikliği için yönetici onayı gerekli.');
      const why = reason(body.reason);
      const old = await tx.expense.findFirst({ where: { ...scopeDay, id: body.id, source: 'POS', deletedAt: null } });
      if (!old) throw missing();
      const approval = await tx.posApproval.create({ data: { accountId, businessId, branchId, terminalId: ctx.terminalId, action, status: 'APPROVED',
        amount: body.remove ? old.amount : data.amount, reasons: ['RULE'], requestedByMembershipId: membershipId, requestedByName: staffName,
        approverMembershipId: approver?.membershipId ?? membershipId, approverName: approver?.fullName ?? staffName,
        method: approver ? 'PIN' : 'DIRECT', summary: why, snapshot: json({ id: old.id, amount: old.amount, description: old.description }), applyStatus: 'APPLIED' } });
      await tx.expense.update({ where: { id: old.id }, data: body.remove ? { deletedAt: new Date(), deletedByName: staffName, deletedById: membershipId }
        : { ...data, updatedByName: staffName, updatedById: membershipId } });
      await log(tx, ctx, session, action, approval.amount, why, old.id, { before: old.amount, approval: approval.id });
      return { id: old.id };
    });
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

  private async print(tx: Tx, ctx: StaffCtx, stats: Awaited<ReturnType<typeof report>>['stats'], title: string, extra: { label: string; value: string }[] = []) {
    const printer = await tx.posPrinter.findFirst({ where: { branchId: ctx.branchId, archivedAt: null, isDefault: true, kind: { not: 'KDS' } } });
    if (!printer) throw new BadRequestException('Şubeye varsayılan yazıcı atayın veya yazdırmadan kapatın.');
    const doc = await this.receipts.document(tx, ctx, 'REPORT', {
      title, branchName: ctx.branchName, businessName: ctx.businessName, from: stats.from.toISOString(), to: stats.to.toISOString(),
      printedAt: new Date().toISOString(), timezone: ctx.timezone, currency: ctx.currency, categories: stats.categories, payments: stats.methods,
      summary: [...stats.cards.map(c => ({ label: c.label, value: c.count ? String(c.value) : tl(c.value) })),
        { label: 'Net fiş toplamı', value: tl(stats.receiptTotal) },
        { label: 'Açık adisyon', value: String(stats.open.length) },
        { label: 'Tartılı ürün (kg)', value: String(stats.kg) },
        { label: 'Ödenmez', value: tl(sum(stats.payments, t => t.kind === 'UNPAID' ? t.amount : 0)) }, ...extra],
    }, { columns: printer.columns });
    return this.queue.enqueue(tx, { ...scope(ctx), printerId: printer.id, ...doc, kind: 'REPORT', createdByName: ctx.staffName, createdTerminalId: ctx.terminalId });
  }

  x(ctx: StaffCtx, query: ReportFilter) {
    return this.db.run(ctx, async tx => {
      const site = await coveredBranch(tx, ctx.access, ctx.branchId, ['POS_REPORTS_VIEW']);
      const s = await active(tx, ctx.branchId);
      const now = new Date();
      const p = await period(tx, site, now, s && query.scope !== 'branch' ? dayOf(s.businessDate) : undefined, query);
      const filter = query.scope === 'branch' ? query : { ...query, memberId: query.memberId ?? ctx.membershipId };
      if (!query.from && s && query.scope !== 'branch') {
        const handover = await tx.posCashMovement.findFirst({ where: { sessionId: s.id, kind: 'HANDOVER' }, orderBy: { createdAt: 'desc' } });
        p.from = handover?.createdAt ?? s.openedAt;
      }
      const { stats } = await report(tx, p, now, filter);
      const job = query.print ? await this.print(tx, ctx, stats, 'X · Ara rapor') : undefined;
      await log(tx, ctx, s, 'X', stats.revenue, job ? 'Yazdırıldı' : undefined, job?.id);
      return { ...withCosts(ctx.access, site, stats), job };
    }, { timeoutMs: 20000 });
  }

  close(ctx: StaffCtx, input: DayEnd, drawerId?: string) {
    return this.db.run(ctx, async tx => {
      const { branchId } = ctx;
      await lock(tx, branchId);
      const s = await this.current(tx, ctx, drawerId);
      if (s.id !== input.sessionId) throw missing();
      const now = new Date();
      const site = await coveredBranch(tx, ctx.access, branchId, ['POS_TAKE_PAYMENT']);
      const p = await period(tx, site, now, dayOf(s.businessDate));
      const summary = await report(tx, p, now);
      const { stats, control } = summary;
      checkEnd(control);
      // POS-10b: cihazda gönderilmemiş çevrimdışı ödeme varken Z alınırsa o ödemeler bu güne yazılamaz (kasa farkına düşer).
      const offline = await offlineChecks(tx, p);
      const queued = offline.queues;
      if (queued.length && !input.offlineQueueAck) {
        conflict('POS_OFFLINE_QUEUE', tmsg('Cihazda gönderilmemiş çevrimdışı ödeme var ({liste}). Cihazı internete bağlayıp kuyruğun gitmesini bekleyin ya da bilerek kapatın.', { liste: queued.map(q => `${q.name}: ${q.payments} ödeme, ${tl(q.amount)}`).join('; ') }));
      }
      const expenses = await tx.expense.aggregate({ where: { branchId, businessDate: s.businessDate, paymentMethod: 'CASH_REGISTER', deletedAt: null }, _sum: { amount: true } });
      const moves = await tx.posCashMovement.findMany({ where: { branchId, sessionId: s.id } });
      const system = expected(s.opening, moves, expenses._sum.amount ?? 0, stats.payments, stats.refunds, stats.collections);
      const count = declaration(input, system);
      const fiscalZ = await this.fiscal.close(tx, ctx, summary);
      const job = input.print ? await this.print(tx, ctx, stats, 'Z · Kasa kapanışı', [
        { label: 'ÖKC', value: zNumber(fiscalZ) ?? 'Z bekliyor' },
        ...(fiscalZ.difference ? [{ label: 'ÖKC farkı', value: tl(fiscalZ.difference) }] : []),
        { label: 'Açılış', value: tl(s.opening) }, { label: 'Gider', value: tl(system.expenses) }, { label: 'Cari tahsilat', value: tl(system.collections) },
        { label: 'Kurye nakdi', value: tl(system.courier) }, { label: 'Nakit', value: tl(count.cash) }, { label: 'Kart', value: tl(count.card) },
        ...count.banks.map(b => ({ label: b.name, value: tl(b.amount) })), { label: 'Mobil', value: tl(count.mobile) }, { label: 'Fark', value: tl(count.totalDiff) },
      ]) : undefined;
      const saved = await saveClosing(tx, ctx, s, stats, system, count, input.carryOver, fiscalZ, now);
      await log(tx, ctx, s, 'Z', stats.receiptTotal, count.note, saved.z.id, { diff: count.diff, manual: control.manual, job: job?.id, ...(queued.length ? { offlineQueue: queued } : {}), offline: offline.payments });
      if ((await tx.posDrawer.findUnique({ where: { branchId } }))?.resetStock) {
        await tx.posStockOut.deleteMany({ where: { branchId, OR: [{ remaining: null }, { remaining: 0, remainingMilli: 0 }] } });
      }
      await tx.posAccessGrant.deleteMany({ where: { terminalId: ctx.terminalId, kind: 'SESSION', membershipId: ctx.membershipId } });
      await tx.posTerminal.update({ where: { id: ctx.terminalId }, data: { staffSessionsValidAfter: now } });
      return { ...saved, system, ...count, job };
    }, { timeoutMs: 20000 });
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
      const where = { ...scope, id: snapshot.dayCloseId, businessDate: session.businessDate };
      const day = await tx.posDayClose.findFirst({ where });
      const plan = day?.fiscalZ as unknown as FiscalZ | null;
      if (!day || !plan || plan.expected !== day.total) throw missing();
      if (plan.status === 'OK') return plan;
      const ctx = { ...scope, businessId: site.businessId, access, membershipId };
      const fiscalZ = await this.fiscal.retry(tx, ctx, plan, session.terminalId);
      const zNo = zNumber(fiscalZ);
      await tx.posDayClose.update({ where, data: { zNo, fiscalZ: json(fiscalZ) } });
      await tx.posDrawerSession.update({ where: { ...scope, id: sessionId }, data: { snapshot: json({ ...snapshot, fiscalZ, zNo }) } });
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
      const { stats } = await report(tx, p, now, q);
      const issues = await mismatches(tx, id, await sales(tx, p));
      const sessions = await tx.posDrawerSession.findMany({ where: { branchId: id, openedAt: { gte: p.from, lt: p.to } }, orderBy: { openedAt: 'desc' } });
      const closings = await tx.cashClosing.findMany({ where: { branchId: id, businessDate: { in: sessions.map(s => s.businessDate) } }, select: { businessDate: true, status: true } });
      return { stats: withCosts(access, site, stats), issues, sessions: sessions.map(s => ({ ...s, status: closings.find(c => +c.businessDate === +s.businessDate)?.status })),
        timeline: await history(tx, access.accountId, id, p.from, p.to), manage: access.coversBranch('POS_MANAGE', site) };
    }, { timeoutMs: 20000 });
  }

  rules(access: Access, id: string, input: DrawerRules) {
    return this.db.run(access, async tx => {
      await coveredBranch(tx, access, id, ['POS_MANAGE']);
      return tx.posDrawer.upsert({ where: { branchId: id }, create: { accountId: access.accountId, branchId: id, ...input }, update: input });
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
