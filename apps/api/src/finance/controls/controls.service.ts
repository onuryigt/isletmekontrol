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
 * - B13: vadesi gelen taksit, ödeme sözü ve ödenmemiş alış faturası için bildirim
 *   (tekil kayıtla bir kez).
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { periodLabel } from '../../accounting/accounting';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { MAIL_SENDER, MailSender } from '../../mail/mail';
import { NotificationsService } from '../../notifications/notifications.service';
import { memberAccesses } from '../../notifications/recipients';
import { asciiOnly } from '../../phone/phone-code';
import { maskPhone, SMS_SENDER, SmsSender } from '../../phone/sms';
import { normalizePhone } from '../../trial/trial';
import { EMAIL_RE } from '../party-relations/letter-mail';
import { dayIn } from '../../workforce/dates';
import { actorName, financeRuns, requireAny } from '../finance-common';
import { readBreakdown } from '../ledger';
import { dayOf, LEDGER_READERS, nameKey, paidAmounts, productNameForms } from '../ledger-common';
import { comparablePrevious, DEFAULT_CONTROLS, deviationPct, DUE_SEND_MAX_ATTEMPTS, DUE_SEND_STALE_MS, dueReminderText, dueSendRetryAt, monthsBetween, overThreshold, plusDaysIso, VatCadence, vatPeriodRange } from './controls';
import { tmsg } from '../../i18n/msg';
import { t, type Lang } from '../../i18n/dictionary';
import { accountLanguage } from '../../i18n/language';
import { periodText } from '../../i18n/label-text';

