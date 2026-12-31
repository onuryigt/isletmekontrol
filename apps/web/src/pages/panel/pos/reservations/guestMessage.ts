/**
 * Rezervasyonun durumuna göre misafire yazılacak hazır ileti. Program
 * göndermez: personelin WhatsApp'ında yazışma açılır, personel bakıp gönderir.
 */
import { t } from '../../../../i18n';
import { fmtLongDay } from '../../../../lib/format';
import type { Reservation } from '../../../../lib/reservations';

/** Şube adı işletmenin adını zaten taşıyorsa ad iki kez yazılmaz. */
export function shopName({ name, businessName }: { name: string; businessName?: string }): string {
  if (!businessName || name.toLocaleLowerCase('tr').includes(businessName.toLocaleLowerCase('tr'))) return name;
  return `${businessName} ${name}`;
}

/** Yazılacak bir şey yoksa `null`: karar bekleyen istek, geçmiş ya da gelmeyen misafir. */
export function guestMessage(r: Reservation, shop: string, now: number): { label: string; text: string } | null {
  const hello = t('Merhaba {ad},', { ad: r.name });
  const when = { yer: shop, gun: fmtLongDay(`${r.day}T12:00:00`), saat: r.time, n: r.partySize };
  const ahead = Date.parse(r.endsAt) > now;
  // Bekleme listesinden gelip masası verilen misafire de masanın hazır olduğu yazılır, rezervasyon onayı değil.
  if (r.status === 'WAITING' || (r.queued && r.status === 'CONFIRMED' && ahead && Date.parse(r.startsAt) <= now)) return { label: t('Masa hazır, WhatsApp’tan yaz'), text: `${hello}\n${t('{yer}: masanız hazır, sizi bekliyoruz.', { yer: shop })}` };
  if (r.status === 'CONFIRMED' && ahead) {
    return {
      label: t('Onayı WhatsApp’tan yaz'),
      text: [hello, t('{yer} rezervasyonunuz onaylandı: {gun} saat {saat}, {n} kişi.', when), r.guestUrl && t('Durumunu görmek ya da iptal etmek için: {adres}', { adres: r.guestUrl })].filter(Boolean).join('\n'),
    };
  }
  if (r.status === 'REJECTED' && ahead) return { label: t('Reddi WhatsApp’tan yaz'), text: `${hello}\n${t('{yer} için {gun} saat {saat} isteğinize maalesef yer ayıramadık.', when)}` };
  if (r.reviewUrl) return { label: t('Yorumu WhatsApp’tan iste'), text: `${hello}\n${t('{yer} ziyaretiniz için teşekkürler. Puanınızı ve yorumunuzu buradan yazabilirsiniz: {adres}', { yer: shop, adres: r.reviewUrl })}` };
  return null;
}

/** Sıraya yazılan misafire sıra sayfası; önündekileri ve masasının hazır olduğunu oradan görür. */
export function queueMessage(r: Reservation, shop: string): string | null {
  if (r.status !== 'WAITING' || !r.guestUrl) return null;
  return `${t('Merhaba {ad},', { ad: r.name })}\n${t('{yer}: sıraya yazıldınız. Sıranızı ve masanızın hazır olduğunu buradan görürsünüz: {adres}', { yer: shop, adres: r.guestUrl })}`;
}
