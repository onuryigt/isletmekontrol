import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { moneyUnit } from '../pos/printing/money-unit';
import { formatTl } from '../sales/targets';
import { budgetResult, type BudgetFacts, type BudgetResult, monthStart, noticeLevel, PAST_MONTHS } from './expense-budgets';
import { dayOf, plusDays } from './finance';
import { allBranches, businessToday, coveredBranch, dbDate, ensureCategories, financeRuns, FinBranch, requireAny, visibleBranches } from './finance-common';
import type { ExpenseBudgetQueryDto, SaveExpenseBudgetsDto } from './finance.dto';

/** İlk gideri ayın bu gününden sonra olan ay tam sayılmaz. */
const FULL_MONTH_BY = 7;
const VIEW = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;

interface Line {
  rowId: string | null;
  notified: number;
  categoryId: string;
  name: string;
  facts: BudgetFacts;
  result: BudgetResult;
}

/** Gider kalemine aylık bütçe: girilen tutar değiştirilene kadar her ay geçerlidir. */
@Injectable()
export class ExpenseBudgetsService {
  private readonly logger = new Logger('ExpenseBudgets');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Şube başına bütün kalemler. Aynı iş günündeki şubeler birlikte sorulur. */
  private async lines(tx: Tx, branches: FinBranch[]): Promise<Map<string, Line[]>> {
    const out = new Map<string, Line[]>();
    const byDay = new Map<string, FinBranch[]>();
    for (const b of branches) {
      const day = businessToday(b, this.now());
      byDay.set(day, [...(byDay.get(day) ?? []), b]);
    }
    const categories = await tx.expenseCategory.findMany({
      where: { businessId: { in: [...new Set(branches.map((b) => b.businessId))] } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, businessId: true, archivedAt: true },
    });
    for (const [today, group] of byDay) {
      const ids = group.map((b) => b.id);
      const month = monthStart(today);
      const monthEnd = plusDays(monthStart(today, -1), -1);
      // Ayın son gününde önceki ayların kalan günü aranmaz (30 çeken ayda 31'i sayılmasın).
      const day = today === monthEnd ? 31 : Number(today.slice(8, 10));
      const [budgets, sums, due, firsts] = await Promise.all([
        tx.expenseBudget.findMany({ where: { branchId: { in: ids }, fromMonth: { lte: dbDate(month) } }, orderBy: { fromMonth: 'desc' } }),
        tx.$queryRaw<{ branch: string; category: string; month: string; total: number; free: number; freeDays: number; freeDaysByNow: number; freeAfter: number }[]>(Prisma.sql`
          SELECT x.branch_id AS branch, x.category_id AS category, x.month,
                 SUM(x.amount)::float8 AS total,
                 COALESCE(SUM(x.amount) FILTER (WHERE NOT x.fixed), 0)::float8 AS free,
                 (COUNT(DISTINCT x.day) FILTER (WHERE NOT x.fixed))::int AS "freeDays",
                 (COUNT(DISTINCT x.day) FILTER (WHERE NOT x.fixed AND x.day <= ${day}::int))::int AS "freeDaysByNow",
                 COALESCE(SUM(x.amount) FILTER (WHERE NOT x.fixed AND x.day > ${day}::int), 0)::float8 AS "freeAfter"
          FROM (
            SELECT e.branch_id, e.category_id, e.amount, to_char(e.business_date, 'YYYY-MM-01') AS month, EXTRACT(DAY FROM e.business_date)::int AS day,
                   EXISTS (SELECT 1 FROM recurring_cost_occurrences o WHERE o.expense_id = e.id OR (e.invoice_id IS NOT NULL AND o.invoice_id = e.invoice_id)) AS fixed
            FROM expenses e
            WHERE e.branch_id = ANY(${ids}::uuid[]) AND e.deleted_at IS NULL
              AND e.business_date BETWEEN ${monthStart(today, PAST_MONTHS)}::date AND ${monthEnd}::date
          ) x
          GROUP BY 1, 2, 3`),
        tx.recurringCostOccurrence.findMany({
          where: { branchId: { in: ids }, status: 'PENDING', dueDate: { gte: dbDate(month), lte: dbDate(monthEnd) }, recurringCost: { archivedAt: null } },
          select: { branchId: true, amount: true, recurringCost: { select: { categoryId: true, amountType: true } } },
        }),
        tx.expense.groupBy({ by: ['branchId'], where: { branchId: { in: ids }, deletedAt: null }, _min: { businessDate: true } }),
      ]);
      for (const b of group) {
        const mine = sums.filter((s) => s.branch === b.id);
        // Gider yazmaya ay ortasında başlayan şubenin o ayı eksiktir, alışılanı düşürmesin.
        const first = firsts.find((f) => f.branchId === b.id)?._min.businessDate;
        const partial = first && first.getUTCDate() > FULL_MONTH_BY ? monthStart(dayOf(first)) : null;
        const months = [...new Set(mine.map((s) => s.month))].filter((m) => m !== month && m !== partial);
        const lines: Line[] = [];
        for (const c of categories) {
          if (c.businessId !== b.businessId) continue;
          const row = budgets.find((x) => x.branchId === b.id && x.categoryId === c.id);
          const amount = row?.amount ?? null;
          if (c.archivedAt && amount === null) continue;
          const at = (m: string) => mine.find((s) => s.category === c.id && s.month === m);
          const waiting = due.filter((d) => d.branchId === b.id && d.recurringCost.categoryId === c.id);
          const facts: BudgetFacts = {
            amount,
            spent: at(month)?.total ?? 0,
            free: at(month)?.free ?? 0,
            freeDays: at(month)?.freeDays ?? 0,
            planned: waiting.reduce((a, d) => a + d.amount, 0),
            plannedFixed: waiting.reduce((a, d) => a + (d.recurringCost.amountType === 'FIXED' ? d.amount : 0), 0),
            past: months.map((m) => at(m) ?? { total: 0, free: 0, freeDays: 0, freeDaysByNow: 0, freeAfter: 0 }),
          };
          lines.push({
            rowId: row?.id ?? null,
            notified: row?.notifiedMonth && dayOf(row.notifiedMonth) === month ? row.notifiedLevel : 0,
            categoryId: c.id,
            name: c.name,
            facts,
            result: budgetResult(facts),
          });
        }
        out.set(b.id, lines);
      }
    }
    return out;
  }

