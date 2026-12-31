import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { DENOMINATIONS, LINE_KIND_LABEL, LineKind, MAX_CATEGORIES, MAX_PAYMENT_LINES, normalizeLabels, PAYMENT_METHOD_LABEL } from './finance';
import { assertSeesBusiness, coveredBranch, coveredBusiness, ensureCategories, ensurePaymentLines, FINANCE_PERMISSIONS, requireAny, visibleBranches } from './finance-common';
import { costBehaviorOf } from './break-even';
import { BranchSettingsDto, BusinessQueryDto, CreateCategoryDto, CreatePaymentLineDto, UpdateCategoryDto, UpdatePaymentLineDto } from './finance.dto';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export const DEFAULT_SETTINGS = { closingRequired: true, reminderHour: 10, staleAfterHours: 12, closingTolerance: 100, dailyEmailEnabled: false };
export type BranchSettings = typeof DEFAULT_SETTINGS;

export async function settingsOf(tx: Tx, branchIds: string[]): Promise<Map<string, BranchSettings>> {
  const rows = branchIds.length ? await tx.financeBranchSettings.findMany({ where: { branchId: { in: branchIds } } }) : [];
  const map = new Map<string, BranchSettings>(branchIds.map((id) => [id, DEFAULT_SETTINGS]));
  for (const r of rows) {
    map.set(r.branchId, {
      closingRequired: r.closingRequired,
      reminderHour: r.reminderHour,
      staleAfterHours: r.staleAfterHours,
      closingTolerance: r.closingTolerance,
      dailyEmailEnabled: r.dailyEmailEnabled,
    });
  }
  return map;
}

/** Gider ve kasa ayarları: gider kategorileri, ödeme kalemleri, şube ayarları. */
@Injectable()
export class FinanceSetupService {
  constructor(private readonly db: PrismaService) {}

  /** Sabit listeler: arayüz etiketleri buradan alır. */
  meta() {
    return {
      paymentMethods: Object.entries(PAYMENT_METHOD_LABEL).map(([key, label]) => ({ key, label })),
      lineKinds: Object.entries(LINE_KIND_LABEL).map(([key, label]) => ({ key, label })),
      denominations: DENOMINATIONS,
    };
  }

  // --- Gider kategorileri ---

