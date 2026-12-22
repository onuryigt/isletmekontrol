import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { tmsg } from '../i18n/msg';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { BreakPolicyService, policyOf } from './break-policy.service';
import {
  breakMinutes,
  DEFAULT_BREAK_LIMIT_MINUTES,
  isLongBreak,
  MAX_BREAK_MINUTES,
  MAX_BREAK_TYPES,
} from './breaks';
import { DAY, parseRange } from './dates';
import {
  BreakQueryDto,
  BreakTypeQueryDto,
  CreateBreakDto,
  CreateBreakTypeDto,
  StartBreakDto,
  UpdateBreakDto,
  UpdateBreakTypeDto,
} from './dto';
import { assertCoversBranch, branchFilter, visibility } from './workplace';
import { isForgottenOpen } from './open-record';

const MAX_RANGE_DAYS = 62;
/** Yöneticinin girdiği saatler için saat farkı payı. */
const FUTURE_SLACK_MS = 5 * 60_000;

export const BREAK_VIEW_INCLUDE = { breakType: { select: { name: true } } } as const;

type BreakRow = {
  id: string;
  attendanceRecordId: string;
  membershipId: string;
  breakTypeId: string | null;
  startedAt: Date;
  endedAt: Date | null;
  paid: boolean;
  limitMinutes: number;
  source: 'SELF' | 'MANAGER';
  method?: 'APP' | 'QR' | 'CODE';
  editedById: string | null;
  breakType: { name: string } | null;
};

export function breakView(b: BreakRow, now = new Date()) {
  return {
    id: b.id,
    attendanceRecordId: b.attendanceRecordId,
    membershipId: b.membershipId,
    breakTypeId: b.breakTypeId,
    typeName: b.breakType?.name ?? null,
    paid: b.paid,
    startedAt: b.startedAt,
    endedAt: b.endedAt,
    open: b.endedAt === null,
    minutes: breakMinutes(b, now),
    limitMinutes: b.limitMinutes,
    long: isLongBreak(b, now),
    source: b.source,
    method: b.method ?? 'APP',
    edited: b.editedById !== null,
  };
}

/** Kişi mola türünü, molayı başlattıktan sonra bu süre içinde seçebilir (mola QR'ı). */
export const BREAK_TYPE_CHOICE_MS = 5 * 60_000;

type BreakTypeRow = { id: string; businessId: string; name: string; paid: boolean; maxMinutes: number | null };

