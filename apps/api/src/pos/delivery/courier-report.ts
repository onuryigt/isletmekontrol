/**
 * Kurye teslimat raporu: seçilen kurye ve iş günü aralığında teslim edilen paketler.
 * Aralık ve koşullar kasa raporundaki kurye bölümüyle aynıdır (drawer/report-lists.ts, `courierList`):
 * teslim, adisyonun kapandığı ana; iade, iadenin yazıldığı ana aittir. Toplamlar o satırla kuruşuna tutar.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { coveredBranch } from '../../finance/finance-common';
import { currencyCode, resolve } from '../../sales/currency';
import { period } from '../drawer/report';
import { CARRIERS } from './delivery.dto';
import type { BranchScope } from './settings';
import { LABELS } from './workflow';

const PAGE = 50;
const DAY = /^\d{4}-\d\d-\d\d$/;
const OTHER: Record<string, string> = { PLATFORM: 'Platform kuryesi', UNASSIGNED: 'Kurye seçilmemiş' };

/** Kuryenin anahtarı: kişinin üyelik kimliği, dış kurye firması, PLATFORM ya da UNASSIGNED. */
export const KEY = Prisma.sql`COALESCE(c.membership_id::text, CASE WHEN d.courier IN (${Prisma.join([...CARRIERS, 'PLATFORM'])}) THEN d.courier ELSE 'UNASSIGNED' END)`;
interface Sum { key: string; name: string | null; currency: string | null; delivered: number; total: number; cash: number; card: number; online: number; fee: number; returnedTotal: number; minutes: number }

export async function rangeOf(tx: Tx, s: BranchScope, access: Access, from?: string, to?: string) {
  const site = await coveredBranch(tx, access, s.branchId, ['POS_MANAGE']);
  const now = new Date();
  const valid = (d: string) => DAY.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().startsWith(d);
  if ([from, to].some(d => d && !valid(d))) throw new BadRequestException('Geçerli başlangıç ve bitiş tarihi seçin.');
  const last = await period(tx, site, now, to || undefined);
  const first = from && from !== last.day ? await period(tx, site, now, from) : last;
  if (first.day > last.day) throw new BadRequestException('Geçerli başlangıç ve bitiş tarihi seçin.');
  if (Date.parse(last.day) - Date.parse(first.day) >= 93 * 86_400_000) throw new BadRequestException('Geçerli bir tarih aralığı seçin (en çok 92 gün).');
  return { fromDay: first.day, toDay: last.day, from: first.from, to: last.to };
}

export function checkCourier(courier?: string) {
  if (courier && !/^[\w-]{1,40}$/.test(courier)) throw new BadRequestException('Geçersiz kurye durumu süzgeci.');
}
const deliveredBy = ({ accountId, branchId }: BranchScope) => Prisma.sql`d.account_id = ${accountId}::uuid AND d.branch_id = ${branchId}::uuid AND d.courier <> 'PICKUP' AND d.status = 'DELIVERED'`;
/** Aralıkta teslim edilip kapanan paketler (`d`, adisyonu `t`). */
export const closedIn = (s: BranchScope, range: { from: Date; to: Date }) =>
  Prisma.sql`${deliveredBy(s)} AND t.branch_id = ${s.branchId}::uuid AND t.closed_at >= ${range.from} AND t.closed_at < ${range.to}`;