const TZ = 'Europe/Istanbul';
const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const money = (k: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(k / 100);

export interface ControlSettingsInput {
  priceDeviationPct?: number;
  costJumpPct?: number;
  vatCadence?: VatCadence;
  dueReminderDays?: number;
  dueReminderEmail?: boolean;
  dueReminderSms?: boolean;
}

/** k4-muhasebe B13: işlem bittikten sonra borçluya gidecek hatırlatma. */
interface PendingSend {
  accountId: string;
  id: string;
  /** k5-finans: bu gönderimin deneme sırası; sonuç yalnız bu denemeye yazılır. */
  attempt: number;
  channel: 'EMAIL' | 'SMS';
  to: string;
  subject: string;
  text: string;
}

/** İşletmenin denetim eşikleri (kayıt yoksa varsayılanlar). */
export async function controlsOf(tx: Tx, businessId: string) {
  const row = await tx.financeControlSettings.findUnique({ where: { businessId } });
  return {
    priceDeviationPct: row?.priceDeviationPct ?? DEFAULT_CONTROLS.priceDeviationPct,
    costJumpPct: row?.costJumpPct ?? DEFAULT_CONTROLS.costJumpPct,
    vatCadence: (row?.vatCadence ?? DEFAULT_CONTROLS.vatCadence) as VatCadence,
    dueReminderDays: row?.dueReminderDays ?? DEFAULT_CONTROLS.dueReminderDays,
    dueReminderEmail: row?.dueReminderEmail ?? DEFAULT_CONTROLS.dueReminderEmail,
    dueReminderSms: row?.dueReminderSms ?? DEFAULT_CONTROLS.dueReminderSms,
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
  /** Bu kalemde geçerli sınır: ürünün kendi sınırı, yoksa genel eşik. */
  threshold: number;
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
  if (names.length && inv.partyId) or.push({ productName: { in: await productNameForms(tx, names, Prisma.sql`i.party_id = ${inv.partyId}::uuid`) }, invoice: { partyId: inv.partyId } });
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
  // Ürünün kendi sınırı genel eşikten önce gelir; 0 o üründe denetimi kapatır.
  const limits = new Map((stockIds.length && threshold === undefined ? await tx.stockProduct.findMany({ where: { id: { in: stockIds }, priceDeviationPct: { not: null } }, select: { id: true, priceDeviationPct: true } }) : []).map((p) => [p.id, p.priceDeviationPct!]));
  const items: PriceDeviation[] = [];
  for (const l of inv.lines) {
    const prev = l.stockProductId
      ? history.find((h) => h.stockProductId === l.stockProductId)
      : history.find((h) => h.invoice.partyId === inv.partyId && nameKey(h.productName) === nameKey(l.productName));
    if (!prev) continue;
    const unitNet = unitNetOf(l);
    // Önceki fiyat bu satırın birimine çevrilir (g ↔ kg); çevrilemiyorsa sapma hesaplanmaz.
    const previousUnitNet = comparablePrevious(priceUnit(l), priceUnit(prev));
    if (previousUnitNet === null) continue;
    const change = deviationPct(unitNet, previousUnitNet);
    const limit = limits.get(l.stockProductId ?? '') ?? pct;
    if (limits.get(l.stockProductId ?? '') === 0 || !overThreshold(change, limit)) continue;
    items.push({
      lineId: l.id,
      productName: l.productName,
      unitNet,
      previousUnitNet,
      previousDate: dayOf(prev.invoice.documentDate),
      previousDocumentNo: prev.invoice.documentNo,
      previousPartyName: prev.invoice.party?.name ?? null,
      changePct: change as number,
      threshold: limit,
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
        message: tmsg('{period} KDV beyannamesi verildi ve dönem kilitli: bu tarihe fatura girilemez, onaylanamaz ya da değiştirilemez. Gerekirse KDV raporları ekranından kilidi yetkiyle kaldırın.', { period: label }),
      });
    }
  }
}

/** Maliyet kapanışı geri açılırken: dönemi kapsayan etkin KDV kilidi varsa 409. */
export async function assertNoVatLockOverlap(tx: Tx, businessId: string, start: Date, end: Date) {
  const lock = await tx.vatDeclarationLock.findFirst({ where: { businessId, unlockedAt: null, periodStart: { lte: end }, periodEnd: { gte: start } }, select: { periodStart: true, cadence: true } });
  if (lock) {
    const range = vatPeriodRange(dayOf(lock.periodStart).slice(0, 7), lock.cadence as VatCadence);
    throw new ConflictException(tmsg('{period} KDV beyanname kilidi bu ayı kapsıyor. Kapanışı geri açmak için önce KDV kilidini kaldırın.', { period: 'label' in range ? range.label : '' }));
  }
}

@Injectable()
export class FinanceControlsService {
  private readonly logger = new Logger('FinanceControls');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Optional() @Inject(MAIL_SENDER) private readonly mail?: MailSender,
    @Optional() @Inject(SMS_SENDER) private readonly sms?: SmsSender,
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
        dueReminderEmail: dto.dueReminderEmail ?? cur.dueReminderEmail,
        dueReminderSms: dto.dueReminderSms ?? cur.dueReminderSms,
        updatedByName: await actorName(tx, access),
      };
      await tx.financeControlSettings.upsert({ where: { businessId }, create: { accountId: access.accountId, businessId, ...next }, update: next });
      await audit(tx, access, { action: 'finance.control_settings_saved', entityType: 'BUSINESS', entityId: businessId, meta: { ...next, previous: { priceDeviationPct: cur.priceDeviationPct, costJumpPct: cur.costJumpPct, vatCadence: cur.vatCadence, dueReminderDays: cur.dueReminderDays, dueReminderEmail: cur.dueReminderEmail, dueReminderSms: cur.dueReminderSms } } });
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
      select: { kind: true, isReturn: true, vatBreakdown: true, withheldVat: true },
    });
    const byRate = new Map<string, { side: 'OUT' | 'IN'; rate: number; base: number; vat: number }>();
    let output = 0;
    let input = 0;
    // Satışta alıcının beyan edeceği, alışta bizim sorumlu sıfatıyla yatıracağımız KDV.
    let withheldSales = 0;
    let withheldPurchases = 0;
    for (const inv of invoices) {
      const sign = inv.isReturn ? -1 : 1;
      const side = inv.kind === 'SALES' ? 'OUT' : 'IN';
      if (side === 'OUT') withheldSales += sign * inv.withheldVat;
      else withheldPurchases += sign * inv.withheldVat;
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
    return { output: output - withheldSales, input, withheldSales, withheldPurchases, invoiceCount: invoices.length, byRate: [...byRate.values()].sort((a, b) => (a.side === b.side ? b.rate - a.rate : a.side === 'OUT' ? -1 : 1)) };
  }

  private async closeStates(tx: Tx, businessId: string, start: string, end: string) {
    const months = monthsBetween(start, end);
    const rows = await tx.accountingPeriod.findMany({ where: { businessId, period: { in: months } }, select: { period: true, status: true } });
    return months.map((m) => ({ month: m, label: periodText(periodLabel(m)), closed: rows.some((r) => r.period === m && r.status === 'CLOSED') }));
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
      if (pending) throw new ConflictException({ statusCode: 409, code: 'VAT_PENDING_INVOICES', message: tmsg('Dönemde onaylanmamış {count} fatura var. Beyanname kilidinden önce onaylayın ya da silin.', { count: pending }) });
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
          snapshot: { byRate: totals.byRate, withheldSales: totals.withheldSales, withheldPurchases: totals.withheldPurchases, invoiceCount: totals.invoiceCount, closes } as unknown as Prisma.InputJsonValue,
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
      let sends: PendingSend[] = [];
      try {
        const r = await this.db.run({ accountId }, (tx) => this.remindAccount(tx, accountId, today, now));
        out.push(...r.items);
        sends = r.sends;
      } catch (e) {
        this.logger.error(`Vade hatırlatması çalışmadı (${accountId}): ${(e as Error).message}`);
      }
      // Kayıt işlemi bittikten sonra gönderilir; sonuç aynı satıra yazılır.
      for (const job of sends) await this.deliver(job);
      // k5-finans B13: takılan (PENDING) ve başarısız (FAILED) gönderimleri yeniden dene.
      let retries: PendingSend[] = [];
      try {
        retries = await this.db.run({ accountId }, async (tx) => ((await financeRuns(tx, accountId, now)) ? this.retryAccount(tx, accountId, today, now) : []));
      } catch (e) {
        this.logger.error(`Vade hatırlatması yeniden denenemedi (${accountId}): ${(e as Error).message}`);
      }
      for (const job of retries) await this.deliver(job);
    }
    return out;
  }

  /**
   * k5-finans B13: gönderim satırını atomik olarak "talep eder": yalnız
   * okunduğu hâliyle (durum, deneme sayısı, son deneme anı) duruyorsa deneme
   * sayısını artırıp PENDING yapar. Eşzamanlı iki tur aynı satırı okusa da
   * yalnız biri talep eder; öteki 0 satır günceller ve göndermez.
   */
  private async claimSend(tx: Tx, row: { id: string; status: string; attempts: number; lastAttemptAt: Date }, now: Date): Promise<number | null> {
    const r = await tx.ledgerDueReminderSend.updateMany({
      where: { id: row.id, status: row.status, attempts: row.attempts, lastAttemptAt: row.lastAttemptAt },
      data: { status: 'PENDING', attempts: { increment: 1 }, lastAttemptAt: now, error: null, sentAt: null },
    });
    return r.count === 1 ? row.attempts + 1 : null;
  }

  /**
   * k5-finans B13: yeniden denenecek satır için iletiyi bugünkü cari bilgisiyle
   * yeniden kurar. Kanal kapatıldıysa, cari hatırlatma istemiyorsa ya da adres
   * artık yoksa gerekçe döner (gönderilmez).
   */
  private async rebuildSend(tx: Tx, row: { accountId: string; id: string; businessId: string; partyId: string; kind: string; refId: string; dueDate: Date; channel: string; amount: number }, today: string, attempt: number): Promise<{ job: PendingSend; recipient: string } | { error: string }> {
    const due = dayOf(row.dueDate);
    if (due < today) return { error: 'Vadesi geçtiği için yeniden gönderilmedi.' };
    const settings = await controlsOf(tx, row.businessId);
    if (row.channel === 'EMAIL' ? !settings.dueReminderEmail : !settings.dueReminderSms) return { error: 'Bu kanal işletme ayarında kapatıldı.' };
    const party = await tx.ledgerParty.findUnique({ where: { id: row.partyId }, select: { name: true, email: true, phone: true, noDueReminder: true } });
    if (!party || party.noDueReminder) return { error: 'Cari hatırlatma almak istemiyor.' };
    const lang = await accountLanguage(tx, row.accountId);
    let what = t(lang, 'Ödeme sözü');
    if (row.kind === 'INSTALLMENT') {
      const inst = await tx.ledgerPaymentPlanInstallment.findUnique({ where: { id: row.refId }, select: { seq: true, plan: { select: { title: true, status: true } } } });
      if (!inst || inst.plan.status !== 'ACTIVE') return { error: 'Ödeme planı artık etkin değil.' };
      what = t(lang, '{title} · {n}. taksit', { title: inst.plan.title, n: inst.seq });
    } else {
      const promise = await tx.ledgerPaymentPromise.findUnique({ where: { id: row.refId }, select: { cancelledAt: true } });
      if (!promise || promise.cancelledAt) return { error: 'Ödeme sözü iptal edildi.' };
    }
    const business = await tx.business.findUnique({ where: { id: row.businessId }, select: { name: true } });
    const msg = dueReminderText({ businessName: business?.name ?? '', partyName: party.name, amount: money(row.amount), due, today, what }, lang);
    if (row.channel === 'EMAIL') {
      const email = party.email?.trim();
      if (!email || !EMAIL_RE.test(email)) return { error: 'Carinin e-posta adresi yok.' };
      return { job: { accountId: row.accountId, id: row.id, attempt, channel: 'EMAIL', to: email, subject: msg.subject, text: msg.text }, recipient: email };
    }
    const phone = normalizePhone(party.phone);
    if (!phone) return { error: 'Carinin telefonu yok.' };
    return { job: { accountId: row.accountId, id: row.id, attempt, channel: 'SMS', to: phone, subject: '', text: asciiOnly(msg.sms.replace(/₺/g, 'TL ')).slice(0, 160) }, recipient: maskPhone(phone) };
  }

  /** Talep edilen satırı gönderime hazırlar; hazırlanamazsa aynı denemede FAILED yazar. */
  private async prepareClaimed(tx: Tx, row: Parameters<FinanceControlsService['rebuildSend']>[1], today: string, attempt: number): Promise<PendingSend | null> {
    const built = await this.rebuildSend(tx, row, today, attempt);
    if ('error' in built) {
      await tx.ledgerDueReminderSend.updateMany({ where: { id: row.id, attempts: attempt, status: 'PENDING' }, data: { status: 'FAILED', error: built.error } });
      return null;
    }
    if (built.recipient) await tx.ledgerDueReminderSend.updateMany({ where: { id: row.id, attempts: attempt }, data: { recipient: built.recipient } });
    return built.job;
  }

  /** k5-finans B13: hesabın yeniden denenecek gönderimleri (talep edilmiş olarak). */
  private async retryAccount(tx: Tx, accountId: string, today: string, now: Date): Promise<PendingSend[]> {
    const cutoff = new Date(now.getTime() - DUE_SEND_STALE_MS);
    const rows = await tx.ledgerDueReminderSend.findMany({
      where: { accountId, lastAttemptAt: { lte: cutoff }, OR: [{ status: 'PENDING' }, { status: 'FAILED', attempts: { lt: DUE_SEND_MAX_ATTEMPTS } }] },
      orderBy: { lastAttemptAt: 'asc' },
      take: 200,
    });
    const jobs: PendingSend[] = [];
    for (const row of rows) {
      const at = dueSendRetryAt(row);
      if (!at || at > now) continue;
      if (row.status === 'PENDING' && row.attempts >= DUE_SEND_MAX_ATTEMPTS) {
        // Son deneme de yarıda kaldı: artık kendiliğinden denenmez; elle denenebilir.
        await tx.ledgerDueReminderSend.updateMany({ where: { id: row.id, status: 'PENDING', attempts: row.attempts, lastAttemptAt: row.lastAttemptAt }, data: { status: 'FAILED', error: 'Gönderim yarıda kaldı.' } });
        continue;
      }
      const attempt = await this.claimSend(tx, row, now);
      if (attempt === null) continue;
      const job = await this.prepareClaimed(tx, row, today, attempt);
      if (job) jobs.push(job);
    }
    return jobs;
  }

  /**
   * k5-finans B13: yetkili kişi başarısız ya da takılı (15 dk'dan eski PENDING)
   * gönderimi elle yeniden dener. Kendiliğinden deneme sınırı (3) burada
   * uygulanmaz. Gönderim aynı istekte yapılır ve satırın son hâli döner.
   */
  async retryDueReminderSend(access: Access, id: string) {
    requireAny(access, ['FINANCE_MANAGE', 'FINANCE_APPROVE']);
    const now = this.now();
    const today = dayIn(now, TZ);
    const job = await this.db.run(access, async (tx) => {
      const row = await tx.ledgerDueReminderSend.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Gönderim kaydı bulunamadı.');
      if (!access.coversBusiness('FINANCE_MANAGE', row.businessId) && !access.coversBusiness('FINANCE_APPROVE', row.businessId)) throw new ForbiddenException('Bu işletme için yetkiniz yok.');
      if (row.status === 'SENT') throw new ConflictException('Bu hatırlatma zaten gönderildi.');
      if (row.status === 'PENDING' && row.lastAttemptAt.getTime() > now.getTime() - DUE_SEND_STALE_MS) throw new ConflictException('Gönderim sürüyor; biraz sonra yeniden bakın.');
      const attempt = await this.claimSend(tx, row, now);
      if (attempt === null) throw new ConflictException('Gönderim bu arada değişti; sayfayı yenileyin.');
      await audit(tx, access, { action: 'finance.due_reminder_retried', entityType: 'BUSINESS', entityId: row.businessId, meta: { sendId: id, partyId: row.partyId, channel: row.channel, dueDate: dayOf(row.dueDate), attempt, previousStatus: row.status } });
      return this.prepareClaimed(tx, row, today, attempt);
    });
    if (job) await this.deliver(job);
    return this.db.run(access, async (tx) => {
      const r = await tx.ledgerDueReminderSend.findUniqueOrThrow({ where: { id } });
      const party = await tx.ledgerParty.findUnique({ where: { id: r.partyId }, select: { name: true } });
      return this.sendView(r, party?.name ?? null, now, true);
    });
  }

  private sendView(r: Prisma.LedgerDueReminderSendGetPayload<object>, partyName: string | null, now: Date, canManage: boolean) {
    const retryAt = dueSendRetryAt(r);
    const stale = r.status === 'PENDING' && r.lastAttemptAt.getTime() <= now.getTime() - DUE_SEND_STALE_MS;
    return {
      id: r.id,
      partyId: r.partyId,
      partyName,
      kind: r.kind,
      dueDate: dayOf(r.dueDate),
      channel: r.channel,
      recipient: r.recipient,
      amount: r.amount,
      status: r.status,
      error: r.error,
      attempts: r.attempts,
      maxAttempts: DUE_SEND_MAX_ATTEMPTS,
      lastAttemptAt: r.lastAttemptAt,
      /** Kendiliğinden yeniden deneme zamanı; yoksa null. */
      nextRetryAt: r.status !== 'SENT' && retryAt ? retryAt : null,
      canRetry: canManage && (r.status === 'FAILED' || stale),
      createdAt: r.createdAt,
      sentAt: r.sentAt,
    };
  }

  /** k4-muhasebe B13: borçluya e-posta/SMS gönderir ve sonucu kayda yazar. */
  private async deliver(job: PendingSend) {
    let status: 'SENT' | 'FAILED' = 'SENT';
    let error: string | null = null;
    try {
      if (job.channel === 'EMAIL') {
        if (!this.mail) throw new Error('E-posta gönderimi yapılandırılmamış.');
        await this.mail.send({ to: job.to, subject: job.subject, text: job.text });
      } else {
        if (!this.sms || !this.sms.enabled) throw new Error('SMS gönderimi kapalı.');
        await this.sms.send({ to: job.to, text: job.text });
      }
    } catch (e) {
      status = 'FAILED';
      error = ((e as Error).message || 'Gönderilemedi.').slice(0, 300);
    }
    try {
      // k5-finans: sonuç yalnız bu denemeye yazılır (satır bu arada yeniden talep edildiyse dokunulmaz).
      await this.db.run({ accountId: job.accountId }, (tx) => tx.ledgerDueReminderSend.updateMany({ where: { id: job.id, attempts: job.attempt, status: 'PENDING' }, data: { status, error, sentAt: status === 'SENT' ? this.now() : null } }));
    } catch (e) {
      this.logger.error(`Vade hatırlatması sonucu yazılamadı (${job.id}): ${(e as Error).message}`);
    }
  }

  /** k4-muhasebe B13: borçluya giden hatırlatmaların geçmişi (son 200). */
  dueReminderSends(access: Access, businessId: string, partyId?: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
      if (!b) throw new NotFoundException('İşletme bulunamadı.');
      if (!LEDGER_READERS.some((p) => access.coversBusiness(p, businessId))) throw new ForbiddenException('Bu işletme için yetkiniz yok.');
      const rows = await tx.ledgerDueReminderSend.findMany({ where: { businessId, ...(partyId ? { partyId } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const parties = rows.length ? await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partyId))] } }, select: { id: true, name: true } }) : [];
      const nameOf = new Map(parties.map((p) => [p.id, p.name]));
      const canManage = access.coversBusiness('FINANCE_MANAGE', businessId) || access.coversBusiness('FINANCE_APPROVE', businessId);
      const now = this.now();
      return {
        canManage,
        items: rows.map((r) => this.sendView(r, nameOf.get(r.partyId) ?? null, now, canManage)),
      };
    });
  }

  /** k4-muhasebe B13: cari bazında "hatırlatma gönderme" işareti. */
  setPartyNoDueReminder(access: Access, partyId: string, noDueReminder: boolean) {
    requireAny(access, ['FINANCE_MANAGE', 'FINANCE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const p = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { id: true, businessId: true, noDueReminder: true } });
      if (!p) throw new NotFoundException('Cari bulunamadı.');
      if (!access.coversBusiness('FINANCE_MANAGE', p.businessId) && !access.coversBusiness('FINANCE_APPROVE', p.businessId)) throw new ForbiddenException('Bu işletme için yetkiniz yok.');
      await tx.ledgerParty.update({ where: { id: partyId }, data: { noDueReminder } });
      await audit(tx, access, { action: 'finance.party_due_reminder_set', entityType: 'BUSINESS', entityId: p.businessId, meta: { partyId, noDueReminder, previous: p.noDueReminder } });
      return { id: partyId, noDueReminder };
    });
  }

  /**
   * Ödenmemiş alış faturasının vadesi. Ayarlanan günden vadeye kadar açık bir
   * penceredir: o gün onaylanmamış ya da zamanlayıcısı çalışmamış fatura
   * kaçmaz. Kalan tutar yazılır; süren ödeme planındaki fatura taksitinden
   * bildirildiği için burada atlanır.
   */
  private async remindInvoices(tx: Tx, accountId: string, today: string, daysOf: (businessId: string) => number, accesses: Access[]) {
    const res: { accountId: string; kind: string; refId: string; notified: number }[] = [];
    const rows = await tx.ledgerInvoice.findMany({
      where: { kind: 'PURCHASE', status: 'APPROVED', isReturn: false, deletedAt: null, partyType: { not: 'BRANCH' }, dueDate: { gte: dbDay(today), lte: dbDay(plusDaysIso(today, 14)) } },
      select: { id: true, businessId: true, branchId: true, partyId: true, documentNo: true, dueDate: true, grandTotal: true, party: { select: { name: true } } },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    });
    const inWindow = rows.filter((r) => dayOf(r.dueDate!) <= plusDaysIso(today, daysOf(r.businessId)));
    if (!inWindow.length) return res;
    const sent = new Set((await tx.ledgerDueReminder.findMany({ where: { kind: 'INVOICE', refId: { in: inWindow.map((r) => r.id) } }, select: { refId: true, dueDate: true } })).map((r) => `${r.refId}:${dayOf(r.dueDate)}`));
    const due = inWindow.filter((r) => !sent.has(`${r.id}:${dayOf(r.dueDate!)}`));
    if (!due.length) return res;
    const paid = await paidAmounts(tx, due.map((r) => r.id));
    const plans = await tx.ledgerPaymentPlan.findMany({ where: { status: 'ACTIVE', side: 'PAYABLE', partyId: { in: [...new Set(due.flatMap((r) => r.partyId ?? []))] } }, select: { invoiceIds: true } });
    const planned = new Set(plans.flatMap((p) => (Array.isArray(p.invoiceIds) ? p.invoiceIds : [])));
    for (const inv of due) {
      const open = inv.grandTotal - (paid.get(inv.id)?.closed ?? 0);
      if (open <= 0 || planned.has(inv.id)) continue;
      const day = dayOf(inv.dueDate!);
      const marker = await tx.ledgerDueReminder.createMany({ data: [{ accountId, kind: 'INVOICE', refId: inv.id, dueDate: dbDay(day) }], skipDuplicates: true });
      if (!marker.count) continue;
      const branch = { id: inv.branchId, businessId: inv.businessId };
      const notified = await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'FINANCE_INVOICE_DUE',
        title: (lang) => t(lang, 'Ödeme vadesi: {party}', { party: inv.party?.name ?? t(lang, 'Cari') }).slice(0, 120),
        body: (lang) => {
          const vars = { what: t(lang, '{no} numaralı alış faturası', { no: inv.documentNo }), amount: money(open), total: money(inv.grandTotal), date: day.split('-').reverse().join('.') };
          if (open < inv.grandTotal) return day === today ? t(lang, '{what}: kalan {amount} bugün ödenecek (fatura toplamı {total}).', vars) : t(lang, '{what}: kalan {amount} {date} tarihinde ödenecek (fatura toplamı {total}).', vars);
          return day === today ? t(lang, '{what}: {amount} bugün ödenecek.', vars) : t(lang, '{what}: {amount} {date} tarihinde ödenecek.', vars);
        },
        entityType: 'INVOICE',
        entityId: inv.id,
        link: `/panel/finans/faturalar?belge=${inv.id}`,
        branchId: inv.branchId,
        // Faturayı açabilen kişi: yalnız "gider yönetme" izni olan tutarı göremez.
        recipients: accesses.filter((a) => a.coversBranch('FINANCE_VIEW', branch)).map((a) => a.membershipId),
      });
      await tx.ledgerDueReminder.updateMany({ where: { kind: 'INVOICE', refId: inv.id, dueDate: dbDay(day) }, data: { notified } });
      res.push({ accountId, kind: 'INVOICE', refId: inv.id, notified });
    }
    return res;
  }

  private async remindAccount(tx: Tx, accountId: string, today: string, now: Date): Promise<{ items: { accountId: string; kind: string; refId: string; notified: number }[]; sends: PendingSend[] }> {
    if (!(await financeRuns(tx, accountId, now))) return { items: [], sends: [] };
    const res: { accountId: string; kind: string; refId: string; notified: number }[] = [];
    const sends: PendingSend[] = [];
    const settings = await tx.financeControlSettings.findMany({ select: { businessId: true, dueReminderDays: true, dueReminderEmail: true, dueReminderSms: true } });
    const channelsOf = (businessId: string) => {
      const row = settings.find((x) => x.businessId === businessId);
      return { email: row?.dueReminderEmail ?? false, sms: row?.dueReminderSms ?? false };
    };
    const daysOf = (businessId: string) => settings.find((s) => s.businessId === businessId)?.dueReminderDays ?? DEFAULT_CONTROLS.dueReminderDays;
    const horizon = dbDay(plusDaysIso(today, 14));
    // Kişiye özel izin kaldırması da sayılır: gideri göremeyen kişiye tutar gitmez.
    const accesses = await memberAccesses(tx, accountId, true);
    res.push(...(await this.remindInvoices(tx, accountId, today, daysOf, accesses)));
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
    const parties = partyIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true, email: true, phone: true, noDueReminder: true } }) : [];
    const nameOf = new Map(parties.map((p) => [p.id, p.name]));
    const partyOf = new Map(parties.map((p) => [p.id, p]));
    const businessIds = [...new Set(items0BusinessIds(installments, promises))];
    const businesses = businessIds.length ? await tx.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, name: true } }) : [];
    const businessName = new Map(businesses.map((b) => [b.id, b.name]));

    const items = [
      ...installments.map((i) => ({ kind: 'INSTALLMENT', refId: i.id, due: dayOf(i.dueDate), businessId: i.plan.businessId, partyId: i.plan.partyId, side: i.plan.side, amount: i.amount, what: (lang: Lang) => t(lang, '{title} · {n}. taksit', { title: i.plan.title, n: i.seq }) })),
      ...promises.map((p) => ({ kind: 'PROMISE', refId: p.id, due: dayOf(p.promiseDate), businessId: p.businessId, partyId: p.partyId, side: p.side, amount: p.amount, what: (lang: Lang) => t(lang, 'Ödeme sözü') })),
    ];
    for (const it of items) {
      if (plusDaysIso(today, daysOf(it.businessId)) !== it.due) continue;
      const marker = await tx.ledgerDueReminder.createMany({ data: [{ accountId, kind: it.kind, refId: it.refId, dueDate: dbDay(it.due) }], skipDuplicates: true });
      if (!marker.count) continue;
      const party = (lang: Lang) => nameOf.get(it.partyId) ?? t(lang, 'Cari');
      const collect = it.side === 'RECEIVABLE';
      const isToday = it.due === today;
      const dueDate = `${it.due.slice(8, 10)}.${it.due.slice(5, 7)}.${it.due.slice(0, 4)}`;
      const dueBody = (lang: Lang) => {
        const vars = { what: it.what(lang), amount: money(it.amount), date: dueDate };
        if (collect) return isToday ? t(lang, '{what}: {amount} bugün tahsil edilecek.', vars) : t(lang, '{what}: {amount} {date} tarihinde tahsil edilecek.', vars);
        return isToday ? t(lang, '{what}: {amount} bugün ödenecek.', vars) : t(lang, '{what}: {amount} {date} tarihinde ödenecek.', vars);
      };
      const notified = await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'FINANCE_DUE_REMINDER',
        title: (lang) => (collect ? t(lang, 'Tahsilat vadesi: {party}', { party: party(lang) }) : t(lang, 'Ödeme vadesi: {party}', { party: party(lang) })).slice(0, 120),
        body: dueBody,
        link: `/panel/finans/cariler/${it.partyId}`,
        recipients: recipientsOf(it.businessId),
      });
      await tx.ledgerDueReminder.update({ where: { accountId_kind_refId_dueDate: { accountId, kind: it.kind, refId: it.refId, dueDate: dbDay(it.due) } }, data: { notified } });
      res.push({ accountId, kind: it.kind, refId: it.refId, notified });
      // k4-muhasebe B13: borçlu cari (alacak tarafı) için e-posta/SMS; ayar kapalıysa ya da cari istemiyorsa gitmez.
      const ch = channelsOf(it.businessId);
      const p = partyOf.get(it.partyId);
      if (!collect || !p || p.noDueReminder || (!ch.email && !ch.sms)) continue;
      const lang = await accountLanguage(tx, accountId);
      const msg = dueReminderText({ businessName: businessName.get(it.businessId) ?? '', partyName: p.name, amount: money(it.amount), due: it.due, today, what: it.what(lang) }, lang);
      const email = p.email?.trim();
      const phone = normalizePhone(p.phone);
      const targets: { channel: 'EMAIL' | 'SMS'; to: string; recipient: string; subject: string; text: string }[] = [];
      if (ch.email && email && EMAIL_RE.test(email)) targets.push({ channel: 'EMAIL', to: email, recipient: email, subject: msg.subject, text: msg.text });
      if (ch.sms && phone) targets.push({ channel: 'SMS', to: phone, recipient: maskPhone(phone), subject: '', text: asciiOnly(msg.sms.replace(/₺/g, 'TL ')).slice(0, 160) });
      for (const target of targets) {
        const row = await tx.ledgerDueReminderSend.createManyAndReturn({
          data: [{ accountId, businessId: it.businessId, partyId: it.partyId, kind: it.kind, refId: it.refId, dueDate: dbDay(it.due), channel: target.channel, recipient: target.recipient, amount: it.amount, attempts: 1, lastAttemptAt: now }],
          skipDuplicates: true,
          select: { id: true },
        });
        if (row[0]) sends.push({ accountId, id: row[0].id, attempt: 1, channel: target.channel, to: target.to, subject: target.subject, text: target.text });
      }
    }
    return { items: res, sends };
  }
}

const items0BusinessIds = (installments: { plan: { businessId: string } }[], promises: { businessId: string }[]) => [...installments.map((i) => i.plan.businessId), ...promises.map((p) => p.businessId)];
