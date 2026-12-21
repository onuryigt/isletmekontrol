/**
 * Muhasebe denetimleri (u-muhasebe):
 *
 * - A8: alış faturasında kalem bazında son alış fiyatından sapma. Eşik
 *   işletme ayarıdır; eşiği aşan kalemi olan fatura, onaylayan "gördüm"
 *   demeden onaylanamaz (sunucu 409 `PRICE_DEVIATION`).
 * - B5: KDV beyanname dönemi kilidi. Kilitli dönemin tarihine fatura
 *   yazılamaz, onaylanamaz, onayı kaldırılamaz; kilitli dönemi kapsayan
 *   maliyet kapanışı geri açılamaz. Kilit, dönemde onay bekleyen belge
 *   varken konmaz ve beyannamenin dayandığı KDV toplamlarını saklar.
 * - B13: vadesi gelen taksit ve ödeme sözü için bildirim (tekil kayıtla bir kez).
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { periodLabel } from '../../accounting/accounting';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { memberAccesses } from '../../notifications/recipients';
import { dayIn } from '../../workforce/dates';
import { actorName, financeRuns, requireAny } from '../finance-common';
import { readBreakdown } from '../ledger';
import { dayOf, LEDGER_READERS } from '../ledger-common';
import { comparablePrevious, DEFAULT_CONTROLS, deviationPct, monthsBetween, overThreshold, plusDaysIso, VatCadence, vatPeriodRange } from './controls';

const TZ = 'Europe/Istanbul';
const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const money = (k: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(k / 100);

export interface ControlSettingsInput {
  priceDeviationPct?: number;
  costJumpPct?: number;
  vatCadence?: VatCadence;
  dueReminderDays?: number;
}

/** İşletmenin denetim eşikleri (kayıt yoksa varsayılanlar). */
export async function controlsOf(tx: Tx, businessId: string) {
  const row = await tx.financeControlSettings.findUnique({ where: { businessId } });
  return {
    priceDeviationPct: row?.priceDeviationPct ?? DEFAULT_CONTROLS.priceDeviationPct,
    costJumpPct: row?.costJumpPct ?? DEFAULT_CONTROLS.costJumpPct,
    vatCadence: (row?.vatCadence ?? DEFAULT_CONTROLS.vatCadence) as VatCadence,
    dueReminderDays: row?.dueReminderDays ?? DEFAULT_CONTROLS.dueReminderDays,
    updatedByName: row?.updatedByName ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

export interface PriceDeviation {
  lineId: string;
  productName: string;
  unitNet: number;
  previousUnitNet: number;
  previousDate: string;
  previousDocumentNo: string;
  previousPartyName: string | null;
  changePct: number;
  /** Karşılaştırma tabanı: aynı stok kartı (her tedarikçi) ya da aynı cari ve ürün adı. */
  basis: 'STOCK' | 'NAME';
}

const unitNetOf = (l: { net: number; quantity: Prisma.Decimal | number }) => {
  const q = Number(l.quantity);
  return q > 0 ? Math.round((l.net / q) * 100) / 100 : 0;
};

/**
 * Alış faturasının eşiği aşan kalemleri: her kalem, kendisinden önceki (ya da
 * aynı tarihli) en son onaylı alışla karşılaştırılır. Stok kartına bağlı
 * kalemde bütün tedarikçilerden son alış, bağlı değilse aynı cariden aynı ad.
 */
export async function priceDeviations(tx: Tx, invoiceId: string, threshold?: number): Promise<{ threshold: number; items: PriceDeviation[] }> {
  const inv = await tx.ledgerInvoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, kind: true, isReturn: true, businessId: true, partyId: true, documentDate: true, lines: { select: { id: true, productName: true, net: true, quantity: true, unit: true, stockUnitId: true, stockProductId: true } } },
  });
  const pct = threshold ?? (inv ? (await controlsOf(tx, inv.businessId)).priceDeviationPct : DEFAULT_CONTROLS.priceDeviationPct);
  if (!inv || inv.kind !== 'PURCHASE' || inv.isReturn || !inv.lines.length) return { threshold: pct, items: [] };
  const stockIds = [...new Set(inv.lines.map((l) => l.stockProductId).filter((x): x is string => !!x))];
  const names = [...new Set(inv.lines.filter((l) => !l.stockProductId).map((l) => l.productName))];
  const or: Prisma.LedgerInvoiceLineWhereInput[] = [];
  if (stockIds.length) or.push({ stockProductId: { in: stockIds } });
  if (names.length && inv.partyId) or.push({ productName: { in: names, mode: 'insensitive' }, invoice: { partyId: inv.partyId } });
  if (!or.length) return { threshold: pct, items: [] };
  const history = await tx.ledgerInvoiceLine.findMany({
    where: {
      invoiceId: { not: inv.id },
      OR: or,
      invoice: { businessId: inv.businessId, kind: 'PURCHASE', isReturn: false, status: 'APPROVED', deletedAt: null, documentDate: { lte: inv.documentDate } },
    },
    select: { productName: true, net: true, quantity: true, unit: true, stockUnitId: true, stockProductId: true, invoice: { select: { documentNo: true, documentDate: true, createdAt: true, partyId: true, party: { select: { name: true } } } } },
    orderBy: [{ invoice: { documentDate: 'desc' } }, { invoice: { createdAt: 'desc' } }],
    take: 2000,
  });
  const unitIds = [...new Set([...inv.lines, ...history].map((l) => l.stockUnitId).filter((x): x is string => !!x))];
  const units = new Map((unitIds.length ? await tx.stockUnit.findMany({ where: { id: { in: unitIds } }, select: { id: true, family: true, ratio: true } }) : []).map((u) => [u.id, { family: String(u.family), ratio: Number(u.ratio) }]));
  const priceUnit = (l: { net: number; quantity: Prisma.Decimal | number; unit: string; stockUnitId: string | null }) => ({ unitNet: unitNetOf(l), unit: l.unit, stock: l.stockUnitId ? (units.get(l.stockUnitId) ?? null) : null });
  const items: PriceDeviation[] = [];
  for (const l of inv.lines) {
    const prev = l.stockProductId
      ? history.find((h) => h.stockProductId === l.stockProductId)
      : history.find((h) => h.invoice.partyId === inv.partyId && h.productName.toLocaleLowerCase('tr-TR') === l.productName.toLocaleLowerCase('tr-TR'));
    if (!prev) continue;
    const unitNet = unitNetOf(l);
    // Önceki fiyat bu satırın birimine çevrilir (g ↔ kg); çevrilemiyorsa sapma hesaplanmaz.
    const previousUnitNet = comparablePrevious(priceUnit(l), priceUnit(prev));
    if (previousUnitNet === null) continue;
    const change = deviationPct(unitNet, previousUnitNet);
    if (!overThreshold(change, pct)) continue;
    items.push({
      lineId: l.id,
      productName: l.productName,
      unitNet,
      previousUnitNet,
      previousDate: dayOf(prev.invoice.documentDate),
      previousDocumentNo: prev.invoice.documentNo,
      previousPartyName: prev.invoice.party?.name ?? null,
      changePct: change as number,
      basis: l.stockProductId ? 'STOCK' : 'NAME',
    });
  }
  return { threshold: pct, items };
}

