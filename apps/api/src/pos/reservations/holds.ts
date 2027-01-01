/**
 * Rezervasyonun masada tuttuğu süre ve çakışma denetimi.
 *
 * Aynı masa aynı anda iki rezervasyona verilmez: masayı ayıran her iş önce `tableLock` ile
 * masanın işlem kilidini alır, çakışmaya kilidin ALTINDA bakar. Kilit, adisyon açma, taşıma ve
 * birleştirmenin kullandığı kilittir; yeni uzantı gerekmez ve eski sürümle aynı anda çalışır.
 *
 * Kilit sırası: rezervasyon satırı → (oturtmada) adisyon satırı → masa kilitleri (kimlik
 * sırasıyla) → adisyon numarası. Adisyon işleri rezervasyon satırını hiç kilitlemez.
 *
 * Oturan misafirin masası adisyondan okunur: adisyon taşınınca ya da birleşince masa da değişir,
 * kapanınca ya da iptal edilince masa boşalır. Adisyon işleri bu yüzden rezervasyona yazmaz.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatHm, localClock } from '../../common/clock';
import { idList } from '../../db/id-list';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { MAX_DURATION, plus } from './time';

export interface BranchScope {
  accountId: string;
  branchId: string;
  businessId: string;
  timezone: string;
  dayShift: number;
}
export interface LiveTicket {
  id: string;
  number: number;
  status: 'OPEN' | 'PAID' | 'CANCELLED' | 'MERGED';
  tableId: string | null;
  tableName: string | null;
}

/** Rezervasyona yazılmış adisyonların bugünkü karşılığı: birleştirilen adisyon, birleştiği adisyondur. */
export async function liveTickets(tx: Tx, accountId: string, ids: string[]): Promise<Map<string, LiveTicket>> {
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<(LiveTicket & { root: string })[]>(Prisma.sql`
    WITH RECURSIVE chain AS (
      SELECT t.id AS root, t.id, t.status, t.merged_into_id, 0 AS depth FROM ${idList(ids)} JOIN pos_tickets t ON t.id = w.id WHERE t.account_id = ${accountId}::uuid
      UNION ALL
      SELECT c.root, t.id, t.status, t.merged_into_id, c.depth + 1 FROM chain c JOIN pos_tickets t ON t.id = c.merged_into_id
      WHERE c.status = 'MERGED' AND c.depth < 20)
    SELECT c.root, t.id, t.number, t.status::text AS status, t.table_id AS "tableId", b.name AS "tableName"
    FROM chain c JOIN pos_tickets t ON t.id = c.id LEFT JOIN pos_tables b ON b.id = t.table_id
    WHERE c.status <> 'MERGED' OR c.merged_into_id IS NULL`);
  return new Map(rows.map(({ root, ...t }) => [root, t]));
}

/**
 * Oturan misafirin masaları: adisyon ayrılan masalardan birindeyse hepsi, başka masaya
 * geçtiyse yalnız geçtiği masa. Adisyon açık değilse masa tutmaz.
 */
export function seatedTables(assigned: string[], ticket: LiveTicket | undefined): string[] {
  if (ticket?.status !== 'OPEN') return [];
  if (!ticket.tableId) return [];
  return assigned.includes(ticket.tableId) ? assigned : [ticket.tableId];
}

export interface Hold {
  id: string;
  status: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  /** Onaylı ama masası seçilmemiş kayıtta boştur. */
  tableIds: string[];
  ticket?: LiveTicket;
}

/** Denetimde sayılmayanlar: kaydın kendisi ve aynı canlı adisyondaki öteki rezervasyonlar (birleşmiş masada birlikte otururlar). */
export interface Except {
  id?: string;
  ticketId?: string;
}

