/**
 * Franchise günlük raporu (k-merkez): bütün şubelerin bir günlük özeti tek
 * tabloda. Her şube için net ciro, fiş, ortalama hesap, indirim, ikram, iptal
 * ve iade; geçen haftanın aynı günüyle kıyas ve uyarılar (satış yok, sert
 * düşüş, yüksek iptal). Panel sayfası ve e-posta rapor aboneliği aynı hesabı
 * kullanır. Tutarlar kuruştur ve satışın saklanan birimindedir (bkz. sales/currency.ts):
 * birden çok birim varsa birleşik tutarlar null gelir, her birimin toplamı
 * `currencyTotals` içindedir. Birimi farklı olan günler kıyaslanmaz.
 */
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { businessModelOf } from '../accounts/business-model';
import type { Tx } from '../db/prisma.service';
import { readLayer } from '../pos/settings';
import { type CurrencyInfo, resolve } from '../sales/currency';
import { addDays } from './franchise-fees';

const sql = Prisma.sql;
const PERM = 'SALES_VIEW';

/** Geçen haftanın aynı gününe göre bu orandan fazla düşüş uyarı verir. */
export const DROP_ALERT_PCT = -30;
/** İptal edilen fiş oranı bundan yüksekse (en az 3 fiş) uyarı verir. */
export const CANCEL_ALERT_PCT = 10;

/** Bir para biriminin günü. `prevNet`: günler kıyaslanamıyorsa null. */
export interface DailyCurrencyTotal extends Fig {
  currency: string;
  avgBasket: number;
  prevNet: number | null;
  change: number | null;
}

/** Birimi tek olan günün tutarları; birden çok birimde tutarlar null, adetler toplamdır. */
interface DailyMoney extends CurrencyInfo {
  /** Yalnız birden çok birim varsa dolu. */
  currencyTotals: DailyCurrencyTotal[];
  net: number | null;
  receipts: number;
  avgBasket: number | null;
  discount: number | null;
  treat: number | null;
  cancelledCount: number;
  cancelledTotal: number | null;
  returnCount: number;
  returnTotal: number | null;
  prevNet: number | null;
  prevReceipts: number;
  change: number | null;
}

export interface FranchiseDailyRow extends DailyMoney {
  branchId: string;
  businessId: string;
  branch: string;
  business: string;
  /** Kendi para birimindeki ağ cirosunda payı (yüzde, bir ondalık); şube günü iki birimliyse 0. */
  share: number;
  /** Ciro sırası; ağda birden çok birim varsa ad sırası. */
  rank: number;
  alerts: string[];
}

