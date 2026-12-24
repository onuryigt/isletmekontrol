/**
 * Uygulamadan ödeme sağlayıcısı. Gerçek tahsilat bir ödeme kuruluşu hesabı
 * ister (kodla kapanmaz); deneme sağlayıcısı yalnız geliştirme ve test ortamında açıktır.
 * Sahte sağlayıcı her tahsilatı kabul eder; tutarın kuruşu 13 ise reddeder
 * (başarısız ödeme ekranını sınamak için).
 */
import { ConflictException } from '@nestjs/common';
import { tmsg } from '../i18n/msg';

export const MOBILE_PAY_PROVIDER = Symbol('MOBILE_PAY_PROVIDER');

export type ChargeState = { state: 'PAID'; reference: string } | { state: 'FAILED'; error?: string } | { state: 'PENDING' } | { state: 'NONE' };

/**
 * `ok: false` kesin rettir: para hareket etmedi. Hata fırlatılması belirsizliktir: istek ulaşmış olabilir.
 * Belirsiz tahsilat yeniden istenmez, `find` ile sorulur; belirsiz iade aynı `key` ile yeniden istenir.
 */
export interface MobilePayProvider {
  readonly driver: string;
  /** `reference`: ödeme kaydının kimliği; sağlayıcıya istek kimliği (idempotency key) olarak gider. */
  charge(input: { amount: number; reference: string }): Promise<{ ok: boolean; reference?: string; error?: string }>;
  /** Tahsilatın sağlayıcıdaki sonucu; `reference` tahsilattakiyle aynıdır. `PENDING`: sürüyor; `NONE`: bu istek kuruluşa hiç ulaşmamış. */
  find(input: { reference: string }): Promise<ChargeState>;
  /** `reference`: sağlayıcının tahsilat numarası; `key`: istek kimliği, aynı `key` parayı ikinci kez vermez. */
  refund(input: { amount: number; reference: string; key?: string }): Promise<{ ok: boolean; error?: string }>;
}

/** Bu sürede yanıt vermeyen kuruluşun sonucu belirsizdir (sonra sorulur): asılı kalan bir bağlantı saati ve isteği durdurmaz. */
export const ANSWER_MS = 60_000;
export function answered<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Ödeme kuruluşu yanıt vermedi.')), ANSWER_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export class FakeMobilePayProvider implements MobilePayProvider {
  readonly driver = 'FAKE';
  async charge(input: { amount: number; reference: string }) {
    if (input.amount % 100 === 13) return { ok: false, error: tmsg('Deneme sağlayıcısı ödemeyi reddetti.') };
    return { ok: true, reference: 'fake_' + input.reference };
  }
  /** Deneme sağlayıcısının belleği yoktur: yarıda kalan deneme ödemesi alınmamış sayılır. */
  async find(): Promise<ChargeState> {
    return { state: 'NONE' };
  }
  async refund() {
    return { ok: true };
  }
}

/** Deneme ödemesi üretim kasasına veya başka bir sağlayıcıya taşınamaz. */
export const MOBILE_PAYMENT_UNAVAILABLE = 'Uygulama üzerinden ödeme şu anda kullanılamıyor. Lütfen kasada ödeyin.';

function disabled(): never {
  throw new ConflictException({ statusCode: 409, code: 'MOBILE_PAYMENT_DISABLED', message: MOBILE_PAYMENT_UNAVAILABLE });
}

export function requireMobilePay(pay: MobilePayProvider, provider = pay.driver) {
  if (pay.driver === 'NONE' || provider !== pay.driver) disabled();
}

export const APP_METHOD_PROVIDER = 'UYGULAMA';

function demoAllowed(env: NodeJS.ProcessEnv) {
  return env.NODE_ENV === 'test' || env.NODE_ENV === 'development';
}

/** Eski deneme kayıtları gerçek kasaya yöntem olarak sunulmaz. Diğer mobil terminaller etkilenmez. */
export function paymentMethodAvailable(method: { kind: string; provider: string | null; terminalType: string }) {
  return method.kind !== 'MOBILE' || method.provider !== APP_METHOD_PROVIDER || method.terminalType !== 'NONE' || demoAllowed(process.env);
}

export function mobilePayFromEnv(env: NodeJS.ProcessEnv = process.env): MobilePayProvider {
  if (demoAllowed(env)) return new FakeMobilePayProvider();
  return { driver: 'NONE', charge: async () => disabled(), find: async () => disabled(), refund: async () => disabled() };
}
