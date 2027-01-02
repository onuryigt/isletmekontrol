/**
 * "Dikkat isteyenler" akışına 51. aşamada eklenen türler: kritik stok,
 * vadesi geçen ve onay bekleyen faturalar, veri göndermeyen kasa
 * bağlantıları. Her tür kendi izniyle ve modülüyle gelir (modül kapalıysa
 * izin de yoktur); izni olmayana boş döner, hata vermez.
 */
import { Injectable, Logger } from '@nestjs/common';

import { businessToday, visibleBranches } from '../finance/finance-common';
import { period, warnings } from '../pos/drawer/report';
import { Access } from '../access/access';
import { addDays } from '../common/clock';
import { PrismaService, type Tx } from '../db/prisma.service';
import { InvoicesService } from '../finance/invoices.service';
import { StockLevelsService } from '../stock/stock-levels.service';
import { openCancellations } from '../sales/sale-alerts.service';
import { COST_READERS } from '../stock/cost-access';
import { priceRises } from '../stock/stock-price-rises';
import { recipeUnitIssues } from '../stock/stock-recipe-data';
import { type AttentionItem, DETAIL_LIMIT } from './attention';
import { longOpenReceipts, treatReceipts } from './attention-receipts';
import { freshnessOf } from './period-range';

/** Zam uyarısı bu kadar gün öncesinin alış fiyatıyla kıyaslar. */
const RISE_DAYS = 7;
const LEDGER_READERS = ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'];

/**
 * Farkla kapanan kasalar. Gece kapanan kasa yeni iş günü başlayınca listeden düşmesin diye
 * bir önceki iş günü de sayılır. Bağlantı en büyük farkı açar.
 */
async function tillGap(tx: Tx, branchId: string, day: string) {
  const rows = await tx.posDrawerSession.findMany({
    where: { branchId, businessDate: { gte: new Date(addDays(day, -1)), lte: new Date(day) }, closedAt: { not: null } },
    orderBy: { closedAt: 'desc' }, select: { id: true, cashier: true, closedAt: true, snapshot: true },
  });
  const size = (d: Record<string, number>) => Math.max(...Object.values(d).map(Math.abs));
  const gaps = rows.flatMap((r) => { const diff = (r.snapshot as { diff?: Record<string, number> } | null)?.diff; return diff && size(diff) ? [{ ...r, diff }] : []; });
  if (!gaps.length) return null;
  const top = gaps.reduce((a, b) => (size(b.diff) > size(a.diff) ? b : a));
  // Kart ve diğer ödemelerdeki fark ayrı gelir: nakit 1 lira, kart 500 lira eksikken yalnız 1 lira yazmasın.
  // Kart eksiği mobil fazlasını tam götürüyorsa tutar yazılmaz, genel uyarı çıkar.
  const other = Object.entries(top.diff).reduce((s, [k, v]) => (k === 'cash' ? s : s + v), 0);
  return { sessionId: top.id, at: gaps[0].closedAt!.toISOString(), data: { count: gaps.length, cashier: top.cashier, cash: !other && size({ ...top.diff, cash: 0 }) ? 0 : top.diff.cash ?? 0, other, closedAt: top.closedAt!.toISOString() } };
}

@Injectable()
export class AttentionExtrasService {
  private readonly logger = new Logger(AttentionExtrasService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly stock: StockLevelsService,
    private readonly invoices: InvoicesService,
  ) {}

