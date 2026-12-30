/**
 * Kişinin kendi WhatsApp'ında hazır metinle yazışma açan bağlantı. Sistem ileti
 * göndermez: "gönder"e kişi basar.
 */

/** Bundan uzun adresi bazı telefonlar ve tarayıcılar keser; metin o zaman bağlantıya konmaz. */
const MAX_LINK = 6000;

/**
 * Kayıtlı telefonu WhatsApp'ın istediği ülke kodlu rakamlara çevirir. Ülke kodu
 * yazılmamış 10 haneli numara Türkiye sayılır; çözülemeyen numarada null döner.
 */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) {
    // Ülke kodu yazılmış: olduğu gibi kalır.
  } else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (/^0[1-9]\d{9}$/.test(digits)) digits = `90${digits.slice(1)}`;
  else if (/^[1-9]\d{9}$/.test(digits)) digits = `90${digits}`;
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

/** Numara yoksa WhatsApp kişiyi seçtirir. `textIncluded` false ise metni kişi yapıştırır. */
export function whatsappLink(phone: string | null | undefined, text: string): { href: string; number: string | null; textIncluded: boolean } {
  const number = whatsappNumber(phone);
  const base = `https://wa.me/${number ?? ''}`;
  const full = `${base}?text=${encodeURIComponent(text)}`;
  return full.length <= MAX_LINK ? { href: full, number, textIncluded: true } : { href: number ? base : 'https://web.whatsapp.com/', number, textIncluded: false };
}
