/**
 * Gider ve kasa: servislerin ortak veri yardımcıları (yetki, şube, iş günü,
 * kasa verisi, elle ciro, hazır kayıtlar).
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { addDays, recordedClock, recordedDayShift, zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { effectiveAccountState } from '../billing/account-state';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import { currencyCode, CurrencyInfo, MixedCurrencyException, resolve } from '../sales/currency';
import { parseDay } from '../workforce/dates';
import {
  dayOf,
  DEFAULT_CATEGORIES,
  DEFAULT_PAYMENT_LINES,
  eachDay,
  LineDef,
  LineKind,
  ManualDay,
  MAX_RANGE_DAYS,
  plusDays,
  ResolvedRevenue,
  resolveRevenue,
  TillDay,
} from './finance';
import { tmsg } from '../i18n/msg';

export const FINANCE_PERMISSIONS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE'] as const;
export type FinancePermission = (typeof FINANCE_PERMISSIONS)[number];

/** İzinlerden en az biri gerekir. Modül kapalıysa 403 MODULE_DISABLED. */
export function requireAny(access: Access, perms: readonly PermissionKey[]) {
  if (perms.some((p) => access.has(p))) return;
  if (perms.some((p) => access.blockedByModule(p))) throw moduleDisabled('FINANCE');
  throw new ForbiddenException('Bu işlem için yetkiniz yok.');
}

export interface FinBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  tz: string;
  /** İş günü kayması (dakika): gece yarısını geçen şubede gün, kapanışa kadar sürer. */
  shift: number;
  archived: boolean;
  /** İşletmenin bugünkü birimi; gider, kapanış ve elle ciro kendi birimini saklamaz. */
  currency: string;
}

const BRANCH_SELECT = {
  id: true,
  name: true,
  businessId: true,
  timezone: true,
  dayCutoffHour: true,
  archivedAt: true,
  business: { select: { name: true, timezone: true, archivedAt: true, currency: true } },
  salesTarget: { select: { openHour: true, closeHour: true } },
} satisfies Prisma.BranchSelect;

type BranchRow = Prisma.BranchGetPayload<{ select: typeof BRANCH_SELECT }>;

const toFinBranch = (b: BranchRow): FinBranch => ({
  id: b.id,
  name: b.name,
  businessId: b.businessId,
  businessName: b.business.name,
  tz: b.timezone ?? b.business.timezone,
  shift: recordedDayShift(b.dayCutoffHour, b.salesTarget),
  archived: !!(b.archivedAt || b.business.archivedAt),
  currency: currencyCode(b.business.currency),
});

/** Şubenin kapsam denetimi yapılmamış hali: yalnız kimliği oturumdan gelen şube için. */
export async function finBranch(tx: Tx, branchId: string): Promise<FinBranch> {
  const row = await tx.branch.findUnique({ where: { id: branchId }, select: BRANCH_SELECT });
  if (!row) throw new NotFoundException('Şube bulunamadı.');
  return toFinBranch(row);
}

/** Şubeyi getirir ve izinlerden biriyle kapsandığını denetler. */
export async function coveredBranch(tx: Tx, access: Access, branchId: string, perms: readonly PermissionKey[], opts: { active?: boolean } = {}): Promise<FinBranch> {
  const b = await finBranch(tx, branchId);
  if (!perms.some((p) => access.coversBranch(p, b))) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
  if (opts.active && b.archived) throw new BadRequestException('Arşivlenmiş şubeye kayıt girilemez.');
  return b;
}

/**
 * İzinlerden biriyle görülebilen şubeler (isteğe bağlı işletme / şube süzgeci).
 * Süzgeçteki şube kapsam dışındaysa 403.
 */
