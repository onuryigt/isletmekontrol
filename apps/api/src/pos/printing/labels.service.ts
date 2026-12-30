/**
 * POS-6: ürün etiketi basımı (panel, POS_MANAGE). Kardo "Barkod Etiketleri"
 * (`KK ESL:62`): ürün seçip A4 ya da 60×40 mm PDF. Bizde ek olarak ürün
 * başına adet, tartılı üründe birim fiyat (₺/kg), son kullanılan ölçünün
 * işletmede hatırlanması ve "değişenleri bas" (son basımdan beri fiyatı
 * değişen ürünler; her basım `PosLabelPrint` olarak saklanır).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPrinter } from '@prisma/client';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { effectivePrice } from '../catalog.service';
import { branchListPrices } from '../price-lists/price-lists';
import type { StaffCtx } from '../pos-auth.service';
import { labelPrinter } from './terminal-print';
import { PosPrintQueueService } from './print-queue.service';
import { PosReceiptsService } from './receipts.service';
import { DEFAULT_LABEL_FIELDS, labelsPdf, pageCount, type LabelFields, type LabelItem, type LabelOrientation, type LabelSize, type LabelTextSize } from './labels';
import { diffFromDefaults, effectivePrintSettings, isLabelSize, LABEL_MM } from './print-settings';
import { tmsg } from '../../i18n/msg';

const PERM = 'POS_MANAGE';
/** Tek istekte en çok etiket (A4'te 42 sayfa). */
export const MAX_LABELS = 1000;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export interface LabelsPdfInput {
  businessId?: string;
  branchId?: string;
  size?: LabelSize;
  orientation?: LabelOrientation;
  items: { menuItemId: string; copies?: number }[];
  fields?: Partial<LabelFields>;
  textSize?: Partial<LabelTextSize>;
}

function checkSize(size: LabelSize | null | undefined) {
  if (size === undefined || size === null || isLabelSize(size)) return;
  throw bad('POS_LABEL_SIZE', tmsg('Etiket ölçüsü A4 ya da en x boy olmalı (ör. 58x30); en ve boy {en_az}–{en_cok} mm.', { en_az: LABEL_MM.min, en_cok: LABEL_MM.max }));
}

@Injectable()
export class PosLabelsService {
  constructor(private readonly db: PrismaService, private readonly queue: PosPrintQueueService, private readonly receipts: PosReceiptsService) {}

  /** Etiket yazıcısında şubenin etkin etiket şablonu ve katalog fiyatı geçer. */
  print(access: Access, input: LabelsPdfInput & { printerId: string; clientRequestId: string }) {
    checkSize(input.size);
    return this.db.run(access, async tx => {
      const { businessId, branchId, timezone, currency } = await this.scope(tx, access, input.businessId, input.branchId);
      if (!branchId) throw bad('POS_LABEL_SCOPE', tmsg('Şube seçin.'));
      const printer = await tx.posPrinter.findFirst({ where: { id: input.printerId, branchId, kind: 'PRINTER', deviceType: 'LABEL', archivedAt: null } });
      if (!printer) throw bad('POS_PRINTER_INVALID', tmsg('Etkin bir etiket yazıcısı seçin.'));
      if (input.items.reduce((n, i) => n + (i.copies ?? 1), 0) > MAX_LABELS) throw bad('POS_LABEL_TOO_MANY', tmsg('En çok 1000 etiket basılabilir.'));
      return this.enqueue(tx, { accountId: access.accountId, businessId, branchId, timezone, currency, printer, by: await actorName(tx, access) }, input);
    });
  }

  /** Kasadaki personel: cihazın etiket yazıcısından tek ürün. Fiyatı şubenin geçerli fiyatıdır. */
  printFromTerminal(ctx: StaffCtx, dto: { clientRequestId: string; menuItemId: string; copies?: number }) {
    return this.db.run({ accountId: ctx.accountId }, async tx => {
      const printer = await labelPrinter(tx, ctx);
      if (!printer) throw bad('POS_LABEL_PRINTER_REQUIRED', tmsg('Bu cihaz için etiket yazıcısı seçilmemiş. Yazıcılar sayfasından seçin.'));
      const { accountId, businessId, branchId, timezone, currency } = ctx;
      return this.enqueue(tx, { accountId, businessId, branchId, timezone, currency, printer, by: ctx.staffName, terminalId: ctx.terminalId },
        { clientRequestId: dto.clientRequestId, items: [{ menuItemId: dto.menuItemId, copies: dto.copies }] });
    });
  }