  /** Bu ayın bütçe durumu, şube şube. */
  list(access: Access, q: ExpenseBudgetQueryDto) {
    requireAny(access, VIEW);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, VIEW, q);
      for (const id of new Set(branches.map((b) => b.businessId))) await ensureCategories(tx, access.accountId, id);
      const lines = await this.lines(tx, branches);
      return {
        branches: branches.map((b) => {
          const today = businessToday(b, this.now());
          return {
            branchId: b.id,
            branchName: b.name,
            currency: b.currency,
            month: monthStart(today),
            daysLeft: Math.round((dbDate(monthStart(today, -1)).getTime() - dbDate(today).getTime()) / 86_400_000) - 1,
            canManage: !b.archived && access.coversBranch('FINANCE_MANAGE', b),
            items: lines.get(b.id)!.map(({ categoryId, name, facts, result }) => ({ categoryId, name, amount: facts.amount, spent: facts.spent, planned: facts.planned, ...result })),
          };
        }),
      };
    });
  }

  /** Bu aydan başlayarak geçerli bütçeler; `amount: null` kalemin bütçesini kaldırır. Geçmiş aylar değişmez. */
  async save(access: Access, dto: SaveExpenseBudgetsDto) {
    await this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
      const ids = [...new Set(dto.items.map((i) => i.categoryId))];
      if (ids.length !== dto.items.length) throw new BadRequestException('Aynı kategori iki kez gönderildi.');
      const known = await tx.expenseCategory.count({ where: { id: { in: ids }, businessId: branch.businessId } });
      if (known !== ids.length) throw new BadRequestException('Kategori bulunamadı.');
      const fromMonth = dbDate(monthStart(businessToday(branch, this.now())));
      const rows = await tx.expenseBudget.findMany({ where: { branchId: branch.id, categoryId: { in: ids }, fromMonth: { lte: fromMonth } }, orderBy: { fromMonth: 'desc' } });
      let changed = 0;
      for (const { categoryId, amount } of dto.items) {
        if ((rows.find((r) => r.categoryId === categoryId)?.amount ?? null) === amount) continue;
        await tx.expenseBudget.upsert({
          where: { accountId_branchId_categoryId_fromMonth: { accountId: access.accountId, branchId: branch.id, categoryId, fromMonth } },
          create: { accountId: access.accountId, branchId: branch.id, categoryId, fromMonth, amount, updatedById: access.userId },
          update: { amount, updatedById: access.userId, notifiedMonth: null, notifiedLevel: 0 },
        });
        changed += 1;
      }
      if (changed) await audit(tx, access, { action: 'finance.expense_budgets_saved', entityType: 'BRANCH', entityId: branch.id, meta: { changed } });
    });
    return this.list(access, { branchId: dto.branchId });
  }

  /** Bütçesi aşılan ya da aşılacak kalemler için şube başına tek bildirim; her basamak ayda bir kez. */
  async runChecks(): Promise<{ branchId: string; items: string[]; notified: number }[]> {
    const now = this.now();
    const ids = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    const out: { branchId: string; items: string[]; notified: number }[] = [];
    for (const { id } of ids) {
      try {
        out.push(...(await this.db.run({ accountId: id }, (tx) => this.checkAccount(tx, id, now), { timeoutMs: 30_000 })));
      } catch (e) {
        this.logger.error(`Gider bütçesi denetlenemedi (${id}): ${(e as Error).message}`);
      }
    }
    return out;
  }

  private async checkAccount(tx: Tx, accountId: string, now: Date) {
    const out: { branchId: string; items: string[]; notified: number }[] = [];
    const used = new Set((await tx.expenseBudget.findMany({ where: { amount: { not: null } }, distinct: ['branchId'], select: { branchId: true } })).map((r) => r.branchId));
    if (!used.size || !(await financeRuns(tx, accountId, now))) return out;
    const branches = (await allBranches(tx)).filter((b) => used.has(b.id));
    const all = await this.lines(tx, branches);
    for (const b of branches) {
      const month = dbDate(monthStart(businessToday(b, now)));
      const due: (Line & { level: number })[] = [];
      for (const line of all.get(b.id)!) {
        const level = noticeLevel(line.facts, line.result);
        if (!line.rowId || level <= line.notified) continue;
        // Koşullu yazım: iki sunucu aynı anda çalışsa da bir kez gider.
        const claimed = await tx.expenseBudget.updateMany({
          where: { id: line.rowId, OR: [{ notifiedMonth: null }, { notifiedMonth: { not: month } }, { notifiedLevel: { lt: level } }] },
          data: { notifiedMonth: month, notifiedLevel: level },
        });
        if (claimed.count) due.push({ ...line, level });
      }
      if (!due.length) continue;
      const money = (k: number) => formatTl(k, moneyUnit(b.currency));
      const recipients = new Set<string>();
      for (const p of VIEW) for (const m of await membersCoveringBranch(tx, accountId, p, b)) recipients.add(m);
      const notified = await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'FINANCE_EXPENSE_BUDGET',
        title: (lang) => {
          if (due.length > 1) return t(lang, '{sube}: {n} gider kaleminin bütçesi aşıldı ya da aşılacak', { sube: b.name, n: due.length });
          return due[0].level === 2 ? t(lang, '{sube}: {kalem} bütçesi aşıldı', { sube: b.name, kalem: due[0].name }) : t(lang, '{sube}: {kalem} bütçesi bu ay aşılabilir', { sube: b.name, kalem: due[0].name });
        },
        body: (lang) =>
          due
            .map(({ name, level, facts, result }) => {
              const vars = { kalem: name, harcanan: money(facts.spent), butce: money(facts.amount!), beklenen: money(result.expected) };
              return level === 2 ? t(lang, '{kalem}: {harcanan} harcandı, aylık bütçe {butce}.', vars) : t(lang, '{kalem}: {harcanan} harcandı, ay sonunda yaklaşık {beklenen} olur; aylık bütçe {butce}.', vars);
            })
            .join(' '),
        entityType: 'BRANCH',
        entityId: b.id,
        branchId: b.id,
        link: `/panel/finans/giderler?sube=${b.id}`,
        recipients: [...recipients],
      });
      out.push({ branchId: b.id, items: due.map((d) => d.name), notified });
    }
    return out;
  }
}
