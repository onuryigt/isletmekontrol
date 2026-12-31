/**
 * Üyenin para ve hak hareketleri (docs/sozlesme/uye-raporlari.md, son bölüm):
 * önceden ödenen ürün paketinin satışı ile kullanımı ve üyenin telefonuna kayıtlı
 * hediye kartının hareketleri. Puan hareketleri `GET /loyalty/transactions` ucundadır.
 *
 * Ayrı kayıt tutulmaz; satırlar paketin ve kartın kendi kayıtlarından okunur.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { LEDGER_READERS, ledgerScope } from '../finance/ledger-common';
import type { ActivityQueryDto } from './loyalty.dto';
import { memberMatch } from './member-search';
import { LoyaltyService, requireLoyalty } from './loyalty.service';
import type { ActivityType } from './tx-source';

export interface ActivityRow {
  id: string;
  type: ActivityType;
  at: Date;
  memberId: string;
  memberName: string;
  /** Paketin adı ya da kartın son dört hanesi. */
  name: string;
  /** Paketten alınan ürün. */
  product: string | null;
  /** Paket hakkı, işaretli. */
  quantity: number | null;
  /** Kuruş: paketin bedeli ya da kart bakiyesine etkisi (işaretli). */
  amount: number | null;
  balanceAfter: number | null;
  ticketId: string | null;
  ticketNumber: number | null;
  branchId: string | null;
  branchName: string | null;
  byName: string | null;
  note: string | null;
  /** Paket iade edildi, hak ya da yükleme geri alındı. */
  reversed: boolean;
}

@Injectable()
export class MemberActivityService {
  constructor(
    private readonly db: PrismaService,
    private readonly loyalty: LoyaltyService,
  ) {}

