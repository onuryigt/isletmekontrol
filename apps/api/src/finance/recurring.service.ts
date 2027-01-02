import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { audit, AUDIT_ACTIONS } from '../audit/audit';
import { inChunks } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import {
  dayOf,
  dueDates,
  MAX_RECURRING_PER_BRANCH,
  OCCURRENCE_HORIZON_DAYS,
  PAYMENT_METHOD_LABEL,
  PaymentMethodKey,
  plusDays,
  scheduleError,
  ScheduleKind,
  scheduleText,
  YearDate,
} from './finance';
import {
  actorName,
  allBranches,
  assertCashDayOpen,
  businessToday,
  coveredBranch,
  dbDate,
  ensureCategories,
  financeRuns,
  FinBranch,
  mustDay,
  readOnlyRequest,
  requireAny,
  resolveRange,
  visibleBranches,
} from './finance-common';
import { documentsOf } from './expenses.service';
import { copyTags, expenseTagFits, resolveSupplier, setTags, tagFilter, tagsOf, TagView } from './ledger-common';
import { lockRow } from '../db/row-lock';
import { attentionOf } from './recurring-attention';
import { LINKED_INVOICE, liveInvoice, openInvoices } from './recurring-invoice';
import { CreateRecurringCostDto, OccurrenceQueryDto, PayOccurrenceDto, RecurringAttentionQueryDto, RecurringListQueryDto, SkipOccurrenceDto, UpdateRecurringCostDto } from './finance.dto';
import { tmsg } from '../i18n/msg';
import { assertExpenseTillOpen } from '../pos/drawer/days';
import { labelText } from '../i18n/label-text';

const COST_INCLUDE = {
  branch: { select: { name: true } },
  category: { select: { name: true } },
  supplier: { select: { isSupplier: true, archivedAt: true } },
} satisfies Prisma.RecurringCostInclude;

type CostRow = Prisma.RecurringCostGetPayload<{ include: typeof COST_INCLUDE }>;

const OCC_INCLUDE = {
  recurringCost: { select: { id: true, name: true, supplierName: true, amountType: true, schedule: true, paymentMethod: true, archivedAt: true, category: { select: { name: true } } } },
  branch: { select: { name: true } },
  invoice: LINKED_INVOICE,
} satisfies Prisma.RecurringCostOccurrenceInclude;

type OccRow = Prisma.RecurringCostOccurrenceGetPayload<{ include: typeof OCC_INCLUDE }>;

const STATUS_LABEL = { PENDING: 'Bekliyor', PAID: 'Ödendi', SKIPPED: 'Atlandı' } as const;

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim().replace(/\s+/g, ' ');
  return t || null;
};

function yearDatesOf(json: unknown): YearDate[] {
  if (!Array.isArray(json)) return [];
  return json.filter((d): d is YearDate => !!d && typeof d === 'object' && Number.isInteger((d as YearDate).month) && Number.isInteger((d as YearDate).day)).map((d) => ({ month: d.month, day: d.day }));
}

const scheduleOf = (c: { schedule: string; monthDays: number[]; yearDates: unknown; startDate: Date; endDate: Date | null }) => ({
  schedule: c.schedule as ScheduleKind,
  monthDays: c.monthDays,
  yearDates: yearDatesOf(c.yearDates),
  startDate: dayOf(c.startDate),
  endDate: c.endDate ? dayOf(c.endDate) : null,
});

const supplierRequired = () => new BadRequestException({ statusCode: 400, code: 'RECURRING_SUPPLIER_REQUIRED', message: 'Taslak fatura açılması için sabit maliyete arşivde olmayan bir tedarikçi kartı seçin.' });

/** Faturası açık ödeme ayrıca ödendi ya da atlandı işaretlenmez: fatura onaylanınca gider iki kez yazılırdı. */
function assertNoLiveInvoice(invoice: OccRow['invoice']) {
  const inv = liveInvoice(invoice);
  if (inv) throw new ConflictException({ statusCode: 409, code: 'OCCURRENCE_INVOICED', message: tmsg('Bu ödeme için {documentNo} numaralı fatura açılmış. Faturayı onaylayın; fatura gerekmiyorsa önce onu silin.', { documentNo: inv.documentNo }), invoiceId: inv.id });
}

/** Sabit maliyetler (tekrarlayan giderler) ve beklenen ödemeleri. */
@Injectable()
export class RecurringCostsService {
  private readonly logger = new Logger('RecurringCostsService');
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private costView(c: CostRow, extra: { nextDue: string | null; documents: unknown[]; canManage: boolean; tags?: TagView[] }) {
    const s = scheduleOf(c);
    return {
      id: c.id,
      businessId: c.businessId,
      branchId: c.branchId,
      branchName: c.branch.name,
      categoryId: c.categoryId,
      categoryName: c.category.name,
      name: c.name,
      supplierName: c.supplierName,
      supplierId: c.supplierId,
      amount: c.amount,
      amountType: c.amountType,
      amountTypeLabel: labelText(c.amountType === 'FIXED' ? 'Sabit' : 'Değişken'),
      schedule: c.schedule,
      monthDays: s.monthDays,
      yearDates: s.yearDates,
      scheduleText: scheduleText(s),
      paymentMethod: c.paymentMethod,
      paymentMethodLabel: labelText(PAYMENT_METHOD_LABEL[c.paymentMethod as PaymentMethodKey]),
      startDate: s.startDate,
      endDate: s.endDate,
      autoInvoice: !!c.autoInvoiceFrom,
      autoInvoiceFrom: c.autoInvoiceFrom ? dayOf(c.autoInvoiceFrom) : null,
      invoiceVatRate: c.invoiceVatRate,
      /** Açık olduğu hâlde fatura açılamıyorsa nedeni. */
      autoInvoiceProblem: c.autoInvoiceFrom && (!c.supplier?.isSupplier || c.supplier.archivedAt) ? ('NO_SUPPLIER' as const) : null,
      note: c.note,
      createdByName: c.createdByName,
      archivedAt: c.archivedAt,
      ...extra,
      tags: extra.tags ?? [],
    };
  }