export async function courierReport(tx: Tx, s: BranchScope, access: Access, q: { courier?: string; from?: string; to?: string; page?: number }) {
  const { accountId, branchId } = s;
  const range = await rangeOf(tx, s, access, q.from, q.to);
  checkCourier(q.courier);
  const delivered = deliveredBy(s);
  const closed = closedIn(s, range);
  const paid = (channel: string) => Prisma.sql`COALESCE(SUM(t.total) FILTER (WHERE d.payment_channel = ${channel}), 0)::float8`;
  const sales = await tx.$queryRaw<Sum[]>(Prisma.sql`
    SELECT ${KEY} AS key, (array_agg(c.name ORDER BY c.created_at DESC))[1] AS name, x.currency, count(*)::int AS delivered,
      SUM(t.total)::float8 AS total, ${paid('CASH')} AS cash, ${paid('CARD')} AS card,
      COALESCE(SUM(t.total) FILTER (WHERE d.payment_channel NOT IN ('CASH','CARD')), 0)::float8 AS online,
      SUM(d.delivery_fee)::float8 AS fee, 0::float8 AS "returnedTotal",
      SUM(EXTRACT(EPOCH FROM COALESCE(d.completed_at, d.created_at) - d.created_at) / 60)::float8 AS minutes
    FROM pos_deliveries d
    JOIN pos_tickets t ON t.id = d.ticket_id AND t.account_id = d.account_id
    LEFT JOIN sales x ON x.id = t.sale_id AND x.account_id = t.account_id
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id
    WHERE ${closed} GROUP BY 1, x.currency`);
  const returns = await tx.$queryRaw<Sum[]>(Prisma.sql`
    SELECT ${KEY} AS key, (array_agg(c.name ORDER BY c.created_at DESC))[1] AS name, r.currency, 0 AS delivered,
      0::float8 AS total, 0::float8 AS cash, 0::float8 AS card, 0::float8 AS online, 0::float8 AS fee, SUM(r.total)::float8 AS "returnedTotal", 0::float8 AS minutes
    FROM sales r
    JOIN sales_sources o ON o.id = r.source_id AND o.kind = 'POS'
    JOIN pos_deliveries d ON d.account_id = r.account_id AND d.branch_id = r.branch_id AND d.ticket_id::text = split_part(r.external_id, ':', 1)
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id
    WHERE ${delivered} AND r.type = 'RETURN' AND r.status = 'COMPLETED' AND r.sold_at >= ${range.from} AND r.sold_at < ${range.to}
    GROUP BY 1, r.currency`);
  const { currency: setting } = await tx.business.findUniqueOrThrow({ where: { id: s.businessId }, select: { currency: true } });
  const all = [...sales, ...returns];
  const info = resolve(all.map(r => currencyCode(r.currency || setting)), [setting]);
  // Farklı birimler toplanmaz: tutar boş gider, adet kalır.
  const mixed = info.currencies.length > 1;
  const collect = (rows: Sum[]) => {
    const add = (field: 'total' | 'cash' | 'card' | 'online' | 'fee' | 'returnedTotal') => mixed ? null : rows.reduce((n, r) => n + Number(r[field]), 0);
    const count = rows.reduce((n, r) => n + r.delivered, 0);
    return { delivered: count, total: add('total'), cash: add('cash'), card: add('card'), online: add('online'), deliveryFee: add('fee'), returnedTotal: add('returnedTotal'),
      averageMinutes: count ? Math.round(rows.reduce((n, r) => n + Number(r.minutes), 0) / count) : null };
  };
  const couriers = [...new Set(all.map(r => r.key))].map(key => {
    const own = all.filter(r => r.key === key);
    const kind = OTHER[key] ? key : CARRIERS.includes(key) ? 'CARRIER' : 'MEMBER';
    return { key, kind, name: OTHER[key] ?? LABELS[key] ?? own.find(r => r.name)?.name ?? '', ...collect(own) };
  }).sort((a, b) => (b.total ?? b.delivered) - (a.total ?? a.delivered) || a.name.localeCompare(b.name, 'tr'));
  const chosen = q.courier ? Prisma.sql`AND ${KEY} = ${q.courier}` : Prisma.empty;
  const page = q.page ?? 0;
  const rows = await tx.$queryRaw<{ id: string; ticketId: string; number: number; courierKey: string; courierName: string | null; channel: string; paymentChannel: string; zoneName: string | null;
    total: number; deliveryFee: number; refundedTotal: number; createdAt: Date; completedAt: Date | null; closedAt: Date }[]>(Prisma.sql`
    SELECT d.id, d.ticket_id AS "ticketId", t.number, ${KEY} AS "courierKey", c.name AS "courierName", d.channel, d.payment_channel AS "paymentChannel", d.zone_name AS "zoneName",
      t.total, d.delivery_fee AS "deliveryFee", t.refunded_total AS "refundedTotal", d.created_at AS "createdAt", d.completed_at AS "completedAt", t.closed_at AS "closedAt"
    FROM pos_deliveries d
    JOIN pos_tickets t ON t.id = d.ticket_id AND t.account_id = d.account_id
    LEFT JOIN pos_courier_shifts c ON c.id = d.shift_id AND c.account_id = d.account_id
    WHERE ${closed} ${chosen} ORDER BY t.closed_at DESC, d.id DESC LIMIT ${PAGE} OFFSET ${page * PAGE}`);
  const totals = collect(q.courier ? all.filter(r => r.key === q.courier) : all);
  return {
    from: range.fromDay, to: range.toDay, timezone: s.timezone, currency: mixed ? null : info.currencies[0] ?? currencyCode(setting), labels: LABELS,
    courier: q.courier ?? null, couriers, totals, page, pageSize: PAGE, count: totals.delivered,
    rows: rows.map(({ courierName, ...r }) => ({ ...r, courierName: OTHER[r.courierKey] ?? LABELS[r.courierKey] ?? courierName ?? '',
      minutes: r.completedAt ? Math.round((+r.completedAt - +r.createdAt) / 60000) : null })),
  };
}
