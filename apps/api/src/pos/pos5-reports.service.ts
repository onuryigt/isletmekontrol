/**
 * POS-5 raporları (panel, SALES_VIEW): Puan ile satışlar (Kardo D·P13),
 * İkram ve Personel — Personel sekmesi karşılığı personel tüketimi (D·P12;
 * stok modülü açıkken reçete maliyeti), Loyalty ürünleri (D·P15: ürün,
 * kategori, adet, toplam sadakat indirimi, ürün cirosuna oranı) ve cari
 * bakiyeleri (vadesi geçmiş).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { localStamp } from '../reports/local-stamp';
import { isModuleEnabled } from '../modules/module-state';
import { COST_PERMISSION_NOTE, seesCost } from '../stock/cost-access';
import { recipeCost } from '../stock/stock-calc';
import { loadRecipeData, toShape } from '../stock/stock-recipe-data';
import { tl } from '../finance/ledger-common';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { localizedTableFile } from './export-lang';
import { dayIn } from '../workforce/dates';
import { accountSummaries, DEFAULT_TERM_DAYS } from './accounts';
import { allocate, lineTotal } from './money';
import type { AllocationRow } from './payment-kinds';
import type { PaymentReportQueryDto } from './pos5-extras.dto';
import type { StaffItem } from './staff-points';
import { trMatch } from '../db/tr-search';

const PERM = 'SALES_VIEW';
const DEFAULT_DAYS = 30;
const MAX_ROWS = 5000;
const COST_NOTE = 'Maliyet, stok modülü açıkken ürünün reçetesinden hesaplanır.';

@Injectable()
export class PosStaffAccountReportsService {
  constructor(private readonly db: PrismaService) {}

  /** Görülebilen şubeler ve tarih aralığı (işletmenin saat diliminde, iki uç dahil). */
  private async scope(tx: Tx, access: Access, q: PaymentReportQueryDto) {
    const business = await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true, name: true, timezone: true } });
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    const branches = await tx.branch.findMany({ where: { businessId: q.businessId }, select: { id: true, businessId: true, name: true } });
    const allowed = branches.filter((b) => access.coversBranch(PERM, b) && (!q.branchId || b.id === q.branchId));
    if (!allowed.length) throw new ForbiddenException('Bu işletmenin satış raporlarını görme yetkiniz yok.');
    const tz = business.timezone ?? 'Europe/Istanbul';
    const to = q.to ?? dayIn(new Date(), tz);
    const from = q.from ?? dayIn(new Date(zonedInstant(to, 0, tz).getTime() - (DEFAULT_DAYS - 1) * 86_400_000), tz);
    return {
      business,
      tz,
      from,
      to,
      start: zonedInstant(from, 0, tz),
      end: zonedInstant(to, 24 * 60, tz),
      branchIds: allowed.map((b) => b.id),
      branches: allowed,
      branchName: new Map(branches.map((b) => [b.id, b.name])),
      wholeBusiness: allowed.length === branches.length && !q.branchId,
    };
  }

  private async spends(tx: Tx, s: Awaited<ReturnType<PosStaffAccountReportsService['scope']>>, q: PaymentReportQueryDto) {
    return tx.posStaffPointTx.findMany({
      where: { businessId: q.businessId, kind: 'SPEND', reversedAt: null, branchId: { in: s.branchIds }, createdAt: { gte: s.start, lt: s.end }, ...(q.membershipId ? { membershipId: q.membershipId } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_ROWS,
    });
  }

  /** Puan ile satışlar: tarih, personel, ürün, adet, puan, liste değeri. */
  pointSales(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      const txs = await this.spends(tx, s, q);
      const tickets = await tx.posTicket.findMany({
        where: { businessId: q.businessId, branchId: { in: s.branchIds }, id: { in: txs.flatMap(t => t.ticketId ? [t.ticketId] : []) } },
        select: { id: true, saleId: true },
      });
      const receipts = new Map(tickets.map(t => [t.id, t.saleId]));
      const rows = txs.flatMap((t) =>
        ((t.items as unknown as StaffItem[]) ?? [])
          .filter((i) => !q.menuItemId || i.menuItemId === q.menuItemId)
          .map((i) => ({
            date: dayIn(t.createdAt, s.tz),
            createdAt: t.createdAt,
            membershipId: t.membershipId,
            staffName: t.staffName,
            branchName: t.branchId ? (s.branchName.get(t.branchId) ?? null) : null,
            ticketId: t.ticketId,
            saleId: t.ticketId ? receipts.get(t.ticketId) : null,
            ticketNumber: t.ticketNumber,
            menuItemId: i.menuItemId,
            name: i.name,
            categoryName: i.categoryName,
            quantity: i.quantity,
            points: i.points,
            listValue: i.listValue ?? i.amount,
            amount: i.amount,
            byName: t.byName,
          })),
      );
      return {
        from: s.from,
        to: s.to,
        rows: rows.reverse(),
        totals: { count: rows.length, quantity: rows.reduce((a, r) => a + r.quantity, 0), points: rows.reduce((a, r) => a + r.points, 0), listValue: rows.reduce((a, r) => a + r.listValue, 0), amount: rows.reduce((a, r) => a + r.amount, 0) },
        truncated: txs.length >= MAX_ROWS,
      };
    });
  }

  /**
   * t-rapor2: sadakat puanıyla satışlar. Müşterinin puan kullandığı her fişin kalemleri;
   * kullanılan puan ve puanla yapılan indirim kalemlere tutarlarına göre paylaştırılır
   * (fiş toplamı korunur). Personel puanı ayrı sekmededir (pointSales).
   */
  loyaltyPointSales(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      const redeems = await tx.loyaltyTransaction.findMany({
        where: { businessId: q.businessId, kind: 'REDEEM', reversedAt: null, saleId: { not: null }, branchId: { in: s.branchIds }, createdAt: { gte: s.start, lt: s.end } },
        select: { saleId: true, points: true, amount: true, createdAt: true, branchId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_ROWS,
      });
      const saleIds = [...new Set(redeems.map((r) => r.saleId!))];
      const [items, sales] = saleIds.length
        ? await Promise.all([
            tx.saleItem.findMany({ where: { saleId: { in: saleIds }, treat: false }, select: { saleId: true, name: true, category: true, quantity: true, total: true, productKey: true, categoryId: true }, orderBy: { id: 'asc' } }),
            tx.sale.findMany({ where: { id: { in: saleIds }, branchId: { in: s.branchIds } }, select: { id: true, receiptNo: true, externalId: true } }),
          ])
        : [[], []];
      const receipt = new Map(sales.map((x) => [x.id, x.receiptNo ?? x.externalId]));
      const linesOf = new Map<string, typeof items>();
      for (const i of items) linesOf.set(i.saleId, [...(linesOf.get(i.saleId) ?? []), i]);
      const rows = redeems.flatMap((r) => {
        if (!receipt.has(r.saleId!)) return [];
        const lines = (linesOf.get(r.saleId!) ?? []).filter((l) => !q.categoryId || l.categoryId === q.categoryId);
        if (!lines.length) return [];
        const weights = lines.map((l) => Math.max(0, l.total));
        const points = allocate(Math.abs(r.points), weights);
        const discount = allocate(Math.abs(r.amount ?? 0), weights);
        return lines.map((l, k) => ({
          date: dayIn(r.createdAt, s.tz),
          createdAt: r.createdAt,
          branchName: r.branchId ? (s.branchName.get(r.branchId) ?? null) : null,
          saleId: r.saleId,
          ticketNumber: receipt.get(r.saleId!) ?? null,
          name: l.name,
          categoryName: l.category,
          quantity: Number(l.quantity),
          points: points[k],
          discount: discount[k],
          amount: l.total,
        }));
      });
      // Ürün özeti: ürün × adet × puan.
      const byProduct = new Map<string, { name: string; categoryName: string | null; quantity: number; points: number; discount: number; receipts: Set<string> }>();
      for (const r of rows) {
        const p = byProduct.get(r.name) ?? { name: r.name, categoryName: r.categoryName, quantity: 0, points: 0, discount: 0, receipts: new Set<string>() };
        p.quantity += r.quantity;
        p.points += r.points;
        p.discount += r.discount;
        p.receipts.add(String(r.saleId));
        byProduct.set(r.name, p);
      }
      return {
        from: s.from,
        to: s.to,
        rows: rows.reverse(),
        products: [...byProduct.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'tr')).map((p) => ({ name: p.name, categoryName: p.categoryName, quantity: Math.round(p.quantity * 1000) / 1000, points: p.points, discount: p.discount, receipts: p.receipts.size })),
        totals: { count: rows.length, receipts: new Set(rows.map((r) => r.saleId)).size, quantity: Math.round(rows.reduce((a, r) => a + r.quantity, 0) * 1000) / 1000, points: rows.reduce((a, r) => a + r.points, 0), discount: rows.reduce((a, r) => a + r.discount, 0), amount: rows.reduce((a, r) => a + r.amount, 0) },
        truncated: redeems.length >= MAX_ROWS,
        note: 'Puan ve indirim, fişteki kalemlere tutarlarına göre paylaştırılır; ikram kalemleri dışarıda kalır.',
      };
    });
  }

  /** Personel tüketimi: kişi / ürün / gün kırılımı; ciroya girmez, liste değeri ve (varsa) reçete maliyetiyle. */
  staffConsumption(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      if (s.from > s.to || Date.parse(s.to) - Date.parse(s.from) >= 365 * 86_400_000) {
        throw new BadRequestException('Personel tüketimi aralığı 1 ile 365 gün arasında olmalı.');
      }
      const txs = await this.spends(tx, s, q);
      const flat = txs.flatMap((t) => ((t.items as unknown as StaffItem[]) ?? []).filter((i) => !q.menuItemId || i.menuItemId === q.menuItemId).map((i) => ({ t, i })));
      // Reçete maliyeti (birim, kuruş): yalnız stok modülü açıkken ve kişi bu şubelerin hepsinde stok değerini görebiliyorsa.
      const moduleOn = await isModuleEnabled(tx, 'STOCK');
      const stockOn = moduleOn && seesCost(access, s.branches);
      const unitCost = new Map<string, number | null>();
      if (stockOn && flat.length) {
        const data = await loadRecipeData(tx, q.businessId);
        const items = await tx.posMenuItem.findMany({ where: { id: { in: [...new Set(flat.map((f) => f.i.menuItemId))] } }, select: { id: true, productKey: true } });
        for (const it of items) {
          const r = data.menuByKey.get(it.productKey);
          unitCost.set(it.id, r && !r.ignored && r.lines.length ? recipeCost(toShape(r), data.lookup).cost : null);
        }
      }
      const groupBy = q.groupBy ?? 'STAFF';
      const groups = new Map<string, { key: string; label: string; quantity: number; points: number; listValue: number; cost: number | null; costMissing: boolean; tickets: Set<string> }>();
      for (const { t, i } of flat) {
        const key = groupBy === 'STAFF' ? t.membershipId : groupBy === 'ITEM' ? i.menuItemId : dayIn(t.createdAt, s.tz);
        const label = groupBy === 'STAFF' ? t.staffName : groupBy === 'ITEM' ? i.name : key;
        const g = groups.get(key) ?? { key, label, quantity: 0, points: 0, listValue: 0, cost: stockOn ? 0 : null, costMissing: false, tickets: new Set<string>() };
        g.quantity += i.quantity;
        g.points += i.points;
        g.listValue += i.listValue ?? i.amount;
        if (t.ticketId) g.tickets.add(t.ticketId);
        const uc = unitCost.get(i.menuItemId);
        if (g.cost !== null) {
          if (uc === null || uc === undefined) g.costMissing = true;
          else g.cost += Math.round(uc * portionsOf(i));
        }
        groups.set(key, g);
      }
      const rows = [...groups.values()]
        .map((g) => ({ key: g.key, label: g.label, quantity: Math.round(g.quantity * 1000) / 1000, points: g.points, listValue: g.listValue, cost: g.cost, costIncomplete: g.costMissing, ticketCount: g.tickets.size }))
        .sort((a, b) => (groupBy === 'DAY' ? b.key.localeCompare(a.key) : b.listValue - a.listValue || a.label.localeCompare(b.label, 'tr') || a.key.localeCompare(b.key)));
      const detail = flat.map(({ t, i }) => ({
        date: dayIn(t.createdAt, s.tz),
        createdAt: t.createdAt,
        staffName: t.staffName,
        membershipId: t.membershipId,
        ticketNumber: t.ticketNumber,
        name: i.name,
        quantity: i.quantity,
        points: i.points,
        listValue: i.listValue ?? i.amount,
        cost: stockOn ? (unitCost.get(i.menuItemId) != null ? Math.round((unitCost.get(i.menuItemId) as number) * portionsOf(i)) : null) : null,
      }));
      return {
        from: s.from,
        to: s.to,
        groupBy,
        costAvailable: stockOn,
        note: stockOn ? null : moduleOn ? COST_PERMISSION_NOTE : COST_NOTE,
        rows,
        detail: detail.reverse(),
        totals: {
          quantity: Math.round(rows.reduce((a, r) => a + r.quantity, 0) * 1000) / 1000,
          points: rows.reduce((a, r) => a + r.points, 0),
          listValue: rows.reduce((a, r) => a + r.listValue, 0),
          cost: stockOn ? rows.reduce((a, r) => a + (r.cost ?? 0), 0) : null,
          revenue: 0,
        },
        truncated: txs.length >= MAX_ROWS,
      };
    });
  }

  /** Adres değiştiğinde eski izin yeni adrese taşınmaz. Arama da yalnız görünür alanda yapılır. */
  loyaltyCards(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async tx => {
      const s = await this.scope(tx, access, q);
      if (!access.coversBusiness('LOYALTY_MANAGE', q.businessId) || !await isModuleEnabled(tx, 'LOYALTY')) {
        throw new ForbiddenException('Bu işletmenin sadakat kartlarına erişiminiz yok.');
      }
      const rows = await tx.$queryRaw(Prisma.sql`
        WITH cards AS (
          SELECT m.id, m.name AS customer, m.code,
            CASE WHEN c.campaign_allowed AND c.verified_at IS NOT NULL THEN p.email END AS email,
            CASE WHEN c.member_id IS NULL THEN 'unknown' WHEN c.verified_at IS NOT NULL THEN 'yes' ELSE 'no' END AS verified,
            CASE WHEN c.campaign_allowed IS NULL THEN 'unknown' WHEN c.campaign_allowed THEN 'yes' ELSE 'no' END AS campaign
          FROM loyalty_members m
          LEFT JOIN ledger_parties p ON p.id=m.party_id AND p.account_id=m.account_id AND p.business_id=m.business_id
            AND p.is_customer AND p.archived_at IS NULL AND btrim(p.email)<>''
          LEFT JOIN pos_loyalty_email_consents c ON c.account_id=m.account_id AND c.member_id=m.id
            AND c.email_digest=encode(sha256(convert_to(lower(btrim(p.email)), 'UTF8')), 'hex')
          WHERE m.account_id=${access.accountId}::uuid AND m.business_id=${q.businessId}::uuid AND m.deleted_at IS NULL
            AND (${s.wholeBusiness} OR EXISTS (SELECT 1 FROM loyalty_transactions a WHERE a.account_id=m.account_id
              AND a.business_id=m.business_id AND a.member_id=m.id AND a.branch_id=ANY(${s.branchIds}::uuid[])))
        )
        SELECT * FROM cards WHERE (${!q.verified} OR verified=${q.verified ?? ''})
          AND (${!q.campaign} OR campaign=${q.campaign ?? ''})
          AND ${trMatch(Prisma.sql`(customer || ' ' || code || ' ' || COALESCE(email,''))`, q.q ?? '')}
        ORDER BY customer, id`);
      return { rows };
    });
  }

  /** Bekleyen ve başarısız kullanımların bakiye hareketi olmaz. Telefonu yalnız aramada kullan. */
  loyaltyActivity(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      const branches = s.branchIds.filter(id => access.coversBranch('LOYALTY_MANAGE', { id, businessId: q.businessId }));
      if (!branches.length || !await isModuleEnabled(tx, 'LOYALTY')) throw new ForbiddenException('Sadakat hareketlerine erişiminiz yok.');
      if (s.from > s.to || Date.parse(s.to) - Date.parse(s.from) >= 366 * 86400000) {
        throw new BadRequestException('Sadakat aralığı 1 ile 366 gün arasında olmalı.');
      }
      const term = q.q?.trim() ?? '';
      const digits = /^[+()0-9 -]+$/.test(term) ? term.replace(/[^0-9]/g, '') : '';
      const rows = await tx.$queryRaw(Prisma.sql`
        WITH movements AS (
          SELECT a.id, a.member_id, a.sale_id, a.created_at, a.amount, a.points,
            CASE a.kind WHEN 'EARN' THEN 'Kazanım' WHEN 'REDEEM' THEN 'Kullanım'
              WHEN 'EXPIRE' THEN 'Süre dolumu' ELSE 'Düzeltme' END AS kind,
            CASE WHEN a.reversed_at IS NULL THEN 'SUCCESS' ELSE 'VOIDED' END AS status
          FROM loyalty_transactions a
          WHERE a.account_id=${access.accountId}::uuid AND a.business_id=${q.businessId}::uuid
            AND (a.branch_id=ANY(${branches}::uuid[]) OR (a.branch_id IS NULL AND ${s.wholeBusiness && access.coversBusiness('LOYALTY_MANAGE', q.businessId)}))
            AND a.created_at>=${s.start} AND a.created_at<${s.end}
          UNION ALL
          SELECT p.id, p.loyalty_member_id, t.sale_id, p.created_at, p.amount, NULL, 'Kullanım', p.status
          FROM pos_ticket_payments p JOIN pos_tickets t ON t.account_id=p.account_id AND t.id=p.ticket_id
          WHERE p.account_id=${access.accountId}::uuid AND t.business_id=${q.businessId}::uuid
            AND t.branch_id=ANY(${branches}::uuid[]) AND p.kind='LOYALTY' AND p.status IN ('FAILED','PENDING')
            AND p.created_at>=${s.start} AND p.created_at<${s.end}
        )
        SELECT a.id, a.sale_id AS "saleId", a.created_at AS "createdAt", a.amount, a.points, a.kind, a.status,
          COALESCE(m.name,'Anonim') AS customer
        FROM movements a LEFT JOIN loyalty_members m ON m.id=a.member_id AND m.account_id=${access.accountId}::uuid
          AND m.business_id=${q.businessId}::uuid AND m.deleted_at IS NULL
        WHERE (${!q.status} OR a.status=${q.status ?? ''}) AND (
          ${trMatch(Prisma.sql`COALESCE(m.name,'Anonim')`, term)} OR (${!!digits} AND strpos(m.phone,${digits})>0))
        ORDER BY a.created_at DESC, a.id`);
      return { rows };
    });
  }

  /** Fiş bir defa sayılır. Sonradan iade edilen puan, ilk indirimden ayrı gösterilir. */
  loyaltyTickets(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      if (s.from > s.to || Date.parse(s.to) - Date.parse(s.from) >= 366 * 86400000) {
        throw new BadRequestException('Sadakat aralığı 1 ile 366 gün arasında olmalı.');
      }
      const rows = await tx.$queryRaw<LoyaltyReceipt[]>(Prisma.sql`
        WITH receipts AS (
          SELECT t.id, t.number AS "ticketNumber", f.id AS "saleId", f.sold_at AS "createdAt",
            b.name AS "branchName", f.total AS amount, f.discount_total AS "receiptDiscount",
            string_agg(DISTINCT COALESCE(m.name, 'Anonim'), ', ') AS customer,
            string_agg(DISTINCT CASE e.mode WHEN 'POINTS' THEN 'Puan' WHEN 'STAMP' THEN 'Damga'
              WHEN 'DISCOUNT' THEN 'İndirim' ELSE CASE p.mode
                WHEN 'FULL' THEN 'Tamamı' WHEN 'AMOUNT' THEN 'Tutar' WHEN 'ITEMS' THEN 'Kalem' WHEN 'SPLIT' THEN 'Pay' ELSE p.mode END END, ', ') AS mode,
            SUM(p.amount)::float8 AS discount, SUM(p.refunded_amount)::float8 AS refunded
          FROM sales f
          JOIN branches b ON b.account_id=f.account_id AND b.id=f.branch_id
          JOIN pos_tickets t ON t.account_id=f.account_id AND t.sale_id=f.id AND t.branch_id=f.branch_id AND t.business_id=f.business_id
          JOIN pos_ticket_payments p ON p.account_id=t.account_id AND p.ticket_id=t.id AND p.kind='LOYALTY' AND p.status='SUCCESS'
          LEFT JOIN loyalty_members m ON m.account_id=t.account_id AND m.business_id=t.business_id AND m.id=p.loyalty_member_id AND m.deleted_at IS NULL
          LEFT JOIN LATERAL (
            SELECT payload->>'programType' AS mode FROM pos_ticket_events
            WHERE account_id=t.account_id AND ticket_id=t.id AND payload->>'paymentId'=p.id::text AND payload ? 'programType'
            ORDER BY version_after DESC LIMIT 1
          ) e ON true
          WHERE f.account_id=${access.accountId}::uuid AND f.business_id=${q.businessId}::uuid
            AND f.branch_id=ANY(${s.branchIds}::uuid[]) AND f.status='COMPLETED' AND f.type='SALE'
            AND f.business_date BETWEEN ${s.from}::date AND ${s.to}::date
          GROUP BY t.id, f.id, b.name
        )
        SELECT * FROM receipts WHERE ${trMatch(Prisma.sql`(customer || ' #' || "ticketNumber")`, q.q ?? '')}
        ORDER BY "createdAt" DESC, id`);
      return { from: s.from, to: s.to, timeZone: s.tz, rows, totals: loyaltyTotals(rows) };
    });
  }

  /** Loyalty ürünleri: ürün, kategori, adet, toplam sadakat indirimi ve ürün cirosuna oranı. */
  loyaltyProducts(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, q);
      // Adisyon defteriyle aynı iş gününü kullan. Gece yarısını aşan ödeme başka güne kaymasın.
      const paidTickets = {
        businessId: q.businessId, branchId: { in: s.branchIds }, status: 'PAID' as const,
        saleId: { not: null }, businessDate: { gte: new Date(s.from), lte: new Date(s.to) },
      };
      const pays = await tx.posTicketPayment.findMany({
        where: { kind: 'LOYALTY', status: 'SUCCESS', ticket: paidTickets },
        select: { id: true, amount: true, refundedAmount: true, allocation: true, ticketId: true },
      });
      const lineIds = pays.flatMap((p) => ((p.allocation as unknown as AllocationRow[]) ?? []).map((a) => a.lineId).filter(id => id !== 'SERVICE'));
      const lines = lineIds.length ? await tx.posTicketLine.findMany({ where: { id: { in: lineIds }, ticket: paidTickets }, select: { id: true, quantity: true, menuItemId: true, name: true } }) : [];
      const lineOf = new Map(lines.map((l) => [l.id, l]));
      const itemIds = [...new Set([...lines.map((l) => l.menuItemId), ...pays.flatMap((p) => ((p.allocation as unknown as AllocationRow[]) ?? []).map((a) => a.menuItemId))].filter((x): x is string => !!x))];
      const items = itemIds.length ? await tx.posMenuItem.findMany({ where: { businessId: q.businessId, id: { in: itemIds } }, select: { id: true, name: true, menuCategoryId: true, menuCategory: { select: { name: true } } } }) : [];
      const itemOf = new Map(items.map((i) => [i.id, i]));
      const groups = new Map<string, { menuItemId: string | null; name: string; categoryId: string | null; categoryName: string | null; quantity: number; discount: number; tickets: Set<string> }>();
      for (const p of pays) {
        const allocations = (p.allocation as unknown as AllocationRow[]) ?? [];
        if (!allocations.length) allocations.push({ lineId: '', name: 'Dağıtılmamış indirim', menuItemId: null, categoryName: null, quantity: 0, amount: p.amount });
        const shares = allocate(p.amount - p.refundedAmount, allocations.map(a => a.amount));
        for (const [index, a] of allocations.entries()) {
          const line = lineOf.get(a.lineId);
          const itemId = a.menuItemId ?? line?.menuItemId ?? null;
          const it = itemId ? itemOf.get(itemId) : undefined;
          if (q.categoryId && it?.menuCategoryId !== q.categoryId) continue;
          if (q.menuItemId && itemId !== q.menuItemId) continue;
          const key = itemId ?? `name:${a.name}`;
          const g = groups.get(key) ?? { menuItemId: itemId, name: it?.name ?? a.name, categoryId: it?.menuCategoryId ?? null, categoryName: it?.menuCategory?.name ?? a.categoryName ?? null, quantity: 0, discount: 0, tickets: new Set<string>() };
          g.quantity += a.quantity ?? (line ? Number(line.quantity) : a.lineId === 'SERVICE' ? 0 : 1);
          g.discount += shares[index];
          g.tickets.add(p.ticketId);
          groups.set(key, g);
        }
      }
      // Ürün cirosu: aynı aralıkta ödenmiş adisyonlardaki kalemlerin liste tutarı.
      const ids = [...groups.values()].map((g) => g.menuItemId).filter((x): x is string => !!x);
      const sold = ids.length
        ? await tx.posTicketLine.findMany({
            where: { menuItemId: { in: ids }, parentLineId: null, removedAt: null, ticket: paidTickets },
            select: { menuItemId: true, unitPrice: true, quantity: true, treat: true },
          })
        : [];
      const revenue = new Map<string, number>();
      for (const l of sold) if (!l.treat) revenue.set(l.menuItemId as string, (revenue.get(l.menuItemId as string) ?? 0) + lineTotal(l.unitPrice, Number(l.quantity)));
      const rows = [...groups.values()]
        .map((g) => {
          const rev = g.menuItemId ? (revenue.get(g.menuItemId) ?? 0) : 0;
          return { menuItemId: g.menuItemId, name: g.name, categoryId: g.categoryId, categoryName: g.categoryName, quantity: Math.round(g.quantity * 1000) / 1000, discount: g.discount, ticketCount: g.tickets.size, productRevenue: rev, ratio: rev > 0 ? Math.round((g.discount * 1000) / rev) / 10 : null };
        })
        .sort((a, b) => b.discount - a.discount || a.name.localeCompare(b.name, 'tr') || (a.menuItemId ?? '').localeCompare(b.menuItemId ?? ''));
      const totalDiscount = rows.reduce((a, r) => a + r.discount, 0);
      const totalRevenue = rows.reduce((a, r) => a + r.productRevenue, 0);
      const categories = await tx.posMenuCategory.findMany({ where: { businessId: q.businessId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
      return {
        from: s.from,
        to: s.to,
        rows,
        categories,
        totals: { quantity: Math.round(rows.reduce((a, r) => a + r.quantity, 0) * 1000) / 1000, discount: totalDiscount, productRevenue: totalRevenue, ratio: totalRevenue > 0 ? Math.round((totalDiscount * 1000) / totalRevenue) / 10 : null },
      };
    });
  }

  /** Cari bakiyeleri: satış ekranı carileri, bakiye, limit, vadesi geçmiş. */
  accounts(access: Access, q: PaymentReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.scope(tx, access, { ...q, branchId: undefined, from: undefined, to: undefined });
      const parties = await tx.ledgerParty.findMany({ where: { businessId: q.businessId, posAccount: true }, orderBy: { name: 'asc' }, take: MAX_ROWS });
      const sums = await accountSummaries(tx, parties);
      const rows = parties
        .map((p) => {
          const x = sums.get(p.id)!;
          return {
            partyId: p.id,
            name: p.name,
            phone: p.phone,
            archived: !!p.archivedAt,
            balance: x.balance,
            allowNegative: p.allowNegative,
            creditLimit: p.creditLimit,
            remainingLimit: x.remainingLimit,
            paymentTermDays: p.paymentTermDays ?? DEFAULT_TERM_DAYS,
            overdue: x.overdue,
            overdueAmount: x.overdueAmount,
            lastEntryAt: x.lastEntryAt,
            lastEntryDay: x.lastEntryAt ? dayIn(x.lastEntryAt, s.tz) : null,
          };
        })
        .filter((r) => !q.overdue || r.overdue)
        .filter((r) => !r.archived || r.balance !== 0);
      return {
        business: { id: s.business.id, name: s.business.name },
        rows,
        totals: {
          count: rows.length,
          debt: rows.reduce((a, r) => a + Math.min(0, r.balance), 0),
          credit: rows.reduce((a, r) => a + Math.max(0, r.balance), 0),
          overdueAmount: rows.reduce((a, r) => a + r.overdueAmount, 0),
          overdueCount: rows.filter((r) => r.overdue).length,
        },
      };
    });
  }
}

