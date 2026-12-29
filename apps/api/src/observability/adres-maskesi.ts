/**
 * Adres satırında taşınan gizli değerler (tek kullanımlık bağlantı, ekran
 * anahtarı) günlüğe, hata takibine ve denetim kaydına yazılmaz.
 *
 * Yol parçasında anahtar taşıyan yeni bir uç buraya eklenir; unutulursa
 * adres-maskesi.spec.ts kırmızı olur.
 */
export const MASK = '[gizli]';

/** Bu ön ekten sonraki yol parçası gizlidir. İlk grup API uçları, ikincisi aynı anahtarı taşıyan sayfalar. */
export const SECRET_PREFIXES = [
  '/downloads/file/',
  '/public/mutabakat/',
  '/public/itiraz/',
  '/me/staff-points/purchases/',
  '/public/rezervasyon/istek/',
  '/pos/board/',

  '/mutabakat/',
  '/itiraz/',
  '/m/puanim/onay/',
  '/rezervasyon/istek/',
  '/numarator/',
] as const;

const PREFIX_RE = new RegExp(`(${SECRET_PREFIXES.join('|')})[^/?#\\s"'<>)]+`, 'gi');
// Üsttekilerin dışında kalan, yanlış ön ekle ya da eski sürümle gelen anahtar: rastgele görünen uzun yol parçası.
const RANDOM_RE = /(\/)(?=[\w.-]*[a-z])(?=[\w.-]*[A-Z])(?=[\w.-]*\d)[\w.-]{24,}(?=$|[/?#\s"'<>)])/g;
const HEX_RE = /(\/)[0-9a-f]{32,}(?=$|[/?#\s"'<>)])/gi;
/** Sorguda ya da `#` sonrasında adıyla gelen gizli değerler. */
const PARAM_RE = /([?&#](?:[\w-]*(?:token|secret|password|parola|sifre|signature)|sms|key|k|code|sig|state|anahtar|kod|api[_-]?key)=)[^&#\s"'<>)]+/gi;
/** `#` sonrası doğrudan anahtar (davet, parola yenileme, e-posta doğrulama, sipariş takibi, giriş-çıkış kodu): bölüm adından uzun olan her değer. */
const FRAGMENT_RE = /(\/[\w-]*#)[\w.~%-]{16,}/g;

/** Metindeki adreslerin gizli parçalarını maskeler; adresin geri kalanı okunur kalır. */
export function maskUrls(text: string): string {
  if (!text.includes('/') && !text.includes('=')) return text;
  return text
    .replace(PREFIX_RE, `$1${MASK}`)
    .replace(FRAGMENT_RE, `$1${MASK}`)
    .replace(PARAM_RE, `$1${MASK}`)
    .replace(RANDOM_RE, `$1${MASK}`)
    .replace(HEX_RE, `$1${MASK}`);
}

/** Günlüğe yazılacak yol: sorgu dizesi ve `#` sonrası atılır, yol içindeki anahtar maskelenir. */
export function loggedPath(url: string | undefined): string {
  return maskUrls((url ?? '/').split('?')[0].split('#')[0] || '/');
}
