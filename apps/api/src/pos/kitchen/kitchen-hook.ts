/**
 * POS-6: adisyon komutlarından mutfağa köprü.
 *
 * `PosTicketsService` (paylaşılan dosya) her komutu kaydettikten sonra ve
 * düzenleme oturumu kapanınca (kira bırakılınca) AYNI İŞLEMİN İÇİNDE
 * `runKitchenHook`'u çağırır. Mutfak servisi açılışta kendini kaydeder;
 * böylece adisyon servisine yeni bağımlılık eklenmez (paralel dallarla
 * çakışma en aza iner). Mutfak kaydı, yazdırma işleri ve iptal/taşıma
 * fişleri adisyon değişikliğiyle birlikte kaydedilir ya da birlikte geri
 * alınır; canlı yayın `onCommit` ile işlem kaydedildikten sonra yapılır.
 */
import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';

// Zamanlanmış paket hazırlığı kişi oturumu ve çekmece yetkisi gerektirmez.
export type KitchenActor = Pick<StaffCtx, 'accountId' | 'businessId' | 'branchId' | 'staffName' |
  'businessName' | 'branchName' | 'terminalName' | 'timezone'> & Partial<Pick<StaffCtx, 'cancelling'>> & { terminalId: string | null };

export interface KitchenHookArgs {
  tx: Tx;
  ctx: StaffCtx | KitchenActor;
  ticketId: string;
  /** Komut türü (`ADD_ITEM`, `PAY`, `MOVE_TABLE` …) ya da `UNLOCK` (oturum kapandı). */
  type: string;
  /** Komutun olay günlüğüne yazılan özeti. */
  payload?: Record<string, unknown>;
  /** Komuttan önceki adisyon: masa, durum (taşıma/birleştirme fişi için). */
  before?: { tableId: string | null; tableName?: string | null; status: string; number: number };
  /** Komutun ham alanları (SEND, marş komutları kendi alanlarını okur). */
  dto?: Record<string, unknown>;
}

type Hook = (a: KitchenHookArgs) => Promise<void>;
let hook: Hook | null = null;

/** Mutfak servisi açılışta çağırır (testte de). */
export function setKitchenHook(fn: Hook | null) {
  hook = fn;
}

// POS-4 satırları topluca kayda geçirir. Sadece bu kilitli işlemdeki
// taslakları sakla. Daha önce başka ayarla kapatılan oturumları gönderme.
const drafts = new WeakMap<Tx, { ticketId: string; ids: string[] }>();

export function captureKitchenDrafts(tx: Tx, ticket: Pick<KitchenCommandArgs['ticket'], 'id' | 'lines'>) {
  const ids = ticket.lines.filter(l => !l.parentLineId && !l.removedAt && !l.sentAt).map(l => l.id);
  drafts.set(tx, { ticketId: ticket.id, ids });
}

export async function runKitchenHook(a: KitchenHookArgs): Promise<void> {
  if (a.type === 'UNLOCK' || a.type === 'PAY' || a.type === 'CLOSE' || a.type === 'PAYMENT_RESTORE') {
    const batch = drafts.get(a.tx);
    drafts.delete(a.tx);
    if (batch?.ticketId === a.ticketId) a = { ...a, payload: { ...a.payload, lineIds: batch.ids } };
  }
  if (hook) await hook(a);
}

/** POS-7, kilitli adisyonda onaylanan satırları kayda geçirdikten sonra aynı işlemde çağırır. */
export async function confirmDeliveryKitchen(tx: Tx, ctx: KitchenActor, ticketId: string, clientOpId: string,
  orderType: 'TAKEAWAY' | 'DELIVERY' = 'DELIVERY', print = true) {
  const lines = await tx.posTicketLine.findMany({
    where: {
      accountId: ctx.accountId, ticketId, parentLineId: null, removedAt: null, sentAt: { not: null },
      ticket: { businessId: ctx.businessId, branchId: ctx.branchId, orderType, tableId: null },
    },
    select: { id: true },
  });
  if (!lines.length) return;
  await runKitchenHook({
    tx, ctx, ticketId, type: 'DELIVERY_CONFIRM', dto: { clientOpId }, payload: { lineIds: lines.map(l => l.id), ...(!print ? { print: false } : {}) },
  });
}

/**
 * POS-6 adisyon komutları. `apply` bunları kira, sürüm ve rol denetiminden
 * sonra, olay günlüğüne yazmadan ÖNCE buraya yollar (POS-4'ün `runOp`
 * deseni); dönen özet olay günlüğüne yazılır.
 *
 * - SEND: taslak kalemleri (hepsi ya da `lineIds`) mutfağa gönderir;
 *   `holdCourses` ile sonraki marşlar bekletilir.
 * - ASSIGN_COURSE: kalemleri (`lineIds`) marşa (`course`) atar.
 * - FIRE_COURSE / SKIP_COURSE / UNSKIP_COURSE: marşı ateşle / atla / atlamayı
 *   geri al (`course` zorunlu; boş ateşleme 400).
 * - RESEND: gönderilmiş kalemleri mutfağa yeniden basar ("TEKRAR").
 * - PRINT_BILL: hesap (ön hesap) fişi; ayara göre masa "hesap istendi" ve renk.
 * - SET_CALL_NUMBER: sipariş zil numarası.
 * - MARK_SERVED: hazır kalemleri servis edildi işaretler (garson).
 */
export const KITCHEN_COMMANDS = new Set(['SEND', 'ASSIGN_COURSE', 'FIRE_COURSE', 'SKIP_COURSE', 'UNSKIP_COURSE', 'RESEND', 'PRINT_BILL', 'SET_CALL_NUMBER', 'MARK_SERVED']);

export interface KitchenCommandArgs {
  tx: Tx;
  ctx: StaffCtx;
  /** Kilitli ve sürümü doğrulanmış adisyon satırı (tickets.service `load` çıktısı). */
  ticket: { id: string; number: number; tableId: string | null; status: string; version: number; lockSince: Date | null; lines: { id: string; parentLineId: string | null; sentAt: Date | null; removedAt: Date | null; course: number | null; addedByMembershipId: string | null; createdAt: Date; name: string }[] };
  dto: Record<string, unknown> & { type: string; clientOpId: string };
  now: Date;
  /** Komut adisyona yazacaksa (ör. PRINT_BILL → billRequestedAt) buraya ekler. */
  ticketData: Record<string, unknown>;
}

type CommandRunner = (a: KitchenCommandArgs) => Promise<Record<string, unknown>>;
let commandRunner: CommandRunner | null = null;

export function setKitchenCommandRunner(fn: CommandRunner | null) {
  commandRunner = fn;
}

export async function runKitchenCommand(a: KitchenCommandArgs): Promise<Record<string, unknown>> {
  if (!commandRunner) throw new Error('Mutfak modülü yüklenmedi.');
  return commandRunner(a);
}
