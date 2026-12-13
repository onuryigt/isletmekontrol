/**
 * POS-5: kart terminali sağlayıcı katmanı (docs/pos-5.md).
 *
 * Gerçek banka POS'u / ÖKC-POS entegrasyonu bu arayüzün arkasındadır.
 * `CARD_TERMINAL_DRIVER`:
 *   - fake: sahte terminal (geliştirme ve testler). Sonuçlar bir kuyruktan
 *     sırayla gelir (`FakeCardTerminal.queue(...)`): APPROVED, DECLINED,
 *     TIMEOUT (yanıt gelmedi: ödeme bekleyende kalır), CANCELLED. Kuyruk
 *     boşsa APPROVED. Üretimde (`NODE_ENV=production`) reddedilir.
 *   - none: terminal yok. Terminale gönderen yöntem, yöntemin "entegrasyon
 *     olmadan kapatılabilir" bayrağı açıksa elle onayla kapanır; değilse 409.
 * Varsayılan: geliştirme/test `fake`, üretim `none` (PAYMENT_DRIVER kuralı gibi).
 *
 * Banka QR (Kardo "Halkbank QR") aynı arayüzün `qr` kanalıdır: istek QR
 * içeriği döner, sonuç `status` yoklamasıyla gelir; 60 sn'de yanıt yoksa
 * ödeme başarısız sayılır (`QR_TIMEOUT_MS`, Kardo kod/B-odeme.md §1.9).
 */

export type TerminalOutcome = 'APPROVED' | 'DECLINED' | 'TIMEOUT' | 'CANCELLED' | 'PENDING';

export interface ChargeRequest {
  /** Ödeme kaydının kimliği: terminal isteğinin tekil anahtarı (aynı ödeme iki kez çekilmez). */
  paymentId: string;
  /** Kuruş: adisyona sayılan tutar + bahşiş. */
  amount: number;
  tip: number;
  /** CARD, MEAL_CARD_APP, MOBILE, BANK_QR. */
  channel: string;
  provider?: string | null;
  /** Şube/terminal künyesi (gerçek sürücüde cihaz seçimi). */
  terminalId?: string | null;
}

export interface TerminalResult {
  outcome: TerminalOutcome;
  /** Banka/terminal işlem kimliği (iptal ve iadede kullanılır). */
  txId?: string | null;
  bankName?: string | null;
  authCode?: string | null;
  referenceNo?: string | null;
  /** Yalnız son dört hane. */
  cardLast4?: string | null;
  /** QR kanalında gösterilecek içerik. */
  qrPayload?: string | null;
  failureCode?: string | null;
  message?: string | null;
}

export interface CardTerminal {
  readonly driver: 'fake' | 'none';
  /** Terminal sürücüsü var mı (none: yok). */
  readonly available: boolean;
  charge(req: ChargeRequest): Promise<TerminalResult>;
  /** Bekleyen işlemin durumu (Kontrol et / QR yoklaması). */
  status(paymentId: string): Promise<TerminalResult>;
  /** Bekleyen işlemi iptal et (cihazda). */
  cancel(paymentId: string): Promise<TerminalResult>;
  /** Başarılı işlemi cihazda iptal et (ödeme silme: aynı gün). */
  void(paymentId: string, txId: string | null): Promise<TerminalResult>;
  /** Başarılı işlemi iade et (kısmi olabilir). */
  refund(paymentId: string, txId: string | null, amount: number): Promise<TerminalResult>;
}

/** Bekleyen kart ödemesinde "Kontrol et" ve "Kapat" düğmelerinin açıldığı süreler (Kardo kod/B §1.9: 10 sn, 90 sn). */
export const PENDING_CHECK_AFTER_MS = 10_000;
export const PENDING_CLOSE_AFTER_MS = 90_000;
/** Banka QR: yanıt gelmezse 60 sn'de başarısız (Kardo kod/B §1.9). */
export const QR_TIMEOUT_MS = 60_000;

/** Nest sağlayıcı anahtarı. */
export const CARD_TERMINAL = Symbol('CARD_TERMINAL');
