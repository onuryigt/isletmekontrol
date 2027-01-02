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
 *  - `iyzico`: gerçek ödeme (docs/asama-16.md). `IYZICO_API_KEY`,
 *    `IYZICO_SECRET_KEY` ve `IYZICO_ENV` (`sandbox` ya da `production`).
 *  - `fake` : test ve geliştirme. Gerçek para çekilmez. Üretimde açılamaz.
 *  - `none` : ödeme kapalı; ödeme isteği "henüz bağlanmadı" hatası verir.
 * Varsayılan: iyzico anahtarları tanımlıysa `iyzico`; değilse üretimde
 * `none`, diğer ortamlarda `fake`.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { IyzicoPaymentProvider, iyzicoConfigFromEnv } from './iyzico';
import { tmsg } from '../i18n/msg';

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

/** Bir çekimin sonucunu sormak için gereken alanlar. */
export type ChargeLookup = Pick<ChargeRequest, 'accountId' | 'reference' | 'totalKurus' | 'currency'>;

export interface CheckoutRequest extends ChargeRequest {
  /** Ödemeden sonra kullanıcının döneceği panel sayfası. */
  returnUrl: string;
  /** Sağlayıcının sonucu tarayıcıyla POST ettiği API adresi (`/billing/return/:provider`, roofpos.com'dan başladıysa `/roof` ekiyle). */
  callbackUrl: string;
  /** Hesabın şu anki kayıtlı ödeme yöntemi (sağlayıcı aynı müşteri altında yeni kart saklasın diye). */
  paymentMethodRef?: string | null;
  /** Ödeyen kişinin IP adresi (sağlayıcının dolandırıcılık kontrolü için). */
  buyerIp?: string;
  /** Ödeme sayfasında sunulacak taksit sayıları (bkz. installments.ts); yoksa tek çekim. */
  installments?: number[];
}

export type ChargeResult =
  | {
      ok: true;
      providerRef: string;
      paymentMethodRef?: string;
      paymentMethodLabel?: string;
      /** Kaydedilen kartın son kullanma ayının son anı (sağlayıcı bildiriyorsa; iyzico bildirmez). */
      paymentMethodExpiresAt?: Date;
    }
  | { ok: false; providerRef: string; reason: string };

export type CheckoutResult =
  | { kind: 'completed'; result: ChargeResult }
  | { kind: 'redirect'; url: string; providerRef: string };

/** Sağlayıcıdan gelen, doğrulanmış bildirim. */
export interface PaymentEvent {
  accountId: string;
  /** Bekleyen ödemenin kaydındaki sağlayıcı anahtarı (ör. ödeme sayfası token'ı). */
  providerRef: string;
  /** Bizim ödeme kaydımızın kimliği (sağlayıcı geri gönderiyorsa). */
  reference?: string;
  /** Sağlayıcının bildirdiği çekilen tutar; kayıttakiyle karşılaştırılır. */
  amountKurus?: number;
  result: ChargeResult;
}

/** Ödeme sayfasından dönüş: sonuç, henüz kesinleşmedi (`PENDING`) ya da tanınmadı (`null`). */
export type ReturnOutcome = PaymentEvent | 'PENDING' | null;

export interface PaymentProvider {
  readonly key: string;
  /** Gerçek para çekilmiyorsa true. Arayüz bunu açıkça gösterir. */
  readonly testMode: boolean;
  /** Ödeme alınabilir mi? `false` ise ödeme düğmeleri kapalı gösterilir. */
  readonly enabled: boolean;
  startCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
  /** Kayıtlı ödeme yönteminden çekim (yenileme, şube artırma). */
  chargeSaved(paymentMethodRef: string, req: ChargeRequest): Promise<ChargeResult>;
  /**
   * Sağlayıcı bildirimini doğrular. Doğrulanamazsa null; doğru ama bizi
   * ilgilendirmiyorsa `IGNORED` (sağlayıcı tekrar göndermesin diye 200 döner).
   */
  parseEvent(headers: Record<string, string | string[] | undefined>, body: unknown): Promise<PaymentEvent | 'IGNORED' | null>;
  /** Sağlayıcının ödeme sayfasından dönüşte gönderdiği sonucu doğrular. */
  completeReturn?(body: unknown): Promise<ReturnOutcome>;
  /** Yeni bir tahsilat başlatmadan bekleyen ödeme sayfasının kesin sonucunu sorgular. */
  retrieveCheckout?(token: string): Promise<ReturnOutcome>;
  /**
   * Kayıtlı karttan çekimin kesin sonucunu, yeni çekim başlatmadan sorar.
   * Sağlayıcı kesin bir sonuç veremiyorsa `UNKNOWN` döner; kayıt beklemede kalır.
   */
  lookupCharge?(req: ChargeLookup): Promise<ChargeResult | 'UNKNOWN'>;
  /** Kart doğrulaması için çekilen tutarı iade eder. */
  cancelCharge?(providerRef: string, req: { accountId: string; reference: string; ip?: string }): Promise<boolean>;
  /** Kayıtlı kartı sağlayıcıdan siler. */
  deletePaymentMethod?(paymentMethodRef: string): Promise<boolean>;
  /** Kart değiştirirken çekilip iade edilen doğrulama tutarı (kuruş). */
  readonly cardCheckKurus?: number;
}