/** Günü kapsayan etkin KDV beyanname kilidi (yoksa null). */
export async function vatLockOn(tx: Tx, businessId: string, day: string) {
  return tx.vatDeclarationLock.findFirst({ where: { businessId, unlockedAt: null, periodStart: { lte: dbDay(day) }, periodEnd: { gte: dbDay(day) } }, select: { id: true, periodStart: true, periodEnd: true, cadence: true } });
}

/** Gün kilitli bir KDV beyanname dönemindeyse 409. Birden çok gün verilebilir (eski ve yeni tarih). */
export async function assertVatOpen(tx: Tx, businessId: string, ...days: (string | null | undefined)[]) {
  for (const day of new Set(days.filter((d): d is string => !!d))) {
    const lock = await vatLockOn(tx, businessId, day);
    if (lock) {
      const range = vatPeriodRange(dayOf(lock.periodStart).slice(0, 7), lock.cadence as VatCadence);
      const label = 'label' in range ? range.label : dayOf(lock.periodStart);
      throw new ConflictException({
        statusCode: 409,
        code: 'VAT_PERIOD_LOCKED',
        message: `${label} KDV beyannamesi verildi ve dönem kilitli: bu tarihe fatura girilemez, onaylanamaz ya da değiştirilemez. Gerekirse KDV raporları ekranından kilidi yetkiyle kaldırın.`,
      });
    }
  }
}

