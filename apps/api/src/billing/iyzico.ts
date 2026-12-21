/**
 * iyzico ödeme sağlayıcısı (docs/asama-16.md).
 *
 * Akış:
 *  - İlk ödeme ve kart değiştirme iyzico'nun kendi ödeme sayfasında
 *    (Checkout Form) yapılır. Kart bilgisi bize hiç gelmez. iyzico sonucu
 *    tarayıcıyla `callbackUrl` adresimize `token` olarak gönderir; sonucu
 *    bu token ile iyzico'dan imzalı istekle sorarız (bildirimin kendisine
 *    güvenilmez).
 *  - iyzico kartı kendi tarafında saklarsa (Kart Saklama özelliği) sonuçta
 *    `cardUserKey` ve `cardToken` gelir; yenileme ve şube artırma bu ikisiyle
 *    3D'siz çekimle (`/payment/auth`) yapılır.
 *  - Bildirim (webhook) yalnızca tetikleyicidir: `X-IYZ-SIGNATURE-V3`
 *    geldiyse doğrulanır, sonra sonuç yine iyzico'dan sorulur.
 *
 * İstek imzası (IYZWSv2): HMAC-SHA256(secretKey, rastgeleAnahtar + yol + gövde),
 * onaltılık; `apiKey:..&randomKey:..&signature:..` base64. Gövde bir kez
 * metne çevrilir; imzalanan ve gönderilen metin aynıdır.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type {
  Buyer,
  ChargeLookup,
  ChargeRequest,
  ChargeResult,
  CheckoutRequest,
  CheckoutResult,
  PaymentEvent,
  PaymentProvider,
  ReturnOutcome,
} from './payment-provider';

export const IYZICO_BASE_URLS = {
  sandbox: 'https://sandbox-api.iyzipay.com',
  production: 'https://api.iyzipay.com',
} as const;

export type IyzicoEnvironment = keyof typeof IYZICO_BASE_URLS;

export interface IyzicoConfig {
  apiKey: string;
  secretKey: string;
  environment: IyzicoEnvironment;
  /** Kart değiştirirken çekilip hemen iade edilen doğrulama tutarı (kuruş). */
  cardCheckKurus?: number;
  /** İstek zaman aşımı (ms). */
  timeoutMs?: number;
  /**
   * Alıcının IP adresi bilinmeyen işlemlerde (zamanlanmış yenileme)
   * gönderilen adres: sunucunun kendi adresi. iyzico bu alanı zorunlu tutar.
   */
  serverIp?: string;
  /** Testte sahte `fetch`. */
  fetchFn?: typeof fetch;
}

type Json = Record<string, unknown>;

const PREFIX = 'iyz';
/** Ödeme tutarlarını iyzico biçimine çevirir: 118800 → "1188.0", 105 → "1.05". */
export function formatIyzicoPrice(kurus: number): string {
  if (!Number.isInteger(kurus) || kurus < 0) throw new Error(`Geçersiz tutar: ${kurus}`);
  const lira = Math.trunc(kurus / 100);
  const frac = String(kurus % 100).padStart(2, '0').replace(/0+$/, '');
  return `${lira}.${frac || '0'}`;
}

