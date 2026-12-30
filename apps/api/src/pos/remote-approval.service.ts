import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PosApprovalRequest, Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { panelOrder, waitInfo } from './approval-wait';
import { appUrl } from '../mail/mail';
import { Access } from '../access/access';
import { DatabaseBusy } from '../db/pool';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { PosEventsService } from './events.service';
import { membersWithAccess } from './members';
import { verifyPin } from './pin-check';
import { StaffCtx } from './pos-auth.service';
import { assertTicketsVisible, seesAllTickets, visibleTickets } from './ticket-visibility';
import { ApprovalPinDto, TicketCommandDto } from './pos.dto';
import { currencyCode } from '../sales/currency';
import { PosTicketsService, saleCurrencyOf } from './tickets.service';
import { guard as guardFiscal } from './edocument/fiscal.service';
import { quoteRefund } from './refund-quote';
import { PAID_TICKET_COMMANDS } from './payments';
import { approvalTargets, assertUnchanged } from './remote-targets';
import { SELLING_ROLES } from './settings';
import { assertRefundRuleKept } from './refund-rule';
import { startOfDay } from './ticket-ops';
import { ApprovalDevices, approvalError, assertPending, canDecide, canDecideHere, channelsFor, channelsOf, deadlines, DecisionDto, defaults, eligible, failureCode, remoteApprovers, RemotePolicyDto, signature, validSignature } from './remote-policy';
import { tmsg } from '../i18n/msg';
import { t, translateText } from '../i18n/dictionary';
import { recipientLanguage } from '../i18n/language';
import { undoneEvents } from './undone-events';

const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
const missing = () => new NotFoundException('Onay talebi bulunamadı.');
const forbidden = () => approvalError(403, 'not_approver', tmsg('Bu talebe karar veremezsiniz.'));
const required = () => approvalError(422, 'APPROVER_REQUIRED', tmsg('İşlem için yetkili bir onaycı seçin.'));
const link = (id: string) => '/panel/satis-ekrani/onaylar?id=' + id;

async function policyFor(tx: Tx, branchId: string) {
  const policy = await tx.posRemotePolicy.findUnique({ where: { branchId } });
  return (policy?.settings as unknown as RemotePolicyDto) ?? defaults;
}

function approvalTerminals(tx: Tx, accountId: string, branchId: string) {
  return tx.posTerminal.findMany({
    where: { accountId, branchId, revokedAt: null, tokenHash: { not: null },
      OR: [{ profileId: null }, { profile: { accountId, archivedAt: null, role: { in: [...SELLING_ROLES] } } }] },
    select: { id: true, name: true },
  });
}

