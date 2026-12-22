/**
 * POS-6: garson çağrısı ve masadaki kablosuz zil (Kardo E·S-10).
 *
 *  - Çağrı terminalden (garson masadan alır), QR'dan (sonraki aşama) ya da
 *    zilden (`pressButton`, köprünün BELL_PRESS olayı) açılır; tür WAITER,
 *    BILL, WATER, OTHER. Aynı masada aynı türden açık çağrı varsa yenisi
 *    açılmaz (zile art arda basılması).
 *  - Bildirim yalnız "garson çağrısı alır" (`waiterCalls`) ayarı açık
 *    terminallere gider (`GET /pos/terminal-events/stream`); zil ayarı
 *    (`waiterCallBell`) akışın ilk mesajında.
 *  - Yanıt süresi (çağrı → ilk yanıt) kaydedilir; rapor ortalamayı verir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { onCommit } from '../../db/request-context';
import { loadBranch } from '../../workforce/workplace';
import type { StaffCtx } from '../pos-auth.service';
import { CallButtonQueryDto, CreateCallButtonDto, UpdateCallButtonDto, WaiterCallReportQueryDto } from './kitchen.dto';
import { notifyTerminals } from './kitchen-notifications';
import { PosKitchenEventsService } from './kitchen-events.service';
import { visibleIds } from '../ticket-scope';

export const WAITER_CALL_KINDS = ['WAITER', 'BILL', 'WATER', 'OTHER'] as const;
export type WaiterCallKind = (typeof WAITER_CALL_KINDS)[number];
export const KIND_LABEL: Record<WaiterCallKind, string> = { WAITER: 'Garson', BILL: 'Hesap', WATER: 'Su', OTHER: 'Diğer' };
const OPEN_WINDOW_MS = 12 * 3600_000;

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

type CallRow = Prisma.PosWaiterCallGetPayload<object>;

export function callView(c: CallRow) {
  return {
    id: c.id,
    tableId: c.tableId,
    tableName: c.tableName,
    ticketId: c.ticketId,
    kind: c.kind,
    kindLabel: KIND_LABEL[c.kind as WaiterCallKind] ?? c.kind,
    source: c.source,
    buttonCode: c.buttonCode,
    status: c.status,
    createdAt: c.createdAt,
    ackAt: c.ackAt,
    ackByName: c.ackByName,
    doneAt: c.doneAt,
    responseMs: c.responseMs,
  };
}

let current: PosWaiterCallsService | null = null;

/**
 * Köprüden gelen zil (BELL_PRESS): düğme kodu → masa → çağrı. Tanımsız ya da
 * arşivdeki düğmede null (köprü olayı yine de kaydeder).
 */
export interface WaiterBellDriver {
  press(accountId: string, branchId: string, code: string): ReturnType<PosWaiterCallsService['pressButton']>;
}

export const fakeWaiterBell: WaiterBellDriver = { press: pressButton };

export function pressButton(accountId: string, branchId: string, code: string) {
  if (!current) throw new Error('Garson çağrısı modülü yüklenmedi.');
  return current.pressButton(accountId, branchId, code);
}

