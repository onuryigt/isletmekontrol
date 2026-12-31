/**
 * Gelmeyenin yerine: süren vardiyasına giriş yapmamış kişinin kalan saatlerine
 * o anda kimin yazılabileceği. Hiçbir şey kaydetmez; vardiya `POST /shifts`
 * ile `coversShiftId` verilerek yazılır. Sözleşme: docs/sozlesme/gelmeyenin-yerine.md
 */
import { Injectable, NotFoundException } from '@nestjs/common';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { DAY } from './dates';
import { coverageDrops } from './leave-impact';
import { assertUncovered, COVER_MIN_MS, coverStart } from './shift-cover';
import { shiftAlternatives } from './shifts.service';
import { activeBranches, assertCoversBranch, branchTimeZone, coversPerson, loadBranch, workplacesOf } from './workplace';

@Injectable()
export class ShiftCoverService {
  constructor(private readonly db: PrismaService) {}

  async options(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const s = await tx.shift.findUnique({ where: { id }, include: { membership: { select: { user: { select: { fullName: true } } } } } });
      if (!s) throw new NotFoundException('Vardiya bulunamadı.');
      const branch = await loadBranch(tx, s.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiyasını planlama yetkiniz yok.'));
      await assertUncovered(tx, s, now);
      const from = coverStart(now);
      const short = s.endsAt.getTime() - from.getTime() < COVER_MIN_MS;
      const branches = await activeBranches(tx);
      const people = short ? [] : await shiftAlternatives(tx, { start: from, end: s.endsAt, branch, exceptMemberId: s.membershipId, stationId: s.stationId, branches });
      const ids = people.map((p) => p.membershipId);
      const [records, users] = ids.length
        ? await Promise.all([
            tx.attendanceRecord.findMany({ where: { membershipId: { in: ids }, clockInAt: { gte: new Date(now.getTime() - DAY) } }, select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true } }),
            access.has('MEMBER_VIEW') ? tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { phone: true } } } }) : [],
          ])
        : [[], []];
      const candidates = [];
      for (const { issues: _, ...p } of people) {
        const open = records.find((r) => r.membershipId === p.membershipId && !r.clockOutAt);
        const phone = users.find((u) => u.id === p.membershipId)?.user.phone ?? null;
        candidates.push({
          ...p,
          /** HERE: şu an bu şubede içeride; ELSEWHERE: başka şubede içeride; OUT: içeride değil. */
          presence: open ? (open.branchId === branch.id ? ('HERE' as const) : ('ELSEWHERE' as const)) : ('OUT' as const),
          phone: phone && coversPerson(access, 'MEMBER_VIEW', await workplacesOf(tx, p.membershipId, branches)) ? phone : null,
        });
      }
      const rules = await tx.staffingRule.findMany({ where: { branchId: branch.id, archivedAt: null, minPeople: { gt: 0 } }, orderBy: [{ startMinute: 'asc' }, { createdAt: 'asc' }] });
      const before = rules.length
        ? await tx.shift.findMany({ where: { branchId: branch.id, startsAt: { lt: new Date(s.endsAt.getTime() + DAY) }, endsAt: { gt: new Date(s.startsAt.getTime() - DAY) } }, select: { id: true, membershipId: true, startsAt: true, endsAt: true } })
        : [];
      return {
        shiftId: s.id,
        personName: s.membership.user.fullName,
        branchId: branch.id,
        branchName: branch.name,
        stationId: s.stationId,
        shiftStartsAt: s.startsAt,
        startsAt: from,
        endsAt: s.endsAt,
        /** Yarım saatten az kaldı: kimse önerilmez. */
        short,
        // Aynı şubede içeride olan önce: hemen başlayabilir.
        candidates: candidates.sort((a, b) => Number(b.presence === 'HERE') - Number(a.presence === 'HERE')),
        /** Kişi gelmezse en az kişi kuralının altında kalan saatler. */
        gaps: coverageDrops({ rules, before, after: before.filter((x) => x.id !== s.id), timeZone: branchTimeZone(branch), now }),
      };
    });
  }
}
