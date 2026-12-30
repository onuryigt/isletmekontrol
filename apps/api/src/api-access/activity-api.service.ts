/**
 * Dış programın kasa ve adisyon hareketlerini okuması (docs/sozlesme/dis-personel.md).
 * Olayın ayrıntısı olduğu gibi verilmez: müşteri adı, telefon ve serbest not
 * orada durabilir. Yalnız tür, tutar, seçilen neden ve işi yapan döner.
 */
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { EVENT_LABEL } from '../pos/event-labels';
import { V1RangeQueryDto } from './api-access.dto';
import { ApiKeyContext } from './api-key.guard';
import { DataApiService, decodeCursor, localDays, page, range, tl, V1_DEFAULT_LIMIT } from './v1.service';
import { labelText } from '../i18n/label-text';

/** Kasa hareketleri: ad ve paranın yönü. Yönü olmayan satır sayım ya da kayıttır, kasadaki parayı değiştirmez. */
const CASH_KINDS: Record<string, { label: string; direction?: 'IN' | 'OUT' }> = {
  OPEN: { label: 'Kasa açılışı', direction: 'IN' },
  IN: { label: 'Kasaya giriş', direction: 'IN' },
  OUT: { label: 'Kasadan çıkış', direction: 'OUT' },
  DROP: { label: 'Kasadan teslim', direction: 'OUT' },
  EXPENSE: { label: 'Gider', direction: 'OUT' },
  EXPENSE_EDIT: { label: 'Gider düzeltmesi' },
  EXPENSE_DELETE: { label: 'Gider silindi', direction: 'IN' },
  HANDOVER: { label: 'Kasa devri' },
  COURIER: { label: 'Kurye nakdi bu kasaya alındı' },
  COUNT: { label: 'Ara sayım' },
  X: { label: 'Ara rapor' },
  TILL_CLOSE: { label: 'Kasa kapanışı' },
  Z: { label: 'Gün sonu' },
  DAY_REOPEN: { label: 'Gün yeniden açıldı' },
  RESOLVE: { label: 'Eşleşmeyen satış açıklandı' },
};

const reasonOf = (payload: Prisma.JsonValue) => {
  const r = (payload as { reason?: unknown } | null)?.reason;
  return typeof r === 'string' && r ? r : null;
};

@Injectable()
export class ActivityApiService {
  constructor(private readonly api: DataApiService) {}

  cash(key: ApiKeyContext, q: V1RangeQueryDto) {
    return this.read(key, q, async (tx, days, after, take) => {
      const rows = await tx.posCashMovement.findMany({
        where: { AND: [{ OR: days }, after] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, branchId: true, sessionId: true, memberId: true, actor: true, kind: true, amount: true, reason: true, createdAt: true },
      });
      return rows.map((m) => ({
        id: m.id,
        branchId: m.branchId,
        sessionId: m.sessionId,
        membershipId: m.memberId,
        staffName: m.actor,
        kind: m.kind,
        label: CASH_KINDS[m.kind]?.label ?? m.kind,
        direction: CASH_KINDS[m.kind]?.direction ?? null,
        amount: tl(m.amount),
        reason: m.reason,
        at: m.createdAt,
      }));
    });
  }

  tickets(key: ApiKeyContext, q: V1RangeQueryDto) {
    return this.read(key, q, async (tx, days, after, take) => {
      const rows = await tx.posTicketEvent.findMany({
        where: { AND: [{ OR: days.map(({ branchId, createdAt }) => ({ createdAt, ticket: { branchId } })) }, after] },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: { id: true, ticketId: true, type: true, amount: true, payload: true, membershipId: true, actorName: true, terminalId: true, offline: true, clientAt: true, createdAt: true, ticket: { select: { branchId: true, number: true } } },
      });
      return rows.map((e) => ({
        id: e.id,
        ticketId: e.ticketId,
        number: e.ticket.number,
        branchId: e.ticket.branchId,
        terminalId: e.terminalId,
        membershipId: e.membershipId,
        staffName: e.actorName,
        type: e.type,
        label: labelText(EVENT_LABEL[e.type]) ?? e.type,
        amount: tl(e.amount),
        reason: reasonOf(e.payload),
        offline: e.offline,
        /** Kesintide yapılan işlemin cihazdaki anı. */
        deviceAt: e.clientAt,
        at: e.createdAt,
      }));
    });
  }

  private read<T extends { id: string; branchId: string; at: Date }>(
    key: ApiKeyContext,
    q: V1RangeQueryDto,
    load: (tx: Tx, days: { branchId: { in: string[] }; createdAt: { gte: Date; lt: Date } }[], after: { OR?: object[] }, take: number) => Promise<T[]>,
  ) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    range(q);
    return this.api.run(key, ['POS'], async (tx) => {
      const scope = await this.api.branchFilter(tx, key, q.branchId, 'POS');
      const after = cursor?.at ? { OR: [{ createdAt: { gt: cursor.at } }, { createdAt: cursor.at, id: { gt: cursor.id } }] } : {};
      const p = page(await load(tx, await localDays(tx, key.accountId, 'createdAt', q, scope), after, limit + 1), limit, (r) => r.at);
      const branches = await tx.branch.findMany({ where: { id: { in: [...new Set(p.items.map((r) => r.branchId))] } }, select: { id: true, business: { select: { currency: true } } } });
      const currency = new Map(branches.map((b) => [b.id, b.business.currency]));
      return { items: p.items.map(({ at, ...r }) => ({ ...r, currency: currency.get(r.branchId) ?? 'TRY', at })), nextCursor: p.nextCursor };
    });
  }
}
