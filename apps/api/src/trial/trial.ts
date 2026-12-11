import { createHash, randomUUID } from 'node:crypto';

import type { Tx } from '../db/prisma.service';

/**
 * Ücretsiz deneme sınırı.
 *
 * Kural: bir telefon numarası, bir vergi numarası (VKN/TCKN) ve bir kullanıcı
 * yalnızca bir kez deneme alır. Bakış bütün hesaplar arasındadır. Daha önce
 * kullanılmış bir değerle açılan hesap denemesiz başlar: hesap hemen salt
 * okunur olur ve sahibi abone olunca açılır.
 *
 * Değerler normalleştirilip özetlenerek (sha256) `trial_claims` tablosunda
 * tutulur. Aynı değer iki işlemde aynı anda gelirse benzersiz dizin birini
 * bekletir; ikincisi "kullanılmış" görür.
 *
 * Not: Telefon doğrulanmadan (SMS kodu) kişi her seferinde başka bir numara
 * yazabilir. Doğrulama için `PhoneVerifier` kancası var; gerçek SMS
 * sağlayıcısı bağlanana kadar sınır yalnızca dürüst tekrar kayıtları durdurur.
 */
export type TrialClaimKind = 'PHONE' | 'TAX_ID' | 'USER';
export type TrialDeniedReason = 'PHONE_USED' | 'TAX_ID_USED' | 'USER_USED';

const DENIED: Record<TrialClaimKind, TrialDeniedReason> = {
  PHONE: 'PHONE_USED',
  TAX_ID: 'TAX_ID_USED',
  USER: 'USER_USED',
};

/**
 * Telefonu tek biçime getirir: yalnızca rakamlar, ülke koduyla.
 * 0532 123 45 67, 532 123 45 67, +90 532 123 45 67 ve 0090 532... aynı sonucu verir.
 * Anlamsız (10 haneden kısa) değerde null.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `90${d.slice(1)}`;
  else if (d.length === 10 && d.startsWith('5')) d = `90${d}`;
  return d.length >= 10 ? d : null;
}

/** VKN/TCKN: yalnızca rakamlar. */
export function normalizeTaxId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, '');
  return d.length >= 10 ? d : null;
}

export function claimHash(kind: TrialClaimKind, normalized: string): string {
  return createHash('sha256').update(`${kind}:${normalized}`).digest('hex');
}

export interface TrialClaimInput {
  kind: TrialClaimKind;
  /** Normalleştirilmiş değer. Boşsa atlanır. */
  value: string | null;
}

/**
 * Değerleri bu hesap adına kaydeder. Herhangi biri başka bir hesapta daha
 * önce kullanılmışsa ilk bulunan nedeni döner, hepsi yeniyse null.
 * Kullanılmış olsa da kalan değerler kaydedilir (sonraki denemeleri de kapatsın).
 */
export async function claimTrial(tx: Tx, accountId: string, claims: TrialClaimInput[]): Promise<TrialDeniedReason | null> {
  let denied: TrialDeniedReason | null = null;
  for (const c of claims) {
    if (!c.value) continue;
    const hash = claimHash(c.kind, c.value);
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "trial_claims" ("id", "kind", "value_hash", "account_id")
      VALUES (${randomUUID()}::uuid, ${c.kind}::"TrialClaimKind", ${hash}, ${accountId}::uuid)
      ON CONFLICT ("kind", "value_hash") DO NOTHING
      RETURNING "id"`;
    if (inserted.length) continue;
    const owner = await tx.$queryRaw<{ account_id: string }[]>`
      SELECT "account_id" FROM "trial_claims" WHERE "kind" = ${c.kind}::"TrialClaimKind" AND "value_hash" = ${hash}`;
    if (owner[0]?.account_id !== accountId) denied ??= DENIED[c.kind];
  }
  return denied;
}

/** Denemeyi hemen bitirir: hesap salt okunur olur, abone olunca açılır. */
export async function denyTrial(tx: Tx, accountId: string, reason: TrialDeniedReason, now = new Date()) {
  return tx.account.update({
    where: { id: accountId },
    data: { trialEndsAt: now, trialDeniedReason: reason },
  });
}
