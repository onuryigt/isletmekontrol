/**
 * Ödeme sağlayıcısı için takılabilir arayüz.
 *
 * Uygulama hiçbir zaman kart numarası görmez ve saklamaz. Gerçek bir
 * sağlayıcıda (ör. iyzico) ilk ödeme sağlayıcının kendi ödeme sayfasında
 * yapılır (`redirect`), sonuç sağlayıcının bildirimiyle (webhook) gelir ve
 * sağlayıcı kartı kendi tarafında saklayıp bize bir anahtar
 * (`paymentMethodRef`) verir. Yenileme ve şube artırma bu anahtarla çekilir.
 *
 * `PAYMENT_DRIVER`:
 *  - `fake` : test ve geliştirme. Gerçek para çekilmez. Üretimde açılamaz.
 *  - `none` : ödeme kapalı; ödeme isteği "henüz bağlanmadı" hatası verir.
 * Varsayılan: üretimde `none`, diğer ortamlarda `fake`. Gerçek bir sağlayıcı
 * eklemek için `PaymentProvider` uygulayan bir sınıf yazıp
 * `paymentProviderFromEnv` içine bağlamak yeterli.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface Buyer {
  name: string;
  email: string;
  taxId: string;
  address: string;
  city: string;
  phone?: string | null;
}

export interface ChargeRequest {
  accountId: string;
  /** Uygulamanın bu deneme için ürettiği anahtar; sağlayıcıya iletilir, bildirimde geri gelir. */
  reference: string;
  description: string;
  totalKurus: number;
  currency: 'TRY';
  buyer: Buyer;
}

export interface CheckoutRequest extends ChargeRequest {
  /** Sağlayıcı sayfasından dönülecek adres. */
  returnUrl: string;
}

export type ChargeResult =
  | {
      ok: true;
      providerRef: string;
      paymentMethodRef?: string;
      paymentMethodLabel?: string;
    }
  | { ok: false; providerRef: string; reason: string };

export type CheckoutResult =
  | { kind: 'completed'; result: ChargeResult }
  | { kind: 'redirect'; url: string; providerRef: string };

/** Sağlayıcıdan gelen, doğrulanmış bildirim. */
export interface PaymentEvent {
  accountId: string;
  providerRef: string;
  result: ChargeResult;
}

export interface PaymentProvider {
  readonly key: string;
  /** Gerçek para çekilmiyorsa true. Arayüz bunu açıkça gösterir. */
  readonly testMode: boolean;
  /** Ödeme alınabilir mi? `false` ise ödeme düğmeleri kapalı gösterilir. */
  readonly enabled: boolean;
  startCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
  /** Kayıtlı ödeme yönteminden çekim (yenileme, şube artırma). */
  chargeSaved(paymentMethodRef: string, req: ChargeRequest): Promise<ChargeResult>;
  /** Sağlayıcı bildirimini doğrular. Doğrulanamazsa null. */
  parseEvent(headers: Record<string, string | string[] | undefined>, body: unknown): PaymentEvent | null;
}

export class PaymentsDisabledError extends Error {
  constructor() {
    super('Ödeme altyapısı henüz bağlanmadı.');
    this.name = 'PaymentsDisabledError';
  }
}

/** Ödeme kapalı (üretim varsayılanı, gerçek sağlayıcı seçilene kadar). */
export class DisabledPaymentProvider implements PaymentProvider {
  readonly key = 'none';
  readonly testMode = false;
  readonly enabled = false;

  async startCheckout(): Promise<CheckoutResult> {
    throw new PaymentsDisabledError();
  }

  async chargeSaved(): Promise<ChargeResult> {
    throw new PaymentsDisabledError();
  }

  parseEvent(): PaymentEvent | null {
    return null;
  }
}

export type FakeOutcome = 'succeed' | 'fail' | 'redirect';

