/**
 * Erişimi açık olduğu hâlde uzun süredir kullanmayan kişiler (docs/sozlesme/kullanilmayan-erisim.md): ayrılışı
 * kaydedilmemiş ya da artık gerek kalmamış olabilir. Hiçbir erişimi kendisi kapatmaz.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { managesMember } from '../access/member-visibility';
import { hasWideRights, mayChangePerson } from '../access/person-rights';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { membersWithAccess } from '../pos/members';
import { loginTypeOf } from './login-type';
import { managedPerson } from './manage-person';

const DAY_MS = 86_400_000;
/** Bu kadar gün hiçbir hareketi olmayan kişi sorulur. */
export const IDLE_DAYS = 60;
/** "Erişimi kalsın" denen kişi bu kadar gün sorulmaz. */
export const KEEP_DAYS = 180;

interface Trace { id: string; last: Date | null }
/** Kasa personelinin girişi yalnız PIN'iyledir: PIN'i olmayanın açık girişi yoktur. */
const CAN_SIGN_IN = { OR: [{ user: { tillAccountId: null } }, { posStaffPin: { isNot: null } }] };

@Injectable()
export class IdleAccessService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  list(access: Access) {
    return this.db.run(access, async (tx) => {
      const now = this.now();
      const since = new Date(now.getTime() - IDLE_DAYS * DAY_MS);
      const people = await tx.membership.findMany({
        where: {
          status: 'ACTIVE', leftOn: null, id: { not: access.membershipId }, role: { isOwner: false }, ...CAN_SIGN_IN, createdAt: { lt: since },
          NOT: { securitySettings: { some: { idleKeptAt: { gt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) } } } },
        },
        select: {
          id: true, userId: true, createdAt: true, role: { select: { name: true } }, user: { select: { fullName: true, email: true, phone: true, tillAccountId: true } },
          units: { select: { businessId: true, branchId: true, business: { select: { name: true } }, branch: { select: { name: true, businessId: true, archivedAt: true } } } },
        },
      });
      const mine = people.filter((p) => managesMember(access, p.units));
      if (!mine.length) return { days: IDLE_DAYS, items: [] };
      const ids = Prisma.join(mine.map((p) => Prisma.sql`${p.id}::uuid`));
      // Panel ve telefon girişi, kasadaki PIN ve giriş, mesai kaydı, yazılmış vardiya (ileri tarihli de), onaylı izin; yeniden işe alınma ya da erişimin yeniden açılması.
      const traces = await tx.$queryRaw<Trace[]>`
        SELECT m.id::text AS id, GREATEST(
          (SELECT max(s.last_seen_at) FROM member_sessions s WHERE s.membership_id = m.id),
          (SELECT p.last_used_at FROM pos_staff_pins p WHERE p.membership_id = m.id),
          (SELECT max(l.last_at) FROM pos_staff_logins l WHERE l.account_id = m.account_id AND l.membership_id = m.id),
          (SELECT max(COALESCE(a.clock_out_at, a.clock_in_at)) FROM attendance_records a WHERE a.membership_id = m.id),
          (SELECT max(v.ends_at) FROM shifts v WHERE v.membership_id = m.id),
          (SELECT max(i.end_date)::timestamp FROM leave_requests i WHERE i.membership_id = m.id AND i.status = 'APPROVED' AND i.cancelled_at IS NULL),
          (SELECT max(g.created_at) FROM audit_logs g WHERE g.account_id = m.account_id AND g.created_at >= ${since.toISOString().slice(0, -1)}::timestamp
             AND g.entity_id = m.id::text AND (g.action = 'member.rehired' OR (g.action = 'member.updated' AND g.meta->>'statusTo' = 'ACTIVE')))
        ) AS last
        FROM memberships m WHERE m.id IN (${ids})`;
      const lastOf = new Map(traces.map((t) => [t.id, t.last]));
      const idle = mine.filter((p) => (lastOf.get(p.id)?.getTime() ?? 0) < since.getTime());
      if (!idle.length) return { days: IDLE_DAYS, items: [] };
      const [rights, branches] = await Promise.all([
        membersWithAccess(tx, access.accountId, { ids: idle.map((p) => p.id), regions: true }),
        tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, businessId: true } }),
      ]);
      const rightsOf = new Map(rights.map((r) => [r.membershipId, r.access]));
      const items = idle.flatMap((p) => {
        const target = rightsOf.get(p.id);
        // Yetkisi kendisininkinden geniş olanın erişimini kapatamaz; sorulmaz.
        if (!target || !mayChangePerson(access, target, 'EMPLOYMENT', branches)) return [];
        return [{
          membershipId: p.id,
          personName: p.user.fullName,
          roleName: p.role.name,
          unitNames: p.units.flatMap((u) => u.branch?.name ?? u.business?.name ?? []),
          till: loginTypeOf(p.user) === 'TILL',
          /** Bilinen son hareket; kaydı yoksa null. */
          lastAt: lastOf.get(p.id) ?? null,
          memberSince: p.createdAt,
          wide: hasWideRights(target),
        }];
      });
      const at = (i: (typeof items)[number]) => (i.lastAt ?? i.memberSince).getTime();
      items.sort((a, b) => Number(b.wide) - Number(a.wide) || at(a) - at(b) || a.personName.localeCompare(b.personName, 'tr'));
      return { days: IDLE_DAYS, items };
    });
  }

  /** "Erişimi kalsın": bir süre yeniden sorulmaz. */
  keep(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const data = { idleKeptAt: this.now() };
      await tx.memberSecurity.upsert({ where: { membershipId }, create: { membershipId, accountId: access.accountId, ...data }, update: data });
      await audit(tx, access, { action: 'member.idle_kept', entityType: 'Membership', entityId: membershipId, meta: { name: person.user.fullName } });
      return { ok: true };
    });
  }
}