  private async enqueue(tx: Tx, to: { accountId: string; businessId: string; branchId: string; timezone: string; currency: string; printer: PosPrinter; by: string | null; terminalId?: string }, input: Pick<LabelsPdfInput, 'items'> & { clientRequestId: string }) {
    const { accountId, businessId, branchId, timezone, currency, printer, by, terminalId } = to;
    const menu = await this.items(tx, businessId, branchId, input.items.map(i => i.menuItemId));
    const jobs = [];
    for (const [index, item] of input.items.entries()) {
      const m = menu.find(i => i.id === item.menuItemId);
      if (!m) throw bad('POS_LABEL_ITEM', tmsg('Ürün bulunamadı.'));
      const doc = await this.receipts.document(tx, { accountId, businessId, branchId }, 'LABEL', {
        name: m.name, price: m.price, barcode: m.barcode, code: m.code, saleUnit: m.saleUnit,
        unitPrice: m.saleUnit === 'KG' ? m.price : null, printedAt: new Date().toISOString(), timezone, currency,
      }, { columns: printer.columns });
      doc.document.labelBatch = { businessId, menuItemId: m.id, price: m.price, copies: item.copies ?? 1 };
      for (let n = item.copies ?? 1; n > 0; n -= 9) {
        jobs.push(await this.queue.enqueue(tx, {
          ...doc, accountId, branchId, printerId: printer.id, kind: 'LABEL', copies: Math.min(9, n),
          dedupeKey: ['label', branchId, input.clientRequestId, index, n].join(':'), createdByName: by, createdTerminalId: terminalId,
        }));
      }
    }
    return { jobs };
  }