  private occView(o: OccRow, today: string, canManage: boolean) {
    const due = dayOf(o.dueDate);
    const inv = liveInvoice(o.invoice);
    return {
      id: o.id,
      costId: o.recurringCostId,
      name: o.recurringCost.name,
      supplierName: o.recurringCost.supplierName,
      categoryName: o.recurringCost.category.name,
      amountType: o.recurringCost.amountType,
      branchId: o.branchId,
      branchName: o.branch.name,
      dueDate: due,
      amount: o.amount,
      status: o.status,
      statusLabel: labelText(o.status === 'PAID' && inv ? 'Faturalandı' : STATUS_LABEL[o.status]),
      overdue: o.status === 'PENDING' && due < today,
      paymentMethod: o.recurringCost.paymentMethod,
      expenseId: o.expenseId,
      /** Bu ödeme için açılan, silinmemiş ve iptal edilmemiş fatura. */
      invoice: inv ? { id: inv.id, documentNo: inv.documentNo, status: inv.status, grandTotal: inv.grandTotal } : null,
      decidedAt: o.decidedAt,
      decidedByName: o.decidedByName,
      note: o.note,
      canManage,
    };
  }

  /**
   * Beklenen ödemeleri üretir. Aynı tanım ve gün için tek satır olur
   * (benzersiz dizin + skipDuplicates): kaç kez çalışırsa çalışsın çoğalmaz.
   */
  private async generate(tx: Tx, c: { id: string; accountId: string; businessId: string; branchId: string; amount: number; schedule: string; monthDays: number[]; yearDates: unknown; startDate: Date; endDate: Date | null }, from: string, to: string): Promise<number> {
    const days = dueDates(scheduleOf(c), from, to);
    if (!days.length) return 0;
    const res = await tx.recurringCostOccurrence.createMany({
      data: days.map((d) => ({ accountId: c.accountId, businessId: c.businessId, branchId: c.branchId, recurringCostId: c.id, dueDate: dbDate(d), amount: c.amount })),
      skipDuplicates: true,
    });
    return res.count;
  }

