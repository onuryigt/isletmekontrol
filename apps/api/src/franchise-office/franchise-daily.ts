/**
 * Franchise günlük raporu (k-merkez): bütün şubelerin bir günlük özeti tek
 * tabloda. Her şube için net ciro, fiş, ortalama hesap, indirim, ikram, iptal
 * ve iade; geçen haftanın aynı günüyle kıyas ve uyarılar (satış yok, sert
 * düşüş, yüksek iptal). Panel sayfası ve e-posta rapor aboneliği aynı hesabı
 * kullanır. Tutarlar kuruştur.
 */
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { businessModelOf } from '../accounts/business-model';
import type { Tx } from '../db/prisma.service';
import { readLayer } from '../pos/settings';
import { addDays } from './franchise-fees';

const sql = Prisma.sql;
const PERM = 'SALES_VIEW';

/** Geçen haftanın aynı gününe göre bu orandan fazla düşüş uyarı verir. */
export const DROP_ALERT_PCT = -30;
/** İptal edilen fiş oranı bundan yüksekse (en az 3 fiş) uyarı verir. */
export const CANCEL_ALERT_PCT = 10;

export interface FranchiseDailyRow {
  branchId: string;
  businessId: string;
  branch: string;
  business: string;
  net: number;
  receipts: number;
  avgBasket: number;
  discount: number;
  treat: number;
  cancelledCount: number;
  cancelledTotal: number;
  returnCount: number;
  returnTotal: number;
  prevNet: number;
  prevReceipts: number;
  change: number | null;
  /** Ağ cirosundaki payı (yüzde, bir ondalık). */
  share: number;
  rank: number;
  alerts: string[];
}

export interface FranchiseDailyResult {
  day: string;
  compareDay: string;
  rows: FranchiseDailyRow[];
  totals: { net: number; receipts: number; avgBasket: number; discount: number; treat: number; cancelledCount: number; returnCount: number; prevNet: number; change: number | null };
  alertCount: number;
  silentCount: number;
}

interface Fig {
  net: number;
  receipts: number;
  discount: number;
  treat: number;
  cancelledCount: number;
  cancelledTotal: number;
  returnCount: number;
  returnTotal: number;
}

const ZERO: Fig = { net: 0, receipts: 0, discount: 0, treat: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0 };
const change = (now: number, prev: number) => (prev ? Math.round(((now - prev) / Math.abs(prev)) * 1000) / 10 : null);

/** Asistanın risk filtresi ve franchise raporu aynı eşikleri kullanır. */
export function dailyRisks(now: Fig, prevNet: number) {
  const tickets = now.receipts + now.cancelledCount;
  const silent = now.receipts === 0 && prevNet > 0;
  const ch = change(now.net, prevNet);
  return {
    silent,
    drop: !silent && ch !== null && ch <= DROP_ALERT_PCT ? ch : null,
    cancellations: now.cancelledCount >= 3 && tickets > 0 && (now.cancelledCount / tickets) * 100 >= CANCEL_ALERT_PCT,
  };
}

export function alertsFor(now: Fig, prevNet: number): string[] {
  const out: string[] = [];
  const risk = dailyRisks(now, prevNet);
  if (risk.silent) out.push('Satış yok');
  if (risk.drop !== null) out.push(`Ciro geçen haftanın %${Math.abs(Math.round(risk.drop))} altında`);
  if (risk.cancellations) out.push(`İptal oranı yüksek (${now.cancelledCount} fiş)`);
  return out;
}

/**
 * Kişinin satışını görebildiği şubelerin günlük özeti. `branchIds` verilirse
 * yalnız o şubeler (abonelik kapsamı). Tek işletmeli hesapta kapalıdır.
 */
export async function franchiseDaily(tx: Tx, access: Access, day: string, branchIds?: readonly string[]): Promise<FranchiseDailyResult> {
  if ((await businessModelOf(tx, access.accountId)) === 'SINGLE') throw new ForbiddenException('Franchise günlük raporu yalnız şubeli işletmelerde kullanılır.');
  return dailyByBranch(tx, access, day, branchIds);
}

