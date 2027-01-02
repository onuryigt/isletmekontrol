// Bu seçici yalnız isteğe bağlı bir ekran ipucu içindir. Soruyu yanıtlamaz,
// gönderimi kesmez, sohbet geçmişine veya sunucuya yazmaz.
export function helpTopic(words: string) {
  if (/^(bu (ekran|sayfa)da|burada) (ne yapabilirim|ne yapacagim|neler yapabilirim)$/.test(words)
    || /^bu (ekran|sayfa) (nasil (calisir|kullanilir)|ne ise yarar)$/.test(words)) return 'here';

  const how = /\b(nasil|nerede|nereden|nerde|nerden|nereye|hangi ekranda)\b/.test(words);
  const why = /\b(neden|niye|nicin)\b/.test(words);
  if ((!how && !why) || /\b(ne kadar|kac|kim|ciro|karim|toplam|kalan)\b/.test(words)) return null;

  const matches: string[] = [];
  if (how && /\bmenu\w*\b/.test(words) && /\b(aktar|yukle|ice al)\w*/.test(words)
    && !/\b(disa|qr|yazdir)\w*/.test(words)) matches.push('pos-kurulum-ve-test');
  if (/\b(yazici|baski|yazdirma)\w*/.test(words)
    && /\b(basm|basilma|cikm|bekl|kuyru|hata|yazdiram|yazdirm(?!a\b))\w*/.test(words)) matches.push('g-yazdirma-kuyrugu');
  if (/\b(istasyon|mutfag|mutfak|bara\b|bar\b)\w*/.test(words)
    && /\b(yonlendir|gid|git|dus|istasyon)\w*/.test(words)) matches.push('pos-mutfak-istasyonlari');
  if (/\b(stok|stog)\w*/.test(words) && /\b(dus|azal|eksil)\w*/.test(words)) matches.push('stok-satis-dusumu');
  if (how && /\brecete\w*/.test(words) && !matches.includes('stok-satis-dusumu')) matches.push('stok-receteler');
  if (how && /\b(sayim|sayar|sayacag)\w*/.test(words) && /\b(stok|stog|envanter|depo)\w*/.test(words)
    && !/\b(kasa|gun sonu)\b/.test(words)) matches.push('stok-sayim');
  return matches.length === 1 ? matches[0] : null;
}