/** Aralıkla kesişen, masa tutan kayıtlar. Onay bekleyen istek ve bekleme listesi masa tutmaz. */
export async function holdsIn(tx: Tx, s: Pick<BranchScope, 'accountId' | 'branchId'>, from: Date, to: Date, except: Except = {}): Promise<Hold[]> {
  const rows = await tx.posReservation.findMany({
    where: {
      branchId: s.branchId, ...(except.id ? { id: { not: except.id } } : {}), endsAt: { gt: from },
      OR: [
        { status: 'CONFIRMED', startsAt: { lt: to, gt: plus(from, -MAX_DURATION) } },
        // Erken oturan misafir masayı oturduğu andan beri tutar.
        { status: 'SEATED', startsAt: { gt: plus(from, -2 * MAX_DURATION) }, OR: [{ startsAt: { lt: to } }, { seatedAt: { lt: to } }] },
      ],
    },
    select: { id: true, status: true, startsAt: true, endsAt: true, seatedAt: true, partySize: true, ticketId: true, tables: { select: { tableId: true }, orderBy: { sortOrder: 'asc' } } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
  });
  const tickets = await liveTickets(tx, s.accountId, rows.flatMap((r) => (r.status === 'SEATED' && r.ticketId ? [r.ticketId] : [])));
  const holds = rows.map(({ ticketId, tables, seatedAt, ...r }) => {
    const ticket = ticketId ? tickets.get(ticketId) : undefined;
    const ids = tables.map((t) => t.tableId);
    return { ...r, startsAt: r.status === 'SEATED' && seatedAt ? seatedAt : r.startsAt, ticket, tableIds: r.status === 'SEATED' ? seatedTables(ids, ticket) : ids };
  });
  return except.ticketId ? holds.filter((h) => h.status !== 'SEATED' || h.ticket?.id !== except.ticketId) : holds;
}

/**
 * Şu an oturulan masalar ve oturulma anı: açık adisyonlar ve adisyonu başka masada duran birleşik oturma.
 * Aynı masada birden çok adisyon varsa en eskisi sayılır; süresi aşılmış oturma da masayı tutar.
 */
export async function satTables(tx: Tx, s: Pick<BranchScope, 'accountId' | 'branchId'>, now: Date): Promise<Map<string, Date>> {
  const open = await tx.posTicket.findMany({ where: { branchId: s.branchId, status: 'OPEN', tableId: { not: null } }, select: { tableId: true, openedAt: true } });
  const since = new Map<string, Date>();
  const sit = (id: string, at: Date) => { const old = since.get(id); if (!old || at < old) since.set(id, at); };
  for (const t of open) sit(t.tableId!, t.openedAt);
  for (const h of await holdsIn(tx, s, plus(now, -MAX_DURATION), now)) {
    if (h.status === 'SEATED') for (const id of h.tableIds) if (!since.has(id)) sit(id, h.startsAt);
  }
  return since;
}

/** `tableLock` alındıktan SONRA çağrılır; kilitsiz bakışta iki istek de masayı boş görür. */
export async function assertFree(tx: Tx, s: BranchScope, tables: { id: string; name: string }[], from: Date, to: Date, except?: Except) {
  if (!tables.length) return;
  const names = new Map(tables.map((t) => [t.id, t.name]));
  const conflicts = (await holdsIn(tx, s, from, to, except)).flatMap((h) =>
    h.tableIds.filter((id) => names.has(id)).map((tableId) => ({ reservationId: h.id, tableId, tableName: names.get(tableId)!, startsAt: h.startsAt, endsAt: h.endsAt })));
  if (!conflicts.length) return;
  const [c] = conflicts;
  const hm = (at: Date) => formatHm(localClock(at, s.timezone).minute);
  throw new ConflictException({ statusCode: 409, code: 'RESERVATION_CONFLICT', conflicts,
    message: tmsg('{masa} masası {bas} ile {bit} arasında başka rezervasyona ayrılmış.', { masa: c.tableName, bas: hm(c.startsAt), bit: hm(c.endsAt) }) });
}

/** Şubenin açık masaları, istenen sırayla; başka şubenin ya da kaldırılmış masa kabul edilmez. */
export async function branchTables(tx: Tx, branchId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx.posTable.findMany({ where: { id: { in: ids }, branchId, archivedAt: null, area: { archivedAt: null } }, select: { id: true, name: true, seats: true } });
  if (rows.length !== new Set(ids).size) throw new BadRequestException({ statusCode: 400, code: 'POS_TABLE_NOT_FOUND', message: tmsg('Masa bulunamadı.') });
  return ids.map((id) => rows.find((r) => r.id === id)!);
}

/**
 * Yaklaşan ya da oturan rezervasyonu olan masa sorulmadan arşivlenmez. `tableLock` altında çağrılır:
 * denetimden sonra masaya rezervasyon yazılamaz.
 */
export async function assertNoReservation(tx: Tx, s: { accountId: string; branchId: string }, tables: { id: string; name: string }[]) {
  if (!tables.length) return;
  const now = new Date();
  const holds = (await holdsIn(tx, s, now, plus(now, 367 * MAX_DURATION))).filter((h) => h.tableIds.some((id) => tables.some((t) => t.id === id)));
  if (!holds.length) return;
  const [first] = holds;
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: s.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
  const at = localClock(first.startsAt, branch.timezone ?? branch.business.timezone ?? 'Europe/Istanbul');
  const [y, m, d] = at.day.split('-');
  throw new ConflictException({ statusCode: 409, code: 'POS_TABLE_HAS_RESERVATION', count: holds.length, nextAt: first.startsAt,
    message: tmsg('"{masa}" masasına bağlı rezervasyon var (toplam {sayi}, en yakını {gun} {saat}). Önce rezervasyonlara başka masa verin ya da onları iptal edin.', {
      masa: tables.find((t) => first.tableIds.includes(t.id))!.name, sayi: holds.length, gun: `${d}.${m}.${y}`, saat: formatHm(at.minute) }) });
}

export interface PlanTable {
  id: string;
  areaId: string;
  seats: number;
  x: number;
  y: number;
}

/**
 * Boş masalardan öneri: yeten en küçük masa; yoksa aynı bölümde en az boş yer bırakan, eşitse
 * birbirine en yakın iki masa; o da yoksa bölümün en büyük masaları. Yetmiyorsa boş liste.
 */
export function suggestTables(free: PlanTable[], partySize: number): string[] {
  const single = free.filter((t) => t.seats >= partySize).sort((a, b) => a.seats - b.seats)[0];
  if (single) return [single.id];
  let best: { ids: string[]; seats: number; far: number } | null = null;
  const better = (c: { ids: string[]; seats: number; far: number }) => !best || c.seats < best.seats || (c.seats === best.seats && c.far < best.far);
  for (const [i, a] of free.entries()) for (const b of free.slice(i + 1)) {
    if (a.areaId !== b.areaId || a.seats + b.seats < partySize) continue;
    const c = { ids: [a.id, b.id], seats: a.seats + b.seats, far: Math.abs(a.x - b.x) + Math.abs(a.y - b.y) };
    if (better(c)) best = c;
  }
  if (best) return (best as { ids: string[] }).ids;
  for (const areaId of new Set(free.map((t) => t.areaId))) {
    const ids: string[] = [];
    let seats = 0;
    for (const t of free.filter((x) => x.areaId === areaId).sort((a, b) => b.seats - a.seats).slice(0, 10)) {
      if (seats >= partySize) break;
      ids.push(t.id);
      seats += t.seats;
    }
    if (seats >= partySize && better({ ids, seats, far: 0 })) best = { ids, seats, far: 0 };
  }
  return (best as { ids: string[] } | null)?.ids ?? [];
}
