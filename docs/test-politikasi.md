# Test düzeni

Karar: 23 Aralık 2026, ekran ve sunucu tarafları birlikte. Amaç, testi azaltmadan beklemeyi azaltmak.

Başlangıç ölçümü: bir sürüm 30–33 dakika, yaklaşık 95 makine dakikası; açık taslak 84.

## Şimdi geçerli

1. **Az açık iş.** Açılışa kadar test sırasına yalnız açılış işleri girer. Sonra her tarafın test sırasında en çok 3 işi olur.
2. **Riske göre denetim.**
   - Para, stok, yetki, veri, şema, çevrimdışı: bağımsız denetim ve gerçek sunucuda deneme.
   - Diğer ekran işleri: kod okuması ve ilgili testler.
   - Yazı ve renk: testler ve kısa bakış.
3. **İşi durduran bulgular:** yanlış para ya da veri, veri kaybı, yetki açığı, satışın durması. Diğerleri listeye yazılır.
4. **Birbirine yakın 3–6 küçük iş** tek taslakta test edilir ve birlikte girer.
5. **Yanlış alarm veren test hatadır.** Nedeni bulunup düzeltilir. Kapatılmaz, atlanmaz.
6. **Tam test yeşil olmadan birleştirme yok.** Sonuç, birleştirilecek son sürüme ait olmalıdır.

## Açılıştan sonra kurulacak

7. **İki kademe.** Taslakta tür denetimi, birim testleri ve ilgili testler. İncelemeye hazır olunca tam test. `test/pos` her zaman tam test ve kurulum provasıyla koşar.
8. **Kurulum provası** taslakta yalnız `deploy/`, şema, paket ya da CI dosyası değişince koşar.
9. **Test parçaları süreye göre dengelenir.**
10. **Eski sürüm iptali.** Yalnız aynı taslağın bekleyen eski sürümü iptal edilir. Çalışan teste, son sürüme ve yayın işlemine dokunulmaz.
11. **Haftalık ölçüm:** uçtan uca süre, sıradaki iş, yanlış alarm sayısı. Hedef: hızlı kontrol 10, tam test 20 dakikanın altında.

7–9 ve 11 sunucu tarafında, 10 ekran tarafında. CI değişikliğini iki taraf da inceler.
