/**
 * Otomatik hatırlatma ayarları (işletme başına) ve çalışanın vardiyasını
 * onaylaması (42. aşama).
 *
 * - Ayarları mesai, vardiya, görev ya da duyuru yetkisi olan herkes okur;
 *   işletmeyi düzenleme yetkisi (BUSINESS_UPDATE) olan değiştirir.
 * - Çalışan yalnızca kendi vardiyasını onaylar; saat, şube ya da kişi
 *   değişince onay veritabanında kendiliğinden kalkar.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { UpdateReminderPolicyDto } from './notices.dto';
import { DEFAULT_REMINDER_POLICY, REMINDER_POLICY_KEYS, reminderPolicyProblem, reminderPolicyView, ReminderPolicyValue } from './reminders';

const READ_PERMISSIONS = ['BUSINESS_UPDATE', 'ATTENDANCE_VIEW', 'SHIFT_MANAGE', 'TASK_MANAGE', 'ANNOUNCEMENT_MANAGE'];

@Injectable()
export class ReminderPolicyService {
  /** Saat (testlerde değiştirilir). */
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private readable(access: Access, businessId: string) {
    return READ_PERMISSIONS.some((p) => {
      if (access.scopeOf(p) === 'OWN') return false;
      const v = access.visibleBusinessIds(p);
      return v === 'ALL' || (Array.isArray(v) && v.includes(businessId));
    });
  }

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const businesses = await tx.business.findMany({ where: { archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, timezone: true } });
      const visible = businesses.filter((b) => this.readable(access, b.id));
      if (!visible.length) throw new ForbiddenException('Hatırlatma ayarlarını görme yetkiniz yok.');
      const rows = await tx.reminderPolicy.findMany({ where: { businessId: { in: visible.map((b) => b.id) } } });
      const editors = rows.map((r) => r.updatedById).filter((x): x is string => !!x);
      const users = editors.length ? await tx.user.findMany({ where: { id: { in: editors } }, select: { id: true, fullName: true } }) : [];
      return {
        defaults: DEFAULT_REMINDER_POLICY,
        items: visible.map((b) => {
          const row = rows.find((r) => r.businessId === b.id);
          return {
            businessId: b.id,
            businessName: b.name,
            timeZone: b.timezone,
            policy: reminderPolicyView(row as Partial<ReminderPolicyValue> | undefined),
            customized: !!row,
            updatedAt: row?.updatedAt ?? null,
            updatedByName: row?.updatedById ? (users.find((u) => u.id === row.updatedById)?.fullName ?? null) : null,
            canEdit: access.coversBusiness('BUSINESS_UPDATE', b.id),
          };
        }),
      };
    });
  }

  async update(access: Access, businessId: string, dto: UpdateReminderPolicyDto) {
    if (!access.coversBusiness('BUSINESS_UPDATE', businessId)) throw new ForbiddenException('Bu işletmenin hatırlatma ayarlarını düzenleme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: businessId } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      const row = await tx.reminderPolicy.findUnique({ where: { businessId } });
      const current = reminderPolicyView(row as Partial<ReminderPolicyValue> | null);
      const next = { ...current } as Record<string, unknown>;
      const changed: string[] = [];
      for (const k of REMINDER_POLICY_KEYS) {
        const v = (dto as Record<string, unknown>)[k];
        if (v !== undefined && v !== current[k]) {
          next[k] = v;
          changed.push(k);
        }
      }
      const problem = reminderPolicyProblem(next as unknown as ReminderPolicyValue);
      if (problem) throw new BadRequestException(problem);
      // Elle seçilmedikçe boş kalır: bugünkü ekrandan "giriş yapılmadı"yı kapatan gün sonu bildirimini de kapatmış olur.
      const data = { ...(next as unknown as ReminderPolicyValue), noShowEnabled: dto.noShowEnabled ?? row?.noShowEnabled ?? null, updatedById: access.userId };
      const saved = await tx.reminderPolicy.upsert({
        where: { businessId },
        create: { accountId: access.accountId, businessId, ...data },
        update: data,
      });
      if (changed.length) await audit(tx, access, { action: 'reminder_policy.updated', entityType: 'BUSINESS', entityId: businessId, meta: { changed } });
      return { businessId, policy: reminderPolicyView(saved as Partial<ReminderPolicyValue>), customized: true, updatedAt: saved.updatedAt };
    });
  }

  /** Çalışan kendi vardiyasını gördüğünü onaylar. */
  async confirmShift(access: Access, shiftId: string, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const shift = await tx.shift.findUnique({ where: { id: shiftId } });
      if (!shift || shift.membershipId !== access.membershipId) throw new NotFoundException('Vardiya bulunamadı.');
      if (shift.endsAt.getTime() <= now.getTime()) throw new ConflictException('Bitmiş vardiya onaylanamaz.');
      if (shift.confirmedAt) return { id: shift.id, confirmedAt: shift.confirmedAt };
      const saved = await tx.shift.update({ where: { id: shiftId }, data: { confirmedAt: now } });
      await audit(tx, access, { action: 'shift.confirmed', entityType: 'SHIFT', entityId: shiftId, meta: { startsAt: shift.startsAt.toISOString() } });
      return { id: saved.id, confirmedAt: saved.confirmedAt };
    });
  }
}
