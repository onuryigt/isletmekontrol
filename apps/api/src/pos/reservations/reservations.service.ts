/**
 * Rezervasyon, bekleme listesi ve oturtma (docs/sozlesme/rezervasyon.md). Kilit sırası `holds.ts` başındadır.
 *
 * İzni olmayana (POS_GUEST_HISTORY) sızdırmama: geçmiş günün iptali de gelmemesi de `CLOSED` görünür,
 * kapanışın saati ve nedeni yazılmaz; engelli misafir uyarısı yalnız izinliye döner; işlem kaydında
 * iptal ile gelmeme, not ile engel aynı adla durur ve ad, telefon, not yazılmaz.
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosCustomer } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit, type AuditAction } from '../../audit/audit';
import { formatHm, localClock, recordedDayShift } from '../../common/clock';
import { assertSaveable } from '../../common/unsaveable-value';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { actorName } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { orderLinks } from '../delivery/customer-card';
import { PosEventsService } from '../events.service';
import type { StaffCtx } from '../pos-auth.service';
import { tableLock } from '../ticket-ops';
import { maskCustomer, PosTicketsService, type SeatedGuest, shortName } from '../tickets.service';
import { eraseGuest, guestBlock, guestByPhone, guestPhone, guestViews, resolveGuest, sealBlock } from './guests';
import { assertTicketsVisible, OWNER_FIELDS, publicTickets } from '../ticket-visibility';
import { assertFree, branchTables, type BranchScope, holdsIn, liveTickets, type LiveTicket, satTables, seatedTables, suggestTables } from './holds';
import { requestUrl } from './online-links';
import { PreorderService, preorderView } from './preorder';
import { canReview, reviewOf } from './review';
import type { CloseReservationDto, ConfirmReservationDto, CreateReservationDto, GuestCardDto, SeatReservationDto, SlotDto, SuggestDto, UpdateReservationDto } from './reservations.dto';
import { reservationResults } from './results';
import { businessDayOf, dayRange, DEFAULT_DURATION, LATE_AFTER, MAX_DURATION, MINUTE, minutesBetween, OCCUPIED_WARNING, plus, startOf } from './time';
import { usualStay, waitingPlan } from './waiting-plan';

export interface Desk extends BranchScope {
  /** İnternet sayfasındaki misafirin hesabı yoktur. */
  userId: string | null;
  name: string;
  /** POS_GUEST_HISTORY: gelmeme geçmişi ve engel. */
  history: boolean;
  /** İsteği misafir internet sayfasından kendisi bıraktı. */
  online?: boolean;
}

const INCLUDE = { tables: { orderBy: { sortOrder: 'asc' as const }, select: { tableId: true, table: { select: { id: true, name: true, seats: true, archivedAt: true, area: { select: { archivedAt: true } } } } } }, customer: true } satisfies Prisma.PosReservationInclude;
type Row = Prisma.PosReservationGetPayload<{ include: typeof INCLUDE }>;
/** SEATED satırının adisyona göre durumu: açık SEATED, ödenmiş COMPLETED, iptal TICKET_CANCELLED. */
/** İşaret gelmeden önce sıraya yazılan kayıtta yalnız durum bilinir. */
export const waited = (r: { queued: boolean; status: string }) => r.queued || r.status === 'WAITING';
type Status = 'PENDING' | 'WAITING' | 'CONFIRMED' | 'SEATED' | 'COMPLETED' | 'TICKET_CANCELLED' | 'CANCELLED' | 'REJECTED' | 'NO_SHOW';

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const stateError = () => conflict('RESERVATION_STATE', tmsg('Rezervasyonun durumu bu işleme uygun değil. Listeyi yenileyin.'));
const pastError = () => bad('RESERVATION_PAST', tmsg('Rezervasyonun saati geçmiş.'));
const LIST_LIMIT = 1000;
/** Masaların oturma süresi bu kadar günden okunur. */
const STAY_DAYS = 28;

function statusOf(r: { status: string }, ticket: LiveTicket | undefined): Status {
  if (r.status !== 'SEATED') return r.status as Status;
  return ticket?.status === 'OPEN' ? 'SEATED' : ticket?.status === 'CANCELLED' ? 'TICKET_CANCELLED' : 'COMPLETED';
}
const removed = (t: Row['tables'][number]['table']) => !!(t.archivedAt || t.area.archivedAt);
/** Oturan misafirin süresi oturduğu andan sayılır. */
const durationOf = (r: Row) => minutesBetween(r.seatedAt ?? r.startsAt, r.endsAt);

@Injectable()
export class ReservationsService {
  constructor(private readonly db: PrismaService, private readonly tickets: PosTicketsService, private readonly events: PosEventsService, private readonly preorders: PreorderService) {}