export async function visibleBranches(
  tx: Tx,
  access: Access,
  perms: readonly PermissionKey[],
  filter: { businessId?: string; branchId?: string; includeArchived?: boolean } = {},
): Promise<FinBranch[]> {
  const rows = await tx.branch.findMany({
    where: {
      ...(filter.branchId ? { id: filter.branchId } : {}),
      ...(filter.businessId ? { businessId: filter.businessId } : {}),
    },
    select: BRANCH_SELECT,
    orderBy: [{ business: { createdAt: 'asc' } }, { createdAt: 'asc' }],
  });
  const all = rows.map(toFinBranch);
  const covered = all.filter((b) => perms.some((p) => access.coversBranch(p, b)));
  if (filter.branchId) {
    if (!all.length) throw new NotFoundException('Şube bulunamadı.');
    if (!covered.length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
    return covered;
  }
  return filter.includeArchived ? covered : covered.filter((b) => !b.archived);
}

/** Hesabın bütün etkin şubeleri (zamanlanmış işler için; yetki süzgeci yok). */
export async function allBranches(tx: Tx): Promise<FinBranch[]> {
  const rows = await tx.branch.findMany({ where: { archivedAt: null, business: { archivedAt: null } }, select: BRANCH_SELECT, orderBy: { createdAt: 'asc' } });
  return rows.map(toFinBranch);
}

/** Zamanlanmış işler: hesap çalışır durumda (deneme ya da etkin) ve modül açık mı? */
export async function financeRuns(tx: Tx, accountId: string, now: Date): Promise<boolean> {
  const account = await tx.account.findUnique({ where: { id: accountId } });
  if (!account) return false;
  const state = effectiveAccountState(account, now);
  if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') return false;
  return isModuleEnabled(tx, 'FINANCE');
}

/** İşletme ayarı (kategori, ödeme kalemi) için işletmenin tamamını kapsama. */
export async function coveredBusiness(tx: Tx, access: Access, businessId: string, perm: PermissionKey) {
  const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } });
  if (!b) throw new NotFoundException('İşletme bulunamadı.');
  if (!access.coversBusiness(perm, businessId)) throw new ForbiddenException('Bu ayar işletmenin tamamını kapsayan yetki ister.');
  return b;
}

/** İşletmenin listesini görebilir mi: işletmenin en az bir şubesini kapsıyorsa evet. */
export async function assertSeesBusiness(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]) {
  const branches = await visibleBranches(tx, access, perms, { businessId, includeArchived: true });
  if (!branches.length) {
    const exists = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!exists) throw new NotFoundException('İşletme bulunamadı.');
    throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }
}

export async function actorName(tx: Tx, access: Access): Promise<string> {
  const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
  return me?.user.fullName ?? '';
}

export const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

// Çağıranların verdiği etiketler; tam ileti sözlükte birebir aranır.
const INVALID_DAY: Record<string, string> = {
  Tarih: tmsg('Tarih geçersiz.'),
  'Alış tarihi': tmsg('Alış tarihi geçersiz.'),
  'Belge tarihi': tmsg('Belge tarihi geçersiz.'),
  'Bitiş tarihi': tmsg('Bitiş tarihi geçersiz.'),
  'Başlangıç tarihi': tmsg('Başlangıç tarihi geçersiz.'),
  'Çıkış tarihi': tmsg('Çıkış tarihi geçersiz.'),
  'İade tarihi': tmsg('İade tarihi geçersiz.'),
  'Ödeme tarihi': tmsg('Ödeme tarihi geçersiz.'),
  'Vade tarihi': tmsg('Vade tarihi geçersiz.'),
  'Zimmet tarihi': tmsg('Zimmet tarihi geçersiz.'),
};

export function mustDay(value: string, label = 'Tarih'): string {
  if (!parseDay(value)) throw new BadRequestException(INVALID_DAY[label] ?? tmsg('{label} geçersiz.', { label }));
  return value;
}

/** Şubenin şu anki iş günü ve o günün bittiği an. */
export function businessToday(b: FinBranch, now: Date): string {
  return recordedClock(now, b.tz, b.shift).day;
}