  categories(access: Access, q: BusinessQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
      await ensureCategories(tx, access.accountId, q.businessId);
      const rows = await tx.expenseCategory.findMany({
        where: { businessId: q.businessId, ...(q.includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return { canManage: access.coversBusiness('FINANCE_MANAGE', q.businessId), items: rows.map(categoryView) };
    });
  }

  createCategory(access: Access, dto: CreateCategoryDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      await ensureCategories(tx, access.accountId, dto.businessId);
      const name = cleanName(dto.name);
      const existing = await tx.expenseCategory.findMany({ where: { businessId: dto.businessId }, select: { name: true, archivedAt: true, sortOrder: true } });
      if (existing.filter((c) => !c.archivedAt).length >= MAX_CATEGORIES) throw new BadRequestException(tmsg('Bir işletmede en fazla {max} gider kategorisi olabilir.', { max: MAX_CATEGORIES }));
      assertUniqueName(existing, name, 'kategori');
      const row = await tx.expenseCategory.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name, sortOrder: Math.max(-1, ...existing.map((c) => c.sortOrder)) + 1 },
      });
      await audit(tx, access, { action: 'finance.category_saved', entityType: 'EXPENSE_CATEGORY', entityId: row.id, meta: { name, created: true } });
      return categoryView(row);
    });
  }

  updateCategory(access: Access, id: string, dto: UpdateCategoryDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.expenseCategory.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kategori bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      const data: Prisma.ExpenseCategoryUpdateInput = {};
      if (dto.name !== undefined) {
        const name = cleanName(dto.name);
        const others = await tx.expenseCategory.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUniqueName(others, name, 'kategori');
        data.name = name;
      }
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      if (dto.costBehavior !== undefined) data.costBehavior = dto.costBehavior;
      const updated = await tx.expenseCategory.update({ where: { id }, data });
      const behavior = dto.costBehavior === undefined ? {} : { costBehavior: dto.costBehavior, previousCostBehavior: costBehaviorOf(row) };
      await audit(tx, access, { action: 'finance.category_saved', entityType: 'EXPENSE_CATEGORY', entityId: id, meta: { name: updated.name, previousName: row.name, ...behavior } });
      return categoryView(updated);
    });
  }

  /** Arşivler ya da geri alır. Kategori silinmez: eski giderler adını korur. */
  setCategoryArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.expenseCategory.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kategori bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      if (archived) {
        const active = await tx.expenseCategory.count({ where: { businessId: row.businessId, archivedAt: null, id: { not: id } } });
        if (!active) throw new BadRequestException('En az bir gider kategorisi açık kalmalı.');
        const used = await tx.recurringCost.count({ where: { categoryId: id, archivedAt: null } });
        if (used) throw new ConflictException(tmsg('Bu kategoriyi kullanan {count} sabit maliyet var. Önce onların kategorisini değiştirin.', { count: used }));
      } else {
        const others = await tx.expenseCategory.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUniqueName(others, row.name, 'kategori');
      }
      const updated = await tx.expenseCategory.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'finance.category_archived', entityType: 'EXPENSE_CATEGORY', entityId: id, meta: { name: row.name, archived } });
      return categoryView(updated);
    });
  }

  // --- Ödeme kalemleri ---

  paymentLines(access: Access, q: BusinessQueryDto) {
    requireAny(access, FINANCE_PERMISSIONS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, FINANCE_PERMISSIONS);
      await ensurePaymentLines(tx, access.accountId, q.businessId);
      const rows = await tx.closingPaymentLine.findMany({
        where: { businessId: q.businessId, ...(q.includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return { canManage: access.coversBusiness('FINANCE_MANAGE', q.businessId), items: rows.map(lineView) };
    });
  }

  createPaymentLine(access: Access, dto: CreatePaymentLineDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      await ensurePaymentLines(tx, access.accountId, dto.businessId);
      const name = cleanName(dto.name);
      const existing = await tx.closingPaymentLine.findMany({ where: { businessId: dto.businessId } });
      if (existing.filter((l) => !l.archivedAt).length >= MAX_PAYMENT_LINES) throw new BadRequestException(tmsg('Bir işletmede en fazla {max} ödeme kalemi olabilir.', { max: MAX_PAYMENT_LINES }));
      assertUniqueName(existing, name, 'ödeme kalemi');
      const labelMatch = normalizeLabels(dto.labelMatch);
      assertLabelsFree(existing.filter((l) => !l.archivedAt), labelMatch);
      const row = await tx.closingPaymentLine.create({
        data: { accountId: access.accountId, businessId: dto.businessId, name, kind: dto.kind, labelMatch, sortOrder: Math.max(-1, ...existing.map((l) => l.sortOrder)) + 1 },
      });
      await audit(tx, access, { action: 'finance.payment_line_saved', entityType: 'CLOSING_PAYMENT_LINE', entityId: row.id, meta: { name, kind: dto.kind, labelMatch, created: true } });
      return lineView(row);
    });
  }

  updatePaymentLine(access: Access, id: string, dto: UpdatePaymentLineDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.closingPaymentLine.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Ödeme kalemi bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      const others = await tx.closingPaymentLine.findMany({ where: { businessId: row.businessId, id: { not: id } } });
      const data: Prisma.ClosingPaymentLineUpdateInput = {};
      if (dto.name !== undefined) {
        const name = cleanName(dto.name);
        assertUniqueName(others, name, 'ödeme kalemi');
        data.name = name;
      }
      if (dto.labelMatch !== undefined) {
        if (row.kind === 'CASH' && dto.labelMatch.length) throw new BadRequestException('Nakit kalemine kasa ödeme adı bağlanamaz: bütün nakit satışlar bu kaleme yazılır.');
        const labelMatch = normalizeLabels(dto.labelMatch);
        assertLabelsFree(others.filter((l) => !l.archivedAt), labelMatch);
        data.labelMatch = labelMatch;
      }
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      const updated = await tx.closingPaymentLine.update({ where: { id }, data });
      await audit(tx, access, { action: 'finance.payment_line_saved', entityType: 'CLOSING_PAYMENT_LINE', entityId: id, meta: { name: updated.name, labelMatch: updated.labelMatch } });
      return lineView(updated);
    });
  }

  setPaymentLineArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.closingPaymentLine.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Ödeme kalemi bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_MANAGE');
      if (archived && row.kind === 'CASH') throw new BadRequestException('Nakit kalemi arşivlenemez: kasa sayımı bu kaleme yazılır.');
      if (!archived) {
        const others = await tx.closingPaymentLine.findMany({ where: { businessId: row.businessId, id: { not: id } } });
        assertUniqueName(others, row.name, 'ödeme kalemi');
        assertLabelsFree(others.filter((l) => !l.archivedAt), row.labelMatch);
      }
      try {
        const updated = await tx.closingPaymentLine.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
        await audit(tx, access, { action: 'finance.payment_line_archived', entityType: 'CLOSING_PAYMENT_LINE', entityId: id, meta: { name: row.name, archived } });
        return lineView(updated);
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException('Bu ödeme kalemi geri alınamadı.');
        throw e;
      }
    });
  }

  // --- Şube ayarları ---

  branchSettings(access: Access, q: { businessId?: string; branchId?: string }) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], q);
      const settings = await settingsOf(tx, branches.map((b) => b.id));
      return {
        items: branches.map((b) => ({
          branchId: b.id,
          branchName: b.name,
          businessId: b.businessId,
          businessName: b.businessName,
          canManage: access.coversBranch('FINANCE_MANAGE', b),
          ...settings.get(b.id)!,
        })),
      };
    });
  }

  updateBranchSettings(access: Access, branchId: string, dto: BranchSettingsDto) {
    return this.db.run(access, async (tx) => {
      const b = await coveredBranch(tx, access, branchId, ['FINANCE_MANAGE']);
      const current = (await settingsOf(tx, [branchId])).get(branchId)!;
      const next = { ...current, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) } as BranchSettings;
      await tx.financeBranchSettings.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId } },
        create: { accountId: access.accountId, branchId, ...next, updatedById: access.membershipId },
        update: { ...next, updatedById: access.membershipId },
      });
      await audit(tx, access, { action: 'finance.settings_updated', entityType: 'BRANCH', entityId: branchId, meta: { branchName: b.name, before: current, after: next } });
      return { branchId, branchName: b.name, businessId: b.businessId, businessName: b.businessName, canManage: true, ...next };
    });
  }
}

