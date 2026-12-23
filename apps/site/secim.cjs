'use strict';
/* Kaynaktaki iki yollu cümleler. Ayara göre yalnız biri yayımlanır:
     <!--fiyatli-->A<!--fiyatsiz-->B<!--/fiyat-->   site.cjs içindeki fiyatGoster
     <!--kayitli-->A<!--kayitsiz-->B<!--/kayit-->   yeni hesap açma açık mı (acik/ ve kapali/ klasörleri)
   İkisi iç içe yazılabilir, aynısı kendi içine yazılmaz. */
module.exports = (h, { fiyat, kayit }) => {
  for (const [ad, evet] of [['fiyat', fiyat], ['kayit', kayit]]) h = h.replace(new RegExp(`<!--${ad}li-->([\\s\\S]*?)<!--${ad}siz-->([\\s\\S]*?)<!--/${ad}-->`, 'g'), (_, a, b) => evet ? a : b);
  const artik = h.match(/<!--\/?(?:fiyat|kayit)(?:li|siz)?-->/); if (artik) throw Error(`Eşi olmayan seçim: ${artik[0]} … ${h.slice(artik.index, artik.index + 80)}`);
  return h;
};
