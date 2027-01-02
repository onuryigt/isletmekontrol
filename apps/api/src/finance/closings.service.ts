import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { MAIL_SENDER, MailSender } from '../mail/mail';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses, membersCoveringBranch } from '../notifications/recipients';
import {
  closingFigures,
  ClosingVerdict,
  ClosingWarning,
  closingWarnings,
  dayOf,
  DENOMINATIONS,
  DenominationCount,
  denominationTotal,
  eachDay,
  hasTillData,
  LINE_KIND_LABEL,
  LineKind,
  MAX_CLOSING_RANGE_DAYS,
  normalizeDenominations,
  plusDays,
  REVENUE_SOURCE_LABEL,
  RevenueSource,
  SUBMIT_BACK_DAYS,
  systemByLine,
  tl,
  TillDay,
  VERDICT_LABEL,
} from './finance';
import {
  actorName,
  allBranches,
  businessToday,
  coveredBranch,
  dayEnd,
  dayKey,
  dayStart,
  dbDate,
  ensureCategories,
  expenseDays,
  financeRuns,
  FinBranch,
  mixedDay,
  LineRow,
  manualDays,
  ManualRow,
  mustDay,
  paymentLines,
  requireAny,
  resolveRange,
  revenueDays,
  tillDays,
  visibleBranches,
} from './finance-common';
import { openingDifferences } from '../pos/drawer/opening-difference';
import { carriedCollections, CarriedCollections, carriedView, withCarried } from './carried-collections';
import { closingSummaryMail } from './finance-mail';
import { BranchSettings, settingsOf } from './finance-setup.service';
import { ApproveClosingDto, BranchDayQueryDto, ClosingListQueryDto, RangeQueryDto, ReopenClosingDto, SaveClosingDto, SaveManualRevenueDto } from './finance.dto';
import { dayWindow } from '../pos/drawer/session-day';
import { t, translateText } from '../i18n/dictionary';
import { currentLanguage, recipientLanguages } from '../i18n/language';
import { unfinishedDays } from '../pos/drawer/days';
import { tmsg } from '../i18n/msg';
import { diffTextL, longDateL, shortDateL } from './finance-i18n';
import { labelText } from '../i18n/label-text';

const CLOSERS = ['CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT'] as const;
const SYSTEM_VIEWERS = ['FINANCE_VIEW', 'FINANCE_APPROVE'] as const;
const CLOSING_VIEWERS = ['FINANCE_VIEW', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE'] as const;

const STATUS_LABEL: Record<string, string> = {
  NOT_ENTERED: 'Girilmedi',
  DRAFT: 'Taslak',
  SUBMITTED: 'Onay bekliyor',
  APPROVED: 'Onaylandı',
  REOPENED: 'Yeniden açıldı',
};

const CLOSING_INCLUDE = { lines: { orderBy: { sortOrder: 'asc' as const } }, branch: { select: { name: true } } } satisfies Prisma.CashClosingInclude;
type ClosingRow = Prisma.CashClosingGetPayload<{ include: typeof CLOSING_INCLUDE }>;

interface DeclaredLine extends LineRow {
  declared: number;
}

interface SystemSide {
  source: RevenueSource;
  total: number;
  byLine: Map<string, number>;
  unallocated: number;
  receipts: number | null;
  carried?: CarriedCollections | null;
}

// POS kapanışında beyanı sonradan değiştirsek de gün sonu sistem tarafı sabit kalır.
export function posSnapshot(c?: Pick<ClosingRow, 'systemSnapshot'> | null) {
  const s = c?.systemSnapshot as unknown as { pos?: boolean; total: number; receipts: number; cashAdjustment: number; byLine: Record<string, number>; carriedCollections?: CarriedCollections;
    /** Kasada sayılmayıp sistem tutarıyla doldurulan pay ve kalemin o andaki beyanı; eski kayıtta yoktur. */
    undeclared?: Record<string, { amount: number; declared: number }> } | null;
  return s?.pos ? s : null;
}

/** Kalemin, kimse saymadığı için sistem tutarıyla doldurulan payı. Beyan sonradan değiştirildiyse kalemi artık bir kişi beyan etmiştir. */
export function undeclaredOf(c: Pick<ClosingRow, 'systemSnapshot'> | null | undefined, line: { id: string; declared: number }): number {
  const u = posSnapshot(c)?.undeclared?.[line.id];
  return u && u.declared === line.declared ? u.amount : 0;
}

export function posSystem(c?: Pick<ClosingRow, 'systemSnapshot'> | null): SystemSide | null {
  const s = posSnapshot(c);
  return s ? { source: 'TILL', total: s.total, receipts: s.receipts, byLine: new Map(Object.entries(s.byLine)), unallocated: 0, carried: s.carriedCollections ?? null } : null;
}

interface Snapshot {
  source: RevenueSource;
  total: number;
  /** Gönderildiği andaki günler arası adisyon tahsilatı. Eski kapanışlarda yoktur; okunuşları değişmez. */
  carriedCollections?: CarriedCollections;
}

const snapshotOf = (s: SystemSide | null): Snapshot => ({ source: s?.source ?? 'NONE', total: s?.total ?? 0, ...(s?.carried ? { carriedCollections: s.carried } : {}) });

const lockedClosing = (c?: Pick<ClosingRow, 'status'> | null) => c?.status === 'SUBMITTED' || c?.status === 'APPROVED';

/**
 * Panelden girilen kapanışın günler arası adisyon tahsilatı: gönderilmiş
 * kapanışta kaydedilen, taslakta ve henüz girilmemiş günde o anki tutar.
 * Satış ekranının kapanışında tutar `posSystem` ile gelir.
 */
export async function carriedOf(tx: Tx, branch: FinBranch, day: string, c: Pick<ClosingRow, 'status' | 'systemSnapshot'> | null, till: TillDay | undefined, now: Date): Promise<CarriedCollections | null> {
  if (posSnapshot(c)) return null;
  if (lockedClosing(c)) return storedCarried(c);
  return hasTillData(till) ? carriedCollections(tx, branch.id, await dayWindow(tx, branch, now, day)) : null;
}

export const storedCarried = (c?: Pick<ClosingRow, 'systemSnapshot'> | null) => (c?.systemSnapshot as unknown as Snapshot | null)?.carriedCollections ?? null;

const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim();
  return t || null;
};

function denominationsOf(json: unknown): DenominationCount[] {
  if (!Array.isArray(json)) return [];
  return json.filter((d): d is DenominationCount => !!d && typeof d === 'object' && Number.isInteger((d as DenominationCount).value)).map((d) => ({ value: d.value, count: d.count }));
}

/**
 * Karşılaştırılacak sistem tarafı. Elle ciro bu kapanışın kendi beyanından
 * kaydedildiyse (kasası olmayan işletme) karşılaştırma anlamsızdır: yok sayılır.
 * İki para biriminin toplamı da karşılaştırılmaz.
 */
function comparable(lines: LineRow[], till: TillDay | undefined, manual: ManualRow | undefined): SystemSide | null {
  if (mixedDay(till)) return null;
  const s = systemByLine(lines, till, manual);
  if (!s) return null;
  if (s.source === 'MANUAL' && manual?.origin === 'CLOSING') return null;
  return s;
}

/** Satırın birimi: günün satışlarınınki, satış yoksa işletmeninki; aynı gün birden çoksa null. */
const dayMoney = (b: FinBranch, till: TillDay | undefined) => {
  const currencies = till?.currencies?.length ? [...till.currencies].sort() : [b.currency];
  return { currency: currencies.length === 1 ? currencies[0] : null, currencies };
};

const closingLink = (branchId: string, day: string) => `/panel/finans/kasa-kapanisi?sube=${branchId}&gun=${day}`;

/** Gün sonu kasa kapanışı, elle günlük ciro, eksik gün takibi ve gün sonu e-postası. */
@Injectable()
export class ClosingsService {
  private readonly logger = new Logger('ClosingsService');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  // -------------------------------------------------------------------------
  // Elle günlük ciro (kasası bağlı olmayan işletmeler)
  // -------------------------------------------------------------------------