  /**
   * Eksik beklenen ödemeleri tamamlar: her tanım için son üretilen günün
   * ertesinden (tanım değiştiyse değiştiği günden) ufka kadar. Zamanlanmış
   * iş ve sabit maliyet sayfası çağırır.
   */
  private async topUp(tx: Tx, branches: FinBranch[]): Promise<number> {
    if (!branches.length) return 0;
    const byId = new Map(branches.map((b) => [b.id, b]));
    const costs = await tx.recurringCost.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null, schedule: { not: 'NONE' } } });
    if (!costs.length) return 0;
    const latest = await tx.recurringCostOccurrence.groupBy({ by: ['recurringCostId'], where: { recurringCostId: { in: costs.map((c) => c.id) } }, _max: { dueDate: true } });
    const latestOf = new Map(latest.map((l) => [l.recurringCostId, l._max.dueDate]));
    let created = 0;
    for (const c of costs) {
      const b = byId.get(c.branchId)!;
      const today = businessToday(b, this.now());
      const last = latestOf.get(c.id);
      const changed = dayIn(c.updatedAt, b.tz);
      let from = last ? plusDays(dayOf(last), 1) : dayOf(c.startDate);
      if (from < changed) from = changed;
      created += await this.generate(tx, c, from, plusDays(today, OCCURRENCE_HORIZON_DAYS));
    }
    const invoiced = new Set(costs.filter((c) => c.autoInvoiceFrom).map((c) => c.branchId));
    await this.openDue(tx, branches.filter((b) => invoiced.has(b.id)));
    return created;
  }

  /** Günü gelen kalemlerin taslak faturasını açar (her kaleme bir kez). */
  private async openDue(tx: Tx, branches: FinBranch[], costId?: string): Promise<number> {
    let opened = 0;
    for (const b of branches) {
      const due = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT o.id FROM recurring_cost_occurrences o JOIN recurring_costs c ON c.id = o.recurring_cost_id
        WHERE c.branch_id = ${b.id}::uuid AND c.auto_invoice_from IS NOT NULL AND c.archived_at IS NULL ${costId ? Prisma.sql`AND c.id = ${costId}::uuid` : Prisma.empty}
          AND o.status = 'PENDING' AND o.invoice_id IS NULL AND o.due_date >= c.auto_invoice_from AND o.due_date <= ${businessToday(b, this.now())}::date
        ORDER BY o.due_date LIMIT 200`);
      opened += await openInvoices(tx, b, due.map((d) => d.id), this.now());
    }
    return opened;
  }

  /** Tek kalemin taslak faturası (elle). Açık faturası varsa ikincisi açılmaz. */
  openInvoice(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { o, branch } = await this.loadOccurrence(tx, access, id);
      await coveredBranch(tx, access, o.branchId, ['INVOICE_CREATE'], { active: true });
      if (!liveInvoice(o.invoice)) {
        if (o.status !== 'PENDING') throw new ConflictException('Yalnızca bekleyen ödemenin faturası açılır.');
        if (!(await openInvoices(tx, branch, [id], this.now(), true))) throw supplierRequired();
      }
      return this.occView(await tx.recurringCostOccurrence.findUniqueOrThrow({ where: { id }, include: OCC_INCLUDE }), businessToday(branch, this.now()), true);
    });
  }

  /** Zamanlanmış iş: modülü açık bütün hesaplarda beklenen ödemeleri tamamlar. */
  async generateAll(): Promise<{ accounts: number; created: number }> {
    const ids = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    let created = 0;
    let accounts = 0;
    for (const { id: accountId } of ids) {
      try {
        created += await this.db.run({ accountId }, async (tx) => {
          if (!(await financeRuns(tx, accountId, this.now()))) return 0;
          accounts++;
          return this.topUp(tx, await allBranches(tx));
        });
      } catch (e) {
        this.logger.error(`Sabit maliyet üretimi başarısız (${accountId}): ${(e as Error).message}`);
      }
    }
    return { accounts, created };
  }

  list(access: Access, q: RecurringListQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], q);
      const tagged = await tagFilter(tx, 'RECURRING_COST', q.tagId);
      const found = await tx.recurringCost.findMany({
        where: {
          branchId: { in: branches.map((b) => b.id) },
          ...(q.includeArchived ? {} : { archivedAt: null }),
          ...(q.supplierId ? { supplierId: q.supplierId } : {}),
          ...tagged.where,
        },
        include: COST_INCLUDE,
      });
      // Türkçe sıralama veritabanının harf sırasına bırakılmaz: açık olanlar önce, sonra ada göre.
      const rows = (tagged.keep ? found.filter((c) => tagged.keep!(c.id)) : found).sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || a.name.localeCompare(b.name, 'tr') || a.createdAt.getTime() - b.createdAt.getTime());
      const next = await inChunks(rows.map((r) => r.id), (part) =>
        tx.recurringCostOccurrence.groupBy({
          by: ['recurringCostId'],
          where: { recurringCostId: { in: part }, status: 'PENDING' },
          _min: { dueDate: true },
        }),
      );
      const nextOf = new Map(next.map((n) => [n.recurringCostId, n._min.dueDate]));
      const docs = await documentsOf(tx, 'RECURRING_COST', rows.map((r) => r.id));
      const tags = await tagsOf(tx, 'RECURRING_COST', rows.map((r) => r.id));
      const active = rows.filter((r) => !r.archivedAt);
      return {
        items: rows.map((c) =>
          this.costView(c, {
            nextDue: nextOf.get(c.id) ? dayOf(nextOf.get(c.id)!) : null,
            documents: docs.get(c.id) ?? [],
            canManage: access.coversBranch('FINANCE_MANAGE', { id: c.branchId, businessId: c.businessId }),
            tags: tags.get(c.id) ?? [],
          }),
        ),
        // Aylık karşılık: günlük × 30, yıllık ÷ 12 (yaklaşık).
        monthlyEstimate: active.reduce((a, c) => a + monthlyEquivalent(c), 0),
        canCreate: branches.some((b) => access.coversBranch('FINANCE_MANAGE', b)),
      };
    }, { timeoutMs: 15_000 });
  }

  /**
   * Gözden geçirilecek sabit maliyetler: gerçek ödemesi tanımdan ayrılan, son
   * ödemesi artan ve bitişi yaklaşan ya da geçen tanımlar. Yalnız okur.
   */
  attention(access: Access, q: RecurringAttentionQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], q);
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const costs = await tx.recurringCost.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null }, select: { id: true, name: true, branchId: true, businessId: true, amount: true, amountType: true, schedule: true, monthDays: true, yearDates: true, endDate: true } });
      // Gerçek tutar giderdedir; silinen giderin ödemesi sayılmaz. On üç ay, geçen yılın aynı ayına yeter.
      const since = plusDays(dayIn(this.now(), 'Europe/Istanbul'), -400);
      const paid = await inChunks(costs.map((c) => c.id), (part) =>
        tx.recurringCostOccurrence.findMany({ where: { recurringCostId: { in: part }, status: 'PAID', dueDate: { gte: dbDate(since) }, expense: { is: { deletedAt: null } } }, select: { recurringCostId: true, dueDate: true, amount: true, expense: { select: { amount: true } } }, orderBy: { dueDate: 'asc' } }),
      );
      const paidOf = new Map<string, { day: string; amount: number; planned: number }[]>();
      for (const p of paid) paidOf.set(p.recurringCostId, [...(paidOf.get(p.recurringCostId) ?? []), { day: dayOf(p.dueDate), amount: p.expense!.amount, planned: p.amount }]);
      const items = costs.flatMap((c) => {
        const branch = branchOf.get(c.branchId)!;
        const a = attentionOf({ amount: c.amount, amountType: c.amountType, schedule: c.schedule, endDate: c.endDate ? dayOf(c.endDate) : null, paid: paidOf.get(c.id) ?? [] }, businessToday(branch, this.now()));
        if (!a) return [];
        // Aylık tahmin ne kadar değişir: kâr tahmini bugün bu kadar yanlış.
        const monthlyEffect = a.drift ? monthlyEquivalent({ ...c, amount: a.drift.actual }) - monthlyEquivalent(c) : 0;
        return [{ id: c.id, name: c.name, branch: { id: c.branchId, name: branch.name }, amountType: c.amountType, ...a, monthlyEffect, canManage: access.coversBranch('FINANCE_MANAGE', { id: c.branchId, businessId: c.businessId }) }];
      });
      items.sort((x, y) => Math.abs(y.monthlyEffect) - Math.abs(x.monthlyEffect) || (x.ending?.daysLeft ?? 999) - (y.ending?.daysLeft ?? 999) || x.name.localeCompare(y.name, 'tr'));
      return { monthlyEffect: items.reduce((s, i) => s + i.monthlyEffect, 0), items };
    });
  }

  create(access: Access, dto: CreateRecurringCostDto) {
    const request = requestKey(access, ['recurring-cost'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
      const view = async (row: Prisma.RecurringCostGetPayload<{ include: typeof COST_INCLUDE }>) => {
        const tags = await tagsOf(tx, 'RECURRING_COST', [row.id]);
        return this.costView(row, { nextDue: await this.nextDue(tx, row.id), documents: [], canManage: true, tags: tags.get(row.id) ?? [] });
      };
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.recurringCost.findUnique({ where: { id: request.id }, include: COST_INCLUDE });
        if (!old || old.archivedAt) requestReused();
        return { ...(await view(old)), duplicate: true };
      }
      const today = businessToday(branch, this.now());
      const input = {
        schedule: dto.schedule,
        monthDays: dto.schedule === 'MONTHLY' ? [...new Set(dto.monthDays ?? [])].sort((a, b) => a - b) : [],
        yearDates: dto.schedule === 'YEARLY' ? (dto.yearDates ?? []).map((d) => ({ month: d.month, day: d.day })) : [],
      };
      const err = scheduleError(input);
      if (err) throw new BadRequestException(err);
      const startDate = dto.startDate ? mustDay(dto.startDate, 'Başlangıç tarihi') : today;
      if (startDate < plusDays(today, -366)) throw new BadRequestException('Başlangıç tarihi en fazla bir yıl geriye olabilir.');
      const endDate = dto.endDate ? mustDay(dto.endDate, 'Bitiş tarihi') : null;
      if (endDate && endDate < startDate) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
      const count = await tx.recurringCost.count({ where: { branchId: branch.id, archivedAt: null } });
      if (count >= MAX_RECURRING_PER_BRANCH) throw new BadRequestException(tmsg('Bir şubede en fazla {max} sabit maliyet olabilir.', { max: MAX_RECURRING_PER_BRANCH }));
      const category = await this.category(tx, access, branch.businessId, dto.categoryId);
      const name = await actorName(tx, access);
      const supplier = await resolveSupplier(tx, branch.businessId, dto);
      if (dto.autoInvoice) await this.assertSupplier(tx, supplier?.supplierId);
      const row = await tx.recurringCost.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          categoryId: category.id,
          name: clean(dto.name)!,
          supplierName: supplier?.supplierName ?? null,
          supplierId: supplier?.supplierId ?? null,
          amount: dto.amount,
          amountType: dto.amountType ?? 'FIXED',
          schedule: input.schedule,
          monthDays: input.monthDays,
          yearDates: input.yearDates as unknown as Prisma.InputJsonValue,
          paymentMethod: dto.paymentMethod ?? 'BANK_TRANSFER',
          startDate: dbDate(startDate),
          endDate: endDate ? dbDate(endDate) : null,
          autoInvoiceFrom: dto.autoInvoice ? dbDate(startDate) : null,
          invoiceVatRate: dto.invoiceVatRate ?? null,
          note: clean(dto.note),
          createdById: access.membershipId,
          createdByName: name,
        },
        include: COST_INCLUDE,
      });
      const generated = await this.generate(tx, row, startDate, plusDays(today, OCCURRENCE_HORIZON_DAYS));
      await audit(tx, access, {
        action: 'finance.recurring_saved',
        entityType: 'RECURRING_COST',
        entityId: row.id,
        meta: { created: true, name: row.name, branchName: branch.name, amount: row.amount, schedule: scheduleText(input), generated },
        request,
      });
      await setTags(tx, access.accountId, branch.businessId, 'RECURRING_COST', row.id, dto.tagIds, expenseTagFits);
      if (row.autoInvoiceFrom) await this.openDue(tx, [branch], row.id);
      return view(row);
    }));
  }

  update(access: Access, id: string, dto: UpdateRecurringCostDto) {
    return this.db.run(access, async (tx) => {
      if (dto.expectedAmount !== undefined) await lockRow(tx, 'recurring_costs', id);
      const c = await tx.recurringCost.findUnique({ where: { id }, include: COST_INCLUDE });
      if (!c) throw new NotFoundException('Sabit maliyet bulunamadı.');
      const branch = await coveredBranch(tx, access, c.branchId, ['FINANCE_MANAGE']);
      if (c.archivedAt) throw new BadRequestException('Arşivlenmiş sabit maliyet düzenlenemez. Önce geri alın.');
      if (dto.expectedAmount !== undefined && dto.expectedAmount !== c.amount) throw new ConflictException({ statusCode: 409, code: 'COST_AMOUNT_CHANGED', message: 'Bu sabit maliyetin tutarı bu arada değişti. Yeni tutarı kontrol edip yeniden deneyin.' });
      const today = businessToday(branch, this.now());
      const cur = scheduleOf(c);
      const schedule = dto.schedule ?? cur.schedule;
      const input = {
        schedule,
        monthDays: schedule === 'MONTHLY' ? [...new Set(dto.monthDays ?? cur.monthDays)].sort((a, b) => a - b) : [],
        yearDates: schedule === 'YEARLY' ? (dto.yearDates ?? cur.yearDates).map((d) => ({ month: d.month, day: d.day })) : [],
      };
      const err = scheduleError(input);
      if (err) throw new BadRequestException(err);
      const startDate = dto.startDate ? mustDay(dto.startDate, 'Başlangıç tarihi') : cur.startDate;
      const endDate = dto.endDate === undefined ? cur.endDate : dto.endDate ? mustDay(dto.endDate, 'Bitiş tarihi') : null;
      if (endDate && endDate < startDate) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
      const categoryId = dto.categoryId && dto.categoryId !== c.categoryId ? (await this.category(tx, access, c.businessId, dto.categoryId)).id : c.categoryId;
      const supplier = await resolveSupplier(tx, c.businessId, dto, c.supplierId);
      await setTags(tx, access.accountId, c.businessId, 'RECURRING_COST', id, dto.tagIds, expenseTagFits);
      const autoInvoice = dto.autoInvoice ?? !!c.autoInvoiceFrom;
      if (autoInvoice && (dto.autoInvoice || supplier)) await this.assertSupplier(tx, supplier ? supplier.supplierId : c.supplierId);
      const updated = await tx.recurringCost.update({
        where: { id },
        data: {
          // Sonradan açılırsa geçmişte bekleyenlere fatura açılmaz: yalnız bugünden sonrası.
          autoInvoiceFrom: autoInvoice ? (c.autoInvoiceFrom ?? dbDate(today)) : null,
          ...(dto.invoiceVatRate !== undefined ? { invoiceVatRate: dto.invoiceVatRate } : {}),
          categoryId,
          ...(dto.name !== undefined ? { name: clean(dto.name)! } : {}),
          ...(supplier ? supplier : {}),
          ...(dto.amount !== undefined ? { amount: dto.amount } : {}),
          ...(dto.amountType !== undefined ? { amountType: dto.amountType } : {}),
          schedule: input.schedule,
          monthDays: input.monthDays,
          yearDates: input.yearDates as unknown as Prisma.InputJsonValue,
          ...(dto.paymentMethod !== undefined ? { paymentMethod: dto.paymentMethod } : {}),
          startDate: dbDate(startDate),
          endDate: endDate ? dbDate(endDate) : null,
          ...(dto.note !== undefined ? { note: clean(dto.note) } : {}),
        },
        include: COST_INCLUDE,
      });
      // Bugünden sonraki bekleyen ödemeler yeni tanıma göre baştan üretilir; ödenmiş ve atlanmışlara dokunulmaz.
      const removed = await tx.recurringCostOccurrence.deleteMany({ where: { recurringCostId: id, status: 'PENDING', invoiceId: null, dueDate: { gte: dbDate(today) } } });
      const generated = await this.generate(tx, updated, today > startDate ? today : startDate, plusDays(today, OCCURRENCE_HORIZON_DAYS));
      if (updated.autoInvoiceFrom) await this.openDue(tx, [branch], id);
      await audit(tx, access, {
        action: 'finance.recurring_saved',
        entityType: 'RECURRING_COST',
        entityId: id,
        meta: { name: updated.name, branchName: branch.name, before: { amount: c.amount, schedule: scheduleText(cur) }, after: { amount: updated.amount, schedule: scheduleText(input) }, removed: removed.count, generated },
      });
      const docs = await documentsOf(tx, 'RECURRING_COST', [id]);
      const tags = await tagsOf(tx, 'RECURRING_COST', [id]);
      return this.costView(updated, { nextDue: await this.nextDue(tx, id), documents: docs.get(id) ?? [], canManage: true, tags: tags.get(id) ?? [] });
    });
  }

  /** Arşivler (ileri tarihli bekleyen ödemeler kalkar) ya da geri alır. */
  setArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const c = await tx.recurringCost.findUnique({ where: { id }, include: COST_INCLUDE });
      if (!c) throw new NotFoundException('Sabit maliyet bulunamadı.');
      const branch = await coveredBranch(tx, access, c.branchId, ['FINANCE_MANAGE']);
      const today = businessToday(branch, this.now());
      const updated = await tx.recurringCost.update({ where: { id }, data: { archivedAt: archived ? this.now() : null }, include: COST_INCLUDE });
      let removed = 0;
      if (archived) removed = (await tx.recurringCostOccurrence.deleteMany({ where: { recurringCostId: id, status: 'PENDING', invoiceId: null, dueDate: { gte: dbDate(today) } } })).count;
      else await this.generate(tx, updated, today, plusDays(today, OCCURRENCE_HORIZON_DAYS));
      await audit(tx, access, { action: 'finance.recurring_archived', entityType: 'RECURRING_COST', entityId: id, meta: { name: c.name, branchName: branch.name, archived, removed } });
      const docs = await documentsOf(tx, 'RECURRING_COST', [id]);
      const tags = await tagsOf(tx, 'RECURRING_COST', [id]);
      return this.costView(updated, { nextDue: await this.nextDue(tx, id), documents: docs.get(id) ?? [], canManage: true, tags: tags.get(id) ?? [] });
    });
  }

  /**
   * Sabit gider detayı (57. aşama): tanım, bütün ödeme takvimi (ödenen,
   * bekleyen, atlanan), toplamlar, belgeler, bağlı cari ve değişiklik geçmişi.
   */
  detail(access: Access, id: string) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const c = await tx.recurringCost.findUnique({ where: { id }, include: COST_INCLUDE });
      if (!c) throw new NotFoundException('Sabit gider bulunamadı.');
      const branch = await coveredBranch(tx, access, c.branchId, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
      const canManage = access.coversBranch('FINANCE_MANAGE', branch);
      const today = businessToday(branch, this.now());
      if (!readOnlyRequest() && !c.archivedAt) await this.topUp(tx, [branch]);
      const occ = await tx.recurringCostOccurrence.findMany({ where: { recurringCostId: id }, include: OCC_INCLUDE, orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }], take: 1000 });
      const items = occ.map((o) => this.occView(o, today, canManage));
      const expenseIds = items.map((i) => i.expenseId).filter((x): x is string => !!x);
      const expenses = expenseIds.length
        ? await tx.expense.findMany({ where: { id: { in: expenseIds } }, select: { id: true, amount: true, businessDate: true, paymentMethod: true, deletedAt: true } })
        : [];
      const expenseOf = new Map(expenses.map((e) => [e.id, e]));
      const expenseDocs = await documentsOf(tx, 'EXPENSE', expenseIds);
      const docs = await documentsOf(tx, 'RECURRING_COST', [id]);
      const tags = await tagsOf(tx, 'RECURRING_COST', [id]);
      const supplier = c.supplierId ? await tx.ledgerParty.findUnique({ where: { id: c.supplierId }, select: { id: true, name: true, archivedAt: true } }) : null;
      const logs = await tx.auditLog.findMany({ where: { entityType: 'RECURRING_COST', entityId: id }, orderBy: { createdAt: 'desc' }, take: 50 });
      const actorIds = [...new Set(logs.map((l) => l.actorUserId).filter((x): x is string => !!x))];
      const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : [];
      const actorOf = new Map(actors.map((u) => [u.id, u.fullName]));
      const sum = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).reduce((a, i) => a + i.amount, 0);
      const count = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).length;
      // Ödenen tutar, ödeme sırasında doğan giderin gerçek tutarıdır (planlanandan farklı girilmiş olabilir).
      const paidAmount = (i: (typeof items)[number]) => {
        const e = i.expenseId ? expenseOf.get(i.expenseId) : undefined;
        return e && !e.deletedAt ? e.amount : i.amount;
      };
      const paid = items.filter((i) => i.status === 'PAID');
      const lastPaid = paid.length ? paid.reduce((a, i) => (i.dueDate > a.dueDate ? i : a)) : null;
      return {
        cost: this.costView(c, { nextDue: await this.nextDue(tx, id), documents: docs.get(id) ?? [], canManage, tags: tags.get(id) ?? [] }),
        today,
        monthlyEstimate: c.archivedAt ? 0 : monthlyEquivalent(c),
        supplier: supplier ? { id: supplier.id, name: supplier.name, archived: !!supplier.archivedAt } : null,
        totals: {
          paid: paid.reduce((a, i) => a + paidAmount(i), 0),
          paidCount: paid.length,
          pending: sum((i) => i.status === 'PENDING'),
          pendingCount: count((i) => i.status === 'PENDING'),
          overdue: sum((i) => i.overdue),
          overdueCount: count((i) => i.overdue),
          skippedCount: count((i) => i.status === 'SKIPPED'),
          upcoming30: sum((i) => i.status === 'PENDING' && i.dueDate >= today && i.dueDate <= plusDays(today, 30)),
          lastPaidDate: lastPaid?.dueDate ?? null,
          lastPaidAmount: lastPaid ? paidAmount(lastPaid) : null,
        },
        occurrences: items.map((i) => {
          const e = i.expenseId ? expenseOf.get(i.expenseId) : undefined;
          return {
            ...i,
            expense: e ? { id: e.id, amount: e.amount, businessDate: dayOf(e.businessDate), paymentMethodLabel: labelText(PAYMENT_METHOD_LABEL[e.paymentMethod as PaymentMethodKey]), deleted: !!e.deletedAt, documents: (expenseDocs.get(e.id) ?? []).length } : null,
          };
        }),
        history: logs.map((l) => ({ id: l.id, action: l.action, label: labelText((AUDIT_ACTIONS as Record<string, string>)[l.action]) ?? l.action, at: l.createdAt, actorName: l.actorUserId ? (actorOf.get(l.actorUserId) ?? null) : null, meta: l.meta })),
      };
    });
  }

  /** Beklenen ödemeler takvimi: gecikenler, bugünküler, yaklaşanlar. */
  occurrences(access: Access, q: OccurrenceQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], q);
      const today = branches.length ? businessToday(branches[0], this.now()) : dayIn(this.now(), 'Europe/Istanbul');
      // Zamanlanmış iş kapalı olsa da takvim eksik kalmasın.
      if (!readOnlyRequest()) await this.topUp(tx, branches);
      const range =
        q.from || q.to
          ? resolveRange(q.from, q.to, today, 60)
          : { from: plusDays(today, -30), to: plusDays(today, OCCURRENCE_HORIZON_DAYS) };
      const rows = await tx.recurringCostOccurrence.findMany({
        where: {
          branchId: { in: branches.map((b) => b.id) },
          dueDate: { gte: dbDate(range.from), lte: dbDate(range.to) },
          ...(q.status ? { status: q.status } : {}),
        },
        include: OCC_INCLUDE,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 2000,
      });
      // Aralığın dışında kalmış eski gecikenler de gözden kaçmasın.
      const overdueBefore = q.status && q.status !== 'PENDING' ? 0 : await tx.recurringCostOccurrence.count({ where: { branchId: { in: branches.map((b) => b.id) }, status: 'PENDING', dueDate: { lt: dbDate(range.from) } } });
      const items = rows.map((o) => this.occView(o, today, access.coversBranch('FINANCE_MANAGE', { id: o.branchId, businessId: o.businessId })));
      const sum = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).reduce((a, i) => a + i.amount, 0);
      return {
        from: range.from,
        to: range.to,
        today,
        items,
        totals: {
          pending: sum((i) => i.status === 'PENDING'),
          overdue: sum((i) => i.overdue),
          overdueCount: items.filter((i) => i.overdue).length,
          next7Days: sum((i) => i.status === 'PENDING' && i.dueDate >= today && i.dueDate <= plusDays(today, 7)),
          paid: sum((i) => i.status === 'PAID'),
        },
        overdueBefore,
      };
    });
  }

  private async loadOccurrence(tx: Tx, access: Access, id: string) {
    // Aynı anda gelen iki "ödendi" isteği sıraya girer; ikincisi ödenmiş durumu görür, ikinci gider yazılmaz.
    await tx.$queryRaw`SELECT 1 FROM recurring_cost_occurrences WHERE id = ${id}::uuid FOR UPDATE`;
    const o = await tx.recurringCostOccurrence.findUnique({ where: { id }, include: { ...OCC_INCLUDE, recurringCost: { include: { category: { select: { name: true } } } } } });
    if (!o) throw new NotFoundException('Beklenen ödeme bulunamadı.');
    const branch = await coveredBranch(tx, access, o.branchId, ['FINANCE_MANAGE']);
    return { o, branch };
  }

  /** Ödendi işaretler: o güne bir gider kaydı oluşur ve ödemeye bağlanır. */
  pay(access: Access, id: string, dto: PayOccurrenceDto) {
    return this.db.run(access, async (tx) => {
      const { o, branch } = await this.loadOccurrence(tx, access, id);
      if (o.status === 'PAID') throw new ConflictException('Bu ödeme zaten ödendi olarak işaretli.');
      assertNoLiveInvoice(o.invoice);
      const today = businessToday(branch, this.now());
      const due = dayOf(o.dueDate);
      const paidDate = dto.paidDate ? mustDay(dto.paidDate, 'Ödeme tarihi') : due > today ? today : due;
      if (paidDate > today) throw new BadRequestException('İleri tarihli ödeme işaretlenemez.');
      const method = dto.paymentMethod ?? o.recurringCost.paymentMethod;
      if (method === 'CASH_REGISTER') await assertCashDayOpen(tx, o.branchId, paidDate);
      const amount = dto.amount ?? o.amount;
      const name = await actorName(tx, access);
      const expense = await tx.expense.create({
        data: {
          accountId: access.accountId,
          businessId: o.businessId,
          branchId: o.branchId,
          categoryId: o.recurringCost.categoryId,
          businessDate: dbDate(paidDate),
          description: o.recurringCost.name,
          amount,
          paymentMethod: method,
          supplierName: o.recurringCost.supplierName,
          supplierId: o.recurringCost.supplierId,
          source: 'RECURRING',
          createdById: access.membershipId,
          createdByName: name,
        },
      });
      // Ödemeden doğan gider, sabit maliyetin etiketlerini taşır.
      await copyTags(tx, access.accountId, { type: 'RECURRING_COST', id: o.recurringCostId }, { type: 'EXPENSE', id: expense.id });
      const updated = await tx.recurringCostOccurrence.update({
        where: { id },
        data: { status: 'PAID', expenseId: expense.id, decidedAt: this.now(), decidedById: access.membershipId, decidedByName: name, note: clean(dto.note) },
        include: OCC_INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.recurring_paid',
        entityType: 'RECURRING_COST',
        entityId: o.recurringCostId,
        meta: { occurrenceId: id, name: o.recurringCost.name, branchName: branch.name, dueDate: due, paidDate, expected: o.amount, amount, expenseId: expense.id },
      });
      return this.occView(updated, today, true);
    });
  }

  /** Bu seferlik ödenmeyecek (ör. o ay fatura gelmedi). */
  skip(access: Access, id: string, dto: SkipOccurrenceDto) {
    return this.db.run(access, async (tx) => {
      const { o, branch } = await this.loadOccurrence(tx, access, id);
      if (o.status !== 'PENDING') throw new ConflictException('Yalnızca bekleyen ödeme atlanabilir.');
      assertNoLiveInvoice(o.invoice);
      const name = await actorName(tx, access);
      const updated = await tx.recurringCostOccurrence.update({
        where: { id },
        data: { status: 'SKIPPED', decidedAt: this.now(), decidedById: access.membershipId, decidedByName: name, note: clean(dto.note) },
        include: OCC_INCLUDE,
      });
      await audit(tx, access, { action: 'finance.recurring_skipped', entityType: 'RECURRING_COST', entityId: o.recurringCostId, meta: { occurrenceId: id, name: o.recurringCost.name, branchName: branch.name, dueDate: dayOf(o.dueDate), note: clean(dto.note) } });
      return this.occView(updated, businessToday(branch, this.now()), true);
    });
  }

  /** Ödendi ya da atlandı işaretini geri alır; ödemeden oluşan gider silinir. */
  reset(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { o, branch } = await this.loadOccurrence(tx, access, id);
      if (o.status === 'PENDING') throw new ConflictException('Bu ödeme zaten bekliyor.');
      if (liveInvoice(o.invoice)) throw new ConflictException({ statusCode: 409, code: 'OCCURRENCE_INVOICED', message: tmsg('Bu ödeme {documentNo} numaralı faturayla kapandı. Geri almak için faturanın onayını kaldırın.', { documentNo: o.invoice!.documentNo }), invoiceId: o.invoice!.id });
      const name = await actorName(tx, access);
      if (o.expenseId) {
        const e = await tx.expense.findUnique({ where: { id: o.expenseId } });
        if (e && !e.deletedAt) {
          if (e.paymentMethod === 'CASH_REGISTER') {
            await assertCashDayOpen(tx, e.branchId, dayOf(e.businessDate));
            await assertExpenseTillOpen(tx, e);
          }
          await tx.expense.update({ where: { id: e.id }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: name } });
        }
      }
      const updated = await tx.recurringCostOccurrence.update({
        where: { id },
        data: { status: 'PENDING', expenseId: null, decidedAt: null, decidedById: null, decidedByName: null, note: null },
        include: OCC_INCLUDE,
      });
      await audit(tx, access, { action: 'finance.recurring_reset', entityType: 'RECURRING_COST', entityId: o.recurringCostId, meta: { occurrenceId: id, name: o.recurringCost.name, branchName: branch.name, dueDate: dayOf(o.dueDate), was: o.status, expenseId: o.expenseId } });
      return this.occView(updated, businessToday(branch, this.now()), true);
    });
  }

  /** Taslak faturanın carisi olacak tedarikçi kartı. */
  private async assertSupplier(tx: Tx, supplierId: string | null | undefined) {
    const party = supplierId ? await tx.ledgerParty.findUnique({ where: { id: supplierId }, select: { isSupplier: true, archivedAt: true } }) : null;
    if (!party?.isSupplier || party.archivedAt) throw supplierRequired();
  }

  private async category(tx: Tx, access: Access, businessId: string, categoryId: string) {
    await ensureCategories(tx, access.accountId, businessId);
    const category = await tx.expenseCategory.findFirst({ where: { id: categoryId, businessId } });
    if (!category) throw new BadRequestException('Kategori bu işletmeye ait değil.');
    if (category.archivedAt) throw new BadRequestException('Arşivlenmiş kategori seçilemez.');
    return category;
  }

  private async nextDue(tx: Tx, costId: string): Promise<string | null> {
    const next = await tx.recurringCostOccurrence.findFirst({ where: { recurringCostId: costId, status: 'PENDING' }, orderBy: { dueDate: 'asc' }, select: { dueDate: true } });
    return next ? dayOf(next.dueDate) : null;
  }
}

function monthlyEquivalent(c: { amount: number; schedule: string; monthDays: number[]; yearDates: unknown }): number {
  if (c.schedule === 'DAILY') return c.amount * 30;
  if (c.schedule === 'MONTHLY') return c.amount * Math.max(1, c.monthDays.length);
  if (c.schedule === 'YEARLY') return Math.round((c.amount * Math.max(1, yearDatesOf(c.yearDates).length)) / 12);
  return 0;
}