  async items(access: Access, q: { branchId?: string; detail?: boolean }, now: Date): Promise<AttentionItem[]> {
    const parts = await Promise.all([this.stockCritical(access, q, now), this.invoiceItems(access, q, now), this.posStale(access, q, now), this.handovers(access, q, now),
      ...(q.detail ? [this.cancelled(access, q, now), this.recipeUnits(access, q, now), this.costRises(access, q, now)] : [])]);
    if (this.manager(access, 'POS_REPORTS_VIEW')) parts.push(await this.safe<AttentionItem[]>('Kasa', () => this.db.run(access, async tx => {
      const out: AttentionItem[] = [];
      const branches = await visibleBranches(tx, access, ['POS_REPORTS_VIEW'], q);
      for (const b of branches) {
        const p = await period(tx, b, now);
        const w = await warnings(tx, p, now);
        const canOpen = access.coversBranch('SALES_VIEW', b);
        const gap = await tillGap(tx, b.id, p.day);
        if (gap) out.push({ id: 'POS_CASH_DIFF:' + b.id, kind: 'POS_CASH_DIFF', severity: 'critical', branchId: b.id, branchName: b.name,
          at: gap.at, link: `/panel/satis-ekrani/kasa?sube=${b.id}&fark=${gap.sessionId}`, data: gap.data });
        for (const kind of w.alerts) if (kind !== 'POS_CASH_DIFF') out.push({
          id: kind + ':' + b.id, kind, severity: 'warning',
          branchId: b.id, branchName: b.name, at: now.toISOString(), link: '/panel/satis-ekrani/kasa?sube=' + b.id,
          data: kind === 'POS_TILL_OPEN' ? { count: w.late.length, names: w.late.map(l => l.name).join(', '), hours: Math.floor(Math.max(...w.late.map(l => l.minutes)) / 60) }
            : kind === 'POS_TILL_CASH' ? { amount: w.tillCash?.cash ?? null, limit: w.tillCash?.limit ?? null }
            : { count: kind === 'POS_LONG_OPEN' ? w.staleCount : w.noSale, minutes: w.staleMinutes, ratio: w.ratio },
          ...(q.detail && kind === 'POS_TREAT_RATE' ? { receipts: await treatReceipts(tx, b.id, p.day, canOpen) } : {}),
          ...(q.detail && kind === 'POS_LONG_OPEN' ? { receipts: await longOpenReceipts(tx, b.id, w.staleMinutes, now, canOpen) } : {}),
        });
      }
      return out;
    }), []));
    return parts.flat();
  }

  private manager(access: Access, permission: string) {
    const s = access.scopeOf(permission);
    return !!s && s !== 'OWN';
  }