  manualRevenueList(access: Access, q: RangeQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['FINANCE_VIEW', 'FINANCE_MANAGE'], q);
      const today = branches.length ? businessToday(branches[0], this.now()) : dayOf(this.now());
      const range = resolveRange(q.from, q.to, today, 30);
      const useTill = access.moduleEnabled('SALES');
      const lookup = await revenueDays(tx, branches, range.from, range.to, useTill);
      const nameOf = new Map(branches.map((b) => [b.id, b]));
      const items = [...lookup.manual.entries()]
        .map(([key, m]) => {
          const [branchId, day] = key.split('|');
          const till = lookup.till.get(key);
          const ignored = lookup.of(branchId, day).manualIgnored;
          return {
            id: m.id,
            branchId,
            branchName: nameOf.get(branchId)?.name ?? '',
            businessDate: day,
            total: m.total,
            lines: m.lines,
            origin: m.origin,
            originLabel: labelText(m.origin === 'CLOSING' ? 'Kasa kapanışından' : 'Elle giriş'),
            note: m.note,
            enteredByName: m.enteredByName,
            updatedAt: m.updatedAt,
            /** O gün kasa verisi var: bu kayıt raporlarda sayılmaz. */
            ignored,
            tillNet: ignored && till ? till.net : null,
            canManage: access.coversBranch('FINANCE_MANAGE', nameOf.get(branchId)!),
          };
        })
        .sort((a, b) => (a.businessDate < b.businessDate ? 1 : a.businessDate > b.businessDate ? -1 : a.branchName.localeCompare(b.branchName, 'tr')));
      return {
        from: range.from,
        to: range.to,
        items,
        total: items.filter((i) => !i.ignored).reduce((a, i) => a + i.total, 0),
        ignoredCount: items.filter((i) => i.ignored).length,
        salesModuleOn: useTill,
        canCreate: branches.some((b) => access.coversBranch('FINANCE_MANAGE', b)),
      };
    });
  }

  /** Bir şube-günün elle ciro formu: kalemler, varsa kayıt ve o günün kasa verisi. */
  manualRevenueDay(access: Access, q: BranchDayQueryDto) {
    requireAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, q.branchId, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
      const day = mustDay(q.businessDate);
      const lines = await paymentLines(tx, access.accountId, branch.businessId);
      // Sürüm tutarlardan önce okunur: arada yazılırsa sürüm eski kalır ve kayıt reddedilir, yeni tutar ezilmez.
      const version = await tx.manualRevenue.findUnique({ where: { branchId_businessDate: { branchId: branch.id, businessDate: dbDate(day) } }, select: { updatedAt: true } });
      const manual = (await manualDays(tx, [branch.id], day, day)).get(dayKey(branch.id, day));
      const till = access.moduleEnabled('SALES') ? (await tillDays(tx, [branch], day, day)).get(dayKey(branch.id, day)) : undefined;
      const amountOf = new Map((manual?.lines ?? []).map((l) => [l.lineId, l.amount]));
      return {
        branchId: branch.id,
        branchName: branch.name,
        businessDate: day,
        exists: !!manual,
        version: version?.updatedAt ?? null,
        origin: manual?.origin ?? null,
        total: manual?.total ?? 0,
        note: manual?.note ?? null,
        lines: lines.map((l) => ({ lineId: l.id, name: l.name, kind: l.kind, amount: amountOf.get(l.id) ?? 0 })),
        tillNet: hasTillData(till) ? till.net : null,
        canManage: access.coversBranch('FINANCE_MANAGE', branch),
      };
    });
  }

  saveManualRevenue(access: Access, dto: SaveManualRevenueDto) {
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
      const day = mustDay(dto.businessDate);
      if (day > businessToday(branch, this.now())) throw new BadRequestException('İleri tarihli ciro girilemez.');
      const lines = await paymentLines(tx, access.accountId, branch.businessId);
      const byId = new Map(lines.map((l) => [l.id, l]));
      const seen = new Set<string>();
      const stored: { lineId: string; name: string; kind: LineKind; amount: number }[] = [];
      for (const l of dto.lines) {
        const def = byId.get(l.lineId);
        if (!def) throw new BadRequestException('Ödeme kalemi bu işletmeye ait değil ya da arşivlenmiş.');
        if (seen.has(l.lineId)) throw new BadRequestException('Aynı ödeme kalemi iki kez gönderildi.');
        seen.add(l.lineId);
        if (l.amount > 0) stored.push({ lineId: def.id, name: def.name, kind: def.kind, amount: l.amount });
      }
      const total = stored.reduce((a, l) => a + l.amount, 0);
      const name = await actorName(tx, access);
      const where = { branchId_businessDate: { branchId: branch.id, businessDate: dbDate(day) } };
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${['elle-ciro', branch.id, day].join(':')},0))`;
      const before = await tx.manualRevenue.findUnique({ where });
      if (dto.version !== undefined && (before?.updatedAt.getTime() ?? null) !== (dto.version === null ? null : new Date(dto.version).getTime())) {
        // Yanıtı kaybolan kaydın tekrarı: kayıt zaten istenen haldeyse ret yok.
        const amounts = (rows: { lineId: string; amount: number }[]) => rows.map((l) => `${l.lineId}:${l.amount}`).sort().join();
        const same = before?.origin === 'MANUAL' && before.note === clean(dto.note) && amounts(before.lines as unknown as typeof stored) === amounts(stored);
        if (!same) throw new ConflictException({ statusCode: 409, code: 'REVENUE_CHANGED', message: 'Bu günün cirosu siz yazarken değişti. Hiçbir şey kaydedilmedi. Güncel tutarları görmek için pencereyi kapatıp yeniden açın.' });
      }
      const data = { origin: 'MANUAL' as const, total, lines: stored as unknown as Prisma.InputJsonValue, note: clean(dto.note), enteredById: access.membershipId, enteredByName: name };
      const row = await tx.manualRevenue.upsert({ where, create: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, businessDate: dbDate(day), ...data }, update: data });
      await audit(tx, access, {
        action: 'finance.manual_revenue_saved',
        entityType: 'MANUAL_REVENUE',
        entityId: row.id,
        meta: { branchName: branch.name, businessDate: day, total, previousTotal: before?.total ?? null },
      });
      const till = access.moduleEnabled('SALES') ? (await tillDays(tx, [branch], day, day)).get(dayKey(branch.id, day)) : undefined;
      const hasTill = hasTillData(till);
      return {
        id: row.id,
        branchId: branch.id,
        businessDate: day,
        total,
        lines: stored,
        note: row.note,
        /** O gün kasa verisi var: elle ciro raporlarda sayılmaz (çift sayım olmaz). */
        ignored: hasTill,
        tillNet: hasTill ? till!.net : null,
      };
    });
  }

  removeManualRevenue(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.manualRevenue.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Ciro kaydı bulunamadı.');
      const branch = await coveredBranch(tx, access, row.branchId, ['FINANCE_MANAGE']);
      await tx.manualRevenue.delete({ where: { id } });
      await audit(tx, access, { action: 'finance.manual_revenue_deleted', entityType: 'MANUAL_REVENUE', entityId: id, meta: { branchName: branch.name, businessDate: dayOf(row.businessDate), total: row.total, origin: row.origin } });
    });
  }

  // -------------------------------------------------------------------------
  // Kasa kapanışı
  // -------------------------------------------------------------------------

  /** Kapanışta gösterilecek kalemler: işletmenin açık kalemleri + kapanışta kayıtlı olup sonradan arşivlenenler. */
  private mergeLines(active: LineRow[], closing: ClosingRow | null): DeclaredLine[] {
    const declaredOf = new Map((closing?.lines ?? []).map((l) => [l.lineId, l.declaredAmount]));
    const out: DeclaredLine[] = active.map((l) => ({ ...l, declared: declaredOf.get(l.id) ?? 0 }));
    for (const l of closing?.lines ?? []) {
      if (!active.some((a) => a.id === l.lineId)) {
        out.push({ id: l.lineId, name: l.name, kind: l.kind as LineKind, labelMatch: l.labelMatch, sortOrder: 1000 + l.sortOrder, archived: true, declared: l.declaredAmount });
      }
    }
    return out;
  }

  private async warnings(tx: Tx, branch: FinBranch, day: string, settings: BranchSettings, useTill: boolean, till: TillDay | undefined, manual: ManualRow | undefined): Promise<ClosingWarning[]> {
    const sources = useTill
      ? await tx.salesSource.findMany({
          where: { businessId: branch.businessId, archivedAt: null, OR: [{ branchId: branch.id }, { branchId: null }] },
          select: { name: true, kind: true, lastDataAt: true },
        })
      : [];
    const hasTillSales = hasTillData(till);
    const mixed: ClosingWarning[] = [];
    if (mixedDay(till)) mixed.push({ code: 'MIXED_CURRENCY', message: tmsg('Bu günde birden çok para birimiyle satış var ({birimler}). Sistem tutarı ve fark hesaplanmadı.', { birimler: till!.currencies!.join(', ') }), blocksApproval: false });
    const pos = await posOfflineWarnings(tx, branch, day, this.now());
    // Uyarı kaydedilmez; ekrana isteğin dilinde gider.
    return [...closingWarnings({
      now: this.now(),
      dayEnd: dayEnd(branch, day),
      salesModuleOn: useTill,
      liveSources: sources.filter((s) => s.kind !== 'FILE').map((s) => ({ name: s.name, lastDataAt: s.lastDataAt })),
      hasAnySource: sources.length > 0,
      hasTillSales,
      manualIgnored: hasTillSales && !!manual,
      staleAfterHours: settings.staleAfterHours,
    }), ...mixed, ...pos].map((w) => ({ ...w, message: translateText(currentLanguage(), w.message) }));
  }

  private perms(access: Access, branch: { id: string; businessId: string }) {
    return {
      canSubmit: access.coversBranch('CASH_CLOSE_SUBMIT', branch) || access.coversBranch('CASH_CLOSE_EDIT', branch),
      canEdit: access.coversBranch('CASH_CLOSE_EDIT', branch),
      canApprove: access.coversBranch('FINANCE_APPROVE', branch),
      canDelete: access.coversBranch('CASH_CLOSE_DELETE', branch),
      canManageExpenses: access.coversBranch('FINANCE_MANAGE', branch),
      /** Sistem tutarını ve farkı görür mü? Yalnızca kapanış giren kişi görmez (kör beyan). */
      seesSystem: SYSTEM_VIEWERS.some((p) => access.coversBranch(p, branch)),
    };
  }

  private view(c: ClosingRow, lines: DeclaredLine[], system: SystemSide | null, cashExpenses: number, tolerance: number, sees: boolean) {
    const f = closingFigures(
      { openingFloat: c.openingFloat + (posSnapshot(c)?.cashAdjustment ?? 0), countedCash: c.countedCash, carryOver: c.carryOver, cashExpenses, lines: lines.map((l) => ({ lineId: l.id, kind: l.kind, declared: l.declared })) },
      system,
      tolerance,
    );
    const figureOf = new Map(f.lines.map((l) => [l.lineId, l]));
    const snapshot = c.systemSnapshot as unknown as Snapshot | null;
    const undeclared = new Map(lines.map((l) => [l.id, sees ? undeclaredOf(c, l) : 0]));
    const locked = lockedClosing(c);
    return {
      id: c.id,
      businessId: c.businessId,
      branchId: c.branchId,
      branchName: c.branch.name,
      businessDate: dayOf(c.businessDate),
      status: c.status as string,
      statusLabel: labelText(STATUS_LABEL[c.status]),
      openingFloat: c.openingFloat,
      cashAdjustment: posSnapshot(c)?.cashAdjustment ?? 0,
      denominations: denominationsOf(c.denominations),
      countedCash: c.countedCash,
      carryOver: c.carryOver,
      handedOver: f.handedOver,
      cashExpenses,
      cashDeclared: f.cashDeclared,
      declaredTotal: f.declaredTotal,
      note: c.note,
      countSessionId: c.countSessionId,
      createdByName: c.createdByName,
      submittedAt: c.submittedAt,
      submittedByName: c.submittedByName,
      approvedAt: c.approvedAt,
      approvedByName: c.approvedByName,
      reopenedAt: c.reopenedAt,
      reopenedByName: c.reopenedByName,
      reopenReason: c.reopenReason,
      staleOverrideReason: sees ? c.staleOverrideReason : null,
      lines: lines.map((l) => ({
        lineId: l.id,
        name: l.name,
        kind: l.kind,
        kindLabel: labelText(LINE_KIND_LABEL[l.kind]),
        archived: l.archived,
        declared: figureOf.get(l.id)!.declared,
        system: sees ? figureOf.get(l.id)!.system : null,
        /** Kalemin bütünü sayılmadıysa fark yoktur denemez: boştur. */
        diff: sees && !(undeclared.get(l.id) && undeclared.get(l.id) === l.declared) ? figureOf.get(l.id)!.diff : null,
        /** Beyanın, kimse saymadığı için sistem tutarıyla doldurulan payı. */
        undeclared: undeclared.get(l.id)!,
      })),
      system: sees && system ? { source: system.source, sourceLabel: labelText(REVENUE_SOURCE_LABEL[system.source]), total: system.total, receipts: system.receipts, unallocated: system.unallocated } : null,
      /** Günler arası adisyon tahsilatı: fark, beyan − (sistem toplamı + `total`). */
      carriedCollections: sees ? carriedView(system?.carried) : null,
      totalDiff: sees ? f.totalDiff : null,
      undeclaredTotal: [...undeclared.values()].reduce((a, x) => a + x, 0),
      verdict: (sees ? f.verdict : null) as ClosingVerdict | null,
      verdictLabel: sees ? labelText(VERDICT_LABEL[f.verdict]) : null,
      /** Gönderildikten sonra sistem tutarı değişti (ör. geç gelen satış). */
      systemChanged: sees && locked && !!snapshot && (snapshot.total !== (system?.total ?? 0) || snapshot.source !== (system?.source ?? 'NONE')),
      _figures: f,
    };
  }

  private strip<T extends { _figures: unknown }>(v: T): Omit<T, '_figures'> {
    const { _figures: _omit, ...rest } = v;
    void _omit;
    return rest;
  }

  /**
   * Bir şube-günün kapanışla ilgili bütün verisi. Kaydederken (`saving`) günler
   * arası tahsilat yeniden hesaplanır: gönderildikten sonra alınan ödeme de sayılır.
   */
  private async dayData(tx: Tx, accountId: string, branch: FinBranch, day: string, useTill: boolean, saving = false) {
    const [settingsMap, active, closing, expenses, tills, manuals] = [
      await settingsOf(tx, [branch.id]),
      await paymentLines(tx, accountId, branch.businessId),
      await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: branch.id, businessDate: dbDate(day) } }, include: CLOSING_INCLUDE }),
      await tx.expense.findMany({
        where: { branchId: branch.id, businessDate: dbDate(day), deletedAt: null, paymentMethod: 'CASH_REGISTER' },
        include: { category: { select: { name: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      useTill ? await tillDays(tx, [branch], day, day) : new Map<string, TillDay>(),
      await manualDays(tx, [branch.id], day, day),
    ];
    const settings = settingsMap.get(branch.id)!;
    const posOpen = !posSnapshot(closing) && await tx.posTicket.count({ where: { branchId: branch.id, status: 'OPEN', openedAt: { lt: dayEnd(branch, day) } } });
    const till = tills.get(dayKey(branch.id, day));
    const manual = manuals.get(dayKey(branch.id, day));
    const lines = this.mergeLines(active, closing);
    return {
      settings,
      closing,
      lines,
      expenses,
      cashExpenses: expenses.reduce((a, e) => a + e.amount, 0),
      till,
      manual,
      system: posSystem(closing) ?? withCarried(comparable(lines, till, manual), await carriedOf(tx, branch, day, saving ? null : closing, till, this.now()), lines),
      warnings: posSnapshot(closing) ? [] : [
        ...(posOpen ? [{ code: 'POS_OPEN' as const, message: t(currentLanguage(), 'Açık adisyon sayısı {n}. Önce satış ekranında kapatın.', { n: posOpen }), blocksApproval: true }] : []),
        ...await this.warnings(tx, branch, day, settings, useTill, till, manual),
      ],
    };
  }

  /** Kapanış formu: önceden doldurulmuş değerler, günün kasa giderleri, uyarılar ve (yetkiliyse) sistem tutarları. */
  form(access: Access, q: BranchDayQueryDto) {
    requireAny(access, CLOSING_VIEWERS);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, q.branchId, CLOSING_VIEWERS);
      const day = mustDay(q.businessDate);
      const today = businessToday(branch, this.now());
      if (day > today) throw new BadRequestException('İleri tarihli kapanış açılamaz.');
      const p = this.perms(access, branch);
      const d = await this.dayData(tx, access.accountId, branch, day, access.moduleEnabled('SALES'));

      // Açılış tutarı önerisi: önceki kapanışın devreden kasası, yoksa kör sayım şablonundaki kasa avansı.
      let opening: { amount: number; source: 'PREVIOUS_CLOSING' | 'COUNT_TEMPLATE' | 'NONE'; previousDate: string | null } = { amount: 0, source: 'NONE', previousDate: null };
      const prev = await tx.cashClosing.findFirst({ where: { branchId: branch.id, businessDate: { lt: dbDate(day) } }, orderBy: { businessDate: 'desc' }, select: { carryOver: true, businessDate: true } });
      if (prev) opening = { amount: prev.carryOver, source: 'PREVIOUS_CLOSING', previousDate: dayOf(prev.businessDate) };
      else {
        const item = await tx.countTemplateItem.findFirst({
          where: { kind: 'CASH', archivedAt: null, openingAmount: { not: null }, template: { archivedAt: null, businessId: branch.businessId, OR: [{ branchId: branch.id }, { branchId: null }] } },
          orderBy: { createdAt: 'asc' },
          select: { openingAmount: true },
        });
        if (item?.openingAmount) opening = { amount: item.openingAmount, source: 'COUNT_TEMPLATE', previousDate: null };
      }

      // Kör sayım (33. aşama): o günün etkin sayımındaki nakit ve kasadan çıkanlar.
      const session = await tx.countSession.findFirst({
        where: { branchId: branch.id, businessDate: dbDate(day), status: 'ACTIVE' },
        orderBy: { submittedAt: 'desc' },
        include: { entries: { where: { kind: 'CASH' } } },
      });
      const cashEntries = session?.entries.filter((e) => e.countedAmount !== null) ?? [];
      const blindCount =
        session && cashEntries.length
          ? {
              sessionId: session.id,
              countedCash: cashEntries.reduce((a, e) => a + (e.countedAmount ?? 0), 0),
              countedByName: session.countedByName,
              submittedAt: session.submittedAt,
              cashOuts: cashEntries.flatMap((e) => (Array.isArray(e.cashOuts) ? (e.cashOuts as { amount?: number; note?: string }[]) : [])).map((o) => ({ amount: Number(o.amount) || 0, note: o.note ?? null })),
            }
          : null;

      await ensureCategories(tx, access.accountId, branch.businessId);
      const categories = p.canSubmit || p.canManageExpenses ? await tx.expenseCategory.findMany({ where: { businessId: branch.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true } }) : [];

      const closing = d.closing ? this.strip(this.view(d.closing, d.lines, d.system, d.cashExpenses, d.settings.closingTolerance, p.seesSystem)) : null;
      const onlySubmitter = !access.coversBranch('CASH_CLOSE_EDIT', branch);
      return {
        branch: { id: branch.id, name: branch.name, businessId: branch.businessId, businessName: branch.businessName },
        businessDate: day,
        today,
        closing,
        lines: d.lines.map((l) => ({ lineId: l.id, name: l.name, kind: l.kind, kindLabel: labelText(LINE_KIND_LABEL[l.kind]), archived: l.archived, declared: l.declared })),
        opening,
        cashExpenses: d.expenses.map((e) => ({
          id: e.id,
          categoryId: e.categoryId,
          categoryName: e.category.name,
          description: e.description,
          supplierName: e.supplierName,
          amount: e.amount,
          createdByName: e.createdByName,
          canManage: (p.canManageExpenses && e.source !== 'POS') || (e.source === 'CLOSING' && e.createdById === access.membershipId && p.canSubmit),
        })),
        cashExpensesTotal: d.cashExpenses,
        expenseCategories: categories,
        blindCount,
        /** Paket servis (sistem, yalnız bilgi): iş günündeki kapanmış paket siparişleri kanal kanal; kasa toplamına katılmaz. */
        deliveries: p.seesSystem ? await deliveryChannels(tx, branch.id, day) : [],
        system: p.seesSystem && d.system ? { source: d.system.source, sourceLabel: labelText(REVENUE_SOURCE_LABEL[d.system.source]), total: d.system.total, receipts: d.system.receipts, unallocated: d.system.unallocated } : null,
        carriedCollections: p.seesSystem ? carriedView(d.system?.carried) : null,
        /** Kasada bırakılandan farklı tutarla açılan kasalar; yalnız bilgi, farka girmez. */
        openingDifferences: p.seesSystem ? (await openingDifferences(tx, [branch.id], day, day)).get(dayKey(branch.id, day)) ?? [] : null,
        /** Kasa verisi ve elle ciro yoksa beyan günün cirosu olarak kaydedilebilir. */
        canSaveAsRevenue: !d.till && (!d.manual || d.manual.origin === 'CLOSING'),
        revenueFromClosing: d.manual?.origin === 'CLOSING',
        warnings: d.warnings,
        tolerance: d.settings.closingTolerance,
        denominations: DENOMINATIONS,
        permissions: {
          ...p,
          /** Bu gün için kapanış girebilir ya da düzeltebilir mi (duruma ve geriye dönük sınıra göre). */
          canWrite:
            p.canSubmit &&
            !branch.archived &&
            (!posSnapshot(d.closing) || p.canEdit) &&
            d.closing?.status !== 'APPROVED' &&
            (d.closing?.status !== 'SUBMITTED' || p.canEdit) &&
            (!onlySubmitter || day >= plusDays(today, -SUBMIT_BACK_DAYS)),
        },
      };
    });
  }

  /** Kapanışı kaydeder: taslak ya da "say ve gönder". Gönderilmiş kapanışı yalnızca düzenleme yetkisi olan değiştirir. */
  save(access: Access, dto: SaveClosingDto) {
    requireAny(access, CLOSERS);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, CLOSERS, { active: true });
      const day = mustDay(dto.businessDate);
      const today = businessToday(branch, this.now());
      if (day > today) throw new BadRequestException('İleri tarihli kapanış girilemez.');
      const canEdit = access.coversBranch('CASH_CLOSE_EDIT', branch);
      if (!canEdit && day < plusDays(today, -SUBMIT_BACK_DAYS)) {
        throw new ForbiddenException(tmsg('En fazla {days} gün geriye kapanış girebilirsiniz. Daha eski gün için düzenleme yetkisi gerekir.', { days: SUBMIT_BACK_DAYS }));
      }
      const useTill = access.moduleEnabled('SALES');
      const d = await this.dayData(tx, access.accountId, branch, day, useTill, true);
      const existing = d.closing;
      if (d.warnings.some(w => w.code === 'POS_OPEN')) throw new ConflictException('Önce açık adisyonları kapatın.');
      if (await tx.posDrawerSession.findFirst({ where: { branchId: branch.id, businessDate: dbDate(day), closedAt: null } })) {
        throw new ConflictException('Kasayı önce satış ekranında kapatın.');
      }
      if ((await unfinishedDays(tx, access.accountId, [branch.id])).some(u => u.businessDate === day)) {
        throw new ConflictException('Önce satış ekranında gün sonunu alın.');
      }
      if (posSnapshot(existing) && !canEdit) throw new ForbiddenException('Kapanış düzenleme yetkisi gerekli.');
      if (existing?.status === 'APPROVED') throw new ConflictException('Bu kapanış onaylandı. Değiştirmek için önce yeniden açılmalı.');
      const editingSubmitted = existing?.status === 'SUBMITTED';
      if (editingSubmitted && !canEdit) throw new ForbiddenException('Gönderilmiş kapanışı düzenleme yetkiniz yok.');

      const denominations = normalizeDenominations(dto.denominations);
      if (!denominations) throw new BadRequestException('Banknot sayımı geçersiz.');
      if (!denominations.length && dto.countedCash === undefined) throw new BadRequestException('Sayılan nakdi ya da banknot sayımını girin.');
      const countedCash = denominations.length ? denominationTotal(denominations) : dto.countedCash!;
      if (dto.carryOver > countedCash) throw new BadRequestException('Devreden kasa, sayılan nakitten büyük olamaz.');

      const { seesSystem } = this.perms(access, branch);
      const byId = new Map(d.lines.map((l) => [l.id, l]));
      const declaredOf = new Map<string, number>();
      for (const l of dto.lines) {
        const def = byId.get(l.lineId);
        if (!def) throw new BadRequestException('Ödeme kalemi bu işletmeye ait değil ya da arşivlenmiş.');
        if (def.kind === 'CASH') throw new BadRequestException('Nakit kalemi sayımdan hesaplanır; ayrıca beyan edilmez.');
        if (declaredOf.has(l.lineId)) throw new BadRequestException('Aynı ödeme kalemi iki kez gönderildi.');
        // Önceki günün iadesi kalemi eksiye düşürür: kayıttaki tutar ya da sistem tutarını görenin yazdığı, sistemdekiyle aynı tutar kabul edilir.
        if (l.declared < 0 && l.declared !== def.declared && !(seesSystem && l.declared === d.system?.byLine.get(l.lineId))) throw new BadRequestException('Kalem beyanı eksi olamaz.');
        declaredOf.set(l.lineId, l.declared);
      }
      // Arşivlenmiş kalem yalnızca daha önce beyan edildiyse ve hâlâ tutarı varsa saklanır.
      const lines: DeclaredLine[] = d.lines.map((l) => ({ ...l, declared: declaredOf.get(l.id) ?? 0 })).filter((l) => !l.archived || l.declared !== 0);

      let countSessionId: string | null = null;
      if (dto.countSessionId) {
        const s = await tx.countSession.findFirst({ where: { id: dto.countSessionId, branchId: branch.id, businessDate: dbDate(day), status: 'ACTIVE' }, select: { id: true } });
        if (!s) throw new BadRequestException('Kör sayım bu şube ve güne ait değil ya da iptal edilmiş.');
        countSessionId = s.id;
      }

      const submit = !!dto.submit || editingSubmitted;
      if (dto.submit && !editingSubmitted) {
        const blocking = d.warnings.filter((w) => w.code === 'DAY_OPEN' || w.code === 'STALE_DATA' || w.code === 'POS_OFFLINE_QUEUE');
        if (blocking.length && !dto.acknowledgeWarnings) {
          throw new ConflictException({ statusCode: 409, code: 'CLOSING_WARNINGS', message: blocking[0].message, warnings: blocking.map((w) => ({ code: w.code, message: w.message })) });
        }
      }

      const figures = closingFigures(
        { openingFloat: dto.openingFloat + (posSnapshot(existing)?.cashAdjustment ?? 0), countedCash, carryOver: dto.carryOver, cashExpenses: d.cashExpenses, lines: lines.map((l) => ({ lineId: l.id, kind: l.kind, declared: l.declared })) },
        d.system,
        d.settings.closingTolerance,
      );
      const name = await actorName(tx, access);
      const now = this.now();
      const snapshot: Snapshot | null = submit ? snapshotOf(d.system) : null;
      const data = {
        openingFloat: dto.openingFloat,
        denominations: denominations as unknown as Prisma.InputJsonValue,
        countedCash,
        carryOver: dto.carryOver,
        cashExpenses: d.cashExpenses,
        note: clean(dto.note),
        countSessionId,
        status: submit ? ('SUBMITTED' as const) : existing?.status === 'REOPENED' ? ('REOPENED' as const) : ('DRAFT' as const),
        ...(submit && !editingSubmitted ? { submittedAt: now, submittedById: access.membershipId, submittedByName: name } : {}),
        ...(submit ? { systemSnapshot: (posSnapshot(existing) ?? snapshot) as unknown as Prisma.InputJsonValue } : {}),
      };
      const saved = existing
        ? await tx.cashClosing.update({ where: { id: existing.id }, data })
        : await tx.cashClosing.create({
            data: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, businessDate: dbDate(day), createdById: access.membershipId, createdByName: name, ...data },
          });
      await tx.cashClosingLine.deleteMany({ where: { closingId: saved.id } });
      await tx.cashClosingLine.createMany({
        data: lines.map((l, i) => ({
          accountId: access.accountId,
          closingId: saved.id,
          lineId: l.id,
          name: l.name,
          kind: l.kind,
          labelMatch: l.labelMatch,
          sortOrder: i,
          declaredAmount: l.kind === 'CASH' ? figures.cashDeclared : l.declared,
        })),
      });

      // Kasası olmayan işletme: beyan günün cirosu olarak kaydedilir (kasa verisi ya da elle giriş varsa dokunulmaz).
      const hasTill = hasTillData(d.till);
      const wantsRevenue = dto.saveAsRevenue === undefined ? d.manual?.origin === 'CLOSING' : dto.saveAsRevenue;
      if (submit && wantsRevenue && !hasTill && figures.declaredTotal >= 0 && (!d.manual || d.manual.origin === 'CLOSING')) {
        const revLines = lines.map((l) => ({ lineId: l.id, name: l.name, kind: l.kind, amount: l.kind === 'CASH' ? figures.cashDeclared : l.declared })).filter((l) => l.amount > 0);
        const rev = { origin: 'CLOSING' as const, total: figures.declaredTotal, lines: revLines as unknown as Prisma.InputJsonValue, note: null, enteredById: access.membershipId, enteredByName: name };
        await tx.manualRevenue.upsert({
          where: { branchId_businessDate: { branchId: branch.id, businessDate: dbDate(day) } },
          create: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, businessDate: dbDate(day), ...rev },
          update: rev,
        });
      } else if (submit && dto.saveAsRevenue === false && d.manual?.origin === 'CLOSING') {
        await tx.manualRevenue.delete({ where: { id: d.manual.id } });
      }

      const carried = d.system?.carried?.total ?? 0;
      const meta = {
        branchName: branch.name,
        businessDate: day,
        countedCash,
        openingFloat: dto.openingFloat,
        carryOver: dto.carryOver,
        declaredTotal: figures.declaredTotal,
        systemTotal: figures.systemTotal,
        ...(carried ? { carriedTotal: carried } : {}),
        totalDiff: figures.totalDiff,
        acknowledgedWarnings: dto.submit && dto.acknowledgeWarnings ? d.warnings.map((w) => w.code) : [],
        ...(editingSubmitted && existing ? { before: { countedCash: existing.countedCash, openingFloat: existing.openingFloat, carryOver: existing.carryOver } } : {}),
      };
      await audit(tx, access, {
        action: editingSubmitted ? 'finance.closing_edited' : submit ? 'finance.closing_submitted' : 'finance.closing_saved',
        entityType: 'CASH_CLOSING',
        entityId: saved.id,
        meta,
      });

      if (submit && !editingSubmitted) {
        const approvers = await membersCoveringBranch(tx, access.accountId, 'FINANCE_APPROVE', branch);
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'FINANCE_CLOSING_SUBMITTED',
          title: (lang) => t(lang, 'Kasa kapanışı onay bekliyor: {branch}', { branch: branch.name }),
          body: (lang) =>
            figures.totalDiff === null
              ? t(lang, '{date} günü kapanışını {name} gönderdi. Beyan {declared}; karşılaştırılacak sistem verisi yok.', { date: shortDateL(lang, day), name, declared: tl(figures.declaredTotal) })
              : t(lang, carried
                  ? '{date} günü kapanışını {name} gönderdi. Beyan {declared}, sistem {system}, günler arası adisyon tahsilatı {carried}: {diff}.'
                  : '{date} günü kapanışını {name} gönderdi. Beyan {declared}, sistem {system}: {diff}.', {
                  date: shortDateL(lang, day),
                  name,
                  declared: tl(figures.declaredTotal),
                  system: tl(figures.systemTotal ?? 0),
                  ...(carried ? { carried: tl(carried) } : {}),
                  diff: diffTextL(lang, figures.totalDiff),
                }),
          entityType: 'CASH_CLOSING',
          entityId: saved.id,
          link: closingLink(branch.id, day),
          branchId: branch.id,
          recipients: approvers,
          exclude: access.membershipId,
        });
        if (d.settings.dailyEmailEnabled && !saved.summaryEmailSentAt) {
          await this.queueSummaryMail(tx, access.accountId, branch, day, saved.id, {
            submittedByName: name,
            declaredTotal: figures.declaredTotal,
            undeclared: lines.reduce((a, l) => a + undeclaredOf(existing, l), 0),
            lines: lines.map((l) => ({ name: l.name, declared: l.kind === 'CASH' ? figures.cashDeclared : l.declared })),
            cashExpenses: d.cashExpenses,
            countedCash,
            carryOver: dto.carryOver,
            handedOver: figures.handedOver,
            systemTotal: figures.systemTotal,
            carried,
            totalDiff: figures.totalDiff,
            systemSourceLabel: d.system ? REVENUE_SOURCE_LABEL[d.system.source] : null,
            note: clean(dto.note),
          });
        }
      }

      const fresh = await tx.cashClosing.findUniqueOrThrow({ where: { id: saved.id }, include: CLOSING_INCLUDE });
      const after = await this.dayData(tx, access.accountId, branch, day, useTill);
      return this.strip(this.view(fresh, after.lines, after.system, after.cashExpenses, after.settings.closingTolerance, this.perms(access, branch).seesSystem));
    });
  }

  /** Gün sonu özeti e-postası: şubeyi kapsayan ve e-postası doğrulanmış gider görüntüleyicilerine, bir kez. */
  private async queueSummaryMail(
    tx: Tx,
    accountId: string,
    branch: FinBranch,
    day: string,
    closingId: string,
    figures: Omit<Parameters<typeof closingSummaryMail>[0], 'name' | 'branchName' | 'businessName' | 'dateLabel' | 'link'>,
  ) {
    const memberIds = (await memberAccesses(tx, accountId)).filter((a) => a.coversBranch('FINANCE_VIEW', branch)).map((a) => a.membershipId);
    const members = memberIds.length
      ? await tx.membership.findMany({ where: { id: { in: memberIds }, status: 'ACTIVE' }, select: { userId: true, user: { select: { email: true, fullName: true, emailVerifiedAt: true } } } })
      : [];
    const recipients = members.filter((m) => m.user.email && m.user.emailVerifiedAt).map((m) => ({ to: m.user.email!, name: m.user.fullName, userId: m.userId }));
    await tx.cashClosing.update({ where: { id: closingId }, data: { summaryEmailSentAt: this.now() } });
    if (!recipients.length) return;
    const langs = await recipientLanguages(tx, accountId, recipients.map((r) => r.userId));
    const mails = recipients.map((r) => {
      const lang = langs.get(r.userId) ?? 'tr';
      return {
        to: r.to,
        ...closingSummaryMail({ ...figures, name: r.name, branchName: branch.name, businessName: branch.businessName, dateLabel: longDateL(lang, day), link: closingLink(branch.id, day) }, lang),
      };
    });
    // Kayıt kesinleşince gönder: işlem geri alınırsa e-posta gitmez.
    onCommit(async () => {
      for (const m of mails) {
        try {
          await this.mail.send(m);
        } catch (e) {
          this.logger.warn(`Gün sonu özeti gönderilemedi: ${(e as Error).message}`);
        }
      }
    });
  }

  private async loadClosing(tx: Tx, access: Access, id: string, perms: readonly ('FINANCE_VIEW' | 'FINANCE_APPROVE' | 'CASH_CLOSE_SUBMIT' | 'CASH_CLOSE_EDIT' | 'CASH_CLOSE_DELETE')[]) {
    const c = await tx.cashClosing.findUnique({ where: { id }, include: CLOSING_INCLUDE });
    if (!c) throw new NotFoundException('Kasa kapanışı bulunamadı.');
    const branch = await coveredBranch(tx, access, c.branchId, perms);
    return { c, branch, day: dayOf(c.businessDate) };
  }

  detail(access: Access, id: string) {
    requireAny(access, CLOSING_VIEWERS);
    return this.db.run(access, async (tx) => {
      const { c, branch, day } = await this.loadClosing(tx, access, id, CLOSING_VIEWERS);
      const d = await this.dayData(tx, access.accountId, branch, day, access.moduleEnabled('SALES'));
      const p = this.perms(access, branch);
      return { ...this.strip(this.view(c, d.lines, d.system, d.cashExpenses, d.settings.closingTolerance, p.seesSystem)), warnings: d.warnings, permissions: p };
    });
  }

  /**
   * Onaylar. Gün hâlâ açıksa onaylanamaz. Kasa verisi bayatsa yalnızca
   * gerekçeyle (`overrideStale`) onaylanır; gerekçe işlem kaydına yazılır.
   */
  approve(access: Access, id: string, dto: ApproveClosingDto) {
    return this.db.run(access, async (tx) => {
      const { c, branch, day } = await this.loadClosing(tx, access, id, ['FINANCE_APPROVE']);
      if (c.status !== 'SUBMITTED') throw new ConflictException(c.status === 'APPROVED' ? 'Bu kapanış zaten onaylandı.' : 'Yalnızca gönderilmiş kapanış onaylanabilir.');
      const d = await this.dayData(tx, access.accountId, branch, day, access.moduleEnabled('SALES'));
      if (d.warnings.some(w => w.code === 'POS_OPEN')) throw new ConflictException('Önce açık adisyonları kapatın.');
      const open = d.warnings.find((w) => w.code === 'DAY_OPEN');
      if (open) throw new ConflictException({ statusCode: 409, code: 'CLOSING_DAY_OPEN', message: 'Bu iş günü henüz bitmedi: kapanış gün bittikten sonra onaylanabilir.' });
      // POS-10b: cihazda gönderilmemiş çevrimdışı ödeme de bayat veri gibi gerekçeyle aşılır.
      const stale = d.warnings.find((w) => w.code === 'STALE_DATA') ?? d.warnings.find((w) => w.code === 'POS_OFFLINE_QUEUE');
      const reason = clean(dto.reason);
      if (stale && !(dto.overrideStale && reason)) {
        throw new ConflictException({ statusCode: 409, code: 'CLOSING_STALE_DATA', message: tmsg('{warning} Yine de onaylamak için gerekçe yazın.', { warning: stale.message }) });
      }
      const name = await actorName(tx, access);
      const v = this.view(c, d.lines, d.system, d.cashExpenses, d.settings.closingTolerance, true);
      const snapshot = snapshotOf(d.system);
      const updated = await tx.cashClosing.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approvedAt: this.now(),
          approvedById: access.membershipId,
          approvedByName: name,
          cashExpenses: d.cashExpenses,
          staleOverrideReason: stale ? reason : null,
          systemSnapshot: (posSnapshot(c) ?? snapshot) as unknown as Prisma.InputJsonValue,
        },
        include: CLOSING_INCLUDE,
      });
      await audit(tx, access, {
        action: 'finance.closing_approved',
        entityType: 'CASH_CLOSING',
        entityId: id,
        meta: { branchName: branch.name, businessDate: day, declaredTotal: v.declaredTotal, systemTotal: v._figures.systemTotal, ...(v.carriedCollections?.total ? { carriedTotal: v.carriedCollections.total } : {}), totalDiff: v._figures.totalDiff, verdict: v._figures.verdict, staleOverrideReason: stale ? reason : null },
      });
      return { ...this.strip(this.view(updated, d.lines, d.system, d.cashExpenses, d.settings.closingTolerance, true)), warnings: d.warnings, permissions: this.perms(access, branch) };
    });
  }

  /** Gönderilmiş ya da onaylanmış kapanışı yeniden açar: giren kişi düzeltip yeniden gönderir. */
  reopen(access: Access, id: string, dto: ReopenClosingDto) {
    return this.db.run(access, async (tx) => {
      const { c, branch, day } = await this.loadClosing(tx, access, id, ['FINANCE_APPROVE']);
      if (c.status !== 'SUBMITTED' && c.status !== 'APPROVED') throw new ConflictException('Yalnızca gönderilmiş ya da onaylanmış kapanış yeniden açılabilir.');
      const name = await actorName(tx, access);
      const reason = dto.reason.trim();
      if (!reason) throw new BadRequestException('Yeniden açma gerekçesi gerekli.');
      const updated = await tx.cashClosing.update({
        where: { id },
        data: { status: 'REOPENED', reopenedAt: this.now(), reopenedByName: name, reopenReason: reason, approvedAt: null, approvedById: null, approvedByName: null, staleOverrideReason: null },
        include: CLOSING_INCLUDE,
      });
      await audit(tx, access, { action: 'finance.closing_reopened', entityType: 'CASH_CLOSING', entityId: id, meta: { branchName: branch.name, businessDate: day, was: c.status, reason } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'FINANCE_CLOSING_REOPENED',
        title: (lang) => t(lang, 'Kasa kapanışı yeniden açıldı: {branch}', { branch: branch.name }),
        body: (lang) => t(lang, '{date} günü kapanışını {name} yeniden açtı. Gerekçe: {reason}', { date: shortDateL(lang, day), name, reason }),
        entityType: 'CASH_CLOSING',
        entityId: id,
        link: closingLink(branch.id, day),
        branchId: branch.id,
        recipients: [c.submittedById, c.createdById],
        exclude: access.membershipId,
      });
      const d = await this.dayData(tx, access.accountId, branch, day, access.moduleEnabled('SALES'));
      return { ...this.strip(this.view(updated, d.lines, d.system, d.cashExpenses, d.settings.closingTolerance, true)), warnings: d.warnings, permissions: this.perms(access, branch) };
    });
  }

  /** Kapanışı siler: gün "Girilmedi" durumuna döner. Onaylanmış kapanış önce yeniden açılır. */
  remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, branch, day } = await this.loadClosing(tx, access, id, ['CASH_CLOSE_DELETE']);
      if (c.status === 'APPROVED') throw new ConflictException('Onaylanmış kapanış silinemez. Önce yeniden açılmalı.');
      await tx.cashClosing.delete({ where: { id } });
      // Kapanıştan kaydedilen ciro da kalkar; elle girilen ciroya dokunulmaz.
      await tx.manualRevenue.deleteMany({ where: { branchId: c.branchId, businessDate: c.businessDate, origin: 'CLOSING' } });
      await audit(tx, access, {
        action: 'finance.closing_deleted',
        entityType: 'CASH_CLOSING',
        entityId: id,
        meta: { branchName: branch.name, businessDate: day, status: c.status, countedCash: c.countedCash, openingFloat: c.openingFloat, carryOver: c.carryOver, lines: c.lines.map((l) => ({ name: l.name, declared: l.declaredAmount })) },
      });
    });
  }

  /**
   * Kapanış listesi: aralıktaki her şube-gün bir satır. Kapanışı olmayan gün
   * "Girilmedi" olarak görünür; takip açıksa ve şubenin ilk kapanışından
   * sonraysa eksik sayılır.
   */
  list(access: Access, q: ClosingListQueryDto) {
    requireAny(access, CLOSING_VIEWERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, CLOSING_VIEWERS, q);
      const now = this.now();
      const todayOf = new Map(branches.map((b) => [b.id, businessToday(b, now)]));
      const maxToday = [...todayOf.values()].sort().pop() ?? dayOf(now);
      const range = resolveRange(q.from, q.to, maxToday, 14, MAX_CLOSING_RANGE_DAYS);
      const ids = branches.map((b) => b.id);
      const useTill = access.moduleEnabled('SALES');
      const closings = await tx.cashClosing.findMany({ where: { branchId: { in: ids }, businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } }, include: CLOSING_INCLUDE });
      const closingOf = new Map(closings.map((c) => [dayKey(c.branchId, dayOf(c.businessDate)), c]));
      const expenses = await expenseDays(tx, ids, range.from, range.to);
      const revenue = await revenueDays(tx, branches, range.from, range.to, useTill);
      const settings = await settingsOf(tx, ids);
      const first = ids.length ? await tx.cashClosing.groupBy({ by: ['branchId'], where: { branchId: { in: ids } }, _min: { businessDate: true } }) : [];
      const firstOf = new Map(first.map((f) => [f.branchId, f._min.businessDate ? dayOf(f._min.businessDate) : null]));
      const linesOf = new Map<string, LineRow[]>();
      for (const businessId of new Set(branches.map((b) => b.businessId))) linesOf.set(businessId, await paymentLines(tx, access.accountId, businessId));

      const openings = await openingDifferences(tx, ids, range.from, range.to);

      const rows = [];
      for (const day of eachDay(range.from, range.to).reverse()) {
        for (const b of branches) {
          if (day > todayOf.get(b.id)!) continue;
          const key = dayKey(b.id, day);
          const sees = SYSTEM_VIEWERS.some((p) => access.coversBranch(p, b));
          const c = closingOf.get(key);
          const cashExpenses = expenses.get(key)?.cashRegister ?? 0;
          const set = settings.get(b.id)!;
          const till = revenue.till.get(key);
          const manual = revenue.manual.get(key);
          if (c) {
            const lines = this.mergeLines([], c);
            const system = posSystem(c) ?? withCarried(comparable(lines, till, manual), await carriedOf(tx, b, day, c, till, now), lines);
            const v = this.view(c, lines, system, cashExpenses, set.closingTolerance, sees);
            rows.push({
              branchId: b.id,
              branchName: b.name,
              businessDate: day,
              ...dayMoney(b, till),
              closingId: c.id,
              status: c.status as string,
              statusLabel: labelText(STATUS_LABEL[c.status]),
              countedCash: v.countedCash,
              cashDeclared: v.cashDeclared,
              otherDeclared: v.declaredTotal - v.cashDeclared,
              declaredTotal: v.declaredTotal,
              cashExpenses,
              handedOver: v.handedOver,
              carryOver: v.carryOver,
              systemTotal: v.system?.total ?? null,
              systemSource: v.system?.source ?? null,
              carriedCollections: v.carriedCollections,
              openingDifferences: sees ? openings.get(key) ?? [] : null,
              totalDiff: v.totalDiff,
              undeclaredTotal: v.undeclaredTotal,
              verdict: v.verdict,
              verdictLabel: v.verdictLabel,
              systemChanged: v.systemChanged,
              enteredByName: c.submittedByName ?? c.createdByName,
              approvedByName: c.approvedByName,
              tracked: true,
              missing: false,
            });
          } else {
            const firstDay = firstOf.get(b.id) ?? null;
            const tracked = set.closingRequired && !!firstDay && day > firstDay;
            const system = sees && !mixedDay(till) ? systemByLine(linesOf.get(b.businessId) ?? [], till, manual) : null;
            rows.push({
              branchId: b.id,
              branchName: b.name,
              businessDate: day,
              ...dayMoney(b, till),
              closingId: null,
              status: 'NOT_ENTERED',
              statusLabel: labelText(STATUS_LABEL.NOT_ENTERED),
              countedCash: null,
              cashDeclared: null,
              otherDeclared: null,
              declaredTotal: null,
              cashExpenses,
              handedOver: null,
              carryOver: null,
              systemTotal: system?.total ?? null,
              systemSource: system?.source ?? null,
              carriedCollections: null,
              openingDifferences: sees ? openings.get(key) ?? [] : null,
              totalDiff: null,
              undeclaredTotal: 0,
              verdict: null,
              verdictLabel: null,
              systemChanged: false,
              enteredByName: null,
              approvedByName: null,
              tracked,
              /** Takip edilen, bitmiş ve kapanışı girilmemiş gün. */
              missing: tracked && day < todayOf.get(b.id)!,
            });
          }
        }
      }
      const diffs = rows.flatMap((r) => (r.totalDiff === null || !r.currency ? [] : [{ currency: r.currency, amount: r.totalDiff }]));
      const units = [...new Set(diffs.map((d) => d.currency))].sort();
      const filtered = q.status ? rows.filter((r) => r.status === q.status) : rows;
      return {
        from: range.from,
        to: range.to,
        items: filtered,
        summary: {
          entered: rows.filter((r) => r.status === 'SUBMITTED' || r.status === 'APPROVED').length,
          missing: rows.filter((r) => r.missing).length,
          pendingApproval: rows.filter((r) => r.status === 'SUBMITTED').length,
          diffDays: rows.filter((r) => r.verdict === 'DIFF').length,
          currency: units.length === 1 ? units[0] : null,
          /** Farklı birimlerin farkı toplanmaz: birden çok birimde null, dökümü `totalDiffs`. */
          totalDiff: units.length > 1 ? null : rows.reduce((a, r) => a + (r.totalDiff ?? 0), 0),
          totalDiffs: units.map((currency) => ({ currency, amount: diffs.reduce((a, d) => a + (d.currency === currency ? d.amount : 0), 0) })),
        },
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, today: todayOf.get(b.id)!, ...this.perms(access, b) })),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Eksik gün sonu hatırlatması (zamanlanmış)
  // -------------------------------------------------------------------------

  /**
   * Dünün kapanışı gönderilmemiş şubeler için hatırlatma. Şubenin
   * hatırlatma saatinden sonra, takip açıksa ve şube daha önce en az bir
   * kapanış girdiyse gider. Aynı şube-gün için bir kez (tekil kayıt).
   */
  async runReminders(): Promise<{ branchId: string; day: string; notified: number }[]> {
    const now = this.now();
    const ids = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    const out: { branchId: string; day: string; notified: number }[] = [];
    for (const { id: accountId } of ids) {
      try {
        const done = await this.db.run({ accountId }, async (tx) => {
          if (!(await financeRuns(tx, accountId, now))) return [];
          const branches = await allBranches(tx);
          const settings = await settingsOf(tx, branches.map((b) => b.id));
          const res: { branchId: string; day: string; notified: number }[] = [];
          for (const b of branches) {
            const set = settings.get(b.id)!;
            if (!set.closingRequired) continue;
            if (localClock(now, b.tz).minute < set.reminderHour * 60) continue;
            const day = plusDays(businessToday(b, now), -1);
            const first = await tx.cashClosing.findFirst({ where: { branchId: b.id, businessDate: { lt: dbDate(day) } }, select: { id: true } });
            if (!first) continue;
            const closing = await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: b.id, businessDate: dbDate(day) } }, select: { status: true } });
            if (closing && (closing.status === 'SUBMITTED' || closing.status === 'APPROVED')) continue;
            // Tekil kayıt: aynı şube-gün için ikinci hatırlatma gitmez (iki sunucu aynı anda çalışsa da).
            const marker = await tx.cashClosingReminder.createMany({ data: [{ accountId, branchId: b.id, businessDate: dbDate(day) }], skipDuplicates: true });
            if (!marker.count) continue;
            const recipients = await membersCoveringBranch(tx, accountId, 'CASH_CLOSE_SUBMIT', b);
            await this.notifications.notifyLocalized(tx, accountId, {
              kind: 'FINANCE_CLOSING_MISSING',
              title: (lang) => t(lang, 'Gün sonu kasa kapanışı girilmedi: {branch}', { branch: b.name }),
              body: (lang) =>
                closing
                  ? t(lang, '{date} günü kapanışı taslakta kaldı, henüz gönderilmedi.', { date: shortDateL(lang, day) })
                  : t(lang, '{date} günü kapanışı henüz girilmedi.', { date: shortDateL(lang, day) }),
              entityType: 'BRANCH',
              entityId: b.id,
              link: closingLink(b.id, day),
              branchId: b.id,
              recipients,
            });
            await tx.cashClosingReminder.update({ where: { branchId_businessDate: { branchId: b.id, businessDate: dbDate(day) } }, data: { notified: recipients.length } });
            res.push({ branchId: b.id, day, notified: recipients.length });
          }
          return res;
        });
        out.push(...done);
      } catch (e) {
        this.logger.error(`Gün sonu hatırlatması çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return out;
  }
}

