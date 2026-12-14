import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PosApprovalRequest, Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { appUrl } from '../mail/mail';
import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { PosEventsService } from './events.service';
import { membersWithAccess } from './members';
import { verifyPin } from './pin-check';
import { StaffCtx } from './pos-auth.service';
import { ApprovalPinDto, TicketCommandDto } from './pos.dto';
import { PosTicketsService } from './tickets.service';
import { startOfDay } from './ticket-ops';
import { ApprovalDevices, approvalError, assertPending, deadlines, DecisionDto, defaults, eligible, failureCode, RemotePolicyDto, signature, validSignature } from './remote-policy';

const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
const missing = () => new NotFoundException('Onay talebi bulunamadı.');
const forbidden = () => approvalError(403, 'not_approver', 'Bu talebe karar veremezsiniz.');
const required = () => approvalError(422, 'APPROVER_REQUIRED', 'İşlem için yetkili bir onaycı seçin.');
const link = (id: string) => '/panel/satis-ekrani/onaylar?id=' + id;

async function policyFor(tx: Tx, branchId: string) {
  const policy = await tx.posRemotePolicy.findUnique({ where: { branchId } });
  return (policy?.settings as unknown as RemotePolicyDto) ?? defaults;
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
      const terminals = await tx.posTerminal.findMany({ where: { branchId, revokedAt: null, tokenHash: { not: null } }, select: { id: true, name: true } });
      const roles = await tx.role.findMany({ where: { id: { in: members.map(m => m.access.roleId) } }, select: { id: true, name: true } });
      if (update) {
        if (!update.people.length && !update.roles.length || update.people.some(p => !members.some(m => m.membershipId === p.membershipId) ||
            p.terminalId && !terminals.some(t => t.id === p.terminalId)) || update.roles.some(id => !roles.some(r => r.id === id)) ||
            update.rules.some(r => r.enabled && !members.some(m => eligible(m, branch, r.action, update)))) throw required();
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
      return { settings: update ?? await policyFor(tx, branchId), roles, terminals, recent, limits,
        people: members.map(m => ({ id: m.membershipId, name: m.fullName })) };
    });
  }

  async branches(access: Access) {
    return this.db.run(access, async tx => (await tx.branch.findMany({
      where: { archivedAt: null }, select: { id: true, businessId: true, name: true },
    })).filter(b => access.coversBranch('POS_APPROVE', b)).map(b => ({ ...b, manage: access.coversBranch('POS_MANAGE', b) })));
  }

  async list(access: Access, terminal?: StaffCtx) {
    const branches = terminal ? [{ id: terminal.branchId, name: terminal.branchName, businessId: terminal.businessId }] : await this.branches(access);
    return this.db.run(access, async tx => {
      const rows = await tx.posApprovalRequest.findMany({
        where: { branchId: { in: branches.map(b => b.id) }, ...(terminal ? { OR: [{ decision: 'PENDING' }, { requesterId: terminal.membershipId }] } : {}) },
        orderBy: { createdAt: 'desc' },
      });
      return { branches, rows: rows.map(({ recipients, command, ...r }) => {
        const own = r.requesterId === access.membershipId;
        const scheduled = r.decision === 'PENDING' && !r.smsSentAt && r.smsAt < r.expiresAt;
        const permitted = recipients.includes(access.membershipId);
        // Diğer garsonlar açık talebin yalnız işlem özetini görür.
        if (terminal && !own && !permitted) return { id: r.id, ticketId: r.ticketId, summary: r.summary, decision: r.decision, expiresAt: r.expiresAt, action: r.action, amount: r.amount };
        const local = !terminal || r.terminalId === terminal.terminalId;
        return { ...r, own, scheduled, local, canDecide: permitted && !own };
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
      const gate = await this.tickets.preview(tx, ctx, ticketId, command);
      const ticket = await tx.posTicket.findFirstOrThrow({ where: { id: ticketId, branchId }, include: { lines: { where: { removedAt: null } }, payments: true, table: true } });
      const policy = await policyFor(tx, branchId);
      const branch = { id: branchId, businessId: ctx.businessId };
      const recipients = (await membersWithAccess(tx, accountId)).filter(m => m.membershipId !== requesterId && gate.allows(m) && eligible(m, branch, gate.action, policy)).map(m => m.membershipId);
      if (!recipients.length) throw required();
      const now = new Date();
      const daily = async (types: string[]) => {
        const v = await tx.posTicketEvent.aggregate({ where: { membershipId: requesterId, ticket: { branchId }, type: { in: types },
          createdAt: { gte: startOfDay(ctx.timezone, now), lte: now } }, _sum: { amount: true }, _count: true });
        return { count: v._count, amount: v._sum.amount ?? 0 };
      };
      const voids = await daily(['VOID_LINE', 'CANCEL_TICKET', 'WASTE_LINE']);
      const treats = await daily(['TREAT']);
      const target = command.targetTicketId ? await tx.posTicket.findFirst({ where: { id: command.targetTicketId, branchId }, select: { version: true } }) : null;
      if (command.targetTicketId && !target) throw missing();
      const snapshot = json({
        branchName: ctx.branchName, terminalName: ctx.terminalName, tableName: ticket.table?.name, number: ticket.number,
        version: ticket.version, targetVersion: target?.version, total: ticket.total, discountTotal: ticket.discountTotal,
        lines: ticket.lines.map(l => ({ id: l.id, name: l.name, quantity: Number(l.quantity), unitPrice: l.unitPrice, selected: l.id === command.lineId || !!command.lineIds?.includes(l.id) || !!command.lines?.some(p => p.lineId === l.id) })),
        payments: ticket.payments.map(p => ({ id: p.id, name: p.name, amount: p.amount })),
        voids, treats, suspicious: voids.count >= 5 || gate.action === 'TICKET_CANCEL' || (gate.percent ?? 0) >= 30,
        reasons: gate.reasons, reason: command.reason, note: command.reasonNote, unitPrice: command.unitPrice,
        discountType: command.discountType, discountValue: command.discountValue, quantity: command.quantity,
      });
      const row = await tx.posApprovalRequest.create({ data: {
        accountId, branchId, terminalId, ticketId, clientOpId: command.clientOpId, requesterId, requesterName: ctx.staffName,
        action: gate.action, amount: gate.amount, summary: gate.summary, snapshot, command: json(command), recipients, ...deadlines(now, policy),
      } });
      const title = 'Satış onayı bekliyor';
      await this.notifications.notify(tx, accountId, { kind: 'POS_APPROVAL', recipients, inAppOnly: true, title, body: row.summary,
        entityType: 'POS_APPROVAL', entityId: row.id, link: link(row.id) });
      const destinations = new Set(recipients.map(id => {
        const device = policy.people.find(p => p.membershipId === id)?.terminalId;
        if (device) this.announce(row, device);
        return device ? 'terminal:' + device : 'member:' + id;
      }));
      onCommit(() => this.devices.push.send([...destinations].map(token => ({ token, title, body: row.summary,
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

  async decide(access: Access, id: string, dto: DecisionDto, via?: 'POS_PIN' | 'TERMINAL', branchId?: string) {
    const { accountId, membershipId } = access;
    const row = await this.db.run(access, async tx => {
      const r = await lock(tx, accountId, id);
      const branch = await tx.branch.findFirst({ where: { id: r.branchId, archivedAt: null } });
      const [member] = await membersWithAccess(tx, accountId, { ids: [membershipId] });
      const policy = await policyFor(tx, r.branchId);
      if (!branch || (branchId && branch.id !== branchId) || membershipId === r.requesterId || !member ||
        (via !== 'POS_PIN' && !r.recipients.includes(membershipId)) ||
        !eligible(member, branch, r.action, via === 'POS_PIN' ? defaults : policy)) throw forbidden();
      const now = new Date();
      assertPending(r, now);
      if (dto.signature != null && (!r.smsSentAt || !validSignature(r, membershipId, dto.signature))) throw forbidden();
      if (dto.decision === 'CANCELED' && !access.coversBranch('POS_MANAGE', branch)) throw forbidden();
      if (r.action === 'WASTE' && dto.decision === 'APPROVED' && !dto.note?.trim() && via !== 'POS_PIN') {
        throw approvalError(422, 'note_required', 'Zayi kararı için not yazın.');
      }
      const saved = await tx.posApprovalRequest.update({ where: { id }, data: {
        decision: dto.decision, decidedBy: membershipId, decidedName: member.fullName, decidedAt: now, decisionNote: dto.note?.trim() || null,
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
      return await this.db.run({ accountId }, async tx => {
        const r = await lock(tx, accountId, id);
        if (r.result || r.decision !== 'APPROVED') return r.result;
        const terminal = await tx.posTerminal.findFirst({ where: { id: terminalId, branchId, revokedAt: null, tokenHash: { not: null } },
          include: { branch: { include: { business: true } } } });
        if (!terminal || terminal.branch.archivedAt || terminal.branch.business.archivedAt) throw forbidden();
        const b = terminal.branch;
        const people = await membersWithAccess(tx, accountId, { ids: [r.requesterId, r.decidedBy!] });
        const actor = people.find(p => p.membershipId === r.requesterId);
        const manager = people.find(p => p.membershipId === r.decidedBy);
        if (!actor?.access.coversBranch('POS_SELL', b) || !manager) throw forbidden();
        const command = r.command as unknown as TicketCommandDto;
        const ids = [ticketId, ...(command.targetTicketId ? [command.targetTicketId] : [])];
        await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND id::text IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
        for (const target of ids) {
          this.devices.check(accountId, target);
          const ticket = await tx.posTicket.findFirst({ where: { id: target, branchId } });
          if (!ticket || (ticket.status !== 'OPEN' && !(target !== ticketId && command.type === 'UNDO_MERGE'))) throw approvalError(409, 'TICKET_CLOSED', 'Adisyon kapandı.');
          if (ticket.version !== (target === ticketId ? command.version : (r.snapshot as { targetVersion?: number }).targetVersion)) throw approvalError(409, 'targets_changed', 'Adisyon değişti.');
        }
        await this.tickets.applyRequest(tx, {
          accountId, branchId, businessId: b.businessId, terminalId, terminalName: terminal.name, branchName: b.name, businessName: b.business.name,
          timezone: b.timezone ?? b.business.timezone, currency: b.business.currency, staffName: actor.fullName,
          membershipId: actor.membershipId, access: actor.access, userId: actor.userId,
        }, ticketId, command, { ...manager, request: { id, action: r.action, amount: r.amount, via: r.decidedVia!, requestedAt: r.createdAt, decidedAt: r.decidedAt! } });
        const saved = await tx.posApprovalRequest.update({ where: { id }, data: { result: 'APPLIED' } });
        this.announce(saved);
        return saved.result;
      });
    } catch (err) {
      // Başarısız adisyon işlemi tamamen geri alındıktan sonra sonucu yaz.
      return this.db.run({ accountId }, async tx => {
        const r = await lock(tx, accountId, id);
        if (r.result) return r.result;
        const saved = await tx.posApprovalRequest.update({ where: { id }, data: { result: 'FAILED', failureCode: failureCode(err, row.action) } });
        this.announce(saved);
        return saved.result;
      });
    }
  }

  async tick(now = new Date()) {
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>`SELECT pos_approval_due_accounts(${now.toISOString()}::timestamp) AS id`);
    for (const { id: accountId } of accounts) {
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
              .filter(m => branch && eligible(m, branch, r.action, policy)).map(m => m.membershipId);
            const people = await tx.membership.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, user: { select: { phone: true } } } });
            for (const p of people) if (p.user.phone) {
              const text = 'Satış onayı ' + appUrl() + link(r.id) + '#sms=' + signature(r, p.id);
              onCommit(() => this.devices.sms.send({ to: p.user.phone!, text }));
            }
            await tx.posApprovalRequest.update({ where: { id: r.id }, data: { smsSentAt: now } });
          }
        });
      }
    }
  }
}
