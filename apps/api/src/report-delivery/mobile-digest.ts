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
import { Access } from '../access/access';
import { Tx } from '../db/prisma.service';
import { activeMembers, dailyFigures, sumFigures } from '../mobile-app/mobile-reports';
import { currencyCode } from '../sales/currency';
import { addDays, DigestMobileFigures, DigestMobileRow } from './digest';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** `to` hariç. Sayılar panel raporundan gelir (mobile-reports.ts): iptal çıkar, iade düşer, satış iş gününe yazılır. */
export async function mobileFigures(tx: Tx, businessId: string, from: Date, to: Date, tz: string): Promise<DigestMobileFigures> {
  const first = from.toISOString().slice(0, 10);
  const last = addDays(to.toISOString().slice(0, 10), -1);
  const f = sumFigures(await dailyFigures(tx, businessId, tz, first, last));
  return {
    activeMembers: (await activeMembers(tx, businessId, first, last)).get('all') ?? 0, installs: f.installs, notificationsSent: f.notificationsSent, openRate: f.notificationsSent ? f.notificationsOpened / f.notificationsSent : null,
    inAppOrders: f.inAppOrders, inAppOrderTotal: f.inAppOrderTotal, ratingAvg: f.ratings ? f.stars / f.ratings : null,
  };
}

const empty = (f: DigestMobileFigures) => !f.activeMembers && !f.installs && !f.notificationsSent && !f.inAppOrders && !f.inAppOrderTotal && f.ratingAvg === null;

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
