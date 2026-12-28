import { Prisma } from '@prisma/client';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { ExpenseInput, Movement, Opening } from './drawer.dto';
import { conflict } from './rules';

/**
 * Yanıtı kaybolan isteğin tekrarı (docs/pos-8.md "Aynı isteğin tekrarı").
 * `clientRequestId`, kasa hareketi satırının birincil anahtarıdır: aynı kimlik hiçbir
 * şubede ve hesapta ikinci kez yazılamaz. İçerik satırın `detail.request` alanında durur.
 */
export type RepeatKey = { id: string; content: (string | number | null)[] };

export const expenseAction = (body: ExpenseInput) => body.remove ? 'EXPENSE_DELETE' : body.id ? 'EXPENSE_EDIT' : 'EXPENSE';
const text = (value?: string) => value?.trim() || null;
const uuid = (value?: string) => value?.toLowerCase() ?? null;

export const openingKey = (drawerId: string, b: Opening): RepeatKey | undefined =>
  b.clientRequestId ? { id: b.clientRequestId, content: ['OPEN', uuid(drawerId), b.opening] } : undefined;
/**
 * Yalnız sonucu değiştiren alanlar karşılaştırılır; sunucunun kullanmadığı alan tekrarı bozmaz.
 * `sessionId` de karşılaştırılmaz: yanıtı kaybolan isteği ekran, yenilendikten sonra yeni kasa
 * oturumuyla yineleyebilir. Kayıt ilk yazıldığı kasada kalır, yeni kasaya geçmez.
 */
export function movementKey(drawerId: string, b: Movement): RepeatKey | undefined {
  return b.clientRequestId ? { id: b.clientRequestId, content: [b.kind, uuid(drawerId),
    ...(b.kind === 'HANDOVER' ? [uuid(b.cashierId)] : [b.amount ?? null]), ...(b.kind === 'TRANSFER' ? [uuid(b.toDrawerId)] : []), text(b.reason)] } : undefined;
}
export function expenseKey(drawerId: string, b: ExpenseInput): RepeatKey | undefined {
  return b.clientRequestId ? { id: b.clientRequestId, content: [expenseAction(b), uuid(drawerId), uuid(b.id),
    ...(b.remove ? [] : [b.amount ?? null, text(b.description), uuid(b.categoryId)]), b.id ? text(b.reason) : null] } : undefined;
}

export const requestReused = (): never => conflict('REQUEST_ID_REUSED',
  tmsg('Bu istek kimliği daha önce kullanılmış. Kasa hareketlerini kontrol edin; işlem yoksa yeniden girin.'));

/** Daha önce yazılmış aynı istek. Yetkisi olmayana kimliğin kullanıldığı söylenmez: istek, yetki denetiminin olağan reddine kalır. */
export async function findRepeat(tx: Tx, branchId: string, key: RepeatKey | undefined, allowed: () => Promise<boolean>) {
  const row = key && await tx.posCashMovement.findFirst({ where: { id: key.id } });
  if (!row || !await allowed()) return null;
  const saved = (row.detail as { request?: unknown } | null)?.request;
  if (row.branchId !== branchId || JSON.stringify(saved) !== JSON.stringify(key.content)) requestReused();
  return row;
}

/** Kimlik başka şubede ya da hesapta kullanılmışsa veritabanı reddeder; işlem bütünüyle geri alınır. */
export async function refuseReused<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && e.meta?.modelName === 'PosCashMovement') return requestReused();
    throw e;
  }
}
