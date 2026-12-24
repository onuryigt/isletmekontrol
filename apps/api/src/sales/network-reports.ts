/**
 * Personel ve şube ağı raporları (rapor3). Derin satış raporlarının kabuğunu
 * kullanır ({ columns, rows, totals, cards, sections, notes }); böylece aynı
 * sayfa, süzgeç, Excel ve yazdırma düzeniyle açılır.
 *
 *  - staff-hours: personel-saat başı satış. Giriş-çıkış kayıtlarından aktif
 *    çalışma (mola düşülmüş) ile ciro; personel ya da şube kırılımı.
 *  - unusual-treats: personel-gün başına ikram, ortalamanın belirgin üstündeyse
 *    nedeniyle birlikte listelenir. Eşik ayarlanır (kat ve en az tutar).
 *  - branch-sell-counts: şube × ürün adet (ya da ciro) matrisi.
 *  - staff-demographics: yaş bandı, cinsiyet, medeni durum, eğitim, kıdem, rol dağılımı. Yalnız
 *    toplu sayılar; 3'ten az kişili gruplar gizlenir.
 *  - royalty: şube cirosu × şubenin royalty oranı.
 *  - branch-count-diff, branch-vat, branch-invoices: sayım farkı, KDV ve fatura
 *    şubeler yan yana (branch-side-reports.ts).
 *
 * Şube ağı raporları (şube sütunlu raporlar, royalty) tek işletmeli hesapta
 * kapalıdır. Tutarlar kuruştur.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { BusinessModel } from '../accounts/business-model';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { dayStartIn } from '../reports/period';
import { workingHoursOf } from '../workforce/working-hours';
import type { EDUCATION_LEVELS, MARITAL_STATUSES } from '../personnel/profile-fields';
import type { DepthQueryDto, NetworkReport } from './dto';
import type { DayRange, SalesScope, ScopeBranch } from './sales-reports.service';
import type { SalesThresholds } from './sales-report-settings';
import { trMatch } from '../db/tr-search';
import { TREATED, TREATED_QTY, TREATED_VALUE } from './treat-sql';
import { saleDays } from './day-sql';
import { branchCountDiff, branchInvoices, branchVat, type SideCtx, type SideReport } from './branch-side-reports';
import { BUNDLE_EXTRA, BUNDLE_EXTRA_SUM, ITEM_UNITS } from './item-units';

type Sql = Prisma.Sql;
const sql = Prisma.sql;

type ColKind = 'text' | 'money' | 'number' | 'percent' | 'minutes' | 'bool' | 'rowkind';
interface Col {
  key: string;
  label: string;
  kind: ColKind;
}
type Row = Record<string, unknown>;
interface Card {
  key: string;
  label: string;
  value: number | string | null;
  kind: ColKind;
  hint?: string;
}
export interface NetworkResult {
  columns: Col[];
  rows: Row[];
  totals?: Row | null;
  cards?: Card[];
  sections?: { title: string; columns: Col[]; rows: Row[] }[];
  chart?: { labels: string[]; series: { name: string; values: number[] }[]; kind: ColKind };
  notes?: string[];
  range?: DayRange;
}

export interface NetworkCtx {
  tx: Tx;
  access: Access;
  scope: SalesScope;
  /** Bölge, format ya da çıkarma süzgecinin kapsamdan düşürdüğü şubeler. */
  dropped?: ScopeBranch[];
  q: DepthQueryDto;
  model: BusinessModel;
  /** Rapor aralığı (en fazla `maxDays` gün). Para birimini de denetler; `money: false` denetlemez. */
  range(maxDays?: number, money?: boolean): Promise<DayRange>;
  /** Önceki dönem raporla aynı para biriminde mi (değilse yan yana konmaz). */
  comparable(previous: DayRange): Promise<boolean>;
  /** Yazılardaki tutar birimi; `range` beklendikten sonra okunur. */
  readonly unit: string;
  /** u-rapor-satis: hesabın eşikleri (olağandışı ikram varsayılanı, personel-saat alt eşiği). */
  thresholds?: SalesThresholds;
  /** Dosyada yazılacak en çok satır; verilmezse ekranın sınırı. */
  maxRows?: number;
}

/** Olağandışı ikram eşiği: süzgeçte verilen, yoksa hesabın ayarı, o da yoksa 2 kat ve 50 TL. */
export function treatLimits(q: Pick<DepthQueryDto, 'factor' | 'minTreat'>, t?: Pick<SalesThresholds, 'treatFactorBp' | 'treatMin'>): { factor: number; minTreat: number } {
  const factor = q.factor ?? (t?.treatFactorBp != null ? t.treatFactorBp / 10_000 : 2);
  const minTreat = q.minTreat !== undefined ? Math.round(q.minTreat * 100) : (t?.treatMin ?? 5_000);
  return { factor, minTreat };
}

const GROUPS = { staff: 'Personel', network: 'Şube ağı' };

/** Şubeli işletme ister: tek işletmeli hesapta gizlenir ve açılmaz. */
export const BRANCH_ONLY: ReadonlySet<string> = new Set(['branch-sell-counts', 'royalty', 'branch-count-diff', 'branch-vat', 'branch-invoices']);

/** Satışları görmenin yanında başka izin de isteyen raporlar: yalnız o iznin kapsadığı şubeler sayılır. */
export const EXTRA_PERMISSION: Readonly<Record<string, 'REPORT_VIEW' | 'PERSONNEL_VIEW' | 'STOCK_VIEW' | 'FINANCE_VIEW' | undefined>> = {
  'staff-hours': 'REPORT_VIEW',
  'staff-demographics': 'PERSONNEL_VIEW',
  'branch-count-diff': 'STOCK_VIEW',
  'branch-invoices': 'FINANCE_VIEW',
};

