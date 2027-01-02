/**
 * Anasayfa kartları (rapor3): stok nabzı, izinler ve doğum günleri, son
 * muhasebe kayıtları.
 *
 *  - `stockPulse`: seçilen pano döneminde stoğun nereye gittiği: satış,
 *    zayi, ikram ve personel tüketimi. Her satırda liste değeri ve reçeteli
 *    maliyet; maliyeti bilinen kalem oranı (kapsama). STOCK_VIEW kapsamındaki
 *    şubeler; satış kaynaklı satırlar ayrıca SALES_VIEW ister.
 *  - `people`: bu haftanın onaylı izinleri ve bekleyen talepler
 *    (LEAVE_APPROVE kapsamı), önümüzdeki yedi günün doğum günleri
 *    (PERSONNEL_VIEW kapsamı; yalnız gün ve ay, yıl ve yaş verilmez).
 *  - `recentEntries`: son fatura, ödeme, tahsilat ve gider kayıtları
 *    (fatura okuma izinleri ya da FINANCE_VIEW/MANAGE).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { recordedClock, recordedDayShift } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { INVOICE_KIND_LABEL, INVOICE_KINDS, INVOICE_STATUS_LABEL } from '../finance/ledger';
import { LEDGER_READERS } from '../finance/ledger-common';
import { isModuleEnabled } from '../modules/module-state';
import { audit } from '../audit/audit';
import { NotificationsService } from '../notifications/notifications.service';
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { dayStartIn } from '../reports/period';
import { costOnDay } from '../stock/cost-on-day';
import { costRules, type DailyCosts, loadDailyCosts } from '../stock/daily-costs';
import { CostLookup, recipeCost } from '../stock/stock-calc';
import { visibleBranches } from '../stock/stock-common';
import { loadRecipeData, RecipeData, toShape } from '../stock/stock-recipe-data';
import { dayIn } from '../workforce/dates';
import { clockText } from '../workforce/leave-terms';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { nextBirthday, PulseEntry, pulseCoverage, pulseLine, STAFF_DISCOUNT_NAME, UnitCost, weekOf } from './pano-home';
import { addDays, fromDay, mondayOf, PeriodPreset, periodsFor } from './period-range';
import { t } from '../i18n/dictionary';
import { resolve, settingDiffers } from '../sales/currency';
import { FOUND_CURRENCIES, isMixed } from './overview-currency';
import { notifyLocalized } from '../notices/localized-notify';
import { labelText } from '../i18n/label-text';

const DEFAULT_TZ = 'Europe/Istanbul';
const BIRTHDAY_DAYS = 30;
const RECENT_LIMIT = 8;
/** Son kayıtların süzülebildiği türler: belge türleri ve gider. */
export const ENTRY_KINDS = [...INVOICE_KINDS, 'EXPENSE'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
const PENDING_SHOWN = 5;
const APPROVED_SHOWN = 8;
const EXPENSE_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const satisfies readonly PermissionKey[];

export interface HomeQuery {
  preset?: PeriodPreset;
  from?: string;
  to?: string;
  businessId?: string;
  branchId?: string;
}

interface HBranch {
  id: string;
  name: string;
  businessId: string;
  timezone: string;
  /** Süren kayıtlı iş günü ve takvim günü. */
  today: string;
  calendar: string;
  /** İşletmenin bugünkü para birimi ayarı. */
  currency: string;
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const iso = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class PanoHomeService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async branches(tx: Tx, access: Access, permission: string, q: HomeQuery, now: Date): Promise<HBranch[] | null> {
    const scope = access.scopeOf(permission);
    if (!scope || scope === 'OWN') return null;
    const where = access.branchWhere(permission);
    if (!where) return null;
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { timezone: true, currency: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let list = rows.map((b) => {
      const timezone = b.timezone ?? b.business.timezone ?? DEFAULT_TZ;
      return { id: b.id, name: b.name, businessId: b.businessId, timezone, today: recordedClock(now, timezone, recordedDayShift(b.dayCutoffHour, b.salesTarget)).day, calendar: dayIn(now, timezone), currency: b.business.currency };
    });
    if (q.businessId) list = list.filter((b) => b.businessId === q.businessId);
    if (q.branchId) list = list.filter((b) => b.id === q.branchId);
    return list;
  }

  private async checkFilter(tx: Tx, q: HomeQuery) {
    if (q.businessId && !(await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (q.branchId && !(await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } }))) throw new NotFoundException('Şube bulunamadı.');
  }

  // ---------------------------------------------------------------------------
  // Stok nabzı
  // ---------------------------------------------------------------------------

  stockPulse(access: Access, q: HomeQuery, now = new Date()) {
    if (!access.has('STOCK_VIEW')) throw new ForbiddenException('Stoku görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      await this.checkFilter(tx, q);
      const branches = await this.branches(tx, access, 'STOCK_VIEW', q, now);
      if (!branches) throw new ForbiddenException('Stoku yönetici olarak görme yetkiniz yok.');
      const timeZone = branches[0]?.timezone ?? DEFAULT_TZ;
      const resolved = periodsFor(q.preset ?? 'today', branches, dayIn(now, timeZone), { from: q.from, to: q.to });
      if ('error' in resolved) throw new BadRequestException(resolved.error);
      const p = resolved.period;
      const costAvailable = await isModuleEnabled(tx, 'STOCK');
      const salesAllowed = access.has('SALES_VIEW');
      const salesBranches = salesAllowed ? branches.filter((b) => access.coversBranch('SALES_VIEW', b)) : [];
      // Zayi takvim gününe yazılır: süren iş gününde gece yarısından sonraki kayıt da sayılır.
      const wasteDays = (b: HBranch) => {
        const own = resolved.of(b);
        return { gte: fromDay(own.from), lte: fromDay(own.includesToday && b.calendar > own.to ? b.calendar : own.to) };
      };
      const wasteWhere: Prisma.StockWasteWhereInput = { status: 'ACTIVE', OR: branches.map((b) => ({ branchId: b.id, wasteDate: wasteDays(b) })) };
      // Satış kendi birimiyle, zayi işletmenin bugünkü ayarıyla değerlenir; birden çok birim varsa satırlar toplanmaz.
      const salesDays = () => Prisma.sql`w(branch_id, d1, d2) AS (VALUES ${Prisma.join(salesBranches.map((b) => Prisma.sql`(${b.id}::uuid, ${resolved.of(b).from}::date, ${resolved.of(b).to}::date)`))})`;
      const soldBefore = Prisma.sql`s.sold_at < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
      const sold = salesBranches.length
        ? await tx.$queryRaw<{ currencies: string[] | null }[]>(Prisma.sql`
            WITH ${salesDays()} SELECT ${FOUND_CURRENCIES} AS currencies FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND ${soldBefore}`)
        : [];
      const wasted = branches.length ? await tx.stockWaste.groupBy({ by: ['branchId'], where: wasteWhere }) : [];
      const settingOf = new Map(branches.map((b) => [b.id, b.currency]));
      const info = resolve([...(sold[0]?.currencies ?? []), ...wasted.map((w) => settingOf.get(w.branchId)!)], branches.map((b) => b.currency));
      const head = {
        period: { from: p.from, to: p.to, label: p.label, includesToday: p.includesToday },
        asOf: now.toISOString(),
        costAvailable,
        salesAllowed: salesBranches.length > 0,
        branchCount: branches.length,
        currency: info.currency,
        currencies: info.currencies,
      };
      if (isMixed(info)) return { ...head, lines: [], coverage: null };

      const recipes = new Map<string, RecipeData>();
      const costOf = new Map<string, UnitCost>();
      const businesses = [...new Set(branches.map((b) => b.businessId))];
      if (costAvailable) for (const id of businesses) recipes.set(id, await loadRecipeData(tx, id));
      // Hareketin günündeki maliyet, satış raporuyla aynı yöntemle (işletmenin
      // ayarı); geçmişi olmayan kart bugünkü maliyetiyle sayılır. Reçetenin
      // kendisi bugünkü hâlidir.
      const costing = await costRules(tx, [...recipes.keys()]);
      const branchPriced = [...costing].filter(([, r]) => r.byBranch).map(([id]) => id);
      const prices = new Map<string, DailyCosts>();
      for (const [id, data] of recipes) prices.set(id, await loadDailyCosts(tx, id, [...data.products.keys()], costing.get(id)!));
      const lookups = new Map<string, CostLookup>();
      const lookupOn = (data: RecipeData, businessId: string, day: string, branchId: string | null): CostLookup => {
        const lk = `${businessId}:${branchId ?? ''}:${day}`;
        let out = lookups.get(lk);
        if (!out) {
          const history = prices.get(businessId)!.of(branchId);
          out = (id) => {
            const info = data.lookup(id);
            if (!info) return info;
            const dated = costOnDay(history.get(id), day);
            return dated === undefined ? info : { ...info, unitCost: dated === null ? null : new Prisma.Decimal(dated) };
          };
          lookups.set(lk, out);
        }
        return out;
      };
      const unitCost = (businessId: string, key: string | null, day: string, branchId: string | null): UnitCost => {
        if (!costAvailable || !key) return null;
        const ck = `${businessId}:${branchId ?? ''}:${key}:${day}`;
        if (costOf.has(ck)) return costOf.get(ck)!;
        const data = recipes.get(businessId);
        let out: UnitCost = null;
        const recipe = data?.menuByKey.get(key);
        if (recipe?.ignored) out = 'ignored';
        else if (data && recipe && recipe.lines.length) {
          const c = recipeCost(toShape(recipe), lookupOn(data, businessId, day, branchId));
          out = c.incomplete ? null : c.cost;
        } else if (data) {
          const opt = data.optionsByKey.get(key)?.[0];
          if (opt) {
            const c = recipeCost(toShape(opt.recipe), lookupOn(data, businessId, day, branchId));
            out = c.optionCosts[opt.optionId] ?? null;
          }
        }
        costOf.set(ck, out);
        return out;
      };

      // Reçete maliyeti işletmenin bugünkü ayarındadır; satışı başka birimde olan işletme varsa satış satırlarında verilmez.
      let salesCost = costAvailable;
      const groups: Record<'sale' | 'treat' | 'staff' | 'waste', PulseEntry[]> = { sale: [], treat: [], staff: [], waste: [] };
      if (salesBranches.length) {
        const rows = await tx.$queryRaw<{ business_id: string; branch_id: string | null; key: string | null; name: string; kind: 'sale' | 'treat' | 'staff'; day: string; qty: number; portions: number; list: number; revenue: number }[]>(Prisma.sql`
          WITH ${salesDays()},
          x AS (
            SELECT s.business_id, ${branchPriced.length ? Prisma.sql`CASE WHEN s.business_id = ANY(${branchPriced}::uuid[]) THEN s.branch_id END` : Prisma.sql`NULL::uuid`} AS branch_id, i.product_key AS key, i.name, s.business_date::text AS day,
              CASE WHEN NOT i.treat THEN 'sale' WHEN i.discount_name = ${STAFF_DISCOUNT_NAME} THEN 'staff' ELSE 'treat' END AS kind,
              CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END AS sign, i.quantity, CASE WHEN i.portion_milli IS NULL THEN i.quantity ELSE i.quantity * i.portion_milli / 1000 END AS portions,
              COALESCE(i.gross_total, ROUND(i.unit_price * i.quantity)::float8) AS list,
              CASE WHEN i.non_revenue OR i.treat THEN 0 ELSE i.total END AS revenue
            FROM w JOIN sales s ON s.branch_id = w.branch_id JOIN sale_items i ON i.sale_id = s.id
            WHERE s.status = 'COMPLETED' AND s.business_date BETWEEN w.d1 AND w.d2 AND ${soldBefore}
          )
          SELECT business_id, branch_id, key, MAX(name) AS name, kind, day,
            SUM(sign * quantity)::float8 AS qty, SUM(sign * portions)::float8 AS portions, SUM(sign * list)::float8 AS list, SUM(sign * revenue)::float8 AS revenue
          FROM x GROUP BY business_id, branch_id, key, kind, day, CASE WHEN key IS NULL THEN name END`);
        const settings = new Map(branches.map((b) => [b.businessId, b.currency]));
        salesCost &&= !settingDiffers(info, rows.map((r) => settings.get(r.business_id)!));
        for (const r of rows) {
          groups[r.kind].push({
            key: `${r.business_id}:${r.key ?? `ad:${r.name}`}`,
            name: r.name,
            quantity: num(r.qty),
            portions: num(r.portions),
            value: num(r.list),
            revenue: num(r.revenue),
            unitCost: unitCost(r.business_id, r.key, r.day, r.branch_id),
          });
        }
      }
      const wastes = branches.length
        ? await tx.stockWaste.groupBy({
            by: ['productId'],
            where: wasteWhere,
            _sum: { costAmount: true, quantity: true, baseQuantity: true },
            _count: { _all: true, costAmount: true },
          })
        : [];
      const wasteNames = wastes.length ? await tx.stockProduct.findMany({ where: { id: { in: wastes.map((w) => w.productId) } }, select: { id: true, name: true, listPrice: true } }) : [];
      const nameOf = new Map(wasteNames.map((n) => [n.id, n.name]));
      const listOf = new Map(wasteNames.map((n) => [n.id, n.listPrice]));
      for (const w of wastes) {
        groups.waste.push({
          key: `stok:${w.productId}`,
          name: nameOf.get(w.productId) ?? '',
          quantity: w._count._all,
          // Liste (satış) değeri: stok birimi miktarı × kartın liste fiyatı; liste fiyatı yoksa bilinmiyor.
          value: listOf.get(w.productId) ? Math.round(Number(w._sum.baseQuantity ?? 0) * listOf.get(w.productId)!) : null,
          // Kayıtlardan biri maliyetsizse ürünün zayi maliyeti eksiktir.
          totalCost: w._count.costAmount === w._count._all ? (w._sum.costAmount ?? 0) : null,
        });
      }
      const lines = [
        ...(salesBranches.length ? [pulseLine('sale', groups.sale, salesCost, true)] : []),
        pulseLine('waste', groups.waste, costAvailable),
        ...(salesBranches.length ? [pulseLine('treat', groups.treat, salesCost), pulseLine('staff', groups.staff, salesCost)] : []),
      ];
      // Zayi satırının adedi kayıt sayısıdır (birimler ürüne göre değişir).
      const coverage = costAvailable ? pulseCoverage((salesCost ? (['sale', 'waste', 'treat', 'staff'] as const) : (['waste'] as const)).map((kind) => ({ kind, entries: groups[kind] }))) : null;
      return {
        ...head,
        lines,
        coverage,
      };
    }, { snapshot: true });
  }

  // ---------------------------------------------------------------------------
  // İzinler ve doğum günleri
  // ---------------------------------------------------------------------------

  people(access: Access, q: HomeQuery, now = new Date()) {
    const leaveScope = access.scopeOf('LEAVE_APPROVE');
    const fileScope = access.scopeOf('PERSONNEL_VIEW');
    const canLeaves = !!leaveScope && leaveScope !== 'OWN';
    const canBirthdays = !!fileScope && fileScope !== 'OWN';
    return this.db.run(access, async (tx) => {
      await this.checkFilter(tx, q);
      const all = await activeBranches(tx);
      const inFilter = (bs: { id: string; businessId: string }[]) => (!q.branchId && !q.businessId) || bs.some((b) => (!q.branchId || b.id === q.branchId) && (!q.businessId || b.businessId === q.businessId));
      const timeZone = all.find((b) => b.id === q.branchId)?.timezone ?? all.find((b) => !q.businessId || b.businessId === q.businessId)?.timezone ?? DEFAULT_TZ;
      const today = dayIn(now, timeZone);
      const week = weekOf(mondayOf(today));
      const unitsCache = new Map<string, { all: boolean; branches: typeof all }>();
      const workplaces = async (ids: string[]) => {
        const missing = ids.filter((id) => !unitsCache.has(id));
        if (missing.length) {
          const units = await tx.membershipUnit.findMany({ where: { membershipId: { in: missing } }, select: { membershipId: true, businessId: true, branchId: true } });
          for (const id of missing) unitsCache.set(id, expandUnits(units.filter((u) => u.membershipId === id), all));
        }
        return (id: string) => unitsCache.get(id)!;
      };

      let leaves = null;
      if (canLeaves) {
        const rows = await tx.leaveRequest.findMany({
          where: {
            OR: [
              { status: 'APPROVED', startDate: { lte: fromDay(week.to) }, endDate: { gte: fromDay(week.from) } },
              { status: 'PENDING', endDate: { gte: fromDay(addDays(today, -30)) } },
            ],
          },
          include: { membership: { select: { status: true, user: { select: { fullName: true } } } } },
          orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
          take: 1000,
        });
        const wp = await workplaces([...new Set(rows.map((r) => r.membershipId))]);
        const visible = rows.filter((r) => r.membership.status === 'ACTIVE' && coversPerson(access, 'LEAVE_APPROVE', wp(r.membershipId)) && inFilter(wp(r.membershipId).branches));
        const view = (r: (typeof rows)[number]) => ({
          id: r.id,
          membershipId: r.membershipId,
          personName: r.membership.user.fullName,
          type: r.type,
          typeLabel: labelText(LEAVE_TYPE_LABEL[r.type]) ?? 'İzin',
          startDate: iso(r.startDate),
          endDate: iso(r.endDate),
          startTime: r.startMinute != null && r.endMinute != null ? clockText(r.startMinute) : null,
          endTime: r.startMinute != null && r.endMinute != null ? clockText(r.endMinute) : null,
          onLeaveToday: iso(r.startDate) <= today && iso(r.endDate) >= today,
          // u-pano: karttan karar; kendi talebine yalnız hesap sahibi karar verir (izin ucuyla aynı kural).
          canDecide: r.status === 'PENDING' && (r.membershipId !== access.membershipId || access.isOwner),
        });
        const approved = visible.filter((r) => r.status === 'APPROVED');
        const pending = visible.filter((r) => r.status === 'PENDING');
        leaves = {
          weekFrom: week.from,
          weekTo: week.to,
          approvedCount: approved.length,
          onLeaveToday: approved.filter((r) => iso(r.startDate) <= today && iso(r.endDate) >= today).length,
          approved: approved.slice(0, APPROVED_SHOWN).map(view),
          pendingCount: pending.length,
          pending: pending.slice(0, PENDING_SHOWN).map(view),
        };
      }

      let birthdays = null;
      if (canBirthdays) {
        const profiles = await tx.memberProfile.findMany({
          where: { birthDate: { not: null }, membership: { status: 'ACTIVE', leftOn: null } },
          select: { membershipId: true, birthDate: true, membership: { select: { user: { select: { fullName: true } } } } },
        });
        const soon = profiles.flatMap((pr) => {
          const n = nextBirthday(iso(pr.birthDate!), today, BIRTHDAY_DAYS);
          return n ? [{ membershipId: pr.membershipId, personName: pr.membership.user.fullName, ...n }] : [];
        });
        const wp = await workplaces(soon.map((s) => s.membershipId));
        const items = soon
          .filter((s) => coversPerson(access, 'PERSONNEL_VIEW', wp(s.membershipId)) && inFilter(wp(s.membershipId).branches))
          .sort((a, b) => a.inDays - b.inDays || a.personName.localeCompare(b.personName, 'tr'));
        // u-pano: bugün kutlananlar (bu kişinin bugün gönderdiği kutlamalar).
        const sent = await this.celebratedToday(tx, access, items.filter((s) => s.inDays === 0).map((s) => s.membershipId), dayStartIn(fromDay(today), timeZone));
        // Doğum yılı ve yaş bilerek verilmez: yalnız bu yılki günün tarihi.
        birthdays = {
          from: today,
          to: addDays(today, BIRTHDAY_DAYS - 1),
          items: items.map((s) => ({ ...s, canCelebrate: s.inDays === 0 && s.membershipId !== access.membershipId, celebrated: sent.has(s.membershipId) })),
        };
      }
      return { today, leaves, birthdays };
    });
  }

  /** Kişinin bugün (işletme gününün başından beri) kutlama gönderdiği üyelikler. */
  private async celebratedToday(tx: Tx, access: Access, ids: string[], since: Date): Promise<Set<string>> {
    if (!ids.length || !access.userId) return new Set();
    const rows = await tx.auditLog.findMany({
      where: { action: 'pano.birthday_celebrated', actorUserId: access.userId, entityType: 'Membership', entityId: { in: ids }, createdAt: { gte: since } },
      select: { entityId: true },
    });
    return new Set(rows.map((r) => r.entityId!));
  }

  /**
   * u-pano: doğum günü kartından kutlama bildirimi. Kural sunucuda:
   * kişinin dosyasını görme kapsamı (PERSONNEL_VIEW), doğum günü bugün
   * (işletme saat dilimiyle), kendine gönderilmez, aynı gönderen aynı kişiye
   * günde bir kez. Bildirim "Duyurular" kategorisindedir; kişi o kategoriyi
   * kapattıysa bildirim oluşmaz ve `delivered: false` döner.
   */
  celebrate(access: Access, membershipId: string, message: string | undefined, now = new Date()) {
    if (!access.has('PERSONNEL_VIEW')) throw new ForbiddenException('Personel dosyalarını görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const person = await tx.membership.findUnique({
        where: { id: membershipId },
        select: { id: true, status: true, leftOn: true, user: { select: { fullName: true } }, profile: { select: { birthDate: true } } },
      });
      if (!person || person.status !== 'ACTIVE' || person.leftOn) throw new NotFoundException('Kişi bulunamadı.');
      const all = await activeBranches(tx);
      const units = await tx.membershipUnit.findMany({ where: { membershipId }, select: { businessId: true, branchId: true } });
      const place = expandUnits(units, all);
      if (!coversPerson(access, 'PERSONNEL_VIEW', place)) throw new NotFoundException('Kişi bulunamadı.');
      if (membershipId === access.membershipId) throw new BadRequestException('Kendinize kutlama gönderemezsiniz.');
      const timeZone = place.branches[0]?.timezone ?? all[0]?.timezone ?? DEFAULT_TZ;
      const today = dayIn(now, timeZone);
      const birth = person.profile?.birthDate;
      if (!birth || nextBirthday(iso(birth), today, 1)?.inDays !== 0) throw new BadRequestException('Kutlama yalnız doğum günü bugün olan kişiye gönderilir.');
      const done = await this.celebratedToday(tx, access, [membershipId], dayStartIn(fromDay(today), timeZone));
      if (done.size) throw new ConflictException('Bu kişiye bugün kutlama gönderdiniz.');
      const sender = access.userId ? (await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } }))?.fullName : null;
      const text = message?.trim();
      const delivered = await notifyLocalized(this.notifications, tx, access.accountId, {
        kind: 'ANNOUNCEMENT_BIRTHDAY',
        title: (l) => t(l, 'Doğum gününüz kutlu olsun!'),
        body: text
          ? `${text}${sender ? ` · ${sender}` : ''}`
          : (l) => (sender ? t(l, '{ad} doğum gününüzü kutladı.', { ad: sender }) : t(l, 'Ekibiniz doğum gününüzü kutladı.')),
        entityType: 'MEMBER',
        entityId: membershipId,
        recipients: [membershipId],
      });
      await audit(tx, access, { action: 'pano.birthday_celebrated', entityType: 'Membership', entityId: membershipId, meta: { person: person.user.fullName } });
      return { delivered: delivered > 0 };
    });
  }

  // ---------------------------------------------------------------------------
  // Son muhasebe kayıtları
  // ---------------------------------------------------------------------------

  recentEntries(access: Access, q: HomeQuery, kind?: EntryKind) {
    const canInvoices = LEDGER_READERS.some((p) => access.has(p));
    const canExpenses = EXPENSE_READERS.some((p) => access.has(p));
    if (!canInvoices && !canExpenses) throw new ForbiddenException('Muhasebe kayıtlarını görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const filter = { businessId: q.businessId, branchId: q.branchId, includeArchived: true };
      const invBranches = canInvoices ? await visibleBranches(tx, access, LEDGER_READERS, filter) : [];
      const expBranches = canExpenses ? await visibleBranches(tx, access, EXPENSE_READERS, filter) : [];
      const [invoices, expenses] = await Promise.all([
        invBranches.length && kind !== 'EXPENSE'
          ? tx.ledgerInvoice.findMany({
              where: { branchId: { in: invBranches.map((b) => b.id) }, deletedAt: null, status: { not: 'CANCELLED' }, ...(kind ? { kind } : {}) },
              select: {
                id: true, kind: true, status: true, isReturn: true, documentNo: true, documentDate: true, grandTotal: true, description: true, createdAt: true, createdByName: true,
                party: { select: { name: true } }, branch: { select: { name: true } }, counterBranch: { select: { name: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: RECENT_LIMIT,
            })
          : [],
        expBranches.length && (!kind || kind === 'EXPENSE')
          ? tx.expense.findMany({
              // Faturadan doğan gider fatura satırıyla zaten listede.
              where: { branchId: { in: expBranches.map((b) => b.id) }, deletedAt: null, invoiceId: null },
              select: { id: true, businessDate: true, amount: true, description: true, supplierName: true, createdAt: true, createdByName: true, category: { select: { name: true } }, branch: { select: { name: true } } },
              orderBy: { createdAt: 'desc' },
              take: RECENT_LIMIT,
            })
          : [],
      ]);
      const direction = (kind: string, isReturn: boolean): 'in' | 'out' | 'none' => {
        const base = kind === 'SALES' || kind === 'COLLECTION' ? 'in' : kind === 'PURCHASE' || kind === 'PAYMENT' ? 'out' : 'none';
        if (!isReturn || base === 'none') return base;
        return base === 'in' ? 'out' : 'in';
      };
      const items = [
        ...invoices.map((i) => ({
          id: i.id,
          source: 'INVOICE' as const,
          kind: i.kind as string,
          kindLabel: `${INVOICE_KIND_LABEL[i.kind]}${i.isReturn ? ' (iade)' : ''}`,
          title: i.party?.name ?? i.counterBranch?.name ?? i.description ?? INVOICE_KIND_LABEL[i.kind],
          documentNo: i.documentNo,
          date: iso(i.documentDate),
          amount: i.grandTotal,
          direction: direction(i.kind, i.isReturn),
          status: i.status as string,
          statusLabel: labelText(INVOICE_STATUS_LABEL[i.status]),
          branchName: i.branch.name,
          createdByName: i.createdByName,
          createdAt: i.createdAt.toISOString(),
        })),
        ...expenses.map((e) => ({
          id: e.id,
          source: 'EXPENSE' as const,
          kind: 'EXPENSE',
          kindLabel: 'Gider',
          title: e.supplierName ?? e.description ?? e.category.name,
          documentNo: null,
          date: iso(e.businessDate),
          amount: e.amount,
          direction: 'out' as const,
          status: null,
          statusLabel: e.category.name,
          branchName: e.branch.name,
          createdByName: e.createdByName,
          createdAt: e.createdAt.toISOString(),
        })),
      ]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, RECENT_LIMIT);
      const kinds = ENTRY_KINDS.filter((k) => (k === 'EXPENSE' ? expBranches.length : invBranches.length) > 0);
      return { items, kinds, canInvoices: invBranches.length > 0, canExpenses: expBranches.length > 0 };
    });
  }
}