/** Asistan, tek işletmede de yalnızca üyeye açık olan bir şubenin verisini okur. */
export async function assistantBranchDay(tx: Tx, access: Access, day: string, branchId: string) {
  const branch = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null, business: { archivedAt: null } }, select: { id: true, businessId: true } });
  if (!branch || !access.coversBranch('AI_USE', branch) || !access.coversBranch(PERM, branch)) return null;
  const { rows: [row] } = await dailyByBranch(tx, access, day, [branch.id]);
  if (!row) return null;
  // Bağlantıdaki şube gelir raporuyla aynı taban: iadeler satış fişi ortalamasını düşürmez.
  // İşletme cari ödemeleri ve tam ikram fişlerini dışarıda bırakmayı seçebilir.
  const settings = await tx.posSettings.findUnique({ where: { businessId: branch.businessId }, select: { settings: true } });
  if (settings && readLayer(settings.settings).averageExcludesAccountAndTreat === true) {
    const [basis] = await tx.$queryRaw<{ gross: number; receipts: number }[]>(sql`
      SELECT COALESCE(SUM(s.total - s.non_revenue_total), 0)::float8 AS gross, COUNT(*)::int AS receipts
      FROM sales s
      WHERE s.branch_id = ${branch.id}::uuid AND s.business_date = ${day}::date
        AND s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
        AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')`);
    return { ...row, avgBasket: basis.receipts ? Math.round(basis.gross / basis.receipts) : 0 };
  }
  return { ...row, avgBasket: row.receipts ? Math.round((row.net + row.returnTotal) / row.receipts) : 0 };
}

async function dailyByBranch(tx: Tx, access: Access, day: string, branchIds?: readonly string[]): Promise<FranchiseDailyResult> {
  const where = access.branchWhere(PERM);
  if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
  const branches = await tx.branch.findMany({
    where: { AND: [where, branchIds ? { id: { in: [...branchIds] } } : {}] },
    select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  const compareDay = addDays(day, -7);
  const ids = branches.map((b) => b.id);
  const figures = ids.length
    ? await tx.$queryRaw<{ br: string; d: string; gross: number; returns: number; receipts: number; discount: number; treat: number; cc: number; ct: number; rc: number }[]>(sql`
        SELECT s.branch_id::text AS br, to_char(s.business_date, 'YYYY-MM-DD') AS d,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS gross,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN'), 0)::float8 AS returns,
          COUNT(*) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE')::int AS receipts,
          COALESCE(SUM(s.discount_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS discount,
          COALESCE(SUM(s.treat_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS treat,
          COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cc,
          COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS ct,
          COUNT(*) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN')::int AS rc
        FROM sales s
        WHERE s.branch_id = ANY(${ids}::uuid[]) AND s.business_date IN (${day}::date, ${compareDay}::date)
        GROUP BY 1, 2`)
    : [];
  const fig = new Map<string, Fig>();
  for (const f of figures) {
    fig.set(`${f.br}|${f.d}`, {
      net: Number(f.gross) - Number(f.returns),
      receipts: Number(f.receipts),
      discount: Number(f.discount),
      treat: Number(f.treat),
      cancelledCount: Number(f.cc),
      cancelledTotal: Number(f.ct),
      returnCount: Number(f.rc),
      returnTotal: Number(f.returns),
    });
  }
  const live = branches.filter((b) => !b.archivedAt || fig.has(`${b.id}|${day}`) || fig.has(`${b.id}|${compareDay}`));
  const totalNet = live.reduce((a, b) => a + (fig.get(`${b.id}|${day}`)?.net ?? 0), 0);
  const rows: FranchiseDailyRow[] = live.map((b) => {
    const now = fig.get(`${b.id}|${day}`) ?? ZERO;
    const prev = fig.get(`${b.id}|${compareDay}`) ?? ZERO;
    return {
      branchId: b.id,
      businessId: b.businessId,
      branch: b.name,
      business: b.business.name,
      ...now,
      avgBasket: now.receipts ? Math.round(now.net / now.receipts) : 0,
      prevNet: prev.net,
      prevReceipts: prev.receipts,
      change: change(now.net, prev.net),
      share: totalNet ? Math.round((now.net / totalNet) * 1000) / 10 : 0,
      rank: 0,
      alerts: alertsFor(now, prev.net),
    };
  });
  rows.sort((a, b) => b.net - a.net || a.branch.localeCompare(b.branch, 'tr'));
  rows.forEach((r, i) => (r.rank = i + 1));
  const sum = (k: keyof Fig) => rows.reduce((a, r) => a + r[k], 0);
  const receipts = sum('receipts');
  const prevNet = rows.reduce((a, r) => a + r.prevNet, 0);
  return {
    day,
    compareDay,
    rows,
    totals: { net: totalNet, receipts, avgBasket: receipts ? Math.round(totalNet / receipts) : 0, discount: sum('discount'), treat: sum('treat'), cancelledCount: sum('cancelledCount'), returnCount: sum('returnCount'), prevNet, change: change(totalNet, prevNet) },
    alertCount: rows.filter((r) => r.alerts.length).length,
    silentCount: rows.filter((r) => r.receipts === 0).length,
  };
}
