/**
 * Sonraki sevkiyata bırakılan miktar. Onayda düşürülen ya da teslimde eksik
 * gelen miktar, onaylı (sevke hazır) yeni bir ürün talebi olur: sevk taslağı
 * budur, stoğa dokunmaz ve sevk edilince transfere döner. Aynı onaydan ya da
 * teslimden iptal edilmemiş tek taslak kalır (veritabanı da tekil tutar).
 * Karar ya da teslim geri alınınca bekleyen taslak kapanır; sevk edilmiş ya da
 * başka taleple birleşmişse geri alma reddedilir, yoksa mal iki kez giderdi.
 */
import { ConflictException } from '@nestjs/common';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { Dec } from './stock';
import { iso, documentDay, unitMap } from './stock-common';
import { lockDocumentNumbers, lockRows } from './stock-locks';
import { combineLines } from './stock-request-lines';

export type CarrySource = { carriedFromRequestId: string } | { carriedFromTransferId: string };

export function requestNo(day: string, seq: number): string {
  return `TLP-${day.replace(/-/g, '')}-${String(seq).padStart(3, '0')}`;
}

/** Sıradaki talep numarası; numara kilidi alınmış olmalıdır. */
export async function nextRequestNo(tx: Tx, day: string) {
  const prefix = requestNo(day, 0).slice(0, -3);
  const last = await tx.stockProductRequest.findFirst({ where: { documentNo: { startsWith: prefix } }, orderBy: { documentNo: 'desc' }, select: { documentNo: true } });
  return requestNo(day, last ? Number(last.documentNo.slice(prefix.length)) + 1 : 1);
}

interface Route {
  businessId: string;
  branchId: string;
  warehouseId: string;
  supplyBusinessId: string;
  supplyBranchId: string;
  supplyWarehouseId: string;
}

/** Taslağı açar. `documentNo` kaynağın numarasıdır; `tz` talep eden şubenin saat dilimi. */
export async function openNextShipment(
  tx: Tx,
  access: Access,
  source: CarrySource,
  o: { route: Route; documentNo: string; tz: string; actor: string; requestedById: string | null; requestedByName: string; lines: readonly { productId: string; unitId: string; quantity: Dec; note?: string | null }[] },
) {
  const lines = combineLines(o.lines, await unitMap(tx));
  await lockDocumentNumbers(tx, 'request', access.accountId);
  const { businessId, branchId, warehouseId, supplyBusinessId, supplyBranchId, supplyWarehouseId } = o.route;
  const r = await tx.stockProductRequest.create({
    data: {
      accountId: access.accountId,
      documentNo: await nextRequestNo(tx, iso(documentDay(undefined, o.tz))),
      businessId, branchId, warehouseId, supplyBusinessId, supplyBranchId, supplyWarehouseId,
      status: 'APPROVED',
      note: `${o.documentNo} belgesinden kalan`,
      requestedById: o.requestedById,
      requestedByName: o.requestedByName,
      decidedAt: new Date(),
      decidedByName: o.actor,
      ...source,
    },
  });
  await tx.stockProductRequestLine.createMany({
    data: lines.map((l, i) => ({ accountId: access.accountId, requestId: r.id, productId: l.productId, unitId: l.unitId, quantity: l.quantity, approvedQuantity: l.quantity, note: l.notes.join(' · ').slice(0, 200) || null, sortOrder: i })),
  });
  await audit(tx, access, { action: 'stock.request_carried', entityType: 'STOCK_PRODUCT_REQUEST', entityId: r.id, meta: { documentNo: r.documentNo, from: o.documentNo, lineCount: lines.length } });
  return r;
}

/** Kaynağın taslakları ve onlardan kalanlar (taslağın eksiği de bırakılmış olabilir): kaynakla birlikte, kimlik sırasıyla kilitlensin diye. */
export async function nextShipmentIds(tx: Tx, source: CarrySource): Promise<string[]> {
  const ids: string[] = [];
  for (let where: object = source; ; ) {
    const found = (await tx.stockProductRequest.findMany({ where, select: { id: true } })).map((r) => r.id);
    if (!found.length) return ids;
    ids.push(...found);
    where = { carriedFromRequestId: { in: found } };
  }
}

/** Talebin miktarı hâlâ bir yerde bekliyor ya da gitti mi: kendisinde, birleştiği talepte ya da kalanının taslağında. */
async function alive(tx: Tx, id: string): Promise<boolean> {
  const r = await tx.stockProductRequest.findUniqueOrThrow({ where: { id }, select: { status: true, mergedIntoId: true } });
  if (r.status !== 'CANCELLED' || (r.mergedIntoId && (await alive(tx, r.mergedIntoId)))) return true;
  for (const next of await tx.stockProductRequest.findMany({ where: { carriedFromRequestId: id }, select: { id: true } })) if (await alive(tx, next.id)) return true;
  return false;
}

/**
 * Bekleyen taslağı ve ondan kalan taslakları kapatır. `strict`: birinin malı
 * yola çıkmış ya da başka taleple birleşmişse 409 (kaynağın miktarı yeniden
 * açılacaktır).
 */
export async function closeNextShipment(tx: Tx, access: Access, source: CarrySource, o: { strict: boolean; actor: string; documentNo: string }) {
  await lockRows(tx, 'stock_product_requests', await nextShipmentIds(tx, source));
  for (const r of await tx.stockProductRequest.findMany({ where: source })) {
    const open = r.status !== 'CANCELLED';
    const used = r.status === 'PARTIAL' || r.status === 'SHIPPED' || (open && (await tx.stockProductRequest.count({ where: { mergedIntoId: r.id } })) > 0) || (!!r.mergedIntoId && (await alive(tx, r.mergedIntoId)));
    if (used) {
      if (!o.strict) continue;
      throw new ConflictException({
        statusCode: 409,
        code: 'NEXT_SHIPMENT_USED',
        message: tmsg('Sonraki sevkiyata bırakılan miktar ({belge}) sevk edilmiş ya da başka taleple birleştirilmiş; bu işlem yapılamaz.', { belge: r.documentNo }),
        requestId: r.id,
      });
    }
    await closeNextShipment(tx, access, { carriedFromRequestId: r.id }, o);
    if (!open || (r.status === 'REJECTED' && !o.strict)) continue;
    await tx.stockProductRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedByName: o.actor, decisionNote: `${o.documentNo} geri alındı.` } });
    await audit(tx, access, { action: 'stock.request_cancelled', entityType: 'STOCK_PRODUCT_REQUEST', entityId: r.id, meta: { documentNo: r.documentNo, from: r.status, source: o.documentNo } });
  }
}

/** Kaynağın açık (iptal edilmemiş) taslağı. */
export const nextShipmentOf = (tx: Tx, source: CarrySource) => tx.stockProductRequest.findFirst({ where: { ...source, status: { not: 'CANCELLED' } }, select: { id: true, documentNo: true, status: true } });