async function lock(tx: Tx, accountId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM pos_approval_requests WHERE account_id = ${accountId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  const row = await tx.posApprovalRequest.findUnique({ where: { id } });
  if (!row) throw missing();
  return row;
}

@Injectable()
export class RemoteApprovalService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(
    private readonly db: PrismaService,
    private readonly tickets: PosTicketsService,
    private readonly events: PosEventsService,
    private readonly notifications: NotificationsService,
    private readonly devices: ApprovalDevices,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.tick().catch(() => Logger.error('Onayların süre denetimi tamamlanamadı.')).finally(() => { this.running = false; });
    }, 10_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  settings(access: Access, branchId: string, update?: RemotePolicyDto) {
    return this.db.run(access, async tx => {
      const branch = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null } });
      if (!branch || !access.coversBranch('POS_MANAGE', branch)) throw new ForbiddenException();
      const members = (await membersWithAccess(tx, access.accountId)).filter(m => m.access.coversBranch('POS_APPROVE', branch));
      const terminals = await approvalTerminals(tx, access.accountId, branchId);
      const roles = await tx.role.findMany({ where: { id: { in: members.map(m => m.access.roleId) } }, select: { id: true, name: true } });
      if (update) {
        if (!update.people.length && !update.roles.length || update.people.some(p => !members.some(m => m.membershipId === p.membershipId) ||
            !channelsOf(p).app && !channelsOf(p).terminals.length || channelsOf(p).terminals.some(id => !terminals.some(t => t.id === id))) || update.roles.some(id => !roles.some(r => r.id === id)) ||
            update.rules.some(r => r.enabled && !members.some(m => eligible(m, branch, r.action, update)))) throw required();
        await assertRefundRuleKept(tx, access, branch.businessId, { branch, overrides: update.rules });
        const settings = json(update);
        await tx.posRemotePolicy.upsert({ where: { branchId }, create: { accountId: access.accountId, branchId, settings }, update: { settings } });
        await audit(tx, access, { action: 'pos.approval_rules_updated', entityType: 'Branch', entityId: branchId,
          meta: { minutes: update.minutes, timeout: update.timeout, people: update.people.length, roles: update.roles, rules: update.rules.map(r => ({ ...r })) } });
        onCommit(() => this.events.publish(branchId, { type: 'settings' }));
      }
      const limits = await tx.posRoleLimit.findMany({ where: { businessId: branch.businessId },
        select: { role: { select: { name: true } }, maxDiscountAmount: true, maxDiscountPercent: true, maxPriceDropPercent: true,
          maxTreatDaily: true, maxVoidCountDaily: true, maxVoidAmountDaily: true } });
      const recent = await tx.posTicketEvent.findMany({
        where: { ticket: { branchId }, amount: { gt: 0 }, createdAt: { gte: new Date(Date.now() - 30 * 86400000) } },
        select: { type: true, amount: true },
      });
      return { manyChannels: true, settings: update ?? await policyFor(tx, branchId), roles, terminals, recent, limits,
        people: members.map(m => ({ id: m.membershipId, name: m.fullName, roleId: m.access.roleId,
          scope: m.access.scopeOf('POS_APPROVE') })) };
    });
  }

  async branches(access: Access) {
    return this.db.run(access, async tx => (await tx.branch.findMany({
      where: { archivedAt: null }, select: { id: true, businessId: true, name: true },
    })).filter(b => access.coversBranch('POS_APPROVE', b)).map(b => ({ ...b, manage: access.coversBranch('POS_MANAGE', b) })));
  }

  async list(access: Access, terminal?: StaffCtx, filter: { from?: string; to?: string; requester?: string } = {}) {
    const branches = terminal ? [{ id: terminal.branchId, name: terminal.branchName, businessId: terminal.businessId }] : await this.branches(access);
    const from = filter.from ? new Date(filter.from) : null;
    const to = filter.to ? new Date(filter.to) : null;
    if (from && to && from > to) throw new BadRequestException('Başlangıç bitişten sonra olamaz.');
    const range = from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : null;
    return this.db.run(access, async tx => {
      const rows = await tx.posApprovalRequest.findMany({
        where: {
          branchId: { in: branches.map(b => b.id) },
          ...(terminal ? { OR: [{ decision: 'PENDING' }, { requesterId: terminal.membershipId }] } : {}),
          // Bekleyen talep tarihten bağımsız görünür; geçmiş seçilen aralıkla sınırlanır.
          ...(range ? { AND: [{ OR: [{ decision: 'PENDING' }, range] }] } : {}),
          ...(filter.requester ? { requesterId: filter.requester } : {}),
        },
        orderBy: { createdAt: 'desc' },
      });
      const policies = await tx.posRemotePolicy.findMany({ where: { accountId: access.accountId, branchId: { in: branches.map(b => b.id) } } });
      const byBranch = new Map(policies.map(p => [p.branchId, p.settings as unknown as RemotePolicyDto]));
      // u-pano: panelde bekleyenler en uzun bekleyenden başlar; terminalin sırası değişmez.
      // Kasada başkasının adisyonunu göremeyen kişi, onun bekleyen talebinin tutarını da görmez.
      const shown = terminal && !seesAllTickets(terminal)
        ? new Set((await tx.posTicket.findMany({ where: { id: { in: rows.map(r => r.ticketId) }, ...visibleTickets(terminal) }, select: { id: true } })).map(t => t.id)) : null;
      await fillCurrency(tx, rows);
      const now = new Date();
      const ordered = terminal ? rows : panelOrder(rows, now);
      return { branches: branches.map(b => ({ ...b, requesters: requesterSummary(rows.filter(r => r.branchId === b.id)) })),
        requesters: requesterSummary(rows), rows: ordered.map(({ recipients, command, ...r }) => {
        const own = r.requesterId === access.membershipId;
        const scheduled = r.decision === 'PENDING' && !r.smsSentAt && r.smsAt < r.expiresAt;
        const branch = branches.find(b => b.id === r.branchId);
        const policy = byBranch.get(r.branchId) ?? defaults;
        const permitted = !!branch && recipients.includes(access.membershipId) &&
          canDecideHere(policy, access.membershipId, terminal?.terminalId) &&
          canDecide({ access, membershipId: access.membershipId }, branch, r.action, policy);
        // Diğer garsonlar açık talebin yalnız işlem özetini görür.
        if (terminal && !own && !permitted && shown && !shown.has(r.ticketId)) return { id: r.id, ticketId: r.ticketId, summary: '', decision: r.decision, expiresAt: r.expiresAt, action: r.action, amount: 0, hidden: true };
        if (terminal && !own && !permitted) return { id: r.id, ticketId: r.ticketId, summary: r.summary, decision: r.decision, expiresAt: r.expiresAt, action: r.action, amount: r.amount };
        const local = !terminal || r.terminalId === terminal.terminalId;
        return { ...r, own, scheduled, local, canDecide: permitted && !own, ...waitInfo(r, now) };
      }) };
    });
  }

  private announce(r: PosApprovalRequest, terminalId = r.terminalId) {
    onCommit(() => this.events.publish(r.branchId, { type: 'approval', terminalId, requestId: r.id, ticketId: r.ticketId, state: r.result ?? r.decision }));
  }

  request(ctx: StaffCtx, ticketId: string, command: TicketCommandDto) {
    const { accountId, branchId, terminalId, membershipId: requesterId } = ctx;
    return this.db.run({ accountId }, async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-request:' + accountId + ':' + command.clientOpId}, 0))`;
      const old = await tx.posApprovalRequest.findFirst({ where: { clientOpId: command.clientOpId } });
      if (old) {
        if (old.requesterId !== requesterId || old.ticketId !== ticketId || old.terminalId !== terminalId) throw missing();
        return { id: old.id, decision: old.decision };
      }
      await assertTicketsVisible(tx, ctx, [ticketId, command.targetTicketId]);
      const targets = await approvalTargets(tx, ctx, ticketId, command);
      const gate = await this.tickets.preview(tx, ctx, ticketId, targets.command);
      const { ticket } = targets;
      const policy = await policyFor(tx, branchId);
      const branch = { id: branchId, businessId: ctx.businessId };
      const terminals = await approvalTerminals(tx, accountId, branchId);
      const recipients = remoteApprovers(await membersWithAccess(tx, accountId), branch, gate.action, policy, m => {
        const to = channelsFor(policy, m.membershipId);
        return m.membershipId !== requesterId && gate.allows(m) && (to.app || to.terminals.some(id => terminals.some(t => t.id === id)));
      }, gate.ownerDecides).map(m => m.membershipId);
      if (!recipients.length) throw required();
      const now = new Date();
      const undone = [...await undoneEvents(tx, { membershipId: requesterId }, startOfDay(ctx.timezone, now))];
      const daily = async (types: string[]) => {
        const events = await tx.posTicketEvent.findMany({ where: { membershipId: requesterId, ticket: { branchId }, type: { in: types }, id: { notIn: undone },
          createdAt: { gte: startOfDay(ctx.timezone, now), lte: now } }, select: { amount: true, ticket: { select: { saleId: true } } } });
        // Satışı yazılmış adisyon kendi biriminde, açık adisyon işletmenin birimindedir. Birim karışıksa tutarın birimi yoktur.
        const sales = new Set(events.flatMap((e) => (e.ticket.saleId ? [e.ticket.saleId] : [])));
        const units = new Set((await tx.sale.findMany({ where: { id: { in: [...sales] } }, select: { currency: true }, distinct: ['currency'] })).map((x) => currencyCode(x.currency)));
        if (!events.length || events.some((e) => !e.ticket.saleId)) units.add(currencyCode(ctx.currency));
        return { count: events.length, amount: events.reduce((n, e) => n + (e.amount ?? 0), 0), ...(units.size === 1 ? { currency: [...units][0] } : {}) };
      };
      const voids = await daily(['VOID_LINE', 'CANCEL_TICKET', 'WASTE_LINE']);
      const treats = await daily(['TREAT']);
      // Onaycı, iade komutunun dağıtacağı ödemeleri görür. Biten iadede bütün parçalar başarılıdır; fiş kimliği aranmaz.
      const parts = gate.action === 'REFUND' && command.type === 'REFUND' ? quoteRefund(ticket, ticket.refunds.map(r => ({ ...r, saleId: null })), command.lines).parts : [];
      const snapshot = json({
        currency: await saleCurrencyOf(tx, ticket) ?? ctx.currency,
        branchName: ctx.branchName, terminalName: ctx.terminalName, tableName: ticket.table?.name, number: ticket.number,
        ...targets.snapshot, version: ticket.version, total: ticket.total, discountTotal: ticket.discountTotal,
        lines: ticket.lines.map(l => ({ id: l.id, name: l.name, quantity: Number(l.quantity), refundedQuantity: Number(l.refundedQuantity),
          requestedQuantity: command.lines?.filter(p => p.lineId === l.id).reduce((n, p) => n + (p.quantity ?? Number(l.quantity) - Number(l.refundedQuantity)), 0),
          unitPrice: l.unitPrice, selected: l.id === command.lineId || !!command.lineIds?.includes(l.id) || !!command.lines?.some(p => p.lineId === l.id) })),
        payments: ticket.payments.map(p => ({ id: p.id, name: p.name, kind: p.kind, amount: p.amount, status: p.status,
          selected: command.type === 'REFUND' ? parts.some(part => part.id === p.id) : p.id === command.paymentId,
          requestedRefund: parts.find(part => part.id === p.id)?.amount, refunded: p.refundedAmount, device: ['TERMINAL', 'QR'].includes(p.source) })),
        restock: command.type === 'REFUND' ? command.restock ?? true : undefined,
        voids, treats, suspicious: voids.count >= 5 || gate.action === 'TICKET_CANCEL' || (gate.percent ?? 0) >= 30,
        reasons: gate.reasons, reason: command.reason, note: command.reasonNote, unitPrice: command.unitPrice,
        discountType: command.discountType, discountValue: command.discountValue, quantity: command.quantity,
      });
      const row = await tx.posApprovalRequest.create({ data: {
        accountId, branchId, terminalId, ticketId, clientOpId: command.clientOpId, requesterId, requesterName: ctx.staffName,
        action: gate.action, amount: gate.amount, summary: gate.summary, snapshot, command: json(command), recipients, ...deadlines(now, policy),
      } });
      const title = 'Satış onayı bekliyor';
      await this.notifications.notifyLocalized(tx, accountId, { kind: 'POS_APPROVAL', recipients, inAppOnly: true, title: (lang) => t(lang, title), body: (lang) => translateText(lang, row.summary),
        entityType: 'POS_APPROVAL', entityId: row.id, link: link(row.id) });
      const routes = recipients.map(id => ({ id, ...channelsFor(policy, id) }));
      // Kaldırılmış kasaya haber gitmez.
      const tills = new Set(routes.flatMap(r => r.terminals).filter(id => terminals.some(t => t.id === id)));
      for (const till of tills) this.announce(row, till);
      const destinations = [...routes.filter(r => r.app).map(r => 'member:' + r.id), ...[...tills].map(id => 'terminal:' + id)];
      onCommit(() => this.devices.push.send(destinations.map(token => ({ token, title, body: row.summary,
        data: { kind: 'POS_APPROVAL', id: row.id, accountId, link: link(row.id) } }))));
      this.announce(row);
      return { id: row.id, decision: row.decision };
    });
  }

  async pin(ctx: StaffCtx, id: string, dto: ApprovalPinDto) {
    const row = await this.db.run({ accountId: ctx.accountId }, tx => tx.posApprovalRequest.findFirst({
      where: { id, branchId: ctx.branchId, requesterId: ctx.membershipId, terminalId: ctx.terminalId },
    }));
    if (!row) throw missing();
    if (dto.membershipId === ctx.membershipId) throw forbidden();
    assertPending(row, new Date());
    const member = await verifyPin(this.db, ctx, dto.membershipId, dto.pin, row.action, { id: row.ticketId, number: (row.snapshot as { number: number }).number });
    return this.decide(member.access, id, { decision: 'APPROVED' }, 'POS_PIN');
  }

  withdraw(ctx: StaffCtx, id: string) {
    return this.db.run({ accountId: ctx.accountId }, async tx => {
      const row = await lock(tx, ctx.accountId, id);
      if (row.branchId !== ctx.branchId || row.requesterId !== ctx.membershipId) throw forbidden();
      assertPending(row, new Date());
      const saved = await tx.posApprovalRequest.update({ where: { id }, data: { decision: 'WITHDRAWN', decidedAt: new Date(), decidedBy: ctx.membershipId, decidedName: ctx.staffName } });
      this.announce(saved);
      return { decision: saved.decision };
    });
  }

  async decide(access: Access, id: string, dto: DecisionDto, via?: 'POS_PIN' | 'TERMINAL', terminal?: StaffCtx) {
    const { accountId, membershipId } = access;
    const row = await this.db.run(access, async tx => {
      const r = await lock(tx, accountId, id);
      const branch = await tx.branch.findFirst({ where: { id: r.branchId, archivedAt: null } });
      const [member] = await membersWithAccess(tx, accountId, { ids: [membershipId] });
      const policy = await policyFor(tx, r.branchId);
      if (via === 'TERMINAL' && (!terminal || terminal.accountId !== accountId || terminal.branchId !== r.branchId ||
        !canDecideHere(policy, membershipId, terminal.terminalId) || dto.signature ||
        !(await approvalTerminals(tx, accountId, r.branchId)).some(t => t.id === terminal.terminalId))) throw forbidden();
      if (!branch || membershipId === r.requesterId || !member ||
        (via !== 'POS_PIN' && !r.recipients.includes(membershipId)) ||
        !canDecide(member, branch, r.action, via === 'POS_PIN' ? defaults : policy)) throw forbidden();
      const now = new Date();
      assertPending(r, now);
      if (dto.signature != null && (!r.smsSentAt || !validSignature(r, membershipId, dto.signature))) throw forbidden();
      if (dto.decision === 'CANCELED' && !access.coversBranch('POS_MANAGE', branch)) throw forbidden();
      if (r.action === 'WASTE' && dto.decision === 'APPROVED' && !dto.note?.trim() && via !== 'POS_PIN') {
        throw approvalError(422, 'note_required', tmsg('Zayi kararı için not yazın.'));
      }
      const saved = await tx.posApprovalRequest.update({ where: { id }, data: {
        decision: dto.decision, decidedBy: membershipId, decidedName: member.fullName, decidedAt: now, decisionNote: dto.note?.trim() || null,
        ...(terminal ? { snapshot: json({ ...(r.snapshot as object), decisionTerminalId: terminal.terminalId }) } : {}),
        decidedVia: via ?? (dto.signature ? 'SMS_LINK' : dto.channel ?? 'PANEL'),
      } });
      this.announce(saved);
      return saved;
    });
    const result = row.decision === 'APPROVED' ? await this.apply(row) : null;
    return { id, decision: row.decision, result };
  }

  private async apply(row: PosApprovalRequest) {
    const { accountId, branchId, id, ticketId, terminalId } = row;
    try {
      const outcome = await this.db.run({ accountId }, async tx => {
        const r = await lock(tx, accountId, id);
        if (r.result || r.decision !== 'APPROVED') return r.result;
        // İşlem kaydedilip cihaz sonucu bekleniyorsa komut bir daha gönderilmez.
        if (await tx.posApproval.findFirst({ where: { accountId, branchId, ticketId, id }, select: { id: true } })) {
          return this.deviceResult(tx, r);
        }
        const terminal = await tx.posTerminal.findFirst({ where: { id: terminalId, branchId, revokedAt: null, tokenHash: { not: null } },
          include: { branch: { include: { business: true } } } });
        if (!terminal || terminal.branch.archivedAt || terminal.branch.business.archivedAt) throw forbidden();
        const b = terminal.branch;
        const people = await membersWithAccess(tx, accountId, { ids: [r.requesterId, r.decidedBy!] });
        const actor = people.find(p => p.membershipId === r.requesterId);
        const manager = people.find(p => p.membershipId === r.decidedBy);
        if (!actor?.access.coversBranch('POS_SELL', b) || !manager) throw forbidden();
        const policy = r.decidedVia === 'POS_PIN' ? defaults : await policyFor(tx, branchId);
        if (!canDecide(manager, b, r.action, policy)) throw forbidden();
        const snapshot = r.snapshot as { fingerprint?: string; decisionTerminalId?: string };
        if (r.decidedVia === 'TERMINAL' && (!snapshot.decisionTerminalId ||
            !canDecideHere(policy, manager.membershipId, snapshot.decisionTerminalId) ||
            !(await approvalTerminals(tx, accountId, branchId)).some(t => t.id === snapshot.decisionTerminalId))) throw forbidden();
        const targets = await approvalTargets(tx, r, ticketId, r.command as unknown as TicketCommandDto);
        const { command, ticket } = targets;
        if (ticket.status !== 'OPEN' && !(ticket.status === 'PAID' && PAID_TICKET_COMMANDS.has(command.type))) {
          throw approvalError(409, 'TICKET_CLOSED', tmsg('Adisyon kapandı.'));
        }
        if (snapshot.fingerprint !== targets.snapshot.fingerprint) {
          // Mali kilit varsa genel değişiklik uyarısından önce kilit nedenini göster.
          await guardFiscal(tx, { accountId, branchId, businessId: b.businessId }, ticketId, command.type, command.targetTicketId, true);
        }
        assertUnchanged(snapshot, targets.snapshot);
        const after = await this.tickets.applyRequest(tx, {
          accountId, branchId, businessId: b.businessId, terminalId, terminalName: terminal.name, branchName: b.name, businessName: b.business.name,
          timezone: b.timezone ?? b.business.timezone, currency: b.business.currency, staffName: actor.fullName,
          membershipId: actor.membershipId, access: actor.access, userId: actor.userId,
        }, ticketId, command, { ...manager, request: { id, action: r.action, amount: r.amount, via: r.decidedVia!, requestedAt: r.createdAt, decidedAt: r.decidedAt! } });
        if (after) return after;
        const saved = await tx.posApprovalRequest.update({ where: { id }, data: { result: 'APPLIED' } });
        this.announce(saved);
        return saved.result;
      });
      if (typeof outcome !== 'function') return outcome;
      // Cihaz yanıtını yalnız ödeme veya iade kaydından oku. Belirsiz
      // sonuçta zamanlayıcı yeniden tahsilat ya da iade başlatmaz.
      try { await outcome(); } catch { Logger.warn('Onaylanan işlemin cihaz sonucu denetleniyor.'); }
      return await this.db.run({ accountId }, async tx => this.deviceResult(tx, await lock(tx, accountId, id)));
    } catch (err) {
      // Yoğunluk ret değildir: onay sonuçsuz kalır, zamanlayıcı yeniden uygular.
      if (err instanceof DatabaseBusy) return null;
      // Başarısız adisyon işlemi tamamen geri alındıktan sonra sonucu yaz.
      return this.db.run({ accountId }, async tx => {
        const r = await lock(tx, accountId, id);
        if (r.result) return r.result;
        if (await tx.posApproval.findFirst({ where: { accountId, branchId, ticketId, id }, select: { id: true } })) return this.deviceResult(tx, r);
        const saved = await tx.posApprovalRequest.update({ where: { id }, data: { result: 'FAILED', failureCode: failureCode(err, row.action) } });
        this.announce(saved);
        return saved.result;
      });
    }
  }

  private async deviceResult(tx: Tx, r: PosApprovalRequest) {
    if (r.result) return r.result;
    const { accountId, ticketId, branchId, id: approvalId } = r;
    let failureCode: string | null = null;
    if (r.action === 'PAYMENT_DELETE') {
      const payment = await tx.posTicketPayment.findFirst({
        where: { accountId, ticketId, approvalId, id: (r.command as { paymentId: string }).paymentId }, select: { status: true },
      });
      if (!payment || payment.status === 'PENDING_DEVICE_VOID') return null;
      if (payment.status !== 'VOIDED') failureCode = 'payment_removal_failed';
    } else if ((r.command as { type?: string }).type === 'PAYMENT_RETURN') {
      const { paymentId } = r.command as { paymentId: string };
      const payment = await tx.posTicketPayment.findFirst({ where: { accountId, ticketId, id: paymentId }, select: { status: true } });
      if (payment?.status !== 'RETURNED') {
        const refund = await tx.posRefund.findFirst({ where: { accountId, branchId, ticketId, approvalId }, select: { payments: true } });
        const parts = refund?.payments as { status: string }[] | undefined;
        if (!parts?.length || parts.some(p => p.status === 'PENDING')) return null;
        failureCode = 'refund_device_failed';
      }
    } else if (r.action === 'REFUND') {
      const refund = await tx.posRefund.findFirst({ where: { accountId, branchId, ticketId, approvalId }, select: { payments: true } });
      const parts = refund?.payments as { status: string }[] | undefined;
      if (!parts?.length || parts.some(p => p.status === 'PENDING')) return null;
      if (parts.some(p => p.status !== 'SUCCESS')) failureCode = 'refund_device_failed';
    }
    const saved = await tx.posApprovalRequest.update({ where: { id: r.id }, data: { result: failureCode ? 'FAILED' : 'APPLIED', failureCode } });
    this.announce(saved);
    return saved.result;
  }

  async tick(now = new Date()) {
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_approval_due_accounts(${now.toISOString()}::timestamp) AS id`);
    for (const { id } of accounts) {
      // Bir işletmenin kilidi ya da hatası ötekilerin onaylarını durdurmasın; kalanı sonraki turda denenir.
      await this.tickAccount(id, now).catch(e => {
        if (e instanceof DatabaseBusy) Logger.warn('Yoğun bir hesabın onay denetimi sonraki tura kaldı.');
        else Logger.error('Onayların süre denetimi tamamlanamadı.');
      });
    }
  }

  private async tickAccount(accountId: string, now: Date) {
    const due = await this.db.run({ accountId }, tx => tx.posApprovalRequest.findMany({ where: { OR: [
      { decision: 'PENDING', OR: [{ expiresAt: { lte: now } }, { smsSentAt: null, smsAt: { lte: now } }] },
      { decision: 'APPROVED', result: null },
    ] } }));
    for (const row of due) {
      if (row.decision === 'APPROVED') { await this.apply(row); continue; }
      await this.db.run({ accountId }, async tx => {
        const r = await lock(tx, accountId, row.id);
        if (r.decision !== 'PENDING') return;
        if (r.expiresAt <= now) {
          const saved = await tx.posApprovalRequest.update({ where: { id: r.id }, data: { decision: 'EXPIRED', failureCode: 'expired', decidedAt: now } });
          this.announce(saved);
        } else if (!r.smsSentAt && r.smsAt <= now) {
          const branch = await tx.branch.findFirst({ where: { id: r.branchId, archivedAt: null } });
          const policy = await policyFor(tx, r.branchId);
          const ids = (await membersWithAccess(tx, accountId, { ids: r.recipients }))
            .filter(m => branch && canDecide(m, branch, r.action, policy)).map(m => m.membershipId);
          const people = await tx.membership.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, user: { select: { phone: true } } } });
          for (const p of people) if (p.user.phone) {
            const lang = await recipientLanguage(tx, { accountId, membershipId: p.id });
            const text = t(lang, 'Satış onayı {link}', { link: appUrl() + link(r.id) + '#sms=' + signature(r, p.id) });
            onCommit(() => this.devices.sms.send({ to: p.user.phone!, text }));
          }
          await tx.posApprovalRequest.update({ where: { id: r.id }, data: { smsSentAt: now } });
        }
      });
    }
  }
}

/** Birim saklanmadan önce açılmış taleplerde adisyonun satışındaki birim yazılır; satışı yoksa boş kalır. */
async function fillCurrency(tx: Tx, rows: PosApprovalRequest[]): Promise<void> {
  const old = rows.filter((r) => r.snapshot && typeof r.snapshot === 'object' && !Array.isArray(r.snapshot) && !(r.snapshot as { currency?: string }).currency);
  if (!old.length) return;
  const sold = await tx.posTicket.findMany({ where: { id: { in: [...new Set(old.map((r) => r.ticketId))] }, saleId: { not: null } }, select: { id: true, saleId: true } });
  const units = new Map((await tx.sale.findMany({ where: { id: { in: sold.map((t) => t.saleId!) } }, select: { id: true, currency: true } })).map((s) => [s.id, s.currency]));
  const byTicket = new Map(sold.map((t) => [t.id, units.get(t.saleId!)]));
  for (const r of old) {
    const currency = byTicket.get(r.ticketId);
    if (currency) r.snapshot = { ...(r.snapshot as Prisma.JsonObject), currency };
  }
}

/**
 * Talep edene göre özet: kaç talep, kaçı onaylandı / reddedildi / süresi
 * doldu, toplam tutar ve onaylanma oranı (en çok talep edenden aza).
 * `amounts` toplamı birimlere ayırır; birimi bilinmeyen eski talepler `null` altındadır.
 */
export function requesterSummary(rows: { requesterId: string; requesterName: string; decision: string; amount: number; snapshot?: unknown }[]) {
  const map = new Map<string, { requesterId: string; name: string; total: number; approved: number; rejected: number; expired: number; pending: number; amount: number; units: Map<string | null, number> }>();
  for (const r of rows) {
    const s = map.get(r.requesterId) ?? { requesterId: r.requesterId, name: r.requesterName, total: 0, approved: 0, rejected: 0, expired: 0, pending: 0, amount: 0, units: new Map<string | null, number>() };
    s.total++;
    s.amount += r.amount;
    const unit = (r.snapshot as { currency?: string } | null | undefined)?.currency ?? null;
    s.units.set(unit, (s.units.get(unit) ?? 0) + r.amount);
    if (r.decision === 'APPROVED') s.approved++;
    else if (r.decision === 'REJECTED') s.rejected++;
    else if (r.decision === 'EXPIRED') s.expired++;
    else if (r.decision === 'PENDING') s.pending++;
    map.set(r.requesterId, s);
  }
  return [...map.values()]
    .map(({ units, ...s }) => ({ ...s, amounts: [...units].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => (a.currency ?? '~').localeCompare(b.currency ?? '~')), approvalRate: s.approved + s.rejected ? Math.round((s.approved / (s.approved + s.rejected)) * 100) : null }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'tr'));
}
