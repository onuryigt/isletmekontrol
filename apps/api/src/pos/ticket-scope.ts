/**
 * "Yalnız kendi adisyonları" kuralı: kimin hangi adisyonu göreceği tek yerde.
 *
 * POS_TICKETS_ALL yetkisi olan her adisyonu görür (bugünkü davranış). Yetkisi
 * olmayan satış personeli şunları görür: garsonu kendisi olan, yardımcısı olduğu,
 * garsonu olmayan açık (paket olmayan), garsonsuz olup kendi açtığı ve kendi açık
 * kurye vardiyasındaki paket. Masa planı, doluluk denetimi ve numaralama bütün
 * satırları ister; bu yüzden süzgeç uçlarda uygulanır, yükleyicide değil.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { PosEvent } from './events.service';
import type { StaffCtx } from './pos-auth.service';

type Site = { id: string; businessId: string };
const siteOf = (ctx: StaffCtx): Site => ({ id: ctx.branchId, businessId: ctx.businessId });

/** Bütün adisyonları görür mü. `unscoped` yalnız sunucu kodunun verdiği iştir (uygulama ödemesi, QR, denetlenmiş panel). */
export function seesAll(ctx: StaffCtx): boolean {
  return ctx.unscoped === true || ctx.access.coversBranch('POS_TICKETS_ALL', siteOf(ctx));
}

/** Şube toplamlarını görür mü: bütün adisyonları gören zaten toplayabilir; kasa raporu yetkisi de yeter. */
export function seesTotals(ctx: StaffCtx): boolean {
  return seesAll(ctx) || ctx.access.coversBranch('POS_REPORTS_VIEW', siteOf(ctx));
}

/** Kişinin göreceği adisyonların süzgeci; sınırsız kişide boş. */
export function visibleWhere(ctx: StaffCtx): Prisma.PosTicketWhereInput {
  return seesAll(ctx) ? {} : ownWhere(ctx.membershipId);
}

/** Kişinin kendi sayılan adisyonları. Kimliği olmayan (null) bağlam hiçbir şeyi "kendisinin" sayamaz. */
export function ownWhere(me: string | null | undefined): Prisma.PosTicketWhereInput {
  if (!me) return { id: { in: [] } };
  return {
    OR: [
      { waiterMembershipId: me },
      { helpers: { array_contains: [{ membershipId: me }] } },
      { waiterMembershipId: null, status: 'OPEN', deliveries: { none: {} } },
      { waiterMembershipId: null, openedByMembershipId: me },
      { deliveries: { some: { shift: { membershipId: me, closedAt: null } } } },
    ],
  };
}

export const notYours = () =>
  new ForbiddenException({ statusCode: 403, code: 'POS_TICKET_NOT_YOURS', message: 'Bu adisyon başka bir personelde. Görmek için masanın garsonundan ya da yetkili birinden devir isteyin.' });

/** Verilen kimliklerden görülebilenler. */
export async function visibleIds(tx: Tx, ctx: StaffCtx, ids: (string | null | undefined)[]): Promise<Set<string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length || seesAll(ctx)) return new Set(list);
  const rows = await tx.posTicket.findMany({ where: { id: { in: list }, branchId: ctx.branchId, AND: [visibleWhere(ctx)] }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

export async function isVisible(tx: Tx, ctx: StaffCtx, id: string): Promise<boolean> {
  return seesAll(ctx) || (await visibleIds(tx, ctx, [id])).has(id);
}

/** Kaynak listesini adisyonu görülebilen satırlara indirir; adisyonsuz satır kalır. */
export async function keepVisible<T>(tx: Tx, ctx: StaffCtx, rows: T[], ticketOf: (row: T) => string | null | undefined): Promise<T[]> {
  if (seesAll(ctx)) return rows;
  const mine = await visibleIds(tx, ctx, rows.map(ticketOf));
  return rows.filter((r) => { const id = ticketOf(r); return !id || mine.has(id); });
}

/**
 * Görülemeyen adisyon 403. Bilinmeyen ya da başka şubenin adisyonunda susar ki çağıran bugünkü 404'ü versin.
 * Kapalı, sürüm ve kilit denetiminden önce çağrılır: o hataların gövdesi adisyonu taşır.
 */
export async function assertVisible(tx: Tx, ctx: StaffCtx, ...ids: (string | null | undefined)[]): Promise<void> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length || seesAll(ctx)) return;
  const mine = await visibleIds(tx, ctx, list);
  const rest = list.filter((id) => !mine.has(id));
  if (rest.length && (await tx.posTicket.findFirst({ where: { id: { in: rest }, branchId: ctx.branchId }, select: { id: true } }))) throw notYours();
}

