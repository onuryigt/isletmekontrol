/**
 * POS-5: kart terminali sürücüleri (arayüz `card-terminal.ts`).
 *
 * - `FakeCardTerminal`: geliştirme ve testler. Sonuçlar tek bir kuyruktan
 *   sırayla gelir (`queue('DECLINED', 'TIMEOUT', ...)`); kuyruk boşsa her
 *   işlemin olağan sonucu döner: çekim, durum, iptal edilmiş ödemede iade ve
 *   cihaz iptali APPROVED, bekleyeni iptal CANCELLED; banka QR çekimi PENDING
 *   (QR içeriğiyle; sonuç yoklamayla gelir). Aynı ödeme kimliğiyle ikinci
 *   çekim ilk sonucu döner (terminal isteği ödeme kimliğiyle tekil).
 * - `NoneCardTerminal`: terminal yok; çağrılırsa hata (motor `available`
 *   bayrağına bakar, çağırmaz).
 *
 * `CARD_TERMINAL_DRIVER=fake|none`; verilmezse geliştirme/test `fake`,
 * üretim `none`. Üretimde `fake` reddedilir (PAYMENT_DRIVER kuralı gibi:
 * gerçek para çekilmeden ödeme alınmış sayılırdı).
 */
import { randomBytes } from 'node:crypto';

import { QR_TIMEOUT_MS, type CardTerminal, type ChargeRequest, type TerminalOutcome, type TerminalResult } from './card-terminal';

export class FakeCardTerminal implements CardTerminal {
  readonly driver = 'fake' as const;
  readonly available = true;
  private outcomes: TerminalOutcome[] = [];
  private seen = new Map<string, TerminalResult>();
  /** Çağrı günlüğü (testler için). */
  readonly calls: { op: 'charge' | 'status' | 'cancel' | 'void' | 'refund'; paymentId: string; amount?: number; outcome: TerminalOutcome }[] = [];

  /** Sıradaki işlemlerin sonuçları (çekim, durum, iptal, cihaz iptali, iade sırasıyla tüketilir). */
  queue(...outcomes: TerminalOutcome[]) {
    this.outcomes.push(...outcomes);
    return this;
  }

  reset() {
    this.outcomes = [];
    this.seen.clear();
    this.calls.length = 0;
  }

  private next(fallback: TerminalOutcome): TerminalOutcome {
    return this.outcomes.length ? this.outcomes.shift()! : fallback;
  }

  private result(outcome: TerminalOutcome, paymentId: string, extra: Partial<TerminalResult> = {}): TerminalResult {
    if (outcome === 'APPROVED') {
      return { outcome, txId: `fake-${paymentId.slice(0, 8)}-${randomBytes(3).toString('hex')}`, bankName: 'Sahte Banka', authCode: String(100000 + (randomBytes(3).readUIntBE(0, 3) % 900000)), referenceNo: randomBytes(6).toString('hex').toUpperCase(), cardLast4: '4242', ...extra };
    }
    if (outcome === 'DECLINED') return { outcome, failureCode: 'DECLINED', message: 'Kart reddedildi (sahte terminal).', ...extra };
    if (outcome === 'CANCELLED') return { outcome, failureCode: 'CANCELLED', message: 'İşlem terminalde iptal edildi.', ...extra };
    if (outcome === 'TIMEOUT') return { outcome, failureCode: 'TIMEOUT', message: 'Terminal yanıt vermedi; ödeme bekleniyor.', ...extra };
    return { outcome, ...extra };
  }

  async charge(req: ChargeRequest): Promise<TerminalResult> {
    const prior = this.seen.get(req.paymentId);
    if (prior) return prior;
    const qr = req.channel === 'BANK_QR';
    const outcome = this.next(qr ? 'PENDING' : 'APPROVED');
    const r = this.result(outcome, req.paymentId, qr ? { qrPayload: `FAKEQR:${req.paymentId}:${req.amount + req.tip}` } : {});
    this.seen.set(req.paymentId, r);
    this.calls.push({ op: 'charge', paymentId: req.paymentId, amount: req.amount + req.tip, outcome });
    return r;
  }

  async status(paymentId: string, qrExpiresAt?: Date): Promise<TerminalResult> {
    const prior = this.seen.get(paymentId);
    const expired = qrExpiresAt != null && Date.now() > +qrExpiresAt;
    const expiredResult: TerminalResult = {
      outcome: 'DECLINED', failureCode: 'QR_TIMEOUT',
      message: `QR ödemesi ${QR_TIMEOUT_MS / 1000} sn içinde onaylanmadı.`,
    };
    const r = qrExpiresAt && prior && prior.outcome !== 'PENDING' && prior.outcome !== 'TIMEOUT'
      ? prior
      : expired && !this.outcomes.length ? expiredResult : this.result(this.next('APPROVED'), paymentId);
    if (r.outcome !== 'PENDING' && r.outcome !== 'TIMEOUT') this.seen.set(paymentId, r);
    this.calls.push({ op: 'status', paymentId, outcome: r.outcome });
    return r;
  }

  async cancel(paymentId: string): Promise<TerminalResult> {
    const outcome = this.next('CANCELLED');
    this.calls.push({ op: 'cancel', paymentId, outcome });
    return this.result(outcome, paymentId);
  }

  async void(paymentId: string, _txId?: string | null): Promise<TerminalResult> {
    const outcome = this.next('APPROVED');
    this.calls.push({ op: 'void', paymentId, outcome });
    return this.result(outcome, paymentId);
  }

  async refund(paymentId: string, _txId: string | null, amount: number): Promise<TerminalResult> {
    const outcome = this.next('APPROVED');
    this.calls.push({ op: 'refund', paymentId, amount, outcome });
    return this.result(outcome, paymentId);
  }
}

export class NoneCardTerminal implements CardTerminal {
  readonly driver = 'none' as const;
  readonly available = false;
  private fail(): never {
    throw new Error('Kart terminali tanımlı değil (CARD_TERMINAL_DRIVER=none).');
  }
  async charge(): Promise<TerminalResult> {
    return this.fail();
  }
  async status(): Promise<TerminalResult> {
    return this.fail();
  }
  async cancel(): Promise<TerminalResult> {
    return this.fail();
  }
  async void(): Promise<TerminalResult> {
    return this.fail();
  }
  async refund(): Promise<TerminalResult> {
    return this.fail();
  }
}

export function cardTerminalFromEnv(env: NodeJS.ProcessEnv = process.env): CardTerminal {
  const production = env.NODE_ENV === 'production';
  const driver = env.CARD_TERMINAL_DRIVER || (production ? 'none' : 'fake');
  switch (driver) {
    case 'fake':
      if (production) throw new Error('CARD_TERMINAL_DRIVER=fake üretimde kullanılamaz (kart çekilmeden ödeme alınmış sayılırdı).');
      return new FakeCardTerminal();
    case 'none':
      return new NoneCardTerminal();
    default:
      throw new Error(`Bilinmeyen CARD_TERMINAL_DRIVER: ${driver} (fake ya da none olmalı).`);
  }
}