  private async safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      // Bir kart hata verirse akışın geri kalanı gelsin.
      this.logger.warn(`${label} dikkat satırı hesaplanamadı: ${(e as Error).message}`);
      return fallback;
    }
  }

  /** Bugünün fişinden ya da bugün iptal edilen, yönetici incelemesi bekleyen iptaller; şube başına bir satır. */
  private async cancelled(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    if (!this.manager(access, 'SALES_VIEW')) return [];
    return this.safe('İptal', () => this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['SALES_VIEW'], q);
      const found = await openCancellations(tx, branches.map((b) => ({ id: b.id, day: businessToday(b, now), tz: b.tz, shift: b.shift })), DETAIL_LIMIT);
      return branches.flatMap((b): AttentionItem[] => {
        const receipts = found.get(b.id);
        return receipts ? [{
          id: `sale-cancelled:${b.id}`, kind: 'SALE_CANCELLED', severity: 'warning', branchId: b.id, branchName: b.name,
          at: receipts.items[0].at, link: `/panel/fisler?sekme=supheli&sube=${b.id}`, data: { count: receipts.total }, receipts,
        }] : [];
      });
    }), []);
  }

  /** Reçete işletmenindir: şubelerinden birinde stoku gören uyarıyı alır; işletme başına bir satır. */
  private async recipeUnits(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    const perms = COST_READERS.filter((p) => this.manager(access, p));
    if (!perms.length) return [];
    return this.safe('Reçete birimi', () => this.db.run(access, async (tx) => {
      const businesses = new Map((await visibleBranches(tx, access, perms, q)).map((b) => [b.businessId, b.businessName]));
      const out: AttentionItem[] = [];
      for (const [businessId, businessName] of businesses) {
        const issues = await recipeUnitIssues(tx, businessId);
        if (!issues.length) continue;
        out.push({
          id: `recipe-unit:${businessId}`, kind: 'RECIPE_UNIT', severity: 'warning', branchId: null, branchName: null, at: now.toISOString(), link: '/panel/stok/receteler',
          data: { count: new Set(issues.map((i) => i.recipeId)).size, recipeName: issues[0].recipeName, productName: issues[0].productName, businessId, businessName },
          recipes: { total: issues.length, items: issues.slice(0, DETAIL_LIMIT) },
        });
      }
      return out;
    }), []);
  }

  /** Malzeme zammı: satılan ürünlerin aylık tahmini kaybı; işletme başına bir satır. Fiyat düzeltilince ya da hafta dolunca düşer. */
  private async costRises(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    const perms = COST_READERS.filter((p) => this.manager(access, p));
    if (!perms.length) return [];
    return this.safe('Malzeme zammı', () => this.db.run(access, async (tx) => {
      const out: AttentionItem[] = [];
      const branches = await visibleBranches(tx, access, perms, q);
      for (const businessId of new Set(branches.map((b) => b.businessId))) {
        const own = branches.filter((b) => b.businessId === businessId);
        const today = own.map((b) => businessToday(b, now)).sort().at(-1)!;
        // Çoğu gün zam yoktur: reçeteler ancak yeni bir maliyet kaydı varsa hesaplanır.
        if (!(await tx.stockCostRecord.count({ where: { businessId, status: 'ACTIVE', effectiveDate: { gt: new Date(addDays(today, -RISE_DAYS)) } } }))) continue;
        const { items, loss } = await priceRises(tx, businessId, today, RISE_DAYS);
        const sold = items.filter((i) => i.loss > 0);
        if (!sold.length) continue;
        out.push({
          id: `cost-rise:${businessId}`, kind: 'COST_RISE', severity: 'warning', branchId: null, branchName: null, at: now.toISOString(),
          link: `/panel/stok/maliyet?gorunum=zam&gun=${RISE_DAYS}&isletme=${businessId}`,
          data: { count: sold.length, loss, material: sold[0].causes[0]?.name ?? '', productName: sold[0].name, businessId, businessName: own[0].businessName },
        });
      }
      return out;
    }), []);
  }

  private async stockCritical(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    if (!this.manager(access, 'STOCK_VIEW')) return [];
    return this.safe('Stok', async () => {
      const o = await this.stock.overview(access, { branchId: q.branchId });
      if (!o.criticalCount) return [];
      const first = o.critical[0];
      const branchIds = o.criticalBranchIds;
      const single = branchIds.length === 1 ? o.critical[0] : null;
      return [
        {
          id: `stock-critical:${q.branchId ?? 'all'}`,
          kind: 'STOCK_CRITICAL',
          severity: 'warning',
          branchId: single?.branchId ?? null,
          branchName: single?.branchName ?? null,
          branchIds,
          at: now.toISOString(),
          link: '/panel/stok/durum',
          data: { count: o.criticalCount, productName: first?.name ?? null, unit: first?.unit ?? null, quantity: first?.quantity ?? null },
        },
      ];
    }, []);
  }

  private async invoiceItems(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    if (!LEDGER_READERS.some((p) => this.manager(access, p))) return [];
    return this.safe('Fatura', async () => {
      const s = await this.invoices.summary(access, { branchId: q.branchId });
      const out: AttentionItem[] = [];
      if (s.overduePayable.count || s.overdueReceivable.count) {
        out.push({
          id: `invoice-overdue:${q.branchId ?? 'all'}`,
          kind: 'INVOICE_OVERDUE',
          severity: s.overduePayable.count ? 'warning' : 'info',
          branchId: q.branchId ?? null,
          branchName: null,
          branchIds: s.overdueBranchIds,
          at: now.toISOString(),
          link: '/panel/finans/faturalar?vade=OVERDUE',
          data: {
            payableCount: s.overduePayable.count,
            payableAmount: s.overduePayable.amount,
            receivableCount: s.overdueReceivable.count,
            receivableAmount: s.overdueReceivable.amount,
          },
        });
      }
      if (s.awaitingApproval > 0) {
        out.push({
          id: `invoice-awaiting:${q.branchId ?? 'all'}`,
          kind: 'INVOICE_AWAITING',
          severity: 'info',
          branchId: q.branchId ?? null,
          branchName: null,
          branchIds: s.awaitingBranchIds,
          at: now.toISOString(),
          link: '/panel/finans/faturalar?durum=PENDING',
          data: { count: s.awaitingApproval },
        });
      }
      return out;
    }, []);
  }

  /** Gecikme süresi tanımlı kaynaklardan sınırın iki katı süredir veri gelmeyen ya da çekmesi hata veren. */
  /** Vardiyadan vardiyaya geçip bir gündür bitmeyen işler; şube başına tek satır. */
  private async handovers(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    if (!this.manager(access, 'TASK_MANAGE')) return [];
    return this.safe('Devir notu', () =>
      this.db.run(access, async (tx) => {
        const where = access.branchWhere('TASK_MANAGE');
        if (!where) return [];
        const rows = await tx.shiftHandoverItem.findMany({
          where: {
            doneAt: null,
            handover: {
              withdrawnAt: null, createdAt: { lte: new Date(now.getTime() - 86_400_000) },
              branch: { AND: [where, { archivedAt: null }, ...(q.branchId ? [{ id: q.branchId }] : [])] },
            },
          },
          select: { text: true, urgent: true, handover: { select: { createdAt: true, branch: { select: { id: true, name: true } } } } },
          orderBy: [{ urgent: 'desc' }, { handover: { createdAt: 'asc' } }, { position: 'asc' }],
          take: 1000,
        });
        const out = new Map<string, AttentionItem>();
        for (const { text, urgent, handover: { createdAt, branch } } of rows) {
          const known = out.get(branch.id);
          if (known) known.data.count = Number(known.data.count) + 1;
          else out.set(branch.id, {
            id: `HANDOVER_OPEN:${branch.id}`, kind: 'HANDOVER_OPEN', severity: urgent ? 'critical' : 'warning',
            branchId: branch.id, branchName: branch.name, at: createdAt.toISOString(), link: `/panel/vardiya-devri?sube=${branch.id}`,
            data: { count: 1, first: text, days: Math.floor((now.getTime() - createdAt.getTime()) / 86_400_000) },
          });
        }
        return [...out.values()];
      }), []);
  }

  private async posStale(access: Access, q: { branchId?: string }, now: Date): Promise<AttentionItem[]> {
    if (!this.manager(access, 'SALES_VIEW')) return [];
    return this.safe('Kasa', () =>
      this.db.run(access, async (tx) => {
        const where = access.branchWhere('SALES_VIEW');
        if (!where) return [];
        const branches = await tx.branch.findMany({
          where: { AND: [where, { archivedAt: null }, ...(q.branchId ? [{ id: q.branchId }] : [])] },
          select: { id: true, name: true, businessId: true },
        });
        if (!branches.length) return [];
        const nameOf = new Map(branches.map((b) => [b.id, b.name]));
        // Şubesiz (işletme düzeyindeki) kaynak: işletmenin tamamını gören yöneticiye; şube süzgeci seçiliyse gösterilmez.
        const businessIds = q.branchId ? [] : [...new Set(branches.map((b) => b.businessId))].filter((id) => access.coversBusiness('SALES_VIEW', id));
        const rows = await tx.salesSource.findMany({
          where: {
            archivedAt: null,
            AND: [
              { OR: [{ branchId: { in: branches.map((b) => b.id) } }, ...(businessIds.length ? [{ branchId: null, businessId: { in: businessIds } }] : [])] },
              { OR: [{ staleAfterMinutes: { not: null } }, { syncFailures: { gt: 0 } }] },
            ],
          },
          select: { id: true, name: true, branchId: true, lastDataAt: true, staleAfterMinutes: true, lastSyncError: true, syncFailures: true },
        });
        const out: AttentionItem[] = [];
        for (const s of rows) {
          const state = freshnessOf(s, now);
          if (state !== 'STALE' && state !== 'ERROR') continue;
          out.push({
            id: `pos-stale:${s.id}`,
            kind: 'POS_STALE',
            severity: 'warning',
            branchId: s.branchId,
            branchName: s.branchId ? (nameOf.get(s.branchId) ?? null) : null,
            at: (s.lastDataAt ?? now).toISOString(),
            link: access.has('SALES_MANAGE') ? '/panel/satis-kaynaklari' : '/panel/satislar',
            data: { sourceName: s.name, state, minutesSince: s.lastDataAt ? Math.floor((now.getTime() - s.lastDataAt.getTime()) / 60_000) : null },
          });
        }
        return out;
      }),
    [] as AttentionItem[]);
  }
}
