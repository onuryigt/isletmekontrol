import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { tmsg } from '../i18n/msg';
import type { Tx } from './prisma.service';

/**
 * Yanıtı kaybolan panel isteğinin tekrarı (docs/istek-tekrari.md).
 * `clientRequestId`, açılan satırın birincil anahtarıdır: aynı kimlik hiçbir şubede ve
 * hesapta ikinci kez yazılamaz. İsteğin özeti, kaydı açan işlem geçmişi satırında durur:
 * kayıt sonradan düzeltilse ya da silinse de tekrar tanınır.
 */
export interface RequestKey {
  id: string;
  hash: string;
}

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
/** Bundan eski tekrar ilk yanıtı almaz; birincil anahtar yine ikinci kaydı engeller. */
const REMEMBER_MS = 24 * 3_600_000;

/** Yazılışı farklı ama anlamı aynı istekler aynı özete iner: boş alan gönderilmemiş sayılır. */
function normalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalize);
  if (typeof v === 'string') return UUID.test(v) ? v.toLowerCase() : v.trim() || undefined;
  if (v && typeof v === 'object') {
    return Object.keys(v).sort().map((k) => [k, normalize((v as Record<string, unknown>)[k])]).filter(([, x]) => x !== undefined);
  }
  return v ?? undefined;
}

/** `scope`: işlemin adı ve adresteki kimlikler. Kişi de içeriğe girer; başkasının isteği tekrar sayılmaz. */
export function requestKey(access: Access, scope: string[], dto: { clientRequestId?: string | null }): RequestKey | undefined {
  if (!dto.clientRequestId) return undefined;
  const id = dto.clientRequestId.toLowerCase();
  const content = JSON.stringify([access.membershipId, normalize(scope), normalize({ ...dto, clientRequestId: undefined })]);
  return { id, hash: createHash('sha256').update(content).digest('hex') };
}

/** Eski kayda ait hiçbir bilgi taşımaz. */
export function requestReused(): never {
  throw new ConflictException({
    statusCode: 409,
    code: 'REQUEST_ID_REUSED',
    message: tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'),
  });
}

/**
 * Bu istek daha önce yazıldı mı? Yetki ve şube denetiminden SONRA, yazma kurallarından önce
 * çağrılır: tekrar hiçbir şey yazmaz, yetkisiz kişi de kimliğin kullanıldığını öğrenemez.
 * Aynı anda gelen ikinci istek burada birincinin bitmesini bekler.
 */
export async function seenRequest(tx: Tx, access: Access, key: RequestKey | undefined): Promise<boolean> {
  if (!key) return false;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'panel-istek:' + key.id}, 0))`;
  const row = await tx.auditLog.findFirst({
    where: { accountId: access.accountId, createdAt: { gte: new Date(Date.now() - REMEMBER_MS) }, meta: { path: ['request', 'id'], equals: key.id } },
    select: { meta: true },
  });
  if (!row) return false;
  if ((row.meta as unknown as { request: RequestKey }).request.hash !== key.hash) requestReused();
  return true;
}

/** Birincil anahtarı isteğin kimliği olan tablolar. Satır güvenliği yüzünden veritabanı çakışan alanı söylemez, yalnız tablo bilinir. */
const KEYED: readonly string[] = [
  'Expense', 'StaffLedgerEntry', 'LedgerInvoice', 'OtherPayment', 'FranchiseLedgerEntry', 'LoyaltyTransaction', 'LoyaltyAdjustRequest',
  'PosStaffPointTx', 'BonusPointAdjustment', 'ChannelSettlement', 'FixedAsset', 'ShiftHandover', 'PurchaseOrder', 'PurchaseRequest', 'RecurringCost', 'ProductionWorkOrder',
  'OvertimeRecord', 'OpenShift', 'Task', 'StockProductRequest', 'LeaveBalanceAdjustment', 'LedgerPaymentPromise', 'OperationalRequest',
] satisfies Prisma.ModelName[];

/** Tek istek birden çok kayıt açıyorsa (`index` 0'dan) ilki isteğin kimliğini, ötekiler ondan türeyeni alır: tekrar hepsini bulur. */
export function requestRowId(key: RequestKey, index: number): string {
  if (!index) return key.id;
  const h = createHash('sha256').update(`${key.id}:${index}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Kimlik başka hesapta (ya da çok önce) kullanılmışsa birincil anahtar reddeder ve işlem bütünüyle geri alınır. */
export async function refuseReused<T>(key: RequestKey | undefined, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (key && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && KEYED.includes(String(e.meta?.modelName))) requestReused();
    throw e;
  }
}
