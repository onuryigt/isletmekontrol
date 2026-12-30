/**
 * "Yanında öner" listesi boş olan ürünlere, birlikte satılanlardan toplu öneri.
 * Liste yalnız önerir; kişi seçip onaylamadan yazılmaz. O arada listesi dolan
 * ürün atlanır: elle girilen öneri ezilmez.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { auditMany } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { openBusiness } from './bulk-selection';
import type { SuggestionFillDto } from './catalog-bulk.dto';
import { TOGETHER_DAYS, TOGETHER_MIN } from './menu-insights.service';
import { lockItems } from './price-writer';
import { writeSuggestions } from './qr/suggestions';

const PERM = 'POS_MANAGE';
/** Ürün başına en çok bu kadar öneri; ürünün adisyonlarının en az yüzde onunda birlikte görülmüş olmalı. */
const PER_ITEM = 3;
const MIN_SHARE_BP = 1000;
/** İşletmenin en yeni bu kadar adisyonuna bakılır. */
const TICKETS = 20_000;

@Injectable()
export class PosSuggestionFillService {
  constructor(private readonly db: PrismaService) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
  }

  list(access: Access, businessId: string, now = new Date()) {
    this.assertBusiness(access, businessId);
    return this.db.run(access, async (tx) => {
      await openBusiness(tx, businessId);
      const since = new Date(now.getTime() - TOGETHER_DAYS * 86_400_000);
      const rows = await tx.$queryRaw<{ item_id: string; other_id: string; together: bigint; tickets: bigint }[]>(Prisma.sql`
        WITH base AS MATERIALIZED (
          SELECT id FROM pos_tickets WHERE business_id = ${businessId}::uuid AND status = 'PAID' AND closed_at >= ${since} ORDER BY closed_at DESC LIMIT ${TICKETS}
        ), sold AS MATERIALIZED (
          SELECT DISTINCT l.ticket_id, l.menu_item_id FROM base JOIN pos_ticket_lines l ON l.ticket_id = base.id
          JOIN pos_menu_items i ON i.id = l.menu_item_id AND i.active AND i.archived_at IS NULL
          WHERE l.parent_line_id IS NULL AND l.removed_at IS NULL
        ), counts AS (SELECT menu_item_id, COUNT(*) AS n FROM sold GROUP BY 1),
        pairs AS (
          SELECT a.menu_item_id AS item_id, b.menu_item_id AS other_id, COUNT(*) AS together
          FROM sold a JOIN sold b ON b.ticket_id = a.ticket_id AND b.menu_item_id <> a.menu_item_id
          WHERE NOT EXISTS (SELECT 1 FROM pos_item_suggestions s WHERE s.item_id = a.menu_item_id)
          GROUP BY 1, 2 HAVING COUNT(*) >= ${TOGETHER_MIN}
        ), ranked AS (
          SELECT p.*, c.n AS tickets, ROW_NUMBER() OVER (PARTITION BY p.item_id ORDER BY p.together DESC, p.other_id) AS place
          FROM pairs p JOIN counts c ON c.menu_item_id = p.item_id JOIN pos_menu_items o ON o.id = p.other_id AND NOT o.open_price
          WHERE p.together * 10000 >= c.n * ${MIN_SHARE_BP}
        )
        SELECT item_id, other_id, together, tickets FROM ranked WHERE place <= ${PER_ITEM} ORDER BY tickets DESC, item_id, place LIMIT ${500 * PER_ITEM}`);
      const items = new Map<string, { itemId: string; tickets: number; suggest: { itemId: string; tickets: number; shareBp: number }[] }>();
      for (const r of rows) {
        const tickets = Number(r.tickets), together = Number(r.together);
        if (!items.has(r.item_id)) items.set(r.item_id, { itemId: r.item_id, tickets, suggest: [] });
        items.get(r.item_id)!.suggest.push({ itemId: r.other_id, tickets: together, shareBp: Math.round((together / tickets) * 10_000) });
      }
      return { days: TOGETHER_DAYS, items: [...items.values()].slice(0, 500) };
    });
  }

  apply(access: Access, dto: SuggestionFillDto) {
    this.assertBusiness(access, dto.businessId);
    return this.db.run(access, async (tx) => {
      await openBusiness(tx, dto.businessId);
      const ids = dto.items.map((i) => i.itemId.toLowerCase());
      await lockItems(tx, access.accountId, ids);
      const rows = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, id: { in: ids } }, select: { id: true, name: true, accountId: true, businessId: true, archivedAt: true, suggestions: { select: { id: true }, take: 1 } } });
      if (rows.length !== ids.length) throw new NotFoundException('Ürün bulunamadı.');
      const open = rows.filter((r) => !r.archivedAt && !r.suggestions.length);
      const wanted = new Map(dto.items.map((i) => [i.itemId.toLowerCase(), i.suggestedItemIds]));
      const saved: { row: (typeof rows)[number]; after: string[] }[] = [];
      for (const row of open) saved.push({ row, after: (await writeSuggestions(tx, row, wanted.get(row.id)!)).after });
      await auditMany(tx, access, saved.map(({ row, after }) => ({ action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: row.id, meta: { name: row.name, bulk: 'suggestions', suggestedItemIds: after } })));
      return { updated: saved.length, skipped: rows.length - saved.length };
    }, { timeoutMs: 60_000 });
  }
}
