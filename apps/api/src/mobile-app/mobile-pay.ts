/**
 * Uygulamadan ödeme sağlayıcısı. Gerçek tahsilat bir ödeme kuruluşu hesabı
 * ister (kodla kapanmaz); burada yalnız arayüz ve sahte sağlayıcı vardır.
 * Sahte sağlayıcı her tahsilatı kabul eder; tutarın kuruşu 13 ise reddeder
 * (başarısız ödeme ekranını sınamak için).
 */
import { randomUUID } from 'node:crypto';
import { tmsg } from '../i18n/msg';

export const MOBILE_PAY_PROVIDER = Symbol('MOBILE_PAY_PROVIDER');

export interface MobilePayProvider {
  readonly driver: string;
  charge(input: { amount: number; reference: string }): Promise<{ ok: boolean; reference?: string; error?: string }>;
  refund(input: { amount: number; reference: string }): Promise<{ ok: boolean; error?: string }>;
}

export class FakeMobilePayProvider implements MobilePayProvider {
  readonly driver = 'FAKE';
  async charge(input: { amount: number }) {
    if (input.amount % 100 === 13) return { ok: false, error: tmsg('Deneme sağlayıcısı ödemeyi reddetti.') };
    return { ok: true, reference: 'fake_' + randomUUID() };
  }
  async refund() {
    return { ok: true };
  }
}