export const NETWORK_CATALOG: { slug: NetworkReport; title: string; group: string; description: string; filters: string[] }[] = [
  { slug: 'staff-hours', title: 'Personel-saat başı satış', group: GROUPS.staff, description: 'Giriş-çıkış kayıtlarındaki aktif çalışma saati ile ciro: kişi başına ya da şube başına saatlik satış ve fiş.', filters: ['range', 'groupBy'] },
  { slug: 'unusual-treats', title: 'Olağandışı ikram', group: GROUPS.staff, description: 'Personel-gün başına ikram, ortalamanın belirgin üstündeyse nedeniyle listelenir. Eşiği siz belirlersiniz.', filters: ['range', 'factor', 'minTreat'] },
  { slug: 'staff-demographics', title: 'Personel demografisi', group: GROUPS.staff, description: 'Yaş bandı, cinsiyet, medeni durum, eğitim, kıdem ve rol dağılımı. Yalnız toplu sayılar; küçük gruplar gizlenir.', filters: [] },
  { slug: 'branch-sell-counts', title: 'Şube satış adetleri', group: GROUPS.network, description: 'Ürünler satırda, şubeler sütunda: hangi şube hangi üründen kaç adet sattı.', filters: ['range', 'measure', 'bundle', 'category', 'q'] },
  { slug: 'royalty', title: 'Royalty', group: GROUPS.network, description: 'Şube cirosu × şubenin royalty oranı: genel merkeze düşen pay. Oranları rapordan düzenleyebilirsiniz.', filters: ['range'] },
  { slug: 'branch-count-diff', title: 'Şubelere göre sayım farkı', group: GROUPS.network, description: 'Ürünler satırda, şubeler sütunda: onaylı stok sayımlarının eksik ve fazlası.', filters: ['range', 'countMeasure', 'q'] },
  { slug: 'branch-vat', title: 'Şubelere göre KDV', group: GROUPS.network, description: 'KDV oranları satırda, şubeler sütunda: satış KDV\'si ve matrahı.', filters: ['range'] },
  { slug: 'branch-invoices', title: 'Şubelere göre fatura', group: GROUPS.network, description: 'Cariler satırda, şubeler sütunda: ön muhasebedeki onaylı alış ya da satış faturaları.', filters: ['range', 'side', 'q'] },
];

const c = (key: string, label: string, kind: ColKind = 'text'): Col => ({ key, label, kind });

/** Tarihsiz royalty kaydının geçerlilik günü: bütün dönemler. */
export const ALL_TIME = '2000-01-01';

/**
 * Bir gün için geçerli royalty oranı (onbinde bir): o güne kadarki en son
 * kayıt. `history` güne göre artan sırada; kayıt yoksa `undefined`.
 */
export function rateOnDay(history: { validFrom: string; rateBp: number }[], day: string): number | undefined {
  let out: number | undefined;
  for (const h of history) {
    if (h.validFrom <= day) out = h.rateBp;
    else break;
  }
  return out;
}
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const qty = (v: unknown) => Math.round(num(v) * 1000) / 1000;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const tl = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DAY_MS = 86_400_000;

const FROM = sql`FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id`;
const DONE = sql`s.status = 'COMPLETED'`;
const SALE = sql`s.status = 'COMPLETED' AND s.type = 'SALE'`;
const REVENUE = sql`(s.total - s.non_revenue_total)`;
const SIGNED = sql`(CASE WHEN s.type = 'RETURN' THEN -${REVENUE} ELSE ${REVENUE} END)`;
const ITEM_REVENUE = sql`(CASE WHEN i.non_revenue THEN 0 ELSE i.total END)`;
const SIGNED_QTY = sql`(CASE WHEN s.type = 'RETURN' THEN -${ITEM_UNITS} ELSE ${ITEM_UNITS} END)`;
const SIGNED_ITEM = sql`(CASE WHEN s.type = 'RETURN' THEN -${ITEM_REVENUE} ELSE ${ITEM_REVENUE} END)`;
const STAFF_NAME = sql`COALESCE(i.staff_name, s.staff_name, 'Personel bilgisi yok')`;
const STAFF_REF = sql`COALESCE(i.staff_ref, s.staff_ref)`;

const ids = (scope: SalesScope) => sql`s.branch_id = ANY(${scope.branchIds}::uuid[])`;
const days = saleDays;

export function requireBranchModel(model: BusinessModel) {
  if (model === 'SINGLE') throw new ForbiddenException('Bu rapor yalnız şubeli işletmelerde kullanılır.');
}

const EXTRA_DENIED: Readonly<Record<string, string | undefined>> = {
  'staff-hours': 'Çalışma saatlerini görme yetkiniz yok.',
  'branch-count-diff': 'Stok sayımlarını görme yetkiniz yok.',
  'branch-invoices': 'Faturaları görme yetkiniz yok.',
};

/** Ek izin isteyen raporun, izin hiçbir şubeyi kapsamadığında verilen hatası. */
export function extraPermissionError(slug: string) {
  return new ForbiddenException(EXTRA_DENIED[slug] ?? 'Personel bilgilerini görme yetkiniz yok.');
}

/** Raporun gerçekten kapsadığı şubeler: ek izin isteyen raporda o iznin kapsadıkları. */
export function reportBranches(slug: string, access: Access, scope: SalesScope): SalesScope['branches'] {
  const permission = EXTRA_PERMISSION[slug];
  return permission ? scope.branches.filter((b) => access.coversBranch(permission, { id: b.id, businessId: b.businessId })) : scope.branches;
}

/** Şubeler yan yana raporlar (branch-side-reports.ts) geniş bağlam ister. */
export function buildNetwork(slug: Exclude<NetworkReport, SideReport>, ctx: NetworkCtx): Promise<NetworkResult>;
export function buildNetwork(slug: NetworkReport, ctx: SideCtx): Promise<NetworkResult>;
export async function buildNetwork(slug: NetworkReport, ctx: NetworkCtx & Partial<SideCtx>): Promise<NetworkResult> {
  if (BRANCH_ONLY.has(slug)) requireBranchModel(ctx.model);
  switch (slug) {
    case 'staff-hours':
      return staffHours(ctx);
    case 'unusual-treats':
      return unusualTreats(ctx);
    case 'branch-sell-counts':
      return branchSellCounts(ctx);
    case 'staff-demographics':
      return staffDemographics(ctx);
    case 'royalty':
      return royalty(ctx);
    case 'branch-count-diff':
      return branchCountDiff(ctx as SideCtx);
    case 'branch-vat':
      return branchVat(ctx as SideCtx);
    case 'branch-invoices':
      return branchInvoices(ctx as SideCtx);
  }
}

// ---------------------------------------------------------------------------
// Personel-saat başı satış
// ---------------------------------------------------------------------------

/** Tek raporda okunacak en çok giriş-çıkış kaydı; fazlası eksik sayılmaz, rapor reddedilir. */
const MAX_RECORDS = 50_000;

