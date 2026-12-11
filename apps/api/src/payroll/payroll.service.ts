/**
 * Personel ücretleri. Ücret hassas veridir:
 *  - görmek için PAYROLL_VIEW, girmek/silmek için PAYROLL_MANAGE gerekir;
 *  - yetkili yalnızca kapsadığı şubelerde çalışan kişilerin ücretini görür
 *    (bütün hesapta çalışan kişiyi yalnızca hesap kapsamındaki yetkili);
 *  - hesap sahibi dışında kimse kendi ücretini değiştiremez;
 *  - kişi listesi (`/members`) ücret içermez.
 * İşlem kaydına ücret tutarı yazılmaz, yalnızca türü ve geçerlilik günü.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MemberPayRate } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn, parseDay } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import { hourlyCost } from './cost';
import { SetPayRateDto } from './dto';

const VIEW = 'PAYROLL_VIEW';
const MANAGE = 'PAYROLL_MANAGE';
const DEFAULT_TZ = 'Europe/Istanbul';

export function toRateView(r: MemberPayRate) {
  return {
    id: r.id,
    membershipId: r.membershipId,
    payType: r.payType,
    amount: r.amount,
    monthlyHours: r.monthlyHours,
    hourlyCost: Math.round(hourlyCost(r)),
    effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
    createdAt: r.createdAt,
  };
}

@Injectable()
export class PayrollService {
  constructor(private readonly db: PrismaService) {}

  /** Kişiyi ve çalıştığı şubeleri yükler; yetkili kapsamıyorsa 403. */
  private async person(tx: Tx, access: Access, permission: string, membershipId: string, branches?: WorkBranch[]) {
    const m = await tx.membership.findUnique({
      where: { id: membershipId },
      include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    if (!m) throw new NotFoundException('Kişi bulunamadı.');
    const wp = expandUnits(m.units, branches ?? (await activeBranches(tx)));
    if (!coversPerson(access, permission, wp)) throw new ForbiddenException('Bu kişinin ücretine erişme yetkiniz yok.');
    return { membership: m, workplaces: wp };
  }

  /** Kapsamdaki aktif kişiler ve bugün geçerli ücretleri. */
  async current(access: Access, now = new Date()) {
    if (!access.has(VIEW)) throw new ForbiddenException('Ücretleri görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      const visible = members.filter((m) => coversPerson(access, VIEW, expandUnits(m.units, branches)));
      const rates = await tx.memberPayRate.findMany({
        where: { membershipId: { in: visible.map((m) => m.id) } },
        orderBy: { effectiveFrom: 'desc' },
      });
      const today = parseDay(dayIn(now, branches[0]?.timezone ?? DEFAULT_TZ))!;
      return visible
        .map((m) => {
          const mine = rates.filter((r) => r.membershipId === m.id);
          const cur = mine.find((r) => r.effectiveFrom <= today) ?? null;
          const next = mine.filter((r) => r.effectiveFrom > today).pop() ?? null;
          return {
            membershipId: m.id,
            personName: m.user.fullName,
            current: cur ? toRateView(cur) : null,
            upcoming: next ? toRateView(next) : null,
          };
        })
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
    });
  }

  /** Bir kişinin ücret geçmişi (yeniden eskiye). */
  async history(access: Access, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const { membership } = await this.person(tx, access, VIEW, membershipId);
      const rows = await tx.memberPayRate.findMany({ where: { membershipId }, orderBy: { effectiveFrom: 'desc' } });
      return { membershipId, personName: membership.user.fullName, rates: rows.map(toRateView) };
    });
  }

  /** Ücret girer; aynı gün için kayıt varsa onu değiştirir. */
  async set(access: Access, membershipId: string, dto: SetPayRateDto, now = new Date()) {
    if (membershipId === access.membershipId && !access.isOwner) {
      throw new ForbiddenException('Kendi ücretinizi değiştiremezsiniz.');
    }
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const { membership, workplaces } = await this.person(tx, access, MANAGE, membershipId, branches);
      if (membership.status !== 'ACTIVE') throw new NotFoundException('Kişi bulunamadı.');
      const tz = workplaces.branches[0]?.timezone ?? branches[0]?.timezone ?? DEFAULT_TZ;
      const dayStr = dto.effectiveFrom ?? dayIn(now, tz);
      const day = parseDay(dayStr);
      if (!day) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
      const amount = Math.round(dto.amount * 100);
      if (amount <= 0) throw new BadRequestException('Ücret sıfırdan büyük olmalı.');
      const monthlyHours = dto.payType === 'MONTHLY' ? (dto.monthlyHours ?? 225) : 225;
      const data = { payType: dto.payType, amount, monthlyHours };
      const row = await tx.memberPayRate.upsert({
        where: { accountId_membershipId_effectiveFrom: { accountId: access.accountId, membershipId, effectiveFrom: day } },
        create: { accountId: access.accountId, membershipId, effectiveFrom: day, createdById: access.userId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'payroll.rate_set',
        entityType: 'MEMBERSHIP',
        entityId: membershipId,
        meta: { payType: dto.payType, effectiveFrom: dayStr },
      });
      return toRateView(row);
    });
  }

  async remove(access: Access, rateId: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.memberPayRate.findUnique({ where: { id: rateId } });
      if (!row) throw new NotFoundException('Ücret kaydı bulunamadı.');
      if (row.membershipId === access.membershipId && !access.isOwner) {
        throw new ForbiddenException('Kendi ücretinizi değiştiremezsiniz.');
      }
      await this.person(tx, access, MANAGE, row.membershipId);
      await tx.memberPayRate.delete({ where: { id: rateId } });
      await audit(tx, access, {
        action: 'payroll.rate_deleted',
        entityType: 'MEMBERSHIP',
        entityId: row.membershipId,
        meta: { effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10) },
      });
      return { ok: true };
    });
  }
}
