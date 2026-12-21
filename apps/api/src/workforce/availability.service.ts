import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import {
  addDays,
  AvailabilityCheck,
  checkAvailability,
  formatClock,
  hasOverlap,
  parseClock,
  SlotLike,
  slotsForDay,
} from './availability';
import { DAY, parseDay } from './dates';
import { AvailabilityRangeDto, BranchAvailabilityQueryDto, DateSlotDto, ReplaceWeeklyAvailabilityDto } from './dto';
import { activeBranches, expandUnits, loadBranch } from './workplace';

/** Tek seferlik kayıt en fazla bu kadar gün ileriye girilebilir. */
const MAX_AHEAD_DAYS = 366;
/** Kişi başına ileri tarihli tek seferlik kayıt sınırı. */
const MAX_DATED = 200;
/** Yönetici görünümünde en uzun aralık. */
const MAX_VIEW_DAYS = 31;
/** Haftalık satırlarda aynı günün saatleri çakışınca verilen ileti (ISO hafta günü sırasıyla). */
const DAY_OVERLAP = [
  '',
  tmsg('Pazartesi günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Salı günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Çarşamba günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Perşembe günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Cuma günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Cumartesi günündeki saatler birbiriyle çakışıyor.'),
  tmsg('Pazar günündeki saatler birbiriyle çakışıyor.'),
];

type SlotRow = {
  id: string;
  membershipId: string;
  weekday: number | null;
  date: Date | null;
  startMinute: number;
  endMinute: number;
  kind: 'AVAILABLE' | 'UNAVAILABLE';
  note: string | null;
};

export type StoredSlot = SlotLike & { id: string; membershipId: string };

export const toSlot = (r: SlotRow): StoredSlot => ({
  id: r.id,
  membershipId: r.membershipId,
  weekday: r.weekday,
  date: r.date ? r.date.toISOString().slice(0, 10) : null,
  startMinute: r.startMinute,
  endMinute: r.endMinute,
  kind: r.kind,
  note: r.note,
});

export const slotView = (s: StoredSlot) => ({
  id: s.id,
  weekday: s.weekday,
  date: s.date,
  start: formatClock(s.startMinute),
  end: formatClock(s.endMinute),
  kind: s.kind,
  note: s.note ?? null,
});

/**
 * Kişilerin müsaitlik kayıtları: bütün haftalıklar ve verilen günler
 * arasındaki tek seferlikler. Sonuç üyeliğe göre gruplanır.
 */
export async function loadSlots(tx: Tx, membershipIds: string[], fromDay: string, toDay: string): Promise<Map<string, StoredSlot[]>> {
  const out = new Map<string, StoredSlot[]>();
  if (!membershipIds.length) return out;
  const rows = await tx.availabilitySlot.findMany({
    where: {
      membershipId: { in: membershipIds },
      OR: [{ weekday: { not: null } }, { date: { gte: new Date(`${fromDay}T00:00:00.000Z`), lte: new Date(`${toDay}T00:00:00.000Z`) } }],
    },
  });
  for (const r of rows) {
    const list = out.get(r.membershipId) ?? [];
    list.push(toSlot(r));
    out.set(r.membershipId, list);
  }
  return out;
}

/** Bir kişinin bir vardiyaya uygunluğu. */
export async function availabilityFor(
  tx: Tx,
  membershipId: string,
  start: Date,
  end: Date,
  timeZone: string,
  person?: string,
): Promise<AvailabilityCheck> {
  const from = new Date(start.getTime() - DAY).toISOString().slice(0, 10);
  const to = new Date(end.getTime() + DAY).toISOString().slice(0, 10);
  const slots = (await loadSlots(tx, [membershipId], from, to)).get(membershipId) ?? [];
  return checkAvailability(slots, start, end, timeZone, person);
}

/** Uyarı gerektiren sonuç: "uygun değil" ya da "uygun saatlerin dışında". */
export const needsConfirmation = (c: AvailabilityCheck) => c.status === 'UNAVAILABLE' || c.status === 'OUTSIDE';

/**
 * Yönetici, kişinin uygun olmadığını bildirdiği saate vardiya yazarken:
 * onay (`allowUnavailable`) yoksa 409 ve `code: 'AVAILABILITY'`.
 */
export function assertAvailabilityConfirmed(check: AvailabilityCheck, allow: boolean | undefined) {
  if (allow || !needsConfirmation(check)) return;
  throw new ConflictException({
    statusCode: 409,
    code: 'AVAILABILITY',
    message: check.message ?? 'Kişi bu saatlerde uygun olmadığını bildirdi.',
    availability: check,
  });
}

function minutesOf(dto: AvailabilityRangeDto) {
  const start = parseClock(dto.start);
  const end = parseClock(dto.end, { allowEndOfDay: true });
  if (start === null || end === null) throw new BadRequestException('Saat SS:DD biçiminde olmalı.');
  if (end <= start) throw new BadRequestException('Bitiş saati başlangıçtan sonra olmalı (gece yarısına kadar için 24:00).');
  return { startMinute: start, endMinute: end };
}

/** Personel kendi müsaitliğini girer (SHIFT_VIEW); yönetici şubesinin müsaitliğini görür (SHIFT_MANAGE). */
@Injectable()
export class AvailabilityService {
  constructor(private readonly db: PrismaService) {}

  private todayUtc(now = new Date()) {
    // Saat dilimi farkı yüzünden dünü de kabul ederiz.
    return new Date(now.getTime() - DAY).toISOString().slice(0, 10);
  }