/**
 * Şubelerin süren iş günlerinin en ilerisi. Arşivdeki şube günü belirlemez;
 * kapsamda yalnız arşiv varsa belirler (genel bakış ve asistanla aynı kural).
 */
export function latestToday(branches: FinBranch[], now: Date): string {
  const live = branches.filter((b) => !b.archived);
  const days = (live.length ? live : branches).map((b) => businessToday(b, now)).sort();
  return days.at(-1) ?? dayOf(now);
}

export const dayStart = (b: FinBranch, day: string) => zonedInstant(day, b.shift, b.tz);
export const dayEnd = (b: FinBranch, day: string) => zonedInstant(addDays(day, 1), b.shift, b.tz);

/** Liste aralığı: verilmezse son `defaultDays` gün (bugün dahil, hesabın saatine göre UTC günü). */
export function resolveRange(from: string | undefined, to: string | undefined, today: string, defaultDays: number, maxDays = MAX_RANGE_DAYS): { from: string; to: string } {
  const t = to ? mustDay(to, 'Bitiş tarihi') : from ? plusDays(mustDay(from, 'Başlangıç tarihi'), defaultDays - 1) : today;
  const f = from ? mustDay(from, 'Başlangıç tarihi') : plusDays(t, -(defaultDays - 1));
  if (t < f) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
  if (eachDayCount(f, t) > maxDays) throw new BadRequestException(tmsg('Tarih aralığı en fazla {days} gün olabilir.', { days: maxDays }));
  return { from: f, to: t };
}

const eachDayCount = (from: string, to: string) => Math.round((dbDate(to).getTime() - dbDate(from).getTime()) / 86_400_000) + 1;

// ---------------------------------------------------------------------------
// Hazır kayıtlar
// ---------------------------------------------------------------------------

/** Salt okunur görüntüleme isteği mi (platform desteği)? Öyleyse okuma uçları hiçbir şey yazmaz. */
export const readOnlyRequest = () => !!currentRequestMeta().readOnly;

/** İşletmenin hazır kategorileri yoksa ekler (tekrar çalışsa da çoğaltmaz). */
export async function ensureCategories(tx: Tx, accountId: string, businessId: string) {
  if (readOnlyRequest()) return;
  const count = await tx.expenseCategory.count({ where: { businessId } });
  if (count) return;
  await tx.expenseCategory.createMany({
    data: DEFAULT_CATEGORIES.map((c, i) => ({ accountId, businessId, name: c.name, systemKey: c.key, sortOrder: i })),
    skipDuplicates: true,
  });
}

export async function ensurePaymentLines(tx: Tx, accountId: string, businessId: string) {
  if (readOnlyRequest()) return;
  const count = await tx.closingPaymentLine.count({ where: { businessId } });
  if (count) return;
  await tx.closingPaymentLine.createMany({
    data: DEFAULT_PAYMENT_LINES.map((l, i) => ({ accountId, businessId, name: l.name, kind: l.kind, systemKey: l.key, sortOrder: i })),
    skipDuplicates: true,
  });
}

export interface LineRow extends LineDef {
  name: string;
  archived: boolean;
}

