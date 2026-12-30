/**
 * Kasanın kendi ürettiği cümleler (kesinti, çakışma, kuyruk). Kayda ve denetim izine Türkçe
 * yazılırlar; ekranda terminalin dilinde gösterilirler. Eski sürümde saklanmış kayıtlar da
 * aynı kalıpla tanınır. Tanınmayan metin (sunucunun iletisi, ürün adı) olduğu gibi kalır.
 * Sıra önemlidir: özel kalıp genel kalıptan önce gelir.
 */
export const POS_PHRASES: Record<string, string> = {
  // Kuyruktaki işlemin adı
  'işlem': 'operation',
  'ürün ekleme': 'add item',
  'barkod {kod} ekleme': 'add barcode {kod}',
  '{urun} ekleme': 'add {urun}',
  'mutfağa gönderme (kasadan basıldı)': 'send to kitchen (printed at the till)',
  'adet {n}': 'quantity {n}',
  'kalem seçimi': 'item options',
  'kalem notu': 'item note',
  'kalem çıkarma': 'remove item',
  'ikram': 'complimentary',
  'ikram {tutar}': 'complimentary {tutar}',
  'kalem iptali': 'void item',
  'kalem iptali {tutar}': 'void item {tutar}',
  'zayi': 'waste',
  'zayi {tutar}': 'waste {tutar}',
  'indirim': 'discount',
  'indirim {tutar}': 'discount {tutar}',
  'müşteri': 'customer',
  'kişi sayısı / müşteri adı': 'guests / customer name',
  'hesap isteği': 'bill request',
  'masa durumu': 'table status',
  'garson değişikliği': 'waiter change',
  'adisyon notu': 'ticket note',
  'boş adisyonu kapatma': 'close empty ticket',
  'kart ödemesi (sonra eşle) {tutar}': 'card payment (match later) {tutar}',
  'nakit ödeme {tutar} (alınan {alinan})': 'cash payment {tutar} (received {alinan})',
  'nakit ödeme {tutar}': 'cash payment {tutar}',
  '{masa} masasını açma': 'open table {masa}',
  'adisyon açma': 'open ticket',
  '{masa} · yeni adisyon': '{masa} · new ticket',
  'yeni adisyon': 'new ticket',
  'Adisyon': 'Ticket',
  // Çakışmanın nedeni
  'Ödeme sonucu belirsiz. Tekrar para almayın veya iade yapmayın.': 'Payment result unknown. Do not collect again or refund.',
  'İşlem kapatılmış. Yeniden tahsil etmeyin. Kasa farkını kontrol edin.': 'This payment attempt was closed. Do not collect again. Check the cash difference.',
  'Bu ödeme adisyona işlenmiş. Tekrar ödeme almayın veya iade yapmayın.': 'This payment is already on the ticket. Do not collect again or refund.',
  'Kasa farkı için daha önce karar verilmiş. Tekrar ödeme almayın veya iade yapmayın.': 'The cash difference was already decided. Do not collect again or refund.',
  'Bir sorun oluştu.': 'Something went wrong.',
  'Sunucuya ulaşılamadı.': 'The server could not be reached.',
  'Adisyonu Başka bir personel ({cihaz} cihazında) düzenliyor.': 'Another staff member is editing the ticket on {cihaz}.',
  'Adisyonu Başka bir personel düzenliyor.': 'Another staff member is editing the ticket.',
  'Adisyonu {kim} ({cihaz} cihazında) düzenliyor.': '{kim} is editing the ticket on {cihaz}.',
  'Adisyonu {kim} düzenliyor.': '{kim} is editing the ticket.',
  'Adisyon başka cihazda kapandı ya da iptal edildi.': 'The ticket was closed or voided on another device.',
  'Masa başka cihazda açıldı.': 'The table was opened on another device.',
  'Masa başka cihazda açıldı (#{n}).': 'The table was opened on another device (#{n}).',
  'İş günü kapandı (gün sonu alındı): kuyruktaki işlem bu adisyona yazılamaz.': 'The business day is closed: the queued operation cannot be added to this ticket.',
  'Adisyon notu başka kasada değişti.': 'The ticket note was changed on another till.',
  'Kalem başka cihazda silindi ya da taşındı.': 'The item was deleted or moved on another device.',
  'Kalem notu başka kasada değişti.': 'The item note was changed on another till.',
  'Kalem başka cihazda kayda geçti.': 'The item was saved on another device.',
  'Kalem başka cihazda değişti.': 'The item was changed on another device.',
  'Adisyon sunucuda bulunamadı.': 'The ticket was not found on the server.',
  'Sunucu şu an bu işlemi kabul etmiyor.': 'The server is not accepting this operation right now.',
  'Sunucu bu işlemi kabul etmedi.': 'The server rejected this operation.',
  'Adisyon başka cihazlarda art arda değişti. Alınan ödemeyi yeniden tahsil etmeyin.': 'The ticket kept changing on other devices. Do not collect the received payment again.',
  'Adisyon başka cihazlarda art arda değişiyor; işlem uygulanamadı.': 'The ticket keeps changing on other devices; the operation could not be applied.',
  'Bu işlemin kalemi artık kuyrukta değil (ekleme vazgeçildi).': 'The item of this operation is no longer in the queue (adding it was cancelled).',
  'Kasa farkı onaylandı. Kaydı tekrar gönderirken müşteriye ikinci kez para vermeyin.': 'Cash difference approved. Do not pay the customer a second time when sending the record again.',
  // Ödeme çakışması
  'Ödeme işlenemedi: Alınan tutar adisyonun kalanından fazla.': 'Payment not applied: the amount received is more than the balance due.',
  'Ödeme işlenemedi: sunucuda kalan {kalan}, bu cihazda {beklenen} görünüyordu.': 'Payment not applied: {kalan} is due on the server, this device showed {beklenen}.',
  'Ödeme işlenemedi: adisyonu başka bir personel düzenliyor.': 'Payment not applied: another staff member is editing the ticket.',
  'Ödeme işlenemedi: adisyonu {kim} düzenliyor.': 'Payment not applied: {kim} is editing the ticket.',
  'Kasanın süresi doldu. Gün sonunu tamamlayıp yeni kasa açın. Müşteriden tekrar para almayın.': 'The till session expired. Complete the day end and open a new till. Do not collect from the customer again.',
  'Ödeme işlenemedi: şubede kasa başlatılmamış. Kasayı başlatın (⋮ › Kasa ve vardiya), sonra "Yeniden dene"ye dokunun.': 'Payment not applied: no till is open at this branch. Open the till (⋮ › Till and shift), then try again.',
  'Ödeme işlenemedi: bu iş günü kapandı (gün sonu alındı). Alınan nakit kasa farkı olarak yazılır.': 'Payment not applied: this business day is closed. The cash received is recorded as a cash difference.',
  'Ödeme işlenemedi: adisyonda bekleyen marş var. Marşı gönderin ya da atlayın, sonra yeniden deneyin.': 'Payment not applied: a course is waiting. Fire or skip it, then try again.',
  'Sunucu şu an ödemeyi kabul etmiyor.': 'The server is not accepting payments right now.',
  'Ödeme işlenemedi: adisyon bu arada başka cihazda kapandı ya da iptal edildi.': 'Payment not applied: the ticket was closed or voided on another device.',
  'Ödeme işlenemedi: adisyon sunucuda bulunamadı.': 'Payment not applied: the ticket was not found on the server.',
  'Ödeme işlenemedi: adisyonun kalanı bu arada başka cihazda ödendi.': 'Payment not applied: the balance was paid on another device.',
  'Ödeme işlenemedi: sunucu kabul etmedi.': 'Payment not applied: the server rejected it.',
  'Ödeme işlenemedi: {neden}': 'Payment not applied: {neden}',
};

type Tr = (tr: string, en: string, vars?: Record<string, string | number>) => string;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let patterns: { tr: string; en: string; names: string[]; re: RegExp }[] | undefined;
const templates = () => (patterns ??= Object.entries(POS_PHRASES).filter(([tr]) => tr.includes('{')).map(([tr, en]) => ({
  tr, en, names: [...tr.matchAll(/\{(\w+)\}/g)].map(m => m[1]),
  re: new RegExp(`^${tr.split(/\{\w+\}/).map(escape).join('(.+?)')}$`, 'su'),
})));

/** Bilinen cümleyi terminalin dilinde verir; bilinmeyeni değiştirmez. */
export function posPhrase(text: string, t: Tr): string {
  if (Object.hasOwn(POS_PHRASES, text)) return t(text, POS_PHRASES[text]);
  for (const p of templates()) {
    const m = p.re.exec(text);
    if (m) return t(p.tr, p.en, Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]])));
  }
  return text;
}