/**
 * Sahte sağlayıcı: hiçbir dış servise gitmez, para çekmez. Sonuç
 * `PAYMENT_FAKE_OUTCOME` ile ya da testte `nextOutcome` ile seçilir.
 * `redirect` modunda gerçek sağlayıcı gibi önce bir sayfa adresi döner;
 * sonuç `PAYMENT_FAKE_WEBHOOK_SECRET` ile imzalanmış bildirimle gelir.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly key = 'fake';
  readonly testMode = true;
  readonly enabled = true;
  /** Bir sonraki işlemlerin sonucu (sırayla tüketilir); boşsa `defaultOutcome`. */
  readonly nextOutcomes: FakeOutcome[] = [];
  readonly charges: { kind: 'checkout' | 'saved'; req: ChargeRequest }[] = [];

  constructor(
    private readonly defaultOutcome: FakeOutcome = 'succeed',
    private readonly webhookSecret?: string,
  ) {}

  private outcome(): FakeOutcome {
    return this.nextOutcomes.shift() ?? this.defaultOutcome;
  }

  async startCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
    this.charges.push({ kind: 'checkout', req });
    const providerRef = `fake_${randomUUID()}`;
    const outcome = this.outcome();
    if (outcome === 'redirect') {
      const url = `${req.returnUrl}${req.returnUrl.includes('?') ? '&' : '?'}test_odeme=${encodeURIComponent(providerRef)}`;
      return { kind: 'redirect', url, providerRef };
    }
    return { kind: 'completed', result: this.result(outcome, providerRef, true) };
  }

  async chargeSaved(paymentMethodRef: string, req: ChargeRequest): Promise<ChargeResult> {
    this.charges.push({ kind: 'saved', req });
    const providerRef = `fake_${randomUUID()}`;
    if (!paymentMethodRef.startsWith('fake_pm_')) return { ok: false, providerRef, reason: 'Kayıtlı ödeme yöntemi bulunamadı.' };
    const outcome = this.outcome();
    return this.result(outcome === 'redirect' ? 'succeed' : outcome, providerRef, false);
  }

  private result(outcome: 'succeed' | 'fail', providerRef: string, newMethod: boolean): ChargeResult {
    if (outcome === 'fail') return { ok: false, providerRef, reason: 'Test ödemesi reddedildi.' };
    return {
      ok: true,
      providerRef,
      ...(newMethod ? { paymentMethodRef: `fake_pm_${randomUUID()}`, paymentMethodLabel: 'Test kartı •••• 4242' } : {}),
    };
  }

  /**
   * Bildirim gövdesi: `{ accountId, providerRef, ok, reason? }`, başlıkta
   * `x-fake-signature: <PAYMENT_FAKE_WEBHOOK_SECRET>`. Sır tanımlı değilse
   * bildirim kabul edilmez.
   */
  parseEvent(headers: Record<string, string | string[] | undefined>, body: unknown): PaymentEvent | null {
    if (!this.webhookSecret) return null;
    const sig = headers['x-fake-signature'];
    if (typeof sig !== 'string' || !safeEqual(sig, this.webhookSecret)) return null;
    if (!body || typeof body !== 'object') return null;
    const b = body as Record<string, unknown>;
    if (typeof b.accountId !== 'string' || typeof b.providerRef !== 'string' || typeof b.ok !== 'boolean') return null;
    const result: ChargeResult = b.ok
      ? { ok: true, providerRef: b.providerRef, paymentMethodRef: `fake_pm_${randomUUID()}`, paymentMethodLabel: 'Test kartı •••• 4242' }
      : { ok: false, providerRef: b.providerRef, reason: typeof b.reason === 'string' ? b.reason.slice(0, 200) : 'Ödeme alınamadı.' };
    return { accountId: b.accountId, providerRef: b.providerRef, result };
  }
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function paymentProviderFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const production = env.NODE_ENV === 'production';
  const driver = env.PAYMENT_DRIVER ?? (production ? 'none' : 'fake');
  switch (driver) {
    case 'none':
      return new DisabledPaymentProvider();
    case 'fake': {
      if (production) {
        throw new Error('PAYMENT_DRIVER=fake üretimde kullanılamaz (gerçek para çekilmeden abonelik açılırdı).');
      }
      const outcome = (env.PAYMENT_FAKE_OUTCOME ?? 'succeed') as FakeOutcome;
      if (!['succeed', 'fail', 'redirect'].includes(outcome)) {
        throw new Error(`Bilinmeyen PAYMENT_FAKE_OUTCOME: ${outcome} (succeed, fail ya da redirect olmalı).`);
      }
      return new FakePaymentProvider(outcome, env.PAYMENT_FAKE_WEBHOOK_SECRET || undefined);
    }
    default:
      throw new Error(`Bilinmeyen PAYMENT_DRIVER: ${driver} (fake ya da none olmalı).`);
  }
}
