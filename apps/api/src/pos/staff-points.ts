/**
 * POS-5: personel puanıyla alım (STAFF_POINTS; Kardo "Personel Ürün
 * Puanları" ve personel QR alımı, K kod/F:89). Ürün `staffAllowed` +
 * `staffPoints` (işletme `branchStaffPoints` açıkken şubenin puanı geçer,
 * K pos/16:67). Gereken puan = Σ adet × puan; önce günlük puan (şubenin saat
 * diliminde gün), sonra biriken puan. `staffNoFreeExtras` açıkken ek ücretli
 * seçenekler puanla ödenmez. Personel PIN'iyle (staffMembershipId +
 * staffPin) ya da QR'la (`PosStaffPurchase`, telefondan onay) tanınır.
 * Ödeme ciroya girmez; satış kaydında personel tüketimi olarak yansır.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { lineTotal } from './money';
import type { AllocationRow, KindInput, KindResult, PaymentRef } from './payment-kinds';
import { isQrOnly, qrOnlyRefused } from './pin';
import { lockPin, pinLockedUntil, tryPin } from './pin-guard';
import type { StaffCtx } from './pos-auth.service';
import { tmsg } from '../i18n/msg';

/** Ürünün bu şubedeki personel puanı; personel alamıyorsa null. */
export function effectivePoints(item: { staffAllowed: boolean; staffPoints: number | null }, branchPoints: number | null | undefined, branchStaffPoints: boolean): number | null {
  if (!item.staffAllowed) return null;
  const p = branchStaffPoints && branchPoints !== null && branchPoints !== undefined ? branchPoints : item.staffPoints;
  return p === null || p === undefined || p < 0 ? null : p;
}

export interface WalletLike {
  freeItemLimit?: number;
  freeItemUsed?: number;
  drinkItemId?: string | null;
  drinkDate?: Date | null;
  balance: number;
  dailyPoints: number;
  dailyUsed: number;
  dailyDate: Date | null;
}

/** Cüzdanın bugünkü durumu (`today`: YYYY-AA-GG, şubenin saat diliminde). */
export function walletToday(w: WalletLike | null, today: string) {
  if (!w) return { balance: 0, dailyPoints: 0, dailyUsed: 0, dailyLeft: 0, available: 0 };
  const used = w.dailyDate && w.dailyDate.toISOString().slice(0, 10) === today ? w.dailyUsed : 0;
  const dailyLeft = Math.max(0, w.dailyPoints - used);
  return { balance: w.balance, dailyPoints: w.dailyPoints, dailyUsed: used, dailyLeft, available: dailyLeft + Math.max(0, w.balance) };
}

/** Harcamanın bölünmesi: önce günlük puan, sonra biriken. */
export function splitSpend(w: WalletLike | null, today: string, need: number): { daily: number; balance: number; short: boolean; available: number } {
  const s = walletToday(w, today);
  const daily = Math.min(need, s.dailyLeft);
  const balance = need - daily;
  return { daily, balance, short: balance > Math.max(0, s.balance), available: s.available };
}

/** Puanlanan kalem satırı (QR isteği ve ödeme aynı hesabı kullanır). */
export interface StaffItem {
  lineId: string;
  menuItemId: string;
  name: string;
  categoryName: string | null;
  quantity: number;
  /** Bir adedin porsiyonu, binde (yalnız 1'den farklıysa). */
  portionMilli?: number;
  pointsEach: number;
  points: number;
  amount: number;
  /** Liste değeri (birim fiyat × adet, seçenekler hariç). */
  listValue: number;
}

/**
 * Kalemlerin puanını hesaplar ve uygunluğu denetler. `rows`: kalem, adet ve
 * puanla ödenecek tutar (kalemin net payı). Ek ücretli seçenek payı
 * `staffNoFreeExtras` açıkken puanla ödenmez → 422 STAFF_NOT_ALLOWED.
 */
