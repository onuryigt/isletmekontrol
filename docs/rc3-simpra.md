# RC3 · Çevrimdışı çalışma ve eşitleme

RC3, uygulandığı hâlde yanıtı kaybolan kalem düzenlemelerini işlem kimliğiyle doğruluyor. Kasiyer kendi işlemi için çakışma çözmek zorunda kalmıyor. Aynı kaleme başka kasadan gelen değişiklik korunuyor. Bağlantı değiştiğinde eski ağ yoklamasının sonucu yeni durumu bozamıyor.

## Simpra karşılaştırması

| Konu | Simpra WebPOS 5.4.65 | İşletmeKontrol RC3 |
|---|---|---|
| Yerel kayıt | Windows paketinde Dexie ve IndexedDB izleri var. İncelenen iki ana paketin her birinde üç `bulkPut` ve bir `bulkAdd` çağrı noktası kaydedildi. | Komut gönderimden önce IndexedDB'ye yazılır. Kalıcı `maybeSent` işareti ve aynı `clientOpId`, yeniden açılışta belirsiz işlemi belirlemeye yarar. |
| Bağlantı değişimleri | Mağaza ekranları menü, masa planı, ödeme ve paket servisi gösteriyor. Art arda kesinti ve geri dönüş davranışını ölçmeye yetecek kayıt bulunmadı. | Test kipi ve tarayıcıdaki ağ değişimleri eski yoklama sonucunu geçersiz kılar. Yeniden bağlantıda güncel sağlık ve site yoklaması yapılır. |
| Kurtarma ve çakışma | Paket, toplu yerel kayıt çağrılarına kanıt sağlar. Yeniden açılış sonrası tekrarın önlenmesi, iki cihazın aynı kalemi düzenlemesi ve fiş sayısı ölçülmedi. | İşlem sorgusu, aynı adisyondaki önceki kayıtlar ilerledikten sonra çalışır. Uygulandıysa kuyruk temizlenir. İşlem uygulanmadıysa kalem tabanı karşılaştırılır ve başka cihazın değişikliği çakışma olarak kalır. Bağımsız adisyonlar sıradaki zamanlarında gönderilir. |

Kaynaklar yerel REA karşılaştırma çıktısı `S-rc2.json`, Simpra mağaza galerisi `play*.jpg`, RC2 paket ve deneme kaydı ile çevrimdışı tasarım belgesidir. RC2 kaydında iki ürün çevrimdışı girilip bağlantı dönüşünde 275 TL tutarında tek satış oluştuğu belirtilmiştir. Bu çalışma RC2 tarayıcı denemesini yeniden çalıştırmadı ve rakip uygulamaya bağlanmadı. [RC2 karşılaştırması](pos-rc2-kiyas.md) · [REA özet kaydı](pos-rc2-rea.json) · [Çevrimdışı tasarım](pos-cevrimdisi.md)

## Uygulama ve doğrulama

- `sync.ts` kalem tabanındaki farkı çakışma olarak kaydetmeden önce, daha önce gönderilmiş olabilecek işlemi mevcut `GET /pos/ops/:clientOpId` ucuyla sorguluyor. Başarısız sorgu kaydı kuyrukta bırakıyor. Gerçek bir yeniden gönderim başladığında eski sorgu sonucu geçerliliğini yitiriyor. Uygulama doğrulaması günlükte bilgi kaydı olarak kalıyor ve gönderilen işlem sayısını ikinci kez artırmıyor.
- `connectivity.ts` deneme kipinde ve cihaz ağ dışındayken sağlık isteği başlatmıyor. Ağ veya deneme kipi değişince başlamış yoklamaların eski sonuçları kullanılmıyor. Deneme kipi kapandığında gerçek sağlık kontrolü yeniden çalışıyor.
- `sync.test.ts` sahte IndexedDB ile yeni istemci oluşturdu. İlk işlem yanıtı ve ardından ilk durum sorgusu kesildi. Uygulanmış adet komutu kuyruktan çıktı. Uygulanmamış komutun hedefindeki başka kasa değişikliği korundu ve çakışma olarak kaldı.
- `connectivity.test.ts` iki yeniden bağlantıdan sonra eski sağlık ve internet sonuçlarının yok sayıldığını ve deneme kipi sonunda gerçek yoklama yapıldığını doğruladı.
- `apps/web` dizininden `node ../../node_modules/vitest/vitest.mjs run src/pages/pos/offline --maxWorkers=1`. Yedi dosyada 65 test geçti.

## Kalan sınırlar

- IndexedDB açılamazsa uygulama bellek kuyruğuna düşer. Bağlantı paneli sekme kapatılırsa işlemlerin kaybolacağını bildirir. Depolamanın silinmesi, kota aşımı ve elektrik kesintisi gerçek cihazda denenmedi.
- İşlem durumu ucu bulunmayan sunucuda mevcut güvenli kalem çakışması davranışı sürer. Kalem zaten uygulanmışsa kasiyer yine çakışma görebilir. RC3 için veri göçü veya yeni uç gerekmiyor.
- Fiziksel cihazda eşitleme ortasında yeniden başlatma, iki ayrı kasanın aynı anda çalışması ve stok hareketiyle fiş baskısının birlikte tekilleştirilmesi bu birim testlerinin kapsamı dışında kaldı.
