import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { DAY } from './dates';
import { CreateShiftRequestDto, DecideShiftRequestDto, ShiftRequestQueryDto } from './dto';
import { assertNoShiftConflict, parseShiftTimes } from './shift-rules';
import { activeBranches, branchTimeZone, expandUnits, loadActiveMember, visibility, workplacesOf, worksAt } from './workplace';

/** Takas için iş arkadaşlarının vardiyaları bu kadar gün ileriye kadar listelenir. */
const OPTIONS_DAYS = 31;
/** Sonuçlanmış talepler bu kadar gün listede kalır. */
const HISTORY_DAYS = 30;

const OPEN = ['PENDING_PEER', 'PENDING'] as const;

const SHIFT_SELECT = {
  id: true,
  membershipId: true,
  startsAt: true,
  endsAt: true,
} as const;

const REQUEST_INCLUDE = {
  shift: { select: SHIFT_SELECT },
  targetShift: { select: SHIFT_SELECT },
  requester: { select: { id: true, user: { select: { fullName: true } } } },
  targetMember: { select: { id: true, user: { select: { fullName: true } } } },
  branch: { select: { id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true } } } },
} as const;

type ShiftLite = { id: string; membershipId: string; startsAt: Date; endsAt: Date };

type RequestRow = {
  id: string;
  type: 'CHANGE' | 'SWAP' | 'HANDOVER';
  status: 'PENDING_PEER' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'DECLINED' | 'CANCELLED';
  branchId: string;
  shiftId: string;
  requesterId: string;
  targetMembershipId: string | null;
  targetShiftId: string | null;
  requestedStartsAt: Date | null;
  requestedEndsAt: Date | null;
  note: string | null;
  peerRespondedAt: Date | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  shift: ShiftLite;
  targetShift: ShiftLite | null;
  requester: { id: string; user: { fullName: string } };
  targetMember: { id: string; user: { fullName: string } } | null;
  branch: { id: string; name: string; businessId: string; timezone: string | null; business: { timezone: string } };
};

const TYPE_TEXT: Record<RequestRow['type'], string> = {
  CHANGE: 'saat değişikliği',
  SWAP: 'vardiya takası',
  HANDOVER: 'vardiya devri',
};

const shiftTimes = (s: { startsAt: Date; endsAt: Date }) => ({ startsAt: s.startsAt, endsAt: s.endsAt });

function requestView(r: RequestRow) {
  return {
    id: r.id,
    type: r.type,
    status: r.status,
    branchId: r.branchId,
    branchName: r.branch.name,
    requesterId: r.requesterId,
    requesterName: r.requester.user.fullName,
    targetMembershipId: r.targetMembershipId,
    targetName: r.targetMember?.user.fullName ?? null,
    shift: { id: r.shift.id, ...shiftTimes(r.shift) },
    targetShift: r.targetShift ? { id: r.targetShift.id, ...shiftTimes(r.targetShift) } : null,
    requestedStartsAt: r.requestedStartsAt,
    requestedEndsAt: r.requestedEndsAt,
    note: r.note,
    peerRespondedAt: r.peerRespondedAt,
    decidedAt: r.decidedAt,
    decisionNote: r.decisionNote,
    createdAt: r.createdAt,
  };
}

/** Bildirim gövdesi: talebin kısaca ne istediği. */
function describe(r: RequestRow): string {
  const tz = branchTimeZone(r.branch);
  const own = formatShiftRange(r.shift.startsAt, r.shift.endsAt, tz);
  switch (r.type) {
    case 'CHANGE':
      return `${own} yerine ${formatShiftRange(r.requestedStartsAt!, r.requestedEndsAt!, tz)} · ${r.branch.name}`;
    case 'SWAP':
      return `${own} ↔ ${formatShiftRange(r.targetShift!.startsAt, r.targetShift!.endsAt, tz)} · ${r.branch.name}`;
    case 'HANDOVER':
      return `${own} · ${r.branch.name}`;
  }
}

