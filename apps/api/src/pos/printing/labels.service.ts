/**
 * POS-6: ürün etiketi basımı (panel, POS_MANAGE). Kardo "Barkod Etiketleri"
 * (`KK ESL:62`): ürün seçip A4 ya da 60×40 mm PDF. Bizde ek olarak ürün
 * başına adet, tartılı üründe birim fiyat (₺/kg), son kullanılan ölçünün
 * işletmede hatırlanması ve "değişenleri bas" (son basımdan beri fiyatı
 * değişen ürünler; her basım `PosLabelPrint` olarak saklanır).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { effectivePrice } from '../catalog.service';
import { DEFAULT_LABEL_FIELDS, labelsPdf, pageCount, type LabelFields, type LabelItem, type LabelSize } from './labels';
import { diffFromDefaults, effectivePrintSettings } from './print-settings';

const PERM = 'POS_MANAGE';
/** Tek istekte en çok etiket (A4'te 42 sayfa). */
export const MAX_LABELS = 1000;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export interface LabelsPdfInput {
  businessId?: string;
  branchId?: string;
  size?: LabelSize;
  items: { menuItemId: string; copies?: number }[];
  fields?: Partial<LabelFields>;
}

@Injectable()
export class PosLabelsService {
  constructor(private readonly db: PrismaService) {}

  /** İşletme (verilmezse şubeden) ve yetki. */
  private async scope(tx: Tx, access: Access, businessId: string | undefined, branchId: string | undefined) {
    let bizId = businessId;
    if (branchId) {
      const br = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true } });
      if (!br || br.archivedAt || (bizId && br.businessId !== bizId)) throw new NotFoundException('Şube bulunamadı.');
      bizId = br.businessId;
    }
    if (!bizId) throw bad('POS_LABEL_SCOPE', 'İşletme ya da şube seçin.');
    if (!access.coversBusiness(PERM, bizId)) throw new ForbiddenException('Bu işletmenin etiketlerini basma yetkiniz yok.');
    const b = await tx.business.findUnique({ where: { id: bizId }, select: { id: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return { businessId: bizId, branchId: branchId ?? null };
  }

  /** Ürünlerin geçerli fiyatı (şube fiyatı varsa o). */
  private async items(tx: Tx, businessId: string, branchId: string | null, ids?: string[]) {
    const items = await tx.posMenuItem.findMany({
      where: { businessId, archivedAt: null, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true, price: true, active: true, archivedAt: true, saleUnit: true, barcode: true, code: true },
      orderBy: { name: 'asc' },
    });
    const overrides = branchId ? await tx.posMenuItemPrice.findMany({ where: { branchId, itemId: { in: items.map((i) => i.id) } }, select: { itemId: true, price: true, available: true } }) : [];
    const byItem = new Map(overrides.map((o) => [o.itemId, o]));
    return items.map((i) => ({ ...i, price: effectivePrice(i, byItem.get(i.id)).price }));
  }

  async pdf(access: Access, input: LabelsPdfInput) {
    const prepared = await this.db.run(access, async (tx) => {
      const sc = await this.scope(tx, access, input.businessId, input.branchId);
      const ids = [...new Set(input.items.map((i) => i.menuItemId))];
      const found = await this.items(tx, sc.businessId, sc.branchId, ids);
      if (found.length !== ids.length) throw bad('POS_LABEL_ITEM', 'Seçilen ürünlerden biri bu işletmede yok ya da arşivde.');
      const byId = new Map(found.map((i) => [i.id, i]));
      const total = input.items.reduce((a, i) => a + (i.copies ?? 1), 0);
      if (total > MAX_LABELS) throw bad('POS_LABEL_TOO_MANY', `Tek seferde en çok ${MAX_LABELS} etiket basılabilir.`);
      const row = await tx.posPrintSettings.findUnique({ where: { businessId: sc.businessId }, select: { settings: true } });
      const values = effectivePrintSettings(row?.settings);
      const size: LabelSize = input.size ?? values.labelSize;
      const labels: LabelItem[] = [];
      for (const it of input.items) {
        const m = byId.get(it.menuItemId)!;
        for (let i = 0; i < (it.copies ?? 1); i++) labels.push({ name: m.name, price: m.price, saleUnit: m.saleUnit, barcode: m.barcode, code: m.code });
      }
      const by = await actorName(tx, access);
      await tx.posLabelPrint.createMany({ data: ids.map((id) => ({ accountId: access.accountId, businessId: sc.businessId, branchId: sc.branchId, menuItemId: id, price: byId.get(id)!.price, printedByName: by })) });
      // Son kullanılan ölçü işletmede hatırlanır.
      if (values.labelSize !== size) {
        const stored = diffFromDefaults({ ...values, labelSize: size }) as Prisma.InputJsonValue;
        await tx.posPrintSettings.upsert({ where: { businessId: sc.businessId }, create: { accountId: access.accountId, businessId: sc.businessId, settings: stored }, update: { settings: stored } });
      }
      return { labels, size };
    });
    const body = await labelsPdf(prepared.labels, prepared.size, { ...DEFAULT_LABEL_FIELDS, ...(input.fields ?? {}) });
    return { body, size: prepared.size, count: prepared.labels.length, pages: pageCount(prepared.size, prepared.labels.length), filename: `etiketler-${prepared.size.toLowerCase()}.pdf` };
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
