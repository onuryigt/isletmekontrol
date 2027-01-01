/**
 * POS-6: fiş belgesi üretimi (docs/pos-6.md). Etkin şablon seçilir (şubeye
 * özel > işletmenin > yerleşik varsayılan) ve veri `renderReceipt` ile
 * belgeye çevrilir.
 * SÖZLEŞME (mutfak ve kuyruk bunu kullanır):
 *  - `document(tx, scope, kind, data, opts)` → belge + şablon kimliği/sürümü.
 *    KITCHEN türüyle gelen iptal/zayi verisi VOID, taşıma/birleşme verisi MOVE
 *    şablonuyla basılır. Mutfak şablonu istasyona özelse (`stationIds`) o
 *    istasyonda öne geçer.
 *  - `printSettings(tx, businessId)` → geçerli yazdırma ayarları ve kurallar
 *    (kurallar saklanmamışsa ayarlardan türetilmiş tablo).
 *  - `billData(tx, scope, ticketId, kind)` → adisyondan hesap/kapanış fişi verisi.
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { hiddenOptions, isHiddenOnBill } from '../option-print';
import type { Tx } from '../../db/prisma.service';
import { allocate, vatOf } from '../money';
import { i18nOf } from '../catalog-extras';
import { effectiveSettings } from '../settings';
import { footerOf } from '../qr/kiosk-settings';
import { receiptTrackingUrl } from '../qr/receipt-tracking';
import { priceOf } from '../pricing';
import type { BillReceiptData, KitchenReceiptData, LabelReceiptData, PrintDocument, PrintRule, ReceiptBlock, ReceiptDetail, ReceiptKind, ReportReceiptData } from './print-types';
import { effectivePrintSettings, effectiveRules, type PrintSettingsValues } from './print-settings';
import { defaultBlocks, safeBlocks } from './receipt-blocks';
import { AccountFileStorage } from '../../account/account-files';
import { receiptLogo } from './receipt-logo';
import { renderReceipt, tipsAllowed } from './receipt-render';

export interface ReceiptScope {
  accountId: string;
  businessId: string;
  branchId: string;
}

type TemplateRow = { id: string; branchId: string | null; version: number; blocks: Prisma.JsonValue; stationIds: string[] };

/** KITCHEN türüyle gelen iptal/taşıma verisi kendi şablonuyla basılır. */
export function templateKindFor(kind: ReceiptKind, data: unknown): ReceiptKind {
  if (kind !== 'KITCHEN') return kind;
  const k = (data as { kind?: string } | null)?.kind;
  if (k === 'VOID' || k === 'WASTE') return 'VOID';
  if (k === 'MOVE' || k === 'MERGE') return 'MOVE';
  return 'KITCHEN';
}

/**
 * Etkin şablon: şubeye özel etkin şablon işletmeninkinden önce gelir; mutfak
 * şablonunda istasyona özel olan genel olandan önce gelir, başka istasyona
 * özel olan atlanır. Yoksa `null` (yerleşik varsayılan).
 */
export async function activeTemplate(tx: Tx, scope: { businessId: string; branchId: string | null }, kind: ReceiptKind, stationId?: string | null): Promise<TemplateRow | null> {
  const rows = await tx.posReceiptTemplate.findMany({
    where: { businessId: scope.businessId, kind, isActive: true, archivedAt: null, OR: [{ branchId: null }, ...(scope.branchId ? [{ branchId: scope.branchId }] : [])] },
    select: { id: true, branchId: true, version: true, blocks: true, stationIds: true, updatedAt: true },
    orderBy: { updatedAt: 'desc' },
  });
  const fits = rows.filter((r) => !r.stationIds.length || (!!stationId && r.stationIds.includes(stationId)));
  const score = (r: TemplateRow) => (r.branchId ? 2 : 0) + (r.stationIds.length ? 1 : 0);
  fits.sort((a, b) => score(b) - score(a));
  return fits[0] ?? null;
}

type LogoRaster = Awaited<ReturnType<typeof receiptLogo>>['raster'];

/** Adisyondaki uçuşun fişe yazılışı. */
const flightLine = (pass: Prisma.JsonValue) => {
  const p = (pass ?? {}) as { flight?: string; from?: string; to?: string; seat?: string };
  return p.flight ? [p.flight, p.from && p.to && `${p.from}-${p.to}`, p.seat].filter(Boolean).join(' ') : null;
};

