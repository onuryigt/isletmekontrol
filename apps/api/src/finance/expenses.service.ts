import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { assertPeriodOpen } from '../accounting/period-lock';
import { audit } from '../audit/audit';
import { inChunks, ROW_CHUNK } from '../db/id-list';
import { MixedCurrencyException, moneyHead, resolve } from '../sales/currency';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { dayIn } from '../workforce/dates';
import { dayOf, EXPENSE_SOURCE_LABEL, MAX_DOCUMENTS_PER_OWNER, PAYMENT_METHOD_LABEL, PaymentMethodKey, plusDays, ratioPct, SUBMIT_BACK_DAYS } from './finance';
import {
  actorName,
  assertCashDayOpen,
  businessToday,
  coveredBranch,
  dbDate,
  ensureCategories,
  FinBranch,
  mustDay,
  requireAny,
  resolveRange,
  revenueDays,
  visibleBranches,
} from './finance-common';
import { detectDocument, FinanceDocumentStorage, maxDocumentBytes } from './finance-document-storage';
import { CreateExpenseDto, ExpenseListQueryDto, UpdateExpenseDto } from './finance.dto';
import { expenseTagFits, LEDGER_READERS, resolveSupplier, setTags, tagFilter, tagsOf, TagView } from './ledger-common';
import { tmsg } from '../i18n/msg';
import { assertExpenseTillOpen } from '../pos/drawer/days';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

export interface UploadedDocument {
  buffer: Buffer;
  size: number;
}

export type DocumentOwner = 'EXPENSE' | 'RECURRING_COST' | 'OTHER_PAYMENT' | 'INVOICE' | 'CHEQUE';

interface DocOwner {
  id: string;
  businessId: string;
  createdById: string | null;
  source?: string;
  /** Fatura belgesinde durum: iptal edilen faturaya belge eklenmez. */
  invoiceStatus?: string;
  /** s-finans: çek/senet görüntüsü; yazma INVOICE_APPROVE ya da FINANCE_MANAGE, okuma hazine okuyucuları. */
  cheque?: boolean;
}

const DOCUMENT_WRITERS = ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'INVOICE_CREATE', 'INVOICE_APPROVE'] as const;

const EXPENSE_INCLUDE = {
  branch: { select: { name: true } },
  category: { select: { name: true } },
  occurrence: { select: { id: true, recurringCost: { select: { id: true, name: true } } } },
} satisfies Prisma.ExpenseInclude;

type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof EXPENSE_INCLUDE }>;

/** Liste en fazla bu kadar satır döner; toplamlar her zaman tamdır. */
const LIST_LIMIT = 1000;
const EXPORT_LIMIT = 20_000;

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim().replace(/\s+/g, ' ');
  return t || null;
};

export async function documentsOf(tx: Tx, ownerType: DocumentOwner, ownerIds: string[]) {
  const map = new Map<string, { id: string; mimeType: string; sizeBytes: number; uploadedByName: string; createdAt: Date }[]>();
  if (!ownerIds.length) return map;
  const rows = await inChunks(ownerIds, (part) => tx.financeDocument.findMany({ where: { ownerType, ownerId: { in: part } }, orderBy: { createdAt: 'asc' } }));
  for (const d of rows) {
    const list = map.get(d.ownerId) ?? [];
    list.push({ id: d.id, mimeType: d.mimeType, sizeBytes: d.sizeBytes, uploadedByName: d.uploadedByName, createdAt: d.createdAt });
    map.set(d.ownerId, list);
  }
  return map;
}

