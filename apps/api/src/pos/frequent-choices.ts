/**
 * Seçenekli ürünün en çok seçilen hâlleri (Büyük + Yulaf sütü): kasada tek dokunuşla eklenir. Şubenin dün biten
 * son 30 iş gününün ödenmiş adisyonlarından; gün içinde değişmez, her satışta menü sürümü yenilenmez.
 */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';

const DAYS = 30, MOST = 3, MIN_TICKETS = 3, TTL = 60 * 60_000;
export type Choice = { optionId: string; quantity?: number }[];
const cache = new Map<string, { key: string; at: number; choices: Map<string, Choice[]> }>();

/** Ürün → en sık seçilen hâller, çoktan aza. Seçeneklerin hâlâ satıldığına kasa bakar. */
export async function frequentChoices(tx: Tx, ctx: { accountId: string; branchId: string; timezone: string }, itemIds: string[], now = new Date()): Promise<Map<string, Choice[]>> {
  if (!itemIds.length) return new Map();
  const day = localClock(now, ctx.timezone).day, key = `${day}:${[...itemIds].sort().join()}`;
  const hit = cache.get(ctx.branchId);
  if (hit && hit.key === key && now.getTime() - hit.at < TTL) return hit.choices;
  const from = addDays(day, -DAYS);
  const rows = await tx.$queryRaw<{ item: string; line: string }[]>(Prisma.sql`
    SELECT item, line FROM (
      SELECT g.*, row_number() OVER (PARTITION BY item ORDER BY n DESC, line) AS place FROM (
        SELECT l.menu_item_id AS item, (array_agg(l.id ORDER BY l.created_at DESC))[1] AS line, COUNT(DISTINCT t.id) AS n
        FROM pos_tickets t JOIN pos_ticket_lines l ON l.account_id = t.account_id AND l.ticket_id = t.id
        WHERE t.account_id = ${ctx.accountId}::uuid AND t.branch_id = ${ctx.branchId}::uuid AND t.status = 'PAID'
          AND t.business_date BETWEEN ${from}::date AND ${day}::date - 1
          AND l.parent_line_id IS NULL AND l.removed_at IS NULL AND l.config_key IS NOT NULL AND l.menu_item_id = ANY(${itemIds}::uuid[])
        GROUP BY l.menu_item_id, l.config_key HAVING COUNT(DISTINCT t.id) >= ${MIN_TICKETS}
      ) g
    ) ranked WHERE place <= ${MOST} ORDER BY item, place`);
  const picked = rows.length ? await tx.posTicketLine.findMany({
    where: { accountId: ctx.accountId, parentLineId: { in: rows.map((r) => r.line) }, optionId: { not: null } },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { parentLineId: true, optionId: true, unitQuantity: true },
  }) : [];
  const choices = new Map<string, Choice[]>();
  for (const r of rows) {
    const choice = picked.filter((p) => p.parentLineId === r.line).map((p) => ({ optionId: p.optionId!, ...(Number(p.unitQuantity ?? 1) > 1 ? { quantity: Number(p.unitQuantity) } : {}) }));
    if (choice.length) choices.set(r.item, [...(choices.get(r.item) ?? []), choice]);
  }
  cache.set(ctx.branchId, { key, at: now.getTime(), choices });
  return choices;
}
