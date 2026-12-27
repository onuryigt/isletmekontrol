/**
 * Yanıtı kaybolan isteğin tekrarı: stok girişi, zayi, transfer açma ve faturadan iade.
 * Sözleşme kasa hareketlerininkiyle aynıdır: istek `clientRequestId` taşır;
 * aynı kimlik ve aynı içerik ilk kaydı `duplicate: true` ile döndürür, başka
 * içerik, tür, şube ya da hesap 409 REQUEST_ID_REUSED alır. Reddedilen istek
 * kimliği tüketmez (kayıt aynı işlemde yazılır).
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { CreateEntryDto, CreateWastesDto } from './stock.dto';
import type { CreateTransferDto } from './stock2.dto';

type Content = (string | number | boolean | null | Content)[];
export interface RequestKey {
  id: string;
  kind: 'ENTRY' | 'WASTE' | 'TRANSFER' | 'INVOICE_RETURN';
  content: Content;
}

const text = (v?: string | null) => v?.trim() || null;
const uuid = (v?: string | null) => v?.toLowerCase() ?? null;

/*
 * Yalnız kaydı değiştiren alanlar karşılaştırılır. Onaylar (`force`,
 * `confirmPriceDeviation`, `confirmShortLife`, `confirmOpenOrder`) girmez. Gün yazılmadıysa boş kalır: gece yarısını
 * geçen tekrar da ilk kaydı bulur.
 */
export const entryKey = (d: CreateEntryDto): RequestKey | null =>
  d.clientRequestId
    ? {
        id: d.clientRequestId.toLowerCase(),
        kind: 'ENTRY',
        content: [
          uuid(d.warehouseId), d.entryDate ?? null, text(d.supplierName), text(d.invoiceNo), text(d.note),
          d.lines.map((l) => [uuid(l.productId), l.quantity, uuid(l.unitId), l.unitPrice ?? null, text(l.brand), text(l.lotNo), l.expiryDate ?? null]),
        ],
      }
    : null;

export const wasteKey = (d: CreateWastesDto): RequestKey | null =>
  d.clientRequestId
    ? {
        id: d.clientRequestId.toLowerCase(),
        kind: 'WASTE',
        content: [uuid(d.warehouseId), d.wasteDate ?? null, d.lines.map((l) => [uuid(l.productId), l.quantity, uuid(l.unitId), uuid(l.reasonId), text(l.note), uuid(l.lotId)])],
      }
    : null;

export const transferKey = (d: CreateTransferDto): RequestKey | null =>
  d.clientRequestId
    ? {
        id: d.clientRequestId.toLowerCase(),
        kind: 'TRANSFER',
        content: [
          uuid(d.sourceWarehouseId), uuid(d.targetWarehouseId), d.transferDate ?? null, text(d.note), d.vatRate ?? 0, d.receiveNow ?? null, !!d.invoiced,
          d.lines.map((l) => [uuid(l.productId), l.quantity, uuid(l.unitId), l.unitPrice ?? null, l.discountBp ?? 0, ...(l.lotId ? [uuid(l.lotId)] : [])]),
          // Yalnız verilince eklenir: önceki sürümün sakladığı içerik değişmesin.
          ...(d.prepare || d.plannedAt || d.vehicle || d.route || d.sourceDecides !== undefined ? [[!!d.prepare, d.plannedAt ?? null, text(d.vehicle), text(d.route), d.sourceDecides ?? null]] : []),
        ],
      }
    : null;

/** Eski kayda ait hiçbir bilgi taşımaz. */
export function requestReused(): never {
  throw new ConflictException({
    statusCode: 409,
    code: 'REQUEST_ID_REUSED',
    message: tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'),
  });
}

/** Aynı isteğin daha önce açtığı kayıtlar. Aynı anda gelen ikinci istek burada birincinin bitmesini bekler. */
export async function findRepeat(tx: Tx, branchId: string, key: RequestKey): Promise<string[] | null> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-request:${key.id}`}, 0))`);
  const row = await tx.stockRequestKey.findUnique({ where: { id: key.id } });
  if (!row) return null;
  if (row.branchId !== branchId || row.kind !== key.kind || JSON.stringify(row.content) !== JSON.stringify(key.content)) requestReused();
  return row.recordIds;
}

export async function rememberRequest(tx: Tx, accountId: string, branchId: string, key: RequestKey, recordIds: string[]) {
  await tx.stockRequestKey.create({ data: { id: key.id, accountId, branchId, kind: key.kind, content: key.content as Prisma.InputJsonValue, recordIds } });
}

/** Kimlik başka hesapta kullanılmışsa görünmez; birincil anahtar reddeder ve işlem bütünüyle geri alınır. */
export async function refuseReused<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && e.meta?.modelName === 'StockRequestKey') requestReused();
    throw e;
  }
}