@Injectable()
export class PosReceiptsService {
  constructor(private readonly files: AccountFileStorage = new AccountFileStorage()) {}

  /** Fişteki bahşiş önerisinin oranları: işletmenin satış ekranı ayarı (telefondaki öneriyle aynı katman). */
  async tipRates(tx: Tx, scope: Pick<ReceiptScope, 'accountId' | 'businessId'>, blocks: ReceiptBlock[]): Promise<number[] | undefined> {
    if (!blocks.some((b) => b.type === 'TOTALS' && b.enabled && b.options?.tipSuggestions === true)) return undefined;
    const { accountId, businessId } = scope;
    const row = await tx.posSettings.findFirst({ where: { accountId, businessId }, select: { settings: true } });
    return effectiveSettings({ business: row?.settings }).values.tipPresets;
  }

  private async logoKey(tx: Tx, { accountId, businessId }: Pick<ReceiptScope, 'accountId' | 'businessId'>): Promise<string | null> {
    const key = (await tx.business.findFirst({ where: { id: businessId, accountId }, select: { logoKey: true } }))?.logoKey;
    return key?.startsWith(`${accountId}/settings/logo/${businessId}/`) ? key : null;
  }

  /** Hesap fişine basılacak logonun dosyası; ayar ya da şablondaki logo kapalıysa null. */
  async billLogoKey(tx: Tx, scope: Pick<ReceiptScope, 'accountId' | 'businessId'>, blocks: ReceiptBlock[], settings: { logoOnReceipt: boolean }): Promise<string | null> {
    return settings.logoOnReceipt && blocks.some((b) => b.type === 'LOGO' && b.enabled) ? this.logoKey(tx, scope) : null;
  }

  /** Kasanın bağlantı yokken basacağı logo, yazıcı genişliğine göre. Okunamayan görselde null: fiş logosuz basılır. */
  async logoByColumns(key: string, columns: number[]): Promise<Record<string, LogoRaster> | null> {
    try {
      const file = await this.files.read(key);
      const out: Record<string, LogoRaster> = {};
      for (const c of new Set(columns)) out[c] = (await receiptLogo(file, c, false)).raster;
      return Object.keys(out).length ? out : null;
    } catch {
      return null;
    }
  }

  async render(tx: Tx, scope: Pick<ReceiptScope, 'accountId' | 'businessId'>,
    args: Parameters<typeof renderReceipt>, preview = false) {
    const [kind, blocks, given, columns, settings] = args;
    // Ön izlemede açılan seçenek örnek fişte de görünür.
    const tipRates = kind === 'BILL' && (preview || tipsAllowed(given as BillReceiptData)) ? await this.tipRates(tx, scope, blocks) : undefined;
    const data = tipRates ? { ...(given as BillReceiptData), tipRates } : given;
    const plain = () => renderReceipt(kind, blocks, data, columns, { ...settings, logoOnReceipt: false });
    if (kind !== 'BILL' || !blocks.some(b => b.type === 'LOGO' && b.enabled)) return { document: plain() };
    if (!settings?.logoOnReceipt) return { document: plain(), logoWarning: 'Yazdırma ayarlarında “Fişte logo” kapalı.' };
    const { businessId } = scope;
    const key = await this.logoKey(tx, scope);
    if (!key) {
      return { document: plain(), logoWarning: 'İşletme ayarlarından bir logo yükleyin.' };
    }
    try {
      const { raster, logoPreview } = await receiptLogo(await this.files.read(key), columns, preview);
      const bill = data as BillReceiptData;
      const document = renderReceipt(kind, blocks, {
        ...bill, business: { ...bill.business, logoUrl: `/businesses/${businessId}/logo` },
      }, columns, settings);
      for (const line of document.lines) if (line.kind === 'image') line.raster = raster;
      return { document, logoPreview };
    } catch {
      return { document: plain(), logoWarning: 'Logo baskıya hazırlanamadı. Görseli kontrol edip yeniden yükleyin.' };
    }
  }