/** Kuruşu işletmenin biriminde yazar, "₺1.234,50" gibi (uyarı metinleri için). */
const moneyIn = (currency: string) => (k: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency }).format(k / 100);

/**
 * POS-10b (docs/pos-cevrimdisi.md §16): gün sonu kapanışında satış ekranının
 * çevrimdışı ödemeleri.
 *
 * - `POS_OFFLINE_QUEUE`: şubenin bir cihazı kuyruğunda gönderilmemiş ödeme
 *   olduğunu bildirdi (bağlantı varken her kuyruk değişikliğinde
 *   `POST /pos/terminal/queue-status`). Sunucu, hiç geri bağlanmayan cihazın
 *   kuyruğunu bilemez: uyarı yalnız son bildirimi gösterir. Onay gerekçe ister.
 * - `POS_OFFLINE_PAYMENTS`: bu iş günü çevrimdışı alınıp eşitlenen ödemeler
 *   (sayı ve tutar; nakit kasaya girmiştir, sayıma dahildir).
 * - `POS_CARD_UNMATCHED`: "sonra eşle" kart ödemeleri (panelde eşlenmeli).
 * - `POS_CASH_DIFFS`: adisyona işlenemeyen çevrimdışı nakit (kasa farkı).
 */
async function posOfflineWarnings(tx: Tx, branch: FinBranch, day: string, now: Date): Promise<ClosingWarning[]> {
  const money = moneyIn(branch.currency);
  const out: ClosingWarning[] = [];
  const terminals = await tx.posTerminal.findMany({ where: { branchId: branch.id, revokedAt: null, queuePayments: { gt: 0 } }, select: { name: true, queuePayments: true, queuePaymentTotal: true, queueReportedAt: true } });
  if (terminals.length) {
    const list = terminals.map((x) => t(currentLanguage(), '{kasa}: {n} ödeme ({tutar})', { kasa: x.name, n: x.queuePayments, tutar: money(x.queuePaymentTotal) })).join(', ');
    out.push({
      code: 'POS_OFFLINE_QUEUE',
      message: tmsg('Satış ekranında gönderilmemiş çevrimdışı ödeme var ({list}). Cihazı internete bağlayıp kuyruğun boşalmasını bekleyin; yoksa kasa sayımı sistemle tutmayabilir.', { list }),
      blocksApproval: true,
    });
  }
  const date = dbDate(day);
  const offline = await tx.posTicketPayment.aggregate({
    where: { offline: true, status: 'SUCCESS', ticket: { branchId: branch.id, businessDate: date } },
    _count: true,
    _sum: { amount: true },
  });
  if (offline._count) {
    out.push({ code: 'POS_OFFLINE_PAYMENTS', message: tmsg('Bu gün {n} ödeme çevrimdışı alındı ({tutar}); bağlantı gelince sisteme işlendi ve sistem tutarına dahil.', { n: offline._count, tutar: money(offline._sum.amount ?? 0) }), blocksApproval: false });
  }
  const unmatched = await tx.posTicketPayment.aggregate({ where: { matchStatus: 'UNMATCHED', status: 'SUCCESS', ticket: { branchId: branch.id, businessDate: date } }, _count: true, _sum: { amount: true } });
  if (unmatched._count) {
    out.push({ code: 'POS_CARD_UNMATCHED', message: tmsg('{n} kart ödemesi ({tutar}) çevrimdışıyken bağımsız cihazdan çekildi ve eşlenmeyi bekliyor (Satış ekranı › Ödeme raporları › Ödemeler, süzgeç "Kart eşleme: Eşlenecek").', { n: unmatched._count, tutar: money(unmatched._sum.amount ?? 0) }), blocksApproval: false });
  }
  const window = await dayWindow(tx, branch, now, day);
  const diffs = await tx.posCashDiff.findMany({ where: { branchId: branch.id, createdAt: { gte: window.from, lt: window.to } }, select: { amount: true, resolution: true } });
  if (diffs.length) {
    const kept = diffs.filter((d) => d.resolution === 'KEPT').reduce((a, d) => a + d.amount, 0);
    const refunded = diffs.filter((d) => d.resolution === 'REFUNDED').reduce((a, d) => a + d.amount, 0);
    out.push({ code: 'POS_CASH_DIFFS', message: tmsg('Çevrimdışı alınıp adisyona işlenemeyen nakit: kasada fazla {fazla}, müşteriye iade {iade} ({n} kayıt).', { fazla: money(kept), iade: money(refunded), n: diffs.length }), blocksApproval: false });
  }
  return out;
}

