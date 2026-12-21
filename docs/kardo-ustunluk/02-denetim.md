# Bağımsız denetim (ikinci göz)

Amaç: ilk tur ekiplerinin "bizde zaten var / biz daha iyiyiz" hükümlerini ve kapattıklarını bağımsız olarak sınamak; Kardo'nun hâlâ önde olduğu her şeyi tek listede toplamak. Hedef cümlesi "bizim sistemimiz Kardo'dan her konuda daha iyi"; bu cümleyi kurmamıza engel olan her maddeyi bul.

## Kurallar

- Kod yazma, dal açma, commit atma YOK. Yalnız oku ve tek bir rapor dosyası yaz.
- Kardo'ya tarayıcıyla girme. Kaynağın şu belgeler:
  - Kardo haritası: `/Users/onuryigt/Projects/isletmekontrol-wt/ustun/docs/kardo-ustunluk/00-rea-harita.md` (sayfalar, sekmeler, süzgeçler, sütunlar, form alanları, ayarlar, öne çıkan yetenekler).
  - Ekip raporları ve inceleme notları: aynı klasördeki `<alan>.md` ve `<alan>-*.md` dosyaları.
  - Eski kıyas belgeleri (yardımcı): `/Users/onuryigt/Projects/isletmekontrol-wt/kiyas/docs/pos-kardo-kiyas-raporu.md`.
- Bizim taraf: `/Users/onuryigt/Projects/isletmekontrol-wt/ustun` çalışma kopyasındaki kod (`apps/api`, `apps/web`). Yalnız oku; bu kopyada dosya değiştirme (rapor dosyan dışında), komut çalıştırırken ağır derleme ya da test koşturma.
- Bir hükme ekip raporuna bakarak inanma: "bizde var" denilen her şeyi kodda dosya ve satırla doğrula. Bulamadığını "doğrulanamadı" diye yaz.
- Haritadaki her sayfa, her form alanı, her süzgeç, her dışa aktarma seçeneği, her ayar için sor: bizde karşılığı var mı, en az onun kadar iyi mi? Ekiplerin hiç bakmadığı sayfaları özellikle ara (harita ile raporları karşılaştır).
- Dış hesap, satın alma ya da gerçek cihaz gerektiren maddeleri ayrı başlıkta topla ("kodla kapanmaz"); bunları eksik sayma ama gizleme de.
- Kişisel ya da ticari veri yazma. Yapay zekâ ya da araç adı yazma.

## Çıktı

Tek dosya: `/Users/onuryigt/Projects/isletmekontrol-wt/ustun/docs/kardo-ustunluk/denetim-<kısa ad>.md` (commit atma; yönetici alır).

Biçim:

1. **Kardo hâlâ önde (kodla kapanır)**: tablo: Kardo sayfası | Kardo'da olan | Bizde durum (dosya:satır ya da "yok") | Önerilen iş (bir iki cümle) | Büyüklük (küçük / orta / büyük). En önemliden başla.
2. **Kodla kapanmaz**: dış hesap, cihaz, içerik (video) gerektirenler; nedeniyle.
3. **Ekip hükmü doğrulandı**: alan başına bir iki satır; hangi dosyaya bakarak doğruladın.
4. **Ekip hükmü yanlış ya da abartılı**: varsa, kanıtıyla.
5. **Hiç bakılmamış Kardo sayfaları**: haritada olup hiçbir raporda geçmeyenler.

Son mesajın kısa olsun: dosya yolu, madde sayıları, en önemli beş açık.