export async function staffItems(tx: Tx, businessId: string, branchId: string, rows: { lineId: string; quantity?: number; amount: number }[]): Promise<StaffItem[]> {
  const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { branchStaffPoints: true, staffNoFreeExtras: true } });
  const lines = await tx.posTicketLine.findMany({ where: { id: { in: rows.map((r) => r.lineId) } } });
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const itemIds = [...new Set(lines.map((l) => l.menuItemId).filter((x): x is string => !!x))];
  const [items, prices] = await Promise.all([
    tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true, staffAllowed: true, staffPoints: true, menuCategory: { select: { name: true } } } }),
    tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds }, branchId }, select: { itemId: true, staffPoints: true } }),
  ]);
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const branchPts = new Map(prices.map((p) => [p.itemId, p.staffPoints]));
  const out: StaffItem[] = [];
  for (const r of rows) {
    const line = lineOf.get(r.lineId);
    if (!line) throw new BadRequestException({ statusCode: 400, code: 'POS_LINE_NOT_FOUND', message: 'Kalem bulunamadı.' });
    // Alt satır (seçenek) kendi başına puanlanmaz; ek ücretliyse ayar açıkken puanla ödenmez.
    if (line.parentLineId) {
      if (policy?.staffNoFreeExtras && r.amount > 0) throw extrasError(line.name);
      continue;
    }
    const item = line.menuItemId ? itemOf.get(line.menuItemId) : undefined;
    const pts = item ? effectivePoints(item, branchPts.get(item.id), !!policy?.branchStaffPoints) : null;
    if (!item || pts === null) {
      throw new UnprocessableEntityException({ statusCode: 422, code: 'STAFF_NOT_ALLOWED', message: tmsg('"{name}" personel puanıyla alınamaz.', { name: line.name }), lineId: line.id });
    }
    const qty = r.quantity ?? Number(line.quantity) - Number(line.paidQuantity);
    if (policy?.staffNoFreeExtras && r.amount > lineTotal(line.unitPrice, qty)) throw extrasError(line.name);
    const points = Math.ceil(qty * pts);
    out.push({ lineId: line.id, menuItemId: item.id, name: line.name, categoryName: item.menuCategory?.name ?? null, quantity: qty, ...(line.portionMilli ? { portionMilli: line.portionMilli } : {}), pointsEach: pts, points, amount: r.amount, listValue: lineTotal(line.unitPrice, qty) });
  }
  return out;
}

const extrasError = (name: string) =>
  new UnprocessableEntityException({ statusCode: 422, code: 'STAFF_NOT_ALLOWED', reason: 'EXTRAS', message: tmsg('"{name}" kalemindeki ek ücretli seçenekler personel puanıyla alınamaz (işletme ayarı).', { name }) });

/**
 * Personel PIN'i (personel alımı). 5 hatalı denemede PIN 15 dk kilitlenir.
 * Hata döndürülür, fırlatılmaz: ödeme işleminden önce, kendi işleminde
 * çağrılır (`payment-proof`) ki hatalı deneme sayısı kalsın.
 */
export async function staffByPin(tx: Tx, membershipId: string, pin: string, terminalId: string | null, now = Date.now()): Promise<{ membershipId: string; name: string } | Error> {
  const p = await lockPin(tx, membershipId);
  const m = await tx.membership.findUnique({ where: { id: membershipId }, select: { id: true, status: true, user: { select: { fullName: true } } } });
  if (!p || !m || m.status !== 'ACTIVE') return new ForbiddenException({ statusCode: 403, code: 'STAFF_PIN_INVALID', message: 'Personel bulunamadı ya da PIN tanımlı değil.' });
  if (isQrOnly(p)) return qrOnlyRefused();
  const until = pinLockedUntil(p, now);
  if (until) {
    return new HttpException({ statusCode: 423, code: 'POS_PIN_LOCKED', lockedUntil: until, message: tmsg('{fullName} için PIN kilitli: çok fazla hatalı deneme.', { fullName: m.user.fullName }) }, HttpStatus.LOCKED);
  }
  const tried = await tryPin(tx, p, pin, now, { terminalId, payment: true });
  if (!tried.ok) return new ForbiddenException({ statusCode: 403, code: 'STAFF_PIN_INVALID', attemptsLeft: tried.attemptsLeft, message: 'Personel PIN\'i hatalı.' });
  return { membershipId: m.id, name: m.user.fullName };
}

const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