  // --- kim, hangi şube ---
  private async panelDesk(tx: Tx, access: Access, branchId: string, permission: 'POS_RESERVATION' | 'POS_MANAGE' = 'POS_RESERVATION'): Promise<Desk> {
    const b = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null, business: { archivedAt: null } }, include: { business: { select: { timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } } } });
    if (!b) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(permission, b)) throw new ForbiddenException({ statusCode: 403, code: 'RESERVATION_NOT_ALLOWED', message: tmsg('Bu şubenin rezervasyonlarını yönetme yetkiniz yok.') });
    return { accountId: access.accountId, branchId: b.id, businessId: b.businessId, timezone: b.timezone ?? b.business.timezone ?? 'Europe/Istanbul', dayShift: recordedDayShift(b.dayCutoffHour, b.salesTarget),
      userId: access.userId, name: await actorName(tx, access), history: access.coversBranch('POS_GUEST_HISTORY', b) };
  }
  private terminalDesk(c: StaffCtx): Desk {
    const b = { id: c.branchId, businessId: c.businessId };
    if (!c.access.coversBranch('POS_RESERVATION', b)) throw new ForbiddenException({ statusCode: 403, code: 'RESERVATION_NOT_ALLOWED', message: tmsg('Bu şubenin rezervasyonlarını yönetme yetkiniz yok.') });
    return { accountId: c.accountId, branchId: c.branchId, businessId: c.businessId, timezone: c.timezone, dayShift: c.dayShift ?? 0, userId: c.userId, name: c.staffName, history: c.access.coversBranch('POS_GUEST_HISTORY', b) };
  }
  /** Değişiklik masa planına da yansır; olay yalnız "planı yenile" der, rezervasyon bilgisi taşımaz. */
  async panel<T>(access: Access, branchId: string, fn: (tx: Tx, s: Desk) => Promise<T>, opts: { write?: boolean; permission?: 'POS_MANAGE' } = {}): Promise<T> {
    const r = await this.db.run(access, async (tx) => fn(tx, await this.panelDesk(tx, access, branchId, opts.permission)), { timeoutMs: 20_000 });
    if (opts.write) this.events.publish(branchId, { type: 'floor' });
    return r;
  }
  async terminal<T>(ctx: StaffCtx, fn: (tx: Tx, s: Desk) => Promise<T>, write = false): Promise<T> {
    const s = this.terminalDesk(ctx);
    const r = await this.db.run({ accountId: ctx.accountId }, (tx) => fn(tx, s), { timeoutMs: 20_000 });
    if (write) this.events.publish(ctx.branchId, { type: 'floor' });
    return r;
  }

  // --- okuma ---
  private async views(tx: Tx, s: Desk, rows: Row[], now = new Date()) {
    const tickets = await liveTickets(tx, s.accountId, rows.flatMap((r) => (r.status === 'SEATED' && r.ticketId ? [r.ticketId] : [])));
    const cards = new Map(rows.flatMap((r) => (r.customer ? [[r.customer.id, r.customer] as const] : [])));
    const guests = await guestViews(tx, s, [...cards.values()], s.history);
    const soon = plus(now, OCCUPIED_WARNING);
    const due = rows.filter((r) => r.status === 'CONFIRMED' && r.startsAt <= soon && r.endsAt > now).flatMap((r) => r.tables.map((t) => t.tableId));
    const busy = new Set(due.length ? (await tx.posTicket.findMany({ where: { tableId: { in: due }, status: 'OPEN' }, select: { tableId: true } })).map((t) => t.tableId!) : []);
    const today = businessDayOf(now, s.timezone, s.dayShift);
    return rows.map((r) => {
      const ticket = r.ticketId ? tickets.get(r.ticketId) : undefined;
      const status = statusOf(r, ticket);
      const veiled = !s.history && (status === 'CANCELLED' || status === 'NO_SHOW') && businessDayOf(r.startsAt, s.timezone, s.dayShift) < today;
      const assigned = r.tables.map((t) => t.table);
      const held = status === 'SEATED' ? seatedTables(assigned.map((t) => t.id), ticket) : null;
      const moved = held && held.some((id) => !assigned.some((t) => t.id === id));
      const start = localClock(r.startsAt, s.timezone);
      return {
        id: r.id, version: r.version, status: veiled ? ('CLOSED' as const) : status, name: r.name, partySize: r.partySize, note: r.note,
        day: start.day, time: formatHm(start.minute), startsAt: r.startsAt, endsAt: r.endsAt, durationMinutes: durationOf(r),
        tables: moved ? [{ id: ticket!.tableId!, name: ticket!.tableName ?? '' }] : assigned.map(({ id, name }) => ({ id, name })),
        /** Ayrılan masalardan biri arşivlendi; başka masa verilmeli. */
        tableRemoved: status === 'CONFIRMED' && assigned.some(removed),
        /** Masaların toplam sandalyesi kişi sayısına yetmiyor. */
        seatsShort: !moved && assigned.length > 0 && assigned.reduce((n, t) => n + t.seats, 0) < r.partySize,
        late: status === 'CONFIRMED' && now >= plus(r.startsAt, LATE_AFTER),
        /** Saati yaklaştı ya da geldi ama masasında hâlâ açık adisyon var. */
        tableBusy: status === 'CONFIRMED' && r.startsAt <= soon && r.endsAt > now && r.tables.some((t) => busy.has(t.tableId)),
        /** Misafir internet sayfasından kendisi istedi. */
        online: r.online,
        review: reviewOf(r),
        /** Misafirin önceden seçtikleri; oturduktan sonra `missing` eklenemeyenlerin adlarıdır. */
        preorder: veiled ? null : preorderView(r),
        /** Misafire verilecek yorum bağlantısı; ziyaret yoksa, yorum yazıldıysa ya da süresi geçtiyse boş. */
        reviewUrl: (status === 'SEATED' || status === 'COMPLETED') && canReview(r, now) ? requestUrl(s.accountId, r.id) : null,
        queued: waited(r),
        /** İnternetten isteyenin ve bekleme listesindeki misafirin kendi sayfası (durum, sıra, iptal). Telefonla alınan kayıtta ziyaretten önce açılmadığı için boş. */
        guestUrl: (r.online || waited(r)) && !veiled ? requestUrl(s.accountId, r.id) : null,
        ticket: ticket ? { id: ticket.id, number: ticket.number, status: ticket.status } : null,
        guest: r.customerId ? guests.get(r.customerId)! : null,
        seatedAt: r.seatedAt, createdAt: r.createdAt, createdByName: r.createdByName, updatedByName: veiled ? null : r.updatedByName,
        closedAt: veiled ? null : r.closedAt, closedByName: veiled ? null : r.closedByName, closeReason: veiled ? null : r.closeReason,
      };
    });
  }
  private async one(tx: Tx, s: Desk, id: string) {
    return (await this.views(tx, s, [await tx.posReservation.findUniqueOrThrow({ where: { id }, include: INCLUDE })]))[0];
  }
  async get(tx: Tx, s: Desk, id: string) {
    if (!(await tx.posReservation.count({ where: { id, branchId: s.branchId } }))) throw this.missing();
    return this.one(tx, s, id);
  }
  private missing() { return new NotFoundException({ statusCode: 404, code: 'RESERVATION_NOT_FOUND', message: tmsg('Rezervasyon bulunamadı.') }); }

  /** Bir iş gününün kayıtları ve gününe bakılmadan onay bekleyen istekler. */
  async list(tx: Tx, s: Desk, day?: string) {
    const now = new Date();
    const today = businessDayOf(now, s.timezone, s.dayShift);
    const at = day ?? today;
    if (!startOf(at, '12:00', s.timezone)) throw this.invalidTime();
    const { from, to } = dayRange(at, s.timezone, s.dayShift);
    const orderBy = [{ startsAt: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
    const rows = await tx.posReservation.findMany({ where: { branchId: s.branchId, startsAt: { gte: from, lt: to } }, include: INCLUDE, orderBy, take: LIST_LIMIT });
    const pending = await tx.posReservation.findMany({ where: { branchId: s.branchId, status: 'PENDING', endsAt: { gt: now } }, include: INCLUDE, orderBy, take: 200 });
    const waiting = at === today ? rows.filter((r) => r.status === 'WAITING').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()) : [];
    return { day: at, today, timezone: s.timezone, serverNow: now, items: await this.views(tx, s, rows, now), requests: await this.views(tx, s, pending, now),
      waiting: at === today ? await this.plan(tx, s, waiting, now) : null, ...(s.history ? { results: true } : {}) };
  }

  async results(tx: Tx, s: Desk, access: Access) {
    if (!s.history) throw new ForbiddenException({ statusCode: 403, code: 'GUEST_HISTORY_NOT_ALLOWED', message: tmsg('Misafirlerin gelmeme geçmişini görme yetkiniz yok.') });
    return reservationResults(tx, s, access.coversBranch('SALES_VIEW', { id: s.branchId, businessId: s.businessId }));
  }

  /** Bugünün bekleme planı; masası olmayan şubede yoktur. Yalnız okur, masa ayırmaz. */
  private async plan(tx: Tx, s: Desk, waiting: Row[], now: Date) {
    const tables = await tx.posTable.findMany({ where: { branchId: s.branchId, archivedAt: null, area: { archivedAt: null } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, areaId: true, seats: true, x: true, y: true, dirtyAt: true } });
    if (!tables.length) return null;
    const since = await satTables(tx, s, now);
    // Unutulmuş ve hemen kapatılan adisyon oturma süresi değildir.
    const stays = (await tx.$queryRaw<{ minutes: number }[]>(Prisma.sql`
      SELECT (extract(epoch FROM closed_at - opened_at) / 60)::float8 AS minutes FROM pos_tickets
      WHERE branch_id = ${s.branchId}::uuid AND closed_at >= ${plus(now, -STAY_DAYS * 1440)} AND status = 'PAID' AND table_id IS NOT NULL
        AND closed_at - opened_at BETWEEN interval '10 minutes' AND interval '6 hours'
      ORDER BY closed_at DESC LIMIT 2000`)).map((t) => t.minutes);
    const booked = (await holdsIn(tx, s, now, plus(now, MAX_DURATION))).filter((h) => h.status === 'CONFIRMED');
    const usual = usualStay(stays);
    const { fits, walkIns } = waitingPlan(tables.map(({ dirtyAt, ...t }) => ({ ...t, since: since.get(t.id) ?? null, dirty: !!dirtyAt, booked: booked.filter((h) => h.tableIds.includes(t.id)).map((h) => ({ from: h.startsAt, to: h.endsAt })) })),
      stays, DEFAULT_DURATION, waiting, now);
    const names = new Map(tables.map((t) => [t.id, t.name]));
    return {
      usualMinutes: usual === null ? null : Math.round(usual), walkIns,
      parties: waiting.map((w) => { const f = fits.get(w.id)!; return { id: w.id, minutes: f.minutes, tables: f.tableIds.map((id) => ({ id, name: names.get(id)! })) }; }),
    };
  }

  /** Aralıkta boş masalar ve öneri. Kesin denetim kayıt anında, kilit altında yapılır. */
  async suggest(tx: Tx, s: Desk, dto: SuggestDto) {
    const now = new Date();
    const { startsAt, endsAt } = this.slot(s, dto, { startsAt: now, minutes: DEFAULT_DURATION });
    if (endsAt <= now) throw pastError();
    const areas = await tx.posArea.findMany({ where: { branchId: s.branchId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, seats: true, x: true, y: true, dirtyAt: true } } } });
    const held = new Set((await holdsIn(tx, s, startsAt, endsAt, { id: dto.exceptId })).flatMap((h) => h.tableIds));
    const open = await satTables(tx, s, now);
    const soon = startsAt <= plus(now, OCCUPIED_WARNING);
    const tables = areas.flatMap((a) => a.tables.map(({ dirtyAt, ...t }) => ({ ...t, areaId: a.id, areaName: a.name, free: !held.has(t.id), occupied: open.has(t.id), dirty: soon && !!dirtyAt && !open.has(t.id) })));
    const usable = tables.filter((t) => t.free && !(soon && t.occupied));
    const clean = suggestTables(usable.filter((t) => !t.dirty), dto.partySize);
    return { startsAt, endsAt, tables: tables.map(({ x: _x, y: _y, ...t }) => t), suggested: clean.length ? clean : suggestTables(usable, dto.partySize) };
  }

  // --- yazma ---
  private invalidTime() { return bad('RESERVATION_TIME_INVALID', tmsg('Gün ya da saat geçersiz. Saatin ileri alındığı gece o saat yoktur.')); }
  /** Gün ya da saatten biri verilirse öteki kayıttakidir; süre verilmezse kayıttaki süre korunur. */
  private slot(s: Desk, dto: SlotDto, known: { startsAt: Date; minutes: number }) {
    const c = localClock(known.startsAt, s.timezone);
    const startsAt = dto.day || dto.time ? startOf(dto.day ?? c.day, dto.time ?? formatHm(c.minute), s.timezone) : known.startsAt;
    if (!startsAt) throw this.invalidTime();
    if (startsAt.getTime() > Date.now() + 366 * 1440 * MINUTE) throw bad('RESERVATION_TIME_INVALID', tmsg('Rezervasyon en çok bir yıl sonraya alınır.'));
    return { startsAt, endsAt: plus(startsAt, dto.durationMinutes ?? known.minutes) };
  }
  private once(tx: Tx, s: Desk, requestId: string) {
    return tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-reservation:${s.accountId}:${requestId.toLowerCase()}`}, 0))`);
  }
  private log(tx: Tx, s: Desk, action: AuditAction, id: string, meta: object = {}) {
    return audit(tx, { accountId: s.accountId, userId: s.userId }, { action, entityType: 'PosReservation', entityId: id, meta: { branchId: s.branchId, ...meta } });
  }
  /** Engelli misafir: izinli kişi uyarılır, görüp kabul ederse devam eder. İzni olmayanın kaydı sessizce açılır; izinli listede engeli görür. */
  private guardBlocked(s: Desk, c: Pick<PosCustomer, 'blockCipher'> | null, accepted?: boolean) {
    if (s.history && c?.blockCipher && !accepted) throw conflict('RESERVATION_GUEST_BLOCKED', tmsg('Bu misafir engelli. Notunu okuyun; yine de almak için onaylayın.'));
  }
  private async assign(tx: Tx, s: Desk, reservationId: string, tableIds: string[]) {
    await tx.posReservationTable.deleteMany({ where: { reservationId } });
    if (tableIds.length) await tx.posReservationTable.createMany({ data: tableIds.map((tableId, sortOrder) => ({ reservationId, tableId, sortOrder, accountId: s.accountId })) });
  }

  /** Masaları kilitler, sonra okur: kilidi beklerken kaldırılan masaya kayıt yazılmaz. */
  private async hold(tx: Tx, s: Desk, ids: string[]) {
    await tableLock(tx, ids);
    return branchTables(tx, s.branchId, ids);
  }
  /** Kayıttaki masalardan duranlar; kaldırılan masa ne oturtulur ne ayrılır. `tableLock` altında çağrılır. */
  private async standing(tx: Tx, s: Desk, row: Row) {
    const ids = row.tables.map((t) => t.tableId);
    const rows = await tx.posTable.findMany({ where: { id: { in: ids }, branchId: s.branchId, archivedAt: null, area: { archivedAt: null } }, select: { id: true, name: true } });
    return ids.flatMap((x) => rows.filter((t) => t.id === x));
  }
  private async holdOwn(tx: Tx, s: Desk, row: Row) {
    await tableLock(tx, row.tables.map((t) => t.tableId));
    return this.standing(tx, s, row);
  }

  async create(tx: Tx, s: Desk, dto: CreateReservationDto) {
    await this.once(tx, s, dto.clientRequestId);
    const seen = await tx.posReservation.findUnique({ where: { accountId_requestId: { accountId: s.accountId, requestId: dto.clientRequestId } }, select: { id: true, branchId: true } });
    if (seen) {
      if (seen.branchId !== s.branchId) throw this.reused();
      return this.one(tx, s, seen.id);
    }
    const status = dto.status ?? 'CONFIRMED';
    const now = new Date();
    if (status !== 'WAITING' && (!dto.day || !dto.time)) throw bad('RESERVATION_TIME_REQUIRED', tmsg('Rezervasyonun gününü ve saatini girin.'));
    const { startsAt, endsAt } = this.slot(s, dto, { startsAt: now, minutes: DEFAULT_DURATION });
    if (endsAt <= now) throw pastError();
    const guest = dto.phone ? await resolveGuest(tx, s, dto.phone, dto.name) : null;
    this.guardBlocked(s, guest, dto.acceptBlocked);
    const tables = await this.hold(tx, s, dto.tableIds ?? []);
    if (status === 'CONFIRMED') await assertFree(tx, s, tables, startsAt, endsAt);
    const id = randomUUID();
    await tx.posReservation.create({ data: { id, accountId: s.accountId, branchId: s.branchId, requestId: dto.clientRequestId, status, queued: status === 'WAITING', customerId: guest?.id ?? null, customerSetAt: guest ? now : null, name: dto.name, partySize: dto.partySize, startsAt, endsAt, note: dto.note || null, createdByName: s.name, online: !!s.online } });
    await this.assign(tx, s, id, tables.map((t) => t.id));
    await this.log(tx, s, 'pos.reservation_created', id, { status, partySize: dto.partySize, tables: tables.length });
    return this.one(tx, s, id);
  }
  private reused() { return conflict('RESERVATION_REQUEST_USED', tmsg('Bu istek kimliği başka bir işlemde kullanılmış. Yeniden deneyin.')); }

  /** Satırı kilitler; aynı istek daha önce işlendiyse `null` döner ve çağıran güncel kaydı verir. */
  private async take(tx: Tx, s: Desk, id: string, dto: { clientRequestId: string; version: number }): Promise<{ row: Row; status: Status; ticket?: LiveTicket } | null> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_reservations WHERE account_id = ${s.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
    const row = await tx.posReservation.findFirst({ where: { id, branchId: s.branchId }, include: INCLUDE });
    if (!row) throw this.missing();
    if (row.lastRequestId === dto.clientRequestId.toLowerCase()) return null;
    if (row.version !== dto.version) throw conflict('RESERVATION_VERSION_CONFLICT', tmsg('Rezervasyon bu arada değişti. Listeyi yenileyin.'), { version: row.version });
    const ticket = row.ticketId ? (await liveTickets(tx, s.accountId, [row.ticketId])).get(row.ticketId) : undefined;
    return { row, status: statusOf(row, ticket), ticket };
  }
  private save(tx: Tx, s: Desk, id: string, dto: { clientRequestId: string }, data: Prisma.PosReservationUncheckedUpdateInput) {
    return tx.posReservation.update({ where: { id }, data: { ...data, updatedByName: s.name, lastRequestId: dto.clientRequestId, version: { increment: 1 } } });
  }

  async update(tx: Tx, s: Desk, id: string, dto: UpdateReservationDto) {
    // Müşteri kartı satır kilidinden önce bulunur: yeni kartın tekil dizini başka işlemi bekletebilir.
    const known = dto.phone ? await tx.posReservation.findFirst({ where: { id, branchId: s.branchId }, select: { name: true } }) : null;
    const guest = dto.phone && known ? await resolveGuest(tx, s, dto.phone, dto.name ?? known.name) : null;
    const t = await this.take(tx, s, id, dto);
    if (!t) return this.one(tx, s, id);
    const { row, status, ticket } = t;
    if (!['PENDING', 'WAITING', 'CONFIRMED', 'SEATED'].includes(status)) throw stateError();
    const now = new Date();
    if (guest && guest.id !== row.customerId) this.guardBlocked(s, guest, dto.acceptBlocked);
    const timed = !!dto.day || !!dto.time;
    let { startsAt, endsAt } = row;
    let tables: { id: string; name: string }[] | null = null;
    if (status === 'SEATED') {
      // Oturan misafirin masası adisyonla değişir ("Masa taşı"); burada yalnız kalacağı süre uzar ya da kısalır.
      if (timed || dto.tableIds) throw stateError();
      if (dto.durationMinutes) {
        endsAt = plus(row.seatedAt!, dto.durationMinutes);
        const held = seatedTables(row.tables.map((x) => x.tableId), ticket);
        await tableLock(tx, held);
        if (endsAt > row.endsAt) await assertFree(tx, s, held.map((x) => ({ id: x, name: row.tables.find((y) => y.tableId === x)?.table.name ?? ticket?.tableName ?? '' })), now, endsAt, { id, ticketId: ticket?.id });
      }
    } else {
      ({ startsAt, endsAt } = this.slot(s, dto, { startsAt: row.startsAt, minutes: durationOf(row) }));
      if ((timed || dto.durationMinutes) && endsAt <= now) throw pastError();
      if (dto.tableIds) tables = await this.hold(tx, s, dto.tableIds);
      if (status === 'CONFIRMED' && (tables || timed || dto.durationMinutes)) await assertFree(tx, s, tables ?? await this.holdOwn(tx, s, row), startsAt, endsAt, { id });
    }
    await this.save(tx, s, id, dto, {
      startsAt, endsAt, ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.partySize !== undefined ? { partySize: dto.partySize } : {}),
      ...(dto.note !== undefined ? { note: dto.note || null } : {}), ...(dto.phone !== undefined ? { customerId: guest?.id ?? null, ...(guest?.id === row.customerId ? {} : { customerSetAt: guest ? now : null }) } : {}),
    });
    if (tables) await this.assign(tx, s, id, tables.map((x) => x.id));
    const fields = [...(timed || dto.durationMinutes ? ['time'] : []), ...(tables ? ['tables'] : []), ...(['name', 'phone', 'partySize', 'note'] as const).filter((k) => dto[k] !== undefined)];
    await this.log(tx, s, 'pos.reservation_updated', id, { fields });
    return this.one(tx, s, id);
  }

  /** Misafir gününü, saatini ya da kişi sayısını değiştirdi: yeni hâli yeniden onay bekler, eski masası boşalır. */
  async askAgain(tx: Tx, s: Desk, id: string, dto: { clientRequestId: string; version: number; day: string; time: string; partySize: number; durationMinutes: number }) {
    const t = await this.take(tx, s, id, dto);
    if (!t) return;
    if (!['PENDING', 'CONFIRMED'].includes(t.status)) throw stateError();
    const { startsAt, endsAt } = this.slot(s, dto, { startsAt: t.row.startsAt, minutes: dto.durationMinutes });
    await this.save(tx, s, id, dto, { status: 'PENDING', startsAt, endsAt, partySize: dto.partySize });
    await this.assign(tx, s, id, []);
    await this.log(tx, s, 'pos.reservation_updated', id, { fields: ['time', 'partySize'] });
  }

  /** İsteği onaylar, bekleyene masa verir, yanlışlıkla kapatılanı ya da adisyonu iptal edileni geri açar. */
  async confirm(tx: Tx, s: Desk, id: string, dto: ConfirmReservationDto) {
    const t = await this.take(tx, s, id, dto);
    if (!t) return this.one(tx, s, id);
    const { row, status } = t;
    if (['CONFIRMED', 'SEATED', 'COMPLETED'].includes(status)) throw stateError();
    const { startsAt, endsAt } = this.slot(s, dto, { startsAt: row.startsAt, minutes: durationOf(row) });
    if (endsAt <= new Date()) throw pastError();
    this.guardBlocked(s, row.customer, dto.acceptBlocked);
    // Masa verilmediyse isteğin kendi masaları kalır; kaldırılmış olan ayrılmaz ama yanıtta `tableRemoved` ile bildirilir.
    const tables = dto.tableIds ? await this.hold(tx, s, dto.tableIds) : await this.holdOwn(tx, s, row);
    await assertFree(tx, s, tables, startsAt, endsAt, { id });
    await this.save(tx, s, id, dto, { status: 'CONFIRMED', ...(status === 'WAITING' ? { queued: true } : {}), startsAt, endsAt, ticketId: null, seatedAt: null, closedAt: null, closedByName: null, closeReason: null });
    if (dto.tableIds) await this.assign(tx, s, id, tables.map((x) => x.id));
    await this.log(tx, s, 'pos.reservation_confirmed', id);
    return this.one(tx, s, id);
  }

  async close(tx: Tx, s: Desk, id: string, dto: CloseReservationDto, to: 'CANCELLED' | 'REJECTED' | 'NO_SHOW') {
    const t = await this.take(tx, s, id, dto);
    if (!t) return this.one(tx, s, id);
    const from: Record<typeof to, Status[]> = { CANCELLED: ['PENDING', 'WAITING', 'CONFIRMED', 'TICKET_CANCELLED'], REJECTED: ['PENDING'], NO_SHOW: ['CONFIRMED'] };
    if (!from[to].includes(t.status)) throw stateError();
    const now = new Date();
    if (to === 'NO_SHOW' && now < t.row.startsAt) throw conflict('RESERVATION_NOT_DUE', tmsg('Rezervasyonun saati gelmeden "gelmedi" denemez.'));
    await this.save(tx, s, id, dto, { status: to, closedAt: now, closedByName: s.name, closeReason: dto.reason || null, ...(t.status === 'TICKET_CANCELLED' ? { endsAt: plus(t.row.startsAt, durationOf(t.row)), seatedAt: null, ticketId: null } : {}) });
    await this.log(tx, s, 'pos.reservation_closed', id);
    return this.one(tx, s, id);
  }

  // --- oturtma ---
  async seat(ctx: StaffCtx, id: string, dto: SeatReservationDto) {
    const s = this.terminalDesk(ctx);
    const r = await this.db.run({ accountId: ctx.accountId }, (tx) => this.seatIn(tx, ctx, s, id, dto), { timeoutMs: 20_000 });
    if (r.opened) this.events.publish(ctx.branchId, { type: 'ticket', ticketId: r.opened.id, tableId: r.opened.tableId, version: r.opened.version });
    this.events.publish(ctx.branchId, { type: 'floor' });
    return r.view;
  }
  private async seatIn(tx: Tx, ctx: StaffCtx, s: Desk, id: string, dto: SeatReservationDto): Promise<{ view: Awaited<ReturnType<ReservationsService['one']>>; opened: { id: string; tableId: string | null; version: number } | null }> {
    const t = await this.take(tx, s, id, dto);
    if (!t) return { view: await this.one(tx, s, id), opened: null };
    const { row, status } = t;
    if (!['CONFIRMED', 'WAITING', 'TICKET_CANCELLED'].includes(status)) throw stateError();
    const now = new Date();
    if (row.startsAt > plus(now, MAX_DURATION)) throw conflict('RESERVATION_NOT_DUE', tmsg('Rezervasyona bir günden çok var. Önce gününü değiştirin.'));
    if (row.startsAt < plus(now, -MAX_DURATION)) throw pastError();

    // Adisyon satırı masa kilidinden önce kilitlenir: taşıma ve birleştirme de bu sırayla ilerler.
    let at: string | null = null;
    if (dto.ticketId) {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_tickets WHERE account_id = ${s.accountId}::uuid AND id = ${dto.ticketId}::uuid FOR UPDATE`);
      const target = await tx.posTicket.findFirst({ where: { id: dto.ticketId, branchId: s.branchId }, select: { tableId: true } });
      if (!target) throw new NotFoundException('Adisyon bulunamadı.');
      await assertTicketsVisible(tx, ctx, [dto.ticketId]);
      if (!target.tableId) throw bad('RESERVATION_TICKET_NO_TABLE', tmsg('Seçilen adisyon bir masada değil.'));
      at = target.tableId;
      if (dto.tableIds && !dto.tableIds.includes(at)) throw bad('RESERVATION_TICKET_NO_TABLE', tmsg('Seçilen adisyon bu masalarda değil.'));
    }
    await tableLock(tx, [...(dto.tableIds ?? row.tables.map((x) => x.tableId)), at]);
    let wanted = dto.tableIds ?? (await this.standing(tx, s, row)).map((x) => x.id);
    if (at && !wanted.includes(at)) wanted = [at];
    if (!wanted.length) throw bad('RESERVATION_TABLE_REQUIRED', tmsg('Misafirin oturacağı masayı seçin.'));
    const tables = await branchTables(tx, s.branchId, wanted);

    // Süre kendiliğinden geldiyse sıradaki rezervasyona kadar kısalır; geç gelen misafir kapıda kalmaz.
    let endsAt = plus(now, dto.durationMinutes ?? durationOf(row));
    if (!dto.durationMinutes) {
      const next = (await holdsIn(tx, s, now, endsAt, { id, ticketId: dto.ticketId })).filter((h) => h.tableIds.some((x) => wanted.includes(x))).map((h) => h.startsAt.getTime());
      const first = new Date(Math.min(...next, endsAt.getTime()));
      if (first >= plus(now, 15)) endsAt = first;
    }
    await assertFree(tx, s, tables, now, endsAt, { id, ticketId: dto.ticketId });

    if (!dto.ticketId && !dto.newTicket) {
      const open = await tx.posTicket.findMany({ where: { tableId: { in: wanted }, status: 'OPEN' }, select: { id: true, number: true, tableId: true, total: true, ...OWNER_FIELDS }, orderBy: { openedAt: 'asc' } });
      if (open.length) {
        const at = tables.find((x) => x.id === open[0].tableId)!;
        throw conflict('TABLE_OCCUPIED', tmsg('{name} masasında açık adisyon var (#{number}).', { name: at.name, number: open[0].number }), { tickets: publicTickets(ctx, open) });
      }
    }
    const guest: SeatedGuest = { reservationId: id, customerRef: null, customerLabel: null };
    if (row.customer) {
      const { customerRef, view } = await orderLinks(tx, s, row.customer);
      const phone = guestPhone(s, row.customer);
      const mask = phone && maskCustomer(phone);
      Object.assign(guest, { customerRef, customerLabel: view.member ? [shortName(view.member.name), mask].filter(Boolean).join(' · ') : mask });
    }
    const guestCount = dto.guestCount ?? row.partySize;
    let opened: { id: string; tableId: string | null; version: number };
    if (dto.ticketId) opened = await this.tickets.joinReservation(tx, ctx, dto.ticketId, { ...guest, name: row.name, guestCount });
    else {
      const r = await this.tickets.openIn(tx, ctx, { clientOpId: dto.clientRequestId, tableId: wanted[0], guestCount, customerName: row.name }, null, guest);
      // Aynı kimlikle daha önce açılmış adisyon bu oturtmanın değildir.
      if (r.duplicate) throw this.reused();
      opened = { id: r.ticket.id, tableId: wanted[0], version: r.ticket.version };
    }
    await this.save(tx, s, id, dto, { status: 'SEATED', ticketId: opened.id, seatedAt: now, endsAt });
    await tx.posReservationTicket.createMany({ skipDuplicates: true, data: [{ accountId: s.accountId, reservationId: id, ticketId: opened.id }] });
    await this.assign(tx, s, id, wanted);
    const version = await this.preorders.place(tx, ctx, row, opened);
    if (version !== null) opened = { ...opened, version };
    await this.log(tx, s, 'pos.reservation_seated', id, { ticketId: opened.id });
    return { view: await this.one(tx, s, id), opened };
  }

  // --- misafir kartı ---
  private async card(tx: Tx, s: Desk, id: string, lock = false) {
    if (lock) await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_customers WHERE account_id = ${s.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
    const c = await tx.posCustomer.findFirst({ where: { id, branchId: s.branchId } });
    if (!c) throw new NotFoundException({ statusCode: 404, code: 'GUEST_NOT_FOUND', message: tmsg('Misafir bulunamadı.') });
    return c;
  }
  async lookup(tx: Tx, s: Desk, phone: string) {
    const c = await guestByPhone(tx, s, phone);
    return { guest: c ? (await guestViews(tx, s, [c], s.history)).get(c.id)! : null };
  }
  async guest(tx: Tx, s: Desk, id: string) {
    const c = await this.card(tx, s, id);
    const guest = (await guestViews(tx, s, [c], s.history)).get(id)!;
    if (!s.history) return { guest };
    const rows = await tx.posReservation.findMany({ where: { branchId: s.branchId, customerId: id }, include: INCLUDE, orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], take: 20 });
    const reservations = (await this.views(tx, s, rows)).map(({ guest: _guest, ...r }) => r);
    return { guest, reservations };
  }
  async saveGuest(tx: Tx, s: Desk, id: string, dto: GuestCardDto) {
    // Karttan önce bakılır: yanıt, misafirin engelli olup olmamasına göre değişmez.
    if (dto.block !== undefined && !s.history) throw new ForbiddenException({ statusCode: 403, code: 'GUEST_BLOCK_NOT_ALLOWED', message: tmsg('Misafir engelleme yetkiniz yok.') });
    // Şifrelenen metni veritabanı denetlemez; açılınca bozuk çıkmasın.
    assertSaveable({ block: dto.block });
    const card = await this.card(tx, s, id, true);
    if (dto.note !== undefined || dto.block !== undefined) {
      await tx.posCustomer.update({ where: { id }, data: {
        // Ekran notu ve engeli değişmese de gönderir: yazılma anı ancak metin değişince ilerler.
        ...(dto.note !== undefined && (dto.note || null) !== card.guestNote ? { guestNote: dto.note || null, guestNoteAt: dto.note ? new Date() : null } : {}),
        ...(dto.block !== undefined && (!dto.block || dto.block !== guestBlock(s, card)) ? (dto.block ? { blockCipher: sealBlock(s, id, dto.block), blockedAt: new Date(), blockedByName: s.name } : { blockCipher: null, blockedAt: null, blockedByName: null }) : {}),
      } });
      await audit(tx, { accountId: s.accountId, userId: s.userId }, { action: 'pos.guest_card_updated', entityType: 'PosCustomer', entityId: id, meta: { branchId: s.branchId } });
    }
    return this.guest(tx, s, id);
  }
  /** Misafirin silme isteği (KVKK). Açık işi olan misafir silinmez: masa ya da paket sahipsiz kalmasın. */
  async erase(tx: Tx, s: Desk, id: string) {
    const c = await this.card(tx, s, id, true);
    await eraseGuest(tx, s, c, async (refs) => {
      const active = await tx.posReservation.count({ where: { customerId: id, status: { in: ['PENDING', 'WAITING', 'CONFIRMED'] }, endsAt: { gt: new Date() } } });
      const seated = await tx.posReservation.findMany({ where: { customerId: id, status: 'SEATED', ticketId: { not: null } }, select: { ticketId: true } });
      const live = await liveTickets(tx, s.accountId, seated.map((r) => r.ticketId!));
      const delivery = await tx.posDelivery.count({ where: { branchId: s.branchId, customerId: id, ticket: { status: 'OPEN' } } });
      const open = await tx.posTicket.count({ where: { branchId: s.branchId, customerRef: { in: refs }, status: 'OPEN' } });
      if (active || delivery || open || [...live.values()].some((t) => t.status === 'OPEN')) throw conflict('GUEST_BUSY', tmsg('Misafirin açık rezervasyonu ya da siparişi var. Önce onu kapatın.'));
    });
    await audit(tx, { accountId: s.accountId, userId: s.userId }, { action: 'pos.guest_erased', entityType: 'PosCustomer', entityId: id, meta: { branchId: s.branchId } });
    return { id, erased: true };
  }
}
