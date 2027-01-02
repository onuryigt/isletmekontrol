/**
 * Müşteri uygulaması ikinci tur (k-mobil): hediye kataloğu ve teslim kodu, rozetler, ürün önerisi,
 * değerlendirme, şube listesi, uygulamadan masa siparişi (mevcut QR altyapısı), otomatik bildirimler
 * ve panel raporları.
 */
import { appHiddenNames } from '../pos/qr/app-visibility';
import { appOrderBranches } from '../pos/qr/app-settings';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { addDays, formatHm, localClock } from '../common/clock';
import { loadHolidayCalendar } from '../settings/holiday-calendar';
import { overridden, resolveDay, ResolvedDay } from '../settings/holiday-hours';
import type { WorkingDay } from '../settings/working-hours';
import { randomInt } from 'node:crypto';
import type { MobilePayment } from '@prisma/client';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { actorName } from '../finance/finance-common';
import { applyTx } from '../loyalty/loyalty.service';
import { sha256 } from '../pos/pos-auth.service';
import { readToken } from '../pos/qr/menu';
import { memberPackages } from '../pos/packages/packages';
import { joinScope } from '../pos/loyalty-join.controller';
import { cardLocation, mapUrl } from '../pos/loyalty-location';
import { lockMembers, lockRequest, refuseReused, requestReused } from './mobile-repeat';
import { requireMobilePay } from './mobile-pay';
import { billLeft } from './mobile-refund';
import { AUTO_RESULT_DAYS, campaignResult } from './campaign-result';
import { ratingCauses } from './rating-causes';
import { feedbackTopics, topicsOf, UNHAPPY_STARS } from '../pos/qr/feedback-topics';
import { pastBaskets } from './past-baskets';
import { checkAppTip } from '../pos/qr/mobile-tips';
import { holdMember } from '../loyalty/loyalty-pool';
import { memberGone, MobileAppService } from './mobile-app.service';
import { imageAddress, lockMobileContent, ownImage } from './mobile-files';
import { branchSelect, MobilePosService, pickupStage, toAddress } from './mobile-pos.service';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import type { CsvColumn } from '../reports/csv';
import { reportPeriod } from '../reports/period';
import { exportFile, type ExportFile } from '../stock/stock-products.service';
import type { RatingCausesDto, RatingQueryDto, ReportExportQueryDto, ReportQueryDto } from './mobile-app.dto';
import { activeMembers, cardLoads, type DayFigures, dailyFigures, firstSaleStaff, groupFigures, paymentSummary, prepaidSummary, tipSummary, ratingProducts, ratingReceipts, ratingTips, sumFigures } from './mobile-reports';
import { accountLanguage } from '../i18n/language';

const DAY = 86_400_000;
const badItem = (): never => { throw new BadRequestException('Satış ekranı ürünü bulunamadı.'); };
const RATE_WINDOW_DAYS = 14;
/** Düşük puanın nedeni: dönem seçilmemişse bu kadar gün, en çok bu kadar değerlendirme. */
const CAUSE_DAYS = 90, CAUSE_ROWS = 5_000, TOPIC_ROWS = 5_000;
/** Uygulama raporu iki yıla kadar açılır; yanıttaki `maxDays` bunu bildirir. */
const APP_REPORT_MAX_DAYS = 731;
/** Üye başına haftalık en çok otomatik bildirim (sıklık sınırı). */
export const AUTO_WEEKLY_CAP = 2;
const AUTO_KINDS = ['BIRTHDAY', 'INACTIVE', 'EXPIRING', 'WELCOME'] as const;
export type AutoKind = (typeof AUTO_KINDS)[number];

const AUTO_DEFAULTS: Record<AutoKind, { title: string; body: string; days: number }> = {
  BIRTHDAY: { title: 'İyi ki doğdun {ad}!', body: 'Doğum gününü kutlarız. Kartına küçük bir hediyemiz var.', days: 1 },
  INACTIVE: { title: 'Seni özledik {ad}', body: 'Bir süredir görüşemedik. Kartın seni bekliyor.', days: 30 },
  EXPIRING: { title: 'Puanların yakında silinecek', body: '{ad}, kartındaki puanlar birkaç gün içinde sona eriyor. Bir uğra, kullan.', days: 7 },
  // Gün: üye olduktan sonra bildirimi açması beklenen süre.
  WELCOME: { title: 'Hoş geldin {ad}!', body: 'Aramıza katıldığın için teşekkürler. Kartın hazır, ilk ziyaretini bekliyoruz.', days: 3 },
};