const todayOf = async (tx: Tx, branchId: string, now = new Date()) => {
  const b = await tx.branch.findUnique({ where: { id: branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
  return dayIn(now, b?.timezone ?? b?.business.timezone ?? 'Europe/Istanbul');
};

/**
 * u-rapor-isletme: kişinin bir takvim ayında (YYYY-AA, verilen saat diliminde)
 * personel puanıyla aldığı tutar (kuruş): harcamalar eksi geri almalar. Geri
 * alma, geri aldığı harcamanın ayına sayılır.
 */
export async function staffMonthUsed(tx: Tx, businessId: string, membershipId: string, month: string, timeZone: string): Promise<number> {
  const rows = await tx.$queryRaw<{ used: number }[]>(Prisma.sql`
    SELECT COALESCE(SUM(CASE WHEN t.kind = 'SPEND' THEN t.amount ELSE -t.amount END), 0)::float8 AS used
    FROM pos_staff_point_txs t
    LEFT JOIN pos_staff_point_txs s ON t.kind = 'REVERSE' AND s.kind = 'SPEND' AND s.payment_id = t.payment_id
    WHERE t.business_id = ${businessId}::uuid AND t.membership_id = ${membershipId}::uuid AND t.kind IN ('SPEND', 'REVERSE')
      AND to_char((COALESCE(s.created_at, t.created_at) AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM') = ${month}`);
  return Math.max(0, Math.round(Number(rows[0]?.used ?? 0)));
}

/** Aylık limit durumu: kalan, kullanım yüzdesi ve uyarı düzeyi (%80 ve üstü yaklaşıyor, %100 doldu). */
export function monthlyLimitState(limit: number | null | undefined, used: number) {
  if (limit === null || limit === undefined) return { monthlyLimit: null, monthUsed: used, monthLeft: null, monthPct: null, monthLevel: 'NONE' as const };
  const left = Math.max(0, limit - used);
  const p = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 100;
  return { monthlyLimit: limit, monthUsed: used, monthLeft: left, monthPct: p, monthLevel: (used >= limit ? 'FULL' : p >= 80 ? 'NEAR' : 'OK') as 'FULL' | 'NEAR' | 'OK' };
}

const tzOfBranch = async (tx: Tx, branchId: string) => {
  const b = await tx.branch.findUnique({ where: { id: branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
  return b?.timezone ?? b?.business.timezone ?? 'Europe/Istanbul';
};

// Sınır ve tüketim işletme ile kişi başına tutulur.
export function freeItemsToday(w: WalletLike | null, today: string) {
  const limit = w?.freeItemLimit ?? 1;
  const used = w?.drinkDate?.toISOString().slice(0, 10) === today ? w.freeItemUsed ?? 1 : 0;
  const left = w?.drinkItemId ? Math.max(0, limit - used) : 0;
  return { freeItemLimit: limit, freeItemUsed: used, freeItemLeft: left, drinkUsed: !!w?.drinkItemId && !left };
}

type PointLine = Pick<StaffItem, 'menuItemId' | 'pointsEach' | 'quantity' | 'points'>;

/** Aynı ürün birkaç satıra bölünse de günlük haktan yalnız tam adetler düşer. */
export function freeItemPlan(w: WalletLike | null, today: string, items: PointLine[]) {
  const { freeItemLeft, freeItemUsed } = freeItemsToday(w, today);
  let left = freeItemLeft;
  const cuts = items.map((item) => {
    if (!left || item.menuItemId !== w?.drinkItemId || !(item.pointsEach > 0)) return 0;
    const count = Math.max(0, Math.min(left, Math.floor(item.quantity), Math.floor(item.points / item.pointsEach)));
    left -= count;
    return count * item.pointsEach;
  });
  const count = freeItemLeft - left;
  const saved = cuts.reduce((n, cut) => n + cut, 0);
  return { cuts, count, used: freeItemUsed + count, saved, required: items.reduce((n, item) => n + item.points, 0) - saved };
}

export function drinkPlan(w: WalletLike | null, today: string, items: PointLine[]) {
  const { cuts, saved, required } = freeItemPlan(w, today, items);
  return { index: cuts.findIndex((cut) => cut > 0), saved, required };
}

/** Personel puanıyla ödeme: puanı düşer, harcama hareketini yazar. */
export async function prepareStaffPointsPayment(i: KindInput): Promise<KindResult> {
  const { tx, ctx, ticket } = i;
  // Personel: PIN yolu ya da onaylanmış QR isteği.
  let staff: { membershipId: string; name: string };
  let purchase: Prisma.PosStaffPurchaseGetPayload<object> | null = null;
  if (i.dto.staffMembershipId) {
    if (!i.dto.staffPin) throw new BadRequestException({ statusCode: 400, code: 'STAFF_PIN_REQUIRED', message: 'Personelin PIN\'ini girin.' });
    // PIN bu işlemden önce denendi (`payment-proof`); denenmediyse adisyon o sırada değişmiştir.
    if (i.proof?.staff?.membershipId !== i.dto.staffMembershipId) throw new ConflictException('İşlem aynı anda iki kez gönderildi; yeniden deneyin.');
    staff = i.proof.staff;
  } else {
    await tx.$queryRawUnsafe("SELECT id FROM pos_staff_purchases WHERE account_id=$1::uuid AND ticket_id=$2::uuid AND id=$3::uuid AND status='CONFIRMED' FOR UPDATE", ctx.accountId, ticket.id, i.dto.clientOpId);
    purchase = await tx.posStaffPurchase.findFirst({ where: { id: i.dto.clientOpId, ticketId: ticket.id, status: 'CONFIRMED', paymentId: null, expiresAt: { gt: new Date() } }, orderBy: { decidedAt: 'desc' } });
    if (!purchase || !purchase.membershipId) {
      throw new BadRequestException({ statusCode: 400, code: 'STAFF_REQUIRED', message: 'Puanla alacak personel seçilmedi: personel PIN\'i girin ya da QR\'ı telefondan onaylatın.' });
    }
    staff = { membershipId: purchase.membershipId, name: purchase.staffName ?? '' };
  }
  const items = await staffItems(tx, ticket.businessId, ticket.branchId, i.allocation.map((a) => ({ lineId: a.lineId, quantity: a.quantity, amount: a.amount })));
  if (!items.length) throw new BadRequestException({ statusCode: 400, code: 'STAFF_NOT_ALLOWED', message: 'Puanla ödenecek ürün seçin.' });
  const gross = items.reduce((a, x) => a + x.points, 0);
  if (purchase) {
    const asked = (purchase.items as unknown as { lineId: string; quantity: number }[]) ?? [];
    const same = asked.length === items.length && asked.every((a) => items.some((x) => x.lineId === a.lineId && Math.abs(x.quantity - a.quantity) < 0.0005));
    if (!same || purchase.points !== gross || purchase.amount !== i.amount) {
      throw new BadRequestException({ statusCode: 400, code: 'STAFF_PURCHASE_MISMATCH', message: 'Ödenen kalemler personelin onayladığı istekle aynı değil. Yeni QR isteği oluşturun.' });
    }
  }
  await tx.$queryRawUnsafe('SELECT id FROM pos_staff_points WHERE account_id=$1::uuid AND business_id=$2::uuid AND membership_id=$3::uuid FOR UPDATE', ctx.accountId, ticket.businessId, staff.membershipId);
  const wallet = await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: ticket.businessId, membershipId: staff.membershipId } } });
  const today = await todayOf(tx, ticket.branchId);
  const { cuts, count, used, saved, required: need } = freeItemPlan(wallet, today, items);
  items.forEach((item, i) => { item.points -= cuts[i]; });
  if (purchase && purchase.approvedPoints !== null && purchase.approvedPoints !== need) {
    throw new UnprocessableEntityException('Günlük hak değişti. Yeni QR ile onay alın.');
  }
  const split = splitSpend(wallet, today, need);
  if (split.short || (!wallet && need > 0)) {
    throw new UnprocessableEntityException({ statusCode: 422, code: 'STAFF_POINTS_SHORT', message: tmsg('Yetersiz puan: gerekli {need}, mevcut {available}.', { need, available: split.available }), required: need, available: split.available, staffName: staff.name });
  }
  // u-rapor-isletme: kişi başı aylık limit sunucuda zorlanır.
  if (wallet && wallet.monthlyLimit !== null && wallet.monthlyLimit !== undefined && i.amount > 0) {
    const used = await staffMonthUsed(tx, ticket.businessId, staff.membershipId, today.slice(0, 7), await tzOfBranch(tx, ticket.branchId));
    if (used + i.amount > wallet.monthlyLimit) {
      const left = Math.max(0, wallet.monthlyLimit - used);
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: 'STAFF_MONTHLY_LIMIT',
        message: tmsg('{name} bu ayki personel indirimi limitini aşıyor: limit {monthlyLimit}, kullanılan {used}, kalan {left}.', { name: staff.name || 'Personel', monthlyLimit: tl(wallet.monthlyLimit), used: tl(used), left: tl(left) }),
        limit: wallet.monthlyLimit,
        used,
        left,
        staffName: staff.name,
      });
    }
  }
  if (wallet) {
    const s = walletToday(wallet, today);
    await tx.posStaffPoints.update({ where: { id: wallet.id }, data: { ...(saved ? { drinkDate: new Date(today), freeItemUsed: used } : {}), balance: { decrement: split.balance }, dailyUsed: s.dailyUsed + split.daily, dailyDate: new Date(`${today}T00:00:00.000Z`) } });
  }
  await tx.posStaffPointTx.create({
    data: {
      accountId: ctx.accountId,
      businessId: ticket.businessId,
      branchId: ticket.branchId,
      membershipId: staff.membershipId,
      staffName: staff.name,
      kind: 'SPEND',
      drinkItemId: saved ? wallet?.drinkItemId : null,
      freeItemCount: count,
      points: -split.balance,
      dailyPoints: split.daily,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      paymentId: i.paymentId,
      items: items as unknown as Prisma.InputJsonValue,
      amount: i.amount,
      byName: ctx.staffName,
    },
  });
  if (purchase) await tx.posStaffPurchase.update({ where: { id: purchase.id }, data: { paymentId: i.paymentId } });
  const pointsOf = new Map(items.map((x) => [x.lineId, x]));
  const allocation: AllocationRow[] = i.allocation.map((a) => ({ ...a, points: pointsOf.get(a.lineId)?.points ?? 0, quantity: pointsOf.get(a.lineId)?.quantity ?? a.quantity }));
  return {
    data: { staffMembershipId: staff.membershipId, staffName: staff.name, allocation: allocation as unknown as Prisma.InputJsonValue },
    payload: { staffMembershipId: staff.membershipId, staffName: staff.name, points: need, dailyPoints: split.daily, balancePoints: split.balance, via: purchase ? 'QR' : 'PIN', purchaseId: purchase?.id ?? null },
  };
}