/** iyzico'nun yanıt imzası için fiyat biçimi: sondaki sıfırlar atılır ("10.50" → "10.5", "10.0" → "10"). */
export function signaturePrice(v: unknown): string {
  const s = String(v ?? '');
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/** iyzico'dan gelen tutarı kuruşa çevirir (ör. 1188.5 → 118850). */
export function toKurus(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

function hmacHex(secret: string, data: string) {
  return createHmac('sha256', secret).update(data, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** `Authorization` başlığı (IYZWSv2). */
export function iyzicoAuthorization(apiKey: string, secretKey: string, path: string, body: string, randomKey: string) {
  const signature = hmacHex(secretKey, randomKey + path + body);
  const auth = `apiKey:${apiKey}&randomKey:${randomKey}&signature:${signature}`;
  return `IYZWSv2 ${Buffer.from(auth, 'utf8').toString('base64')}`;
}

/** Yanıt imzası: alanlar ":" ile birleşir, HMAC-SHA256, onaltılık. */
export function responseSignature(secretKey: string, fields: unknown[]) {
  return hmacHex(secretKey, fields.map((f) => (f === undefined || f === null ? '' : String(f))).join(':'));
}

/**
 * Yanıtta imza varsa doğrular. iyzico imzayı başarılı yanıtlarda gönderir;
 * yoksa (ör. hata yanıtı) `true` döner, çünkü yanıt zaten kendi imzalı
 * isteğimize TLS üzerinden geldi.
 */
export function checkResponseSignature(secretKey: string, res: Json, fields: unknown[]): boolean {
  const sig = res.signature;
  if (typeof sig !== 'string' || !sig) return true;
  return safeEqualHex(sig, responseSignature(secretKey, fields));
}

/** Webhook imzası (X-IYZ-SIGNATURE-V3). Ödeme sayfası (HPP) ve doğrudan ödeme biçimleri. */
export function webhookSignature(secretKey: string, body: Json): string | null {
  const s = (k: string) => (body[k] === undefined || body[k] === null ? '' : String(body[k]));
  if (typeof body.token === 'string' && body.token) {
    return hmacHex(secretKey, secretKey + s('iyziEventType') + s('iyziPaymentId') + s('token') + s('paymentConversationId') + s('status'));
  }
  if (body.paymentId !== undefined) {
    return hmacHex(secretKey, secretKey + s('iyziEventType') + s('paymentId') + s('paymentConversationId') + s('status'));
  }
  return null;
}

/** Bizim ödeme anahtarımız iyzico'ya `conversationId` olarak `hesap:ödeme` biçiminde gider. */
export function conversationId(accountId: string, reference: string) {
  return `${accountId}:${reference}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseConversationId(v: unknown): { accountId: string; reference: string } | null {
  if (typeof v !== 'string') return null;
  const [accountId, reference, ...rest] = v.split(':');
  if (rest.length || !UUID.test(accountId ?? '') || !UUID.test(reference ?? '')) return null;
  return { accountId, reference };
}

/** Kayıtlı kart anahtarı: `iyz:<cardUserKey>:<cardToken>`. */
export function encodeCardRef(cardUserKey: string, cardToken: string) {
  return `${PREFIX}:${cardUserKey}:${cardToken}`;
}

export function decodeCardRef(ref: string | null | undefined): { cardUserKey: string; cardToken: string } | null {
  if (!ref) return null;
  const parts = ref.split(':');
  if (parts.length !== 3 || parts[0] !== PREFIX || !parts[1] || !parts[2]) return null;
  return { cardUserKey: parts[1], cardToken: parts[2] };
}

const CARD_NAMES: Record<string, string> = {
  VISA: 'Visa',
  MASTER_CARD: 'Mastercard',
  AMERICAN_EXPRESS: 'Amex',
  TROY: 'Troy',
};

function cardLabel(res: Json): string | undefined {
  const last4 = typeof res.lastFourDigits === 'string' ? res.lastFourDigits : undefined;
  if (!last4) return undefined;
  const assoc = typeof res.cardAssociation === 'string' ? CARD_NAMES[res.cardAssociation] ?? res.cardAssociation : 'Kart';
  return `${assoc} •••• ${last4}`;
}

function failureReason(res: Json, fallback = 'Ödeme alınamadı.') {
  const msg = typeof res.errorMessage === 'string' && res.errorMessage.trim() ? res.errorMessage.trim() : fallback;
  return msg.slice(0, 200);
}

/** Türkiye cep numarası: +905321234567. Tanınmazsa olduğu gibi (iyzico doğrular). */
export function gsmNumber(phone: string | null | undefined): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  if (/^5\d{9}$/.test(digits)) return `+90${digits}`;
  if (/^05\d{9}$/.test(digits)) return `+9${digits}`;
  if (/^905\d{9}$/.test(digits)) return `+${digits}`;
  if (/^00905\d{9}$/.test(digits)) return `+${digits.slice(2)}`;
  return phone.trim() || undefined;
}

/** iyzico ad ve soyadı ayrı ister. Tek kelimelik adlarda ikisi aynı olur. */
export function splitName(full: string): { name: string; surname: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { name: words[0] ?? '-', surname: words[0] ?? '-' };
  return { name: words.slice(0, -1).join(' '), surname: words[words.length - 1] };
}

export class IyzicoError extends Error {
  constructor(
    message: string,
    /** İstek iyzico'ya ulaşmadı ya da yanıt gelmedi: sonuç bilinmiyor. */
    readonly unknownOutcome = false,
  ) {
    super(message);
    this.name = 'IyzicoError';
  }
}

export class IyzicoPaymentProvider implements PaymentProvider {
  readonly key = 'iyzico';
  readonly enabled = true;
  readonly testMode: boolean;
  readonly cardCheckKurus: number;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly serverIp: string;

  constructor(private readonly config: IyzicoConfig) {
    if (!config.apiKey || !config.secretKey) throw new Error('iyzico için IYZICO_API_KEY ve IYZICO_SECRET_KEY gerekli.');
    this.baseUrl = IYZICO_BASE_URLS[config.environment];
    if (!this.baseUrl) throw new Error(`Bilinmeyen IYZICO_ENV: ${config.environment} (sandbox ya da production olmalı).`);
    this.testMode = config.environment === 'sandbox';
    this.cardCheckKurus = config.cardCheckKurus ?? 100;
    this.fetchFn = config.fetchFn ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.serverIp = config.serverIp ?? '127.0.0.1';
  }

  /** İmzalı istek. Ağ hatası ya da zaman aşımında `unknownOutcome` hatası atar. */
  async call(method: 'POST' | 'DELETE', path: string, body: Json): Promise<Json> {
    const text = JSON.stringify(body);
    const randomKey = `${Date.now()}${randomBytes(8).toString('hex')}`;
    let res: Response;
    try {
      res = await this.fetchFn(this.baseUrl + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-iyzi-rnd': randomKey,
          Authorization: iyzicoAuthorization(this.config.apiKey, this.config.secretKey, path, text, randomKey),
        },
        body: text,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new IyzicoError(`iyzico'ya ulaşılamadı: ${(e as Error).message}`, true);
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      // 5xx ve okunamayan yanıtta işlemin yapılıp yapılmadığı bilinmez.
      throw new IyzicoError(`iyzico yanıtı okunamadı (HTTP ${res.status}).`, res.status >= 500);
    }
    if (!json || typeof json !== 'object') throw new IyzicoError(`iyzico yanıtı beklenmedik (HTTP ${res.status}).`, res.status >= 500);
    return json as Json;
  }

  private buyer(accountId: string, b: Buyer, ip?: string) {
    const { name, surname } = splitName(b.name);
    return {
      id: accountId,
      name,
      surname,
      identityNumber: b.taxId,
      email: b.email,
      gsmNumber: gsmNumber(b.phone),
      registrationAddress: b.address,
      city: b.city,
      country: 'Turkey',
      ip: ip || this.serverIp,
    };
  }

  private basket(req: ChargeRequest) {
    const price = formatIyzicoPrice(req.totalKurus);
    return {
      locale: 'tr',
      conversationId: conversationId(req.accountId, req.reference),
      price,
      paidPrice: price,
      currency: req.currency,
      basketId: req.reference,
      paymentGroup: 'SUBSCRIPTION',
      billingAddress: { contactName: req.buyer.name, city: req.buyer.city, country: 'Turkey', address: req.buyer.address },
      basketItems: [
        { id: req.reference, name: req.description.slice(0, 200), category1: 'Yazılım aboneliği', itemType: 'VIRTUAL', price },
      ],
    };
  }

  async startCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
    const card = decodeCardRef(req.paymentMethodRef);
    const body: Json = {
      ...this.basket(req),
      buyer: this.buyer(req.accountId, req.buyer, req.buyerIp),
      callbackUrl: req.callbackUrl,
      enabledInstallments: req.installments?.length ? req.installments : [1],
      ...(card ? { cardUserKey: card.cardUserKey } : {}),
    };
    const res = await this.call('POST', '/payment/iyzipos/checkoutform/initialize/auth/ecom', body);
    if (res.status !== 'success' || typeof res.token !== 'string') {
      return { kind: 'completed', result: { ok: false, providerRef: `error:${req.reference}`, reason: failureReason(res, 'Ödeme sayfası açılamadı.') } };
    }
    if (!checkResponseSignature(this.config.secretKey, res, [res.conversationId, res.token])) {
      throw new IyzicoError('iyzico yanıt imzası doğrulanamadı.');
    }
    const url = typeof res.paymentPageUrl === 'string' ? res.paymentPageUrl : null;
    if (!url || !url.startsWith('https://')) throw new IyzicoError('iyzico ödeme sayfası adresi gelmedi.');
    return { kind: 'redirect', url, providerRef: res.token };
  }

  async chargeSaved(paymentMethodRef: string, req: ChargeRequest): Promise<ChargeResult> {
    const card = decodeCardRef(paymentMethodRef);
    if (!card) return { ok: false, providerRef: `error:${req.reference}`, reason: 'Kayıtlı kart bulunamadı.' };
    const body: Json = {
      ...this.basket(req),
      installment: 1,
      paymentChannel: 'WEB',
      paymentCard: { cardUserKey: card.cardUserKey, cardToken: card.cardToken },
      buyer: this.buyer(req.accountId, req.buyer),
    };
    let res: Json;
    try {
      res = await this.call('POST', '/payment/auth', body);
    } catch (e) {
      // Yanıt gelmediyse çekim yapılmış olabilir: iyzico'ya bizim anahtarımızla sorulur.
      if (e instanceof IyzicoError && e.unknownOutcome) return this.lookupAfterTimeout(req, e);
      throw e;
    }
    return this.chargeResult(res, req);
  }

  /**
   * Çekim yanıtı. `/payment/auth` yanıtının imzası belgedeki alanlarla
   * doğrulanır; `/payment/detail` sorgusu (imza alanları belgelenmemiş)
   * kendi imzalı isteğimizin yanıtı olduğu için imzasız kabul edilir.
   */
  private chargeResult(res: Json, req: ChargeLookup, verify = true): ChargeResult {
    const ref = typeof res.paymentId === 'string' || typeof res.paymentId === 'number' ? String(res.paymentId) : `error:${req.reference}`;
    if (res.status === 'failure' || res.paymentStatus === 'FAILURE') return { ok: false, providerRef: ref, reason: failureReason(res) };
    if (res.status !== 'success' || (res.paymentStatus !== undefined && res.paymentStatus !== 'SUCCESS') ||
        (!verify && res.paymentStatus !== 'SUCCESS') || res.currency !== req.currency || !res.paymentId)
      throw new IyzicoError('iyzico çekim sonucu doğrulanamadı.', true);
    const fields = [res.paymentId, res.currency, res.basketId, res.conversationId, signaturePrice(res.paidPrice), signaturePrice(res.price)];
    if (verify && !checkResponseSignature(this.config.secretKey, res, fields)) throw new IyzicoError('iyzico yanıt imzası doğrulanamadı.');
    if (res.conversationId !== conversationId(req.accountId, req.reference) || toKurus(res.paidPrice) !== req.totalKurus) {
      throw new IyzicoError('iyzico yanıtı bu ödemeye ait değil ya da tutar farklı.');
    }
    return { ok: true, providerRef: ref };
  }

  /** Sonucu bilinmeyen çekim: `/payment/detail` ile bizim anahtarımızdan sorulur. */
  private async lookupAfterTimeout(req: ChargeRequest, original: IyzicoError): Promise<ChargeResult> {
    let res: Json;
    try {
      res = await this.call('POST', '/payment/detail', {
        locale: 'tr',
        conversationId: conversationId(req.accountId, req.reference),
        paymentConversationId: conversationId(req.accountId, req.reference),
      });
    } catch {
      throw original;
    }
    // A failed lookup after a timeout cannot establish that no charge occurred.
    if (res.status !== 'success') throw original;
    return this.chargeResult(res, req, false);
  }

  /**
   * Beklemede kalan çekimin sonucu. Yalnızca iyzico ödemeyi bulup durumunu
   * bildirirse kesin sonuç döner; sorgu yapılamadıysa ya da yanıt bu ödemeyle
   * eşleşmiyorsa sonuç bilinmiyor sayılır.
   */
  async lookupCharge(req: ChargeLookup): Promise<ChargeResult | 'UNKNOWN'> {
    try {
      const res = await this.call('POST', '/payment/detail', {
        locale: 'tr',
        conversationId: conversationId(req.accountId, req.reference),
        paymentConversationId: conversationId(req.accountId, req.reference),
      });
      if (res.status !== 'success') return 'UNKNOWN';
      return this.chargeResult(res, req, false);
    } catch {
      return 'UNKNOWN';
    }
  }

  /** Ödeme sayfasının sonucu: iyzico'ya token ile sorulur. */
  async retrieveCheckout(token: string): Promise<PaymentEvent | 'PENDING' | null> {
    const res = await this.call('POST', '/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: 'tr', token });
    // `status: failure` sorgunun kendisinin yapılamadığını söyler (ödemenin
    // sonucu `paymentStatus` alanındadır): sonuç bilinmiyor, kayıt beklemede kalır.
    if (res.status !== 'success') throw new IyzicoError(`iyzico ödeme sonucu sorulamadı: ${failureReason(res, 'bilinmeyen hata')}`, true);
    const conv = parseConversationId(res.conversationId);
    if (!conv) return null;
    if (res.token !== undefined && res.token !== token) return null;
    if (
      !checkResponseSignature(this.config.secretKey, res, [
        res.paymentStatus,
        res.paymentId,
        res.currency,
        res.basketId,
        res.conversationId,
        signaturePrice(res.paidPrice),
        signaturePrice(res.price),
        res.token,
      ])
    ) {
      throw new IyzicoError('iyzico yanıt imzası doğrulanamadı.');
    }
    if (res.basketId !== undefined && res.basketId !== conv.reference) return null;
    const paymentId = res.paymentId !== undefined && res.paymentId !== null ? String(res.paymentId) : token;
    if (res.paymentStatus !== 'SUCCESS') {
      // An unfamiliar intermediate status must not release a checkout for another charge.
      if (res.paymentStatus !== 'FAILURE') return 'PENDING';
      return { ...conv, providerRef: token, result: { ok: false, providerRef: paymentId, reason: failureReason(res) } };
    }
    // fraudStatus: 1 onaylı, 0 incelemede, -1 reddedildi.
    if (res.fraudStatus === 0 || res.fraudStatus === '0') return 'PENDING';
    if (res.fraudStatus === -1 || res.fraudStatus === '-1') {
      return { ...conv, providerRef: token, result: { ok: false, providerRef: paymentId, reason: 'Ödeme güvenlik incelemesinden geçmedi.' } };
    }
    const amountKurus = toKurus(res.paidPrice);
    if (res.currency !== 'TRY' || amountKurus === undefined || !Number.isSafeInteger(amountKurus) || amountKurus <= 0) return 'PENDING';
    const cardUserKey = typeof res.cardUserKey === 'string' ? res.cardUserKey : undefined;
    const cardToken = typeof res.cardToken === 'string' ? res.cardToken : undefined;
    const saved = cardUserKey && cardToken;
    return {
      ...conv,
      providerRef: token,
      amountKurus,
      result: {
        ok: true,
        providerRef: paymentId,
        ...(saved ? { paymentMethodRef: encodeCardRef(cardUserKey, cardToken), paymentMethodLabel: cardLabel(res) } : {}),
      },
    };
  }

  /** Ödeme sayfasından dönüş: gövdede `token` gelir. */
  async completeReturn(body: unknown): Promise<ReturnOutcome> {
    const token = body && typeof body === 'object' ? (body as Json).token : undefined;
    if (typeof token !== 'string' || !/^[\w-]{8,200}$/.test(token)) return null;
    return this.retrieveCheckout(token);
  }

  /**
   * Bildirim. İmza başlığı geldiyse doğrulanır; yanlışsa reddedilir. Sonuç
   * bildirimden değil, iyzico'ya sorularak alınır. Kayıtlı karttan çekimlerin
   * (doğrudan ödeme) sonucu zaten eşzamanlı alındığı için o bildirimler
   * yalnızca karşılaştırılır.
   */
  async parseEvent(headers: Record<string, string | string[] | undefined>, body: unknown): Promise<PaymentEvent | 'IGNORED' | null> {
    if (!body || typeof body !== 'object') return null;
    const b = body as Json;
    const sig = headers['x-iyz-signature-v3'];
    const expected = webhookSignature(this.config.secretKey, b);
    if (sig !== undefined) {
      if (typeof sig !== 'string' || !expected || !safeEqualHex(sig.toLowerCase(), expected)) return null;
    }
    if (typeof b.token === 'string' && b.token) {
      const ev = await this.retrieveCheckout(b.token);
      return ev === 'PENDING' ? 'IGNORED' : ev;
    }
    if (b.paymentId !== undefined || b.paymentConversationId !== undefined) {
      const conv = parseConversationId(b.paymentConversationId);
      if (!conv) return 'IGNORED';
      const res = await this.call('POST', '/payment/detail', {
        locale: 'tr',
        conversationId: conversationId(conv.accountId, conv.reference),
        paymentConversationId: conversationId(conv.accountId, conv.reference),
      });
      if (res.status !== 'success') return 'IGNORED';
      const ok = res.paymentStatus === undefined || res.paymentStatus === 'SUCCESS';
      const paymentId = String(res.paymentId ?? '');
      return {
        ...conv,
        providerRef: paymentId,
        amountKurus: toKurus(res.paidPrice),
        result: ok ? { ok: true, providerRef: paymentId } : { ok: false, providerRef: paymentId, reason: failureReason(res) },
      };
    }
    // Abonelik ürünü bildirimleri kullanılmıyor.
    return 'IGNORED';
  }

  /** Kart doğrulama tutarını iade eder (aynı gün iptal). */
  async cancelCharge(providerRef: string, req: { accountId: string; reference: string; ip?: string }): Promise<boolean> {
    const res = await this.call('POST', '/payment/cancel', {
      locale: 'tr',
      conversationId: conversationId(req.accountId, req.reference),
      paymentId: providerRef,
      ip: req.ip || this.serverIp,
      reason: 'other',
      description: 'Kart doğrulama tutarı iadesi',
    });
    return res.status === 'success';
  }

  /** Kayıtlı kartı iyzico'dan siler (hesap kapatılınca). */
  async deletePaymentMethod(paymentMethodRef: string): Promise<boolean> {
    const card = decodeCardRef(paymentMethodRef);
    if (!card) return false;
    const res = await this.call('DELETE', '/cardstorage/card', { locale: 'tr', cardUserKey: card.cardUserKey, cardToken: card.cardToken });
    return res.status === 'success';
  }
}

export function iyzicoConfigFromEnv(env: NodeJS.ProcessEnv): IyzicoConfig {
  const environment = (env.IYZICO_ENV ?? 'sandbox') as IyzicoEnvironment;
  if (!(environment in IYZICO_BASE_URLS)) throw new Error(`Bilinmeyen IYZICO_ENV: ${environment} (sandbox ya da production olmalı).`);
  const check = env.IYZICO_CARD_CHECK_KURUS ? Number(env.IYZICO_CARD_CHECK_KURUS) : 100;
  if (!Number.isInteger(check) || check < 100 || check > 1000) {
    throw new Error('IYZICO_CARD_CHECK_KURUS 100 ile 1000 arasında tam sayı olmalı (kuruş).');
  }
  return {
    apiKey: env.IYZICO_API_KEY ?? '',
    secretKey: env.IYZICO_SECRET_KEY ?? '',
    environment,
    cardCheckKurus: check,
    timeoutMs: env.IYZICO_TIMEOUT_MS ? Number(env.IYZICO_TIMEOUT_MS) : undefined,
    serverIp: env.IYZICO_SERVER_IP || undefined,
  };
}