@Injectable()
export class PosWaiterCallsService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosKitchenEventsService,
  ) {
    current = this;
  }

  /** Çağrı herkese gider, müşteri beklemez; kişinin göremediği adisyonun kimliği çıkar. */
  private async viewsFor(tx: Tx, ctx: StaffCtx, rows: CallRow[]) {
    const mine = await visibleIds(tx, ctx, rows.map((c) => c.ticketId));
    return rows.map((c) => ({ ...callView(c), ticketId: c.ticketId && mine.has(c.ticketId) ? c.ticketId : null }));
  }

  private async viewFor(tx: Tx, ctx: StaffCtx, c: CallRow) {
    return (await this.viewsFor(tx, ctx, [c]))[0];
  }

  private announce(branchId: string, action: 'CREATED' | 'ACK' | 'DONE', c: CallRow) {
    const data = { action, call: callView(c) };
    onCommit(() => this.events.publish(branchId, { type: 'waiter_call', ticketId: c.ticketId, data }));
  }

  /** Masadaki açık çağrı varsa onu döner (aynı tür); yoksa açar. */
  private async open(tx: Tx, o: { accountId: string; branchId: string; tableId: string | null; kind: string; source: 'TERMINAL' | 'QR' | 'BELL'; buttonCode?: string | null }) {
    let table: { id: string; name: string } | null = null;
    if (o.tableId) {
      const t = await tx.posTable.findUnique({ where: { id: o.tableId }, select: { id: true, name: true, branchId: true, archivedAt: true } });
      if (!t || t.branchId !== o.branchId || t.archivedAt) throw bad('POS_TABLE_NOT_FOUND', tmsg('Masa bulunamadı.'));
      table = t;
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-call:${t.id}`}, 0))`);
    }
    const dup = await tx.posWaiterCall.findFirst({ where: { branchId: o.branchId, tableId: o.tableId, kind: o.kind, status: { in: ['OPEN', 'ACK'] }, createdAt: { gte: new Date(Date.now() - OPEN_WINDOW_MS) } }, orderBy: { createdAt: 'desc' } });
    if (dup) return { call: dup, duplicate: true };
    const ticket = table ? await tx.posTicket.findFirst({ where: { tableId: table.id, status: 'OPEN' }, orderBy: { openedAt: 'asc' }, select: { id: true } }) : null;
    const call = await tx.posWaiterCall.create({ data: { accountId: o.accountId, branchId: o.branchId, tableId: table?.id ?? null, tableName: table?.name ?? null, ticketId: ticket?.id ?? null, kind: o.kind, source: o.source, buttonCode: o.buttonCode ?? null } });
    await notifyTerminals(tx, o, 'WAITER', call.id);
    this.announce(o.branchId, 'CREATED', call);
    return { call, duplicate: false };
  }

  create(ctx: StaffCtx, dto: { tableId?: string; kind?: WaiterCallKind }) {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const r = await this.open(tx, { accountId: ctx.accountId, branchId: ctx.branchId, tableId: dto.tableId ?? null, kind: dto.kind ?? 'WAITER', source: 'TERMINAL' });
      return { call: await this.viewFor(tx, ctx, r.call), duplicate: r.duplicate };
    });
  }

  async pressButton(accountId: string, branchId: string, code: string) {
    return this.db.run({ accountId }, async (tx) => {
      const b = await tx.posCallButton.findFirst({ where: { branchId, code, archivedAt: null } });
      if (!b) return null;
      await tx.posCallButton.update({ where: { id: b.id }, data: { lastPressedAt: new Date() } });
      const r = await this.open(tx, { accountId, branchId, tableId: b.tableId, kind: b.kind, source: 'BELL', buttonCode: b.code });
      return { call: callView(r.call), duplicate: r.duplicate };
    });
  }

  private async transition(ctx: StaffCtx, id: string, to: 'ACK' | 'DONE') {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const c = await tx.posWaiterCall.findUnique({ where: { id } });
      if (!c || c.branchId !== ctx.branchId) throw new NotFoundException({ statusCode: 404, code: 'POS_CALL_NOT_FOUND', message: 'Çağrı bulunamadı.' });
      if (c.status === 'DONE' || c.status === 'CANCELLED') {
        if (to === 'DONE') return { call: await this.viewFor(tx, ctx, c), changed: false };
        throw new ConflictException({ statusCode: 409, code: 'POS_CALL_CLOSED', message: 'Çağrı kapanmış.', call: await this.viewFor(tx, ctx, c) });
      }
      if (to === 'ACK' && c.status === 'ACK') return { call: await this.viewFor(tx, ctx, c), changed: false };
      const now = new Date();
      const responseMs = c.responseMs ?? now.getTime() - c.createdAt.getTime();
      const data: Prisma.PosWaiterCallUpdateInput =
        to === 'ACK' ? { status: 'ACK', ackAt: now, ackByName: ctx.staffName, responseMs } : { status: 'DONE', doneAt: now, responseMs, ...(c.ackAt ? {} : { ackAt: now, ackByName: ctx.staffName }) };
      const done = await tx.posWaiterCall.updateMany({ where: { id, status: c.status }, data: data as Prisma.PosWaiterCallUpdateManyMutationInput });
      const fresh = await tx.posWaiterCall.findUniqueOrThrow({ where: { id } });
      if (done.count) this.announce(ctx.branchId, to, fresh);
      return { call: await this.viewFor(tx, ctx, fresh), changed: done.count > 0 };
    });
  }

  ack(ctx: StaffCtx, id: string) {
    return this.transition(ctx, id, 'ACK');
  }

  done(ctx: StaffCtx, id: string) {
    return this.transition(ctx, id, 'DONE');
  }

  list(ctx: StaffCtx, status?: 'open' | 'all') {
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      const rows = await tx.posWaiterCall.findMany({
        where: { branchId: ctx.branchId, createdAt: { gte: new Date(Date.now() - OPEN_WINDOW_MS) }, ...(status === 'all' ? {} : { status: { in: ['OPEN', 'ACK'] } }) },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return { calls: await this.viewsFor(tx, ctx, rows) };
    });
  }

  /** Yanıt süresi raporu (panel): ortalama, tür ve kaynak başına. */
  report(access: Access, q: WaiterCallReportQueryDto) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 24 * 3600_000);
    if (from > to) throw bad('POS_RANGE_INVALID', tmsg('Tarih aralığı geçersiz.'));
    return this.db.run(access, async (tx) => {
      const b = await loadBranch(tx, q.branchId);
      if (!access.coversBranch('POS_MANAGE', b) && !access.coversBranch('SALES_VIEW', b)) throw new ForbiddenException('Bu şubenin raporunu görme yetkiniz yok.');
      const rows = await tx.posWaiterCall.findMany({ where: { branchId: b.id, createdAt: { gte: from, lte: to } }, select: { kind: true, source: true, responseMs: true, status: true } });
      const agg = (list: typeof rows) => {
        const answered = list.filter((r) => r.responseMs !== null);
        return { count: list.length, answered: answered.length, avgResponseMs: answered.length ? Math.round(answered.reduce((a, r) => a + r.responseMs!, 0) / answered.length) : null, maxResponseMs: answered.length ? Math.max(...answered.map((r) => r.responseMs!)) : null };
      };
      return {
        from,
        to,
        total: agg(rows),
        byKind: WAITER_CALL_KINDS.map((k) => ({ kind: k, label: KIND_LABEL[k], ...agg(rows.filter((r) => r.kind === k)) })).filter((x) => x.count),
        bySource: ['TERMINAL', 'QR', 'BELL'].map((s) => ({ source: s, ...agg(rows.filter((r) => r.source === s)) })).filter((x) => x.count),
      };
    });
  }

  // ---- Zil düğmeleri (panel) ----

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch('POS_MANAGE', b)) throw new ForbiddenException('Bu şubenin zil düğmelerini yönetme yetkiniz yok.');
    return b;
  }

  private async table(tx: Tx, branchId: string, tableId: string | null | undefined) {
    if (!tableId) return null;
    const t = await tx.posTable.findUnique({ where: { id: tableId }, select: { id: true, branchId: true, archivedAt: true } });
    if (!t || t.branchId !== branchId || t.archivedAt) throw bad('POS_TABLE_NOT_FOUND', tmsg('Masa bulunamadı.'));
    return t.id;
  }

  buttons(access: Access, q: CallButtonQueryDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, q.branchId);
      const rows = await tx.posCallButton.findMany({ where: { branchId: b.id, ...(q.archived ? {} : { archivedAt: null }) }, orderBy: [{ archivedAt: 'asc' }, { code: 'asc' }] });
      const tables = new Map((await tx.posTable.findMany({ where: { branchId: b.id }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
      return { buttons: rows.map((r) => ({ id: r.id, code: r.code, label: r.label, tableId: r.tableId, tableName: r.tableId ? (tables.get(r.tableId) ?? null) : null, kind: r.kind, lastPressedAt: r.lastPressedAt, archived: !!r.archivedAt })) };
    });
  }

  createButton(access: Access, dto: CreateCallButtonDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, dto.branchId);
      const clash = await tx.posCallButton.findUnique({ where: { branchId_code: { branchId: b.id, code: dto.code } } });
      if (clash && !clash.archivedAt) throw new ConflictException({ statusCode: 409, code: 'POS_BUTTON_CODE_TAKEN', message: tmsg('{kod} kodlu düğme zaten tanımlı.', { kod: dto.code }) });
      const data = { label: dto.label ?? null, tableId: await this.table(tx, b.id, dto.tableId), kind: dto.kind ?? 'WAITER', archivedAt: null };
      const row = clash ? await tx.posCallButton.update({ where: { id: clash.id }, data }) : await tx.posCallButton.create({ data: { accountId: access.accountId, branchId: b.id, code: dto.code, ...data } });
      return { id: row.id, code: row.code, label: row.label, tableId: row.tableId, kind: row.kind };
    });
  }

  updateButton(access: Access, id: string, dto: UpdateCallButtonDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.posCallButton.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Düğme bulunamadı.');
      await this.branch(tx, access, row.branchId);
      const data: Prisma.PosCallButtonUpdateInput = {};
      if (dto.label !== undefined) data.label = dto.label;
      if (dto.tableId !== undefined) data.tableId = await this.table(tx, row.branchId, dto.tableId);
      if (dto.kind !== undefined) data.kind = dto.kind;
      if (dto.archived !== undefined) data.archivedAt = dto.archived ? new Date() : null;
      const u = await tx.posCallButton.update({ where: { id }, data });
      return { id: u.id, code: u.code, label: u.label, tableId: u.tableId, kind: u.kind, archived: !!u.archivedAt };
    });
  }
}