/**
 * Vardiya değişikliği ve takas talepleri (22. aşama).
 *
 * - Saat değişikliği (CHANGE): personel kendi vardiyası için yeni saat ister;
 *   doğrudan yöneticinin onayına gider.
 * - Takas (SWAP): kendi vardiyası ile aynı şubedeki bir iş arkadaşının
 *   vardiyasını değiştirmek ister. Önce iş arkadaşı kabul eder, sonra yönetici.
 * - Devir (HANDOVER): vardiyasını bir iş arkadaşına bırakır. Önce iş arkadaşı
 *   kabul eder, sonra yönetici.
 *
 * Onaylayan, şubeyi vardiya planlama (SHIFT_MANAGE) yetkisiyle kapsayan kişidir.
 * Kimse kendi talebini onaylayamaz (hesap sahibi hariç). Onay anında
 * vardiyalar yeniden denetlenir (başlamış mı, el değiştirmiş mi, çakışma var mı).
 */
@Injectable()
export class ShiftRequestsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(tx: Tx, id: string): Promise<RequestRow> {
    const r = await tx.shiftChangeRequest.findUnique({ where: { id }, include: REQUEST_INCLUDE });
    if (!r) throw new NotFoundException('Talep bulunamadı.');
    return r as RequestRow;
  }

  /** Personel: kendi vardiyası ve şubesi için takas/devir seçenekleri. */
  async options(access: Access, shiftId: string) {
    return this.db.run(access, async (tx) => {
      const shift = await tx.shift.findUnique({ where: { id: shiftId } });
      if (!shift || shift.membershipId !== access.membershipId) throw new NotFoundException('Vardiya bulunamadı.');
      const branches = await activeBranches(tx);
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE', id: { not: access.membershipId } },
        include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      // Birimi olmayan (bütün hesapta çalışan) kişiler vardiya personeli sayılmaz.
      const colleagues = members
        .filter((m) => m.units.length > 0 && expandUnits(m.units, branches).branches.some((b) => b.id === shift.branchId))
        .map((m) => ({ membershipId: m.id, fullName: m.user.fullName }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
      const ids = colleagues.map((c) => c.membershipId);
      const now = new Date();
      const shifts = await tx.shift.findMany({
        where: {
          branchId: shift.branchId,
          membershipId: { in: ids },
          startsAt: { gt: now, lt: new Date(now.getTime() + OPTIONS_DAYS * DAY) },
        },
        include: { membership: { select: { user: { select: { fullName: true } } } } },
        orderBy: { startsAt: 'asc' },
        take: 300,
      });
      return {
        colleagues,
        shifts: shifts.map((s) => ({
          id: s.id,
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
        })),
      };
    });
  }

  async create(access: Access, dto: CreateShiftRequestDto) {
    return this.db.run(access, async (tx) => {
      const shift = await tx.shift.findUnique({
        where: { id: dto.shiftId },
        include: { branch: { include: { business: { select: { timezone: true, archivedAt: true } } } } },
      });
      if (!shift || shift.membershipId !== access.membershipId) throw new NotFoundException('Vardiya bulunamadı.');
      if (shift.startsAt.getTime() <= Date.now()) {
        throw new BadRequestException('Başlamış ya da geçmiş bir vardiya için talep açılamaz.');
      }
      if (shift.branch.archivedAt || shift.branch.business.archivedAt) throw new NotFoundException('Vardiya bulunamadı.');
      const open = await tx.shiftChangeRequest.findFirst({ where: { shiftId: shift.id, status: { in: [...OPEN] } } });
      if (open) throw new ConflictException('Bu vardiya için zaten açık bir talebiniz var.');

      const data = {
        accountId: access.accountId,
        branchId: shift.branchId,
        shiftId: shift.id,
        requesterId: access.membershipId,
        type: dto.type,
        note: dto.note || null,
      };
      let created;
      if (dto.type === 'CHANGE') {
        if (!dto.startsAt || !dto.endsAt) throw new BadRequestException('Yeni başlangıç ve bitiş saatini seçin.');
        const { start, end } = parseShiftTimes(dto.startsAt, dto.endsAt);
        if (start.getTime() <= Date.now()) throw new BadRequestException('Yeni saat ileri bir zaman olmalı.');
        if (start.getTime() === shift.startsAt.getTime() && end.getTime() === shift.endsAt.getTime()) {
          throw new BadRequestException('Yeni saatler şimdikiyle aynı.');
        }
        created = await tx.shiftChangeRequest.create({
          data: { ...data, status: 'PENDING', requestedStartsAt: start, requestedEndsAt: end },
          include: REQUEST_INCLUDE,
        });
      } else if (dto.type === 'HANDOVER') {
        if (!dto.targetMembershipId) throw new BadRequestException('Vardiyayı devralacak kişiyi seçin.');
        if (dto.targetMembershipId === access.membershipId) throw new BadRequestException('Vardiyayı kendinize devredemezsiniz.');
        await loadActiveMember(tx, dto.targetMembershipId);
        if (!worksAt(await workplacesOf(tx, dto.targetMembershipId), shift.branchId)) {
          throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
        }
        created = await tx.shiftChangeRequest.create({
          data: { ...data, status: 'PENDING_PEER', targetMembershipId: dto.targetMembershipId },
          include: REQUEST_INCLUDE,
        });
      } else {
        if (!dto.targetShiftId) throw new BadRequestException('Takas edilecek vardiyayı seçin.');
        const target = await tx.shift.findUnique({ where: { id: dto.targetShiftId } });
        if (!target || target.branchId !== shift.branchId) throw new NotFoundException('Takas edilecek vardiya bulunamadı.');
        if (target.membershipId === access.membershipId) throw new BadRequestException('Kendi vardiyanızla takas yapamazsınız.');
        if (target.startsAt.getTime() <= Date.now()) throw new BadRequestException('Başlamış bir vardiyayla takas yapılamaz.');
        await loadActiveMember(tx, target.membershipId);
        created = await tx.shiftChangeRequest.create({
          data: { ...data, status: 'PENDING_PEER', targetShiftId: target.id, targetMembershipId: target.membershipId },
          include: REQUEST_INCLUDE,
        });
      }
      const r = created as RequestRow;
      if (r.status === 'PENDING') {
        await this.notifyManagers(tx, access, r);
      } else {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_REQUEST_OFFERED',
          title:
            r.type === 'SWAP'
              ? `${r.requester.user.fullName} vardiya takası istiyor`
              : `${r.requester.user.fullName} vardiyasını size devretmek istiyor`,
          body: describe(r),
          entityType: 'SHIFT_REQUEST',
          entityId: r.id,
          branchId: r.branchId,
          recipients: [r.targetMembershipId],
          exclude: access.membershipId,
        });
      }
      return requestView(r);
    });
  }

  private async notifyManagers(tx: Tx, access: Access, r: RequestRow) {
    const managers = await membersCoveringBranch(tx, access.accountId, 'SHIFT_MANAGE', r.branch);
    const who = r.requester.user.fullName;
    const title =
      r.type === 'CHANGE'
        ? `${who} vardiya saatini değiştirmek istiyor`
        : r.type === 'SWAP'
          ? `${who} ile ${r.targetMember!.user.fullName} vardiya takası istiyor`
          : `${who} vardiyasını ${r.targetMember!.user.fullName} kişisine devretmek istiyor`;
    await this.notifications.notify(tx, access.accountId, {
      kind: 'SHIFT_REQUEST_PENDING',
      title,
      body: describe(r),
      entityType: 'SHIFT_REQUEST',
      entityId: r.id,
      branchId: r.branchId,
      recipients: managers.filter((m) => m !== r.requesterId && m !== r.targetMembershipId),
      exclude: access.membershipId,
    });
  }

  /** Kişinin açtığı ve kendisine gelen talepler (açıklar ve son 30 günün sonuçlananları). */
  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const since = new Date(Date.now() - HISTORY_DAYS * DAY);
      const rows = (await tx.shiftChangeRequest.findMany({
        where: {
          AND: [
            { OR: [{ requesterId: access.membershipId }, { targetMembershipId: access.membershipId }] },
            { OR: [{ status: { in: [...OPEN] } }, { updatedAt: { gte: since } }] },
          ],
        },
        include: REQUEST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 100,
      })) as RequestRow[];
      return rows.map((r) => {
        const outgoing = r.requesterId === access.membershipId;
        return {
          ...requestView(r),
          direction: outgoing ? ('OUT' as const) : ('IN' as const),
          canCancel: outgoing && (OPEN as readonly string[]).includes(r.status),
          canRespond: !outgoing && r.status === 'PENDING_PEER',
        };
      });
    });
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id);
      if (r.requesterId !== access.membershipId) throw new NotFoundException('Talep bulunamadı.');
      if (!(OPEN as readonly string[]).includes(r.status)) throw new ConflictException('Yalnızca açık talep geri çekilebilir.');
      await tx.shiftChangeRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
      return requestView({ ...r, status: 'CANCELLED' });
    });
  }

  /** İş arkadaşı takas ya da devir teklifini kabul eder ya da geri çevirir. */
  async respond(access: Access, id: string, accept: boolean) {
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id);
      if (r.targetMembershipId !== access.membershipId) throw new NotFoundException('Talep bulunamadı.');
      if (r.status !== 'PENDING_PEER') throw new ConflictException('Bu talep artık yanıt beklemiyor.');
      if (accept) {
        // Kabul anında takas/devir hâlâ geçerli mi? Çakışma yöneticiye ayrıca gösterilir.
        this.assertStillValid(r);
      }
      const updated = (await tx.shiftChangeRequest.update({
        where: { id },
        data: { status: accept ? 'PENDING' : 'DECLINED', peerRespondedAt: new Date() },
        include: REQUEST_INCLUDE,
      })) as RequestRow;
      if (accept) {
        await this.notifyManagers(tx, access, updated);
      } else {
        await this.notifications.notify(tx, access.accountId, {
          kind: 'SHIFT_REQUEST_DECLINED',
          title: `${updated.targetMember!.user.fullName} ${TYPE_TEXT[updated.type]} teklifinizi kabul etmedi`,
          body: describe(updated),
          entityType: 'SHIFT_REQUEST',
          entityId: updated.id,
          branchId: updated.branchId,
          recipients: [updated.requesterId],
          exclude: access.membershipId,
        });
      }
      return requestView(updated);
    });
  }

  /** Vardiyalar talep açıldığından beri el değiştirmiş ya da başlamış mı? */
  private assertStillValid(r: RequestRow) {
    const now = Date.now();
    if (r.shift.membershipId !== r.requesterId) throw new ConflictException('Vardiya planı değişmiş; bu talep artık geçerli değil.');
    if (r.shift.startsAt.getTime() <= now) throw new ConflictException('Vardiya başladı; talep artık uygulanamaz.');
    if (r.type === 'SWAP') {
      if (!r.targetShift || r.targetShift.membershipId !== r.targetMembershipId) {
        throw new ConflictException('Takas edilecek vardiya değişmiş; bu talep artık geçerli değil.');
      }
      if (r.targetShift.startsAt.getTime() <= now) throw new ConflictException('Takas edilecek vardiya başladı.');
    }
    if (r.type === 'CHANGE' && r.requestedStartsAt!.getTime() <= now) {
      throw new ConflictException('İstenen saat geçti; talep artık uygulanamaz.');
    }
  }

  /** Onaylanırsa planı değiştirmeden önce bütün kuralları dener (hata fırlatır). */
  private async assertApplicable(tx: Tx, r: RequestRow) {
    this.assertStillValid(r);
    const tz = branchTimeZone(r.branch);
    const requesterName = r.requester.user.fullName;
    if (r.type === 'CHANGE') {
      await assertNoShiftConflict(tx, r.requesterId, r.requestedStartsAt!, r.requestedEndsAt!, tz, [r.shiftId], requesterName);
      return;
    }
    const targetId = r.targetMembershipId!;
    const targetName = r.targetMember!.user.fullName;
    const member = await tx.membership.findUnique({ where: { id: targetId } });
    if (!member || member.status !== 'ACTIVE') throw new ConflictException(`${targetName} artık hesapta etkin değil.`);
    if (!worksAt(await workplacesOf(tx, targetId), r.branchId)) throw new ConflictException(`${targetName} artık bu şubede çalışmıyor.`);
    const except = [r.shiftId, ...(r.targetShiftId ? [r.targetShiftId] : [])];
    await assertNoShiftConflict(tx, targetId, r.shift.startsAt, r.shift.endsAt, tz, except, targetName);
    if (r.type === 'SWAP') {
      await assertNoShiftConflict(tx, r.requesterId, r.targetShift!.startsAt, r.targetShift!.endsAt, tz, except, requesterName);
    }
  }

  /** Yönetici: kapsadığı şubelerin açık ya da son sonuçlanan talepleri. */
  async list(access: Access, q: ShiftRequestQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_MANAGE');
      if (vis.kind !== 'branches') return [];
      const state = q.state ?? 'OPEN';
      const rows = (await tx.shiftChangeRequest.findMany({
        where: {
          AND: [
            vis.branchIds === 'ALL' ? {} : { branchId: { in: vis.branchIds } },
            q.branchId ? { branchId: q.branchId } : {},
            state === 'OPEN'
              ? { status: { in: [...OPEN] } }
              : { status: { in: ['APPROVED', 'REJECTED'] }, decidedAt: { gte: new Date(Date.now() - HISTORY_DAYS * DAY) } },
          ],
        },
        include: REQUEST_INCLUDE,
        orderBy: state === 'OPEN' ? { shift: { startsAt: 'asc' } } : { decidedAt: 'desc' },
        take: 500,
      })) as RequestRow[];
      const result = [];
      for (const r of rows) {
        let problem: string | null = null;
        if (r.status === 'PENDING') {
          problem = await this.problemOf(tx, r);
        }
        result.push({
          ...requestView(r),
          problem,
          canDecide: r.status === 'PENDING' && (access.isOwner || (r.requesterId !== access.membershipId && r.targetMembershipId !== access.membershipId)),
        });
      }
      return result;
    });
  }

  /** Onaylansa uygulanabilir mi? Değilse nedeni. Denetim veritabanını değiştirmez. */
  private async problemOf(tx: Tx, r: RequestRow): Promise<string | null> {
    try {
      await this.assertApplicable(tx, r);
      return null;
    } catch (e) {
      if (e instanceof HttpException) return e.message;
      throw e;
    }
  }

  async decide(access: Access, id: string, dto: DecideShiftRequestDto) {
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id);
      if (!access.coversBranch('SHIFT_MANAGE', r.branch)) throw new NotFoundException('Talep bulunamadı.');
      if (!access.isOwner && (r.requesterId === access.membershipId || r.targetMembershipId === access.membershipId)) {
        throw new ForbiddenException('Kendi vardiya talebinizi onaylayamazsınız.');
      }
      if (r.status !== 'PENDING') {
        throw new ConflictException(r.status === 'PENDING_PEER' ? 'İş arkadaşının yanıtı bekleniyor.' : 'Bu talep zaten sonuçlanmış.');
      }
      const approved = dto.decision === 'APPROVED';
      if (approved) {
        await this.assertApplicable(tx, r);
        if (r.type === 'CHANGE') {
          await tx.shift.update({ where: { id: r.shiftId }, data: { startsAt: r.requestedStartsAt!, endsAt: r.requestedEndsAt! } });
        } else if (r.type === 'HANDOVER') {
          await tx.shift.update({ where: { id: r.shiftId }, data: { membershipId: r.targetMembershipId! } });
        } else {
          await tx.shift.update({ where: { id: r.shiftId }, data: { membershipId: r.targetMembershipId! } });
          await tx.shift.update({ where: { id: r.targetShiftId! }, data: { membershipId: r.requesterId } });
        }
      }
      const updated = (await tx.shiftChangeRequest.update({
        where: { id },
        data: { status: dto.decision, decidedById: access.userId, decidedAt: new Date(), decisionNote: dto.note || null },
        include: REQUEST_INCLUDE,
      })) as RequestRow;
      const what = TYPE_TEXT[updated.type];
      const tail = dto.note ? ` · Not: ${dto.note}` : '';
      await this.notifications.notify(tx, access.accountId, {
        kind: approved ? 'SHIFT_REQUEST_APPROVED' : 'SHIFT_REQUEST_REJECTED',
        title: approved ? `${what[0].toLocaleUpperCase('tr')}${what.slice(1)} talebiniz onaylandı` : `${what[0].toLocaleUpperCase('tr')}${what.slice(1)} talebiniz reddedildi`,
        body: `${describe(r)}${tail}`,
        entityType: 'SHIFT_REQUEST',
        entityId: updated.id,
        branchId: updated.branchId,
        recipients: [updated.requesterId],
        exclude: access.membershipId,
      });
      if (updated.targetMembershipId) {
        await this.notifications.notify(tx, access.accountId, {
          kind: approved ? 'SHIFT_REQUEST_APPROVED' : 'SHIFT_REQUEST_REJECTED',
          title: approved
            ? `${updated.requester.user.fullName} ile ${what} onaylandı`
            : `${updated.requester.user.fullName} ile ${what} reddedildi`,
          body: `${describe(r)}${tail}`,
          entityType: 'SHIFT_REQUEST',
          entityId: updated.id,
          branchId: updated.branchId,
          recipients: [updated.targetMembershipId],
          exclude: access.membershipId,
        });
      }
      await audit(tx, access, {
        action: 'shift_request.decided',
        entityType: 'ShiftChangeRequest',
        entityId: updated.id,
        meta: { decision: dto.decision, type: updated.type, person: updated.requester.user.fullName },
      });
      return requestView(updated);
    });
  }
}
