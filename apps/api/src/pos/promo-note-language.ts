/**
 * Kampanya notlarının dili.
 *
 * Motor (`promotions.ts`; ekranda kesintide koşan kopyası aynıdır) notu Türkçe
 * yazar ve not adisyona öyle kaydedilir: rapor, kullanım sayacı ve eski
 * kayıtlar tek biçimdir. Burada yalnız yanıta giden kopya istek diline
 * çevrilir. Tanınmayan metin (eski sürümün notu) olduğu gibi döner.
 */
import { compileText, translateText, type CompiledText } from '../i18n/dictionary';
import { currentLanguage, type Lang } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import type { PromoNote } from './promotions';

/** Sipariş türü ve koşul notları parçalıdır; aşağıda ayrıca ele alınır. */
const ORDER_TYPES = tmsg('Bu sipariş türünde geçerli değil (yalnız {turler}).');
const ORDER_TYPE_NAMES = [tmsg('masa'), tmsg('gel-al'), tmsg('paket servis')];
const CONDITION = tmsg('"{title}" için en az {n} birincil ve {m} ikincil ürün gerekir');

/** Motorun yazdığı bütün notlar (eksiksizliği `promo-note-language.spec.ts` denetler). */
export const PROMO_NOTES = [
  tmsg('Promosyon kapalı (pasif ya da arşivde).'),
  tmsg('Bu şubede geçerli değil.'),
  ORDER_TYPES,
  tmsg('Adisyonda kapsamdaki ürün yok.'),
  tmsg('Bağlantı yokken uygulanmaz: kullanım hakkı doğrulanamıyor.'),
  tmsg('Kupon kodunun süresi doldu; başka adisyonda kullanıldı ya da iptal edildi.'),
  tmsg('Kullanım sınırı doldu ({used}/{limit}).'),
  tmsg('Müşteri (sadakat) tanımlı adisyonda geçerli.'),
  tmsg('Bu müşteri türünde geçerli değil.'),
  tmsg('Bu müşteriye tanımlı değil.'),
  tmsg('Müşteri başına sınırlı: adisyona müşteri ekleyin.'),
  tmsg('Bu müşteri hakkını kullandı ({used}/{limit}).'),
  tmsg('Bu müşteri son {days} günde hakkını kullandı ({used}/{limit}).'),
  tmsg('Sepet {min} ve üstünde geçerli (şu an {total}).'),
  tmsg('Tetikleyen üründen en az {n} adet gerekir.'),
  tmsg('Geçerli saat ya da gün dışında.'),
  tmsg('Birleştirilemez: adisyonda daha öncelikli bir promosyon uygulandı.'),
  tmsg('Uygulanacak tutar yok (kalemler indirimli ya da ikram).'),
  tmsg('Adisyona {amount} indirim.'),
  tmsg('İndirim uygulanacak ürün adisyonda yok.'),
  tmsg('Kalemlerin sipariş saati geçerli saat ya da gün dışında.'),
  tmsg('Kalemlerde elle indirim ya da ikram var.'),
  tmsg('Birleştirilemez: kalemlere daha öncelikli bir promosyon uygulandı.'),
  CONDITION,
  tmsg('Koşul sağlanmadı.'),
  tmsg('{buy} al {pay} öde için en az {buy} adet gerekir.'),
  tmsg('Ücretsiz ürün için en az 1 adet gerekir.'),
  tmsg('{n} kalemde {amount} indirim.'),
  tmsg('Uygulanacak tutar yok.'),
  // Panelin deneme sepetindeki kupon iletileri.
  tmsg('Kupon kodu bulunamadı.'),
  tmsg('Kupon şu an kapalı.'),
  tmsg('Kuponun süresi bitti.'),
  tmsg('Kupon henüz başlamadı.'),
  tmsg('Kupon bu şubede geçerli değil.'),
  tmsg('Kupon kullanım sınırı doldu ({used}/{limit}).'),
];

let compiled: Map<string, CompiledText> | undefined;
const all = () => (compiled ??= new Map(PROMO_NOTES.map((k) => [k, compileText(k)])));

/** Koşul notu: `"A" için en az …; "B" için en az ….` Parçaların hepsi tanınmazsa `null`. */
function conditions(lang: Exclude<Lang, 'tr'>, text: string): string | null {
  if (!text.startsWith('"') || !text.endsWith('.')) return null;
  const one = all().get(CONDITION)!;
  const out: string[] = [];
  // Kampanya koşulunun adında `; ` olabilir: parça tanınana dek sonrakiyle birleştirilir.
  let part = '';
  for (const p of text.slice(0, -1).split('; ')) {
    part = part ? `${part}; ${p}` : p;
    const done = one.translate(lang, part);
    if (done === null) continue;
    out.push(done);
    part = '';
  }
  return part ? null : `${out.join('; ')}.`;
}

export function translatePromoNote(lang: Lang, text: string): string {
  if (lang === 'tr' || !text) return text;
  const list = conditions(lang, text);
  if (list !== null) return list;
  for (const [key, c] of all()) {
    if (key === CONDITION) continue;
    const done = c.translate(lang, text, key === ORDER_TYPES
      ? (v) => v.split(', ').map((name) => (ORDER_TYPE_NAMES.includes(name) ? translateText(lang, name) : name)).join(', ')
      : undefined);
    if (done !== null) return done;
  }
  return text;
}

/** Yanıttaki metin, şu anki isteğin dilinde. */
export const promoNoteText = (text: string) => translatePromoNote(currentLanguage(), text);

/** Yanıta giden notlar; kaydedilmiş notlar değişmez. */
export function promoNotesView<T extends Pick<PromoNote, 'text'>>(notes: T[]): T[] {
  const lang = currentLanguage();
  return lang === 'tr' ? notes : notes.map((n) => (typeof n?.text === 'string' ? { ...n, text: translatePromoNote(lang, n.text) } : n));
}