const cleanName = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  if (!t) throw new BadRequestException('Ad boş olamaz.');
  return t;
};

// [zaten var, arşivde var]; tam ileti sözlükte birebir aranır.
const NAME_TAKEN: Record<string, [string, string]> = {
  kategori: [tmsg('Bu adla bir kategori zaten var.'), tmsg('Bu adla arşivlenmiş bir kategori var. Onu geri alabilirsiniz.')],
  'ödeme kalemi': [tmsg('Bu adla bir ödeme kalemi zaten var.'), tmsg('Bu adla arşivlenmiş bir ödeme kalemi var. Onu geri alabilirsiniz.')],
};

function assertUniqueName(existing: { name: string; archivedAt: Date | null }[], name: string, what: string) {
  const key = name.toLocaleLowerCase('tr');
  const hit = existing.find((c) => c.name.toLocaleLowerCase('tr') === key);
  if (!hit) return;
  throw new ConflictException(NAME_TAKEN[what]?.[hit.archivedAt ? 1 : 0] ?? (hit.archivedAt ? tmsg('Bu adla arşivlenmiş bir {what} var. Onu geri alabilirsiniz.', { what }) : tmsg('Bu adla bir {what} zaten var.', { what })));
}

function assertLabelsFree(others: { name: string; labelMatch: string[] }[], labels: string[]) {
  for (const label of labels) {
    const key = label.toLocaleLowerCase('tr');
    const hit = others.find((o) => o.labelMatch.some((m) => m.toLocaleLowerCase('tr') === key));
    if (hit) throw new ConflictException(tmsg('"{label}" ödeme adı "{line}" kalemine bağlı. Bir ödeme adı tek kaleme bağlanabilir.', { label, line: hit.name }));
  }
}

function categoryView(c: { id: string; businessId: string; name: string; systemKey: string | null; sortOrder: number; archivedAt: Date | null }) {
  return { id: c.id, businessId: c.businessId, name: c.name, builtIn: !!c.systemKey, sortOrder: c.sortOrder, archivedAt: c.archivedAt };
}

function lineView(l: { id: string; businessId: string; name: string; kind: string; labelMatch: string[]; systemKey: string | null; sortOrder: number; archivedAt: Date | null }) {
  return {
    id: l.id,
    businessId: l.businessId,
    name: l.name,
    kind: l.kind,
    kindLabel: labelText(LINE_KIND_LABEL[l.kind as LineKind]),
    labelMatch: l.labelMatch,
    builtIn: !!l.systemKey,
    sortOrder: l.sortOrder,
    archivedAt: l.archivedAt,
  };
}
