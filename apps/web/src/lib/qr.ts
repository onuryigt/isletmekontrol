import { tx } from '../i18n';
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

/** API hata kodlarının personele gösterilecek kısa karşılıkları (sunucu metni yoksa). */
export const QR_ERROR_TEXT: Record<string, string> = {
  QR_INVALID: tx('Bu QR bir giriş-çıkış kodu değil.'),
  QR_EXPIRED: tx('QR\'ın süresi dolmuş. Kiosktaki güncel QR\'ı okutun.'),
  QR_OTHER_ACCOUNT: tx('Bu QR başka bir işletmeye ait.'),
  QR_OTHER_BRANCH: tx('Bu QR çalıştığınız şubelerden birine ait değil.'),
  QR_KIOSK_REVOKED: tx('Bu kiosk kaldırılmış. Yöneticinize haber verin.'),
  QR_DUPLICATE: tx('Az önce okuttunuz; kaydınız alındı.'),
};

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };

/**
 * Kameradan gelen görüntüde QR arar. Tarayıcının kendi okuyucusu (BarcodeDetector)
 * varsa onu, yoksa jsQR'ı kullanır (yalnızca gerektiğinde yüklenir).
 */
export async function makeQrReader(): Promise<(video: HTMLVideoElement, canvas: HTMLCanvasElement) => Promise<string | null>> {
  const BD = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (BD) {
    try {
      const detector = new BD({ formats: ['qr_code'] });
      return async (video) => {
        const found = await detector.detect(video);
        return found[0]?.rawValue ?? null;
      };
    } catch {
      /* desteklenmeyen biçim: jsQR'a düş */
    }
  }
  const { default: jsQR } = await import('jsqr');
  return async (video, canvas) => {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}
