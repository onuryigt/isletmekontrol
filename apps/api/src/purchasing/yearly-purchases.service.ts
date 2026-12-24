/**
 * Yıllık alış: seçilen yılın 12 ayı, tedarikçiye ve ürün grubuna göre.
 *
 * Kaynak iptal edilmemiş stok girişi satırlarıdır (elle giriş, sipariş teslimi
 * ve onaylı alış faturası buradan geçer); toplam, aynı yılın stok girişleri
 * özetindeki tutarla kuruşu kuruşuna aynıdır.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import { CsvColumn } from '../reports/csv';
import { MixedCurrencyException } from '../sales/currency';
import { nameKey } from '../stock/stock';
import { requireAny, stockReportDay, visibleBranches } from '../stock/stock-common';
import { loadGroups, rollUp, withDescendants } from '../stock/stock-category-tree';
import { ExportFile, exportFile } from '../stock/stock-products.service';
import { PRICE_READERS } from './purchasing.service';
import { YearlyPurchasesQueryDto } from './supplier-prices.dto';

interface Cell {
  month: number;
  business_id: string;
  supplier_id: string | null;
  supplier_name: string | null;
  category_id: string;
  amount: bigint | Prisma.Decimal | null;
  unpriced: bigint;
}

interface Group {
  id: string | null;
  name: string;
  businessId: string;
  businessName: string;
  months: number[];
  total: number;
  unpricedCount: number;
}

@Injectable()
export class YearlyPurchasesService {
  constructor(private readonly db: PrismaService) {}

  report(access: Access, q: YearlyPurchasesQueryDto) {
    return this.db.run(access, (tx) => this.build(tx, access, q));
  }

  private async build(tx: Tx, access: Access, q: YearlyPurchasesQueryDto) {
    requireAny(access, PRICE_READERS);
    const branches = await visibleBranches(tx, access, PRICE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const year = q.year ?? Number(stockReportDay(branches).slice(0, 4));
    const businessIds = [...new Set(branches.map((b) => b.businessId))];
    const businesses = new Map((await tx.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, name: true, currency: true } })).map((b) => [b.id, b]));
    const currencies = [...new Set([...businesses.values()].map((b) => b.currency))].sort();
    if (currencies.length > 1) throw new MixedCurrencyException(currencies);
    // Elle girişte tedarikçi yalnız ad olarak yazılır; aynı adlı cari varsa onun satırında toplanır.
    const parties = await tx.ledgerParty.findMany({ where: { businessId: { in: businessIds } }, select: { id: true, name: true, businessId: true }, orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'asc' }] });
    const partyOf = new Map(parties.map((p) => [p.id, p]));
    const partyByName = new Map<string, string>();
    for (const p of parties) {
      const key = `${p.businessId}|${nameKey(p.name)}`;
      if (!partyByName.has(key)) partyByName.set(key, p.id);
    }
    const tree = await loadGroups(tx, businessIds);
    const categoryIds = q.categoryId ? withDescendants(tree, [q.categoryId]) : null;
    const cells = branches.length
      ? await tx.$queryRaw<Cell[]>(Prisma.sql`
          SELECT EXTRACT(MONTH FROM e.entry_date)::int AS month, e.business_id, e.supplier_id, e.supplier_name, p.category_id,
                 SUM(l.line_total) AS amount, COUNT(*) FILTER (WHERE l.line_total IS NULL) AS unpriced
          FROM stock_entry_lines l
          JOIN stock_entries e ON e.id = l.entry_id
          JOIN stock_products p ON p.id = l.product_id
          WHERE e.status = 'ACTIVE' AND e.branch_id = ANY(${branches.map((b) => b.id)}::uuid[])
            AND e.entry_date >= ${`${year}-01-01`}::date AND e.entry_date <= ${`${year}-12-31`}::date
            ${categoryIds ? Prisma.sql`AND p.category_id = ANY(${categoryIds}::uuid[])` : Prisma.empty}
          GROUP BY 1, 2, 3, 4, 5`)
      : [];
    const categories = new Map(tree.map((c) => [c.id, c.name]));
    const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, amount: 0, unpricedCount: 0 }));
    const suppliers = new Map<string, Group>();
    const groups = new Map<string, Group>();
    const add = (map: Map<string, Group>, key: string, head: Pick<Group, 'id' | 'name'>, c: Cell) => {
      const g = map.get(key) ?? { ...head, businessId: c.business_id, businessName: businesses.get(c.business_id)?.name ?? '', months: Array<number>(12).fill(0), total: 0, unpricedCount: 0 };
      g.months[c.month - 1] += Number(c.amount ?? 0);
      g.total += Number(c.amount ?? 0);
      g.unpricedCount += Number(c.unpriced);
      map.set(key, g);
    };
    for (const c of cells) {
      const written = c.supplier_name?.trim() ?? '';
      const named = `${c.business_id}|${nameKey(written)}`;
      const supplierId = c.supplier_id ?? (written ? (partyByName.get(named) ?? null) : null);
      if (q.supplierId && supplierId !== q.supplierId) continue;
      months[c.month - 1].amount += Number(c.amount ?? 0);
      months[c.month - 1].unpricedCount += Number(c.unpriced);
      add(suppliers, supplierId ?? named, { id: supplierId, name: supplierId ? (partyOf.get(supplierId)?.name ?? written) : written }, c);
      add(groups, c.category_id, { id: c.category_id, name: categories.get(c.category_id) ?? '' }, c);
    }
    const sorted = (map: Map<string, Group>) => [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'tr'));
    return {
      year,
      currency: currencies[0] ?? null,
      months,
      /** `id` boşsa cari kartı olmayan giriş; `name` da boşsa tedarikçisi yazılmamış. */
      suppliers: sorted(suppliers),
      categories: sorted(groups),
      /** Kademeli toplam: üst grup altındakileri kapsar (`categories` satırları yalnız kendi ürünleridir). */
      categoryTotals: rollUp(tree, [...groups.values()], (g) => g.id!, () => ({ months: Array<number>(12).fill(0), total: 0, unpricedCount: 0 }), (sum, g) => {
        g.months.forEach((v, i) => { sum.months[i] += v; });
        sum.total += g.total;
        sum.unpricedCount += g.unpricedCount;
      }),
      total: { amount: months.reduce((s, m) => s + m.amount, 0), unpricedCount: months.reduce((s, m) => s + m.unpricedCount, 0) },
    };
  }

  async export(access: Access, q: YearlyPurchasesQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    const r = await this.report(access, q);
    const byCategory = q.groupBy === 'CATEGORY';
    const columns: CsvColumn<Group>[] = [
      { header: t(lang, 'İşletme'), value: (g) => g.businessName },
      { header: byCategory ? t(lang, 'Kategori') : t(lang, 'Tedarikçi'), value: (g) => g.name || t(lang, 'Belirtilmedi') },
      ...r.months.map((m, i) => ({ header: m.month, value: (g: Group) => g.months[i] / 100 })),
      { header: t(lang, 'Toplam'), value: (g) => g.total / 100 },
      { header: t(lang, 'Fiyatsız satır'), value: (g) => g.unpricedCount },
    ];
    return exportFile(`yillik-alis_${r.year}`, 'Yıllık alış', q.format, columns, byCategory ? r.categories : r.suppliers, { year: r.year }, lang);
  }
}