export interface Hours { day: number; open: string; close: string }
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Yerel saat ve hafta günü (şubenin saat dilimiyle). */
export function localParts(now: Date, timeZone = 'Europe/Istanbul') {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { weekday, date: `${p.year}-${p.month}-${p.day}`, month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const mins = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

/** Şu an açık mı; açıksa kapanışa kalan dakika, kapalıysa bugünkü/yarınki açılış. Gece yarısını geçen saat desteklenir. */
export function openState(hours: Hours[] | null | undefined, now: Date, timeZone?: string | null) {
  if (!hours?.length) return { known: false, open: false, closesInMin: null as number | null, opensAt: null as string | null };
  const t = localParts(now, timeZone || undefined);
  const yesterday = (t.weekday + 6) % 7;
  for (const h of hours) {
    const o = mins(h.open);
    const c = mins(h.close);
    if (h.day === t.weekday && (c > o ? t.minutes >= o && t.minutes < c : t.minutes >= o)) return { known: true, open: true, closesInMin: c > o ? c - t.minutes : 1440 - t.minutes + c, opensAt: null };
    if (h.day === yesterday && c <= o && t.minutes < c) return { known: true, open: true, closesInMin: c - t.minutes, opensAt: null };
  }
  const later = hours.filter((h) => h.day === t.weekday && mins(h.open) > t.minutes).sort((a, b) => mins(a.open) - mins(b.open))[0];
  return { known: true, open: false, closesInMin: null, opensAt: later ? later.open : (hours.find((h) => h.day === (t.weekday + 1) % 7)?.open ? `Yarın ${hours.find((h) => h.day === (t.weekday + 1) % 7)!.open}` : null) };
}

/**
 * u-merkez F4: bugünün tatil/istisna sonucunu uygulamanın saat listesine uygular.
 * Kapalı günde bugünün saatleri düşer; "bu tatilde açığız" özel saatle o günün saatini değiştirir.
 */
export function hoursForToday(hours: Hours[], today: ResolvedDay, jsWeekday: number): Hours[] {
  if (!overridden(today)) return hours;
  const rest = hours.filter((h) => h.day !== jsWeekday);
  if (today.closed) return rest;
  const whole = today.openMinute === today.closeMinute;
  return [...rest, { day: jsWeekday, open: whole ? '00:00' : formatHm(today.openMinute), close: whole ? '23:59' : formatHm(today.closeMinute) }];
}

/** Uygulamanın saat listesini çalışma saati biçimine çevirir (0 = Pazartesi; gün başına ilk aralık). */
export function hoursAsWeek(hours: Hours[]): WorkingDay[] {
  const week: WorkingDay[] = [];
  for (const h of hours) {
    const weekday = (h.day + 6) % 7;
    if (!week.some((w) => w.weekday === weekday)) week.push({ weekday, closed: false, openMinute: mins(h.open), closeMinute: mins(h.close) });
  }
  return week;
}

export function directionsUrl(b: { latitude: number | null; longitude: number | null; address: string | null; name: string }) {
  const dest = b.latitude != null && b.longitude != null ? `${b.latitude},${b.longitude}` : b.address ? `${b.name}, ${b.address}` : null;
  return dest ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}` : null;
}

/** Yorum bağlantısı yalnız Google adresi olabilir; Google'ın başka siteye yönlendiren adresi kabul edilmez. */
export function cleanReviewUrl(raw: string | null | undefined): string | null {
  const v = raw?.trim();
  if (!v) return null;
  const u = URL.canParse(v) ? new URL(v) : null;
  const ok = !!u && u.protocol === 'https:' && !u.username && !u.port && v.length <= 1000 && (
    ['g.page', 'maps.app.goo.gl', 'g.co'].includes(u.hostname) ||
    (u.hostname === 'goo.gl' && u.pathname.startsWith('/maps/')) ||
    (/^((www|maps|search)\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(u.hostname) && !u.pathname.startsWith('/url')));
  if (!ok) throw new BadRequestException('Yorum bağlantısı bir Google adresi olmalı.');
  return u.href;
}

export function cleanHours(raw: unknown): Hours[] {
  if (!Array.isArray(raw)) return [];
  const out: Hours[] = [];
  for (const h of raw.slice(0, 21)) {
    const v = h as Partial<Hours>;
    if (!Number.isInteger(v.day) || v.day! < 0 || v.day! > 6 || !HHMM.test(String(v.open)) || !HHMM.test(String(v.close)) || v.open === v.close) throw new BadRequestException('Çalışma saatini SS:DD biçiminde girin.');
    out.push({ day: v.day!, open: v.open!, close: v.close! });
  }
  return out;
}

/** Rozetler: üyenin kendi hareketlerinden hesaplanır; sıradakine kalan ilerleme de döner. */
export function badgesOf(s: { visits: number; giftsSent: number; ratings: number; redemptions: number; appOrders: number; earned: number }) {
  const defs: { id: string; name: string; hint: string; value: number; target: number }[] = [
    { id: 'ILK_ADIM', name: 'İlk adım', hint: 'İlk ziyaret', value: s.visits, target: 1 },
    { id: 'MUDAVIM', name: 'Müdavim', hint: '10 ziyaret', value: s.visits, target: 10 },
    { id: 'SADIK', name: 'Sadık dost', hint: '25 ziyaret', value: s.visits, target: 25 },
    { id: 'EFSANE', name: 'Efsane', hint: '50 ziyaret', value: s.visits, target: 50 },
    { id: 'COMERT', name: 'Cömert', hint: 'Bir arkadaşa puan hediye et', value: s.giftsSent, target: 1 },
    { id: 'ELESTIRMEN', name: 'Eleştirmen', hint: '3 değerlendirme yap', value: s.ratings, target: 3 },
    { id: 'HEDIYE_AVCISI', name: 'Hediye avcısı', hint: 'Katalogdan bir hediye al', value: s.redemptions, target: 1 },
    { id: 'MOBIL', name: 'Cepten sipariş', hint: 'Uygulamadan sipariş ver', value: s.appOrders, target: 1 },
  ];
  return defs.map((d) => ({ id: d.id, name: d.name, hint: d.hint, earned: d.value >= d.target, progress: Math.min(d.value, d.target), target: d.target }));
}

const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? '';
const fill = (t: string, name: string) => t.replace(/\{ad\}/g, firstName(name)).slice(0, 200);
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Bakiyenin süresi dolan programlar: önce ortak program, sonra kendi programı olan şubeler (`branchId`). */
async function expiringPools(tx: Tx, businessId: string) {
  const main = await tx.loyaltyProgram.findFirst({ where: { businessId }, select: { active: true, expiryDays: true } });
  const own = await tx.loyaltyBranchProgram.findMany({ where: { businessId, endedAt: null }, select: { branchId: true, active: true, expiryDays: true }, orderBy: { startedAt: 'asc' } });
  return [...(main ? [{ branchId: null, ...main }] : []), ...own].flatMap((p) => (p.expiryDays ? [{ ...p, expiryDays: p.expiryDays }] : []));
}

@Injectable()
export class MobileExtrasService {
  constructor(private readonly db: PrismaService, private readonly app: MobileAppService, private readonly pos: MobilePosService) {}

  // ---------- Uygulama (müşteri) ----------

  /**
   * Şube listesi: adres, saat, açık mı, yol tarifi, telefon. Oturumsuz da görünür.
   * k4-sadakat 15: `card` sadakat kartı ayarındaki konum metni ve seçili şube;
   * üye konum izni vermezse liste bu şubeyle başlar. Üyenin konumu sunucuya gelmez.
   */
  branches(appToken: string | undefined, now = new Date()) {
    const { accountId, businessId } = joinScope(appToken);
    return this.db.run({ accountId }, async (tx) => {
      await this.app.open(tx, accountId, businessId);
      const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { loyaltyRules: true } });
      const card = await cardLocation(tx, businessId, policy?.loyaltyRules);
      const items = await this.branchList(tx, businessId, now);
      return { items, card: { location: card.location, branchId: items.some((b) => b.id === card.branchId) ? card.branchId : null } };
    });
  }

  private async branchList(tx: Tx, businessId: string, now: Date) {
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, address: true, latitude: true, longitude: true, timezone: true } });
    const infos = new Map((await tx.mobileBranchInfo.findMany({ where: { businessId } })).map((i) => [i.branchId, i]));
    // Gel-al ve eve servis yalnız uygulamadan o siparişi alan şubede gösterilir.
    const { pickup, delivery } = await appOrderBranches(tx, businessId);
    const out = [];
    for (const own of branches.filter((x) => infos.get(x.id)?.visible !== false)) {
      const info = infos.get(own.id);
      const b = { ...own, name: info?.appName ?? own.name, address: info?.appAddress ?? own.address };
      const hours = (info?.hours as Hours[] | null) ?? [];
      // u-merkez F4: resmi tatil ve şube istisnası "şu an açık" hesabına girer.
      const local = localParts(now, b.timezone || undefined);
      const cal = await loadHolidayCalendar(tx, { id: b.id, businessId }, local.date, local.date, hoursAsWeek(hours));
      const today = resolveDay(local.date, cal);
      const effective = hoursForToday(hours, today, local.weekday);
      const state = { ...openState(effective, now, b.timezone), ...(overridden(today) ? { known: true } : {}), holiday: today.holidayName, special: overridden(today) ? today.source : null };
      if (overridden(today) && today.closed) Object.assign(state, { open: false, closesInMin: null });
      out.push({ id: b.id, name: b.name, address: b.address, latitude: b.latitude, longitude: b.longitude, phone: info?.phone ?? null, note: info?.note ?? null, imageUrl: info?.imageUrl ?? null, reviewUrl: info?.reviewUrl ?? null, hours, state, pickup: pickup.has(b.id), delivery: delivery.has(b.id), directionsUrl: directionsUrl(b), mapUrl: mapUrl(b) });
    }
    return out;
  }

  /** Uygulamanın ikinci tur verisi: katalog, kodlarım, rozetler, öneriler, şubeler, profil, siparişler. */
  pastOrders(raw: string | undefined) {
    return this.app.member(raw, async (tx, { member }) => ({ items: await pastBaskets(tx, member.id) }));
  }

  extras(raw: string | undefined) {
    return this.app.member(raw, async (tx, { member, program }) => {
      const now = new Date();
      const products = program.type === 'DISCOUNT' ? [] : await tx.mobileGiftProduct.findMany({ where: { businessId: member.businessId, active: true }, orderBy: [{ sortOrder: 'asc' }, { points: 'asc' }] });
      const redemptions = await tx.mobileGiftRedemption.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 30 });
      const mine = new Map<string, number>();
      for (const r of redemptions) if (r.status === 'ISSUED' || r.status === 'REDEEMED') mine.set(r.productId, (mine.get(r.productId) ?? 0) + 1);
      const ratings = await tx.mobileRating.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 50 });
      const orders = await tx.mobileOrder.findMany({ where: { memberId: member.id }, orderBy: { createdAt: 'desc' }, take: 20 });
      const paymentIds = orders.flatMap(o => o.paymentId ? [o.paymentId] : []);
      const providers = new Map(paymentIds.length ? (await tx.mobilePayment.findMany({
        where: { id: { in: paymentIds }, memberId: member.id, businessId: member.businessId },
        select: { id: true, provider: true },
      })).map(p => [p.id, p.provider] as const) : []);
      const tickets = new Map((await tx.posTicket.findMany({ where: { id: { in: orders.map((o) => o.ticketId) } }, select: { id: true, number: true, callNumber: true, status: true, total: true } })).map((t) => [t.id, t]));
      const requests = new Map((await tx.posQrRequest.findMany({ where: { id: { in: orders.flatMap((o) => (o.qrRequestId ? [o.qrRequestId] : [])) } }, select: { id: true, status: true } })).map((r) => [r.id, r.status]));
      const branchNames = new Map((await tx.branch.findMany({ where: { businessId: member.businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      const deliveries = new Map((await tx.posDelivery.findMany({ where: { id: { in: orders.flatMap((o) => (o.deliveryId ? [o.deliveryId] : [])) } }, select: { id: true, status: true, channel: true } })).map((d) => [d.id, d]));
      const giftsSent = await tx.mobilePointGift.count({ where: { fromMemberId: member.id } });
      const profile = await tx.mobileMemberProfile.findUnique({ where: { memberId: member.id } });
      const rated = new Set(ratings.map((r) => `${r.kind}:${r.refId}`));
      return {
        catalog: products.map((p) => ({
          id: p.id, name: p.name, description: p.description, imageUrl: p.imageUrl, points: p.points, validDays: p.validDays, minVisits: p.minVisits,
          soldOut: p.stock !== null && p.stock <= 0,
          limitReached: p.perMemberLimit !== null && (mine.get(p.id) ?? 0) >= p.perMemberLimit,
          locked: member.visitCount < p.minVisits,
          missing: Math.max(0, p.points - member.balance),
        })),
        redemptions: redemptions.map((r) => ({ id: r.id, productName: r.productName, points: r.points, code: r.status === 'ISSUED' ? r.code : null, status: r.status, expiresAt: r.expiresAt, closedAt: r.closedAt, createdAt: r.createdAt })),
        badges: badgesOf({ visits: member.visitCount, giftsSent, ratings: ratings.length, redemptions: redemptions.filter((r) => r.status === 'REDEEMED').length, appOrders: orders.length, earned: member.earnedTotal }),
        suggestions: await this.suggestions(tx, member),
        /** Üyenin kullanabileceği ürün paketleri ve kalan hakları. */
        packages: await memberPackages(tx, member.id),
        branches: await this.branchList(tx, member.businessId, now),
        profile: { birthMonth: profile?.birthMonth ?? null, birthDay: profile?.birthDay ?? null, autoOff: profile?.autoOff ?? false },
        consent: { contactConsentAt: member.contactConsentAt?.toISOString() ?? null, source: member.contactConsentAt ? (member.contactConsentSource ?? 'PANEL') : null },
        ratings: ratings.map((r) => ({ id: r.id, kind: r.kind, refId: r.refId, stars: r.stars, productStars: r.productStars, serviceStars: r.serviceStars, comment: r.comment, reply: r.reply, repliedAt: r.repliedAt, createdAt: r.createdAt })),
        orders: orders.map((o) => {
          const t = tickets.get(o.ticketId);
          return { id: o.id, branchId: o.branchId, branchName: branchNames.get(o.branchId) ?? null, number: t ? t.callNumber || String(t.number) : null, ticketStatus: t?.status ?? null, requestStatus: o.qrRequestId ? (requests.get(o.qrRequestId) ?? null) : null, kind: o.kind, pickupStage: o.deliveryId ? pickupStage(deliveries.get(o.deliveryId)) : null, delivery: toAddress(o.deliveryId ? deliveries.get(o.deliveryId) : null), total: t?.total ?? null, payMode: o.payMode, provider: o.paymentId ? providers.get(o.paymentId) ?? null : null, cardLinked: o.cardLinked, rated: rated.has(`ORDER:${o.id}`), createdAt: o.createdAt };
        }),
        rateWindowDays: RATE_WINDOW_DAYS,
        /** Sunucu ürün ve servis puanını ayrı alıyor. */
        rateParts: true,
      };
    });
  }

  /** Öneri: üyenin en çok aldıkları ("yine ister misin") ve işletmede son 30 günün çok satanlarından henüz denemedikleri. */
  private async suggestions(tx: Tx, member: { id: string; businessId: string }) {
    const saleIds = (await tx.loyaltyTransaction.findMany({ where: { memberId: member.id, saleId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 100, select: { saleId: true } })).map((t) => t.saleId!) as string[];
    const mine = saleIds.length
      ? await tx.saleItem.groupBy({ by: ['name'], where: { saleId: { in: saleIds }, treat: false }, _sum: { quantity: true }, orderBy: { _sum: { quantity: 'desc' } }, take: 30 })
      : [];
    const tried = new Set(mine.map((m) => m.name.toLocaleLowerCase('tr')));
    const since = new Date(Date.now() - 30 * DAY);
    const popular = await tx.$queryRaw<{ name: string; qty: number }[]>`
      SELECT si.name, SUM(si.quantity)::float AS qty FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.business_id = ${member.businessId}::uuid AND s.sold_at >= ${since} AND s.status = 'COMPLETED' AND NOT si.treat
      GROUP BY si.name ORDER BY qty DESC LIMIT 20`;
    const hidden = await appHiddenNames(tx, member.businessId, [...mine, ...popular].map((p) => p.name));
    return {
      again: mine.filter((m) => !hidden.has(m.name)).slice(0, 3).map((m) => ({ name: m.name, reason: `Şimdiye kadar ${Number(m._sum.quantity ?? 0).toLocaleString('tr-TR')} kez aldın` })),
      discover: popular.filter((p) => !hidden.has(p.name) && !tried.has(p.name.toLocaleLowerCase('tr'))).slice(0, 3).map((p, i) => ({ name: p.name, reason: i === 0 ? 'Bu ay en çok satan, henüz denemedin' : 'Son 30 günün sevilenlerinden' })),
    };
  }

  /** Katalogdan hediye al: puan düşer, kasada okutulacak 6 haneli kod verilir. */
  redeem(raw: string | undefined, productId: string, clientRequestId?: string | null) {
    return refuseReused(this.app.member(raw, async (tx, { member: seen, program }) => {
      const id = await lockRequest(tx, clientRequestId);
      const prev = id && (await tx.mobileGiftRedemption.findUnique({ where: { id } }));
      if (prev) {
        if (prev.memberId !== seen.id || prev.productId !== productId.toLowerCase()) requestReused();
        const now = await tx.loyaltyMember.findUnique({ where: { id: seen.id }, select: { balance: true } });
        // Kapanmış kod (kullanıldı, iptal, süresi doldu) yeniden gösterilmez.
        return { id: prev.id, code: prev.status === 'ISSUED' ? prev.code : null, status: prev.status, expiresAt: prev.expiresAt, balance: now?.balance ?? 0, duplicate: true };
      }
      if (program.type === 'DISCOUNT') throw new BadRequestException('Bu programda hediye kataloğu yok.');
      // Bakiye ve üye sınırı kilitten sonra okunur: aynı anda gelen istekler sınırı aşmaz.
      await lockMembers(tx, seen.id);
      const member = await tx.loyaltyMember.findUniqueOrThrow({ where: { id: seen.id } });
      if (member.frozenAt) throw new ForbiddenException('Kartınız incelemede; hediye alınamaz.');
      const p = await tx.mobileGiftProduct.findFirst({ where: { id: productId, businessId: member.businessId, active: true } });
      if (!p) throw new NotFoundException('Hediye bulunamadı.');
      if (member.visitCount < p.minVisits) throw new ForbiddenException(tmsg('Bu hediye {ziyaret} ziyaretten sonra açılır.', { ziyaret: p.minVisits }));
      if (p.perMemberLimit !== null) {
        const used = await tx.mobileGiftRedemption.count({ where: { memberId: member.id, productId: p.id, status: { in: ['ISSUED', 'REDEEMED'] } } });
        if (used >= p.perMemberLimit) throw new ConflictException('Bu hediyeyi alma sınırınız doldu.');
      }
      if (member.balance < p.points) throw new BadRequestException('Bakiyeniz yetmiyor.');
      if (p.stock !== null) {
        const r = await tx.mobileGiftProduct.updateMany({ where: { id: p.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } });
        if (!r.count) throw new ConflictException('Bu hediye tükendi.');
      }
      await applyTx(tx, member, { kind: 'ADJUST', points: -p.points, note: `Uygulama hediyesi: ${p.name}`, source: 'GIFT', createdByName: 'Müşteri uygulaması' });
      const after = await tx.loyaltyMember.findUnique({ where: { id: member.id }, select: { balance: true } });
      if (!after || after.balance < 0) throw new BadRequestException('Bakiyeniz yetmiyor.');
      for (let i = 0; i < 8; i++) {
        const code = newCode();
        if (await tx.mobileGiftRedemption.findFirst({ where: { businessId: member.businessId, code, status: 'ISSUED' }, select: { id: true } })) continue;
        const row = await tx.mobileGiftRedemption.create({ data: { id, accountId: member.accountId, businessId: member.businessId, productId: p.id, memberId: member.id, productName: p.name, points: p.points, code, expiresAt: new Date(Date.now() + p.validDays * DAY) } });
        return { id: row.id, code: row.code, status: row.status, expiresAt: row.expiresAt, balance: after.balance };
      }
      throw new ConflictException('Kod üretilemedi. Yeniden deneyin.');
    }));
  }

  /** Kullanılmamış kodu üye iptal eder: puan ve stok geri döner. */
  cancelRedemption(raw: string | undefined, id: string) {
    return this.app.member(raw, async (tx, { member }) => {
      const r = await tx.mobileGiftRedemption.findFirst({ where: { id, memberId: member.id } });
      if (!r) throw new NotFoundException('Hediye kodu bulunamadı.');
      await lockMembers(tx, member.id);
      // Yanıtı kaybolan iptalin tekrarı: kod zaten iptal, puan zaten geri verildi.
      const duplicate = (await tx.mobileGiftRedemption.findUnique({ where: { id }, select: { status: true } }))?.status === 'CANCELLED';
      if (!duplicate) await this.refund(tx, r, 'CANCELLED', 'Üye iptal etti');
      const after = await tx.loyaltyMember.findUnique({ where: { id: member.id }, select: { balance: true } });
      return { ok: true, balance: after?.balance ?? 0, ...(duplicate ? { duplicate } : {}) };
    });
  }

  private async refund(tx: Tx, r: { id: string; memberId: string; productId: string; points: number; productName: string }, status: 'CANCELLED' | 'EXPIRED', by: string) {
    // Kodu alanla aynı sıra: önce üye, sonra ürün stoğu.
    await lockMembers(tx, r.memberId);
    const u = await tx.mobileGiftRedemption.updateMany({ where: { id: r.id, status: 'ISSUED' }, data: { status, closedAt: new Date(), closedByName: by } });
    if (!u.count) throw new ConflictException('Bu kod artık açık değil.');
    await tx.mobileGiftProduct.updateMany({ where: { id: r.productId, stock: { not: null } }, data: { stock: { increment: 1 } } });
    const member = await tx.loyaltyMember.findUnique({ where: { id: r.memberId } });
    if (member && !member.deletedAt) await applyTx(tx, member, { kind: 'ADJUST', points: r.points, note: `Hediye iadesi (${status === 'EXPIRED' ? 'süresi doldu' : 'iptal'}): ${r.productName}`, source: 'GIFT_RETURN', createdByName: 'Müşteri uygulaması' });
  }

  async rate(raw: string | undefined, dto: { kind: 'VISIT' | 'ORDER'; refId: string; stars: number; productStars?: number; serviceStars?: number; comment?: string | null }) {
    return this.app.member(raw, async (tx, { member }) => {
      if (!Number.isInteger(dto.stars) || dto.stars < 1 || dto.stars > 5) throw new BadRequestException('1 ile 5 arasında puan verin.');
      const since = new Date(Date.now() - RATE_WINDOW_DAYS * DAY);
      let branchId: string | null = null;
      if (dto.kind === 'VISIT') {
        const own = await tx.loyaltyTransaction.findFirst({ where: { memberId: member.id, saleId: dto.refId }, select: { id: true } });
        const sale = own ? await tx.sale.findFirst({ where: { id: dto.refId, businessId: member.businessId }, select: { soldAt: true, branchId: true } }) : null;
        if (!sale) throw new NotFoundException('Ziyaret bulunamadı.');
        if (sale.soldAt < since) throw new BadRequestException(tmsg('Ziyaret {gun} gün içinde değerlendirilir.', { gun: RATE_WINDOW_DAYS }));
        branchId = sale.branchId;
      } else {
        const o = await tx.mobileOrder.findFirst({ where: { id: dto.refId, memberId: member.id } });
        if (!o) throw new NotFoundException('Sipariş bulunamadı.');
        if (o.createdAt < since) throw new BadRequestException(tmsg('Sipariş {gun} gün içinde değerlendirilir.', { gun: RATE_WINDOW_DAYS }));
        branchId = o.branchId;
      }
      const dup = await tx.mobileRating.findFirst({ where: { memberId: member.id, kind: dto.kind, refId: dto.refId }, select: { id: true } });
      if (dup) throw new ConflictException('Bunu zaten değerlendirdiniz.');
      const row = await tx.mobileRating.create({ data: { accountId: member.accountId, businessId: member.businessId, memberId: member.id, kind: dto.kind, refId: dto.refId, branchId, stars: dto.stars, productStars: dto.productStars, serviceStars: dto.serviceStars, comment: dto.comment?.trim().slice(0, 500) || null } });
      return { id: row.id };
    });
  }

  saveProfile(raw: string | undefined, dto: { birthMonth?: number | null; birthDay?: number | null; autoOff?: boolean }) {
    return this.app.member(raw, async (tx, { member }) => {
      const m = dto.birthMonth ?? null;
      const d = dto.birthDay ?? null;
      if ((m === null) !== (d === null)) throw new BadRequestException('Doğum gününün ayını ve gününü birlikte girin.');
      if (m !== null && d !== null) {
        const max = new Date(Date.UTC(2024, m, 0)).getUTCDate();
        if (m < 1 || m > 12 || d < 1 || d > max) throw new BadRequestException('Geçerli bir tarih girin.');
      }
      const data = { birthMonth: m, birthDay: d, autoOff: dto.autoOff ?? false };
      await tx.mobileMemberProfile.upsert({ where: { memberId: member.id }, create: { memberId: member.id, accountId: member.accountId, businessId: member.businessId, ...data }, update: data });
      return { ok: true, ...data };
    });
  }

  /**
   * k5-kapanis: üye ticari ileti (doğum günü kutlaması, kampanya) iznini kendi kart ekranından verir
   * ya da geri alır. Yalnız oturumun üyesinin kaydına yazılır; kaynak 'MEMBER', geri alınca zaman ve
   * kaynak birlikte silinir. Durum değişmiyorsa kayıt (ve izin zamanı) olduğu gibi kalır.
   */
  saveConsent(raw: string | undefined, consent: boolean) {
    return this.app.member(raw, async (tx, { member }) => {
      let at = member.contactConsentAt;
      let source = at ? (member.contactConsentSource ?? 'PANEL') : null;
      if (consent !== !!at) {
        at = consent ? new Date() : null;
        source = consent ? 'MEMBER' : null;
        await tx.loyaltyMember.update({ where: { id: member.id }, data: { contactConsentAt: at, contactConsentSource: source } });
      }
      return { contactConsentAt: at?.toISOString() ?? null, source };
    });
  }

  /**
   * Uygulamadan verilen masa siparişini üyeye bağlar. Sipariş mevcut QR menü ucundan geçer
   * (yeni sipariş motoru yok); bu uç yalnız aynı oturumun açtığı isteği bulur, açık adisyona
   * üyenin kartını yazar (kapanışta puan kendiliğinden işler) ve isterse sahte sağlayıcıyla öder.
   */
  async linkOrder(raw: string | undefined, dto: { menuToken: string; session: string; requestId: string; payMode?: 'CASHIER' | 'APP'; tip?: number }) {
    if (dto.payMode === 'APP') requireMobilePay(this.app.pay);
    const scope = readToken(dto.menuToken);
    const linked = await this.app.member(raw, async (tx, { member }) => {
      if (scope.accountId !== member.accountId) throw new ForbiddenException('Bu menü başka bir işletmenin.');
      const branch = await tx.branch.findFirst({ where: { id: scope.branchId, businessId: member.businessId }, select: branchSelect });
      if (!branch) throw new ForbiddenException('Bu menü başka bir işletmenin.');
      const sessionHash = sha256(dto.menuToken + ':' + dto.session);
      const req = await tx.posQrRequest.findFirst({ where: { accountId: member.accountId, branchId: scope.branchId, sessionHash, requestId: dto.requestId, kiosk: false } });
      if (!req) throw new NotFoundException('Sipariş bulunamadı.');
      await lockRequest(tx, req.id);
      // Garson onaylamadan sipariş adisyonda yoktur: o anki kalan üyenin siparişi değildir, çekilmez.
      const waits = req.status !== 'APPROVED';
      let order = await tx.mobileOrder.findFirst({ where: { qrRequestId: req.id } });
      if (order && order.memberId !== member.id) throw new ConflictException('Bu sipariş başka bir karta bağlı.');
      if (!order) {
        // Kilit sırası kasayla aynı: önce adisyon, sonra üye.
        await tx.$queryRaw`SELECT id FROM pos_tickets WHERE id = ${req.ticketId}::uuid FOR UPDATE`;
        const ticket = await tx.posTicket.findFirst({ where: { id: req.ticketId, accountId: member.accountId }, select: { id: true } });
        if (!ticket) throw new NotFoundException('Adisyon bulunamadı.');
        if ((await holdMember(tx, member.businessId, { id: member.id }))?.deletedAt !== null) throw memberGone();
        const cardLinked = await this.pos.linkMember(tx, member, branch, ticket.id);
        order = await tx.mobileOrder.create({ data: { accountId: member.accountId, businessId: member.businessId, branchId: scope.branchId, memberId: member.id, qrRequestId: req.id, ticketId: ticket.id, payMode: dto.payMode === 'APP' && !waits ? 'APP' : 'CASHIER', cardLinked } });
      }
      if (waits && dto.payMode === 'APP') {
        return { order, member, payment: null, first: false, refused: { code: 'APP_PAY_AFTER_APPROVAL', message: tmsg('Siparişi garson onaylayacak. Hesabı kasada ödeyin.') } };
      }
      return { order, member, ...(order.payMode === 'APP' ? await this.orderPayment(tx, member, order, dto.tip) : { payment: null, first: false, refused: null }) };
    });
    const out = { id: linked.order.id, cardLinked: linked.order.cardLinked };
    // Sipariş masada durur: yalnız ödeme alınmaz, üye nedenini görür.
    if (linked.refused) return { ...out, payment: null, paymentError: linked.refused.message, paymentCode: linked.refused.code };
    if (!linked.payment) return { ...out, payment: null };
    const accountId = linked.member.accountId;
    try {
      const paid = await this.app.finishPayment(linked.payment, linked.first);
      if (paid.status === 'FAILED') throw this.app.declined(paid);
      // Tutar adisyona "Mobil ödeme" olarak işlenir; olmazsa saat yeniden dener.
      if (paid.status === 'PAID' && !paid.postedAt) await this.pos.postPayment(accountId, paid.id).catch(() => 'RETRY' as const);
      const now = await this.db.run({ accountId }, (tx) => tx.mobilePayment.findUniqueOrThrow({ where: { id: paid.id } }));
      return { ...out, payment: { id: now.id, status: now.status, provider: now.provider, posted: !!now.postedAt } };
    } catch (e) {
      const code = e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined;
      return { ...out, payment: null, paymentError: (e as Error).message, ...(code ? { paymentCode: code } : {}) };
    }
  }

  /**
   * Masa siparişinin uygulama ödemesi: varsa o, yoksa yeni tahsilat niyeti. Tutar adisyonun kalanıdır;
   * aynı masadaki başka üyenin adisyona henüz işlenmemiş ödemesi düşülür ki hesap iki kez alınmasın.
   */
  private async orderPayment(tx: Tx, member: { id: string; accountId: string; businessId: string }, order: { id: string; ticketId: string; paymentId: string | null }, tip = 0): Promise<{ payment: MobilePayment | null; first: boolean; refused: { message: string; code?: string } | null }> {
    await lockRequest(tx, 'adisyon:' + order.ticketId);
    const prev = order.paymentId ? await tx.mobilePayment.findUnique({ where: { id: order.paymentId } }) : null;
    // Reddedilen ödeme yeniden denenir; iade ya da iptal edilen yeniden alınmaz.
    if (prev && prev.status !== 'FAILED') return { payment: prev, first: false, refused: null };
    const ticket = await tx.posTicket.findFirst({ where: { id: order.ticketId, accountId: member.accountId }, select: { status: true, total: true, paidTotal: true } });
    if (ticket?.status !== 'OPEN') return { payment: null, first: false, refused: null };
    const others = await tx.mobilePayment.findMany({ where: { ticketId: order.ticketId, postedAt: null, status: { in: ['PENDING', 'PAID'] } }, select: { amount: true, tip: true, refundedAmount: true } });
    const due = ticket.total - ticket.paidTotal - others.reduce((a, p) => a + billLeft(p), 0);
    if (due < 100) return { payment: null, first: false, refused: null };
    try {
      await checkAppTip(tx, member, tip, due);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      return { payment: null, first: false, refused: e.getResponse() as { message: string; code?: string } };
    }
    const payment = await this.app.openPayment(tx, member, { amount: due + tip, tip, note: 'Masa siparişi', requestId: order.id, ticketId: order.ticketId });
    await tx.mobileOrder.update({ where: { id: order.id }, data: { paymentId: payment.id } });
    return { payment, first: true, refused: null };
  }

  // ---------- Panel ----------

  catalog(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const products = await tx.mobileGiftProduct.findMany({ where: { businessId }, orderBy: [{ sortOrder: 'asc' }, { points: 'asc' }] });
      const counts = await tx.mobileGiftRedemption.groupBy({ by: ['productId', 'status'], where: { businessId }, _count: { _all: true } });
      const redemptions = await tx.mobileGiftRedemption.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 100 });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: redemptions.map((r) => r.memberId) } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      const stat = (id: string, s: string) => counts.find((c) => c.productId === id && c.status === s)?._count._all ?? 0;
      return {
        products: products.map((p) => ({ ...p, issued: stat(p.id, 'ISSUED'), redeemed: stat(p.id, 'REDEEMED') })),
        redemptions: redemptions.map((r) => ({ ...r, code: r.status === 'ISSUED' ? `••${r.code.slice(-2)}` : r.code, memberName: names.get(r.memberId) ?? '–' })),
      };
    });
  }

  saveProduct(access: Access, businessId: string, dto: { name: string; description?: string | null; imageUrl?: string | null; points: number; stock?: number | null; perMemberLimit?: number | null; validDays?: number; minVisits?: number; sortOrder?: number; active?: boolean; menuItemId?: string | null }, id?: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const name = dto.name?.trim();
      if (!name) throw new BadRequestException('Hediyenin adını girin.');
      const raw = dto.imageUrl?.trim() || null;
      if (raw) await lockMobileContent(tx, businessId);
      const own = await ownImage(tx, { accountId: access.accountId, businessId }, raw);
      const img = own ?? raw;
      if (img && !own && !/^https:\/\//.test(img) && !/^data:image\/(png|jpeg|webp);base64,/.test(img)) throw new BadRequestException('Görsel https bağlantısı ya da yüklenen resim olmalı.');
      if (img && img.length > 550_000) throw new BadRequestException('Görsel çok büyük.');
      const data = {
        name: name.slice(0, 80), description: dto.description?.trim().slice(0, 300) || null, imageUrl: img, points: dto.points,
        stock: dto.stock ?? null, perMemberLimit: dto.perMemberLimit ?? null, validDays: dto.validDays ?? 30, minVisits: dto.minVisits ?? 0,
        sortOrder: dto.sortOrder ?? 0, active: dto.active ?? true, updatedByName: await actorName(tx, access),
        menuItemId: dto.menuItemId ? (await tx.posMenuItem.findFirst({ where: { id: dto.menuItemId, businessId, archivedAt: null }, select: { id: true } }))?.id ?? badItem() : null,
      };
      let row;
      if (id) {
        const prev = await tx.mobileGiftProduct.findFirst({ where: { id, businessId } });
        if (!prev) throw new NotFoundException('Hediye bulunamadı.');
        row = await tx.mobileGiftProduct.update({ where: { id }, data });
      } else row = await tx.mobileGiftProduct.create({ data: { accountId: access.accountId, businessId, ...data } });
      await audit(tx, access, { action: 'mobile.gift_product_saved', entityType: 'MOBILE_GIFT_PRODUCT', entityId: row.id, meta: { name: row.name, points: row.points, stock: row.stock, active: row.active } });
      return row;
    });
  }

  deleteProduct(access: Access, businessId: string, id: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const p = await tx.mobileGiftProduct.findFirst({ where: { id, businessId } });
      if (!p) throw new NotFoundException('Hediye bulunamadı.');
      // Geçmişi olan hediye silinmez, kataloğdan kalkar.
      const used = await tx.mobileGiftRedemption.count({ where: { productId: id } });
      if (used) await tx.mobileGiftProduct.update({ where: { id }, data: { active: false } });
      else await tx.mobileGiftProduct.delete({ where: { id } });
      await audit(tx, access, { action: 'mobile.gift_product_deleted', entityType: 'MOBILE_GIFT_PRODUCT', entityId: id, meta: { name: p.name, archived: !!used } });
      return { ok: true, archived: !!used };
    });
  }

  /** Hediyeye bağlanabilecek satış ekranı ürünleri (panel seçimi). */
  menuItems(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const rows = await tx.posMenuItem.findMany({ where: { businessId, active: true, archivedAt: null, openPrice: false }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 1000 });
      return { items: rows };
    });
  }

  /** Kasada okutulan ya da yazılan teslim kodu. */
  async redeemCode(access: Access, businessId: string, rawCode: string, branchId?: string | null) {
    const code = String(rawCode ?? '').replace(/\D/g, '');
    if (code.length !== 6) throw new BadRequestException('6 haneli teslim kodunu girin.');
    const done = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const r = await tx.mobileGiftRedemption.findFirst({ where: { businessId, code, status: 'ISSUED' } });
      if (!r) throw new NotFoundException('Bu kodla açık hediye yok.');
      if (r.expiresAt < new Date()) {
        await this.refund(tx, r, 'EXPIRED', 'Sistem');
        return null;
      }
      const name = await actorName(tx, access);
      const held = await tx.mobileGiftRedemption.updateMany({ where: { id: r.id, status: 'ISSUED' }, data: { status: 'REDEEMED', closedAt: new Date(), closedByName: name, branchId: branchId ?? null } });
      if (!held.count) throw new ConflictException('Kod bu arada kullanıldı.');
      const m = await tx.loyaltyMember.findUnique({ where: { id: r.memberId }, select: { name: true, code: true } });
      await audit(tx, access, { action: 'mobile.gift_redeemed', entityType: 'MOBILE_GIFT_REDEMPTION', entityId: r.id, meta: { product: r.productName, points: r.points } });
      return { id: r.id, productName: r.productName, memberName: m ? `${m.name} · ${m.code}` : '–' };
    });
    // İade kalsın diye hata işlem bittikten sonra verilir.
    if (!done) throw new ConflictException('Kodun süresi dolmuş; puan üyeye iade edildi.');
    return done;
  }

  /** Değerlendirmeler: ortalama ve sayı seçilen dönemin bütün kayıtlarından, liste sayfalı. Süzgeçsiz istek bütün zamanın son 200 kaydıdır. */
  ratings(access: Access, q: RatingQueryDto) {
    const { businessId } = q;
    return this.db.run(access, async (tx) => {
      const { timezone: tz } = await this.app.business(tx, access, businessId);
      const p = q.from || q.to ? reportPeriod(q.from, q.to, tz) : null;
      const page = q.page ?? 1;
      const pageSize = q.pageSize ?? 200;
      const scope = { businessId, ...(q.branchId ? { branchId: q.branchId } : {}), ...(p ? { createdAt: { gte: p.start, lt: p.end } } : {}) };
      const byStars = await tx.mobileRating.groupBy({ by: ['stars'], where: scope, _count: { _all: true } });
      const distribution = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, byStars.find((r) => r.stars === n)?._count._all ?? 0]));
      const count = byStars.reduce((a, r) => a + r._count._all, 0);
      const each = await tx.mobileRating.aggregate({ where: scope, _avg: { productStars: true, serviceStars: true }, _count: { productStars: true, serviceStars: true } });
      const inPage = (r: { stars: number }) => q.maxStars === undefined || r.stars <= q.maxStars;
      // Konu sözcükten bulunur, veritabanı süzemez: memnun kalmayanların yazdıkları burada okunur.
      const unhappy = (await tx.mobileRating.findMany({ where: { ...scope, stars: { lte: UNHAPPY_STARS }, comment: { not: null } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: TOPIC_ROWS, select: { id: true, stars: true, comment: true } })).map((r) => ({ ...r, mood: null, recommend: null }));
      const about = q.topic && unhappy.filter((r) => inPage(r) && topicsOf(r.comment).includes(q.topic!)).map((r) => r.id);
      const rows = await tx.mobileRating.findMany({ where: about ? { ...scope, id: { in: about.slice((page - 1) * pageSize, page * pageSize) } } : { ...scope, ...(q.maxStars === undefined ? {} : { stars: { lte: q.maxStars } }) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: about ? 0 : (page - 1) * pageSize, take: pageSize });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      const branches = new Map((await tx.branch.findMany({ where: { businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      if (q.branchId && !branches.has(q.branchId)) throw new NotFoundException('Şube bulunamadı.');
      const receipts = rows.length ? await ratingReceipts(tx, businessId, tz, rows) : new Map<string, never>();
      const canOpen = (r: { branchId: string | null }) => !!r.branchId && access.coversBranch('SALES_VIEW', { id: r.branchId, businessId });
      const sales = rows.flatMap((r) => (canOpen(r) && receipts.get(r.refId)?.saleId) || []);
      const products = await ratingProducts(tx, sales);
      const tips = await ratingTips(tx, sales);
      const receiptOf = (r: { refId: string; branchId: string | null }) => {
        const found = receipts.get(r.refId);
        if (!found) return null;
        const open = found.saleId && canOpen(r);
        return { ...found, link: open ? `/panel/fisler?fis=${found.saleId}` : null };
      };
      return {
        average: count ? byStars.reduce((a, r) => a + r.stars * r._count._all, 0) / count : null, count,
        /** Ürün ve servis puanının ortalaması yalnız onu verenlerdendir. */
        parts: { product: { average: each._avg.productStars, count: each._count.productStars }, service: { average: each._avg.serviceStars, count: each._count.serviceStars } },
        from: p?.fromDay ?? null, to: p?.toDay ?? null, distribution, paged: true, page, pageSize, causes: true,
        topics: feedbackTopics(unhappy),
        /** Listenin (yıldız ve konu süzgeci dahil) toplam satırı. */
        total: about ? about.length : byStars.filter(inPage).reduce((a, r) => a + r._count._all, 0),
        items: rows.map((r) => ({ ...r, memberName: names.get(r.memberId) ?? '–', branchName: r.branchId ? (branches.get(r.branchId) ?? null) : null, receipt: receiptOf(r), products: products.get(receipts.get(r.refId)?.saleId ?? '') ?? [], tip: tips.get(receipts.get(r.refId)?.saleId ?? '') ?? null })),
      };
    });
  }

  /** Düşük puanların nedeni, yalnız fişini görebildiği şubelerden. Dönem seçilmemişse son 90 gün. */
  ratingCauses(access: Access, q: RatingCausesDto) {
    const { businessId } = q;
    return this.db.run(access, async (tx) => {
      const { timezone } = await this.app.business(tx, access, businessId);
      const p = q.from || q.to ? reportPeriod(q.from, q.to, timezone) : null;
      const branches = (await tx.branch.findMany({ where: { businessId, ...(q.branchId ? { id: q.branchId } : {}) }, select: { id: true } })).map((b) => b.id);
      if (q.branchId && !branches.length) throw new NotFoundException('Şube bulunamadı.');
      const seen = branches.filter((id) => access.coversBranch('SALES_VIEW', { id, businessId }));
      const rows = await tx.mobileRating.findMany({
        where: { businessId, branchId: { in: seen }, createdAt: p ? { gte: p.start, lt: p.end } : { gte: new Date(Date.now() - CAUSE_DAYS * DAY) } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: CAUSE_ROWS, select: { id: true, kind: true, refId: true, stars: true, createdAt: true },
      });
      return { days: p ? null : CAUSE_DAYS, lowScores: await ratingCauses(tx, { accountId: access.accountId, businessId, timezone }, rows) };
    }, { timeoutMs: 20_000 });
  }

  /** Değerlendirmeye yanıt: üyenin telefonuna bildirim olarak gider. */
  async replyRating(access: Access, businessId: string, id: string, reply: string) {
    const text = reply?.trim();
    if (!text) throw new BadRequestException('Yanıtı yazın.');
    const row = await this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const r = await tx.mobileRating.findFirst({ where: { id, businessId } });
      if (!r) throw new NotFoundException('Değerlendirme bulunamadı.');
      const out = await tx.mobileRating.update({ where: { id }, data: { reply: text.slice(0, 500), repliedAt: new Date(), repliedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'mobile.rating_replied', entityType: 'MOBILE_RATING', entityId: id, meta: { stars: r.stars } });
      return { ...out, lang: await accountLanguage(tx, access.accountId) };
    });
    const { lang, ...rating } = row;
    const sent = await this.app.notifyMembers(access.accountId, businessId, [rating.memberId], { title: t(lang, 'Değerlendirmenize yanıt'), body: text.slice(0, 160), url: '/uye' }, { kind: 'REPLY' });
    return { ...rating, notified: sent.delivered > 0 };
  }

  autoRules(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      const rows = await tx.mobileAutoRule.findMany({ where: { businessId } });
      const expiryDays = (await expiringPools(tx, businessId))[0]?.expiryDays ?? null;
      const sent = await tx.mobilePushDelivery.groupBy({ by: ['ruleKind'], where: { businessId, kind: 'AUTO', createdAt: { gte: new Date(Date.now() - 30 * DAY) } }, _count: { _all: true } });
      const views = AUTO_KINDS.map((kind) => {
        const r = rows.find((x) => x.kind === kind);
        return r ? { ...r, sent30: sent.find((s) => s.ruleKind === kind)?._count._all ?? 0 } : { id: null, kind, active: false, days: AUTO_DEFAULTS[kind].days, title: AUTO_DEFAULTS[kind].title, body: AUTO_DEFAULTS[kind].body, bonusPoints: 0, sendHour: 11, lastRunOn: null, sent30: 0 };
      });
      return {
        /** Ortak programın süresi; onda yoksa kendi programı olan şubeninki. */
        expiryDays,
        weeklyCap: AUTO_WEEKLY_CAP,
        /** Kuralların sonucu `auto-rules/:kind/result` ucundan okunur. */
        results: true,
        items: views.filter((x) => x.kind !== 'WELCOME'),
        /** Yeni üyeye hoş geldin bildirimi. Ayrı alandadır: eski ekran bu türü tanımaz. */
        welcome: views.find((x) => x.kind === 'WELCOME')!,
      };
    });
  }

  /** Otomatik mesajdan sonra gelen üyeler. Üye harcaması gösterdiği için sadakat yönetimi ister. */
  autoRuleResult(access: Access, businessId: string, kind: AutoKind) {
    if (!AUTO_KINDS.includes(kind)) throw new BadRequestException('Kural türü tanınmıyor.');
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['LOYALTY_MANAGE']);
      const { currency, timezone } = await tx.business.findUniqueOrThrow({ where: { id: businessId }, select: { currency: true, timezone: true } });
      return { ...await campaignResult(tx, { accountId: access.accountId, businessId, sends: { ruleKind: kind, timezone }, currency, now: new Date() }), sentDays: AUTO_RESULT_DAYS,
        // Öteki kurallar üyenin son gelişine göre gider: bir hafta önce gelmiş ya da gelmemiş olması kuralın kendisindendir, kıyas olmaz.
        comparable: kind === 'BIRTHDAY', ...(kind === 'WELCOME' ? { nextDay: true } : {}) };
    }, { timeoutMs: 30_000 });
  }

  saveAutoRule(access: Access, businessId: string, kind: AutoKind, dto: { active: boolean; days: number; title: string; body: string; bonusPoints?: number; sendHour?: number }) {
    if (!AUTO_KINDS.includes(kind)) throw new BadRequestException('Kural türü tanınmıyor.');
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_NOTIFY']);
      if (kind === 'EXPIRING' && dto.active) {
        if (!(await expiringPools(tx, businessId)).length) throw new BadRequestException('Programda puan süresi tanımlı değil; önce sadakat ayarlarından süre girin.');
      }
      if (kind === 'WELCOME' && dto.days > 30) throw new BadRequestException('Hoş geldin bildirimi için en fazla 30 gün girin.');
      const prev = await tx.mobileAutoRule.findUnique({ where: { businessId_kind: { businessId, kind } }, select: { active: true } });
      const data = { ...(dto.active && !prev?.active ? { activeSince: new Date() } : {}), active: dto.active, days: dto.days, title: dto.title.trim().slice(0, 80), body: dto.body.trim().slice(0, 200), bonusPoints: kind === 'BIRTHDAY' ? (dto.bonusPoints ?? 0) : 0, sendHour: dto.sendHour ?? 11, updatedByName: await actorName(tx, access) };
      const row = await tx.mobileAutoRule.upsert({ where: { businessId_kind: { businessId, kind } }, create: { accountId: access.accountId, businessId, kind, ...data }, update: data });
      await audit(tx, access, { action: 'mobile.auto_rule_saved', entityType: 'MOBILE_AUTO_RULE', entityId: row.id, meta: { kind, active: row.active, days: row.days, bonusPoints: row.bonusPoints } });
      return row;
    });
  }

  branchInfos(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_CONTENT']);
      return { items: await this.branchListAll(tx, businessId), appInfo: true };
    });
  }

  private async branchListAll(tx: Tx, businessId: string) {
    const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, address: true, latitude: true, longitude: true, timezone: true } });
    const infos = new Map((await tx.mobileBranchInfo.findMany({ where: { businessId } })).map((i) => [i.branchId, i]));
    return branches.map((b) => {
      const i = infos.get(b.id);
      return { ...b, hours: (i?.hours as Hours[] | null) ?? [], phone: i?.phone ?? null, note: i?.note ?? null, visible: i?.visible ?? true, appName: i?.appName ?? null, appAddress: i?.appAddress ?? null, imageUrl: i?.imageUrl ?? null, reviewUrl: i?.reviewUrl ?? null, directionsUrl: directionsUrl(b) };
    });
  }

  saveBranchInfo(access: Access, businessId: string, branchId: string, dto: { hours?: unknown; phone?: string | null; note?: string | null; visible?: boolean; appName?: string | null; appAddress?: string | null; imageUrl?: string | null; reviewUrl?: string | null }) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId, ['MOBILE_CONTENT']);
      const b = await tx.branch.findFirst({ where: { id: branchId, businessId }, select: { id: true } });
      if (!b) throw new NotFoundException('Şube bulunamadı.');
      const phone = dto.phone?.trim() || null;
      if (phone && !/^[+\d][\d\s()-]{6,19}$/.test(phone)) throw new BadRequestException('Telefonu rakamlarla girin.');
      if (dto.imageUrl) await lockMobileContent(tx, businessId);
      // Eski ekranın göndermediği yeni alan olduğu gibi kalır.
      const text = (v: string | null | undefined, max: number) => (v === undefined ? undefined : v?.trim().slice(0, max) || null);
      const app = {
        appName: text(dto.appName, 80), appAddress: text(dto.appAddress, 300),
        imageUrl: dto.imageUrl === undefined ? undefined : await imageAddress(tx, { accountId: access.accountId, businessId }, dto.imageUrl),
        reviewUrl: dto.reviewUrl === undefined ? undefined : cleanReviewUrl(dto.reviewUrl),
      };
      const data = { ...app, hours: cleanHours(dto.hours ?? []) as unknown as object, phone, note: dto.note?.trim().slice(0, 200) || null, visible: dto.visible ?? true, updatedByName: await actorName(tx, access) };
      return tx.mobileBranchInfo.upsert({ where: { accountId_branchId: { accountId: access.accountId, branchId } }, create: { accountId: access.accountId, businessId, branchId, ...data }, update: data });
    });
  }

  /** Uygulamadan verilen siparişler (panel). */
  orders(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.app.business(tx, access, businessId);
      const rows = await tx.mobileOrder.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 200 });
      const tickets = new Map((await tx.posTicket.findMany({ where: { id: { in: rows.map((r) => r.ticketId) } }, select: { id: true, number: true, status: true, total: true } })).map((t) => [t.id, t]));
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: rows.map((r) => r.memberId) } }, select: { id: true, name: true, code: true } })).map((m) => [m.id, `${m.name} · ${m.code}`]));
      const branches = new Map((await tx.branch.findMany({ where: { businessId }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      return { items: rows.map((r) => ({ ...r, memberName: names.get(r.memberId) ?? '–', branchName: branches.get(r.branchId) ?? '–', ticketNumber: tickets.get(r.ticketId)?.number ?? null, ticketStatus: tickets.get(r.ticketId)?.status ?? null, total: tickets.get(r.ticketId)?.total ?? null })) };
    });
  }

  /** Raporun dönemi: verilen günler (bitiş dahil) ya da bugün dahil son `days` gün. */
  private span(q: ReportQueryDto, tz: string, now: Date) {
    if (q.from || q.to) return reportPeriod(q.from, q.to, tz, now, APP_REPORT_MAX_DAYS);
    const to = localClock(now, tz).day;
    return reportPeriod(addDays(to, 1 - (q.days ?? 30)), to, tz, now);
  }

  /** Uygulama raporu: dönem, aynı uzunluktaki önceki dönem, günlük seyir ve gün/hafta/ay/yıl grupları. Tanımlar: mobile-reports.ts. */
  reports(access: Access, q: ReportQueryDto, now = new Date()) {
    const { businessId } = q;
    return this.db.run(access, async (tx) => {
      const { timezone: tz } = await this.app.business(tx, access, businessId);
      const p = this.span(q, tz, now);
      const days = Math.round((p.lastDay.getTime() - p.firstDay.getTime()) / DAY) + 1;
      const until = addDays(p.fromDay, -1);
      const since = addDays(p.fromDay, -days);
      const period = async (from: string, to: string, rows: DayFigures[]) => {
        const { stars, ...f } = sumFigures(rows);
        return { ...f, activeMembers: (await activeMembers(tx, businessId, from, to)).get('all') ?? 0, openRate: f.notificationsSent ? f.notificationsOpened / f.notificationsSent : null, ratingAvg: f.ratings ? stars / f.ratings : null };
      };
      const both = await dailyFigures(tx, businessId, tz, since, p.toDay);
      const daily = both.slice(days);
      const current = await period(p.fromDay, p.toDay, daily);
      const previous = await period(since, until, both.slice(0, days));
      const end = new Date(p.lastDay.getTime() + DAY);
      const top = await tx.mobileContentViewDay.groupBy({ by: ['contentId'], where: { businessId, day: { gte: p.firstDay, lt: end } }, _sum: { views: true }, orderBy: { _sum: { views: 'desc' } }, take: 5 });
      const titles = new Map((await tx.mobileContent.findMany({ where: { id: { in: top.map((t) => t.contentId) } }, select: { id: true, title: true, kind: true } })).map((c) => [c.id, c]));
      const devices = await tx.mobilePushSubscription.count({ where: { businessId, disabledAt: null } });
      return {
        days, from: p.firstDay, to: end, fromDay: p.fromDay, toDay: p.toDay, customRange: true, maxDays: APP_REPORT_MAX_DAYS, current, previous, devices,
        daily: daily.map(({ stars: _stars, ...d }) => d),
        ...(q.group ? { group: q.group, groups: await groupFigures(tx, businessId, daily, q.group) } : {}),
        payments: await paymentSummary(tx, businessId, tz, p.fromDay, p.toDay),
        prepaid: await prepaidSummary(tx, businessId, p.fromDay, p.toDay),
        cardLoads: await cardLoads(tx, businessId, p.fromDay, p.toDay, q.group ?? 'day'),
        tips: await tipSummary(tx, businessId, tz, p.fromDay, p.toDay),
        firstSaleStaff: await firstSaleStaff(tx, businessId, tz, p.fromDay, p.toDay),
        topContents: top.map((t) => ({ id: t.contentId, title: titles.get(t.contentId)?.title ?? 'Silinmiş içerik', kind: titles.get(t.contentId)?.kind ?? null, views: t._sum.views ?? 0 })),
      };
    }, { snapshot: true, timeoutMs: 30_000 });
  }

  /** Raporun gün, hafta, ay ya da yıl satırları ve dönem toplamı dosyada. */
  async exportReports(access: Access, q: ReportExportQueryDto, lang: Lang = 'tr', now = new Date()): Promise<ExportFile> {
    const { format, ...rest } = q;
    const group = q.group ?? 'day';
    const r = await this.reports(access, { ...rest, group }, now);
    type Row = NonNullable<typeof r.groups>[number] & { total?: boolean };
    const money = (label: string, key: 'inAppSales' | 'inAppRefunds' | 'openOrderTotal' | 'inAppOrderTotal' | 'paymentTotal' | 'paymentRefundTotal'): CsvColumn<Row> => ({ header: t(lang, label), value: (x) => x[key] / 100 });
    const plain = (label: string, key: 'activeMembers' | 'newUsers' | 'installs' | 'notificationsSent' | 'notificationsOpened' | 'storyViews' | 'inAppOrders' | 'cancelledOrders' | 'openOrders' | 'payments' | 'paymentRefunds' | 'giftsRedeemed' | 'ratings'): CsvColumn<Row> => ({ header: t(lang, label), value: (x) => x[key] });
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Başlangıç'), value: (x) => (x.total ? t(lang, 'Toplam') : x.from) },
      { header: t(lang, 'Bitiş'), value: (x) => (x.total ? '' : x.to) },
      plain('Etkin üye (tekil)', 'activeMembers'), plain('Yeni kullanıcı', 'newUsers'), plain('Uygulama kurulumu', 'installs'),
      plain('Gönderilen bildirim', 'notificationsSent'), plain('Açılan bildirim', 'notificationsOpened'), plain('Hikâye görüntülenmesi', 'storyViews'),
      plain('Uygulama siparişi', 'inAppOrders'), plain('İptal edilen sipariş', 'cancelledOrders'),
      money('Sipariş satışı (TL)', 'inAppSales'), money('Sipariş iadesi (TL)', 'inAppRefunds'), plain('Açık sipariş', 'openOrders'), money('Açık sipariş tutarı (TL)', 'openOrderTotal'), money('Sipariş toplamı (TL)', 'inAppOrderTotal'),
      plain('Uygulama ödemesi', 'payments'), money('Ödeme tutarı (TL)', 'paymentTotal'), plain('Ödeme iadesi', 'paymentRefunds'), money('İade tutarı (TL)', 'paymentRefundTotal'),
      plain('Teslim edilen hediye', 'giftsRedeemed'), plain('Değerlendirme', 'ratings'),
      { header: t(lang, 'Ortalama puan'), value: (x) => (x.ratingAvg === null ? '' : Math.round(x.ratingAvg * 100) / 100) },
    ];
    for (const m of r.cardLoads.methods) {
      const cell = (x: Row) => (x.total ? m : r.cardLoads.groups.find((g) => g.key === x.key)?.methods.find((v) => v.method === m.method)) ?? { loads: 0, amount: 0 };
      columns.push(
        { header: t(lang, 'Kart yükleme sayısı: {yontem}', { yontem: m.label }), value: (x) => cell(x).loads },
        { header: t(lang, 'Kart yükleme tutarı (TL): {yontem}', { yontem: m.label }), value: (x) => cell(x).amount / 100 },
      );
    }
    const rows: Row[] = [...(r.groups ?? []), { ...r.current, key: 'total', from: r.fromDay, to: r.toDay, total: true }];
    return exportFile(`uygulama-raporu-${r.fromDay}_${r.toDay}`, 'Uygulama raporu', format, columns, rows, { businessId: q.businessId, from: r.fromDay, to: r.toDay, group }, lang);
  }

  // ---------- Zamanlayıcı ----------

  /** Süresi dolan teslim kodları: puan ve stok kendiliğinden iade. */
  async expireRedemptions(accountId: string, now = new Date()) {
    const due = await this.db.run({ accountId }, (tx) => tx.mobileGiftRedemption.findMany({ where: { status: 'ISSUED', expiresAt: { lt: now } }, take: 500 }));
    // Her kod kendi işleminde: birinin kilidi ya da hatası öbürlerinin iadesini geri almaz.
    let n = 0;
    for (const r of due) if (await this.db.run({ accountId }, (tx) => this.refund(tx, r, 'EXPIRED', 'Sistem')).then(() => true, () => false)) n++;
    return n;
  }

  /**
   * Otomatik bildirimler. Her kural günde bir kez (hoş geldin her dakika), işletmenin yerel saatiyle `sendHour`dan sonra
   * ve 21:00'den önce çalışır; aynı üyeye aynı dönem için ikinci bildirim gitmez; üye başına haftada
   * en çok {@link AUTO_WEEKLY_CAP} otomatik bildirim; üye uygulamadan kapatabilir.
   */
  async runAutoRules(accountId: string, now = new Date()) {
    const rules = await this.db.run({ accountId }, (tx) => tx.mobileAutoRule.findMany({ where: { active: true } }));
    let total = 0;
    for (const seen of rules) {
      let rule = seen;
      const prep = await this.db.run({ accountId }, async (tx) => {
        // İki süreç aynı anda çalışırsa ikincisi burada bekler ve birincinin yazdığını görür.
        await lockRow(tx, 'mobile_auto_rules', seen.id);
        rule = (await tx.mobileAutoRule.findUnique({ where: { id: seen.id } })) ?? seen;
        if (!rule.active) return null;
        const tz = (await tx.branch.findFirst({ where: { businessId: rule.businessId, archivedAt: null, timezone: { not: null } }, select: { timezone: true } }))?.timezone ?? 'Europe/Istanbul';
        const t = localParts(now, tz);
        if (t.hour < rule.sendHour || t.hour >= 21) return null;
        // Hoş geldin gün boyu bakar: üye bildirimi ne zaman açarsa o zaman gider.
        if (rule.kind !== 'WELCOME' && rule.lastRunOn && rule.lastRunOn.toISOString().slice(0, 10) === t.date) return null;
        const program = await tx.loyaltyProgram.findFirst({ where: { businessId: rule.businessId } });
        const pools = rule.kind === 'EXPIRING' ? (await expiringPools(tx, rule.businessId)).filter((p) => p.active) : [];
        // Süre kuralı, ortak program kapalıyken de kendi programı açık olan şubede çalışır.
        if (!program || (rule.kind !== 'EXPIRING' && !program.active)) return null;
        const base = { businessId: rule.businessId, deletedAt: null, archivedAt: null, frozenAt: null };
        let candidates: { id: string; name: string; key: string }[] = [];
        if (rule.kind === 'BIRTHDAY') {
          const profiles = await tx.mobileMemberProfile.findMany({ where: { businessId: rule.businessId, birthMonth: t.month, birthDay: t.day, autoOff: false }, select: { memberId: true } });
          const ms = await tx.loyaltyMember.findMany({ where: { ...base, id: { in: profiles.map((p) => p.memberId) } }, select: { id: true, name: true } });
          candidates = ms.map((m) => ({ ...m, key: t.date.slice(0, 4) }));
        } else if (rule.kind === 'INACTIVE') {
          const before = new Date(now.getTime() - rule.days * DAY);
          const ms = await tx.loyaltyMember.findMany({ where: { ...base, lastVisitAt: { lt: before, gte: new Date(before.getTime() - 60 * DAY) } }, select: { id: true, name: true, lastVisitAt: true }, take: 5000 });
          candidates = ms.map((m) => ({ id: m.id, name: m.name, key: m.lastVisitAt!.toISOString().slice(0, 10) }));
        }
        if (rule.kind === 'WELCOME') {
          // Kural açılmadan önce üye olana ve bildirimi açmamış olana gitmez.
          const since = new Date(Math.max(rule.activeSince?.getTime() ?? now.getTime(), now.getTime() - rule.days * DAY));
          candidates = await tx.$queryRaw<typeof candidates>`
            SELECT m.id, m.name, 'once' AS key FROM loyalty_members m
            WHERE m.account_id = ${accountId}::uuid AND m.business_id = ${rule.businessId}::uuid AND m.created_at >= ${since}
              AND m.deleted_at IS NULL AND m.archived_at IS NULL AND m.frozen_at IS NULL
              AND EXISTS (SELECT 1 FROM mobile_push_subscriptions p WHERE p.member_id = m.id AND p.disabled_at IS NULL)
              AND NOT EXISTS (SELECT 1 FROM mobile_auto_sends a WHERE a.rule_id = ${rule.id}::uuid AND a.member_id = m.id)
            ORDER BY m.created_at LIMIT 1000`;
        }
        // Her bakiyenin süresi kendi programınınkidir; üyeye en yakın tarih için tek bildirim gider.
        const near = new Map<string, { id: string; name: string; key: string }>();
        for (const p of pools) {
          const last = { gt: new Date(now.getTime() - p.expiryDays * DAY), lte: new Date(now.getTime() - (p.expiryDays - rule.days) * DAY) };
          const due = p.branchId
            ? (await tx.loyaltyBranchWallet.findMany({ where: { branchId: p.branchId, balance: { gt: 0 }, lastActivityAt: last, member: base }, select: { lastActivityAt: true, member: { select: { id: true, name: true } } }, take: 5000 })).map((w) => ({ ...w.member, at: w.lastActivityAt! }))
            : (await tx.loyaltyMember.findMany({ where: { ...base, balance: { gt: 0 }, lastActivityAt: last }, select: { id: true, name: true, lastActivityAt: true }, take: 5000 })).map((m) => ({ id: m.id, name: m.name, at: m.lastActivityAt! }));
          for (const m of due) {
            const key = new Date(m.at.getTime() + p.expiryDays * DAY).toISOString().slice(0, 10);
            if (key < (near.get(m.id)?.key ?? '9')) near.set(m.id, { id: m.id, name: m.name, key });
          }
        }
        if (pools.length) candidates = [...near.values()];
        if (rule.kind !== 'BIRTHDAY' && candidates.length) {
          const off = new Set((await tx.mobileMemberProfile.findMany({ where: { memberId: { in: candidates.map((c) => c.id) }, autoOff: true }, select: { memberId: true } })).map((p) => p.memberId));
          candidates = candidates.filter((c) => !off.has(c.id));
        }
        if (candidates.length) {
          const done = new Set((await tx.mobileAutoSend.findMany({ where: { ruleId: rule.id, memberId: { in: candidates.map((c) => c.id) } }, select: { memberId: true, periodKey: true } })).map((s) => `${s.memberId}:${s.periodKey}`));
          candidates = candidates.filter((c) => !done.has(`${c.id}:${c.key}`));
          const week = await tx.mobilePushDelivery.groupBy({ by: ['memberId'], where: { kind: 'AUTO', memberId: { in: candidates.map((c) => c.id) }, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _count: { _all: true } });
          const capped = new Set(week.filter((w) => w._count._all >= AUTO_WEEKLY_CAP).map((w) => w.memberId));
          candidates = candidates.filter((c) => !capped.has(c.id));
        }
        const ruleBonus = rule.kind === 'BIRTHDAY' && program.type !== 'DISCOUNT' ? rule.bonusPoints : 0;
        // k5-kapanis: yılda tek doğum günü puanı. Panelin doğum günü kutlaması bu yıl puan verdiyse
        // uygulamanın kuralı yalnız bildirimi gönderir, puanı vermez (ters sıra loyalty-birthday.service'te).
        const celebrated = ruleBonus > 0 && candidates.length
          ? new Set((await tx.loyaltyBirthdaySend.findMany({ where: { memberId: { in: candidates.map((c) => c.id) }, year: Number(t.date.slice(0, 4)), bonusPoints: { gt: 0 } }, select: { memberId: true } })).map((x) => x.memberId))
          : new Set<string>();
        for (const c of candidates) {
          const bonus = celebrated.has(c.id) ? 0 : ruleBonus;
          await tx.mobileAutoSend.create({ data: { accountId, ruleId: rule.id, memberId: c.id, periodKey: c.key, bonusPoints: bonus } });
          if (bonus > 0) {
            const m = await tx.loyaltyMember.findUnique({ where: { id: c.id } });
            if (m) await applyTx(tx, m, { kind: 'ADJUST', points: bonus, note: 'Doğum günü hediyesi', source: 'BIRTHDAY', createdByName: 'Müşteri uygulaması' });
          }
        }
        await tx.mobileAutoRule.update({ where: { id: rule.id }, data: { lastRunOn: new Date(t.date) } });
        return candidates;
      });
      if (!prep?.length) continue;
      // {ad} kişiselleştirmesi: aynı metni alanlar tek gönderimde toplanır.
      const groups = new Map<string, { title: string; body: string; ids: string[] }>();
      for (const c of prep) {
        const title = fill(rule.title, c.name);
        const body = fill(rule.body, c.name);
        const g = groups.get(title + '\n' + body) ?? { title, body, ids: [] };
        g.ids.push(c.id);
        groups.set(title + '\n' + body, g);
      }
      for (const g of groups.values()) {
        for (let i = 0; i < g.ids.length; i += 500) {
          const ids = g.ids.slice(i, i + 500);
          const r = await this.app.notifyMembers(accountId, rule.businessId, ids, { title: g.title, body: g.body, url: '/uye' }, { kind: 'AUTO', ruleKind: rule.kind });
          await this.db.run({ accountId }, async (tx) => {
            for (const id of ids) await tx.mobileAutoSend.updateMany({ where: { ruleId: rule.id, memberId: id, deliveryId: null }, data: { deliveryId: r.deliveryIds.get(id) ?? null } });
          });
        }
      }
      total += prep.length;
    }
    return total;
  }
}