export function breakTypeView(t: BreakTypeRow) {
  return {
    id: t.id,
    businessId: t.businessId,
    name: t.name,
    paid: t.paid,
    maxMinutes: t.maxMinutes,
    limitMinutes: t.maxMinutes ?? DEFAULT_BREAK_LIMIT_MINUTES,
  };
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Molalar (29. aşama). Personel açık girişinin içinde mola başlatır ve
 * bitirir (ATTENDANCE_SELF). Yönetici molaları görür (ATTENDANCE_VIEW),
 * düzeltir, ekler ve siler (ATTENDANCE_MANAGE). Mola türlerini işletmeyi
 * düzenleyebilen kişi tanımlar (BUSINESS_UPDATE); mesai görebilen herkes
 * türleri listeleyebilir (ATTENDANCE_VIEW).
 */
@Injectable()
export class BreaksService {
  constructor(
    private readonly db: PrismaService,
    private readonly policy: BreakPolicyService,
  ) {}

  // ---------------------------------------------------------------------------
  // Personel
  // ---------------------------------------------------------------------------

  async start(access: Access, dto: StartBreakDto) {
    return this.db.run(access, (tx) => this.startIn(tx, access, dto));
  }

  /**
   * Molayı başlatır (uygulama, mola QR'ı ya da sayısal kod). Günlük mola
   * hakkı dolduysa ve işletme "hak bitince onay iste" demişse başlatmaz
   * (`BREAK_ALLOWANCE_EXHAUSTED`); çalışan ek mola talebi açar.
   */
  async startIn(tx: Tx, access: Access, dto: StartBreakDto, opts: { method?: 'APP' | 'QR' | 'CODE'; now?: Date } = {}) {
    const now = opts.now ?? new Date();
    const open = await tx.attendanceRecord.findFirst({
      where: { membershipId: access.membershipId, clockOutAt: null },
      include: { branch: { select: { businessId: true } } },
    });
    if (!open || isForgottenOpen(open, now)) throw new ConflictException({ statusCode: 409, code: 'NOT_IN', message: 'Mola için önce giriş yapın.' });
    const settings = await policyOf(tx, open.branch.businessId);
    if (!settings.breaksEnabled) throw new ConflictException({ statusCode: 409, code: 'BREAK_DISABLED', message: 'Bu işletmede yeni mola başlatma kapalı.' });
    const running = await tx.attendanceBreak.findFirst({ where: { membershipId: access.membershipId, endedAt: null } });
    if (running) throw new ConflictException('Zaten moladasınız. Önce molayı bitirin.');
    const type = dto.breakTypeId ? await this.usableType(tx, dto.breakTypeId, open.branch.businessId) : null;
    const ctx = await this.policy.contextOf(tx, open);
    const before = ctx ? await this.policy.usage(tx, ctx, now) : null;
    if (before?.exhausted && settings.breakBlockOnExhausted) {
      throw new ConflictException({
        statusCode: 409,
        code: 'BREAK_ALLOWANCE_EXHAUSTED',
        message:
          before.dailyMinutes === 0
            ? 'Bugün için mola hakkınız tanımlı değil. Mola için yöneticinizden ek mola isteyin.'
            : 'Bugünkü mola hakkınız doldu. Yeni mola için yöneticinizden ek mola isteyin.',
        allowance: before,
      });
    }
    try {
      const row = await tx.attendanceBreak.create({
        data: {
          accountId: access.accountId,
          attendanceRecordId: open.id,
          membershipId: access.membershipId,
          breakTypeId: type?.id ?? null,
          startedAt: now,
          paid: type?.paid ?? false,
          limitMinutes: type?.maxMinutes ?? DEFAULT_BREAK_LIMIT_MINUTES,
          source: 'SELF',
          method: opts.method ?? 'APP',
        },
        include: BREAK_VIEW_INCLUDE,
      });
      return { ...breakView(row, now), allowance: ctx ? await this.policy.usage(tx, ctx, now) : null };
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Zaten moladasınız. Önce molayı bitirin.');
      throw e;
    }
  }

  async end(access: Access) {
    return this.db.run(access, (tx) => this.endIn(tx, access));
  }

  /** Molayı bitirir; günlük hak aşıldıysa çalışana ve yöneticiye bildirim gider. */
  async endIn(tx: Tx, access: Access, now = new Date()) {
    const running = await tx.attendanceBreak.findFirst({
      where: { membershipId: access.membershipId, endedAt: null },
      include: { record: { select: { branchId: true, clockInAt: true, membershipId: true } } },
    });
    if (!running) throw new ConflictException({ statusCode: 409, code: 'NOT_ON_BREAK', message: 'Açık bir molanız yok.' });
    const row = await tx.attendanceBreak.update({
      where: { id: running.id },
      data: { endedAt: endAfter(running.startedAt, now) },
      include: BREAK_VIEW_INCLUDE,
    });
    await this.policy.notifyIfExceeded(tx, access.accountId, { ...running, endedAt: row.endedAt }, now);
    const ctx = await this.policy.contextOf(tx, running.record);
    return { ...breakView(row, now), allowance: ctx ? await this.policy.usage(tx, ctx, now) : null };
  }

  /**
   * Süren molanın türünü seçer ya da değiştirir. Mola QR'ı molayı hemen
   * başlatır, türü (ücretli/ücretsiz) sonra sorar; seçim başlangıçtan
   * sonraki birkaç dakika içinde yapılabilir.
   */
  async setType(access: Access, breakTypeId: string | null) {
    return this.db.run(access, async (tx) => {
      const running = await tx.attendanceBreak.findFirst({
        where: { membershipId: access.membershipId, endedAt: null },
        include: { record: { select: { branch: { select: { businessId: true } } } } },
      });
      if (!running) throw new ConflictException({ statusCode: 409, code: 'NOT_ON_BREAK', message: 'Açık bir molanız yok.' });
      if (Date.now() - running.startedAt.getTime() > BREAK_TYPE_CHOICE_MS) {
        throw new ConflictException('Mola türü, mola başladıktan sonraki 5 dakika içinde seçilebilir. Düzeltme için yöneticinize haber verin.');
      }
      const type = breakTypeId ? await this.usableType(tx, breakTypeId, running.record.branch.businessId) : null;
      const row = await tx.attendanceBreak.update({
        where: { id: running.id },
        data: { breakTypeId: type?.id ?? null, paid: type?.paid ?? false, limitMinutes: type?.maxMinutes ?? DEFAULT_BREAK_LIMIT_MINUTES },
        include: BREAK_VIEW_INCLUDE,
      });
      return breakView(row);
    });
  }

  private async usableType(tx: Tx, id: string, businessId: string) {
    const type = await tx.breakType.findUnique({ where: { id } });
    if (!type || type.archivedAt) throw new BadRequestException('Mola türü bulunamadı.');
    if (type.businessId !== businessId) throw new BadRequestException('Bu mola türü bu şubede kullanılamaz.');
    return type;
  }

  // ---------------------------------------------------------------------------
  // Yönetici
  // ---------------------------------------------------------------------------

  /**
   * Molalar ve kişi başına özet. Varsayılan: son 24 saat. `opts.branchIds`
   * verilirse yalnız bu şubeler sayılır (yetki süzgecine ek olarak).
   */
  async list(access: Access, q: BreakQueryDto, opts: { branchIds?: string[] } = {}) {
    const now = new Date();
    const range = parseRange(q.from, q.to, { from: new Date(now.getTime() - DAY), to: new Date(now.getTime() + 60_000) }, MAX_RANGE_DAYS);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind === 'none') return { rows: [], people: [] };
      const recordWhere = {
        AND: [
          vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!,
          q.branchId ? { branchId: q.branchId } : {},
          opts.branchIds ? { branchId: { in: opts.branchIds } } : {},
        ],
      };
      const rows = await tx.attendanceBreak.findMany({
        where: {
          startedAt: { gte: range.from, lt: range.to },
          ...(q.membershipId ? { membershipId: q.membershipId } : {}),
          record: recordWhere,
        },
        include: {
          ...BREAK_VIEW_INCLUDE,
          membership: { select: { user: { select: { fullName: true } } } },
          record: { select: { branchId: true, branch: { select: { name: true } } } },
        },
        orderBy: { startedAt: 'desc' },
        take: 2000,
      });
      const views = rows.map((r) => ({
        ...breakView(r, now),
        personName: r.membership.user.fullName,
        branchId: r.record.branchId,
        branchName: r.record.branch.name,
      }));
      const people = new Map<
        string,
        { membershipId: string; personName: string; count: number; minutes: number; unpaidMinutes: number; longCount: number; onBreak: boolean }
      >();
      for (const v of views) {
        let p = people.get(v.membershipId);
        if (!p) {
          p = { membershipId: v.membershipId, personName: v.personName, count: 0, minutes: 0, unpaidMinutes: 0, longCount: 0, onBreak: false };
          people.set(v.membershipId, p);
        }
        p.count += 1;
        p.minutes += v.minutes;
        if (!v.paid) p.unpaidMinutes += v.minutes;
        if (v.long) p.longCount += 1;
        if (v.open) p.onBreak = true;
      }
      return {
        rows: views,
        people: [...people.values()].sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
      };
    });
  }

  /** Yönetici bir girişe sonradan mola ekler (örneğin basılmayan yemek molası). */
  async create(access: Access, recordId: string, dto: CreateBreakDto) {
    return this.db.run(access, async (tx) => {
      const record = await this.loadRecordForManage(tx, access, recordId);
      const type = dto.breakTypeId ? await this.usableType(tx, dto.breakTypeId, record.branch.businessId) : null;
      const startedAt = new Date(dto.startedAt);
      const endedAt = new Date(dto.endedAt);
      this.assertFits(record, startedAt, endedAt);
      await this.assertNoOverlap(tx, record.id, startedAt, endedAt);
      const row = await tx.attendanceBreak.create({
        data: {
          accountId: access.accountId,
          attendanceRecordId: record.id,
          membershipId: record.membershipId,
          breakTypeId: type?.id ?? null,
          startedAt,
          endedAt,
          paid: type?.paid ?? false,
          limitMinutes: type?.maxMinutes ?? DEFAULT_BREAK_LIMIT_MINUTES,
          source: 'MANAGER',
          editedById: access.userId,
        },
        include: BREAK_VIEW_INCLUDE,
      });
      await audit(tx, access, {
        action: 'attendance_break.created',
        entityType: 'AttendanceBreak',
        entityId: row.id,
        meta: { membershipId: record.membershipId, startedAt, endedAt },
      });
      return breakView(row);
    });
  }

  async update(access: Access, id: string, dto: UpdateBreakDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.attendanceBreak.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Mola bulunamadı.');
      const record = await this.loadRecordForManage(tx, access, current.attendanceRecordId);
      const startedAt = dto.startedAt ? new Date(dto.startedAt) : current.startedAt;
      const endedAt = dto.endedAt === undefined ? current.endedAt : dto.endedAt === null ? null : new Date(dto.endedAt);
      if (endedAt === null && record.clockOutAt) throw new BadRequestException('Çıkış yapılmış bir girişte mola açık kalamaz.');
      this.assertFits(record, startedAt, endedAt);
      await this.assertNoOverlap(tx, record.id, startedAt, endedAt, id);
      try {
        const row = await tx.attendanceBreak.update({
          where: { id },
          data: { startedAt, endedAt, editedById: access.userId },
          include: BREAK_VIEW_INCLUDE,
        });
        await audit(tx, access, {
          action: 'attendance_break.updated',
          entityType: 'AttendanceBreak',
          entityId: id,
          meta: {
            membershipId: current.membershipId,
            before: { startedAt: current.startedAt, endedAt: current.endedAt },
            after: { startedAt, endedAt },
          },
        });
        return breakView(row);
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException('Bu kişinin açık bir molası zaten var.');
        throw e;
      }
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.attendanceBreak.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Mola bulunamadı.');
      await this.loadRecordForManage(tx, access, current.attendanceRecordId);
      await tx.attendanceBreak.delete({ where: { id } });
      await audit(tx, access, {
        action: 'attendance_break.deleted',
        entityType: 'AttendanceBreak',
        entityId: id,
        meta: { membershipId: current.membershipId, startedAt: current.startedAt, endedAt: current.endedAt },
      });
      return { deleted: true };
    });
  }

  /** Giriş kaydını getirir; yönetme yetkisini ve "kendi kaydı değil" kuralını denetler. */
  private async loadRecordForManage(tx: Tx, access: Access, recordId: string) {
    const record = await tx.attendanceRecord.findUnique({ where: { id: recordId }, include: { branch: true } });
    if (!record) throw new NotFoundException('Kayıt bulunamadı.');
    assertCoversBranch(access, 'ATTENDANCE_MANAGE', record.branch, tmsg('Bu şubenin giriş-çıkış kayıtlarını yönetme yetkiniz yok.'));
    if (record.membershipId === access.membershipId && !access.isOwner) {
      throw new ForbiddenException('Kendi molalarınızı değiştiremezsiniz.');
    }
    return record;
  }

  private assertFits(record: { clockInAt: Date; clockOutAt: Date | null }, startedAt: Date, endedAt: Date | null) {
    const limit = Date.now() + FUTURE_SLACK_MS;
    if (startedAt.getTime() > limit || (endedAt && endedAt.getTime() > limit)) {
      throw new BadRequestException('İleri bir saat girilemez.');
    }
    if (startedAt < record.clockInAt) throw new BadRequestException('Mola girişten önce başlayamaz.');
    if (endedAt) {
      if (endedAt <= startedAt) throw new BadRequestException('Mola bitişi başlangıçtan sonra olmalı.');
      if (record.clockOutAt && endedAt > record.clockOutAt) throw new BadRequestException('Mola çıkıştan sonra bitemez.');
      if (endedAt.getTime() - startedAt.getTime() > MAX_BREAK_MINUTES * 60_000) {
        throw new BadRequestException(tmsg('Bir mola en fazla {saat} saat olabilir.', { saat: MAX_BREAK_MINUTES / 60 }));
      }
    } else if (record.clockOutAt && startedAt >= record.clockOutAt) {
      throw new BadRequestException('Mola çıkıştan sonra başlayamaz.');
    }
  }

  private async assertNoOverlap(tx: Tx, recordId: string, startedAt: Date, endedAt: Date | null, exceptId?: string) {
    const overlap = await tx.attendanceBreak.findFirst({
      where: {
        attendanceRecordId: recordId,
        ...(exceptId ? { id: { not: exceptId } } : {}),
        ...(endedAt ? { startedAt: { lt: endedAt } } : {}),
        OR: [{ endedAt: null }, { endedAt: { gt: startedAt } }],
      },
    });
    if (overlap) throw new ConflictException('Bu saatlerde başka bir mola var.');
  }

  // ---------------------------------------------------------------------------
  // Mola türleri
  // ---------------------------------------------------------------------------

  async listTypes(access: Access, q: BreakTypeQueryDto) {
    // Türler gizli değil: mesai görebilen herkes çalıştığı işletmelerinkini görür.
    const visible = access.visibleBusinessIds('ATTENDANCE_VIEW');
    if (!visible) return [];
    if (q.businessId && visible !== 'ALL' && !visible.includes(q.businessId)) return [];
    return this.db.run(access, async (tx) => {
      const rows = await tx.breakType.findMany({
        where: {
          archivedAt: null,
          ...(q.businessId ? { businessId: q.businessId } : visible === 'ALL' ? {} : { businessId: { in: visible } }),
        },
        orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }],
      });
      return rows.map(breakTypeView);
    });
  }

  async createType(access: Access, dto: CreateBreakTypeDto) {
    this.assertTypeManager(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      const active = await tx.breakType.findMany({ where: { businessId: dto.businessId, archivedAt: null }, select: { name: true } });
      if (active.length >= MAX_BREAK_TYPES) throw new BadRequestException(tmsg('Bir işletmede en fazla {adet} mola türü olabilir.', { adet: MAX_BREAK_TYPES }));
      this.assertNameFree(active, dto.name);
      const row = await tx.breakType.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          name: dto.name,
          paid: dto.paid,
          maxMinutes: dto.maxMinutes ?? null,
        },
      });
      await audit(tx, access, {
        action: 'break_type.created',
        entityType: 'BreakType',
        entityId: row.id,
        meta: { name: row.name, paid: row.paid, maxMinutes: row.maxMinutes },
      });
      return breakTypeView(row);
    });
  }

  async updateType(access: Access, id: string, dto: UpdateBreakTypeDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.breakType.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Mola türü bulunamadı.');
      this.assertTypeManager(access, current.businessId);
      if (dto.name !== undefined && dto.name.toLocaleLowerCase('tr') !== current.name.toLocaleLowerCase('tr')) {
        const others = await tx.breakType.findMany({
          where: { businessId: current.businessId, archivedAt: null, id: { not: id } },
          select: { name: true },
        });
        this.assertNameFree(others, dto.name);
      }
      const row = await tx.breakType.update({
        where: { id },
        data: {
          name: dto.name,
          paid: dto.paid,
          maxMinutes: dto.maxMinutes === undefined ? undefined : dto.maxMinutes,
        },
      });
      await audit(tx, access, {
        action: 'break_type.updated',
        entityType: 'BreakType',
        entityId: id,
        meta: {
          before: { name: current.name, paid: current.paid, maxMinutes: current.maxMinutes },
          after: { name: row.name, paid: row.paid, maxMinutes: row.maxMinutes },
        },
      });
      return breakTypeView(row);
    });
  }

  /** Tür silinmez, kaldırılır: geçmiş molalar adını korur. */
  async archiveType(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.breakType.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Mola türü bulunamadı.');
      this.assertTypeManager(access, current.businessId);
      await tx.breakType.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'break_type.archived', entityType: 'BreakType', entityId: id, meta: { name: current.name } });
      return { archived: true };
    });
  }

  private assertTypeManager(access: Access, businessId: string) {
    if (!access.coversBusiness('BUSINESS_UPDATE', businessId)) {
      throw new ForbiddenException('Bu işletmenin mola türlerini düzenleme yetkiniz yok.');
    }
  }

  private assertNameFree(rows: { name: string }[], name: string) {
    const key = name.toLocaleLowerCase('tr');
    if (rows.some((r) => r.name.toLocaleLowerCase('tr') === key)) {
      throw new ConflictException('Bu adla bir mola türü zaten var.');
    }
  }
}

/** Bitiş başlangıçtan en az bir saniye sonra olur (veritabanı kuralı). */
function endAfter(startedAt: Date, at: Date): Date {
  return at.getTime() > startedAt.getTime() ? at : new Date(startedAt.getTime() + 1000);
}

export { endAfter };
