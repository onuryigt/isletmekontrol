import { Prisma, type PosAccountEntry } from '@prisma/client';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { CollectionReversal } from './accounts';
import { conflict, sameSession } from './drawer/rules';
import { terminalTillId } from './drawer/tills';
import { businessDayAt } from './drawer/session-day';
import type { StaffCtx } from './pos-auth.service';
import type { CollectDto } from './pos5-extras.dto';

/**
 * Yanıtı kaybolan cari tahsilatın tekrarı (docs/pos-8.md "Cari tahsilatın tekrarı").
 * `clientRequestId`, tahsilat satırının birincil anahtarıdır: aynı kimlik hiçbir caride,
 * şubede ve hesapta ikinci kez yazılamaz. Tahsilat satırı sonradan değişmez; içerik
 * satırın kendisinden ve indirim satırından okunur.
 */
const requestReused = (): never => conflict('REQUEST_ID_REUSED',
  tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'));

/** İndirim satırını tahsilata bağlayan not. */
export const discountNote = (entryId: string) => 'Tahsilat indirimi · ' + entryId;
export const discountOf = (tx: Tx, e: PosAccountEntry) =>
  tx.posAccountEntry.findFirst({ where: { partyId: e.partyId, kind: 'ADJUST', note: discountNote(e.id) }, select: { id: true, amount: true } });

/**
 * Aynı kimlikli istekler sıraya girer; sonucu soran da süren isteğin bitmesini bekler.
 * İşlemin ilk kilididir ve yalnız aynı kimlikte beklenir; öteki kilitlerle döngü kurmaz.
 */
export const lockRequest = (tx: Tx, id: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-tahsilat:' + id.toLowerCase()},0))`;

/** Seçimin karşılaştırılan hâli; boş seçim ile alanın hiç gönderilmemesi aynıdır. */
export const picksOf = (dto: CollectDto) => (dto.tickets ?? []).map((p) => [p.id.toLowerCase(), p.amount ?? null]);
const savedPicks = (e: PosAccountEntry) => (e.matching as { picks?: unknown[] } | null)?.picks ?? [];

/** Daha önce yazılmış aynı tahsilat ve o andaki bakiye. `sessionId` içerik değildir: kayıt ilk yazıldığı kasada kalır. */
export async function findCollection(tx: Tx, branchId: string, partyId: string, dto: CollectDto) {
  if (!dto.clientRequestId) return null;
  await lockRequest(tx, dto.clientRequestId);
  const entry = await tx.posAccountEntry.findFirst({ where: { id: dto.clientRequestId } });
  if (!entry) return null;
  if (entry.kind !== 'COLLECTION' || entry.branchId !== branchId || entry.partyId !== partyId.toLowerCase()) requestReused();
  const cut = await discountOf(tx, entry);
  const discount = cut?.amount ?? 0;
  if (entry.amount + discount !== dto.amount || discount !== (dto.discount ?? 0) || entry.method !== dto.method || entry.note !== (dto.note?.trim() || null)) requestReused();
  if (JSON.stringify(savedPicks(entry)) !== JSON.stringify(picksOf(dto))) requestReused();
  const before = await tx.posAccountEntry.aggregate({ where: { partyId: entry.partyId, id: { notIn: cut ? [entry.id, cut.id] : [entry.id] }, createdAt: { lte: entry.createdAt },
    OR: [{ reversedAt: null }, { reversedAt: { gt: entry.createdAt } }] }, _sum: { amount: true } });
  return { entry, discount, opening: before._sum.amount ?? 0 };
}

/** İsteğin sonucu; hiçbir şey yazmaz, yalnız bu şubenin tahsilatını söyler. */
export async function collectionResult(tx: Tx, branchId: string, id: string) {
  await lockRequest(tx, id);
  const e = await tx.posAccountEntry.findFirst({ where: { id, branchId, kind: 'COLLECTION' } });
  if (!e) return { recorded: false };
  const discount = (await discountOf(tx, e))?.amount ?? 0;
  return { recorded: true, kind: e.kind, partyId: e.partyId, amount: e.amount + discount, discount, net: e.amount, method: e.method, createdAt: e.createdAt, sessionId: e.drawerSessionId, ...(e.reversal ? { reversed: true } : {}) };
}

/** Kimlik başka hesapta kullanılmışsa görünmez; birincil anahtar reddeder ve indirimle birlikte bütün işlem geri alınır. */
export async function refuseReusedCollection<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && e.meta?.modelName === 'PosAccountEntry') return requestReused();
    throw e;
  }
}

