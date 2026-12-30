/**
 * KDV grubu oran değişikliği (u-muhasebe A6): geçerlilik tarihi ve etki önizlemesi.
 *
 * - Önizleme: gruba bağlı ürün sayısı ve bu ürünlerin geçtiği açık adisyonlar.
 *   Açık adisyondaki kalem oranı kalemin yazıldığı andaki orandır; değişiklik
 *   yalnız yeni kalemlere uygulanır. Ekran bunu açıkça söyler.
 * - İleri tarihli değişiklik grupta bekler (`pendingRateBp`, `pendingFrom`); o
 *   gün gelince zamanlayıcı (ya da grup ekranındaki ilk kayıt) oranı uygular,
 *   geçmişe yazar ve ürün kartlarının oranını günceller.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, Tx } from '../../db/prisma.service';
import { dayIn } from '../../workforce/dates';

export const TAX_TZ = 'Europe/Istanbul';
export const todayTr = (now = new Date()) => dayIn(now, TAX_TZ);
const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

export interface TaxChangePreview {
  products: number;
  sampleProducts: string[];
  openTickets: number;
  openLines: number;
  currentRateBp: number;
  rateBp: number;
  /** Bu ürünlerde kendi oranını kullanan şubeler; grubun oranı değişince onlarınki değişmez. */
  ownRateBranches: { name: string; products: number }[];
}

/** Oran değişikliğinin etkisi (yazmaz). */
export async function taxChangePreview(tx: Tx, businessId: string, groupId: string, rateBp: number, currentRateBp: number): Promise<TaxChangePreview> {
  const items = await tx.posMenuItem.findMany({ where: { businessId, fiscalTaxGroupId: groupId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const ids = items.map((i) => i.id);
  const lines = ids.length
    ? await tx.posTicketLine.findMany({ where: { menuItemId: { in: ids }, removedAt: null, ticket: { businessId, status: 'OPEN' } }, select: { ticketId: true } })
    : [];
  const own = ids.length
    ? await tx.posMenuItemPrice.groupBy({ by: ['branchId'], where: { itemId: { in: ids }, taxRateBp: { not: null } }, _count: { _all: true } })
    : [];
  const branches = own.length ? await tx.branch.findMany({ where: { id: { in: own.map((o) => o.branchId) }, businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
  return {
    ownRateBranches: branches.map((b) => ({ name: b.name, products: own.find((o) => o.branchId === b.id)!._count._all })),
    products: items.length,
    sampleProducts: items.slice(0, 8).map((i) => i.name),
    openTickets: new Set(lines.map((l) => l.ticketId)).size,
    openLines: lines.length,
    currentRateBp,
    rateBp,
  };
}

/** Günü gelmiş bekleyen oran değişikliklerini uygular. Uygulanan grup sayısını döner. */
export async function applyDueTaxChanges(tx: Tx, day: string, businessId?: string): Promise<number> {
  const due = await tx.posTaxGroup.findMany({ where: { ...(businessId ? { businessId } : {}), pendingFrom: { lte: dbDay(day) }, pendingRateBp: { not: null } } });
  for (const g of due) {
    const rateBp = g.pendingRateBp as number;
    const history = [...(g.history as unknown[]), { name: g.name, rateBp, fiscalDepartment: g.fiscalDepartment, at: new Date(), effectiveFrom: g.pendingFrom?.toISOString().slice(0, 10) }];
    await tx.posTaxGroup.update({ where: { id: g.id }, data: { rateBp, pendingRateBp: null, pendingFrom: null, history: history as Prisma.InputJsonValue } });
    await tx.posMenuItem.updateMany({ where: { businessId: g.businessId, fiscalTaxGroupId: g.id }, data: { taxRateBp: rateBp } });
  }
  return due.length;
}

/** Saatlik: günü gelmiş oran değişikliği olan hesapları dolaşır. */
@Injectable()
export class TaxChangeScheduler implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(private readonly db: PrismaService) {}

  async tick(now = new Date()) {
    const day = todayTr(now);
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT pos_tax_change_due_accounts AS id FROM pos_tax_change_due_accounts(${day}::date)`);
    let applied = 0;
    for (const { id } of accounts) {
      applied += await this.db.run({ accountId: id }, (tx) => applyDueTaxChanges(tx, day)).catch(() => {
        Logger.error('KDV oranı değişikliği uygulanamadı.');
        return 0;
      });
    }
    return applied;
  }

  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') {
      this.timer = setInterval(() => void this.tick().catch(() => Logger.error('KDV oranı değişiklik sırası okunamadı.')), 3600000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
