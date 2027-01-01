import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { labelText } from '../i18n/label-text';
import { ASK_DAYS, billJumps, LOOKBACK_DAYS } from './bill-jumps';
import { dayOf, EXPENSE_SOURCE_LABEL, plusDays } from './finance';
import { businessToday, coveredBranch, dbDate, FinBranch, requireAny, visibleBranches } from './finance-common';
import type { CheckBillDto, ExpenseBudgetQueryDto } from './finance.dto';
import { SETTLEMENT_DISCOUNT_KEY } from './invoice-effects';

const VIEW = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;
/** Satışla ya da kararla değişen giderin olağanı olmaz: mal alışı, personel, vergi, reklam, iskonto. */
const NO_USUAL = ['SUPPLIES', 'STAFF', 'TAX', 'MARKETING', SETTLEMENT_DISCOUNT_KEY];

interface Row {
  id: string;
  branchId: string;
  categoryId: string;
  supplierId: string | null;
  supplierName: string | null;
  note: string | null;
  amount: number;
  day: string;
  checkedAmount: number | null;
}

/** Bu kez yüksek gelen fatura: docs/sozlesme/yuksek-fatura.md. */
@Injectable()
export class BillJumpsService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  list(access: Access, q: ExpenseBudgetQueryDto) {
    requireAny(access, VIEW);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, VIEW, q);
      const found = await this.find(tx, branches);
      const details = await tx.expense.findMany({
        where: { id: { in: found.map((f) => f.jump.bill.id) } },
        select: { id: true, source: true, invoiceId: true, createdByName: true, category: { select: { name: true } } },
      });
      const detailOf = new Map(details.map((d) => [d.id, d]));
      const items = found.map(({ branch, jump }) => {
        const { bill } = jump;
        const d = detailOf.get(bill.id)!;
        const canManage = !branch.archived && access.coversBranch('FINANCE_MANAGE', branch);
        return {
          id: bill.id,
          branchId: branch.id,
          branchName: branch.name,
          currency: branch.currency,
          categoryId: bill.categoryId,
          categoryName: d.category.name,
          supplierName: bill.supplierName,
          description: bill.note,
          day: bill.day,
          amount: bill.amount,
          usual: jump.usual,
          reason: jump.reason,
          gapDays: jump.gapDays,
          previous: jump.previous.map((e) => ({ day: e.day, amount: e.amount })),
          lastYear: jump.lastYear && { day: jump.lastYear.day, amount: jump.lastYear.amount },
          sourceLabel: labelText(EXPENSE_SOURCE_LABEL[d.source]),
          invoiceId: d.invoiceId,
          createdByName: d.createdByName,
          canManage,
          // Faturadan ve satış ekranından doğan gider kendi yerinden düzeltilir.
          canEdit: canManage && d.source !== 'INVOICE' && d.source !== 'POS',
        };
      });
      return { items: items.sort((a, b) => b.amount - b.usual - (a.amount - a.usual)) };
    });
  }

  /** "Baktım, doğru": tutarı değişmedikçe bir daha sorulmaz. */
  check(access: Access, dto: CheckBillDto) {
    return this.db.run(access, async (tx) => {
      const e = await tx.expense.findFirst({ where: { id: dto.id, deletedAt: null }, select: { branchId: true } });
      if (!e) throw new NotFoundException('Gider bulunamadı.');
      const branch = await coveredBranch(tx, access, e.branchId, ['FINANCE_MANAGE'], { active: true });
      // Ekran açıkken tutar değişmiş olabilir: bakılan tutar onaylanır, yenisi değil.
      const done = await tx.expense.updateMany({ where: { id: dto.id, deletedAt: null, amount: dto.amount }, data: { checkedAmount: dto.amount } });
      if (!done.count) throw new ConflictException('Bu giderin tutarı değişmiş. Liste yenilendi, yeniden bakın.');
      await audit(tx, access, { action: 'finance.expense_checked', entityType: 'EXPENSE', entityId: dto.id, meta: { branchName: branch.name, amount: dto.amount } });
      return { ok: true };
    });
  }

  private async find(tx: Tx, branches: FinBranch[]) {
    if (!branches.length) return [];
    const from = new Map(branches.map((b) => [b.id, plusDays(businessToday(b, this.now()), -ASK_DAYS)]));
    const first = [...from.values()].sort()[0];
    const ids = Prisma.join(branches.map((b) => Prisma.sql`${b.id}::uuid`));
    // Sabit ödemeden doğan giderin tutarını kişi kendisi belirlemiştir; kıyasa girmez.
    const rows = await tx.$queryRaw<Row[]>`
      SELECT e.id, e.branch_id AS "branchId", e.category_id AS "categoryId", e.supplier_id AS "supplierId", e.supplier_name AS "supplierName",
             e.description AS note, e.amount, e.business_date::text AS day, e.checked_amount AS "checkedAmount"
      FROM expenses e
      JOIN expense_categories c ON c.id = e.category_id AND (c.system_key IS NULL OR c.system_key NOT IN (${Prisma.join(NO_USUAL)}))
      WHERE e.branch_id IN (${ids}) AND e.deleted_at IS NULL AND e.source <> 'RECURRING' AND e.amount > 0
        AND e.business_date >= ${dbDate(plusDays(first, ASK_DAYS - LOOKBACK_DAYS))}::date`;
    const byBranch = new Map<string, Row[]>();
    for (const r of rows) byBranch.get(r.branchId)?.push(r) ?? byBranch.set(r.branchId, [r]);
    return branches.flatMap((branch) => billJumps(byBranch.get(branch.id) ?? [], from.get(branch.id)!).map((jump) => ({ branch, jump })));
  }
}