@Injectable()
export class ExpensesService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly storage: FinanceDocumentStorage,
  ) {}

  private view(e: ExpenseRow, docs: ReturnType<typeof documentsOf> extends Promise<infer M> ? M : never, canManage: boolean, tags: TagView[] = []) {
    return {
      id: e.id,
      businessId: e.businessId,
      branchId: e.branchId,
      branchName: e.branch.name,
      categoryId: e.categoryId,
      categoryName: e.category.name,
      businessDate: dayOf(e.businessDate),
      description: e.description,
      amount: e.amount,
      paymentMethod: e.paymentMethod,
      paymentMethodLabel: labelText(PAYMENT_METHOD_LABEL[e.paymentMethod as PaymentMethodKey]),
      supplierName: e.supplierName,
      supplierId: e.supplierId,
      /** Onaylı bir faturadan oluştuysa o fatura: gider elle değiştirilemez. */
      invoiceId: e.invoiceId,
      tags,
      source: e.source,
      sourceLabel: labelText(EXPENSE_SOURCE_LABEL[e.source]),
      recurring: e.occurrence ? { occurrenceId: e.occurrence.id, costId: e.occurrence.recurringCost.id, name: e.occurrence.recurringCost.name } : null,
      createdByName: e.createdByName,
      createdAt: e.createdAt,
      updatedByName: e.updatedByName,
      updatedAt: e.updatedAt,
      documents: docs.get(e.id) ?? [],
      canManage: canManage && e.source !== 'INVOICE' && e.source !== 'POS',
    };
  }

  private where(branches: FinBranch[], range: { from: string; to: string }, q: ExpenseListQueryDto, tagged: { id?: { in: string[] } } = {}): Prisma.ExpenseWhereInput {
    const term = q.q?.trim();
    return {
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...tagged,
      branchId: { in: branches.map((b) => b.id) },
      deletedAt: null,
      businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) },
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(term
        ? { OR: [trContains('description', term), trContains('supplierName', term)] }
        : {}),
    };
  }

  /** Bu giderleri bağlı kayıtlarıyla, verilen sırayla açar. */
  private open(tx: Tx, ids: string[], orderBy: Prisma.ExpenseOrderByWithRelationInput[]): Promise<ExpenseRow[]> {
    return inChunks(ids, (part) => tx.expense.findMany({ where: { id: { in: part } }, include: EXPENSE_INCLUDE, orderBy }), ROW_CHUNK);
  }

  /** Listenin ilk satırları ile kategori ve ödeme türü toplamları. */
  private async listed(tx: Tx, where: Prisma.ExpenseWhereInput, keep: ((id: string) => boolean) | null) {
    const orderBy: Prisma.ExpenseOrderByWithRelationInput[] = [{ businessDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];
    if (!keep) {
      return Promise.all([
        tx.expense.findMany({ where, include: EXPENSE_INCLUDE, orderBy, take: LIST_LIMIT + 1 }),
        tx.expense.groupBy({ by: ['categoryId'], where, _sum: { amount: true }, _count: { _all: true } }),
        tx.expense.groupBy({ by: ['paymentMethod'], where, _sum: { amount: true }, _count: { _all: true } }),
      ]);
    }
    const found = (await tx.expense.findMany({ where, select: { id: true, categoryId: true, paymentMethod: true, amount: true }, orderBy })).filter((e) => keep(e.id));
    const groups = <K extends string>(key: (e: (typeof found)[number]) => K) => {
      const sums = new Map<K, { _sum: { amount: number }; _count: { _all: number } }>();
      for (const e of found) {
        const g = sums.get(key(e)) ?? { _sum: { amount: 0 }, _count: { _all: 0 } };
        g._sum.amount += e.amount;
        g._count._all += 1;
        sums.set(key(e), g);
      }
      return [...sums];
    };
    return [
      await this.open(tx, found.slice(0, LIST_LIMIT + 1).map((e) => e.id), orderBy),
      groups((e) => e.categoryId).map(([categoryId, g]) => ({ categoryId, ...g })),
      groups((e) => e.paymentMethod).map(([paymentMethod, g]) => ({ paymentMethod, ...g })),
    ] as const;
  }

  /** Gider listesi, toplamlar, kategori ve ödeme türü dağılımı, ciroya oran. */
  list(access: Access, q: ExpenseListQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], { ...q, includeArchived: true });
      const range = resolveRange(q.from, q.to, dayIn(this.now(), branches[0]?.tz ?? 'Europe/Istanbul'), 30);
      const tagged = await tagFilter(tx, 'EXPENSE', q.tagId);
      const [rows, byCategory, byMethod] = await this.listed(tx, this.where(branches, range, q, tagged.where), tagged.keep);
      const total = byCategory.reduce((a, r) => a + (r._sum.amount ?? 0), 0);
      const count = byCategory.reduce((a, r) => a + r._count._all, 0);
      const names = await tx.expenseCategory.findMany({ where: { id: { in: byCategory.map((r) => r.categoryId) } }, select: { id: true, name: true } });
      const nameOf = new Map(names.map((n) => [n.id, n.name]));
      const items = rows.slice(0, LIST_LIMIT);
      const docs = await documentsOf(tx, 'EXPENSE', items.map((e) => e.id));
      const tags = await tagsOf(tx, 'EXPENSE', items.map((e) => e.id));

      // Kasa giderleri işletmenin biriminde yazılır; birimler farklıysa ortak tutar yoktur.
      const money = resolve(branches.map((b) => b.currency), []);
      const single = money.currencies.length <= 1;
      const otherCurrencies = new Set<string>();
      // Ciroya oran: yalnızca bütün listelenen şubelerde ciroyu görebilen için.
      const seesRevenue = branches.length > 0 && branches.every((b) => access.coversBranch('FINANCE_VIEW', b));
      let revenue: { net: number; ratioPct: number | null } | null = null;
      if (seesRevenue) {
        const lookup = await revenueDays(tx, branches, range.from, range.to, access.moduleEnabled('SALES'));
        let net = 0;
        const keys = new Set([...lookup.till.keys(), ...lookup.manual.keys()]);
        for (const k of keys) {
          const [branchId, day] = k.split('|');
          net += lookup.of(branchId, day).net ?? 0;
        }
        for (const d of lookup.till.values()) for (const c of d.currencies ?? []) if (!money.currencies.includes(c)) otherCurrencies.add(c);
        if (single && !otherCurrencies.size) revenue = { net, ratioPct: ratioPct(total, net) };
      }
      const currencyOf = new Map(branches.map((b) => [b.id, b.currency]));
      const share = <T extends { amount: number; count: number }>(r: T) => ({ ...r, amount: single ? r.amount : null });
      return {
        ...money,
        /** Dönemin satışında giderlerden başka birim varsa oran verilmez. */
        otherCurrencies: [...otherCurrencies].sort(),
        from: range.from,
        to: range.to,
        items: items.map((e) => ({ ...this.view(e, docs, access.coversBranch('FINANCE_MANAGE', { id: e.branchId, businessId: e.businessId }), tags.get(e.id) ?? []), currency: currencyOf.get(e.branchId)! })),
        truncated: rows.length > LIST_LIMIT,
        total: { amount: single ? total : null, count },
        byCategory: byCategory
          .map((r) => ({ categoryId: r.categoryId, name: nameOf.get(r.categoryId) ?? '', amount: r._sum.amount ?? 0, count: r._count._all, sharePct: single ? (ratioPct(r._sum.amount ?? 0, total) ?? 0) : null }))
          .sort((a, b) => (single ? b.amount - a.amount : b.count - a.count) || a.name.localeCompare(b.name, 'tr'))
          .map(share),
        byMethod: byMethod
          .map((r) => ({ method: r.paymentMethod, label: labelText(PAYMENT_METHOD_LABEL[r.paymentMethod as PaymentMethodKey]), amount: r._sum.amount ?? 0, count: r._count._all }))
          .sort((a, b) => (single ? b.amount - a.amount : b.count - a.count) || a.label.localeCompare(b.label, 'tr'))
          .map(share),
        revenue,
        canCreate: branches.some((b) => access.coversBranch('FINANCE_MANAGE', b)),
      };
    });
  }

  /** Dışa aktarma satırları (CSV / Excel). */
  async export(access: Access, q: ExpenseListQueryDto, lang: Lang = 'tr'): Promise<{ filename: string; mime: string; body: string | Buffer; meta: Record<string, unknown> }> {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    const { rows, range, currency } = await this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], { ...q, includeArchived: true });
      const range = resolveRange(q.from, q.to, dayIn(this.now(), branches[0]?.tz ?? 'Europe/Istanbul'), 30);
      const { where: tagged, keep } = await tagFilter(tx, 'EXPENSE', q.tagId);
      const orderBy: Prisma.ExpenseOrderByWithRelationInput[] = [{ businessDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
      // Bağlı kayıtlar satır başına iki değerle sorulur: 16 binden uzun dosya tek seferde açılamaz.
      const found = await tx.expense.findMany({ where: this.where(branches, range, q, tagged), select: { id: true }, orderBy, ...(keep ? {} : { take: EXPORT_LIMIT }) });
      const ids = (keep ? found.filter((e) => keep(e.id)) : found).slice(0, EXPORT_LIMIT).map((e) => e.id);
      const { currency, currencies } = resolve(branches.map((b) => b.currency), []);
      if (currencies.length > 1) throw new MixedCurrencyException(currencies);
      return { rows: await this.open(tx, ids, orderBy), range, currency };
    }, { timeoutMs: 30_000 });
    const columns: CsvColumn<ExpenseRow>[] = [
      { header: t(lang, 'Tarih'), value: (e) => dayOf(e.businessDate) },
      { header: t(lang, 'Şube'), value: (e) => e.branch.name },
      { header: t(lang, 'Kategori'), value: (e) => e.category.name },
      { header: t(lang, 'Açıklama'), value: (e) => e.description },
      { header: t(lang, 'Tedarikçi'), value: (e) => e.supplierName },
      { header: t(lang, 'Ödeme şekli'), value: (e) => PAYMENT_METHOD_LABEL[e.paymentMethod as PaymentMethodKey] },
      { header: moneyHead(t(lang, 'Tutar (TL)'), currency), value: (e) => e.amount / 100 },
      { header: t(lang, 'Kaynak'), value: (e) => EXPENSE_SOURCE_LABEL[e.source] },
      { header: t(lang, 'Giren'), value: (e) => e.createdByName },
    ];
    const meta = { from: range.from, to: range.to, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: rows.length };
    const base = `giderler-${range.from}_${range.to}`;
    if (q.format === 'xlsx') {
      const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
      return { filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([{ name: t(lang, 'Giderler'), rows: sheet, widths: [12, 20, 24, 36, 24, 18, 14, 16, 22] }]), meta };
    }
    return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows), meta };
  }

  /**
   * Gider ekler. Gider yöneticisi her türlü gideri girer. Kasa kapanışı
   * giren kişi yalnızca kasadan ödenen gideri, yalnızca kapanış girebildiği
   * günlere yazabilir (kapanış formundaki gider satırı).
   */
  create(access: Access, dto: CreateExpenseDto) {
    requireAny(access, ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT']);
    const request = requestKey(access, ['expense'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT'], { active: true });
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.expense.findUnique({ where: { id: request.id }, include: EXPENSE_INCLUDE });
        if (!old || old.deletedAt) return requestReused();
        const ids = [old.id];
        return { ...this.view(old, await documentsOf(tx, 'EXPENSE', ids), access.coversBranch('FINANCE_MANAGE', branch), (await tagsOf(tx, 'EXPENSE', ids)).get(old.id) ?? []), duplicate: true };
      }
      const day = mustDay(dto.businessDate);
      const today = businessToday(branch, this.now());
      if (day > today) throw new BadRequestException('İleri tarihli gider girilemez. Beklenen ödemeler için sabit maliyet tanımlayın.');
      await assertPeriodOpen(tx, branch.businessId, day);
      const manager = access.coversBranch('FINANCE_MANAGE', branch);
      if (!manager) {
        if (dto.paymentMethod !== 'CASH_REGISTER') throw new ForbiddenException('Yalnızca kasadan ödenen gideri girebilirsiniz.');
        if (!access.coversBranch('CASH_CLOSE_EDIT', branch) && day < plusDays(today, -SUBMIT_BACK_DAYS)) {
          throw new ForbiddenException(tmsg('En fazla {days} gün geriye gider girebilirsiniz.', { days: SUBMIT_BACK_DAYS }));
        }
      }
      await ensureCategories(tx, access.accountId, branch.businessId);
      const category = await tx.expenseCategory.findFirst({ where: { id: dto.categoryId, businessId: branch.businessId } });
      if (!category) throw new BadRequestException('Kategori bu işletmeye ait değil.');
      if (category.archivedAt) throw new BadRequestException('Arşivlenmiş kategoriye gider yazılamaz.');
      if (dto.paymentMethod === 'CASH_REGISTER') await assertCashDayOpen(tx, branch.id, day);
      const name = await actorName(tx, access);
      const supplier = await resolveSupplier(tx, branch.businessId, dto);
      if (dto.tagIds?.length && !manager) throw new ForbiddenException('Etiket takmak için gider yönetme yetkisi gerekir.');
      const row = await tx.expense.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          categoryId: category.id,
          businessDate: dbDate(day),
          description: clean(dto.description),
          amount: dto.amount,
          paymentMethod: dto.paymentMethod,
          supplierName: supplier?.supplierName ?? null,
          supplierId: supplier?.supplierId ?? null,
          source: dto.fromClosing || !manager ? 'CLOSING' : 'MANUAL',
          createdById: access.membershipId,
          createdByName: name,
        },
        include: EXPENSE_INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.expense_created',
        entityType: 'EXPENSE',
        entityId: row.id,
        meta: { branchName: branch.name, businessDate: day, category: category.name, amount: dto.amount, paymentMethod: dto.paymentMethod },
        request,
      });
      await setTags(tx, access.accountId, branch.businessId, 'EXPENSE', row.id, dto.tagIds, expenseTagFits);
      const tags = dto.tagIds?.length ? await tagsOf(tx, 'EXPENSE', [row.id]) : new Map<string, TagView[]>();
      return this.view(row, new Map(), manager, tags.get(row.id) ?? []);
    }));
  }

  /** Bu gideri değiştirebilir ya da silebilir mi? */
  private async assertCanChange(tx: Tx, access: Access, e: { branchId: string; businessId: string; source: string; createdById: string | null; businessDate: Date; paymentMethod: string }) {
    const ref = { id: e.branchId, businessId: e.businessId };
    if (access.coversBranch('FINANCE_MANAGE', ref)) return;
    // Kapanış giren kişi, kapanış formundan kendi eklediği kasa giderini kapanış gönderilene kadar düzeltebilir.
    const own = e.source === 'CLOSING' && e.createdById === access.membershipId && e.paymentMethod === 'CASH_REGISTER';
    if (!own || !(access.coversBranch('CASH_CLOSE_SUBMIT', ref) || access.coversBranch('CASH_CLOSE_EDIT', ref))) {
      throw new ForbiddenException('Bu gideri değiştirme yetkiniz yok.');
    }
    if (!access.coversBranch('CASH_CLOSE_EDIT', ref)) {
      const closing = await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: e.branchId, businessDate: e.businessDate } }, select: { status: true } });
      if (closing && (closing.status === 'SUBMITTED' || closing.status === 'APPROVED')) {
        throw new ForbiddenException('Kapanış gönderildi: bu gider artık yalnızca yönetici tarafından değiştirilebilir.');
      }
    }
  }

  update(access: Access, id: string, dto: UpdateExpenseDto) {
    requireAny(access, ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT']);
    return this.db.run(access, async (tx) => {
      const e = await tx.expense.findUnique({ where: { id }, include: EXPENSE_INCLUDE });
      if (!e || e.deletedAt) throw new NotFoundException('Gider bulunamadı.');
      if (e.source === 'POS') throw new ConflictException('Bu gider satış ekranında yönetici onayıyla değiştirilebilir.');
      if (e.source === 'INVOICE') throw new ConflictException('Bu gider onaylı bir faturadan oluştu. Değiştirmek için faturanın onayını kaldırın.');
      await this.assertCanChange(tx, access, e);
      const branch = await coveredBranch(tx, access, e.branchId, ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT']);
      const manager = access.coversBranch('FINANCE_MANAGE', branch);
      const oldDay = dayOf(e.businessDate);
      const day = dto.businessDate ? mustDay(dto.businessDate) : oldDay;
      await assertPeriodOpen(tx, e.businessId, oldDay, day);
      const method = dto.paymentMethod ?? e.paymentMethod;
      if (!manager && (method !== 'CASH_REGISTER' || day !== oldDay)) throw new ForbiddenException('Yalnızca tutarı, kategoriyi ve açıklamayı değiştirebilirsiniz.');
      if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli gider girilemez.');
      // Kasadan ödenen gider, eski ve yeni gününün onaylı kapanışını bozamaz.
      const moneyChanged = dto.amount !== undefined && dto.amount !== e.amount;
      const moved = day !== oldDay || method !== e.paymentMethod;
      if (e.paymentMethod === 'CASH_REGISTER' && (moneyChanged || moved)) await assertExpenseTillOpen(tx, e);
      if (e.paymentMethod === 'CASH_REGISTER' && (moneyChanged || day !== oldDay || method !== 'CASH_REGISTER')) await assertCashDayOpen(tx, e.branchId, oldDay);
      if (method === 'CASH_REGISTER' && (moneyChanged || day !== oldDay || e.paymentMethod !== 'CASH_REGISTER')) await assertCashDayOpen(tx, e.branchId, day);
      let categoryId = e.categoryId;
      if (dto.categoryId && dto.categoryId !== e.categoryId) {
        const category = await tx.expenseCategory.findFirst({ where: { id: dto.categoryId, businessId: e.businessId } });
        if (!category) throw new BadRequestException('Kategori bu işletmeye ait değil.');
        if (category.archivedAt) throw new BadRequestException('Arşivlenmiş kategoriye gider yazılamaz.');
        categoryId = category.id;
      }
      const name = await actorName(tx, access);
      const supplier = await resolveSupplier(tx, e.businessId, dto, e.supplierId);
      if (dto.tagIds !== undefined && !manager) throw new ForbiddenException('Etiket takmak için gider yönetme yetkisi gerekir.');
      const updated = await tx.expense.update({
        where: { id },
        data: {
          categoryId,
          businessDate: dbDate(day),
          amount: dto.amount ?? e.amount,
          paymentMethod: method,
          ...(dto.description !== undefined ? { description: clean(dto.description) } : {}),
          ...(supplier ? supplier : {}),
          updatedById: access.membershipId,
          updatedByName: name,
        },
        include: EXPENSE_INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.expense_updated',
        entityType: 'EXPENSE',
        entityId: id,
        meta: {
          branchName: e.branch.name,
          before: { businessDate: oldDay, amount: e.amount, paymentMethod: e.paymentMethod, category: e.category.name },
          after: { businessDate: day, amount: updated.amount, paymentMethod: updated.paymentMethod, category: updated.category.name },
        },
      });
      await setTags(tx, access.accountId, e.businessId, 'EXPENSE', id, dto.tagIds, expenseTagFits);
      const docs = await documentsOf(tx, 'EXPENSE', [id]);
      const tags = await tagsOf(tx, 'EXPENSE', [id]);
      return this.view(updated, docs, manager, tags.get(id) ?? []);
    });
  }

  /** Gideri siler: satır kalır (kim, ne zaman sildi), raporlara girmez. */
  /** `keeps`: aynı paranın duracak olan kaydı. O da silindiyse silinmez: iki kişi birer kaydını silince gider kaybolmasın. */
  remove(access: Access, id: string, keeps?: string) {
    requireAny(access, ['FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT']);
    return this.db.run(access, async (tx) => {
      if (keeps) {
        const live = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text FROM expenses WHERE id IN (${id}::uuid, ${keeps}::uuid) AND deleted_at IS NULL ORDER BY id FOR UPDATE`);
        if (live.length !== 2) throw new ConflictException('Bu giderlerden biri değişmiş ya da karar verilmiş. Liste yenilendi, yeniden bakın.');
      }
      const e = await tx.expense.findUnique({ where: { id }, include: EXPENSE_INCLUDE });
      if (!e || e.deletedAt) throw new NotFoundException('Gider bulunamadı.');
      if (e.source === 'POS') throw new ConflictException('Bu gider satış ekranında yönetici onayıyla değiştirilebilir.');
      if (e.source === 'INVOICE') throw new ConflictException('Bu gider onaylı bir faturadan oluştu. Silmek için faturanın onayını kaldırın ya da faturayı iptal edin.');
      await this.assertCanChange(tx, access, e);
      if (e.occurrence) throw new ConflictException('Bu gider bir sabit maliyet ödemesinden oluştu. Silmek için sabit maliyetler sayfasında ödemeyi geri alın.');
      await assertPeriodOpen(tx, e.businessId, dayOf(e.businessDate));
      if (e.paymentMethod === 'CASH_REGISTER') {
        await assertCashDayOpen(tx, e.branchId, dayOf(e.businessDate));
        await assertExpenseTillOpen(tx, e);
      }
      const name = await actorName(tx, access);
      await tx.expense.update({ where: { id }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: name } });
      await audit(tx, access, {
        action: 'finance.expense_deleted',
        entityType: 'EXPENSE',
        entityId: id,
        meta: { branchName: e.branch.name, businessDate: dayOf(e.businessDate), category: e.category.name, amount: e.amount, paymentMethod: e.paymentMethod, description: e.description },
      });
    });
  }

  // --- Belgeler (fiş, fatura) ---

  /** Belgenin bağlı olduğu kaydın şubesi. */
  private async ownerBranch(tx: Tx, ownerType: DocumentOwner, ownerId: string): Promise<DocOwner> {
    if (ownerType === 'INVOICE') {
      const i = await tx.ledgerInvoice.findUnique({ where: { id: ownerId }, select: { branchId: true, businessId: true, createdById: true, deletedAt: true, status: true } });
      if (!i || i.deletedAt) throw new NotFoundException('Belge bulunamadı.');
      return { id: i.branchId, businessId: i.businessId, createdById: i.createdById, invoiceStatus: i.status };
    }
    if (ownerType === 'CHEQUE') {
      const c = await tx.cheque.findUnique({ where: { id: ownerId }, select: { branchId: true, businessId: true, createdById: true } });
      if (!c) throw new NotFoundException('Çek ya da senet bulunamadı.');
      return { id: c.branchId, businessId: c.businessId, createdById: c.createdById, cheque: true };
    }
    if (ownerType === 'EXPENSE') {
      const e = await tx.expense.findUnique({ where: { id: ownerId }, select: { branchId: true, businessId: true, createdById: true, deletedAt: true, source: true } });
      if (!e || e.deletedAt) throw new NotFoundException('Gider bulunamadı.');
      return { id: e.branchId, businessId: e.businessId, createdById: e.createdById, source: e.source };
    }
    if (ownerType === 'RECURRING_COST') {
      const c = await tx.recurringCost.findUnique({ where: { id: ownerId }, select: { branchId: true, businessId: true, createdById: true } });
      if (!c) throw new NotFoundException('Sabit maliyet bulunamadı.');
      return { id: c.branchId, businessId: c.businessId, createdById: c.createdById };
    }
    const p = await tx.otherPayment.findUnique({ where: { id: ownerId }, select: { branchId: true, businessId: true, createdById: true, deletedAt: true } });
    if (!p || p.deletedAt) throw new NotFoundException('Kayıt bulunamadı.');
    return { id: p.branchId, businessId: p.businessId, createdById: p.createdById };
  }

  private canWriteDocument(access: Access, owner: DocOwner) {
    if (owner.cheque) return access.coversBranch('INVOICE_APPROVE', owner) || access.coversBranch('FINANCE_MANAGE', owner);
    if (owner.invoiceStatus) {
      // Faturaya ekli dosya: giren kişi onaya kadar, onaylayan iptal edilmediği sürece ekleyip kaldırabilir.
      if (owner.invoiceStatus === 'CANCELLED') return false;
      if (access.coversBranch('INVOICE_APPROVE', owner)) return true;
      return owner.invoiceStatus !== 'APPROVED' && access.coversBranch('INVOICE_CREATE', owner);
    }
    if (owner.source === 'INVOICE') return false;
    if (access.coversBranch('FINANCE_MANAGE', owner)) return true;
    return owner.source === 'CLOSING' && owner.createdById === access.membershipId && (access.coversBranch('CASH_CLOSE_SUBMIT', owner) || access.coversBranch('CASH_CLOSE_EDIT', owner));
  }

  async addDocument(access: Access, ownerType: DocumentOwner, ownerId: string, file: UploadedDocument | undefined) {
    requireAny(access, DOCUMENT_WRITERS);
    if (!file || !file.buffer?.length) throw new BadRequestException('Belge seçin.');
    if (file.size > maxDocumentBytes()) throw new BadRequestException(tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(maxDocumentBytes() / 1024 / 1024) }));
    const kind = detectDocument(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'DOCUMENT_TYPE', message: 'Yalnızca JPEG, PNG, WebP görsel ya da PDF yüklenebilir.' });
    const docId = randomUUID();
    const key = FinanceDocumentStorage.keyFor(access.accountId, ownerId, docId, kind.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const owner = await this.ownerBranch(tx, ownerType, ownerId);
        if (!this.canWriteDocument(access, owner)) throw new ForbiddenException('Bu kayda belge ekleme yetkiniz yok.');
        const count = await tx.financeDocument.count({ where: { ownerType, ownerId } });
        if (count >= MAX_DOCUMENTS_PER_OWNER) throw new BadRequestException(tmsg('Bir kayda en fazla {max} belge eklenebilir.', { max: MAX_DOCUMENTS_PER_OWNER }));
        const name = await actorName(tx, access);
        const doc = await tx.financeDocument.create({
          data: { id: docId, accountId: access.accountId, ownerType, ownerId, storageKey: key, mimeType: kind.mime, sizeBytes: file.size, uploadedById: access.membershipId, uploadedByName: name },
        });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = true;
        await audit(tx, access, { action: 'finance.document_added', entityType: ownerType, entityId: ownerId, meta: { documentId: docId, mimeType: kind.mime, sizeBytes: file.size } });
        return { id: doc.id, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, uploadedByName: doc.uploadedByName, createdAt: doc.createdAt };
      });
    } catch (e) {
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  async removeDocument(access: Access, id: string) {
    requireAny(access, DOCUMENT_WRITERS);
    const key = await this.db.run(access, async (tx) => {
      const doc = await tx.financeDocument.findUnique({ where: { id } });
      if (!doc) throw new NotFoundException('Belge bulunamadı.');
      const owner = await this.ownerBranch(tx, doc.ownerType, doc.ownerId);
      if (!this.canWriteDocument(access, owner)) throw new ForbiddenException('Bu belgeyi kaldırma yetkiniz yok.');
      await tx.financeDocument.delete({ where: { id } });
      await audit(tx, access, { action: 'finance.document_removed', entityType: doc.ownerType, entityId: doc.ownerId, meta: { documentId: id } });
      return doc.storageKey;
    });
    await this.storage.remove([key]);
  }

  async documentFile(access: Access, id: string): Promise<{ mimeType: string; data: Buffer }> {
    requireAny(access, ['FINANCE_VIEW', ...DOCUMENT_WRITERS, 'INVOICE_DELETE']);
    const doc = await this.db.run(access, async (tx) => {
      const d = await tx.financeDocument.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('Belge bulunamadı.');
      const owner = await this.ownerBranch(tx, d.ownerType, d.ownerId);
      const sees = owner.cheque
        ? ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_APPROVE'].some((p) => access.coversBranch(p as never, owner))
        : owner.invoiceStatus ? LEDGER_READERS.some((p) => access.coversBranch(p, owner)) : access.coversBranch('FINANCE_VIEW', owner) || this.canWriteDocument(access, owner);
      if (!sees) throw new ForbiddenException('Bu belgeyi görme yetkiniz yok.');
      return d;
    });
    try {
      return { mimeType: doc.mimeType, data: await this.storage.read(doc.storageKey) };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }
}