/** Ödeme silinince puanı geri verir (günlük puan yalnız aynı gün içinde geri döner). */
export async function reverseStaffPointsPayment(tx: Tx, ctx: Pick<StaffCtx, 'accountId' | 'businessId' | 'staffName' | 'membershipId'>, p: PaymentRef, amount: number, why: string): Promise<void> {
  const spend = await tx.posStaffPointTx.findFirst({ where: { paymentId: p.id, kind: 'SPEND' } });
  if (!spend || spend.reversedAt || amount <= 0) return;
  await tx.$queryRawUnsafe('SELECT id FROM pos_staff_points WHERE account_id=$1::uuid AND business_id=$2::uuid AND membership_id=$3::uuid FOR UPDATE', ctx.accountId, spend.businessId, spend.membershipId);
  const full = amount >= p.amount;
  const ratio = full ? 1 : amount / Math.max(1, p.amount);
  const fromBalance = Math.round(-spend.points * ratio);
  const fromDaily = Math.round(spend.dailyPoints * ratio);
  const wallet = await tx.posStaffPoints.findUnique({ where: { businessId_membershipId: { businessId: spend.businessId, membershipId: spend.membershipId } } });
  const day = spend.branchId ? await todayOf(tx, spend.branchId, spend.createdAt) : null;
  const today = spend.branchId ? await todayOf(tx, spend.branchId) : null;
  const sameDay = !!day && day === today && wallet?.dailyDate?.toISOString().slice(0, 10) === today;
  if (wallet) {
    const restored = sameDay && full && spend.drinkItemId && wallet.drinkDate?.toISOString().slice(0, 10) === today
      ? Math.max(0, wallet.freeItemUsed - spend.freeItemCount) : null;
    await tx.posStaffPoints.update({
      where: { id: wallet.id },
      data: { ...(restored !== null ? { freeItemUsed: restored, drinkDate: restored ? wallet.drinkDate : null } : {}), balance: { increment: fromBalance }, ...(sameDay ? { dailyUsed: Math.max(0, wallet.dailyUsed - fromDaily) } : {}) },
    });
  }
  if (full) await tx.posStaffPointTx.update({ where: { id: spend.id }, data: { reversedAt: new Date() } });
  await tx.posStaffPointTx.create({
    data: {
      accountId: ctx.accountId,
      businessId: spend.businessId,
      branchId: spend.branchId,
      membershipId: spend.membershipId,
      staffName: spend.staffName,
      kind: 'REVERSE',
      points: fromBalance,
      dailyPoints: sameDay ? fromDaily : 0,
      ticketId: spend.ticketId,
      ticketNumber: spend.ticketNumber,
      paymentId: p.id,
      amount: full ? spend.amount : Math.round(spend.amount * ratio),
      note: why.slice(0, 200),
      byName: ctx.staffName,
    },
  });
  // QR isteği tükendi: aynı istek yeniden ödemeye bağlanmasın.
  await tx.posStaffPurchase.updateMany({ where: { paymentId: p.id }, data: { status: 'CANCELLED' } });
}