/** Maliyet kapanışı geri açılırken: dönemi kapsayan etkin KDV kilidi varsa 409. */
export async function assertNoVatLockOverlap(tx: Tx, businessId: string, start: Date, end: Date) {
  const lock = await tx.vatDeclarationLock.findFirst({ where: { businessId, unlockedAt: null, periodStart: { lte: end }, periodEnd: { gte: start } }, select: { periodStart: true, cadence: true } });
  if (lock) {
    const range = vatPeriodRange(dayOf(lock.periodStart).slice(0, 7), lock.cadence as VatCadence);
    throw new ConflictException(`${'label' in range ? range.label : ''} KDV beyanname kilidi bu ayı kapsıyor. Kapanışı geri açmak için önce KDV kilidini kaldırın.`);
  }
}

@Injectable()
export class FinanceControlsService {
  private readonly logger = new Logger('FinanceControls');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private async business(tx: Tx, access: Access, businessId: string, permission: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness(permission, businessId)) throw new ForbiddenException('Bu işletme için yetkiniz yok.');
    return b;
  }

  settings(access: Access, businessId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
      if (!b) throw new NotFoundException('İşletme bulunamadı.');
      return { ...(await controlsOf(tx, businessId)), canManage: access.coversBusiness('FINANCE_APPROVE', businessId) };
    });
  }

  saveSettings(access: Access, businessId: string, dto: ControlSettingsInput) {
    requireAny(access, ['FINANCE_APPROVE']);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, 'FINANCE_APPROVE');
      const cur = await controlsOf(tx, businessId);
      const next = {
        priceDeviationPct: dto.priceDeviationPct ?? cur.priceDeviationPct,
        costJumpPct: dto.costJumpPct ?? cur.costJumpPct,
        vatCadence: dto.vatCadence ?? cur.vatCadence,
        dueReminderDays: dto.dueReminderDays ?? cur.dueReminderDays,
        updatedByName: await actorName(tx, access),
      };
      await tx.financeControlSettings.upsert({ where: { businessId }, create: { accountId: access.accountId, businessId, ...next }, update: next });
      await audit(tx, access, { action: 'finance.control_settings_saved', entityType: 'BUSINESS', entityId: businessId, meta: { ...next, previous: { priceDeviationPct: cur.priceDeviationPct, costJumpPct: cur.costJumpPct, vatCadence: cur.vatCadence, dueReminderDays: cur.dueReminderDays } } });
      return { ...(await controlsOf(tx, businessId)), canManage: true };
    });
  }

  /** Faturanın fiyat sapması uyarıları (onay ekranı). */
  invoiceDeviations(access: Access, invoiceId: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const inv = await tx.ledgerInvoice.findUnique({ where: { id: invoiceId }, select: { branchId: true, branch: { select: { businessId: true } } } });
      if (!inv || !LEDGER_READERS.some((p) => access.coversBranch(p, { id: inv.branchId, businessId: inv.branch.businessId }))) throw new NotFoundException('Belge bulunamadı.');
      return priceDeviations(tx, invoiceId);
    });
  }

  // -------------------------------------------------------------------------
  // B5: KDV beyanname dönemi kilidi
  // -------------------------------------------------------------------------

  private async vatTotals(tx: Tx, businessId: string, start: string, end: string) {
    const invoices = await tx.ledgerInvoice.findMany({
      where: { businessId, status: 'APPROVED', deletedAt: null, kind: { in: ['SALES', 'PURCHASE'] }, documentDate: { gte: dbDay(start), lte: dbDay(end) } },
      select: { kind: true, isReturn: true, vatBreakdown: true },
    });
    const byRate = new Map<string, { side: 'OUT' | 'IN'; rate: number; base: number; vat: number }>();
    let output = 0;
    let input = 0;
    for (const inv of invoices) {
      const sign = inv.isReturn ? -1 : 1;
      const side = inv.kind === 'SALES' ? 'OUT' : 'IN';
      for (const b of readBreakdown(inv.vatBreakdown)) {
        const key = `${side}:${b.rate}`;
        const cur = byRate.get(key) ?? { side, rate: b.rate, base: 0, vat: 0 };
        cur.base += sign * b.base;
        cur.vat += sign * b.vat;
        byRate.set(key, cur);
        if (side === 'OUT') output += sign * b.vat;
        else input += sign * b.vat;
      }
    }
    return { output, input, invoiceCount: invoices.length, byRate: [...byRate.values()].sort((a, b) => (a.side === b.side ? b.rate - a.rate : a.side === 'OUT' ? -1 : 1)) };
  }

  private async closeStates(tx: Tx, businessId: string, start: string, end: string) {
    const months = monthsBetween(start, end);
    const rows = await tx.accountingPeriod.findMany({ where: { businessId, period: { in: months } }, select: { period: true, status: true } });
    return months.map((m) => ({ month: m, label: periodLabel(m), closed: rows.some((r) => r.period === m && r.status === 'CLOSED') }));
  }

  private lockView(l: Prisma.VatDeclarationLockGetPayload<object>) {
    const range = vatPeriodRange(dayOf(l.periodStart).slice(0, 7), l.cadence as VatCadence);
    return {
      id: l.id,
      cadence: l.cadence,
      label: 'label' in range ? range.label : '',
      periodStart: dayOf(l.periodStart),
      periodEnd: dayOf(l.periodEnd),
      outputVat: l.outputVat,
      inputVat: l.inputVat,
      payable: l.outputVat - l.inputVat,
      note: l.note,
      lockedByName: l.lockedByName,
      lockedAt: l.lockedAt.toISOString(),
      unlockedAt: l.unlockedAt?.toISOString() ?? null,
      unlockedByName: l.unlockedByName,
      unlockReason: l.unlockReason,
    };
  }

  /** Kilitler ve seçilen dönemin önizlemesi (toplamlar, bekleyen belge, kapanış durumu). */
  vatLocks(access: Access, businessId: string, period?: string) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, 'FINANCE_VIEW');
      const { vatCadence } = await controlsOf(tx, businessId);
      const locks = await tx.vatDeclarationLock.findMany({ where: { businessId }, orderBy: [{ periodStart: 'desc' }, { lockedAt: 'desc' }], take: 60 });
      let preview: unknown = null;
      if (period) {
        const range = vatPeriodRange(period, vatCadence);
        if ('error' in range) throw new BadRequestException(range.error);
        const pending = await tx.ledgerInvoice.count({ where: { businessId, deletedAt: null, kind: { in: ['SALES', 'PURCHASE'] }, status: { in: ['DRAFT', 'PENDING'] }, documentDate: { gte: dbDay(range.start), lte: dbDay(range.end) } } });
        preview = { ...range, cadence: vatCadence, pendingInvoices: pending, totals: await this.vatTotals(tx, businessId, range.start, range.end), closes: await this.closeStates(tx, businessId, range.start, range.end), locked: !!(await vatLockOn(tx, businessId, range.start)) };
      }
      return { cadence: vatCadence, canManage: access.coversBusiness('FINANCE_APPROVE', businessId), locks: locks.map((l) => this.lockView(l)), preview };
    });
  }

  lockVat(access: Access, businessId: string, period: string, note?: string | null) {
    requireAny(access, ['FINANCE_APPROVE']);
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId, 'FINANCE_APPROVE');
      const { vatCadence } = await controlsOf(tx, businessId);
      const range = vatPeriodRange(period, vatCadence);
      if ('error' in range) throw new BadRequestException(range.error);
      const today = dayIn(this.now(), TZ);
      if (range.end >= today) throw new ConflictException('Dönem bitmeden beyanname kilidi konamaz.');
      // Aynı işletmede eşzamanlı iki kilit isteği sırayla işlensin.
      await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR UPDATE`;
      const overlap = await tx.vatDeclarationLock.findFirst({ where: { businessId, unlockedAt: null, periodStart: { lte: dbDay(range.end) }, periodEnd: { gte: dbDay(range.start) } } });
      if (overlap) throw new ConflictException('Bu dönem (ya da bir bölümü) zaten kilitli.');
      const pending = await tx.ledgerInvoice.count({ where: { businessId, deletedAt: null, kind: { in: ['SALES', 'PURCHASE'] }, status: { in: ['DRAFT', 'PENDING'] }, documentDate: { gte: dbDay(range.start), lte: dbDay(range.end) } } });
      if (pending) throw new ConflictException({ statusCode: 409, code: 'VAT_PENDING_INVOICES', message: `Dönemde onaylanmamış ${pending} fatura var. Beyanname kilidinden önce onaylayın ya da silin.` });
      const totals = await this.vatTotals(tx, businessId, range.start, range.end);
      const closes = await this.closeStates(tx, businessId, range.start, range.end);
      const actor = await actorName(tx, access);
      const row = await tx.vatDeclarationLock.create({
        data: {
          accountId: access.accountId,
          businessId,
          cadence: vatCadence,
          periodStart: dbDay(range.start),
          periodEnd: dbDay(range.end),
          outputVat: totals.output,
          inputVat: totals.input,
          snapshot: { byRate: totals.byRate, invoiceCount: totals.invoiceCount, closes } as unknown as Prisma.InputJsonValue,
          note: note?.trim() ? note.trim().slice(0, 300) : null,
          lockedById: access.membershipId,
          lockedByName: actor,
        },
      });
      await audit(tx, access, { action: 'finance.vat_period_locked', entityType: 'BUSINESS', entityId: businessId, meta: { period: range.label, start: range.start, end: range.end, outputVat: totals.output, inputVat: totals.input, openCloses: closes.filter((c) => !c.closed).map((c) => c.month) } });
      return this.lockView(row);
    });
  }

  unlockVat(access: Access, id: string, reason: string) {
    requireAny(access, ['FINANCE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const row = await tx.vatDeclarationLock.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kilit bulunamadı.');
      await this.business(tx, access, row.businessId, 'FINANCE_APPROVE');
      if (row.unlockedAt) throw new ConflictException('Bu kilit zaten kaldırılmış.');
      const text = reason.trim();
      if (text.length < 5) throw new BadRequestException('Kilidi kaldırma gerekçesini yazın (en az 5 karakter).');
      const actor = await actorName(tx, access);
      const updated = await tx.vatDeclarationLock.update({ where: { id }, data: { unlockedAt: this.now(), unlockedByName: actor, unlockReason: text.slice(0, 300) } });
      await audit(tx, access, { action: 'finance.vat_period_unlocked', entityType: 'BUSINESS', entityId: row.businessId, meta: { start: dayOf(row.periodStart), end: dayOf(row.periodEnd), reason: text, lockedByName: row.lockedByName } });
      return this.lockView(updated);
    });
  }

  // -------------------------------------------------------------------------
  // B13: vadesi gelen taksit ve ödeme sözü hatırlatması
  // -------------------------------------------------------------------------

  /**
   * Bütün hesaplar için: bugün (işletmenin "kaç gün önce" ayarına göre)
   * vadesi gelen taksit ve sözler. Aynı kayıt-gün için ikinci bildirim gitmez.
   */
  async runDueReminders(): Promise<{ accountId: string; kind: string; refId: string; notified: number }[]> {
    const now = this.now();
    const today = dayIn(now, TZ);
    const ids = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    const out: { accountId: string; kind: string; refId: string; notified: number }[] = [];
    for (const { id: accountId } of ids) {
      try {
        out.push(...(await this.db.run({ accountId }, (tx) => this.remindAccount(tx, accountId, today, now))));
      } catch (e) {
        this.logger.error(`Vade hatırlatması çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return out;
  }

  private async remindAccount(tx: Tx, accountId: string, today: string, now: Date) {
    if (!(await financeRuns(tx, accountId, now))) return [];
    const res: { accountId: string; kind: string; refId: string; notified: number }[] = [];
    const settings = await tx.financeControlSettings.findMany({ select: { businessId: true, dueReminderDays: true } });
    const daysOf = (businessId: string) => settings.find((s) => s.businessId === businessId)?.dueReminderDays ?? DEFAULT_CONTROLS.dueReminderDays;
    const horizon = dbDay(plusDaysIso(today, 14));
    const accesses = await memberAccesses(tx, accountId);
    const recipientsOf = (businessId: string) => accesses.filter((a) => a.coversBusiness('FINANCE_VIEW', businessId) || a.coversBusiness('FINANCE_MANAGE', businessId)).map((a) => a.membershipId);

    const installments = await tx.ledgerPaymentPlanInstallment.findMany({
      where: { dueDate: { gte: dbDay(today), lte: horizon }, plan: { status: 'ACTIVE' } },
      select: { id: true, seq: true, dueDate: true, amount: true, plan: { select: { id: true, businessId: true, partyId: true, side: true, title: true } } },
    });
    const promises = await tx.ledgerPaymentPromise.findMany({
      where: { cancelledAt: null, promiseDate: { gte: dbDay(today), lte: horizon } },
      select: { id: true, businessId: true, partyId: true, side: true, amount: true, promiseDate: true },
    });
    const partyIds = [...new Set([...installments.map((i) => i.plan.partyId), ...promises.map((p) => p.partyId)])];
    const parties = partyIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : [];
    const nameOf = new Map(parties.map((p) => [p.id, p.name]));

    const items = [
      ...installments.map((i) => ({ kind: 'INSTALLMENT', refId: i.id, due: dayOf(i.dueDate), businessId: i.plan.businessId, partyId: i.plan.partyId, side: i.plan.side, amount: i.amount, what: `${i.plan.title} · ${i.seq}. taksit` })),
      ...promises.map((p) => ({ kind: 'PROMISE', refId: p.id, due: dayOf(p.promiseDate), businessId: p.businessId, partyId: p.partyId, side: p.side, amount: p.amount, what: 'Ödeme sözü' })),
    ];
    for (const it of items) {
      if (plusDaysIso(today, daysOf(it.businessId)) !== it.due) continue;
      const marker = await tx.ledgerDueReminder.createMany({ data: [{ accountId, kind: it.kind, refId: it.refId, dueDate: dbDay(it.due) }], skipDuplicates: true });
      if (!marker.count) continue;
      const party = nameOf.get(it.partyId) ?? 'Cari';
      const collect = it.side === 'RECEIVABLE';
      const when = it.due === today ? 'bugün' : `${it.due.slice(8, 10)}.${it.due.slice(5, 7)}.${it.due.slice(0, 4)} tarihinde`;
      const notified = await this.notifications.notify(tx, accountId, {
        kind: 'FINANCE_DUE_REMINDER',
        title: `${collect ? 'Tahsilat' : 'Ödeme'} vadesi: ${party}`.slice(0, 120),
        body: `${it.what}: ${money(it.amount)} ${when} ${collect ? 'tahsil edilecek' : 'ödenecek'}.`,
        link: `/panel/finans/cariler/${it.partyId}`,
        recipients: recipientsOf(it.businessId),
      });
      await tx.ledgerDueReminder.update({ where: { accountId_kind_refId_dueDate: { accountId, kind: it.kind, refId: it.refId, dueDate: dbDay(it.due) } }, data: { notified } });
      res.push({ accountId, kind: it.kind, refId: it.refId, notified });
    }
    return res;
  }
}
