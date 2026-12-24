/**
 * u-rapor-isletme: rapor aboneliğinin "Müşteri uygulaması" bölümü.
 *
 * Aboneliğin dönemi (günlük: dün, haftalık: son yedi gün) ve hemen önceki
 * eşit uzunluktaki dönem için işletme başına müşteri uygulaması göstergeleri.
 * Panelin mobil raporuyla (`mobile-extras.service.ts` `reports`) aynı
 * tanımlar kullanılır; günler işletmenin saatindedir. Görmek için abonelik sahibinin
 * işletmede LOYALTY_MANAGE yetkisi gerekir (panel raporuyla aynı kural).
 * Dönemde ve önceki dönemde hiç uygulama hareketi olmayan işletme yazılmaz.
 */
import { zonedInstant } from '../common/clock';
import { Access } from '../access/access';
import { Tx } from '../db/prisma.service';
import { currencyCode } from '../sales/currency';
import { addDays, DigestMobileFigures, DigestMobileRow } from './digest';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

export async function mobileFigures(tx: Tx, businessId: string, from: Date, to: Date, tz: string): Promise<DigestMobileFigures> {
  const at = { gte: zonedInstant(from.toISOString().slice(0, 10), 0, tz), lt: zonedInstant(to.toISOString().slice(0, 10), 0, tz) };
  const active = (await tx.mobileActivityDay.groupBy({ by: ['memberId'], where: { businessId, day: { gte: from, lt: to } } })).length;
  const installs = await tx.mobilePushSubscription.count({ where: { businessId, createdAt: at } });
  const sent = await tx.mobilePushDelivery.count({ where: { businessId, status: 'SENT', createdAt: at } });
  const opened = await tx.mobilePushDelivery.count({ where: { businessId, status: 'SENT', openedAt: { not: null }, createdAt: at } });
  const orders = await tx.mobileOrder.findMany({ where: { businessId, createdAt: at }, select: { ticketId: true } });
  const totals = orders.length ? await tx.posTicket.aggregate({ where: { id: { in: orders.map((o) => o.ticketId) } }, _sum: { total: true } }) : null;
  const rating = await tx.mobileRating.aggregate({ where: { businessId, createdAt: at }, _avg: { stars: true } });
  return { activeMembers: active, installs, notificationsSent: sent, openRate: sent ? opened / sent : null, inAppOrders: orders.length, inAppOrderTotal: totals?._sum.total ?? 0, ratingAvg: rating._avg.stars ?? null };
}

const empty = (f: DigestMobileFigures) => !f.activeMembers && !f.installs && !f.notificationsSent && !f.inAppOrders && f.ratingAvg === null;

/** Kapsamdaki işletmeler için bölüm satırları; sahibin hiçbir işletmede yetkisi yoksa null. */
export async function mobileDigest(tx: Tx, owner: Access, scope: { businessId: string | null }, period: { from: string; to: string }, currency: string | null): Promise<DigestMobileRow[] | null> {
  const businesses = await tx.business.findMany({ where: { archivedAt: null, ...(scope.businessId ? { id: scope.businessId } : {}) }, select: { id: true, name: true, currency: true, timezone: true }, orderBy: { name: 'asc' } });
  const allowed = businesses.filter((b) => owner.isOwner || owner.coversBusiness('LOYALTY_MANAGE', b.id));
  if (!allowed.length) return null;
  const end = day(addDays(period.to, 1));
  const start = day(period.from);
  const span = end.getTime() - start.getTime();
  const prevStart = new Date(start.getTime() - span);
  const rows: DigestMobileRow[] = [];
  for (const b of allowed) {
    const current = await mobileFigures(tx, b.id, start, end, b.timezone);
    const previous = await mobileFigures(tx, b.id, prevStart, start, b.timezone);
    if (empty(current) && empty(previous)) continue;
    // Sipariş tutarı işletmenin para birimindedir; özetin birimi başkaysa yazılmaz.
    if (currencyCode(b.currency) !== (currency ?? 'TRY')) current.inAppOrderTotal = previous.inAppOrderTotal = null;
    rows.push({ business: b.name, current, previous });
  }
  return rows;
}