  async mine(access: Access) {
    return this.db.run(access, (tx) => this.mineIn(tx, access));
  }

  private async mineIn(tx: Tx, access: Access) {
    const rows = await tx.availabilitySlot.findMany({
      where: {
        membershipId: access.membershipId,
        OR: [{ weekday: { not: null } }, { date: { gte: new Date(`${this.todayUtc()}T00:00:00.000Z`) } }],
      },
      orderBy: [{ weekday: 'asc' }, { date: 'asc' }, { startMinute: 'asc' }],
    });
    const slots = rows.map(toSlot);
    return {
      weekly: slots.filter((s) => s.weekday !== null).map(slotView),
      dates: slots.filter((s) => s.date !== null).map(slotView),
    };
  }

  /** Haftalık müsaitliği bütünüyle değiştirir. */
  async replaceWeekly(access: Access, dto: ReplaceWeeklyAvailabilityDto) {
    const slots = dto.slots.map((s) => ({ weekday: s.weekday, kind: s.kind, note: s.note || null, ...minutesOf(s) }));
    for (let wd = 1; wd <= 7; wd++) {
      if (hasOverlap(slots.filter((s) => s.weekday === wd))) {
        throw new BadRequestException(DAY_OVERLAP[wd]);
      }
    }
    return this.db.run(access, async (tx) => {
      await tx.availabilitySlot.deleteMany({ where: { membershipId: access.membershipId, weekday: { not: null } } });
      if (slots.length) {
        await tx.availabilitySlot.createMany({
          data: slots.map((s) => ({ accountId: access.accountId, membershipId: access.membershipId, ...s })),
        });
      }
      return this.mineIn(tx, access);
    });
  }

  /** Tek seferlik kayıt ekler (ör. "20 Aralık tüm gün uygun değilim"). */
  async addDate(access: Access, dto: DateSlotDto) {
    const date = parseDay(dto.date);
    if (!date) throw new BadRequestException('Tarih geçersiz.');
    if (dto.date < this.todayUtc()) throw new BadRequestException('Geçmiş bir tarih için müsaitlik girilemez.');
    if (dto.date > addDays(new Date().toISOString().slice(0, 10), MAX_AHEAD_DAYS)) {
      throw new BadRequestException('En fazla bir yıl sonrası için girilebilir.');
    }
    const range = minutesOf(dto);
    return this.db.run(access, async (tx) => {
      const sameDay = await tx.availabilitySlot.findMany({ where: { membershipId: access.membershipId, date } });
      if (hasOverlap([...sameDay, range])) throw new ConflictException('Bu tarihte bu saatlerle çakışan bir kaydınız var.');
      const future = await tx.availabilitySlot.count({
        where: { membershipId: access.membershipId, date: { gte: new Date(`${this.todayUtc()}T00:00:00.000Z`) } },
      });
      if (future >= MAX_DATED) throw new BadRequestException(tmsg('En fazla {adet} tek seferlik kayıt girilebilir.', { adet: MAX_DATED }));
      await tx.availabilitySlot.create({
        data: { accountId: access.accountId, membershipId: access.membershipId, date, kind: dto.kind, note: dto.note || null, ...range },
      });
      return this.mineIn(tx, access);
    });
  }

  async removeMine(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.availabilitySlot.findUnique({ where: { id } });
      if (!row || row.membershipId !== access.membershipId) throw new NotFoundException('Kayıt bulunamadı.');
      await tx.availabilitySlot.delete({ where: { id } });
      return this.mineIn(tx, access);
    });
  }

  /**
   * Şubede çalışanların günlük müsaitliği: vardiya planında her kişi ve gün
   * için geçerli kayıtlar (tek seferlik varsa o, yoksa haftalık).
   */
  async branchView(access: Access, q: BranchAvailabilityQueryDto) {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    if (!from || !to || to < from) throw new BadRequestException('Tarih aralığı geçersiz.');
    if ((to.getTime() - from.getTime()) / DAY + 1 > MAX_VIEW_DAYS) {
      throw new BadRequestException(tmsg('Tarih aralığı en fazla {gun} gün olabilir.', { gun: MAX_VIEW_DAYS }));
    }
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, q.branchId, { active: true });
      if (!access.coversBranch('SHIFT_MANAGE', branch)) throw new ForbiddenException('Bu şubenin vardiyasını planlama yetkiniz yok.');
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      const branches = await activeBranches(tx);
      const staff = members
        .filter((m) => expandUnits(m.units, branches).branches.some((b) => b.id === branch.id))
        .sort((a, b) => a.user.fullName.localeCompare(b.user.fullName, 'tr'));
      const slots = await loadSlots(
        tx,
        staff.map((m) => m.id),
        q.from,
        q.to,
      );
      const days: string[] = [];
      for (let d = q.from; d <= q.to; d = addDays(d, 1)) days.push(d);
      return {
        branchId: branch.id,
        from: q.from,
        to: q.to,
        people: staff.map((m) => {
          const mine = slots.get(m.id) ?? [];
          return {
            membershipId: m.id,
            fullName: m.user.fullName,
            hasWeekly: mine.some((s) => s.weekday !== null),
            days: days.map((date) => {
              const d = slotsForDay(mine, date);
              return { date, source: d.source, slots: d.slots.map(slotView) };
            }),
          };
        }),
      };
    });
  }
}