/**
 * Tahsilatın girildiği ekranda görünen kasa hâlâ açık mı. Kasa kilidi paylaşılır alınır:
 * sayım ve açılış araya girmez. Cari satırından sonra alınır; cariye yazılan ödeme de aynı
 * sırayı izler (cari, sonra `pos_check_drawer` içindeki paylaşılan kasa kilidi).
 */
export async function sameTill(tx: Tx, ctx: TillOwner, seen: string | null | undefined, cash: boolean) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'pos-kasa:' + ctx.branchId},0))`;
  if (!seen) return;
  const open = await openTill(tx, ctx);
  if (open) sameSession(open, seen);
  // Kasa hiç açık değilse nakdi veritabanı kuralı reddeder (DRAWER_REQUIRED, DAY_CLOSED).
  else if (!cash) conflict('POS_DRAWER_SESSION_CHANGED', tmsg('Kasa bu arada kapandı. Bu tahsilat kaydedilmedi. Ekranı yenileyip yeniden girin.'));
}

type TillOwner = Parameters<typeof terminalTillId>[1];
/** Cihazın kasasının açık oturumu; cihazsız (panel) işlemde Ana kasanın. */
export async function openTill(tx: Tx, ctx: TillOwner) {
  const drawerId = await terminalTillId(tx, ctx);
  return drawerId ? tx.posDrawerSession.findFirst({ where: { branchId: ctx.branchId, drawerId, closedAt: null }, select: { id: true } }) : null;
}

/**
 * Tahsilatın kasadaki yanını geri alır. Kasası sayılmışsa o sayım ve kapanan gün
 * değişmez: para bugün açık kasadan çıkar ve karşı satırın kimliği `back` döner.
 * Tahsilat satırını çağıran işaretler. `sameTill` kilidinden sonra çağrılır.
 */
export async function undoCollection(tx: Tx, ctx: StaffCtx, e: PosAccountEntry, reason: string, now: Date) {
  // Satır kasa kilidinden sonra yeniden okunur: süren sayım, kasasız tahsilatı bu arada kendi açılışına bağlamış olabilir.
  const [state] = await tx.$queryRaw<{ counted: boolean }[]>(Prisma.sql`
    SELECT s.closed_at IS NOT NULL OR pos_day_closed(e.account_id, e.branch_id, pos_business_day(e.account_id, e.branch_id, e.created_at AT TIME ZONE 'UTC')) AS counted
    FROM pos_account_entries e LEFT JOIN pos_drawer_sessions s ON s.id = e.drawer_session_id AND s.account_id = e.account_id
    WHERE e.id = ${e.id}::uuid`);
  let back: string | null = null;
  if (state.counted) {
    const day = await businessDayAt(tx, ctx.accountId, ctx.branchId, now);
    back = (await tx.posAccountEntry.create({ data: {
      accountId: ctx.accountId, businessId: ctx.businessId, partyId: e.partyId, branchId: ctx.branchId, kind: 'COLLECTION', amount: -e.amount, method: e.method, note: reason,
      byMembershipId: ctx.membershipId, byName: ctx.staffName, terminalId: ctx.terminalId, businessDate: new Date(`${day}T00:00:00.000Z`), createdAt: now, reversesId: e.id,
    } })).id;
  }
  const reversal: CollectionReversal = { at: now.toISOString(), byName: ctx.staffName, reason, entryId: back };
  return { back, reversal: reversal as unknown as Prisma.InputJsonValue };
}
