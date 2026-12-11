/**
 * Telefon doğrulama kancası. Kayıtta ve yeni hesap açarken telefon buradan
 * geçer. Şimdilik gerçek doğrulama yok (`none`): SMS gönderecek bir sağlayıcı
 * (ör. Netgsm, İleti Merkezi, Twilio) bağlanınca bu arayüzü uygulayan bir
 * sürücü eklenir; kod gönderme ucu ve kayıt formundaki kod alanı da o zaman
 * açılır. Doğrulama olmadan deneme sınırı, numarasını değiştirmeyen tekrar
 * kayıtları durdurur; başka numara yazanı durduramaz.
 */
export interface PhoneVerifier {
  /** Doğrulama gerçekten yapılıyor mu? */
  readonly enabled: boolean;
  /** Doğrulanmamışsa hata fırlatır. */
  assertVerified(phone: string, code?: string): Promise<void>;
}

export const PHONE_VERIFIER = Symbol('PHONE_VERIFIER');

export class NoPhoneVerifier implements PhoneVerifier {
  readonly enabled = false;
  async assertVerified(): Promise<void> {}
}

export function phoneVerifierFromEnv(driver = process.env.PHONE_VERIFY_DRIVER ?? 'none'): PhoneVerifier {
  switch (driver) {
    case 'none':
      return new NoPhoneVerifier();
    default:
      throw new Error(`Bilinmeyen PHONE_VERIFY_DRIVER: ${driver}. Şimdilik yalnızca "none" var.`);
  }
}
