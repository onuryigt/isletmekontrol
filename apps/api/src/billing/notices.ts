/**
 * Abonelik e-postalarının ne zaman gerektiği (saf mantık).
 *
 * Zamanlayıcı her hesap için şu anki duruma bakar ve gereken bildirimleri
 * döndürür. Her bildirimin bir tekil anahtarı vardır; aynı anahtar ikinci
 * kez kuyruğa girmez, yani zamanlayıcı her saat çalışsa da e-posta bir kez
 * gider. Olaya bağlı olanlar (makbuz, ödeme alınamadı) burada değil,
 * olayın olduğu yerde kuyruğa yazılır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { MAIL_LOCALE } from '../mail/templates';
import { effectiveAccountState } from './account-state';

const DAY = 86_400_000;
/** Denemenin bitmesine bu kadar kala hatırlatılır. */
export const TRIAL_REMINDER_DAYS = 3;
/** Erişim bittikten sonra en geç bu kadar içinde "salt okunur" e-postası gider (eski hesaplara toplu gitmesin). */
export const ENDED_NOTICE_WINDOW_DAYS = 3;
/** Kartın süresi dolmadan bu kadar önce uyarılır. */
export const CARD_EXPIRY_NOTICE_DAYS = 30;
/** Son hatırlatma: kart hâlâ değişmediyse süresinin dolmasına bu kadar kala bir kez daha uyarılır. */
export const CARD_EXPIRY_FINAL_DAYS = 7;

export type BillingNoticeKindKey = 'RECEIPT' | 'PAYMENT_FAILED' | 'TRIAL_ENDING' | 'ACCESS_ENDED' | 'CARD_EXPIRING';

export interface TrialEndingData {
  trialEndsAt: string;
  daysLeft: number;
}

export interface AccessEndedData {
  reason: 'TRIAL_ENDED' | 'CANCELED' | 'PAYMENT_FAILED' | 'SUBSCRIPTION_ENDED';
  endedAt: string;
}

export interface CardExpiringData {
  label: string | null;
  expiresAt: string;
  /** Son hafta hatırlatması (ilk uyarıdan sonra kart değişmediyse). */
  final?: boolean;
}

export interface PaymentFailedData {
  reason: string;
  totalKurus: number;
  /** Bu ana kadar ödeme alınamazsa hesap salt okunur olur. */
  accessEndsAt: string | null;
  retryHours: number;
}

export interface ReceiptData {
  paymentId: string;
}

export interface NoticeSpec {
  kind: BillingNoticeKindKey;
  dedupeKey: string;
  data: TrialEndingData | AccessEndedData | CardExpiringData | PaymentFailedData | ReceiptData;
}

export interface NoticeAccount {
  status: string;
  trialEndsAt: Date | null;
  accessEndsAt: Date | null;
  trialDeniedReason: string | null;
  deletionScheduledFor: Date | null;
  /** Ücretsiz süre denemeden uzunsa "deneme bitiyor" yazılmaz: hesap kapanmaz. */
  freeAccessUntil?: Date | null;
}

export interface NoticeSubscription {
  status: string;
  cancelAtPeriodEnd: boolean;
  paymentMethodLabel: string | null;
  paymentMethodExpiresAt: Date | null;
}

/** Zamana bağlı bildirimler: deneme bitiyor, erişim bitti, kart süresi doluyor. */
export function scheduledNotices(account: NoticeAccount, subscription: NoticeSubscription | null, now: Date): NoticeSpec[] {
  const out: NoticeSpec[] = [];
  if (account.deletionScheduledFor) return out;
  const t = now.getTime();
  const state = effectiveAccountState(account, now);

  if (account.status === 'TRIAL' && !account.trialDeniedReason && account.trialEndsAt) {
    const end = account.trialEndsAt.getTime();
    if (end > t && end - t <= TRIAL_REMINDER_DAYS * DAY && !(account.freeAccessUntil && account.freeAccessUntil.getTime() > end)) {
      out.push({
        kind: 'TRIAL_ENDING',
        dedupeKey: `trial:${account.trialEndsAt.toISOString()}`,
        data: { trialEndsAt: account.trialEndsAt.toISOString(), daysLeft: Math.max(1, Math.ceil((end - t) / DAY)) },
      });
    }
    if (state.reason === 'TRIAL_ENDED' && t - end <= ENDED_NOTICE_WINDOW_DAYS * DAY) {
      out.push({
        kind: 'ACCESS_ENDED',
        dedupeKey: `trial:${account.trialEndsAt.toISOString()}`,
        data: { reason: 'TRIAL_ENDED', endedAt: account.trialEndsAt.toISOString() },
      });
    }
  }

  if (account.status === 'ACTIVE' && state.reason === 'SUBSCRIPTION_ENDED' && account.accessEndsAt) {
    if (t - account.accessEndsAt.getTime() <= ENDED_NOTICE_WINDOW_DAYS * DAY) {
      const reason: AccessEndedData['reason'] = subscription?.cancelAtPeriodEnd
        ? 'CANCELED'
        : subscription?.status === 'PAST_DUE'
          ? 'PAYMENT_FAILED'
          : 'SUBSCRIPTION_ENDED';
      out.push({
        kind: 'ACCESS_ENDED',
        dedupeKey: `access:${account.accessEndsAt.toISOString()}`,
        data: { reason, endedAt: account.accessEndsAt.toISOString() },
      });
    }
  }

  if (
    subscription &&
    !subscription.cancelAtPeriodEnd &&
    subscription.paymentMethodExpiresAt &&
    state.status === 'ACTIVE'
  ) {
    const exp = subscription.paymentMethodExpiresAt.getTime();
    if (exp > t && exp - t <= CARD_EXPIRY_NOTICE_DAYS * DAY) {
      const iso = subscription.paymentMethodExpiresAt.toISOString();
      // Son hafta ayrı anahtarla ikinci kez uyarılır; kart değişince tarih
      // (dolayısıyla anahtar) değişir ve eski kartın uyarıları kesilir.
      const final = exp - t <= CARD_EXPIRY_FINAL_DAYS * DAY;
      out.push({
        kind: 'CARD_EXPIRING',
        dedupeKey: final ? `card-final:${iso}` : `card:${iso}`,
        data: { label: subscription.paymentMethodLabel, expiresAt: iso, ...(final ? { final: true } : {}) },
      });
    }
  }
  return out;
}

