import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRows } from '../db/row-lock';
import { formatShiftRange } from '../notifications/format';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { DAY } from './dates';
import { CreateShiftRequestDto, DecideShiftRequestDto, ShiftRequestQueryDto } from './dto';
import { expiryConfig, expiryOf, expiryReasonText, isExpired } from './shift-request-expiry';
import { IssueBranch, hoursBlock } from './shift-issues';
import { assertNoShiftConflict, parseShiftTimes } from './shift-rules';
import { activeBranches, branchTimeZone, expandUnits, loadActiveMember, loadShiftMember, visibility, workplacesOf, worksAt } from './workplace';

/** Takas için iş arkadaşlarının vardiyaları bu kadar gün ileriye kadar listelenir. */
const OPTIONS_DAYS = 31;
/** Sonuçlanmış talepler bu kadar gün listede kalır. */
const HISTORY_DAYS = 30;

const OPEN = ['PENDING_PEER', 'PENDING'] as const;

const SHIFT_SELECT = {
  id: true,
  membershipId: true,
  branchId: true,
  startsAt: true,
  endsAt: true,
} as const;

const BRANCH_SELECT = {
  id: true,
  name: true,
  businessId: true,
  timezone: true,
  archivedAt: true,
  business: { select: { timezone: true, archivedAt: true } },
} as const;

const REQUEST_INCLUDE = {
  shift: { select: SHIFT_SELECT },
  targetShift: { select: SHIFT_SELECT },
  requester: { select: { id: true, user: { select: { fullName: true } } } },
  targetMember: { select: { id: true, user: { select: { fullName: true } } } },
  branch: { select: BRANCH_SELECT },
  targetBranch: { select: BRANCH_SELECT },
} as const;

type ShiftLite = { id: string; membershipId: string; branchId: string; startsAt: Date; endsAt: Date };
type BranchLite = {
  id: string;
  name: string;
  businessId: string;
  timezone: string | null;
  archivedAt: Date | null;
  business: { timezone: string; archivedAt: Date | null };
};

type RequestRow = {
  id: string;
  type: 'CHANGE' | 'SWAP' | 'HANDOVER';
  status: 'PENDING_PEER' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED';
  branchId: string;
  targetBranchId: string | null;
  sourceApprovedAt: Date | null;
  targetApprovedAt: Date | null;
  expiredReason: string | null;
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
  branch: BranchLite;
  targetBranch: BranchLite | null;
};

type RequestType = RequestRow['type'];
/** Talep türüne göre bildirim başlıkları (tür adı cümlenin içinde olduğundan her tür ayrı anahtardır). */
const REQUEST_TEXT: Record<RequestType, { declined: string; approved: string; rejected: string; peerApproved: string; peerRejected: string; expired: string; peerExpired: string; managerExpired: string }> = {
  CHANGE: {
    declined: tmsg('{ad} saat değişikliği teklifinizi kabul etmedi'),
    approved: tmsg('Saat değişikliği talebiniz onaylandı'),
    rejected: tmsg('Saat değişikliği talebiniz reddedildi'),
    peerApproved: tmsg('{ad} ile saat değişikliği onaylandı'),
    peerRejected: tmsg('{ad} ile saat değişikliği reddedildi'),
    expired: tmsg('Saat değişikliği talebiniz kendiliğinden kapandı'),
    peerExpired: tmsg('{ad} ile saat değişikliği talebi kendiliğinden kapandı'),
    managerExpired: tmsg('{ad} kişisinin saat değişikliği talebi kendiliğinden kapandı'),
  },
  SWAP: {
    declined: tmsg('{ad} vardiya takası teklifinizi kabul etmedi'),
    approved: tmsg('Vardiya takası talebiniz onaylandı'),
    rejected: tmsg('Vardiya takası talebiniz reddedildi'),
    peerApproved: tmsg('{ad} ile vardiya takası onaylandı'),
    peerRejected: tmsg('{ad} ile vardiya takası reddedildi'),
    expired: tmsg('Vardiya takası talebiniz kendiliğinden kapandı'),
    peerExpired: tmsg('{ad} ile vardiya takası talebi kendiliğinden kapandı'),
    managerExpired: tmsg('{ad} kişisinin vardiya takası talebi kendiliğinden kapandı'),
  },
  HANDOVER: {
    declined: tmsg('{ad} vardiya devri teklifinizi kabul etmedi'),
    approved: tmsg('Vardiya devri talebiniz onaylandı'),
    rejected: tmsg('Vardiya devri talebiniz reddedildi'),
    peerApproved: tmsg('{ad} ile vardiya devri onaylandı'),
    peerRejected: tmsg('{ad} ile vardiya devri reddedildi'),
    expired: tmsg('Vardiya devri talebiniz kendiliğinden kapandı'),
    peerExpired: tmsg('{ad} ile vardiya devri talebi kendiliğinden kapandı'),
    managerExpired: tmsg('{ad} kişisinin vardiya devri talebi kendiliğinden kapandı'),
  },
};