/** Kişi son 24 saatte bu adisyonda çalışmış mı: internet yokken toplanan para devirden sonra da işlenebilsin. */
export async function workedOn(tx: Tx, ctx: StaffCtx, ticketId: string): Promise<boolean> {
  if (!ctx.membershipId) return false;
  const ev = await tx.posTicketEvent.findFirst({
    where: { ticketId, membershipId: ctx.membershipId, ticket: { branchId: ctx.branchId }, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
    select: { id: true },
  });
  return !!ev;
}

/**
 * Panelden yazma: kişi bütün adisyonları ya da satışları görüyorsa veya adisyon kendisininse.
 * Şube satışlarını zaten gören müdürü satış ekranı izni durdurmaz.
 */
export async function assertPanelWrite(tx: Tx, access: Access, t: { id: string; branchId: string; businessId: string }): Promise<void> {
  const site = { id: t.branchId, businessId: t.businessId };
  if (access.coversBranch('POS_TICKETS_ALL', site) || access.coversBranch('SALES_VIEW', site)) return;
  if (!(await tx.posTicket.findFirst({ where: { id: t.id, AND: [ownWhere(access.membershipId)] }, select: { id: true } }))) throw notYours();
}

// ---- Dolu masa ----

export interface Others { count: number; waiterNames: string[] }

/** Görülemeyen adisyonların yerine yalnız sayısı ve garson adları. */
export function othersOf(rows: { waiterName?: string | null }[]): Others {
  return { count: rows.length, waiterNames: [...new Set(rows.map((r) => r.waiterName?.trim()).filter((x): x is string => !!x))] };
}

/**
 * Masa dolu / hedef belirsiz 409'u. Görülemeyen adisyonun kimliği, numarası ve tutarı gövdeye girmez;
 * hiç görülebilen yoksa yalnız masanın kimde olduğu söylenir.
 */
export async function tableConflict<T extends { id: string }>(tx: Tx, ctx: StaffCtx, code: string, tableName: string, rows: T[], message: (first: T) => string) {
  const mine = await visibleIds(tx, ctx, rows.map((r) => r.id));
  const shown = rows.filter((r) => mine.has(r.id));
  const hidden = rows.filter((r) => !mine.has(r.id));
  if (!hidden.length) return new ConflictException({ statusCode: 409, code, message: message(rows[0]), tickets: rows });
  const others = othersOf(await tx.posTicket.findMany({ where: { id: { in: hidden.map((r) => r.id) } }, select: { waiterName: true } }));
  const busy = others.waiterNames.length
    ? tmsg('{masa} masası dolu ({personel}).', { masa: tableName, personel: others.waiterNames.join(', ') })
    : tmsg('{masa} masası dolu.', { masa: tableName });
  return new ConflictException({ statusCode: 409, code, message: shown.length ? message(shown[0]) : busy, tickets: shown, others });
}

// ---- Yardımcılar (ortak masa) ----

export interface Helper { membershipId: string; name: string }
export const MAX_HELPERS = 5;

export function helpersOf(raw: unknown): Helper[] {
  return Array.isArray(raw) ? raw.filter((h): h is Helper => !!h && typeof h === 'object' && typeof (h as Helper).membershipId === 'string').map((h) => ({ membershipId: h.membershipId, name: String(h.name ?? '') })) : [];
}

// ---- Canlı olaylar ----

type Owned = { status: string; channel?: string | null; waiterMembershipId?: string | null; helpers?: unknown; openedByMembershipId?: string | null };

/**
 * Olayı kimlerin göreceği: önceki ve sonraki sahiplerin birleşimi (adisyon elinden çıkan da öğrensin).
 * `null`: garsonu olmayan açık adisyon, herkes görür. Yalnız sunucu içinde taşınır, akışa yazılmaz.
 */
export function audienceOf(...states: (Owned | null | undefined)[]): string[] | null {
  const ids = new Set<string>();
  for (const t of states) {
    if (!t) continue;
    if (!t.waiterMembershipId) {
      if (t.status === 'OPEN' && (!t.channel || t.channel === 'QR_ORDER')) return null;
      if (t.openedByMembershipId) ids.add(t.openedByMembershipId);
    } else ids.add(t.waiterMembershipId);
    for (const h of helpersOf(t.helpers)) ids.add(h.membershipId);
  }
  return [...ids];
}

/** Olayın bu kişiye gidecek hali: başkasının adisyonu yalnız "masa planı değişti" olur, kimlik gitmez. */
export function eventFor(ctx: StaffCtx, e: PosEvent): Omit<PosEvent, 'audience'> {
  const { audience, ...open } = e;
  if (!open.ticketId || seesAll(ctx)) return open;
  if (audience === null || audience?.includes(ctx.membershipId)) return open;
  if (open.type === 'ticket') return { type: 'floor', seq: open.seq, at: open.at };
  // Terminale ait bildirimler (onay, devralma, cihaz işi) kalır; başkasının adisyon kimliği çıkar.
  const { ticketId: _t, tableId: _m, ...rest } = open;
  return rest;
}
