/**
 * İşten ayrılma oranı ve nedenleri (docs/sozlesme/isten-ayrilma.md). Yalnız
 * okur, kişi adı vermez, kişi hakkında puan üretmez.
 *
 * Yetki: kişiyi kapsayan PERSONNEL_VIEW. Şube satırı yalnız yetkilinin gördüğü
 * şube için gelir. Hesap sahibi ve pasif kişi sayılmaz.
 */
import { Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { activeBranches } from '../workforce/workplace';
import { covers, DEFAULT_TZ, PERSON_INCLUDE, personCtx, PersonRow } from './person';
import { TurnoverPerson, turnoverReport } from './turnover';
import { isoDay } from './validators';

@Injectable()
export class TurnoverService {
  constructor(private readonly db: PrismaService) {}

  async report(access: Access, branchId?: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const zone = branches[0]?.timezone ?? DEFAULT_TZ;
      const [members, first, staff] = await Promise.all([
        tx.membership.findMany({ where: { role: { isOwner: false }, OR: [{ status: 'ACTIVE' }, { leftOn: { not: null } }] }, include: PERSON_INCLUDE }),
        tx.membership.aggregate({ _min: { createdAt: true } }),
        // Personeli sonradan girilen hesapta önceki yıl "0 kişi" görünmesin.
        tx.membership.aggregate({ where: { role: { isOwner: false } }, _min: { createdAt: true } }),
      ]);
      const people: TurnoverPerson[] = (members as PersonRow[])
        .map((m) => personCtx(access, m, branches))
        .filter((c) => covers(access, 'PERSONNEL_VIEW', c) && (!branchId || c.wp.branches.some((b) => b.id === branchId)))
        .map((c) => ({
          hiredOn: c.member.hiredOn ? isoDay(c.member.hiredOn) : null,
          addedOn: dayIn(c.member.createdAt, zone),
          leftOn: c.member.leftOn ? isoDay(c.member.leftOn) : null,
          reason: c.member.leaveReason,
          // Bütün hesapta çalışan kişi hiçbir şubenin satırına yazılmaz.
          branchIds: c.wp.all ? [] : c.wp.branches.map((b) => b.id),
        }));
      const today = dayIn(now, zone);
      const dayOf = (d: Date | null) => (d ? dayIn(d, zone) : null);
      const [firstDay, staffSince] = [dayOf(first._min.createdAt), dayOf(staff._min.createdAt)];
      const rows = branches
        .filter((b) => (!branchId || b.id === branchId) && access.coversBranch('PERSONNEL_VIEW', b))
        .map((b) => {
          const r = turnoverReport(people.filter((p) => p.branchIds.includes(b.id)), firstDay, today, staffSince);
          return { branchId: b.id, branchName: b.name, left: r.left, average: r.average, rate: r.rate, early: r.stay.early };
        })
        .filter((r) => r.left > 0 || r.average > 0)
        .sort((a, b) => b.left - a.left || a.branchName.localeCompare(b.branchName, 'tr'));
      return { ...turnoverReport(people, firstDay, today, staffSince), branches: rows };
    });
  }
}