const shiftTimes = (s: { startsAt: Date; endsAt: Date }) => ({ startsAt: s.startsAt, endsAt: s.endsAt });

/** Şubeler arası talepte henüz onay vermemiş şubeler. */
function awaitingBranches(r: RequestRow): { id: string; name: string }[] {
  if (r.status !== 'PENDING') return [];
  const out: { id: string; name: string }[] = [];
  if (!r.targetBranch) return [{ id: r.branch.id, name: r.branch.name }];
  if (!r.sourceApprovedAt) out.push({ id: r.branch.id, name: r.branch.name });
  if (!r.targetApprovedAt) out.push({ id: r.targetBranch.id, name: r.targetBranch.name });
  return out;
}

function requestView(r: RequestRow) {
  const cfg = expiryConfig();
  const expiry = expiryOf(r, cfg);
  return {
    id: r.id,
    type: r.type,
    status: r.status,
    branchId: r.branchId,
    branchName: r.branch.name,
    /** Şubeler arası takas/devir: iş arkadaşının şubesi. Tek şubelik talepte null. */
    targetBranchId: r.targetBranchId,
    targetBranchName: r.targetBranch?.name ?? null,
    crossBranch: !!r.targetBranchId,
    sourceApprovedAt: r.sourceApprovedAt,
    targetApprovedAt: r.targetApprovedAt,
    awaitingBranches: awaitingBranches(r),
    /** Açık talep bu anda kendiliğinden kapanır. */
    expiresAt: expiry?.at ?? null,
    expiresReason: expiry?.reason ?? null,
    expiredReason: r.expiredReason,
    expiredReasonText: r.status === 'EXPIRED' ? expiryReasonText(r.expiredReason, cfg) : null,
    requesterId: r.requesterId,
    requesterName: r.requester.user.fullName,
    targetMembershipId: r.targetMembershipId,
    targetName: r.targetMember?.user.fullName ?? null,
    shift: { id: r.shift.id, branchId: r.shift.branchId, ...shiftTimes(r.shift) },
    targetShift: r.targetShift ? { id: r.targetShift.id, branchId: r.targetShift.branchId, ...shiftTimes(r.targetShift) } : null,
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
function describe(r: RequestRow, lang: Lang = 'tr'): string {
  const tz = branchTimeZone(r.branch);
  const own = formatShiftRange(r.shift.startsAt, r.shift.endsAt, tz);
  switch (r.type) {
    case 'CHANGE':
      return t(lang, '{eski} yerine {yeni} · {sube}', { eski: own, yeni: formatShiftRange(r.requestedStartsAt!, r.requestedEndsAt!, tz), sube: r.branch.name });
    case 'SWAP': {
      if (r.targetBranch) {
        const other = formatShiftRange(r.targetShift!.startsAt, r.targetShift!.endsAt, branchTimeZone(r.targetBranch));
        return `${own} (${r.branch.name}) ↔ ${other} (${r.targetBranch.name})`;
      }
      return `${own} ↔ ${formatShiftRange(r.targetShift!.startsAt, r.targetShift!.endsAt, tz)} · ${r.branch.name}`;
    }
    case 'HANDOVER':
      return r.targetBranch
        ? t(lang, '{zaman} · {sube} ({hedef} şubesinden devralan)', { zaman: own, sube: r.branch.name, hedef: r.targetBranch.name })
        : `${own} · ${r.branch.name}`;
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
  private readonly logger = new Logger('ShiftRequests');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async load(tx: Tx, id: string): Promise<RequestRow> {
    const r = await tx.shiftChangeRequest.findUnique({ where: { id }, include: REQUEST_INCLUDE });
    if (!r) throw new NotFoundException('Talep bulunamadı.');
    return r as RequestRow;
  }

  /**
   * Personel: kendi vardiyası için takas/devir seçenekleri. Aynı şubedeki iş
   * arkadaşları önce; aynı işletmenin diğer şubelerinde çalışanlar da gelir
   * (`otherBranch`), onlarla takas/devir iki şubenin yöneticisinin onayını ister.
   */
  async options(access: Access, shiftId: string) {
    return this.db.run(access, async (tx) => {
      const shift = await tx.shift.findUnique({ where: { id: shiftId } });
      if (!shift || shift.membershipId !== access.membershipId) throw new NotFoundException('Vardiya bulunamadı.');
      const branches = await activeBranches(tx);
      const home = branches.find((b) => b.id === shift.branchId);
      if (!home) throw new NotFoundException('Vardiya bulunamadı.');
      const siblings = branches.filter((b) => b.businessId === home.businessId);
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE', shiftEnabled: true, id: { not: access.membershipId } },
        include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      // Birimi olmayan (bütün hesapta çalışan) kişiler vardiya personeli sayılmaz.
      const colleagues = [];
      for (const m of members) {
        if (m.units.length === 0) continue;
        const works = expandUnits(m.units, siblings).branches;
        if (works.length === 0) continue;
        const same = works.some((b) => b.id === home.id);
        const branch = same ? home : works[0];
        colleagues.push({ membershipId: m.id, fullName: m.user.fullName, branchId: branch.id, branchName: branch.name, otherBranch: !same });
      }
      colleagues.sort((a, b) => Number(a.otherBranch) - Number(b.otherBranch) || a.fullName.localeCompare(b.fullName, 'tr'));
      const ids = colleagues.map((c) => c.membershipId);
      const now = new Date();
      const shifts = await tx.shift.findMany({
        where: {
          branchId: { in: siblings.map((b) => b.id) },
          membershipId: { in: ids },
          startsAt: { gt: now, lt: new Date(now.getTime() + OPTIONS_DAYS * DAY) },
        },
        include: { membership: { select: { user: { select: { fullName: true } } } } },
        orderBy: { startsAt: 'asc' },
        take: 300,
      });
      const nameOf = new Map(siblings.map((b) => [b.id, b.name]));
      return {
        branchId: home.id,
        branchName: home.name,
        colleagues,
        shifts: shifts.map((s) => ({
          id: s.id,
          membershipId: s.membershipId,
          personName: s.membership.user.fullName,
          branchId: s.branchId,
          branchName: nameOf.get(s.branchId) ?? '',
          otherBranch: s.branchId !== home.id,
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
        await loadShiftMember(tx, dto.targetMembershipId);
        const wp = await workplacesOf(tx, dto.targetMembershipId);
        let targetBranchId: string | null = null;
        if (!worksAt(wp, shift.branchId)) {
          // Aynı işletmenin başka şubesinde çalışıyorsa şubeler arası devir.
          const other = wp.all ? undefined : wp.branches.find((b) => b.businessId === shift.branch.businessId);
          if (!other) throw new BadRequestException('Bu kişi bu işletmenin şubelerinde çalışmıyor.');
          targetBranchId = other.id;
        }
        created = await tx.shiftChangeRequest.create({
          data: { ...data, status: 'PENDING_PEER', targetMembershipId: dto.targetMembershipId, targetBranchId },
          include: REQUEST_INCLUDE,
        });
      } else {
        if (!dto.targetShiftId) throw new BadRequestException('Takas edilecek vardiyayı seçin.');
        const target = await tx.shift.findUnique({
          where: { id: dto.targetShiftId },
          include: { branch: { include: { business: { select: { archivedAt: true } } } } },
        });
        // Takas yalnızca aynı işletmenin (etkin) şubeleri arasında.
        if (
          !target ||
          target.branch.businessId !== shift.branch.businessId ||
          target.branch.archivedAt ||
          target.branch.business.archivedAt
        ) {
          throw new NotFoundException('Takas edilecek vardiya bulunamadı.');
        }
        if (target.membershipId === access.membershipId) throw new BadRequestException('Kendi vardiyanızla takas yapamazsınız.');
        if (target.startsAt.getTime() <= Date.now()) throw new BadRequestException('Başlamış bir vardiyayla takas yapılamaz.');
        await loadActiveMember(tx, target.membershipId);
        created = await tx.shiftChangeRequest.create({
          data: {
            ...data,
            status: 'PENDING_PEER',
            targetShiftId: target.id,
            targetMembershipId: target.membershipId,
            targetBranchId: target.branchId === shift.branchId ? null : target.branchId,
          },
          include: REQUEST_INCLUDE,
        });
      }
      const r = created as RequestRow;
      if (r.status === 'PENDING') {
        await this.notifyManagers(tx, access.accountId, r, access.membershipId);
      } else {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'SHIFT_REQUEST_OFFERED',
          title:
            (lang) => r.type === 'SWAP' ? t(lang, '{ad} vardiya takası istiyor', { ad: r.requester.user.fullName }) : t(lang, '{ad} vardiyasını size devretmek istiyor', { ad: r.requester.user.fullName }),
          body: (lang) => describe(r, lang),
          entityType: 'SHIFT_REQUEST',
          entityId: r.id,
          branchId: r.branchId,
          recipients: [r.targetMembershipId],
          exclude: access.membershipId,
        });
      }
      this.notifications.signal('SHIFTS', [access.membershipId]);
      return requestView(r);
    });
  }

  /** Talebin şube(ler)ini vardiya planlama yetkisiyle kapsayan yöneticiler (talebin tarafları hariç). */
  private async managersOf(tx: Tx, accountId: string, r: RequestRow, which: 'all' | 'awaiting' = 'all'): Promise<string[]> {
    const branches = which === 'all' ? [r.branch, ...(r.targetBranch ? [r.targetBranch] : [])] : awaitingBranches(r).map((a) => (a.id === r.branch.id ? r.branch : r.targetBranch!));
    const ids = new Set<string>();
    for (const b of branches) for (const m of await membersCoveringBranch(tx, accountId, 'SHIFT_MANAGE', b)) ids.add(m);
    return [...ids].filter((m) => m !== r.requesterId && m !== r.targetMembershipId);
  }

  private async notifyManagers(tx: Tx, accountId: string, r: RequestRow, exclude?: string) {
    const who = r.requester.user.fullName;
    const title = (lang: Lang) =>
      r.type === 'CHANGE'
        ? t(lang, '{ad} vardiya saatini değiştirmek istiyor', { ad: who })
        : r.type === 'SWAP'
          ? t(lang, '{ad} ile {hedef} vardiya takası istiyor', { ad: who, hedef: r.targetMember!.user.fullName })
          : t(lang, '{ad} vardiyasını {hedef} kişisine devretmek istiyor', { ad: who, hedef: r.targetMember!.user.fullName });
    await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'SHIFT_REQUEST_PENDING',
      title: (lang) => (r.targetBranch ? `${title(lang)} (${t(lang, 'şubeler arası')})` : title(lang)),
      body: (lang) => describe(r, lang),
      entityType: 'SHIFT_REQUEST',
      entityId: r.id,
      branchId: r.branchId,
      recipients: await this.managersOf(tx, accountId, r),
      exclude,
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
      // Talebi görenlerin listesinden düşer; yöneticiler onu ancak onaya düşünce görür.
      this.notifications.signal('SHIFTS', [r.requesterId, r.targetMembershipId, ...(r.status === 'PENDING' ? await this.managersOf(tx, access.accountId, r) : [])]);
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
        await this.notifyManagers(tx, access.accountId, updated, access.membershipId);
      } else {
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'SHIFT_REQUEST_DECLINED',
          title: (lang) => t(lang, REQUEST_TEXT[updated.type].declined, { ad: updated.targetMember!.user.fullName }),
          body: (lang) => describe(updated, lang),
          entityType: 'SHIFT_REQUEST',
          entityId: updated.id,
          branchId: updated.branchId,
          recipients: [updated.requesterId],
          exclude: access.membershipId,
        });
      }
      // Kabulde isteyene bildirim gitmez; talebin durumu iki tarafın ekranında da değişti.
      this.notifications.signal('SHIFTS', [updated.requesterId, access.membershipId]);
      return requestView(updated);
    });
  }

  /** Vardiyalar talep açıldığından beri el değiştirmiş, yer değiştirmiş ya da başlamış mı? */
  private assertStillValid(r: RequestRow) {
    const now = Date.now();
    if (r.shift.membershipId !== r.requesterId || r.shift.branchId !== r.branchId) {
      throw new ConflictException('Vardiya planı değişmiş; bu talep artık geçerli değil.');
    }
    if (r.shift.startsAt.getTime() <= now) throw new ConflictException('Vardiya başladı; talep artık uygulanamaz.');
    if (r.type === 'SWAP') {
      const branchId = r.targetBranchId ?? r.branchId;
      if (!r.targetShift || r.targetShift.membershipId !== r.targetMembershipId || r.targetShift.branchId !== branchId) {
        throw new ConflictException('Takas edilecek vardiya değişmiş; bu talep artık geçerli değil.');
      }
      if (r.targetShift.startsAt.getTime() <= now) throw new ConflictException('Takas edilecek vardiya başladı.');
    }
    if (r.type === 'CHANGE' && r.requestedStartsAt!.getTime() <= now) {
      throw new ConflictException('İstenen saat geçti; talep artık uygulanamaz.');
    }
  }

  /** Onaylanırsa planı değiştirmeden önce bütün kuralları dener (hata fırlatır). */
  /** Onay sırasında kişilere başka vardiya yazılmasın. */
  private lockPeople(tx: Tx, r: RequestRow) {
    return lockRows(tx, 'memberships', [r.requesterId, r.targetMembershipId].filter((x): x is string => !!x));
  }

  /** İşletme haftalık ya da günlük sınırı engel kipine aldıysa onay da o sınırı aşamaz. */
  private async assertHoursFit(tx: Tx, person: { membershipId: string; name: string }, times: { startsAt: Date; endsAt: Date }, branch: IssueBranch, except: string[], instead?: { startsAt: Date; endsAt: Date }) {
    const reason = await hoursBlock(tx, person, times, branch, except, instead);
    if (reason) throw new ConflictException(reason);
  }

  private async assertApplicable(tx: Tx, r: RequestRow) {
    this.assertStillValid(r);
    const tz = branchTimeZone(r.branch);
    const requesterName = r.requester.user.fullName;
    if (r.type === 'CHANGE') {
      await assertNoShiftConflict(tx, r.requesterId, r.requestedStartsAt!, r.requestedEndsAt!, tz, [r.shiftId], requesterName);
      await this.assertHoursFit(tx, { membershipId: r.requesterId, name: requesterName }, { startsAt: r.requestedStartsAt!, endsAt: r.requestedEndsAt! }, r.branch, [r.shiftId], r.shift);
      return;
    }
    const targetId = r.targetMembershipId!;
    const targetName = r.targetMember!.user.fullName;
    const member = await tx.membership.findUnique({ where: { id: targetId } });
    if (!member || member.status !== 'ACTIVE') throw new ConflictException(tmsg('{ad} artık hesapta etkin değil.', { ad: targetName }));
    if (r.targetBranch) {
      // Şubeler arası: iki şube de etkin ve aynı işletmede, kişiler hâlâ kendi şubelerinde.
      const closed = (b: BranchLite) => !!(b.archivedAt || b.business.archivedAt);
      if (closed(r.branch) || closed(r.targetBranch) || r.branch.businessId !== r.targetBranch.businessId) {
        throw new ConflictException('Şubelerden biri artık etkin değil; bu talep uygulanamaz.');
      }
      if (!worksAt(await workplacesOf(tx, targetId), r.targetBranch.id)) {
        throw new ConflictException(tmsg('{ad} artık {sube} şubesinde çalışmıyor.', { ad: targetName, sube: r.targetBranch.name }));
      }
      if (!worksAt(await workplacesOf(tx, r.requesterId), r.branchId)) {
        throw new ConflictException(tmsg('{ad} artık {sube} şubesinde çalışmıyor.', { ad: requesterName, sube: r.branch.name }));
      }
    } else if (!worksAt(await workplacesOf(tx, targetId), r.branchId)) {
      throw new ConflictException(tmsg('{ad} artık bu şubede çalışmıyor.', { ad: targetName }));
    }
    const except = [r.shiftId, ...(r.targetShiftId ? [r.targetShiftId] : [])];
    await assertNoShiftConflict(tx, targetId, r.shift.startsAt, r.shift.endsAt, tz, except, targetName);
    await this.assertHoursFit(tx, { membershipId: targetId, name: targetName }, r.shift, r.branch, except, r.targetShift ?? undefined);
    if (r.type === 'SWAP') {
      const otherTz = r.targetBranch ? branchTimeZone(r.targetBranch) : tz;
      await assertNoShiftConflict(tx, r.requesterId, r.targetShift!.startsAt, r.targetShift!.endsAt, otherTz, except, requesterName);
      await this.assertHoursFit(tx, { membershipId: r.requesterId, name: requesterName }, r.targetShift!, r.targetBranch ?? r.branch, except, r.shift);
    }
  }

  /** Yetkili hangi taraf(lar) adına karar verebilir? (Şubeler arası talepte iki şube ayrı onaylar.) */
  private sidesFor(access: Access, r: RequestRow) {
    const source = access.coversBranch('SHIFT_MANAGE', r.branch);
    const target = !!r.targetBranch && access.coversBranch('SHIFT_MANAGE', r.targetBranch);
    return { source, target, any: source || target };
  }

  private mayDecide(access: Access, r: RequestRow): boolean {
    if (r.status !== 'PENDING') return false;
    if (!access.isOwner && (r.requesterId === access.membershipId || r.targetMembershipId === access.membershipId)) return false;
    const sides = this.sidesFor(access, r);
    if (!r.targetBranch) return sides.source;
    return (sides.source && !r.sourceApprovedAt) || (sides.target && !r.targetApprovedAt);
  }

  /** Yönetici: kapsadığı şubelerin (iki taraftan birinde olması yeter) açık ya da son sonuçlanan talepleri. */
  async list(access: Access, q: ShiftRequestQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'SHIFT_MANAGE');
      if (vis.kind !== 'branches') return [];
      const state = q.state ?? 'OPEN';
      const inBranches = (ids: string[]) => ({ OR: [{ branchId: { in: ids } }, { targetBranchId: { in: ids } }] });
      const rows = (await tx.shiftChangeRequest.findMany({
        where: {
          AND: [
            vis.branchIds === 'ALL' ? {} : inBranches(vis.branchIds),
            q.branchId ? inBranches([q.branchId]) : {},
            state === 'OPEN'
              ? { status: { in: [...OPEN] } }
              : { status: { in: ['APPROVED', 'REJECTED', 'EXPIRED'] }, decidedAt: { gte: new Date(Date.now() - HISTORY_DAYS * DAY) } },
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
        result.push({ ...requestView(r), problem, canDecide: this.mayDecide(access, r) });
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
      const sides = this.sidesFor(access, r);
      if (!sides.any) throw new NotFoundException('Talep bulunamadı.');
      if (!access.isOwner && (r.requesterId === access.membershipId || r.targetMembershipId === access.membershipId)) {
        throw new ForbiddenException('Kendi vardiya talebinizi onaylayamazsınız.');
      }
      if (r.status !== 'PENDING') {
        throw new ConflictException(
          r.status === 'PENDING_PEER'
            ? 'İş arkadaşının yanıtı bekleniyor.'
            : r.status === 'EXPIRED'
              ? 'Bu talebin süresi doldu.'
              : 'Bu talep zaten sonuçlanmış.',
        );
      }
      const approved = dto.decision === 'APPROVED';
      const now = new Date();
      if (approved && r.targetBranch) {
        // Şubeler arası: her şube kendi adına onaylar; ikisi de onaylayınca plan değişir.
        const approveSource = sides.source && !r.sourceApprovedAt;
        const approveTarget = sides.target && !r.targetApprovedAt;
        if (!approveSource && !approveTarget) {
          throw new ConflictException(tmsg('Bu talep şubeniz adına zaten onaylandı; {subeler} onayı bekleniyor.', { subeler: awaitingBranches(r).map((b) => b.name).join(', ') }));
        }
        await this.lockPeople(tx, r);
        await this.assertApplicable(tx, r);
        const sourceDone = !!r.sourceApprovedAt || approveSource;
        const targetDone = !!r.targetApprovedAt || approveTarget;
        const marks = {
          ...(approveSource ? { sourceApprovedById: access.userId, sourceApprovedAt: now } : {}),
          ...(approveTarget ? { targetApprovedById: access.userId, targetApprovedAt: now } : {}),
        };
        if (!(sourceDone && targetDone)) {
          const partial = (await tx.shiftChangeRequest.update({ where: { id }, data: marks, include: REQUEST_INCLUDE })) as RequestRow;
          // Diğer şubenin yöneticilerine hatırlatma: bir şube onayladı, sıra onlarda.
          const approvedBranch = approveSource ? r.branch.name : r.targetBranch.name;
          await this.notifications.notifyLocalized(tx, access.accountId, {
            kind: 'SHIFT_REQUEST_PENDING',
            title: (lang) => t(lang, '{sube} şubesi onayladı, sizin onayınız bekleniyor', { sube: approvedBranch }),
            body: (lang) => describe(partial, lang),
            entityType: 'SHIFT_REQUEST',
            entityId: partial.id,
            branchId: approveSource ? r.targetBranch.id : r.branchId,
            recipients: await this.managersOf(tx, access.accountId, partial, 'awaiting'),
            exclude: access.membershipId,
          });
          // Onaylayan şubenin öteki yöneticileri ve talebin tarafları da ara durumu görür.
          this.notifications.signal('SHIFTS', [partial.requesterId, partial.targetMembershipId, ...(await this.managersOf(tx, access.accountId, partial))]);
          await audit(tx, access, {
            action: 'shift_request.approved_partly',
            entityType: 'ShiftChangeRequest',
            entityId: partial.id,
            meta: { branch: approveSource ? r.branch.name : r.targetBranch.name, type: partial.type, person: partial.requester.user.fullName },
          });
          return requestView(partial);
        }
        await this.apply(tx, r);
        return this.finish(tx, access, r, dto, marks);
      }
      if (approved) {
        await this.lockPeople(tx, r);
        await this.assertApplicable(tx, r);
        await this.apply(tx, r);
      }
      return this.finish(tx, access, r, dto, {});
    });
  }

  private async apply(tx: Tx, r: RequestRow) {
    if (r.type === 'CHANGE') {
      await tx.shift.update({ where: { id: r.shiftId }, data: { startsAt: r.requestedStartsAt!, endsAt: r.requestedEndsAt! } });
    } else if (r.type === 'HANDOVER') {
      // Şubeler arası devirde de vardiya kendi şubesinde kalır; devralan oraya gelir.
      await tx.shift.update({ where: { id: r.shiftId }, data: { membershipId: r.targetMembershipId! } });
    } else {
      await tx.shift.update({ where: { id: r.shiftId }, data: { membershipId: r.targetMembershipId! } });
      await tx.shift.update({ where: { id: r.targetShiftId! }, data: { membershipId: r.requesterId } });
    }
  }

  private async finish(tx: Tx, access: Access, r: RequestRow, dto: DecideShiftRequestDto, marks: Record<string, unknown>) {
    const approved = dto.decision === 'APPROVED';
    const updated = (await tx.shiftChangeRequest.update({
      where: { id: r.id },
      data: { ...marks, status: dto.decision, decidedById: access.userId, decidedAt: new Date(), decisionNote: dto.note || null },
      include: REQUEST_INCLUDE,
    })) as RequestRow;
    const text = REQUEST_TEXT[updated.type];
    const tail = (lang: Lang) => (dto.note ? ` · ${t(lang, 'Not: {not}', { not: dto.note })}` : '');
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: approved ? 'SHIFT_REQUEST_APPROVED' : 'SHIFT_REQUEST_REJECTED',
      title: (lang) => t(lang, approved ? text.approved : text.rejected),
      body: (lang) => describe(r, lang) + tail(lang),
      entityType: 'SHIFT_REQUEST',
      entityId: updated.id,
      branchId: updated.branchId,
      recipients: [updated.requesterId],
      exclude: access.membershipId,
    });
    if (updated.targetMembershipId) {
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: approved ? 'SHIFT_REQUEST_APPROVED' : 'SHIFT_REQUEST_REJECTED',
        title: (lang) => t(lang, approved ? text.peerApproved : text.peerRejected, { ad: updated.requester.user.fullName }),
        body: (lang) => describe(r, lang) + tail(lang),
        entityType: 'SHIFT_REQUEST',
        entityId: updated.id,
        branchId: updated.targetBranchId ?? updated.branchId,
        recipients: [updated.targetMembershipId],
        exclude: access.membershipId,
      });
    }
    this.notifications.signal('SHIFTS', await this.managersOf(tx, access.accountId, r));
    await audit(tx, access, {
      action: 'shift_request.decided',
      entityType: 'ShiftChangeRequest',
      entityId: updated.id,
      meta: { decision: dto.decision, type: updated.type, person: updated.requester.user.fullName, crossBranch: !!updated.targetBranchId },
    });
    return requestView(updated);
  }

  /**
   * Zamanlayıcı: süresi dolan açık talepleri bütün hesaplarda kapatır.
   * Her hesap kendi bağlamında (satır düzeyi güvenlik açık) işlenir.
   */
  async expireDue(now = new Date()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT shift_request_open_account_ids AS id FROM shift_request_open_account_ids()`),
    );
    let closed = 0;
    for (const { id } of rows) {
      try {
        closed += (await this.expireAccount(id, now)).length;
      } catch (e) {
        this.logger.error(`Vardiya talebi süre kontrolü hatası (${id}): ${(e as Error).message}`);
      }
    }
    return closed;
  }

  /** Bir hesabın süresi dolan açık taleplerini kapatır ve ilgililere haber verir. */
  async expireAccount(accountId: string, now = new Date()) {
    const cfg = expiryConfig();
    return this.db.run(
      { accountId },
      async (tx) => {
        const rows = (await tx.shiftChangeRequest.findMany({
          where: { status: { in: [...OPEN] } },
          include: REQUEST_INCLUDE,
          orderBy: { createdAt: 'asc' },
          take: 1000,
        })) as RequestRow[];
        const closed: { id: string; reason: string }[] = [];
        for (const r of rows) {
          const reason = isExpired(r, now, cfg);
          if (!reason) continue;
          // Aynı anda karar verilmiş olabilir: yalnızca hâlâ açıksa kapat.
          const res = await tx.shiftChangeRequest.updateMany({
            where: { id: r.id, status: r.status },
            data: { status: 'EXPIRED', expiredReason: reason, decidedAt: now },
          });
          if (res.count !== 1) continue;
          closed.push({ id: r.id, reason });
          await this.notifyExpired(tx, accountId, r, reason, cfg);
        }
        return closed;
      },
      { timeoutMs: 60_000 },
    );
  }

  private async notifyExpired(tx: Tx, accountId: string, r: RequestRow, reason: string, cfg: ReturnType<typeof expiryConfig>) {
    const text = REQUEST_TEXT[r.type];
    const body = (lang: Lang) => `${expiryReasonText(reason, cfg)} · ${describe(r, lang)}`;
    const base = { kind: 'SHIFT_REQUEST_EXPIRED', body, entityType: 'SHIFT_REQUEST' as const, entityId: r.id };
    await this.notifications.notifyLocalized(tx, accountId, {
      ...base,
      title: (lang) => t(lang, text.expired),
      branchId: r.branchId,
      recipients: [r.requesterId],
    });
    if (r.targetMembershipId) {
      await this.notifications.notifyLocalized(tx, accountId, {
        ...base,
        title: (lang) => t(lang, text.peerExpired, { ad: r.requester.user.fullName }),
        branchId: r.targetBranchId ?? r.branchId,
        recipients: [r.targetMembershipId],
      });
    }
    // Yöneticiler talebi yalnızca onaya düştükten sonra gördü; onlara da haber ver.
    if (r.status === 'PENDING') {
      await this.notifications.notifyLocalized(tx, accountId, {
        ...base,
        kind: 'SHIFT_REQUEST_EXPIRED_MANAGER',
        title: (lang) => t(lang, text.managerExpired, { ad: r.requester.user.fullName }),
        branchId: r.branchId,
        recipients: await this.managersOf(tx, accountId, r),
      });
    }
  }
}