  /** İşletme (verilmezse şubeden) ve yetki. */
  private async scope(tx: Tx, access: Access, businessId: string | undefined, branchId: string | undefined) {
    let bizId = businessId;
    let timezone: string | null = null;
    if (branchId) {
      const br = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true, timezone: true } });
      if (!br || br.archivedAt || (bizId && br.businessId !== bizId)) throw new NotFoundException('Şube bulunamadı.');
      bizId = br.businessId;
      timezone = br.timezone;
    }
    if (!bizId) throw bad('POS_LABEL_SCOPE', tmsg('İşletme ya da şube seçin.'));
    if (!access.coversBusiness(PERM, bizId)) throw new ForbiddenException('Bu işletmenin etiketlerini basma yetkiniz yok.');
    const b = await tx.business.findUnique({ where: { id: bizId }, select: { id: true, archivedAt: true, currency: true, timezone: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return { businessId: bizId, branchId: branchId ?? null, timezone: timezone ?? b.timezone, currency: b.currency };
  }

  /** Ürünlerin geçerli fiyatı (şube listesi, şube fiyatı, merkez fiyatı). */
  private async items(tx: Tx, businessId: string, branchId: string | null, ids?: string[]) {
    const items = await tx.posMenuItem.findMany({
      where: { businessId, archivedAt: null, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true, price: true, active: true, archivedAt: true, saleUnit: true, barcode: true, code: true },
      orderBy: { name: 'asc' },
    });
    const overrides = branchId ? await tx.posMenuItemPrice.findMany({ where: { branchId, itemId: { in: items.map((i) => i.id) } }, select: { itemId: true, price: true, available: true } }) : [];
    const byItem = new Map(overrides.map((o) => [o.itemId, o]));
    const listed = await branchListPrices(tx, branchId);
    return items.map((i) => ({ ...i, price: listed.get(i.id) ?? effectivePrice(i, byItem.get(i.id)).price }));
  }

  async pdf(access: Access, input: LabelsPdfInput) {
    checkSize(input.size);
    const prepared = await this.db.run(access, async (tx) => {
      const sc = await this.scope(tx, access, input.businessId, input.branchId);
      const ids = [...new Set(input.items.map((i) => i.menuItemId))];
      const found = await this.items(tx, sc.businessId, sc.branchId, ids);
      if (found.length !== ids.length) throw bad('POS_LABEL_ITEM', tmsg('Seçilen ürünlerden biri bu işletmede yok ya da arşivde.'));
      const byId = new Map(found.map((i) => [i.id, i]));
      const total = input.items.reduce((a, i) => a + (i.copies ?? 1), 0);
      if (total > MAX_LABELS) throw bad('POS_LABEL_TOO_MANY', tmsg('Tek seferde en çok {sayi} etiket basılabilir.', { sayi: MAX_LABELS }));
      const row = await tx.posPrintSettings.findUnique({ where: { businessId: sc.businessId }, select: { settings: true } });
      const values = effectivePrintSettings(row?.settings);
      const size: LabelSize = input.size ?? values.labelSize;
      // Son yön yalnız son ölçüye aittir: yön göndermeyen eski ekran ölçüyü değiştirince yazı dönük kalmaz.
      const orientation: LabelOrientation = input.orientation ?? (size === values.labelSize ? values.labelOrientation : 'HORIZONTAL');
      const labels: LabelItem[] = [];
      for (const it of input.items) {
        const m = byId.get(it.menuItemId)!;
        for (let i = 0; i < (it.copies ?? 1); i++) labels.push({ name: m.name, price: m.price, saleUnit: m.saleUnit, barcode: m.barcode, code: m.code, currency: sc.currency });
      }
      const by = await actorName(tx, access);
      const history = ids.map(id => ({ accountId: access.accountId, businessId: sc.businessId, branchId: sc.branchId, menuItemId: id, price: byId.get(id)!.price, printedByName: by }));
      const textSize: LabelTextSize = {
        name: input.textSize?.name ?? values.labelNameSize, price: input.textSize?.price ?? values.labelPriceSize,
        unitPrice: input.textSize?.unitPrice ?? values.labelUnitPriceSize, barcode: input.textSize?.barcode ?? values.labelBarcodeSize,
      };
      // Son kullanılan ölçü, yön ve yazı boyları işletmede hatırlanır.
      const used = { labelSize: size, labelOrientation: orientation, labelNameSize: textSize.name, labelPriceSize: textSize.price, labelUnitPriceSize: textSize.unitPrice, labelBarcodeSize: textSize.barcode };
      if ((Object.keys(used) as (keyof typeof used)[]).some((k) => values[k] !== used[k])) {
        const stored = diffFromDefaults({ ...values, ...used }) as Prisma.InputJsonValue;
        await tx.posPrintSettings.upsert({ where: { businessId: sc.businessId }, create: { accountId: access.accountId, businessId: sc.businessId, settings: stored }, update: { settings: stored } });
      }
      return { labels, size, orientation, textSize, history };
    });
    const body = await labelsPdf(prepared.labels, prepared.size, { ...DEFAULT_LABEL_FIELDS, ...(input.fields ?? {}) }, prepared.orientation, prepared.textSize);
    // PDF oluşturma hatasında değişen fiyatlar listeden düşmemeli.
    await this.db.run(access, tx => tx.posLabelPrint.createMany({ data: prepared.history }));
    return { body, size: prepared.size, orientation: prepared.orientation, count: prepared.labels.length, pages: pageCount(prepared.size, prepared.labels.length), filename: `etiketler-${prepared.size.toLowerCase()}.pdf` };
  }

  /** Son basımdan beri fiyatı değişen ürünler ("değişenleri bas"). */
  changed(access: Access, businessId: string | undefined, branchId: string | undefined) {
    return this.db.run(access, async (tx) => {
      const sc = await this.scope(tx, access, businessId, branchId);
      const prints = await tx.posLabelPrint.findMany({
        where: { businessId: sc.businessId, branchId: sc.branchId },
        orderBy: { createdAt: 'desc' },
        distinct: ['menuItemId'],
        select: { menuItemId: true, price: true, createdAt: true, printedByName: true },
      });
      const items = await this.items(tx, sc.businessId, sc.branchId, prints.map((p) => p.menuItemId));
      const byId = new Map(items.map((i) => [i.id, i]));
      const row = await tx.posPrintSettings.findUnique({ where: { businessId: sc.businessId }, select: { settings: true } });
      return {
        size: effectivePrintSettings(row?.settings).labelSize,
        items: prints
          .filter((p) => byId.has(p.menuItemId) && byId.get(p.menuItemId)!.price !== p.price)
          .map((p) => {
            const m = byId.get(p.menuItemId)!;
            return { menuItemId: m.id, name: m.name, saleUnit: m.saleUnit, barcode: m.barcode, lastPrice: p.price, price: m.price, lastPrintedAt: p.createdAt, lastPrintedByName: p.printedByName };
          }),
      };
    });
  }
}