  async document(
    tx: Tx,
    scope: ReceiptScope,
    kind: ReceiptKind,
    data: KitchenReceiptData | BillReceiptData | ReportReceiptData | LabelReceiptData,
    opts: { columns: number; stationId?: string | null; trackingTicketId?: string },
  ): Promise<{ document: PrintDocument; templateId: string | null; templateVersion: number | null }> {
    const effKind = templateKindFor(kind, data);
    const [tpl, settings] = await Promise.all([activeTemplate(tx, scope, effKind, opts.stationId), this.printSettings(tx, scope.businessId)]);
    const blocks = tpl ? safeBlocks(effKind, tpl.blocks) : defaultBlocks(effKind);
    const qr = blocks.filter((b) => b.enabled && b.type === 'QR');
    const digital = qr.some((b) => b.options.digitalReceipt === true);
    if (effKind === 'BILL' && 'wifi' in data && opts.trackingTicketId && (digital || qr.some((b) => b.options.orderTracking === true))) {
      data = { ...data, trackingUrl: receiptTrackingUrl({ accountId: scope.accountId, branchId: scope.branchId, ticketId: opts.trackingTicketId }, Date.now(), digital ? 'receipt' : 'tracking') };
    }
    if (effKind === 'REPORT' && 'summary' in data) {
      const noSaleOpened = await tx.posDeviceCommand.count({
        where: {
          accountId: scope.accountId, branchId: scope.branchId, type: 'DRAWER_OPEN', reason: 'NO_SALE',
          status: 'OK', createdAt: { gte: new Date(data.from), lt: new Date(data.to) },
        },
      });
      data = { ...data, noSaleOpened };
    }
    const { document, logoWarning } = await this.render(tx, scope, [effKind, blocks, data, opts.columns, settings.values]);
    if (settings.values.logoOnReceipt && logoWarning) Logger.warn(logoWarning, 'PosReceiptsService');
    return { document, templateId: tpl?.id ?? null, templateVersion: tpl?.version ?? null };
  }

  async printSettings(tx: Tx, businessId: string): Promise<{ values: PrintSettingsValues; rules: PrintRule[] }> {
    const row = await tx.posPrintSettings.findUnique({ where: { businessId }, select: { settings: true, rules: true } });
    const values = effectivePrintSettings(row?.settings);
    return { values, rules: effectiveRules(row?.rules, values).rules };
  }

