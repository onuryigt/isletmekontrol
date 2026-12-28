/**
 * Hesabın o anki gerçek durumu. Saf mantık: veritabanına dokunmaz.
 *
 * Saklanan `status` yalnızca son bilinen durumdur; deneme ya da ödenmiş
 * dönem bitince bunu güncelleyen ayrı bir iş beklenmez, durum her istekte
 * buradan hesaplanır:
 *  - SUSPENDED ve READ_ONLY elle verilir, olduğu gibi kalır.
 *  - TRIAL: deneme bitiş anı geçtiyse READ_ONLY (TRIAL_ENDED). Hesaba hiç
 *    deneme verilmediyse (aynı telefon/vergi numarası daha önce deneme
 *    kullandı) TRIAL_NOT_AVAILABLE.
 *  - Kapatma talebi varsa (silme tarihi atanmış) READ_ONLY (CLOSING).
 *  - ACTIVE: ücretli erişim bitiş anı (`accessEndsAt`) geçtiyse READ_ONLY
 *    (SUBSCRIPTION_ENDED).
 *  - Platform ücretsiz standart süre tanımladıysa (`freeAccessFrom`–`freeAccessUntil`) biten
 *    deneme ya da ödeme hesabı kapatmaz: süre dolana dek ACTIVE.
 *
 * Varsayılan karar: süre bitince hesap SALT OKUNUR olur. Veriler görünür,
 * değişiklik yapılamaz; abonelik ekranı hesap sahibine açık kalır.
 */
export type StoredStatus = 'TRIAL' | 'ACTIVE' | 'READ_ONLY' | 'SUSPENDED';

export type InactiveReason = 'TRIAL_ENDED' | 'TRIAL_NOT_AVAILABLE' | 'SUBSCRIPTION_ENDED' | 'MANUAL' | 'CLOSING';

export interface AccountState {
  status: StoredStatus;
  /** Hesap neden salt okunur ya da askıda. Etkin hesapta yok. */
  reason?: InactiveReason;
  /** Denemesi ya da ödemesi bitmiş hesap platformun tanımladığı ücretsiz süreyle çalışıyor. */
  granted?: true;
}

export function effectiveAccountState(
  account: {
    status: StoredStatus | string;
    trialEndsAt: Date | null;
    accessEndsAt?: Date | null;
    trialDeniedReason?: string | null;
    deletionScheduledFor?: Date | null;
    freeAccessFrom?: Date | null;
    freeAccessUntil?: Date | null;
  },
  now: Date = new Date(),
): AccountState {
  // Kapatma talebi verilmiş hesap, silinene kadar salt okunur (askıda olan askıda kalır).
  if (account.deletionScheduledFor && account.status !== 'SUSPENDED') {
    return { status: 'READ_ONLY', reason: 'CLOSING' };
  }
  // Ücretsiz süre yalnız biten denemenin ya da ödemenin yerini tutar; elle verilen durumu değiştirmez.
  const free = !!account.freeAccessFrom && account.freeAccessFrom.getTime() <= now.getTime() && !!account.freeAccessUntil && account.freeAccessUntil.getTime() > now.getTime();
  switch (account.status) {
    case 'SUSPENDED':
      return { status: 'SUSPENDED', reason: 'MANUAL' };
    case 'READ_ONLY':
      return { status: 'READ_ONLY', reason: 'MANUAL' };
    case 'TRIAL':
      if (account.trialEndsAt && account.trialEndsAt.getTime() <= now.getTime()) {
        if (free) return { status: 'ACTIVE', granted: true };
        return { status: 'READ_ONLY', reason: account.trialDeniedReason ? 'TRIAL_NOT_AVAILABLE' : 'TRIAL_ENDED' };
      }
      return { status: 'TRIAL' };
    case 'ACTIVE':
      if (account.accessEndsAt && account.accessEndsAt.getTime() <= now.getTime()) {
        if (free) return { status: 'ACTIVE', granted: true };
        return { status: 'READ_ONLY', reason: 'SUBSCRIPTION_ENDED' };
      }
      return { status: 'ACTIVE' };
    default:
      // Bilinmeyen değer: kapalı varsayılan.
      return { status: 'SUSPENDED', reason: 'MANUAL' };
  }
}

/** Ödenmiş dönem bitince erişimin süreceği son an. İptal edilmişse ek süre yok. */
export function accessEndsAt(periodEnd: Date, opts: { graceDays: number; canceled: boolean }): Date {
  if (opts.canceled) return periodEnd;
  return new Date(periodEnd.getTime() + opts.graceDays * 86_400_000);
}
