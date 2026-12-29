/**
 * Aylık ciro bütçesi (u-rapor-isletme).
 *
 * Para birimi: bütçe işletmenin bugünkü ayarındadır; gerçekleşen yalnız o
 * birimdeki satıştan sayılır, başka birimde satış varsa `otherCurrencies` söyler.
 * Farklı birimli şubeler tek toplamda birleşmez (`currencyTotals`).
 *
 * Yetki: görmek SALES_VIEW, girmek SALES_MANAGE (ikisi de şube kapsamı;
 * sunucu her şubeyi ayrı denetler). Gerçekleşen net ciro satış
 * kayıtlarından, şubenin iş günü (`business_date`, yoksa şubenin saat
 * dilimindeki gün) ile aylara bölünür.
 *
 * Sapma uyarısı: içinde bulunulan ayda, ilk haftadan sonra gerçekleşen
 * ciro bu güne kadar beklenenin eşik yüzdesinin altına düşerse şubeyi
 * SALES_VIEW ile kapsayan üyelere bir kez bildirim gider (ayda bir kez;
 * `alerted_at`). Beklenen pay, şubenin haftalık günlük hedefi varsa
 * haftagünü ağırlığıyla hesaplanır (bkz. `budgets.ts`).
 */
import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { buildXlsx } from '../timesheet/xlsx';
import { BudgetImportBranch, MONTH_LABELS, monthState, MonthState, pct, planBudgetImport, shouldAlert } from './budgets';
import { ImportBudgetsDto, SaveBudgetsDto } from './budgets.dto';
import { currencyCode, moneyUnit } from './currency';
import { localDayHour } from './targets';
import { tmsg } from '../i18n/msg';
import { budgetAlertText } from './budget-alert-text';
import { recipientsByLanguage } from './notify-language';

const VIEW = 'SALES_VIEW';
const MANAGE = 'SALES_MANAGE';
const DEFAULT_THRESHOLD = 90;

type BranchRow = Prisma.BranchGetPayload<{ include: { business: { select: { name: true; timezone: true; currency: true } }; salesTarget: true } }>;

export interface BudgetBranchView {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  /** Bütçenin ve tutarların birimi: işletmenin bugünkü ayarı. */
  currency: string;
  /** Gösterilen iki yılda sayılmayan başka birimli satışların birimleri. */
  otherCurrencies: string[];
  canManage: boolean;
  today: string;
  alertThresholdPct: number;
  months: (MonthState & { month: number; lastYear: number; alertedAt: Date | null })[];
  year: { budget: number; actual: number; progressPct: number | null; lastYear: number; changeVsLastYear: number | null };
}

/**
 * Şubelerin iki yıllık (seçilen ve önceki) aylık net cirosu, işletmenin biriminde:
 * `net` anahtarı `${branchId}:${yıl}:${ay}`. `others`: şubede sayılmayan başka birimler.
 */
async function monthlyNet(tx: Tx, branches: Pick<BranchRow, 'id' | 'business'>[], year: number) {
  const net = new Map<string, number>();
  const others = new Map<string, Set<string>>();
  if (!branches.length) return { net, others };
  const unit = new Map(branches.map((b) => [b.id, currencyCode(b.business.currency)]));
  const from = new Date(Date.UTC(year - 1, 0, 1) - 2 * 86_400_000);
  const to = new Date(Date.UTC(year + 1, 0, 1) + 2 * 86_400_000);
  const rows = await tx.$queryRaw<{ branch_id: string; currency: string; y: number; m: number; net: number }[]>(Prisma.sql`
    SELECT x.branch_id::text AS branch_id, x.currency, EXTRACT(YEAR FROM x.d)::int AS y, EXTRACT(MONTH FROM x.d)::int AS m,
      SUM(CASE WHEN x.type = 'SALE' THEN x.total ELSE -x.total END)::float8 AS net
    FROM (
      SELECT s.branch_id, s.currency, s.type, s.total - s.non_revenue_total AS total,
        COALESCE(s.business_date, ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(b.timezone, bu.timezone))::date) AS d
      FROM sales s
      JOIN branches b ON b.id = s.branch_id
      JOIN businesses bu ON bu.id = b.business_id
      WHERE s.branch_id IN (${Prisma.join(branches.map((b) => Prisma.sql`${b.id}::uuid`))})
        AND s.status = 'COMPLETED'
        AND s.sold_at >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND s.sold_at < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    ) x
    WHERE EXTRACT(YEAR FROM x.d) IN (${year - 1}, ${year})
    GROUP BY 1, 2, 3, 4`);
  for (const r of rows) {
    const code = currencyCode(r.currency);
    if (code === unit.get(r.branch_id)) net.set(`${r.branch_id}:${r.y}:${r.m}`, Math.round(Number(r.net)));
    else others.set(r.branch_id, (others.get(r.branch_id) ?? new Set()).add(code));
  }
  return { net, others };
}