/** İşletmenin ödeme kalemleri (sıralı). */
export async function paymentLines(tx: Tx, accountId: string, businessId: string, opts: { includeArchived?: boolean } = {}): Promise<LineRow[]> {
  await ensurePaymentLines(tx, accountId, businessId);
  const rows = await tx.closingPaymentLine.findMany({
    where: { businessId, ...(opts.includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((l) => ({ id: l.id, name: l.name, kind: l.kind as LineKind, labelMatch: l.labelMatch, sortOrder: l.sortOrder, archived: !!l.archivedAt }));
}

// ---------------------------------------------------------------------------
// Kasa verisi ve elle ciro
// ---------------------------------------------------------------------------

export const dayKey = (branchId: string, day: string) => `${branchId}|${day}`;

/**
 * Şubelerin [from, to] iş günlerindeki kasa verisi: ciro (ciro dışı tutar
 * düşülmüş), alınan para, fiş sayısı ve ödemeler. Gün, satışın kayıtlı iş
 * günüdür (satış raporlarıyla aynı). İptal fişler sayılmaz, iade düşülür.
 */
export async function tillDays(tx: Tx, branches: FinBranch[], from: string, to: string): Promise<Map<string, TillDay>> {
  const out = new Map<string, TillDay>();
  if (!branches.length) return out;
  const ids = branches.map((b) => b.id);
  const day = Prisma.sql`to_char(s.business_date, 'YYYY-MM-DD')`;
  const where = Prisma.sql`s.status = 'COMPLETED' AND s.branch_id = ANY(${ids}::uuid[]) AND s.business_date BETWEEN ${from}::date AND ${to}::date`;
  const totals = await tx.$queryRaw<{ branch_id: string; day: string; net: number; received: number; receipts: number; currencies: string[] }[]>(Prisma.sql`
    SELECT s.branch_id::text AS branch_id, ${day} AS day, array_agg(DISTINCT upper(trim(s.currency))) AS currencies,
      COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total)), 0)::float8 AS net,
      COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -s.total ELSE s.total END), 0)::float8 AS received,
      COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
    FROM sales s
    WHERE ${where}
    GROUP BY 1, 2`);
  for (const r of totals) out.set(dayKey(r.branch_id, r.day), { net: Math.round(Number(r.net)), received: Math.round(Number(r.received)), receipts: Number(r.receipts), payments: [], currencies: r.currencies });
  const pays = await tx.$queryRaw<{ branch_id: string; day: string; method: string; label: string | null; amount: number }[]>(Prisma.sql`
    SELECT s.branch_id::text AS branch_id, ${day} AS day,
      COALESCE(p.method::text, 'UNKNOWN') AS method, p.label AS label,
      COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -COALESCE(p.amount, s.total) ELSE COALESCE(p.amount, s.total) END), 0)::float8 AS amount
    FROM sales s LEFT JOIN sale_payments p ON p.sale_id = s.id
    WHERE ${where}
    GROUP BY 1, 2, 3, 4`);
  for (const r of pays) {
    const d = out.get(dayKey(r.branch_id, r.day));
    if (d) d.payments.push({ method: r.method, label: r.label, amount: Math.round(Number(r.amount)) });
  }
  return out;
}

/**
 * Kapsamın birimleri: her işletmede dönemin satışlarının birimi, satış yoksa ayarı. Gider ve kapanış
 * birimini saklamadığı için satışla aynı birimde sayılır. Satışı olmayan arşiv şubesi kapsamı karıştırmaz.
 */
export function scopeMoney(branches: FinBranch[], till: ReadonlyMap<string, TillDay>): CurrencyInfo {
  const sold = new Map<string, string[]>();
  for (const [key, d] of till) sold.set(key.split('|')[0], [...(sold.get(key.split('|')[0]) ?? []), ...(d.currencies ?? [])]);
  const codes = [...new Set(branches.map((b) => b.businessId))].flatMap((id) => {
    const own = branches.filter((b) => b.businessId === id);
    const found = own.flatMap((b) => sold.get(b.id) ?? []);
    return found.length ? found : own.filter((b) => !b.archived).map((b) => b.currency);
  });
  return resolve(codes, branches.map((b) => b.currency));
}

/** `scopeMoney` gibi; iki birim varsa 409 `MIXED_CURRENCY`. */
export function oneMoney(branches: FinBranch[], till: ReadonlyMap<string, TillDay>): CurrencyInfo {
  const info = scopeMoney(branches, till);
  if (info.currencies.length > 1) throw new MixedCurrencyException(info.currencies);
  return info;
}

/** Aynı gün iki birimle satış varsa sistem tutarı karşılaştırılamaz. */
export const mixedDay = (till: TillDay | undefined) => (till?.currencies?.length ?? 0) > 1;

export interface ManualRow extends ManualDay {
  id: string;
  origin: 'MANUAL' | 'CLOSING';
  note: string | null;
  enteredByName: string;
  updatedAt: Date;
  lines: { lineId: string; name: string; kind: LineKind; amount: number }[];
}

export function manualLines(json: unknown): ManualRow['lines'] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((l): l is { lineId: string; name: string; kind: LineKind; amount: number } => !!l && typeof l === 'object' && typeof (l as { lineId?: unknown }).lineId === 'string')
    .map((l) => ({ lineId: l.lineId, name: String(l.name ?? ''), kind: l.kind, amount: Number(l.amount) || 0 }));
}

/** Şubelerin [from, to] günlerindeki elle girilmiş ciroları. */
export async function manualDays(tx: Tx, branchIds: string[], from: string, to: string): Promise<Map<string, ManualRow>> {
  const out = new Map<string, ManualRow>();
  if (!branchIds.length) return out;
  const rows = await tx.manualRevenue.findMany({ where: { branchId: { in: branchIds }, businessDate: { gte: dbDate(from), lte: dbDate(to) } } });
  for (const r of rows) {
    out.set(dayKey(r.branchId, dayOf(r.businessDate)), {
      id: r.id,
      origin: r.origin,
      total: r.total,
      note: r.note,
      enteredByName: r.enteredByName,
      updatedAt: r.updatedAt,
      lines: manualLines(r.lines),
    });
  }
  return out;
}

export interface RevenueLookup {
  till: Map<string, TillDay>;
  manual: Map<string, ManualRow>;
  of(branchId: string, day: string): ResolvedRevenue;
}

/**
 * Şube-gün ciroları: kasa verisi varsa o, yoksa elle giriş. `useTill`:
 * satış ve kasa modülü açık mı (kapalıyken kasa verisi hiç okunmaz).
 */
export async function revenueDays(tx: Tx, branches: FinBranch[], from: string, to: string, useTill: boolean): Promise<RevenueLookup> {
  const [till, manual] = await Promise.all([
    useTill ? tillDays(tx, branches, from, to) : Promise.resolve(new Map<string, TillDay>()),
    manualDays(tx, branches.map((b) => b.id), from, to),
  ]);
  return { till, manual, of: (branchId, day) => resolveRevenue(till.get(dayKey(branchId, day)), manual.get(dayKey(branchId, day))) };
}

/** Şubelerin [from, to] günlerindeki giderleri: şube-gün → { toplam, kasadan }. */
export async function expenseDays(tx: Tx, branchIds: string[], from: string, to: string): Promise<Map<string, { total: number; cashRegister: number; count: number }>> {
  const out = new Map<string, { total: number; cashRegister: number; count: number }>();
  if (!branchIds.length) return out;
  const rows = await tx.expense.groupBy({
    by: ['branchId', 'businessDate', 'paymentMethod'],
    where: { branchId: { in: branchIds }, deletedAt: null, businessDate: { gte: dbDate(from), lte: dbDate(to) } },
    _sum: { amount: true },
    _count: { _all: true },
  });
  for (const r of rows) {
    const k = dayKey(r.branchId, dayOf(r.businessDate));
    const cur = out.get(k) ?? { total: 0, cashRegister: 0, count: 0 };
    cur.total += r._sum.amount ?? 0;
    cur.count += r._count._all;
    if (r.paymentMethod === 'CASH_REGISTER') cur.cashRegister += r._sum.amount ?? 0;
    out.set(k, cur);
  }
  return out;
}

/** O gün onaylı bir kasa kapanışı varsa kasadan ödenen gider değiştirilemez. */
export async function assertCashDayOpen(tx: Tx, branchId: string, day: string) {
  const c = await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId, businessDate: dbDate(day) } }, select: { status: true } });
  if (c?.status === 'APPROVED') {
    throw new ConflictException('Bu günün kasa kapanışı onaylandı: kasadan ödenen gider eklenemez ya da değiştirilemez. Önce kapanışı yeniden açın.');
  }
}

export { eachDay };
