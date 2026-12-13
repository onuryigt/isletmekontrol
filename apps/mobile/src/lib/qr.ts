/**
 * Kiosk QR'ı: içerik `https://<alan>/m/qr#K1.<cihaz>.<adım>.<imza>` biçimindedir.
 * Jeton API'deki `extractQrToken` ile aynı kurallarla çıkarılır; doğrulama sunucuda.
 */
export function extractQrToken(text: string): string | null {
  const raw = (text ?? '').trim();
  if (!raw || raw.length > 500) return null;
  const candidates = [raw];
  const hash = raw.indexOf('#');
  if (hash >= 0) candidates.push(raw.slice(hash + 1));
  const k = /[?&]k=([^&#]+)/.exec(raw);
  if (k) {
    try {
      candidates.push(decodeURIComponent(k[1]));
    } catch {
      /* bozuk kodlama: yok say */
    }
  }
  for (const c of candidates) {
    // K1: giriş-çıkış kodu, M1: mola kodu (41. aşama).
    if ((c.startsWith('K1.') || c.startsWith('M1.')) && c.split('.').length === 4) return c;
  }
  return null;
}

export const QR_NOT_ATTENDANCE = 'Bu QR bir giriş-çıkış kodu değil. Şubedeki kiosk ekranındaki QR\'ı okutun.';