  list(access: Access, q: ActivityQueryDto) {
    requireLoyalty(access, ['LOYALTY_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { timezone } = await this.loyalty.assertBusiness(tx, access, q.businessId, ['LOYALTY_MANAGE']);
      const r = this.loyalty.rangeOf(timezone, q.from, q.to);
      const own = await this.loyalty.managedBranchIds(tx, access, q.businessId);
      await this.loyalty.txScope(tx, access, q.businessId, q.branchId);
      const branchIds = q.branchId ? [q.branchId] : access.coversBusiness('LOYALTY_MANAGE', q.businessId) ? null : own;
      const at = (column: Prisma.Sql) => Prisma.sql`${column} >= ${r.gte} AND ${column} < ${r.lt}`;
      const inBranch = (column: Prisma.Sql, ids: string[] | null) => (ids ? Prisma.sql`AND ${column} = ANY(${ids}::uuid[])` : Prisma.empty);
      const search = memberMatch(q.q);
      const ofMember = Prisma.sql`${q.memberId ? Prisma.sql`AND m.id = ${q.memberId}::uuid` : Prisma.empty} ${search ? Prisma.sql`AND ${search}` : Prisma.empty}`;

      const parts = [
        Prisma.sql`
          SELECT g.id, 'PACKAGE_SALE' AS type, g.created_at AS at, m.id AS member_id, m.name AS member_name, g.name, NULL::text AS product,
                 (g.quantity * floor(l.quantity))::int AS quantity,
                 (SELECT round(sum(i.total) / nullif(sum(i.quantity), 0) * l.quantity)::int FROM sale_items i
                   WHERE i.sale_id = t.sale_id AND i.product_key = l.product_key AND NOT i.treat AND NOT i.in_bundle) AS amount,
                 NULL::int AS balance_after, t.id AS ticket_id, t.number AS ticket_number, t.branch_id, t.closed_by_name AS by_name, g.note,
                 NOT (t.status = 'PAID' AND l.removed_at IS NULL AND (t.total = 0 OR t.refunded_total < t.total) AND floor(l.quantity - l.refunded_quantity) > 0) AS reversed, 0::bigint AS seq
            FROM pos_package_grants g
            JOIN loyalty_members m ON m.account_id = g.account_id AND m.id = g.member_id
            JOIN pos_ticket_lines l ON l.account_id = g.account_id AND l.id = g.line_id
            JOIN pos_tickets t ON t.account_id = l.account_id AND t.id = l.ticket_id
           WHERE g.business_id = ${q.businessId}::uuid AND ${at(Prisma.sql`g.created_at`)} ${inBranch(Prisma.sql`t.branch_id`, branchIds)} ${ofMember}`,
        Prisma.sql`
          SELECT u.id, 'PACKAGE_USE', u.package_used_at, m.id, m.name, g.name, u.name, -ceil(u.quantity)::int, NULL::int, NULL::int, t.id, t.number, t.branch_id, NULL::text, NULL::text,
                 (u.removed_at IS NOT NULL OR u.treat OR t.status = 'CANCELLED' OR u.refunded_quantity >= u.quantity), 0::bigint
            FROM pos_package_grants g
            JOIN loyalty_members m ON m.account_id = g.account_id AND m.id = g.member_id
            JOIN pos_ticket_lines u ON u.account_id = g.account_id AND u.package_grant_id = g.id
            JOIN pos_tickets t ON t.account_id = u.account_id AND t.id = u.ticket_id
           WHERE g.business_id = ${q.businessId}::uuid AND ${at(Prisma.sql`u.package_used_at`)} ${inBranch(Prisma.sql`t.branch_id`, branchIds)} ${ofMember}`,
      ];
      // Kart bakiyesi finans kaydıdır: kartları göremeyen kişi burada da görmez.
      const cards = LEDGER_READERS.some((p) => access.has(p));
      if (cards) {
        const all = LEDGER_READERS.some((p) => access.coversBusiness(p, q.businessId));
        const seen = all ? null : (await ledgerScope(tx, access, LEDGER_READERS)).branchIds;
        parts.push(Prisma.sql`
          SELECT e.id, 'CARD_' || e.kind, e.created_at, m.id, m.name, '•••• ' || right(c.number, 4), NULL::text, NULL::int, e.amount, e.balance_after, e.ticket_id, e.ticket_number, e.branch_id, e.by_name, e.note,
                 EXISTS (SELECT 1 FROM pos_gift_card_entries x WHERE x.reverses_id = e.id), e.seq
            FROM pos_gift_card_entries e
            JOIN pos_gift_cards c ON c.account_id = e.account_id AND c.id = e.card_id
            JOIN LATERAL (SELECT m.id, m.name, m.code, m.phone, m.phone_hash FROM loyalty_members m
                           WHERE m.business_id = e.business_id AND m.phone = c.phone AND m.deleted_at IS NULL
                           ORDER BY m.archived_at IS NOT NULL, m.created_at LIMIT 1) m ON true
           WHERE e.business_id = ${q.businessId}::uuid AND ${at(Prisma.sql`e.created_at`)} ${inBranch(Prisma.sql`e.branch_id`, branchIds)} ${inBranch(Prisma.sql`e.branch_id`, seen)} ${ofMember}`);
      }
      const base = Prisma.sql`SELECT * FROM (${Prisma.join(parts, ' UNION ALL ')}) x ${q.type ? Prisma.sql`WHERE x.type = ${q.type}` : Prisma.empty}`;
      const [{ total }] = await tx.$queryRaw<{ total: number }[]>(Prisma.sql`SELECT count(*)::int AS total FROM (${base}) y`);
      const items = await tx.$queryRaw<ActivityRow[]>(Prisma.sql`
        SELECT y.id::text AS id, y.type, y.at, y.member_id::text AS "memberId", y.member_name AS "memberName", y.name, y.product, y.quantity, y.amount, y.balance_after AS "balanceAfter",
               y.ticket_id::text AS "ticketId", y.ticket_number AS "ticketNumber", y.branch_id::text AS "branchId", b.name AS "branchName", y.by_name AS "byName", y.note, y.reversed
          FROM (${base}) y LEFT JOIN branches b ON b.id = y.branch_id
         ORDER BY y.at DESC, y.seq DESC, y.id LIMIT ${q.limit ?? 100} OFFSET ${q.offset ?? 0}`);
      return { total, from: r.fromDay, to: r.toDay, cards, items };
    });
  }
}