export type { Prisma };

interface LoyaltyReceipt {
  ticketNumber: number;
  createdAt: Date;
  customer: string;
  mode: string;
  discount: number;
  refunded: number;
  amount: number;
  receiptDiscount: number;
}

export function loyaltyTotals(rows: Pick<LoyaltyReceipt, 'amount' | 'discount' | 'refunded'>[]) {
  return rows.reduce<{ amount: number; discount: number; refunded: number; netDiscount: number }>((sum, row) => ({
    amount: sum.amount + row.amount,
    discount: sum.discount + row.discount,
    refunded: sum.refunded + row.refunded,
    netDiscount: sum.netDiscount + row.discount - row.refunded,
  }), { amount: 0, discount: 0, refunded: 0, netDiscount: 0 });
}

export type StaffAccountReport = 'loyalty-tickets' | 'point-sales' | 'loyalty-point-sales' | 'staff-consumption' | 'loyalty-products' | 'accounts';

/** Raporun CSV / Excel dosyası (finans tablolarının ortak yardımcısıyla). */
export function reportFile(report: StaffAccountReport, data: any, format: 'csv' | 'xlsx', meta: Record<string, unknown>, lang: Lang = 'tr') {
  const qty = (n: number) => String(n).replace('.', ',');
  if (report === 'loyalty-tickets') {
    return localizedTableFile<LoyaltyReceipt>(lang, format, 'sadakat-adisyonlari', 'Sadakat adisyonları', [
      { header: 'Tarih', value: r => localStamp(r.createdAt, data.timeZone ?? 'Europe/Istanbul') },
      { header: 'Adisyon', value: r => r.ticketNumber },
      { header: 'Müşteri', value: r => r.customer },
      { header: 'Mod', value: r => r.mode },
      { header: 'Sadakat indirimi', value: r => tl(r.discount) },
      { header: 'İade', value: r => tl(r.refunded) },
      { header: 'Fiş toplamı', value: r => tl(r.amount) },
    ], data.rows, meta);
  }
  if (report === 'point-sales') {
    return localizedTableFile<any>(lang, format, `puan-ile-satislar-${data.from}_${data.to}`, 'Puan ile satışlar', [
      { header: 'Tarih', value: (r) => r.date, width: 12 },
      { header: 'Personel', value: (r) => r.staffName, width: 22 },
      { header: 'Şube', value: (r) => r.branchName, width: 18 },
      { header: 'Adisyon', value: (r) => r.ticketNumber, width: 10 },
      { header: 'Ürün', value: (r) => r.name, width: 26 },
      { header: 'Kategori', value: (r) => r.categoryName, width: 18 },
      { header: 'Adet', value: (r) => qty(r.quantity), width: 8 },
      { header: 'Puan', value: (r) => r.points, width: 8 },
      { header: 'Liste değeri (TL)', value: (r) => tl(r.listValue), width: 16 },
    ], data.rows, meta, ['', 'Toplam', '', '', '', '', qty(data.totals.quantity), data.totals.points, tl(data.totals.listValue)]);
  }
  if (report === 'loyalty-point-sales') {
    return localizedTableFile<any>(lang, format, `sadakat-puaniyla-satislar-${data.from}_${data.to}`, 'Sadakat puanıyla satışlar', [
      { header: 'Tarih', value: (r) => r.date, width: 12 },
      { header: 'Şube', value: (r) => r.branchName, width: 18 },
      { header: 'Fiş', value: (r) => r.ticketNumber, width: 12 },
      { header: 'Ürün', value: (r) => r.name, width: 26 },
      { header: 'Kategori', value: (r) => r.categoryName, width: 18 },
      { header: 'Adet', value: (r) => qty(r.quantity), width: 8 },
      { header: 'Puan', value: (r) => r.points, width: 8 },
      { header: 'Puan indirimi (TL)', value: (r) => tl(r.discount), width: 16 },
      { header: 'Kalem tutarı (TL)', value: (r) => tl(r.amount), width: 16 },
    ], data.rows, meta, ['', 'Toplam', '', '', '', qty(data.totals.quantity), data.totals.points, tl(data.totals.discount), tl(data.totals.amount)]);
  }
  if (report === 'staff-consumption') {
    // Maliyet yetkisi olmayana sütun hiç yazılmaz; stok modülü kapalıyken sütun boş kalır.
    const hidden = data.note === COST_PERMISSION_NOTE;
    return localizedTableFile<any>(lang, format, `personel-tuketimi-${data.from}_${data.to}`, 'Personel tüketimi', [
      { header: data.groupBy === 'STAFF' ? 'Personel' : data.groupBy === 'ITEM' ? 'Ürün' : 'Gün', value: (r) => r.label, width: 26 },
      { header: 'Adet', value: (r) => qty(r.quantity), width: 8 },
      { header: 'Puan', value: (r) => r.points, width: 8 },
      { header: 'Liste değeri (TL)', value: (r) => tl(r.listValue), width: 16 },
      ...(hidden ? [] : [{ header: 'Maliyet (TL)', value: (r: any) => (r.cost === null ? null : tl(r.cost)), width: 14 }]),
      { header: 'Adisyon', value: (r) => r.ticketCount, width: 8 },
    ], data.rows, meta, ['Toplam', qty(data.totals.quantity), data.totals.points, tl(data.totals.listValue), ...(hidden ? [] : [data.totals.cost === null ? null : tl(data.totals.cost)]), '']);
  }
  if (report === 'loyalty-products') {
    return localizedTableFile<any>(lang, format, `sadakat-urunleri-${data.from}_${data.to}`, 'Loyalty ürünleri', [
      { header: 'Ürün', value: (r) => r.name, width: 26 },
      { header: 'Kategori', value: (r) => r.categoryName, width: 18 },
      { header: 'Adet', value: (r) => qty(r.quantity), width: 8 },
      { header: 'Sadakat indirimi (TL)', value: (r) => tl(r.discount), width: 18 },
      { header: 'Ürün cirosu (TL)', value: (r) => tl(r.productRevenue), width: 16 },
      { header: 'Oran (%)', value: (r) => (r.ratio === null ? null : String(r.ratio).replace('.', ',')), width: 10 },
    ], data.rows, meta, ['Toplam', '', qty(data.totals.quantity), tl(data.totals.discount), tl(data.totals.productRevenue), data.totals.ratio === null ? null : String(data.totals.ratio).replace('.', ',')]);
  }
  return localizedTableFile<any>(lang, format, 'cari-bakiyeleri', 'Cari bakiyeleri', [
    { header: 'Cari', value: (r) => r.name, width: 26 },
    { header: 'Telefon', value: (r) => r.phone, width: 16 },
    { header: 'Bakiye (TL)', value: (r) => tl(r.balance), width: 14 },
    { header: 'Borç limiti (TL)', value: (r) => (r.allowNegative ? (r.creditLimit === null ? t(lang, 'Limitsiz') : tl(r.creditLimit)) : t(lang, 'Eksiye izin yok')), width: 16 },
    { header: 'Kalan limit (TL)', value: (r) => (r.remainingLimit === null ? t(lang, 'Limitsiz') : tl(r.remainingLimit)), width: 16 },
    { header: 'Vadesi geçmiş (TL)', value: (r) => tl(r.overdueAmount), width: 16 },
    { header: 'Son hareket', value: (r) => r.lastEntryDay ?? null, width: 12 },
  ], data.rows, meta, ['Toplam', '', tl(data.totals.debt + data.totals.credit), '', '', tl(data.totals.overdueAmount), '']);
}

/** Reçeteye giren miktar: adet x porsiyon. */
const portionsOf = (i: StaffItem) => (i.quantity * (i.portionMilli ?? 1000)) / 1000;