  async billData(tx: Tx, scope: ReceiptScope, ticketId: string, kind: 'BILL' | 'RECEIPT'): Promise<BillReceiptData> {
    const t = await tx.posTicket.findUnique({
      where: { id: ticketId },
      include: {
        lines: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        payments: { orderBy: { createdAt: 'asc' } },
        table: { select: { name: true, area: { select: { name: true } } } },
        branch: { select: { id: true, name: true, timezone: true } },
        business: { select: { id: true, name: true, legalName: true, address: true, district: true, city: true, phone: true, taxOffice: true, taxNumber: true, logoKey: true, timezone: true, currency: true } },
      },
    });
    if (!t || t.accountId !== scope.accountId || t.businessId !== scope.businessId || t.branchId !== scope.branchId) throw new NotFoundException('Adisyon bulunamadı.');
    const live = t.lines.filter((l) => !l.removedAt);
    const pricing = priceOf(t);
    const kids = new Map<string, typeof live>();
    for (const l of live) if (l.parentLineId) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) ?? []), l]);
    const hidden = new Set((await hiddenOptions(tx, scope.businessId)).bill);
    const detailOf = (id: string): ReceiptDetail[] =>
      (kids.get(id) ?? []).flatMap((c) => {
        const uq = c.unitQuantity === null ? 1 : Number(c.unitQuantity);
        return [{ kind: c.kind, name: c.name, ...(uq !== 1 ? { quantity: uq } : {}), group: c.groupName ?? c.slotName ?? null, ...(isHiddenOnBill(c, hidden) ? { noPrint: true } : {}) }, ...detailOf(c.id)];
      });
    const tops = live.filter((l) => !l.parentLineId);
    const setIds = [...new Set(tops.filter((l) => l.kind === 'SET' && l.menuItemId).map((l) => l.menuItemId!))];
    const single = new Set(
      setIds.length ? (await tx.posMenuItem.findMany({ where: { id: { in: setIds }, printAsSingleLine: true }, select: { id: true } })).map((m) => m.id) : [],
    );
    const itemIds = [...new Set(tops.filter((l) => l.menuItemId).map((l) => l.menuItemId!))];
    const items = new Map(
      itemIds.length ? (await tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, saleUnit: true, nameI18n: true } })).map((m) => [m.id, m]) : [],
    );

    // KDV tablosu: oran başına net ve KDV; servis ücreti oranlara net ağırlığıyla paylaştırılır.
    const byRate = new Map<number, { gross: number; tax: number }>();
    for (const l of live) {
      const p = pricing.lines.get(l.id);
      if (!p) continue;
      const cur = byRate.get(l.taxRateBp) ?? { gross: 0, tax: 0 };
      cur.gross += p.net;
      cur.tax += p.tax;
      byRate.set(l.taxRateBp, cur);
    }
    if (pricing.serviceCharge > 0 && byRate.size) {
      const rates = [...byRate.keys()];
      const parts = allocate(pricing.serviceCharge, rates.map((r) => Math.max(0, byRate.get(r)!.gross)));
      rates.forEach((r, i) => {
        const cur = byRate.get(r)!;
        cur.gross += parts[i];
        cur.tax += vatOf(parts[i], r);
      });
    }
    const taxes = [...byRate.entries()]
      .filter(([, v]) => v.gross !== 0)
      .sort((a, b) => a[0] - b[0])
      .map(([rateBp, v]) => ({ rateBp, base: v.gross - v.tax, tax: v.tax }));

    const online = await tx.posDelivery.count({ where: { accountId: scope.accountId, ticketId: t.id, OR: [{ collected: true }, { paymentChannel: 'ONLINE' }] } });
    const info = await tx.posBranchInfo.findUnique({ where: { branchId: t.branchId }, select: { wifi: true, receiptFooter: true, qrUrl: true } });
    const biz = t.business;
    // Satışı yazılmış adisyon satıldığı birimde basılır; işletmenin ayarı sonradan farklı olabilir.
    const sold = t.status === 'OPEN' || !t.saleId ? null : await tx.sale.findUnique({ where: { id: t.saleId }, select: { currency: true } });
    const place = [biz.district, biz.city].filter(Boolean).join('/');
    const now = new Date().toISOString();
    return {
      kind,
      business: {
        name: biz.name,
        legalName: biz.legalName,
        address: [biz.address, place].filter(Boolean).join(' ') || null,
        phone: biz.phone,
        taxOffice: biz.taxOffice,
        taxNumber: biz.taxNumber,
        logoUrl: biz.logoKey ? `/businesses/${biz.id}/logo` : null,
      },
      branchName: t.branch.name,
      ticketNumber: t.number,
      callNumber: t.callNumber,
      tableName: t.table?.name ?? null,
      areaName: t.table?.area.name ?? null,
      orderType: t.orderType,
      typeName: t.typeName,
      flight: flightLine(t.boardingPass),
      openedAt: t.openedAt.toISOString(),
      closedAt: t.closedAt?.toISOString() ?? null,
      printedAt: now,
      timezone: t.branch.timezone ?? biz.timezone,
      staffName: t.closedByName ?? t.openedByName,
      waiterName: t.waiterName,
      customerName: t.customerName,
      customerLabel: t.customerLabel,
      guestCount: t.guestCount,
      ticketNote: t.ticketNote,
      lines: tops.map((l) => {
        const top = pricing.tops.get(l.id);
        const q = Number(l.quantity);
        const item = l.menuItemId ? items.get(l.menuItemId) : undefined;
        const gross = top?.gross ?? l.total;
        return {
          name: l.name,
          quantity: q,
          unitPrice: q > 0 ? Math.round(gross / q) : l.unitPrice,
          total: gross,
          due: top?.net ?? gross,
          detail: detailOf(l.id),
          note: l.note,
          treat: l.treat,
          discount: top ? top.lineDiscount + (top.treat ? 0 : Math.min(top.promo, gross)) : 0,
          ...(l.menuItemId && single.has(l.menuItemId) ? { printAsSingleLine: true } : {}),
          taxRateBp: l.taxRateBp,
          course: l.course,
          // M26: konaklama kalemi fişte gece birimiyle.
          ...(item?.saleUnit === 'LODGING' ? { unit: 'gece' } : {}),
          ...(item?.saleUnit === 'KG' ? { weighed: true } : {}),
          ...(item?.nameI18n ? { names: i18nOf(item.nameI18n) } : {}),
        };
      }),
      subtotal: pricing.subtotal,
      // Kalem tablosunda kalem indirimi ayrıca yazılır; toplamda kalem + adisyon indirimi ve promosyon.
      discountTotal: pricing.discountTotal + pricing.promoTotal,
      serviceCharge: pricing.serviceCharge,
      treatTotal: pricing.treatTotal,
      total: pricing.total,
      taxes,
      payments: t.payments.filter(p => p.status === 'SUCCESS' || p.status === 'PENDING_DEVICE_VOID').map((p) => ({ name: p.name, amount: p.amount, tip: p.tip, tendered: p.tendered, change: p.change, ...(p.foreignCode ? { foreign: { code: p.foreignCode, amount: p.foreignAmount!, rate: Number(p.foreignRate) } } : {}) })),
      paidTotal: t.paidTotal,
      ...(online || t.payments.some((p) => p.status === 'PENDING') ? { paymentStarted: true } : {}),
      wifi: shownWifi(info?.wifi),
      qr: info?.qrUrl ? { url: info.qrUrl, caption: null } : null,
      footer: await footerOf(tx, scope, t.id, info?.receiptFooter ?? null),
      currency: sold?.currency ?? biz.currency,
    };
  }
}

