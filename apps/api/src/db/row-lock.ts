/**
 * Satır kilidi: deneme sayaçları "oku, karşılaştır, yaz" sırasıyla işler;
 * paralel istekler aynı sayıyı okuyup sınırı aşmasın diye satır önce
 * kilitlenir, sonra yeniden okunur. Kilit işlem bitince kalkar; hatalı deneme
 * sayılacaksa işlem içinde hata fırlatılmaz (sayaç da geri alınırdı).
 *
 * NO KEY UPDATE: kilit isteyenler birbirini bekler, satıra bağlı yeni kayıt
 * (yabancı anahtar) eklenmesi beklemez.
 */
import { Prisma } from '@prisma/client';

import { idList } from './id-list';
import type { Tx } from './prisma.service';

export type LockableTable =
  | 'pos_staff_pins'
  | 'pos_terminals'
  | 'loyalty_redeem_codes'
  | 'loyalty_members'
  | 'mobile_login_codes'
  | 'mobile_push_campaigns'
  | 'mobile_auto_rules'
  | 'pos_kiosk_members'
  | 'email_verifications'
  | 'phone_verifications'
  | 'memberships'
  | 'shifts'
  | 'departments'
  | 'recurring_costs'
  | 'users';

export async function lockRow(tx: Tx, table: LockableTable, id: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${id}::uuid FOR NO KEY UPDATE`);
}

/** Birden çok satırı hep aynı sırayla kilitler: iki işlem birbirini ters sırada bekleyip kilitlenmez. */
export async function lockRows(tx: Tx, table: LockableTable, ids: string[]): Promise<void> {
  if (ids.length) await tx.$queryRaw(Prisma.sql`SELECT t.id FROM ${idList(ids)} JOIN ${Prisma.raw(table)} t ON t.id = w.id ORDER BY t.id FOR NO KEY UPDATE OF t`);
}
