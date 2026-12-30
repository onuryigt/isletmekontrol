# Sunucu testlerinin düzeni

| Ne zaman | Ne koşar |
|---|---|
| Birleştirmeden önce (PR) | Tür denetimi, birim testleri, geçiş denetimi, değişiklikle ilgili veritabanı ve ekran denemeleri, sabit para ve fiş denemeleri. Kurulum ve mobil denemeleri yalnız kendi dosyaları değişince |
| `test/pos`'a birleşince | Bütün denemeler. Yayın işareti yalnız bu koşu yeşilse konur |
| Haftada bir | Bütün veritabanı denemeleri, altı ay sonraki ay dönümünün saatinde (`scripts/saat-taramasi.sh`) |

Kırık bir deneme atlanmaz, kapatılmaz. Seçim yalnız birleştirme öncesini kısaltır: roofpos.com'a çıkan her sürüm bütün denemelerden geçer.

## Gün dönümü

Veritabanı denemeleri "bugün"ü dosyanın başında hesaplar. İstanbul'da 23.56 ile 00.05 arasında başlayacak dosya `test/gece-yarisi.js` ile gün dönene kadar bekler (en çok 9 dakika); deneme atlanmaz. 28 ve 30 Aralık 2026 gecelerinde doğru kod bu yüzden kırmızı görünmüştü. Dört dakikadan uzun süren `demo-seed-yeniden` yine de ikiye bölünebilir. Gün, hafta ve ay dönümünün kendisini `saat-taramasi.sh` dener.

## Test sırası

`test/pos` dalına arka arkaya birleştirme yapıldığında GitHub çalışan denemeyi bitirir.
Aynı sıraya yeni bir sürüm gelirse yalnız bekleme aşamasındaki önceki sürümün yerini alır.
Sıradaki sürüm yine bütün denemelerden geçer. Yayın işareti için ayrıca dalın son sürümü
olması gerekir. Elle yeniden başlatılan denemeler, `main` ve yayın dalları bu sıraya girmez.
Normal PR denemeleri kendi PR numaralarına göre ayrı ayrı sıralanır.

## Betikler (`apps/api/scripts`)

- `ci-secim.cjs`: GitHub'da hangi işlerin kaç makinede koşacağını yazar; taban okunamazsa her şey koşar.
- `ilgili-testler.cjs`: değişen dosya listesinden denemeleri seçer. Göç, yetki, ortak katman, modül tanımı, test yardımcısı, bağımlılık ya da silinen dosya varsa seçim yapmaz, hepsi koşar.
- `para-fis-testleri.txt`: her birleştirmeden önce koşan sabit liste. Ödeme, iade, kasa, gün sonu, fiş ve belgeye yeni deneme yazan buraya da ekler.
- `db-paralel.cjs`: denemeleri aynı makinede birkaç işleme dağıtır; her işlemin kendi PostgreSQL'i vardır. Dağılım ölçülen süreye göredir (`test/sureler.json`).
- `etki-haritasi.cjs`: hangi denemenin hangi kaynak dosyayı çalıştırdığını ölçümden çıkarır (`test/etki.json`).

## Haritayı yenilemek

Yeni denemeler ve yeni dosyalar haritasız da çalışır: deneme kendisi değiştiğinde, dosya ise onu içe aktaranlar üzerinden seçilir. Yine de ayda bir ya da büyük bir taşımadan sonra yenilenir:

```sh
mkdir /tmp/etki
ETKI_KLASORU=/tmp/etki TEST_ADMIN_URLS="…" node scripts/db-paralel.cjs 1/1
node scripts/etki-haritasi.cjs /tmp/etki
```

Tam koşuda kırılan ama birleştirme öncesinde seçilmemiş bir deneme görülürse nedeni haritadadır: harita yenilenir, para ve fişle ilgiliyse deneme sabit listeye de girer.
