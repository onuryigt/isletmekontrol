/**
 * POS-3 geriye dönük (D3-4): boş adisyon açık kalmasın.
 *
 * Masaya dokunup ürün eklemeden çıkılırsa adisyon "Sipariş bekliyor" olarak
 * açık kalıyordu. Kardo adisyonu ilk üründe yaratır (K kod/A:19); bizde
 * açılış bilgisi (kişi, ad, garson, kira) ilk dokunuşta sunucuya yazılır,
 * hiç kalem eklenmeden bırakılan masa adisyonu kendiliğinden iptal edilir:
 *  - kira bırakılınca (masadan çıkış, Kaydet, ekran kilidi) hemen,
 *  - terminal kapanır / bağlantı koparsa kira süresi dolunca (masa planı
 *    okunurken).
 * Hiç kalemi olmamış (silinmiş kalem de yok), ödemesiz, kişi sayısı ve
 * müşteri adı girilmemiş masalı adisyon iptal olur; olay günlüğüne
 * `DISCARD {auto}` yazılır. Kişi sayısı ya da ad girilmişse masa bilerek
 * açılmıştır (müşteri oturdu, sipariş sonra): Kardo'dan farklı olarak açık
 * kalır ve masa planında "Sipariş bekliyor" görünür. Masasız (hızlı satış)
 * adisyonlar bu kurala girmez: bekletilen boş hızlı satış kullanıcı işidir.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

export const NO_LOCK = { lockMembershipId: null, lockName: null, lockTerminalId: null, lockTerminalName: null, lockSince: null, lockExpiresAt: null };

/** Kira süresi dolmuş sayılmadan önce açılıştan beklenen en az süre. */
export const EMPTY_TICKET_GRACE_MS = 60_000;

export type EmptyDiscardReason = 'released' | 'lease_expired';

/**
 * Verilen koşula uyan boş masa adisyonlarını iptal eder; iptal edilenlerin
 * kimlik ve masalarını döner. Satır kilidiyle (FOR UPDATE) yarışa karşı korunur:
 * kilit alındıktan sonra kalem eklenmişse adisyona dokunulmaz. Kira dolumu
 * taraması (masa planı okuması) kilitli satırı atlar (SKIP LOCKED): aynı anda
 * okuyan terminaller birbirini beklemez.
 */
export async function discardEmptyTickets(
  tx: Tx,
  scope: { accountId: string; branchId: string; id?: string },
  reason: EmptyDiscardReason,
  actor: { name: string; terminalId?: string | null; membershipId?: string | null },
  now = new Date(),
): Promise<{ id: string; tableId: string | null; version: number }[]> {
  // POS-4 notunu, müşteri bilgisini ve POS-7 kanal adisyonlarını koru.
  // Kira ya da içerik bu sırada değişmişse kilitten sonraki sorgu da aynı koşulları arar.
  const where: Prisma.PosTicketWhereInput = {
    ...scope, status: 'OPEN', tableId: { not: null }, channel: null, deliveries: { none: {} },
    saleId: null, lines: { none: {} }, payments: { none: {} }, guestCount: null,
    customerName: null, customerRef: null, ticketNote: null, billRequestedAt: null, payingAt: null,
    ...(reason === 'released'
      ? { lockExpiresAt: null }
      : { openedAt: { lte: new Date(now.getTime() - EMPTY_TICKET_GRACE_MS) }, OR: [{ lockExpiresAt: null }, { lockExpiresAt: { lte: now } }] }),
  };
  const candidates = await tx.posTicket.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } });
  const out: { id: string; tableId: string | null; version: number }[] = [];
  for (const c of candidates) {
    if (reason === 'lease_expired') {
      // Masa planı okunurken: satırı başka işlem tutuyorsa (öbür terminalin
      // temizliği ya da adisyona yazan komut) beklemeden geç; iş onda, ya da
      // sonraki okumada yapılır.
      const got = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM pos_tickets WHERE account_id = ${scope.accountId}::uuid AND branch_id = ${scope.branchId}::uuid AND id = ${c.id}::uuid FOR UPDATE SKIP LOCKED`;
      if (!got.length) continue;
    } else {
      await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${scope.accountId}::uuid AND branch_id = ${scope.branchId}::uuid AND id = ${c.id}::uuid FOR UPDATE`;
    }
    const t = await tx.posTicket.findFirst({
      where: { ...where, id: c.id },
      select: { id: true, tableId: true, version: true, accountId: true },
    });
    if (!t) continue;
    const version = t.version + 1;
    await tx.posTicket.update({ where: { id: t.id }, data: { status: 'CANCELLED', closedAt: now, closedByName: actor.name, version, ...NO_LOCK } });
    await tx.posTicketEvent.create({
      data: { accountId: t.accountId, ticketId: t.id, type: 'DISCARD', payload: { auto: reason }, versionAfter: version, terminalId: actor.terminalId ?? null, membershipId: actor.membershipId ?? null, actorName: actor.name },
    });
    out.push({ id: t.id, tableId: t.tableId, version });
  }
  return out;
}
