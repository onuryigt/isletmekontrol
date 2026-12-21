/**
 * Personel ödemeleri (46. aşama): ortak adlar ve başka modüllerin çağırdığı
 * küçük yardımcılar.
 *
 * Defter tek tablodur: her satır ya hak ediş (ACCRUAL, kişinin alacağı) ya
 * da ödemedir (PAYMENT). Kalan = hak ediş − ödeme; eksi kalan avans ya da
 * fazla ödeme demektir. Tutarlar kuruştur.
 */
import { tmsg } from '../i18n/msg';
import { StaffLedgerKind, StaffPaymentCategory, StaffPaymentMethod } from '@prisma/client';

import { Tx } from '../db/prisma.service';

export const STAFF_LEDGER_KINDS: readonly StaffLedgerKind[] = ['ACCRUAL', 'PAYMENT'];
export const STAFF_PAYMENT_CATEGORIES: readonly StaffPaymentCategory[] = ['SALARY', 'BONUS', 'PENSION', 'OVERTIME', 'ADVANCE', 'TRAVEL', 'OTHER'];
export const STAFF_PAYMENT_METHODS: readonly StaffPaymentMethod[] = ['CASH', 'BANK_TRANSFER', 'CARD', 'OTHER'];

export const KIND_LABEL: Record<StaffLedgerKind, string> = { ACCRUAL: tmsg('Hak ediş'), PAYMENT: tmsg('Ödeme') };
export const CATEGORY_LABEL: Record<StaffPaymentCategory, string> = {
  SALARY: tmsg('Maaş'),
  BONUS: tmsg('Prim'),
  PENSION: tmsg('BES'),
  OVERTIME: tmsg('Fazla mesai'),
  ADVANCE: tmsg('Avans'),
  TRAVEL: tmsg('Yol'),
  OTHER: tmsg('Diğer'),
};
export const METHOD_LABEL: Record<StaffPaymentMethod, string> = {
  CASH: tmsg('Nakit'),
  BANK_TRANSFER: tmsg('Havale / EFT'),
  CARD: tmsg('Kart'),
  OTHER: tmsg('Diğer'),
};
export const SOURCE_LABEL: Record<string, string> = {
  MANUAL: tmsg('Elle'),
  BONUS: tmsg('Prim'),
  ESTIMATE: tmsg('Tahmini maaş'),
  BONUS_SHARE: tmsg('Prim paylaşımı'),
};

/** Prim paylaşımından aktarılan kayıtların kaynak anahtarı öneki. */
export const BONUS_SHARE_KEY_PREFIX = 'bshare:';

/** Kayıt prim paylaşımından mı geldi? Bu kayıtlar defterde elle değiştirilemez. */
export const isBonusShareEntry = (sourceKey: string | null | undefined): boolean => !!sourceKey && sourceKey.startsWith(BONUS_SHARE_KEY_PREFIX);

/** Defterde gösterilecek kaynak: prim paylaşımı kayıtları ayrı etiketle görünür. */
export const ledgerSource = (e: { source: string; sourceKey: string | null }): string => (isBonusShareEntry(e.sourceKey) ? 'BONUS_SHARE' : e.source);

export const BONUS_SHARE_LOCKED_MESSAGE = tmsg('Bu kayıt prim paylaşımından aktarıldı; defterde değiştirilemez. Düzeltmek için paylaşımı geri alıp yeniden aktarın.');

/** Bir tutarın üst sınırı (10 milyon TL). Veritabanında da denetlenir. */
export const MAX_STAFF_AMOUNT = 1_000_000_000;
/** Bir kayda en çok eklenebilecek belge. */
export const MAX_STAFF_DOCUMENTS = 3;

export const bonusSourceKey = (payoutId: string) => `bonus:${payoutId}`;

/**
 * Prim "ödendi" işaretlenince (35. aşama) kişiye prim hak edişi yazılır.
 * Ödül türü primde (tutar 0) kayıt açılmaz. Aynı ödeme için daha önce
 * yazılmış ve silinmiş kayıt varsa geri getirilir.
 */
export async function recordBonusAccrual(
  tx: Tx,
  p: { accountId: string; membershipId: string; payoutId: string; amount: number; paidAt: Date; periodStart: Date; periodEnd: Date; planName: string; actorId: string | null; actorName: string; timeZone: string },
): Promise<void> {
  if (p.amount <= 0) return;
  const amount = Math.min(p.amount, MAX_STAFF_AMOUNT);
  let tz = p.timeZone;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  } catch {
    tz = 'Europe/Istanbul';
  }
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(p.paidAt);
  const entryDate = new Date(`${day}T00:00:00.000Z`);
  const sourceKey = bonusSourceKey(p.payoutId);
  const description = `Prim: ${p.planName}`.slice(0, 300);
  await tx.staffLedgerEntry.upsert({
    where: { accountId_sourceKey: { accountId: p.accountId, sourceKey } },
    create: {
      accountId: p.accountId,
      membershipId: p.membershipId,
      kind: 'ACCRUAL',
      category: 'BONUS',
      amount,
      entryDate,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      description,
      source: 'BONUS',
      sourceKey,
      createdById: p.actorId,
      createdByName: p.actorName,
    },
    update: { amount, entryDate, description, deletedAt: null, deletedById: null, deletedByName: null, updatedById: p.actorId, updatedByName: p.actorName },
  });
}

/** Primin "ödendi" işareti geri alınınca hak edişi silinir (silinenlerde görünür). */
export async function withdrawBonusAccrual(tx: Tx, p: { accountId: string; payoutId: string; actorId: string | null; actorName: string }): Promise<void> {
  await tx.staffLedgerEntry.updateMany({
    where: { accountId: p.accountId, sourceKey: bonusSourceKey(p.payoutId), deletedAt: null },
    data: { deletedAt: new Date(), deletedById: p.actorId, deletedByName: p.actorName },
  });
}
