import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type PosReservation, Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { addDays, localClock, zonedInstant } from '../../common/clock';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';
import { phoneRefHash } from '../../sales/customer-ref';
import { actorName } from '../../stock/stock-common';
import { connectionId } from '../delivery/drivers';
import { PosEventsService } from '../events.service';
import type { StaffCtx } from '../pos-auth.service';
import { PosTicketsService } from '../tickets.service';
import { canChange, DEFAULT_DURATION_MIN, guestPhone, HOLDS, SEATABLE, seatOperation } from './reservations';
import type { BlockGuestDto, ReservationListDto, ReservationStatusDto, SaveReservationDto, SeatReservationDto, UpdateReservationDto } from './reservations.dto';

/** İşlemi yapan: terminaldeki personel ya da paneldeki yönetici. */
export interface Actor { accountId: string; businessId: string; branchId: string; timezone: string; userId: string; staffName: string }

const DAY_MS = 86_400_000;
const MAX_DAYS = 62, MAX_ROWS = 1000;
/** Kişisel veri bu süreden sonra silinir; sayılar kalır. */
const KEEP_MS = 365 * DAY_MS;
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const missing = () => new NotFoundException('Rezervasyon bulunamadı.');

@Injectable()
export class ReservationsService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService, private readonly tickets: PosTicketsService) {}

  panel(access: Access, at: { branchId: string } | { reservationId: string }): Promise<Actor> {
    return this.db.run(access, async (tx) => {
      const branchId = 'branchId' in at ? at.branchId : (await tx.posReservation.findUnique({ where: { id: at.reservationId }, select: { branchId: true } }))?.branchId;
      if (!branchId) throw missing();
      const b = await coveredBranch(tx, access, branchId, ['POS_MANAGE']);
      return { accountId: access.accountId, businessId: b.businessId, branchId, timezone: b.tz, userId: access.userId, staffName: await actorName(tx, access) };
    });
  }

  list(ctx: Actor, q: ReservationListDto) {
    const today = localClock(new Date(), ctx.timezone).day;
    const from = q.from ?? q.to ?? today, to = q.to ?? from;
    if ([from, to].some((d) => Number.isNaN(Date.parse(d)))) throw new BadRequestException(tmsg('Tarih geçersiz.'));
    const start = zonedInstant(from, 0, ctx.timezone), end = zonedInstant(addDays(to, 1), 0, ctx.timezone);
    if (!(end > start) || end.getTime() - start.getTime() > (MAX_DAYS + 1) * DAY_MS) throw new BadRequestException(tmsg('En çok {n} günlük rezervasyon listelenir.', { n: MAX_DAYS }));
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const rows = await tx.posReservation.findMany({ where: { branchId: ctx.branchId, startsAt: { gte: start, lt: end } }, orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }], take: MAX_ROWS });
      const views = await this.views(tx, ctx, rows);
      const count = (s: string) => rows.filter((r) => r.status === s).length;
      const expected = rows.filter((r) => HOLDS.includes(r.status));
      return { from, to, timezone: ctx.timezone, reservations: views,
        summary: { requested: count('REQUESTED'), booked: count('BOOKED'), waiting: count('WAITING'), seated: count('SEATED'), cancelled: count('CANCELLED'), noShow: count('NO_SHOW'), expectedGuests: expected.reduce((s, r) => s + r.partySize, 0) } };
    });
  }

  private async views(tx: Tx, ctx: Actor, rows: PosReservation[]) {
    const hashes = [...new Set(rows.flatMap((r) => r.phoneHash ?? []))];
    const [past, blocked, tables, tickets] = await Promise.all([
      hashes.length ? tx.posReservation.groupBy({ by: ['phoneHash', 'status'], where: { businessId: ctx.businessId, phoneHash: { in: hashes }, status: { in: ['SEATED', 'NO_SHOW', 'CANCELLED'] } }, _count: true }) : [],
      hashes.length ? tx.posBlockedGuest.findMany({ where: { businessId: ctx.businessId, phoneHash: { in: hashes } } }) : [],
      tx.posTable.findMany({ where: { branchId: ctx.branchId, id: { in: [...new Set(rows.flatMap((r) => r.tableIds))] } }, select: { id: true, name: true, seats: true } }),
      tx.posTicket.findMany({ where: { branchId: ctx.branchId, id: { in: rows.flatMap((r) => r.ticketId ?? []) } }, select: { id: true, number: true, status: true } }),
    ]);
    const times = (r: PosReservation, status: string) => past.find((p) => p.phoneHash === r.phoneHash && p.status === status)?._count ?? 0;
    return rows.map((r) => {
      const at = r.tableIds.flatMap((id) => tables.find((t) => t.id === id) ?? []);
      const block = blocked.find((b) => b.phoneHash === r.phoneHash);
      return {
        id: r.id, version: r.version, status: r.status, startsAt: r.startsAt, endsAt: new Date(r.startsAt.getTime() + r.durationMin * 60_000), durationMin: r.durationMin,
        partySize: r.partySize, guestName: r.guestName, phone: r.phoneCipher ? openConnectionSecret<string>(connectionId(ctx, r.id), r.phoneCipher) : null, note: r.note,
        tables: at.map(({ id, name }) => ({ id, name })), quotedMinutes: r.quotedMinutes, reason: r.reason, seatedAt: r.seatedAt,
        ticket: tickets.find((t) => t.id === r.ticketId) ?? null,
        /** Masaların sandalyesi kişi sayısına yetmiyor. */
        shortOfSeats: at.length > 0 && at.reduce((s, t) => s + t.seats, 0) < r.partySize,
        /** Bu telefonun işletmedeki geçmişi (bu kayıt dahil). */
        guest: r.phoneHash ? { visits: times(r, 'SEATED'), noShows: times(r, 'NO_SHOW'), cancelled: times(r, 'CANCELLED'), blocked: block ? { reason: block.reason } : null } : null,
        createdByName: r.createdByName, createdAt: r.createdAt, updatedByName: r.updatedByName,
      };
    });
  }

  private async view(tx: Tx, ctx: Actor, row: PosReservation) {
    return (await this.views(tx, ctx, [row]))[0];
  }

  /** Şubenin rezervasyon yazımları sırayla işler; aynı masa iki kez verilmez. */
  private lock(tx: Tx, branchId: string) {
    return tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-rezervasyon:${branchId}`}, 0))`);
  }

  private async load(tx: Tx, ctx: Actor, id: string, version?: number) {
    const row = await tx.posReservation.findUnique({ where: { id } });
    if (!row || row.branchId !== ctx.branchId) throw missing();
    if (version !== undefined && row.version !== version) throw conflict('POS_RESERVATION_CHANGED', tmsg('Rezervasyon bu arada değişti. Listeyi yenileyin.'));
    return row;
  }

  /** Formun denetlenmiş hâli. */
  private async read(tx: Tx, ctx: Actor, id: string, status: string, dto: SaveReservationDto, old?: PosReservation) {
    const waiting = status === 'WAITING';
    if (!dto.startsAt && !waiting) throw new BadRequestException(tmsg('Rezervasyonun gününü ve saatini girin.'));
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : (old?.startsAt ?? new Date());
    if (!(Math.abs(startsAt.getTime() - Date.now()) < 2 * KEEP_MS)) throw new BadRequestException(tmsg('Rezervasyonun gününü ve saatini girin.'));
    const durationMin = dto.durationMin ?? old?.durationMin ?? DEFAULT_DURATION_MIN;
    const tableIds = dto.tableIds ?? old?.tableIds ?? [];
    if (tableIds.length) {
      const fresh = tableIds.filter((t) => !old?.tableIds.includes(t));
      if (await tx.posTable.count({ where: { id: { in: fresh }, branchId: ctx.branchId, archivedAt: null, area: { archivedAt: null } } }) !== fresh.length) throw new BadRequestException(tmsg('Masa bulunamadı.'));
    }
    if (HOLDS.includes(status) && !dto.allowOverlap) await this.checkOverlap(tx, ctx, id, startsAt, durationMin, tableIds);
    // Telefon alanı hiç gönderilmediyse eskisi kalır; boş ya da null gönderildiyse silinir.
    const phone = dto.phone === undefined ? undefined : guestPhone(dto.phone);
    const phoneHash = phone === undefined ? (old?.phoneHash ?? null) : phone ? phoneRefHash(phone) : null;
    if (phoneHash && phoneHash !== old?.phoneHash && !dto.allowBlocked) {
      const block = await tx.posBlockedGuest.findUnique({ where: { businessId_phoneHash: { businessId: ctx.businessId, phoneHash } } });
      if (block) throw conflict('POS_GUEST_BLOCKED', tmsg('Bu misafir kara listede: {reason}', { reason: block.reason }), { reason: block.reason });
    }
    return {
      startsAt, durationMin, tableIds, partySize: dto.partySize, guestName: dto.guestName, note: dto.note === undefined ? (old?.note ?? null) : dto.note || null,
      quotedMinutes: dto.quotedMinutes === undefined ? (old?.quotedMinutes ?? null) : dto.quotedMinutes,
      phoneHash, ...(phone === undefined ? {} : { phoneCipher: phone ? sealConnectionSecret(connectionId(ctx, id), phone) : null }),
    };
  }

  private async checkOverlap(tx: Tx, ctx: Actor, id: string, startsAt: Date, durationMin: number, tableIds: string[]) {
    if (!tableIds.length) return;
    const end = startsAt.getTime() + durationMin * 60_000;
    const near = await tx.posReservation.findMany({ where: { branchId: ctx.branchId, id: { not: id }, status: { in: HOLDS }, tableIds: { hasSome: tableIds }, startsAt: { gt: new Date(startsAt.getTime() - DAY_MS), lt: new Date(end) } }, orderBy: { startsAt: 'asc' } });
    const clash = near.find((r) => r.startsAt.getTime() + r.durationMin * 60_000 > startsAt.getTime());
    if (clash) throw conflict('POS_RESERVATION_OVERLAP', tmsg('Bu masa o saatte {name} adına ayrılmış.', { name: clash.guestName }), { reservationId: clash.id, startsAt: clash.startsAt });
  }

  private announce(ctx: Actor) {
    this.events.publish(ctx.branchId, { type: 'floor' });
  }

  async create(ctx: Actor, dto: SaveReservationDto) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await this.lock(tx, ctx.branchId);
      await tx.posReservation.updateMany({ where: { branchId: ctx.branchId, startsAt: { lt: new Date(Date.now() - KEEP_MS) }, OR: [{ guestName: { not: '' } }, { phoneHash: { not: null } }, { note: { not: null } }] },
        data: { guestName: '', phoneHash: null, phoneCipher: null, note: null } });
      const id = randomUUID(), status = dto.status ?? 'BOOKED';
      const row = await tx.posReservation.create({ data: { id, accountId: ctx.accountId, businessId: ctx.businessId, branchId: ctx.branchId, status, ...(await this.read(tx, ctx, id, status, dto)), createdByName: ctx.staffName, updatedByName: ctx.staffName } });
      await audit(tx, ctx, { action: 'pos.reservation_created', entityType: 'PosReservation', entityId: id, meta: { branchId: ctx.branchId, startsAt: row.startsAt.toISOString(), partySize: row.partySize, status } });
      return this.view(tx, ctx, row);
    });
    this.announce(ctx);
    return res;
  }

  async update(ctx: Actor, id: string, dto: UpdateReservationDto) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await this.lock(tx, ctx.branchId);
      const old = await this.load(tx, ctx, id, dto.version);
      if (!SEATABLE.includes(old.status)) throw conflict('POS_RESERVATION_CLOSED', tmsg('Kapanmış rezervasyon düzenlenmez.'));
      const row = await tx.posReservation.update({ where: { id }, data: { ...(await this.read(tx, ctx, id, old.status, dto, old)), version: { increment: 1 }, updatedByName: ctx.staffName } });
      await audit(tx, ctx, { action: 'pos.reservation_updated', entityType: 'PosReservation', entityId: id, meta: { branchId: ctx.branchId, startsAt: row.startsAt.toISOString(), partySize: row.partySize } });
      return this.view(tx, ctx, row);
    });
    this.announce(ctx);
    return res;
  }

  async status(ctx: Actor, id: string, dto: ReservationStatusDto) {
    const res = await this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await this.lock(tx, ctx.branchId);
      const old = await this.load(tx, ctx, id, dto.version);
      if (!canChange(old.status, dto.status)) throw conflict('POS_RESERVATION_STATUS', tmsg('Rezervasyon bu duruma alınamaz.'));
      if (dto.status === 'NO_SHOW' && old.startsAt.getTime() > Date.now()) throw conflict('POS_RESERVATION_EARLY', tmsg('Saati gelmemiş rezervasyon "gelmedi" yapılmaz.'));
      if (old.status === 'SEATED' && old.ticketId) {
        const ticket = await tx.posTicket.findUnique({ where: { id: old.ticketId }, select: { status: true } });
        if (ticket && ticket.status !== 'CANCELLED') throw conflict('POS_RESERVATION_TICKET', tmsg('Masanın adisyonu sürüyor ya da ödendi; oturtma geri alınamaz.'));
      }
      if (dto.status === 'BOOKED' && !HOLDS.includes(old.status)) await this.checkOverlap(tx, ctx, id, old.startsAt, old.durationMin, old.tableIds);
      const row = await tx.posReservation.update({ where: { id }, data: { status: dto.status, reason: dto.reason || null, ticketId: null, seatedAt: null, version: { increment: 1 }, updatedByName: ctx.staffName } });
      await audit(tx, ctx, { action: 'pos.reservation_status', entityType: 'PosReservation', entityId: id, meta: { branchId: ctx.branchId, from: old.status, to: dto.status, reason: dto.reason || null } });
      return this.view(tx, ctx, row);
    });
    this.announce(ctx);
    return res;
  }

  /** Masaya oturtur: adisyonu misafirin adı ve kişi sayısıyla açar, rezervasyona bağlar. */
  async seat(ctx: StaffCtx, id: string, dto: SeatReservationDto) {
    const run = <T>(work: (tx: Tx) => Promise<T>) => this.db.run({ accountId: ctx.accountId }, work);
    const old = await run((tx) => this.load(tx, ctx, id));
    // Yanıtı kaybolan isteğin tekrarı: ilk oturtmanın sonucu döner.
    if (old.status === 'SEATED' && old.ticketId && old.version === dto.version + 1) return run(async (tx) => ({ reservation: await this.view(tx, ctx, old), ticketId: old.ticketId }));
    if (old.version !== dto.version) throw conflict('POS_RESERVATION_CHANGED', tmsg('Rezervasyon bu arada değişti. Listeyi yenileyin.'));
    if (!SEATABLE.includes(old.status)) throw conflict('POS_RESERVATION_CLOSED', tmsg('Kapanmış rezervasyon masaya oturtulmaz.'));
    const tableId = dto.tableId ?? old.tableIds[0];
    if (!tableId) throw new BadRequestException(tmsg('Oturtulacak masayı seçin.'));
    const { ticket } = await this.tickets.open(ctx, { clientOpId: seatOperation(id, old.version), tableId, guestCount: old.partySize, customerName: old.guestName.slice(0, 60) || undefined });
    const res = await run(async (tx) => {
      await this.lock(tx, ctx.branchId);
      const now = await this.load(tx, ctx, id);
      if (now.status === 'SEATED' && now.ticketId === ticket.id) return { reservation: await this.view(tx, ctx, now), ticketId: ticket.id };
      if (now.version !== old.version) throw conflict('POS_RESERVATION_CHANGED', tmsg('Rezervasyon bu arada değişti. Listeyi yenileyin.'));
      const row = await tx.posReservation.update({ where: { id }, data: { status: 'SEATED', ticketId: ticket.id, seatedAt: new Date(), tableIds: old.tableIds.includes(tableId) ? old.tableIds : [tableId], version: { increment: 1 }, updatedByName: ctx.staffName } });
      await audit(tx, ctx, { action: 'pos.reservation_status', entityType: 'PosReservation', entityId: id, meta: { branchId: ctx.branchId, from: old.status, to: 'SEATED', ticketNumber: ticket.number } });
      return { reservation: await this.view(tx, ctx, row), ticketId: ticket.id };
    });
    this.announce(ctx);
    return res;
  }

  // ---- Kara liste ----
  private async guard(tx: Tx, access: Access, businessId: string) {
    if (!(await tx.business.findUnique({ where: { id: businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException(tmsg('Bu işletmenin kara listesini yönetme yetkiniz yok.'));
  }

  private blockScope = (accountId: string, businessId: string) => ({ accountId, branchId: businessId });

  blocked(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.guard(tx, access, businessId);
      const rows = await tx.posBlockedGuest.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: MAX_ROWS });
      return { guests: rows.map((g) => ({ id: g.id, name: g.name, phone: openConnectionSecret<string>(connectionId(this.blockScope(access.accountId, businessId), g.id), g.phoneCipher), reason: g.reason, createdByName: g.createdByName, createdAt: g.createdAt })) };
    });
  }

  async block(access: Access, dto: BlockGuestDto) {
    await this.db.run(access, async (tx) => {
      await this.guard(tx, access, dto.businessId);
      const phone = guestPhone(dto.phone)!, phoneHash = phoneRefHash(phone);
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-kara-liste:${dto.businessId}`}, 0))`);
      const old = await tx.posBlockedGuest.findUnique({ where: { businessId_phoneHash: { businessId: dto.businessId, phoneHash } }, select: { id: true } });
      const id = old?.id ?? randomUUID();
      const data = { name: dto.name, reason: dto.reason, createdByName: await actorName(tx, access) };
      if (old) await tx.posBlockedGuest.update({ where: { id }, data });
      else await tx.posBlockedGuest.create({ data: { id, accountId: access.accountId, businessId: dto.businessId, phoneHash, phoneCipher: sealConnectionSecret(connectionId(this.blockScope(access.accountId, dto.businessId), id), phone), ...data } });
      await audit(tx, access, { action: 'pos.guest_blocked', entityType: 'PosBlockedGuest', entityId: id, meta: { businessId: dto.businessId } });
    });
    return this.blocked(access, dto.businessId);
  }

  async unblock(access: Access, id: string) {
    const businessId = await this.db.run(access, async (tx) => {
      const row = await tx.posBlockedGuest.findUnique({ where: { id }, select: { businessId: true } });
      if (!row) throw new NotFoundException('Kayıt bulunamadı.');
      await this.guard(tx, access, row.businessId);
      await tx.posBlockedGuest.delete({ where: { id } });
      await audit(tx, access, { action: 'pos.guest_unblocked', entityType: 'PosBlockedGuest', entityId: id, meta: { businessId: row.businessId } });
      return row.businessId;
    });
    return this.blocked(access, businessId);
  }
}
