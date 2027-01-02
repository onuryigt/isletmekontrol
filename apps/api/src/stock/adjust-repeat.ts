import type { StockMovement } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { type RequestKey, requestReused, seenRequest } from '../db/request-repeat';

/**
 * Elle düzeltme yeni toplamı yazar: yanıtı kaybolan istek arada satış olduktan sonra yinelenirse
 * satılanı stoğa geri koyardı. Hareketler isteğin kimliğini kaynak olarak taşır; tekrar onları
 * döndürür. `null`: istek ilk kez geldi. Boş dizi: ilk istekte fark çıkmamıştı.
 */
export async function adjustedBefore(tx: Tx, access: Access, request: RequestKey | undefined): Promise<StockMovement[] | null> {
  if (!request) return null;
  const seen = await seenRequest(tx, access, request);
  const rows = await tx.stockMovement.findMany({ where: { sourceType: 'ADJUSTMENT', sourceId: request.id } });
  // Kimlik çok önce kullanılmış: ilk yanıt artık verilmez ama ikinci düzeltme de yazılmaz.
  if (!seen && rows.length) requestReused();
  return seen ? rows : null;
}