/** Saklanan Wi-Fi listesi (bozuk kayıt atlanır). */
export function parseWifi(raw: unknown): { ssid: string; password: string | null; label: string | null }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is Record<string, unknown> => typeof w === 'object' && w !== null && typeof (w as { ssid?: unknown }).ssid === 'string')
    .map((w) => ({ ssid: String(w.ssid), password: typeof w.password === 'string' && w.password ? w.password : null, label: typeof w.label === 'string' && w.label ? w.label : null }));
}

/** Fiş ve müşteri ekranı uzamasın: listenin ilk ağları yazılır, tamamı QR menüdedir. */
export const SHOWN_WIFI = 5;
export const shownWifi = (raw: unknown) => parseWifi(raw).slice(0, SHOWN_WIFI);

export const WIFI_HIDDEN = '••••••••';
const escaped = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Basılmış fiş metninde Wi-Fi şifresini gizler. Kayıtlı şifre alt satıra bölünmüşse de
 * bulunur; sonradan değişen şifrenin de fişteki yeri kapanır.
 */
export function hideWifiPasswords(content: string, wifi: { password: string | null }[]): string {
  const known = wifi.flatMap((w) => (w.password ? [[...w.password].map(escaped).join('\\s*')] : [])).sort((a, b) => b.length - a.length);
  const out = known.length ? content.replace(new RegExp(`(Şifre:\\s*)(?:${known.join('|')})`, 'g'), `$1${WIFI_HIDDEN}`) : content;
  return out.replace(/^([ \t]*WiFi:[^\n]*?(?:\n[^\n]*?)??Şifre:\s*)[^\n]+/gm, `$1${WIFI_HIDDEN}`);
}

/** Adisyon verisinden mutfak/iptal/taşıma fişi verisi (ön izlemede "son adisyonla"). */
export function kitchenFromBill(bill: BillReceiptData, kind: KitchenReceiptData['kind']): KitchenReceiptData {
  return {
    kind,
    businessName: bill.business.name,
    branchName: bill.branchName,
    stationName: null,
    ticketNumber: bill.ticketNumber,
    callNumber: bill.callNumber,
    tableName: bill.tableName,
    areaName: bill.areaName,
    fromTableName: kind === 'MOVE' || kind === 'MERGE' ? '—' : null,
    orderType: bill.orderType,
    typeName: bill.typeName,
    guestCount: bill.guestCount,
    waiterName: bill.waiterName,
    staffName: bill.staffName ?? '',
    terminalName: null,
    at: bill.printedAt,
    timezone: bill.timezone,
    course: null,
    courseName: null,
    ticketNote: bill.ticketNote,
    reason: kind === 'VOID' || kind === 'WASTE' ? 'Ön izleme' : null,
    items: bill.lines.map((l) => ({ name: l.name, quantity: l.quantity, detail: l.detail, note: l.note, printAsSingleLine: l.printAsSingleLine, weighed: l.weighed, names: l.names, course: l.course })),
  };
}
