'use strict';
/* Kaynaktaki iki yollu cümleler. Ayara göre yalnız biri yayımlanır:
     <!--fiyatli-->A<!--fiyatsiz-->B<!--/fiyat-->   site.cjs içindeki fiyatGoster
     <!--kayitli-->A<!--kayitsiz-->B<!--/kayit-->   yeni hesap açma açık mı (acik/ ve kapali/ klasörleri)
     <!--metinli-->A<!--metinsiz-->B<!--/metin-->   koşullar ve KVKK metni yayımda mı, yoksa yerinde ara metin mi var
   Değişikleri iç içe yazılabilir, aynısı kendi içine yazılmaz. */
module.exports = (h, { fiyat, kayit, metin }) => {
  for (const [ad, evet] of [['fiyat', fiyat], ['kayit', kayit], ['metin', metin]]) h = h.replace(new RegExp(`<!--${ad}li-->([\\s\\S]*?)<!--${ad}siz-->([\\s\\S]*?)<!--/${ad}-->`, 'g'), (_, a, b) => evet ? a : b);
  const artik = h.match(/<!--\/?(?:fiyat|kayit|metin)(?:li|siz)?-->/); if (artik) throw Error(`Eşi olmayan seçim: ${artik[0]} … ${h.slice(artik.index, artik.index + 80)}`);
  return h;
};