async function staffHours(ctx: NetworkCtx): Promise<NetworkResult> {
  // Çalışma saatleri ayrı izne bağlıdır: yalnız o iznin kapsadığı şubeler sayılır.
  const branches = reportBranches('staff-hours', ctx.access, ctx.scope);
  if (!branches.length) throw extraPermissionError('staff-hours');
  const range = await ctx.range(93);
  const { unit } = ctx;
  const branchIds = branches.map((b) => b.id);
  const tz = branches[0].timezone;
  const start = dayStartIn(new Date(`${range.fromDay}T00:00:00.000Z`), tz);
  const end = dayStartIn(new Date(Date.parse(`${range.toDay}T00:00:00.000Z`) + DAY_MS), tz);
  const [records, sales] = await Promise.all([
    ctx.tx.attendanceRecord.findMany({
      where: { branchId: { in: branchIds }, clockInAt: { gte: start, lt: end }, clockOutAt: { not: null } },
      // Molaların süzgeci aşağıda: burada "boş değil" koşulu on binlerce kayıtta sorgunun parçalanmasını engeller.
      select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, breaks: { select: { startedAt: true, endedAt: true } } },
      take: MAX_RECORDS + 1,
    }),
    ctx.tx.$queryRaw<Row[]>(sql`
      SELECT s.staff_membership_id::text AS m, s.branch_id::text AS br, COALESCE(SUM(${SIGNED}), 0)::float8 AS net, COUNT(*) FILTER (WHERE ${SALE})::int AS receipts
      ${FROM} WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND ${days(range)} AND ${DONE} GROUP BY 1, 2`),
  ]);
  if (records.length > MAX_RECORDS) throw new BadRequestException('Bu aralıkta çok fazla giriş-çıkış kaydı var. Tarih aralığını daraltın.');
  const minutesOf = new Map<string, number>();
  const key = (m: string, br: string) => `${m}|${br}`;
  for (const r of records) {
    const active = workingHoursOf([], [{ start: r.clockInAt, end: r.clockOutAt!, breaks: r.breaks.flatMap((x) => (x.endedAt ? [{ start: x.startedAt, end: x.endedAt }] : [])) }]).activeMinutes;
    minutesOf.set(key(r.membershipId, r.branchId), (minutesOf.get(key(r.membershipId, r.branchId)) ?? 0) + active);
  }
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const byGroup = ctx.q.groupBy === 'branch' ? 'branch' : 'staff';
  const totalMinutes = [...minutesOf.values()].reduce((a, v) => a + v, 0);
  const totalNet = sales.reduce((a, s) => a + num(s.net), 0);
  const totalReceipts = sales.reduce((a, s) => a + num(s.receipts), 0);
  const unattributed = sales.filter((s) => !s.m).reduce((a, s) => a + num(s.net), 0);
  const perHour = (net: number, minutes: number) => (minutes > 0 ? Math.round(net / (minutes / 60)) : null);
  const receiptsPerHour = (n: number, minutes: number) => (minutes > 0 ? Math.round((n / (minutes / 60)) * 100) / 100 : null);

  let rows: Row[];
  let columns: Col[];
  if (byGroup === 'branch') {
    rows = branches
      .map((b) => {
        const minutes = [...minutesOf.entries()].filter(([k]) => k.endsWith(`|${b.id}`)).reduce((a, [, v]) => a + v, 0);
        const staff = new Set([...minutesOf.keys()].filter((k) => k.endsWith(`|${b.id}`)).map((k) => k.split('|')[0])).size;
        const mine = sales.filter((s) => s.br === b.id);
        const net = mine.reduce((a, s) => a + num(s.net), 0);
        const receipts = mine.reduce((a, s) => a + num(s.receipts), 0);
        return { branch: b.name, staff, hours: hours(minutes), net, receipts, perHour: perHour(net, minutes), receiptsPerHour: receiptsPerHour(receipts, minutes), _minutes: minutes };
      })
      .filter((r) => r._minutes > 0 || r.net !== 0 || r.receipts > 0)
      .map(({ _minutes, ...r }) => r)
      .sort((a, b) => num(b.perHour) - num(a.perHour));
    columns = [c('branch', 'Şube'), c('staff', 'Çalışan kişi', 'number'), c('hours', 'Çalışılan saat', 'number'), c('net', 'Net ciro', 'money'), c('receipts', 'Fiş', 'number'), c('perHour', 'Saat başı ciro', 'money'), c('receiptsPerHour', 'Saat başı fiş', 'number')];
  } else {
    const people = new Map<string, { minutes: number; net: number; receipts: number; branches: Set<string> }>();
    const of = (m: string) => people.get(m) ?? people.set(m, { minutes: 0, net: 0, receipts: 0, branches: new Set() }).get(m)!;
    for (const [k, minutes] of minutesOf) {
      const [m, br] = k.split('|');
      const p = of(m);
      p.minutes += minutes;
      p.branches.add(br);
    }
    for (const s of sales) {
      if (!s.m) continue;
      const p = of(String(s.m));
      p.net += num(s.net);
      p.receipts += num(s.receipts);
      p.branches.add(String(s.br));
    }
    const members = people.size
      ? await ctx.tx.membership.findMany({ where: { id: { in: [...people.keys()] } }, select: { id: true, role: { select: { name: true } }, user: { select: { fullName: true } } } })
      : [];
    const info = new Map(members.map((m) => [m.id, m]));
    rows = [...people.entries()]
      .map(([m, p]) => ({
        staff: info.get(m)?.user.fullName ?? 'Bilinmeyen kişi',
        role: info.get(m)?.role.name ?? '',
        branch: [...p.branches].map((b) => branchName.get(b) ?? '').filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr')).join(', '),
        hours: hours(p.minutes),
        net: p.net,
        receipts: p.receipts,
        perHour: perHour(p.net, p.minutes),
        receiptsPerHour: receiptsPerHour(p.receipts, p.minutes),
      }))
      .sort((a, b) => num(b.perHour) - num(a.perHour) || a.staff.localeCompare(b.staff, 'tr'));
    columns = [c('staff', 'Personel'), c('role', 'Rol'), c('branch', 'Şube'), c('hours', 'Çalışılan saat', 'number'), c('net', 'Net ciro', 'money'), c('receipts', 'Fiş', 'number'), c('perHour', 'Saat başı ciro', 'money'), c('receiptsPerHour', 'Saat başı fiş', 'number')];
  }
  // u-rapor-satis (58): personel-saat başı ciro alt eşiği tanımlıysa altında kalan satır işaretlenir.
  const floor = ctx.thresholds?.staffHourMin ?? null;
  let below = 0;
  if (floor !== null) {
    for (const r of rows) {
      const low = r.perHour !== null && num(r.hours) > 0 && num(r.perHour) < floor;
      r.alert = low ? `Saat başı ${tl(num(r.perHour))} ${unit} < eşik ${tl(floor)} ${unit}` : null;
      if (low) below += 1;
    }
    columns = [...columns, c('alert', 'Eşik uyarısı')];
  }
  const shownNet = byGroup === 'branch' ? totalNet : totalNet - unattributed;
  const shownReceipts = rows.reduce((a, r) => a + num(r.receipts), 0);
  return {
    range,
    columns,
    rows,
    totals: { hours: hours(totalMinutes), net: shownNet, receipts: shownReceipts, perHour: perHour(shownNet, totalMinutes), receiptsPerHour: receiptsPerHour(shownReceipts, totalMinutes), ...(byGroup === 'branch' ? { staff: new Set([...minutesOf.keys()].map((k) => k.split('|')[0])).size } : {}) },
    cards: [
      { key: 'hours', label: 'Çalışılan saat', value: hours(totalMinutes), kind: 'number', hint: 'Giriş-çıkış kaydından, mola düşülmüş' },
      { key: 'net', label: 'Net ciro', value: totalNet, kind: 'money' },
      { key: 'perHour', label: 'Saat başı ciro', value: perHour(totalNet, totalMinutes), kind: 'money', hint: 'Bütün ciro / bütün çalışılan saat' },
      { key: 'receipts', label: 'Fiş', value: totalReceipts, kind: 'number' },
      ...(floor !== null ? [{ key: 'below', label: 'Eşik altında', value: below, kind: 'number' as const, hint: `Saat başı ${tl(floor)} ${unit} altı` }] : []),
    ],
    chart: rows.length > 1 ? { labels: rows.slice(0, 15).map((r) => String(byGroup === 'branch' ? r.branch : r.staff)), series: [{ name: 'Saat başı ciro', values: rows.slice(0, 15).map((r) => num(r.perHour)) }], kind: 'money' } : undefined,
    notes: [
      'Çalışılan saat, kapanmış giriş-çıkış kayıtlarından molalar düşülerek hesaplanır; giriş saati döneme düşen kayıtlar sayılır.',
      'Kişi kırılımında ciro, fişi kapatan personele yazılır. Personeli bilinmeyen fişler kişiye yazılmaz' + (unattributed ? ` (bu dönemde ${tl(unattributed)} ${unit})` : '') + '; şube kırılımında şubenin bütün cirosu sayılır.',
      'Satış yapmayan (ör. mutfak) personelin saatleri kişi kırılımında görünür, şube kırılımında saat başı ciroyu düşürür; bu bilinçli bir seçimdir: şubenin toplam işgücü verimini gösterir.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Olağandışı ikram
// ---------------------------------------------------------------------------

async function unusualTreats(ctx: NetworkCtx): Promise<NetworkResult> {
  const range = await ctx.range(366);
  const { unit } = ctx;
  const { factor, minTreat } = treatLimits(ctx.q, ctx.thresholds);
  const raw = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, s.branch_id::text AS br, ${STAFF_REF} AS ref, ${STAFF_NAME} AS staff,
      COALESCE(SUM(${TREATED_VALUE}) FILTER (WHERE ${TREATED}), 0)::float8 AS treat,
      COALESCE(SUM(${TREATED_QTY}) FILTER (WHERE ${TREATED}), 0)::float8 AS treat_qty,
      COALESCE(SUM(${SIGNED_ITEM}) FILTER (WHERE NOT i.treat), 0)::float8 AS revenue
    ${FROM} JOIN sale_items i ON i.sale_id = s.id
    WHERE ${ids(ctx.scope)} AND ${days(range)} AND ${DONE}
    GROUP BY 1, 2, 3, 4`);
  const staffDays = raw.length;
  const totalTreat = raw.reduce((a, r) => a + num(r.treat), 0);
  const totalRevenue = raw.reduce((a, r) => a + num(r.revenue), 0);
  const avgTreat = staffDays ? totalTreat / staffDays : 0;
  const avgRatio = totalTreat + totalRevenue > 0 ? totalTreat / (totalTreat + totalRevenue) : 0;
  const branchName = new Map(ctx.scope.branches.map((b) => [b.id, b.name]));
  const rows: Row[] = [];
  for (const r of raw) {
    const treat = num(r.treat);
    if (treat <= 0 || treat < minTreat) continue;
    const ratio = treat / (treat + Math.max(0, num(r.revenue)));
    const times = avgTreat ? treat / avgTreat : 0;
    const ratioTimes = avgRatio ? ratio / avgRatio : 0;
    const byAmount = avgTreat > 0 && times >= factor;
    const byRatio = avgRatio > 0 && ratioTimes >= factor;
    if (!byAmount && !byRatio) continue;
    const reasons: string[] = [];
    if (byAmount) reasons.push(`İkram ${tl(treat)} ${unit}; personel-gün ortalaması ${tl(avgTreat)} ${unit} (${times.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} kat)`);
    if (byRatio) reasons.push(`İkram oranı %${(ratio * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}; ortalama %${(avgRatio * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`);
    rows.push({
      day: r.day,
      branch: branchName.get(String(r.br)) ?? '',
      staff: r.staff,
      treatQty: qty(r.treat_qty),
      treat,
      revenue: num(r.revenue),
      ratio: Math.round(ratio * 1000) / 10,
      times: Math.round(Math.max(times, ratioTimes) * 10) / 10,
      reason: reasons.join(' · '),
      ...(r.ref ? { _link: { slug: 'items', params: { from: String(r.day), to: String(r.day), staff: String(r.ref), treated: 'yes', branchId: String(r.br) } } } : {}),
    });
  }
  rows.sort((a, b) => num(b.times) - num(a.times) || String(b.day).localeCompare(String(a.day)));
  const flaggedTreat = rows.reduce((a, r) => a + num(r.treat), 0);
  return {
    range,
    columns: [c('day', 'İş günü'), c('branch', 'Şube'), c('staff', 'Personel'), c('treatQty', 'İkram adedi', 'number'), c('treat', 'İkram değeri', 'money'), c('revenue', 'Kendi satışı', 'money'), c('ratio', 'İkram oranı', 'percent'), c('times', 'Ortalamanın katı', 'number'), c('reason', 'Neden')],
    rows,
    totals: { treatQty: qty(rows.reduce((a, r) => a + num(r.treatQty), 0)), treat: flaggedTreat, revenue: rows.reduce((a, r) => a + num(r.revenue), 0) },
    cards: [
      { key: 'flagged', label: 'Olağandışı gün', value: rows.length, kind: 'number', hint: `${staffDays} personel-gün içinde` },
      { key: 'flaggedTreat', label: 'İşaretli ikram', value: flaggedTreat, kind: 'money' },
      { key: 'avgTreat', label: 'Personel-gün ortalaması', value: Math.round(avgTreat), kind: 'money' },
      { key: 'avgRatio', label: 'Ortalama ikram oranı', value: Math.round(avgRatio * 1000) / 10, kind: 'percent' },
      { key: 'factor', label: 'Eşik', value: `${factor.toLocaleString('tr-TR')} kat · en az ${tl(minTreat)} ${unit}`, kind: 'text' },
    ],
    notes: [
      `Bir personelin bir iş günündeki ikramı, dönemdeki bütün personel-günlerin ortalamasının ${factor.toLocaleString('tr-TR')} katını aşarsa ya da ikram oranı ortalama oranın ${factor.toLocaleString('tr-TR')} katını aşarsa işaretlenir. ${tl(minTreat)} ${unit} altındaki ikram işaretlenmez.`,
      'İkram liste fiyatıyla değerlenir. Satıra tıklayınca o günün ikram kalemleri açılır.',
      ...(staffDays < 5 ? ['Dönemde 5\'ten az personel-gün var; ortalama güvenilir olmayabilir, aralığı genişletin.'] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Şube satış adetleri
// ---------------------------------------------------------------------------

const MATRIX_ROWS = 2000;

async function branchSellCounts(ctx: NetworkCtx): Promise<NetworkResult> {
  const measure = ctx.q.measure === 'revenue' ? 'revenue' : 'quantity';
  // Menü içi adet ve ek ücret istenirse yazılır; ek ücret adisyon satırlarından okunur.
  const bundle = ctx.q.bundle === 'yes';
  // Adet görünümü para toplamaz: para birimi denetlenmez.
  const range = await ctx.range(366, measure === 'revenue' || bundle);
  // u-rapor-satis (56): aynı uzunluktaki önceki dönemde şube başına adet ve ciro (aynı süzgeçlerle).
  const span = Math.round((Date.parse(range.toDay) - Date.parse(range.fromDay)) / DAY_MS) + 1;
  const prev: DayRange = { fromDay: shiftDay(range.fromDay, -span), toDay: shiftDay(range.fromDay, -1) };
  const compared = measure === 'quantity' || (await ctx.comparable(prev));
  // İki dönem bitişiktir ve tek okumada toplanır; ayrı sorgu bütün kalemleri iki kez okurdu.
  const now = days(range);
  const parts: Sql[] = [ids(ctx.scope), days({ fromDay: compared ? prev.fromDay : range.fromDay, toDay: range.toDay }), DONE];
  if (ctx.q.category) parts.push(sql`COALESCE(i.category, 'Kategorisiz') = ${ctx.q.category}`);
  if (ctx.q.q?.trim()) parts.push(sql`(${trMatch(sql`i.name`, ctx.q.q)} OR ${trMatch(sql`i.product_code`, ctx.q.q)})`);
  const signedQuantity = sql`(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END)`;
  const both = await ctx.tx.$queryRaw<Row[]>(sql`
    SELECT i.name AS name, COALESCE(i.category, 'Kategorisiz') AS category, s.branch_id::text AS br, COUNT(*) FILTER (WHERE ${now})::int AS n,
      COALESCE(SUM(${SIGNED_QTY}) FILTER (WHERE ${now}), 0)::float8 AS quantity, COALESCE(SUM(${SIGNED_ITEM}) FILTER (WHERE ${now}), 0)::float8 AS revenue,
      COALESCE(SUM(${SIGNED_QTY}) FILTER (WHERE NOT (${now})), 0)::float8 AS "prevQuantity", COALESCE(SUM(${SIGNED_ITEM}) FILTER (WHERE NOT (${now})), 0)::float8 AS "prevRevenue"
      ${bundle ? sql`, COALESCE(SUM(${signedQuantity}) FILTER (WHERE i.in_bundle AND ${now}), 0)::float8 AS "bundleQty"` : Prisma.empty}
    FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE ${Prisma.join(parts, ' AND ')} GROUP BY 1, 2, 3`);
  if (bundle) {
    // Ek ücret adisyondan fiş fiş okunur: yalnız menü içi kalemler için, ayrı sorguda.
    const extras = await ctx.tx.$queryRaw<Row[]>(sql`
      SELECT i.name AS name, COALESCE(i.category, 'Kategorisiz') AS category, s.branch_id::text AS br, ${BUNDLE_EXTRA_SUM} AS extra
      FROM sales s JOIN sale_items i ON i.sale_id = s.id ${BUNDLE_EXTRA} WHERE ${Prisma.join([...parts, now, sql`i.in_bundle`], ' AND ')} GROUP BY 1, 2, 3`);
    const key = (r: Row) => [r.br, r.category, r.name].join('\u0000');
    const extra = new Map(extras.map((r) => [key(r), r.extra]));
    for (const r of both) r.bundleExtra = extra.get(key(r)) ?? 0;
  }
  const raw = both.filter((r) => num(r.n) > 0);
  const before = new Map<string, { quantity: number; revenue: number }>();
  for (const r of both) {
    const own = before.get(String(r.br)) ?? { quantity: 0, revenue: 0 };
    before.set(String(r.br), { quantity: own.quantity + num(r.prevQuantity), revenue: own.revenue + num(r.prevRevenue) });
  }
  const prevRaw = [...before].map(([br, v]) => ({ br, ...v }));
  const active = new Set(raw.map((r) => String(r.br)));
  const branches = ctx.scope.branches.filter((b) => !b.archived || active.has(b.id));
  const value = (r: Row) => (measure === 'revenue' ? num(r.revenue) : qty(r.quantity));
  const products = new Map<string, Row>();
  for (const r of raw) {
    const k = `${r.category}\u0000${r.name}`;
    const row = products.get(k) ?? products.set(k, { name: r.name, category: r.category, total: 0, ...(bundle ? { bundleQty: 0, bundleExtra: 0 } : {}) }).get(k)!;
    row[`b_${r.br}`] = (measure === 'revenue' ? num(row[`b_${r.br}`]) + value(r) : qty(num(row[`b_${r.br}`]) + value(r)));
    row.total = measure === 'revenue' ? num(row.total) + value(r) : qty(num(row.total) + value(r));
    if (bundle) {
      row.bundleQty = qty(num(row.bundleQty) + num(r.bundleQty));
      row.bundleExtra = num(row.bundleExtra) + num(r.bundleExtra);
    }
  }
  const all = [...products.values()].sort((a, b) => num(b.total) - num(a.total) || String(a.name).localeCompare(String(b.name), 'tr'));
  const maxRows = ctx.maxRows ?? MATRIX_ROWS;
  const rows = all.slice(0, maxRows);
  for (const row of rows) for (const b of branches) row[`b_${b.id}`] = num(row[`b_${b.id}`]);
  const kind: ColKind = measure === 'revenue' ? 'money' : 'number';
  const totals: Row = { total: 0 };
  for (const b of branches) {
    const t = all.reduce((a, r) => a + num(r[`b_${b.id}`]), 0);
    totals[`b_${b.id}`] = measure === 'revenue' ? t : qty(t);
  }
  totals.total = measure === 'revenue' ? all.reduce((a, r) => a + num(r.total), 0) : qty(all.reduce((a, r) => a + num(r.total), 0));
  const bundles = bundle ? [branchBundles(branches, raw)] : [];
  if (bundle) Object.assign(totals, { bundleQty: qty(all.reduce((a, r) => a + num(r.bundleQty), 0)), bundleExtra: all.reduce((a, r) => a + num(r.bundleExtra), 0) });
  return {
    range,
    columns: [
      c('name', 'Ürün'), c('category', 'Kategori'), ...branches.map((b) => c(`b_${b.id}`, b.name, kind)), c('total', 'Toplam', kind),
      ...(bundle ? [c('bundleQty', 'Menü içinde', 'number'), c('bundleExtra', 'Menü ek ücreti', 'money')] : []),
    ],
    rows,
    totals,
    cards: [
      { key: 'products', label: 'Ürün', value: all.length, kind: 'number' },
      { key: 'branches', label: 'Şube', value: branches.length, kind: 'number' },
      { key: 'total', label: measure === 'revenue' ? 'Ciro' : 'Toplam adet', value: num(totals.total), kind },
    ],
    chart: branches.length > 1 ? { labels: branches.map((b) => b.name), series: [{ name: measure === 'revenue' ? 'Ciro' : 'Adet', values: branches.map((b) => num(totals[`b_${b.id}`])) }], kind } : undefined,
    sections: [...bundles, ...(compared ? [branchChange(branches, totals, prevRaw, measure, prev)] : [])],
    notes: [
      'İadeler adetten düşülür; ikram adetlere katılır (cirosu 0). Adisyondan silinen kalemler satış değildir, sayılmaz.',
      ...(bundle ? ['"Menü içinde", toplam adedin menüyle satılan kısmıdır. Menü ek ücreti, menü bölümündeki fiyat farkıdır ve menünün cirosuna dahildir; iki tutar toplanmaz.'] : []),
      ...(all.length > maxRows ? [`İlk ${maxRows} ürün gösteriliyor; toplamlar bütün ürünleri kapsar. Hepsi için Excel'i kullanın.`] : []),
    ],
  };
}

/** Şube başına satılan adet: tek başına, menü içinde ve menü ek ücreti. */
function branchBundles(branches: { id: string; name: string }[], raw: Row[]) {
  const rows = branches.map((b) => {
    const own = raw.filter((r) => r.br === b.id);
    const sum = (key: string) => own.reduce((a, r) => a + num(r[key]), 0);
    const [quantity, bundleQty] = [qty(sum('quantity')), qty(sum('bundleQty'))];
    return { branch: b.name, quantity, outside: qty(quantity - bundleQty), bundleQty, bundleExtra: sum('bundleExtra'), _branchId: b.id };
  });
  return {
    title: 'Şubelere göre menü içi satış',
    columns: [c('branch', 'Şube'), c('quantity', 'Toplam adet', 'number'), c('outside', 'Tek başına', 'number'), c('bundleQty', 'Menü içinde', 'number'), c('bundleExtra', 'Menü ek ücreti', 'money')],
    rows,
  };
}

const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * u-rapor-satis (56): şube başına bu dönem ile aynı uzunluktaki önceki dönem
 * (adet ya da ciro) ve değişim yüzdesi. Önceki dönemde satışı olmayan şubenin
 * değişimi boştur (yeni şube).
 */
export function branchChange(branches: { id: string; name: string }[], totals: Row, prevRaw: Row[], measure: 'quantity' | 'revenue', prev: DayRange) {
  const prevOf = new Map(prevRaw.map((r) => [String(r.br), measure === 'revenue' ? num(r.revenue) : qty(r.quantity)]));
  const kind: ColKind = measure === 'revenue' ? 'money' : 'number';
  const rows = branches.map((b) => {
    const current = num(totals[`b_${b.id}`]);
    const previous = prevOf.get(b.id) ?? 0;
    return { branch: b.name, current, previous, diff: measure === 'revenue' ? current - previous : qty(current - previous), change: previous ? Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10 : null };
  });
  return {
    title: `Önceki döneme göre şubeler (${prev.fromDay} – ${prev.toDay})`,
    columns: [c('branch', 'Şube'), c('current', measure === 'revenue' ? 'Bu dönem ciro' : 'Bu dönem adet', kind), c('previous', 'Önceki dönem', kind), c('diff', 'Fark', kind), c('change', 'Değişim', 'percent')],
    rows,
  };
}

// ---------------------------------------------------------------------------
// Personel demografisi
// ---------------------------------------------------------------------------

/** Bu sayının altındaki gruplar gizlenir. */
export const MIN_GROUP = 3;

const AGE_BANDS: [string, number, number][] = [
  ['18 altı', 0, 18],
  ['18–24', 18, 25],
  ['25–34', 25, 35],
  ['35–44', 35, 45],
  ['45–54', 45, 55],
  ['55 ve üstü', 55, 200],
];
const TENURE_BANDS: [string, number, number][] = [
  ['3 aydan az', 0, 3],
  ['3–12 ay', 3, 12],
  ['1–3 yıl', 12, 36],
  ['3–5 yıl', 36, 60],
  ['5 yıl ve üstü', 60, 100_000],
];
const GENDER_LABEL: Record<string, string> = { FEMALE: 'Kadın', MALE: 'Erkek', UNDISCLOSED: 'Belirtmek istemiyor' };
const MARITAL_LABEL: Record<(typeof MARITAL_STATUSES)[number], string> = { SINGLE: 'Bekar', MARRIED: 'Evli', DIVORCED: 'Boşanmış', WIDOWED: 'Dul' };
const EDUCATION_LABEL: Record<(typeof EDUCATION_LEVELS)[number], string> = { PRIMARY: 'İlkokul', MIDDLE: 'Ortaokul', HIGH: 'Lise', ASSOCIATE: 'Ön lisans', BACHELOR: 'Lisans', MASTER: 'Yüksek lisans', DOCTORATE: 'Doktora' };
const UNKNOWN = 'Bilinmiyor';

function fullYears(birth: Date, today: Date) {
  let years = today.getUTCFullYear() - birth.getUTCFullYear();
  const m = today.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < birth.getUTCDate())) years--;
  return years;
}

function fullMonths(from: Date, today: Date) {
  let months = (today.getUTCFullYear() - from.getUTCFullYear()) * 12 + today.getUTCMonth() - from.getUTCMonth();
  if (today.getUTCDate() < from.getUTCDate()) months--;
  return Math.max(0, months);
}

/**
 * Küçük grup gizleme: MIN_GROUP'tan az kişili grup gizlenir. Gizlenenlerin
 * toplamı görünenlerden bulunur: tek grup kalırsa ya da toplam grup sayısına
 * eşitse (her birinde bir kişi) sayılar yine okunurdu; o zaman en küçük
 * görünen grup da gizlenir.
 */
export function suppress(counts: { label: string; count: number }[], min = MIN_GROUP): { label: string; count: number | null }[] {
  const open = counts.filter((g) => g.count > 0).sort((a, b) => a.count - b.count);
  const hidden = open.filter((g) => g.count < min);
  const readable = () => hidden.length === 1 || (hidden.length > 0 && hidden.every((g) => g.count === 1));
  while (readable() && hidden.length < open.length) hidden.push(open[hidden.length]);
  return counts.map((g) => ({ label: g.label, count: hidden.some((h) => h.label === g.label) ? null : g.count }));
}

export const ALL_HIDDEN = 'Bütün gruplar (gizli)';

/**
 * Bir boyutun tablo satırları. Boyuttaki bütün gruplar gizlenmişse adlar da
 * gizlenir: üç kişilik kadroda "Erkek (gizli), Kadın (gizli)" kimin ne olduğunu
 * sayısız da söylerdi. Tek satır kalır; grup sayısı da yazılmaz.
 */
export function dimensionRows(dimension: string, groups: { label: string; count: number }[], total: number) {
  const shown = suppress(groups);
  if (shown.length && shown.every((g) => g.count === null)) return [{ dimension, group: ALL_HIDDEN, count: null, share: null }];
  return shown.map((g) => ({ dimension, group: g.count === null ? `${g.label} (gizli)` : g.label, count: g.count, share: g.count === null ? null : pct(g.count, total) }));
}

/** Çıkarılan şube küçükse, süzgeçli ve süzgeçsiz dağılımın farkı o birkaç kişiyi gösterirdi. */
async function assertDroppedLarge(ctx: NetworkCtx, kept: string[]) {
  const asked = new Set((ctx.q.excludeBranches ?? '').toLowerCase().split(','));
  const ids = (ctx.dropped ?? []).filter((b) => asked.has(b.id) && ctx.access.coversBranch('PERSONNEL_VIEW', { id: b.id, businessId: b.businessId })).map((b) => b.id);
  if (!ids.length) return;
  const people = await ctx.tx.membership.findMany({
    where: { status: 'ACTIVE', leftOn: null, units: { some: { branchId: { in: ids } }, none: { branchId: { in: kept } } } },
    select: { units: { where: { branchId: { in: ids } }, select: { branchId: true } } },
    take: 20_000,
  });
  const counts = new Map<string, number>();
  for (const p of people) for (const id of new Set(p.units.map((u) => u.branchId!))) counts.set(id, (counts.get(id) ?? 0) + 1);
  if ([...counts.values()].some((n) => n < MIN_GROUP))
    throw new BadRequestException(tmsg('Rapordan çıkarılan bir şubede {n} kişiden az personel var; gizlilik için bu seçimle dağılım gösterilmez.', { n: MIN_GROUP }));
}

async function staffDemographics(ctx: NetworkCtx): Promise<NetworkResult> {
  const branches = reportBranches('staff-demographics', ctx.access, ctx.scope);
  if (!branches.length) throw extraPermissionError('staff-demographics');
  const branchIds = branches.map((b) => b.id);
  const businessIds = [...new Set(branches.map((b) => b.businessId))];
  // Şube seçilince ya da süzülünce yalnız o şubelere bağlı kişiler sayılır, işletme genelindekiler değil.
  const wholeBusiness = !ctx.q.branchId && !ctx.dropped?.length;
  await assertDroppedLarge(ctx, branchIds);
  const members = await ctx.tx.membership.findMany({
    where: {
      status: 'ACTIVE',
      leftOn: null,
      units: { some: { OR: [{ branchId: { in: branchIds } }, ...(wholeBusiness ? [{ businessId: { in: businessIds }, branchId: null }] : [])] } },
    },
    select: { id: true, hiredOn: true, createdAt: true, role: { select: { name: true } } },
    take: 20_000,
  });
  const profiles = members.length
    ? await ctx.tx.memberProfile.findMany({ where: { membershipId: { in: members.map((m) => m.id) } }, select: { membershipId: true, birthDate: true, gender: true, maritalStatus: true, educationLevel: true } })
    : [];
  const profile = new Map(profiles.map((p) => [p.membershipId, p]));
  const today = new Date();
  const total = members.length;
  const notes = [
    `Yalnız toplu sayılar gösterilir; ${MIN_GROUP} kişiden az olan gruplar ve onların hesaplanmasını sağlayacak bir komşu grup gizlenir.`,
    'Etkin ve ayrılmamış personel sayılır; kıdem işe giriş tarihinden, yoksa bilinmiyor sayılır. Yaş, cinsiyet, medeni durum ve eğitim özlük dosyasından gelir.',
  ];
  if (total < MIN_GROUP) {
    return { columns: [c('dimension', 'Boyut'), c('group', 'Grup'), c('count', 'Kişi', 'number'), c('share', 'Pay', 'percent')], rows: [], cards: [{ key: 'total', label: 'Personel', value: total ? `${MIN_GROUP}'ten az` : 0, kind: 'text' }], notes: [`Bu kapsamda ${MIN_GROUP} kişiden az personel var; gizlilik için dağılım gösterilmez.`, ...notes] };
  }
  const band = (bands: [string, number, number][], v: number | null) => (v === null ? UNKNOWN : (bands.find(([, lo, hi]) => v >= lo && v < hi)?.[0] ?? UNKNOWN));
  const tally = (labels: string[], order: string[]) => {
    const counts = new Map<string, number>(order.map((l) => [l, 0]));
    for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
    return [...counts.entries()].map(([label, count]) => ({ label, count })).filter((g) => g.count > 0);
  };
  const named = (field: 'gender' | 'maritalStatus' | 'educationLevel', labels: Record<string, string>) =>
    tally(members.map((m) => labels[profile.get(m.id)?.[field] ?? ''] ?? UNKNOWN), [...Object.values(labels), UNKNOWN]);
  const dims: [string, { label: string; count: number }[]][] = [
    ['Yaş bandı', tally(members.map((m) => { const b = profile.get(m.id)?.birthDate; return band(AGE_BANDS, b ? fullYears(b, today) : null); }), [...AGE_BANDS.map((x) => x[0]), UNKNOWN])],
    ['Cinsiyet', named('gender', GENDER_LABEL)],
    ['Medeni durum', named('maritalStatus', MARITAL_LABEL)],
    ['Eğitim düzeyi', named('educationLevel', EDUCATION_LABEL)],
    ['Kıdem', tally(members.map((m) => band(TENURE_BANDS, m.hiredOn ? fullMonths(m.hiredOn, today) : null)), [...TENURE_BANDS.map((x) => x[0]), UNKNOWN])],
    ['Rol', tally(members.map((m) => m.role.name), [...new Set(members.map((m) => m.role.name))].sort((a, b) => a.localeCompare(b, 'tr')))],
  ];
  const rows: Row[] = dims.flatMap(([dimension, groups]) => dimensionRows(dimension, groups, total));
  const hiddenAny = rows.some((r) => r.count === null);
  const known = members.filter((m) => profile.get(m.id)?.birthDate).length;
  return {
    columns: [c('dimension', 'Boyut'), c('group', 'Grup'), c('count', 'Kişi', 'number'), c('share', 'Pay', 'percent')],
    rows,
    cards: [
      { key: 'total', label: 'Personel', value: total, kind: 'number' },
      { key: 'birth', label: 'Doğum tarihi bilinen', value: pct(known, total), kind: 'percent' },
      { key: 'hired', label: 'İşe giriş tarihi bilinen', value: pct(members.filter((m) => m.hiredOn).length, total), kind: 'percent' },
    ],
    notes: hiddenAny ? [...notes, 'Gizli satırlar tabloda "(gizli)" diye işaretlidir.'] : notes,
  };
}

// ---------------------------------------------------------------------------
// Royalty
// ---------------------------------------------------------------------------

async function royalty(ctx: NetworkCtx): Promise<NetworkResult> {
  const range = await ctx.range(366);
  const [figures, rates] = await Promise.all([
    ctx.tx.$queryRaw<Row[]>(sql`
      SELECT s.branch_id::text AS br, to_char(s.business_date, 'YYYY-MM-DD') AS d,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${SALE}), 0)::float8 AS gross,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns
      ${FROM} WHERE ${ids(ctx.scope)} AND ${days(range)} GROUP BY 1, 2`),
    ctx.tx.branchRoyaltyRate.findMany({ where: { branchId: { in: ctx.scope.branchIds } }, select: { branchId: true, rateBp: true, validFrom: true }, orderBy: { validFrom: 'asc' } }),
  ]);
  // Oran tarihlidir: her günün cirosu o gün geçerli olan oranla çarpılır.
  const history = new Map<string, { validFrom: string; rateBp: number }[]>();
  for (const r of rates) {
    const list = history.get(r.branchId) ?? [];
    list.push({ validFrom: r.validFrom.toISOString().slice(0, 10), rateBp: r.rateBp });
    history.set(r.branchId, list);
  }
  const agg = new Map<string, { net: number; royalty: number; uncovered: number }>();
  for (const f of figures) {
    const br = String(f.br);
    const n = num(f.gross) - num(f.returns);
    const a = agg.get(br) ?? { net: 0, royalty: 0, uncovered: 0 };
    a.net += n;
    const bp = rateOnDay(history.get(br) ?? [], String(f.d));
    if (bp === undefined) a.uncovered += n;
    else a.royalty += (n * bp) / 10_000;
    agg.set(br, a);
  }
  let partial = 0;
  const rows = ctx.scope.branches
    .filter((b) => !b.archived || agg.has(b.id))
    .map((b) => {
      const a = agg.get(b.id) ?? { net: 0, royalty: 0, uncovered: 0 };
      const list = history.get(b.id) ?? [];
      const atEnd = rateOnDay(list, range.toDay);
      const changes = list.filter((h) => h.validFrom > range.fromDay && h.validFrom <= range.toDay).length;
      const defined = atEnd !== undefined;
      if (defined && a.uncovered !== 0) partial += 1;
      const royaltyValue = defined ? Math.round(a.royalty) : null;
      // Dönem içinde oran değiştiyse "oran" sütunu etkin (ağırlıklı) oranı gösterir.
      const rate = !defined ? null : changes > 0 || a.uncovered !== 0 ? (a.net ? Math.round((a.royalty / a.net) * 10_000) / 100 : (atEnd ?? 0) / 100) : (atEnd ?? 0) / 100;
      return { branch: b.name, business: b.businessName, net: a.net, rate, royalty: royaltyValue, rateChanges: changes, _branchId: b.id };
    })
    .sort((a, b) => b.net - a.net);
  const totalNet = rows.reduce((a, r) => a + r.net, 0);
  const totalRoyalty = rows.reduce((a, r) => a + num(r.royalty), 0);
  const missing = rows.filter((r) => r.rate === null).length;
  const changed = rows.filter((r) => r.rateChanges > 0).length;
  const notes = ['Royalty, net ciro (iadeler düşülmüş, ciro dışı satırlar hariç) üzerinden hesaplanır. Oranı tanımlı olmayan şube toplama katılmaz.', 'Oran tarihlidir: her günün cirosu o gün geçerli olan oranla çarpılır. Dönem içinde oranı değişen şubede "Oran" sütunu dönemin etkin (ağırlıklı) oranıdır.'];
  if (partial) notes.push(`${partial} şubede dönemin ilk günleri için oran tanımlı değil; o günlerin cirosu royalty'ye katılmadı.`);
  return {
    range,
    columns: [c('branch', 'Şube'), c('business', 'İşletme'), c('net', 'Net ciro', 'money'), c('rate', 'Oran', 'percent'), c('royalty', 'Royalty', 'money'), c('rateChanges', 'Dönemde oran değişimi', 'number')],
    rows,
    totals: { net: totalNet, royalty: totalRoyalty },
    cards: [
      { key: 'royalty', label: 'Toplam royalty', value: totalRoyalty, kind: 'money' },
      { key: 'net', label: 'Net ciro', value: totalNet, kind: 'money' },
      { key: 'effective', label: 'Ortalama oran', value: totalNet ? Math.round((totalRoyalty / totalNet) * 10_000) / 100 : null, kind: 'percent' },
      { key: 'missing', label: 'Oranı tanımsız şube', value: missing, kind: 'number', hint: missing ? 'Bu şubeler toplama katılmaz' : undefined },
      ...(changed ? [{ key: 'changed', label: 'Dönemde oranı değişen şube', value: changed, kind: 'number' as const }] : []),
    ],
    notes,
  };
}

/** Oran girişini doğrular: yüzde (0–50, en çok iki ondalık) → onbinde bir. */
export function rateToBp(percent: number): number {
  if (!Number.isFinite(percent) || percent < 0 || percent > 50) throw new BadRequestException('Oran %0 ile %50 arasında olmalı.');
  const bp = Math.round(percent * 100);
  if (Math.abs(bp - percent * 100) > 1e-6) throw new BadRequestException('Oran en çok iki ondalık olabilir.');
  return bp;
}
