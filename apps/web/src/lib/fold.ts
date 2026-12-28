/**
 * Arama için metni sadeleştirir: "Giriş-çıkış" ve "giris cikis" aynı aranır.
 * Bütün yazı sistemlerindeki harf ve rakamlar korunur (Kiril, Arap, …).
 * Aksan ve birleşik işaretler atılır (é → e, ё → е, Arapça hareke ve
 * hemze/medde işaretleri); Arapça uzatma çizgisi (tatweel) silinir.
 */
export function fold(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c] ?? c)
    .normalize('NFD')
    .replace(/[\p{M}\u0640]/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
