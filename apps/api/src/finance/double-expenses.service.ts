import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { labelText } from '../i18n/label-text';
import { doubleExpenses, MIN_AMOUNT } from './double-expenses';
import { dayOf, EXPENSE_SOURCE_LABEL, plusDays } from './finance';
import { businessToday, coveredBranch, dbDate, FinBranch, requireAny, visibleBranches } from './finance-common';
import type { ExpenseBudgetQueryDto, NotDoubleDto } from './finance.dto';

const VIEW = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;
/** Yazılışının üstünden bu kadar gün geçen çift artık sorulmaz; düzeni görmek için daha eskiye de bakılır. */
const ASK_DAYS = 60;
const LOOKBACK_DAYS = 180;

/** İki kez yazılmış olabilecek gider: docs/sozlesme/cift-gider.md. */
@Injectable()
export class DoubleExpensesService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  list(access: Access, q: ExpenseBudgetQueryDto) {
    requireAny(access, VIEW);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, VIEW, q);
      const items = (await this.find(tx, branches))
        .map(({ branch, pair }) => {
          const manage = !branch.archived && access.coversBranch('FINANCE_MANAGE', branch);
          return {
            branchId: branch.id,
            branchName: branch.name,
            currency: branch.currency,
            amount: pair[0].amount,
            canManage: manage,
            expenses: pair.map((e) => ({
              id: e.id,
              day: dayOf(e.businessDate),
              categoryName: e.category.name,
              supplierName: e.supplierName,
              description: e.description,
              source: e.source,
              sourceLabel: labelText(EXPENSE_SOURCE_LABEL[e.source]),
              invoiceId: e.invoiceId,
              createdByName: e.createdByName,
              createdAt: e.createdAt,
              // Faturadan, kasadan ve sabit ödemeden doğan gider kendi yerinden geri alınır.
              canRemove: manage && (e.source === 'MANUAL' || e.source === 'CLOSING'),
            })),
          };
        })
        .sort((a, b) => b.amount - a.amount);
      return { items };
    });
  }

  /** "İkisi de doğru": bu iki kayıt bir daha sorulmaz. */
  keep(access: Access, dto: NotDoubleDto) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.expense.findMany({ where: { id: { in: dto.ids }, deletedAt: null }, select: { id: true, branchId: true, amount: true } });
      const first = rows[0];
      if (!first) throw new NotFoundException('Gider bulunamadı.');
      const branch = await coveredBranch(tx, access, first.branchId, ['FINANCE_MANAGE'], { active: true });
      const pair = (await this.find(tx, [branch])).find((f) => f.pair.every((e) => dto.ids.includes(e.id)));
      // Ekran açıkken biri silinmiş ya da karar verilmiş olabilir.
      if (rows.length !== 2 || !pair) throw new ConflictException('Bu giderlerden biri değişmiş ya da karar verilmiş. Liste yenilendi, yeniden bakın.');
      await tx.expense.updateMany({ where: { id: { in: dto.ids } }, data: { notDoubleAt: this.now() } });
      await audit(tx, access, { action: 'finance.expenses_not_double', entityType: 'EXPENSE', entityId: first.id, meta: { branchName: branch.name, amount: first.amount, ids: dto.ids } });
      return { ok: true };
    });
  }

  private async find(tx: Tx, branches: FinBranch[]) {
    if (!branches.length) return [];
    const today = new Map(branches.map((b) => [b.id, businessToday(b, this.now())]));
    const since = plusDays([...today.values()].sort()[0], -LOOKBACK_DAYS);
    const where = { branchId: { in: branches.map((b) => b.id) }, deletedAt: null, amount: { gte: MIN_AMOUNT }, businessDate: { gte: dbDate(since) } };
    // Yalnız tutarı en az iki kez geçen giderler okunur.
    const same = await tx.expense.groupBy({ by: ['branchId', 'amount'], where, _count: { _all: true }, having: { amount: { _count: { gt: 1 } } } });
    if (!same.length) return [];
    const rows = await tx.expense.findMany({
      where: { ...where, amount: { in: [...new Set(same.map((s) => s.amount))] } },
      select: { id: true, branchId: true, categoryId: true, supplierId: true, supplierName: true, amount: true, businessDate: true, source: true, notDoubleAt: true, description: true, invoiceId: true, createdByName: true, createdAt: true, category: { select: { name: true } } },
    });
    return branches.flatMap((branch) => {
      const mine = new Map(rows.filter((r) => r.branchId === branch.id).map((r) => [r.id, r]));
      const facts = [...mine.values()].map((r) => ({ id: r.id, categoryId: r.categoryId, supplierId: r.supplierId, supplierName: r.supplierName, note: r.description, amount: r.amount, day: dayOf(r.businessDate), source: r.source, confirmed: !!r.notDoubleAt }));
      return doubleExpenses(facts, plusDays(today.get(branch.id)!, -ASK_DAYS)).map((pair) => ({ branch, pair: pair.map((e) => mine.get(e.id)!) }));
    });
  }
}