export class PaymentsDisabledError extends Error {
  constructor() {
    super(tmsg('Ödeme altyapısı henüz bağlanmadı.'));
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

  async parseEvent(): Promise<PaymentEvent | null> {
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
  readonly cancels: string[] = [];
  readonly deletedMethods: string[] = [];
  /** Sonuç sorgusunun yanıtı, ödeme kimliğine göre (testler doldurur); yoksa `UNKNOWN`. */
  readonly lookups = new Map<string, ChargeResult | 'UNKNOWN'>();
  readonly cardCheckKurus = 100;
  /** Kaydedilen test kartının görünen adı (testler değiştirir). */
  cardLabel = 'Test kartı •••• 4242';
  /** Kaydedilen test kartının son kullanma anı (testler değiştirir). */
  cardExpiresAt: Date | null = cardExpiryEnd(12, 2030);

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
      ...(newMethod ? this.newMethod() : {}),
    };
  }

  private newMethod() {
    return {
      paymentMethodRef: `fake_pm_${randomUUID()}`,
      paymentMethodLabel: this.cardLabel,
      ...(this.cardExpiresAt ? { paymentMethodExpiresAt: this.cardExpiresAt } : {}),
    };
  }

  /**
   * Bildirim gövdesi: `{ accountId, providerRef, ok, reason? }`, başlıkta
   * `x-fake-signature: <PAYMENT_FAKE_WEBHOOK_SECRET>`. Sır tanımlı değilse
   * bildirim kabul edilmez.
   */
  async parseEvent(headers: Record<string, string | string[] | undefined>, body: unknown): Promise<PaymentEvent | null> {
    if (!this.webhookSecret) return null;
    const sig = headers['x-fake-signature'];
    if (typeof sig !== 'string' || !safeEqual(sig, this.webhookSecret)) return null;
    if (!body || typeof body !== 'object') return null;
    const b = body as Record<string, unknown>;
    if (typeof b.accountId !== 'string' || typeof b.providerRef !== 'string' || typeof b.ok !== 'boolean') return null;
    const result: ChargeResult = b.ok
      ? { ok: true, providerRef: b.providerRef, ...this.newMethod() }
      : { ok: false, providerRef: b.providerRef, reason: typeof b.reason === 'string' ? b.reason.slice(0, 200) : 'Ödeme alınamadı.' };
    return { accountId: b.accountId, providerRef: b.providerRef, result };
  }

  /**
   * Ödeme sayfasından dönüş (test). Gövde bildirimle aynıdır; sır başlık
   * yerine gövdedeki `signature` alanında gelir. `pending: true` sonucu
   * henüz belli olmayan ödemeyi taklit eder.
   */
  async completeReturn(body: unknown): Promise<ReturnOutcome> {
    if (!body || typeof body !== 'object') return null;
    const b = body as Record<string, unknown>;
    if (b.pending === true && typeof b.signature === 'string' && this.webhookSecret && safeEqual(b.signature, this.webhookSecret)) {
      return 'PENDING';
    }
    return this.parseEvent({ 'x-fake-signature': typeof b.signature === 'string' ? b.signature : undefined }, body);
  }

  async lookupCharge(req: ChargeLookup): Promise<ChargeResult | 'UNKNOWN'> {
    return this.lookups.get(req.reference) ?? 'UNKNOWN';
  }

  async cancelCharge(providerRef: string): Promise<boolean> {
    this.cancels.push(providerRef);
    return true;
  }

  async deletePaymentMethod(paymentMethodRef: string): Promise<boolean> {
    this.deletedMethods.push(paymentMethodRef);
    return true;
  }
}

/** Kartın son kullanma ayının son anı (Türkiye saatiyle ayın son günü 23:59:59). */
export function cardExpiryEnd(month: number, year: number): Date {
  // Ayın son günü 23:59:59 (UTC+3) = ertesi ayın ilk günü 00:00 (UTC+3) - 1 sn.
  return new Date(Date.UTC(year, month, 1, -3, 0, -1));
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function paymentProviderFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const production = env.NODE_ENV === 'production';
  const iyzicoKeys = !!(env.IYZICO_API_KEY && env.IYZICO_SECRET_KEY);
  const driver = env.PAYMENT_DRIVER || (iyzicoKeys ? 'iyzico' : production ? 'none' : 'fake');
  switch (driver) {
    case 'iyzico': {
      const config = iyzicoConfigFromEnv(env);
      if (production && config.environment === 'sandbox' && env.IYZICO_ALLOW_SANDBOX !== '1') {
        throw new Error(
          'Üretimde iyzico test ortamı (IYZICO_ENV=sandbox) gerçek para çekmeden abonelik açar. Canlı anahtarlarla IYZICO_ENV=production verin; yalnızca deneme sunucusunda IYZICO_ALLOW_SANDBOX=1 ile açılabilir.',
        );
      }
      return new IyzicoPaymentProvider(config);
    }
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
      throw new Error(`Bilinmeyen PAYMENT_DRIVER: ${driver} (iyzico, fake ya da none olmalı).`);
  }
}