export interface FranchiseDailyResult extends CurrencyInfo {
  day: string;
  compareDay: string;
  rows: FranchiseDailyRow[];
  totals: Pick<DailyMoney, 'net' | 'receipts' | 'avgBasket' | 'discount' | 'treat' | 'cancelledCount' | 'returnCount' | 'prevNet' | 'change'>;
  currencyTotals: DailyCurrencyTotal[];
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

type Figures = Map<string, Fig>;
function add(all: Figures, code: string, fig: Fig) {
  const sum = { ...(all.get(code) ?? ZERO) };
  for (const k of Object.keys(ZERO) as (keyof Fig)[]) sum[k] += fig[k];
  all.set(code, sum);
}

/**
 * Bir kapsamın birim başına iki günü. Günlerin birimleri farklıysa ya da `compared` false ise
 * kıyas yapılmaz; satışsız gün her birimle kıyaslanır.
 */
function dailyMoney(now: Figures, prev: Figures, settings: string[], compared = true) {
  const found = [...(now.size ? now : prev).keys()];
  const info = resolve(found, settings);
  const same = compared && (!now.size || !prev.size || (now.size === prev.size && found.every((c) => prev.has(c))));
  const part = (currency: string): DailyCurrencyTotal => {
    const fig = now.get(currency) ?? ZERO;
    const prevNet = same ? (prev.get(currency)?.net ?? 0) : null;
    return { currency, ...fig, avgBasket: fig.receipts ? Math.round(fig.net / fig.receipts) : 0, prevNet, change: prevNet === null ? null : change(fig.net, prevNet) };
  };
  const prevReceipts = [...prev.values()].reduce((a, f) => a + f.receipts, 0);
  if (info.currencies.length < 2) return { same, money: { ...part(info.currency ?? ''), ...info, currencyTotals: [], prevReceipts } satisfies DailyMoney };
  const parts = info.currencies.map(part);
  const count = (k: 'receipts' | 'cancelledCount' | 'returnCount') => parts.reduce((a, p) => a + p[k], 0);
  const money: DailyMoney = {
    ...info, currencyTotals: parts, prevReceipts, receipts: count('receipts'), cancelledCount: count('cancelledCount'), returnCount: count('returnCount'),
    net: null, avgBasket: null, discount: null, treat: null, cancelledTotal: null, returnTotal: null, prevNet: null, change: null,
  };
  return { same, money };
}

type RiskFig = Pick<DailyMoney, 'net' | 'receipts' | 'cancelledCount'>;

/** Asistanın risk filtresi ve franchise raporu aynı eşikleri kullanır. `prevNet` null: günler kıyaslanamaz. */
export function dailyRisks(now: RiskFig, prevNet: number | null, prevReceipts = 0) {
  const tickets = now.receipts + now.cancelledCount;
  // "Satış yok" tutara bakmaz: geçen hafta başka birimde satılmış olsa da uyarı kalır.
  const silent = now.receipts === 0 && (prevNet === null ? prevReceipts > 0 : prevNet > 0);
  const ch = now.net === null || prevNet === null ? null : change(now.net, prevNet);
  return {
    silent,
    drop: !silent && ch !== null && ch <= DROP_ALERT_PCT ? ch : null,
    cancellations: now.cancelledCount >= 3 && tickets > 0 && (now.cancelledCount / tickets) * 100 >= CANCEL_ALERT_PCT,
  };
}

export function alertsFor(now: RiskFig, prevNet: number | null, prevReceipts = 0): string[] {
  const out: string[] = [];
  const risk = dailyRisks(now, prevNet, prevReceipts);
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
  const basis = settings && readLayer(settings.settings).averageExcludesAccountAndTreat === true
    ? new Map((await tx.$queryRaw<{ currency: string; gross: number; receipts: number }[]>(sql`
      SELECT UPPER(BTRIM(s.currency)) AS currency, COALESCE(SUM(s.total - s.non_revenue_total), 0)::float8 AS gross, COUNT(*)::int AS receipts
      FROM sales s
      WHERE s.branch_id = ${branch.id}::uuid AND s.business_date = ${day}::date
        AND s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
        AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')
      GROUP BY 1`)).map((b) => [b.currency, b]))
    : null;
  const average = (currency: string | null, own: { net: number; returnTotal: number; receipts: number }) => {
    const { gross, receipts } = basis ? (basis.get(currency ?? '') ?? { gross: 0, receipts: 0 }) : { gross: own.net + own.returnTotal, receipts: own.receipts };
    return receipts ? Math.round(gross / receipts) : 0;
  };
  const { net, returnTotal, receipts } = row;
  return {
    ...row,
    avgBasket: net === null || returnTotal === null ? null : average(row.currency, { net, returnTotal, receipts }),
    currencyTotals: row.currencyTotals.map((c) => ({ ...c, avgBasket: average(c.currency, c) })),
  };
}

async function dailyByBranch(tx: Tx, access: Access, day: string, branchIds?: readonly string[]): Promise<FranchiseDailyResult> {
  const where = access.branchWhere(PERM);
  if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
  const branches = await tx.branch.findMany({
    where: { AND: [where, branchIds ? { id: { in: [...branchIds] } } : {}] },
    select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true, currency: true } } },
    orderBy: { name: 'asc' },
  });
  const compareDay = addDays(day, -7);
  const ids = branches.map((b) => b.id);
  const figures = ids.length
    ? await tx.$queryRaw<{ br: string; d: string; currency: string; gross: number; returns: number; receipts: number; discount: number; treat: number; cc: number; ct: number; rc: number }[]>(sql`
        SELECT s.branch_id::text AS br, to_char(s.business_date, 'YYYY-MM-DD') AS d, UPPER(BTRIM(s.currency)) AS currency,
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
        GROUP BY 1, 2, 3`)
    : [];
  const fig = new Map<string, Figures>();
  const [today, before]: [Figures, Figures] = [new Map(), new Map()];
  for (const f of figures) {
    const key = `${f.br}|${f.d}`;
    const own = {
      net: Number(f.gross) - Number(f.returns),
      receipts: Number(f.receipts),
      discount: Number(f.discount),
      treat: Number(f.treat),
      cancelledCount: Number(f.cc),
      cancelledTotal: Number(f.ct),
      returnCount: Number(f.rc),
      returnTotal: Number(f.returns),
    };
    fig.set(key, (fig.get(key) ?? new Map()).set(f.currency, own));
    add(f.d === day ? today : before, f.currency, own);
  }
  const live = branches.filter((b) => !b.archivedAt || fig.has(`${b.id}|${day}`) || fig.has(`${b.id}|${compareDay}`));
  let compared = true;
  const rows: FranchiseDailyRow[] = live.map((b) => {
    const { same, money } = dailyMoney(fig.get(`${b.id}|${day}`) ?? new Map(), fig.get(`${b.id}|${compareDay}`) ?? new Map(), [b.business.currency]);
    // Birimi değişen şube ağ toplamını da kaydırır: bir birimin artışı ötekinin düşüşüdür.
    compared &&= same;
    const total = money.currency ? today.get(money.currency)?.net : 0;
    return {
      branchId: b.id,
      businessId: b.businessId,
      branch: b.name,
      business: b.business.name,
      ...money,
      share: total && money.net !== null ? Math.round((money.net / total) * 1000) / 10 : 0,
      rank: 0,
      alerts: alertsFor(money, money.prevNet, money.prevReceipts),
    };
  });
  const { money: all } = dailyMoney(today, before, live.map((b) => b.business.currency), compared);
  const mixed = all.currencies.length > 1;
  rows.sort((a, b) => (mixed ? 0 : (b.net ?? 0) - (a.net ?? 0)) || a.branch.localeCompare(b.branch, 'tr'));
  rows.forEach((r, i) => (r.rank = i + 1));
  const { currency, currencies, currencyTotals, net, receipts, avgBasket, discount, treat, cancelledCount, returnCount, prevNet, change: diff } = all;
  return {
    day,
    compareDay,
    rows,
    currency,
    currencies,
    totals: { net, receipts, avgBasket, discount, treat, cancelledCount, returnCount, prevNet, change: diff },
    currencyTotals,
    alertCount: rows.filter((r) => r.alerts.length).length,
    silentCount: rows.filter((r) => r.receipts === 0).length,
  };
}