/** Uygulama içi bildirim türleri (zil). Makbuz için zil bildirimi yok. */
export const IN_APP_KIND: Partial<Record<BillingNoticeKindKey, string>> = {
  PAYMENT_FAILED: 'BILLING_PAYMENT_FAILED',
  TRIAL_ENDING: 'BILLING_TRIAL_ENDING',
  ACCESS_ENDED: 'BILLING_ACCESS_ENDED',
  CARD_EXPIRING: 'BILLING_CARD_EXPIRING',
};

const dateFmt = (iso: string, lang: Lang = 'tr') =>
  new Intl.DateTimeFormat(MAIL_LOCALE[lang] ?? 'tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

/** Zildeki kısa başlık ve metin. */
export function inAppText(spec: NoticeSpec, lang: Lang = 'tr'): { title: string; body: string } | null {
  switch (spec.kind) {
    case 'PAYMENT_FAILED': {
      const d = spec.data as PaymentFailedData;
      return {
        title: t(lang, 'Abonelik ödemesi alınamadı'),
        body: d.accessEndsAt
          ? t(lang, '{date} tarihine kadar ödeme alınamazsa hesap salt okunur olur. Kartı değiştirebilir ya da tekrar deneyebilirsiniz.', { date: dateFmt(d.accessEndsAt, lang) })
          : t(lang, 'Kartı değiştirebilir ya da tekrar deneyebilirsiniz.'),
      };
    }
    case 'TRIAL_ENDING': {
      const d = spec.data as TrialEndingData;
      return {
        title: t(lang, 'Deneme süreniz {gun} gün içinde bitiyor', { gun: d.daysLeft }),
        body: t(lang, 'Deneme {date} tarihinde bitiyor. Kesintisiz kullanmak için abone olabilirsiniz.', { date: dateFmt(d.trialEndsAt, lang) }),
      };
    }
    case 'ACCESS_ENDED': {
      const d = spec.data as AccessEndedData;
      return {
        title: t(lang, 'Hesap salt okunur oldu'),
        body: `${accessEndedReason(d.reason, lang)} ${t(lang, 'Verileriniz duruyor; abone olunca hesap yeniden açılır.')}`,
      };
    }
    case 'CARD_EXPIRING': {
      const d = spec.data as CardExpiringData;
      if (d.final) {
        return {
          title: t(lang, 'Kayıtlı kartınızın süresi bu hafta doluyor'),
          body: t(lang, 'Kart {date} sonunda geçersiz olacak ve henüz değiştirilmedi. Yenileme ödemesi alınamazsa hesap salt okunur olabilir.', { date: monthYear(d.expiresAt) }),
        };
      }
      return {
        title: t(lang, 'Kayıtlı kartınızın süresi doluyor'),
        body: t(lang, 'Kartın son kullanma tarihi {date}. Yenilemenin aksamaması için kartı değiştirebilirsiniz.', { date: monthYear(d.expiresAt) }),
      };
    }
    default:
      return null;
  }
}

export function accessEndedReason(reason: AccessEndedData['reason'], lang: Lang = 'tr'): string {
  switch (reason) {
    case 'TRIAL_ENDED':
      return t(lang, 'Deneme süreniz bitti.');
    case 'CANCELED':
      return t(lang, 'İptal ettiğiniz aboneliğin dönemi bitti.');
    case 'PAYMENT_FAILED':
      return t(lang, 'Abonelik ödemesi alınamadı ve ek süre bitti.');
    default:
      return t(lang, 'Abonelik süreniz bitti.');
  }
}

/** "12/2030". */
export function monthYear(iso: string): string {
  const parts = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', month: '2-digit', year: 'numeric' }).formatToParts(new Date(iso));
  const m = parts.find((p) => p.type === 'month')?.value;
  const y = parts.find((p) => p.type === 'year')?.value;
  return `${m}/${y}`;
}