/** Paket servis kanallarının panel adları. */
export const DELIVERY_CHANNEL_LABEL: Record<string, string> = {
  DELIVERY: 'Kendi paket servisi',
  TAKEAWAY: 'Gel-al',
  QR_ORDER: 'QR sipariş',
  DINE_IN: 'Masada',
  GETIR: 'Getir',
  YEMEKSEPETI: 'Yemeksepeti',
  DELIVERY_HERO: 'Delivery Hero',
  TRENDYOL: 'Trendyol Yemek',
  MIGROS: 'Migros Yemek',
  FUUDY: 'Fuudy',
  MOBILE: 'Mobil uygulama',
};

/**
 * Kasa kapanışında bilgi: iş gününde kapanmış paket servis siparişleri kanal
 * kanal. `total` müşteriden alınan tutardır ve çevrim içi (kasaya girmez),
 * kapıda nakit ve kapıda kart ayrımının toplamıdır. `net` ciroya giren kısmı,
 * kanal raporundaki tutar; aradaki fark ciro dışı ürünlerdir.
 */
export async function deliveryChannels(tx: Tx, branchId: string, day: string) {
  const paid = (channel: string) => Prisma.sql`COALESCE(SUM(t.total) FILTER (WHERE d.payment_channel = ${channel}), 0)::float8`;
  const rows = await tx.$queryRaw<{ channel: string; n: number; total: number; online: number; cash: number; card: number; excluded: number; fee: number; feeTax: number }[]>(Prisma.sql`
    SELECT d.channel, count(*)::int AS n, COALESCE(SUM(t.total), 0)::float8 AS total,
      ${paid('ONLINE')} AS online, ${paid('CASH')} AS cash, ${paid('CARD')} AS card,
      COALESCE(SUM(s.non_revenue_total), 0)::float8 AS excluded, SUM(d.delivery_fee)::float8 AS fee, SUM(d.delivery_fee_tax)::float8 AS "feeTax"
    FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id
    LEFT JOIN sales s ON s.account_id = t.account_id AND s.id = t.sale_id
    WHERE d.branch_id = ${branchId}::uuid AND t.status = 'PAID' AND t.business_date = ${day}::date
    GROUP BY d.channel
    ORDER BY total DESC, d.channel`);
  return rows.map((r) => ({
    channel: r.channel, label: labelText(DELIVERY_CHANNEL_LABEL[r.channel]) ?? r.channel, count: Number(r.n), total: Number(r.total),
    online: Number(r.online), cash: Number(r.cash), card: Number(r.card), net: Number(r.total) - Number(r.excluded),
    // `total` içindeki teslimat ücreti ve KDV'si; ücret alınmadıysa alan yoktur.
    ...(Number(r.fee) ? { deliveryFee: Number(r.fee), deliveryFeeTax: Number(r.feeTax) } : {}),
  }));
}