/** Aynı birimdeki şubelerin ay ay ve yıl toplamı. */
function totalsOf(branches: BudgetBranchView[]) {
  const totals = MONTH_LABELS.map((_, i) => {
    const budget = branches.reduce((a, b) => a + (b.months[i].budget ?? 0), 0);
    const actual = branches.reduce((a, b) => a + b.months[i].actual, 0);
    const lastYear = branches.reduce((a, b) => a + b.months[i].lastYear, 0);
    return { month: i + 1, budget, actual, lastYear, progressPct: budget ? pct(actual, budget) : null };
  });
  const budget = totals.reduce((a, t) => a + t.budget, 0);
  const actual = totals.reduce((a, t) => a + t.actual, 0);
  return { totals, total: { budget, actual, progressPct: budget ? pct(actual, budget) : null } };
}

@Injectable()
export class SalesBudgetsService {
  private readonly logger = new Logger('SalesBudgets');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async branches(tx: Tx, access: Access): Promise<BranchRow[]> {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: true },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
  }

  private async build(tx: Tx, access: Access, year: number, now: Date) {
    const branches = await this.branches(tx, access);
    const ids = branches.map((b) => b.id);
    const budgets = ids.length ? await tx.branchRevenueBudget.findMany({ where: { branchId: { in: ids }, year } }) : [];
    const { net, others } = await monthlyNet(tx, branches, year);
    const views: BudgetBranchView[] = branches.map((b) => {
      const tz = b.timezone ?? b.business.timezone;
      const today = localDayHour(now, tz).day;
      const mine = budgets.filter((x) => x.branchId === b.id);
      const threshold = mine[0]?.alertThresholdPct ?? DEFAULT_THRESHOLD;
      const months = MONTH_LABELS.map((_, i) => {
        const month = i + 1;
        const row = mine.find((x) => x.month === month);
        const state = monthState({ year, month, budget: row?.amount ?? null, actual: net.get(`${b.id}:${year}:${month}`) ?? 0, today, thresholdPct: row?.alertThresholdPct ?? threshold, dailyAmounts: b.salesTarget?.dailyAmounts ?? null });
        return { ...state, month, lastYear: net.get(`${b.id}:${year - 1}:${month}`) ?? 0, alertedAt: row?.alertedAt ?? null };
      });
      const yBudget = months.reduce((a, m) => a + (m.budget ?? 0), 0);
      const yActual = months.reduce((a, m) => a + m.actual, 0);
      const yLast = months.reduce((a, m) => a + m.lastYear, 0);
      return {
        branchId: b.id,
        branchName: b.name,
        businessId: b.businessId,
        businessName: b.business.name,
        currency: currencyCode(b.business.currency),
        otherCurrencies: [...(others.get(b.id) ?? [])].sort(),
        canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        today,
        alertThresholdPct: threshold,
        months,
        year: { budget: yBudget, actual: yActual, progressPct: yBudget ? pct(yActual, yBudget) : null, lastYear: yLast, changeVsLastYear: yLast ? pct(yActual - yLast, yLast) : null },
      };
    });
    return views;
  }

  /** Yıl görünümü: şube × ay bütçe, gerçekleşen, ilerleme, beklenen ve geçen yıl. */
  async overview(access: Access, year: number, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branches = await this.build(tx, access, year, now);
      const units = [...new Set(branches.map((b) => b.currency))].sort();
      const currencyTotals = units.map((currency) => ({ currency, ...totalsOf(branches.filter((b) => b.currency === currency)) }));
      const none = { budget: null, actual: null, progressPct: null };
      const shown = units.length > 1 ? { totals: MONTH_LABELS.map((_, i) => ({ month: i + 1, ...none, lastYear: null })), total: none } : totalsOf(branches);
      return {
        year,
        months: MONTH_LABELS,
        canManage: branches.some((b) => b.canManage),
        currency: units.length === 1 ? units[0] : null,
        /** Birden çok birim varsa her birimin kendi toplamı; `totals` ve `total` tutarları o zaman null'dur. */
        currencyTotals: units.length > 1 ? currencyTotals : [],
        branches,
        totals: shown.totals,
        total: { ...shown.total, behind: branches.filter((b) => b.months.some((m) => m.status === 'BEHIND')).length },
      };
    });
  }

  /** Şubelerin bir yılının bütçesini yazar (0: o ay bütçe yok). Yetkisiz şube varsa hiçbir şey yazılmaz. */
  async save(access: Access, dto: SaveBudgetsDto) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access);
      const byId = new Map(branches.map((b) => [b.id, b]));
      const seen = new Set<string>();
      for (const r of dto.rows) {
        const b = byId.get(r.branchId);
        if (!b) throw new BadRequestException('Şube bulunamadı.');
        if (!access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId })) throw new ForbiddenException(tmsg('{sube} şubesinin bütçesini değiştiremezsiniz.', { sube: b.name }));
        if (seen.has(b.id)) throw new BadRequestException('Aynı şube iki kez gönderildi.');
        seen.add(b.id);
      }
      const rows = dto.rows.map((r) => ({ branchId: r.branchId, months: r.months.map((v) => (v ? Math.round(v * 100) : null)) }));
      const changed = await this.write(tx, access, dto.year, rows, dto.alertThresholdPct);
      await audit(tx, access, { action: 'sales.budgets_saved', entityType: 'BRANCH', entityId: rows.length === 1 ? rows[0].branchId : null, meta: { year: dto.year, branches: rows.length, changed, alertThresholdPct: dto.alertThresholdPct ?? null } });
      return { changed };
    });
  }

  /** Kuruş değerlerini yazar; değişen hücre sayısını döner. Tutar değişen ayın uyarı kaydı sıfırlanır. */
  private async write(tx: Tx, access: Access, year: number, rows: { branchId: string; months: (number | null)[] }[], threshold?: number) {
    let changed = 0;
    const existing = await tx.branchRevenueBudget.findMany({ where: { branchId: { in: rows.map((r) => r.branchId) }, year } });
    for (const r of rows) {
      for (let i = 0; i < 12; i += 1) {
        const month = i + 1;
        const amount = r.months[i];
        const cur = existing.find((x) => x.branchId === r.branchId && x.month === month);
        if (!amount) {
          if (cur) {
            await tx.branchRevenueBudget.delete({ where: { id: cur.id } });
            changed += 1;
          }
          continue;
        }
        const pctValue = threshold ?? cur?.alertThresholdPct ?? DEFAULT_THRESHOLD;
        if (cur && cur.amount === amount && cur.alertThresholdPct === pctValue) continue;
        await tx.branchRevenueBudget.upsert({
          where: { branchId_year_month: { branchId: r.branchId, year, month } },
          create: { accountId: access.accountId, branchId: r.branchId, year, month, amount, alertThresholdPct: pctValue, updatedById: access.userId },
          update: { amount, alertThresholdPct: pctValue, updatedById: access.userId, ...(cur && cur.amount !== amount ? { alertedAt: null } : {}) },
        });
        changed += 1;
      }
    }
    return changed;
  }

  /** Excel: bütçe, gerçekleşen ve geçen yılın gerçekleşeni (planlamaya taban) üç sayfada. */
  async exportYear(access: Access, year: number, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const views = await this.build(tx, access, year, now);
      const tl = (k: number | null) => (k === null ? null : Math.round(k) / 100);
      // Birimler farklıysa başlığa birim yazılmaz, her satır kendi birimini söyler.
      const mixed = new Set(views.map((b) => b.currency)).size > 1;
      const unit = mixed ? 'para biriminde' : moneyUnit(views[0]?.currency);
      const widths = [22, 22, 38, ...(mixed ? [14] : []), ...MONTH_LABELS.map(() => 14), 16];
      const column = <T,>(row: T[], cell: T) => (mixed ? [...row.slice(0, 3), cell, ...row.slice(3)] : row);
      const head = (suffix: string) => column(['İşletme', 'Şube', 'Şube kimliği', ...MONTH_LABELS.map((m) => `${m} (${suffix})`), `Yıl toplamı (${suffix})`], 'Para birimi');
      const sheet = (pick: (m: BudgetBranchView['months'][number]) => number | null) =>
        views.map((b) => column<string | number | null>([b.businessName, b.branchName, b.branchId, ...b.months.map((m) => tl(pick(m))), tl(b.months.reduce((a, m) => a + (pick(m) ?? 0), 0))], moneyUnit(b.currency)));
      const body = buildXlsx([
        { name: `Bütçe ${year}`, rows: [head(unit), ...sheet((m) => m.budget)], widths },
        { name: `Gerçekleşen ${year}`, rows: [head(unit), ...sheet((m) => m.actual)], widths },
        { name: `İlerleme ${year}`, rows: [head('%'), ...views.map((b) => column<string | number | null>([b.businessName, b.branchName, b.branchId, ...b.months.map((m) => m.progressPct), b.year.progressPct], moneyUnit(b.currency)))], widths },
        { name: `Gerçekleşen ${year - 1}`, rows: [head(unit), ...sheet((m) => m.lastYear)], widths },
      ]);
      return { filename: `ciro-butcesi-${year}.xlsx`, body };
    });
  }

  /** Excel'den yükleme; `dryRun` önizleme döner, hatalı satır varsa hiçbir şey yazılmaz. */
  async importYear(access: Access, dto: ImportBudgetsDto) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access);
      const budgets = branches.length ? await tx.branchRevenueBudget.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, year: dto.year } }) : [];
      const list: BudgetImportBranch[] = branches.map((b) => ({
        id: b.id,
        name: b.name,
        businessName: b.business.name,
        canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        current: MONTH_LABELS.map((_, i) => budgets.find((x) => x.branchId === b.id && x.month === i + 1)?.amount ?? null),
      }));
      const plan = planBudgetImport(dto.rows, list);
      if (plan.missingColumns.length) {
        throw new BadRequestException({ statusCode: 400, code: 'BUDGET_IMPORT_COLUMNS', message: tmsg('Dosyada şu sütunlar yok: {sutunlar}.', { sutunlar: plan.missingColumns.join(', ') }) });
      }
      const summary = {
        created: plan.rows.filter((r) => r.status === 'NEW').length,
        changed: plan.rows.filter((r) => r.status === 'CHANGED').length,
        same: plan.rows.filter((r) => r.status === 'SAME').length,
        errors: plan.rows.filter((r) => r.status === 'ERROR').length,
      };
      if (dto.dryRun) return { applied: false, year: dto.year, summary, rows: plan.rows };
      if (summary.errors) throw new BadRequestException({ statusCode: 400, code: 'BUDGET_IMPORT_ERRORS', message: tmsg('{sayi} satırda hata var; önce düzeltin.', { sayi: summary.errors }), rows: plan.rows });
      const rows = plan.rows.filter((r) => r.status === 'NEW' || r.status === 'CHANGED').map((r) => ({ branchId: r.branchId!, months: r.months! }));
      await this.write(tx, access, dto.year, rows);
      await audit(tx, access, { action: 'sales.budgets_imported', entityType: 'BRANCH', entityId: null, meta: { year: dto.year, ...summary, fileName: dto.fileName ?? null } });
      return { applied: true, year: dto.year, summary, rows: plan.rows };
    });
  }

  /** Bir ayın şube şube bütçe ilerlemesi (rapor aboneliği bölümü için). Bütçesi olmayan şube yazılmaz. */
  async monthProgress(access: Access, filter: { businessId: string | null; branchId: string | null }, year: number, month: number, now = new Date()) {
    const all = await this.overview(access, year, now);
    return all.branches
      .filter((b) => (!filter.branchId || b.branchId === filter.branchId) && (!filter.businessId || b.businessId === filter.businessId))
      .map((b) => ({ branch: b.branchName, ...b.months[month - 1] }))
      .filter((r) => r.budget !== null);
  }

  /** Bütün hesaplarda bütçe sapma kontrolü. Zamanlayıcı ve testler çağırır. */
  async runBudgetChecks(now = new Date()) {
    // Saat dilimleri yüzünden ay başında iki ay birden açık olabilir: ikisine de bakılır.
    const keys = new Set<string>();
    for (const shift of [-14, 0, 14]) {
      const d = new Date(now.getTime() + shift * 3_600_000);
      keys.add(`${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`);
    }
    const ids = new Set<string>();
    for (const k of keys) {
      const [y, m] = k.split('-').map(Number);
      const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT revenue_budget_account_ids AS id FROM revenue_budget_account_ids(${y}::int, ${m}::int)`));
      rows.forEach((r) => ids.add(r.id));
    }
    const out: { accountId: string; branchId: string; year: number; month: number; notified: number }[] = [];
    for (const id of ids) {
      try {
        out.push(...(await this.checkAccount(id, now)));
      } catch (e) {
        this.logger.error(`Bütçe kontrolü hatası (${id}): ${(e as Error).message}`);
      }
    }
    return out;
  }

  async checkAccount(accountId: string, now = new Date()) {
    return this.db.run({ accountId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return [];
      const state = effectiveAccountState(account, now);
      if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') return [];
      if (!(await isModuleEnabled(tx, 'SALES'))) return [];
      const branches = await tx.branch.findMany({
        where: { archivedAt: null, business: { archivedAt: null } },
        include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: true },
      });
      const out: { accountId: string; branchId: string; year: number; month: number; notified: number }[] = [];
      for (const b of branches) {
        const today = localDayHour(now, b.timezone ?? b.business.timezone).day;
        const year = Number(today.slice(0, 4));
        const month = Number(today.slice(5, 7));
        const row = await tx.branchRevenueBudget.findUnique({ where: { branchId_year_month: { branchId: b.id, year, month } } });
        if (!row || row.alertedAt) continue;
        const { net } = await monthlyNet(tx, [b], year);
        const s = monthState({ year, month, budget: row.amount, actual: net.get(`${b.id}:${year}:${month}`) ?? 0, today, thresholdPct: row.alertThresholdPct, dailyAmounts: b.salesTarget?.dailyAmounts ?? null });
        if (!shouldAlert(s, today, false)) continue;
        // Aynı anda iki zamanlayıcı çalışsa bile tek bildirim: koşullu güncelleme.
        const claimed = await tx.branchRevenueBudget.updateMany({ where: { id: row.id, alertedAt: null }, data: { alertedAt: now } });
        if (!claimed.count) continue;
        const recipients = await membersCoveringBranch(tx, accountId, VIEW, { id: b.id, businessId: b.businessId });
        // Her alıcı kendi dilinde: dil başına bir bildirim.
        let notified = 0;
        for (const [lang, group] of await recipientsByLanguage(tx, accountId, recipients)) {
          const text = budgetAlertText(lang, { unit: moneyUnit(b.business.currency), branch: b.name, month, actual: s.actual, expected: s.actual - (s.gap ?? 0), expectedPct: s.expectedPct ?? 0, budget: row.amount, forecast: s.forecast });
          notified += await this.notifications.notify(tx, accountId, {
            kind: 'SALES_BUDGET_BEHIND',
            title: text.title,
            body: text.body,
            entityType: 'BRANCH',
            entityId: b.id,
            branchId: b.id,
            link: `/panel/satislar?butceYili=${year}`,
            recipients: group,
          });
        }
        out.push({ accountId, branchId: b.id, year, month, notified });
      }
      return out;
    });
  }
}
