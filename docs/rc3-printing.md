# RC3 — Mutfak ve yazdırma

[RC2 REA karşılaştırması](pos-rc2-kiyas.md) bar ve mutfak ayrımı, istasyon yönlendirme, yazdırma işi kurtarma ve kısmi hatada yalnız hatalı fişin yeniden denenmesini öne çıkarıyor. [Kardo RC3 incelemesinde](rc3-kardo.md) sipariş ve mutfak akışı görülüyor. PIN sonrası hata davranışları, fiziksel çıkış sayısı ve cihaz kesintisi canlı olarak doğrulanmadı.

| Akış | RC3 davranışı | Otomatik doğrulama |
| --- | --- | --- |
| Mutfak ekranının eşitlenmesi | Canlı bağlantı dönüşünde tam durum alınır. Canlı akışta 30 saniyede bir tam sorgu, silinmiş veya görünüm süresi dolmuş kartları temizler. Ara olaylarda değişen kartlar birleştirilir. | Sessizlik, tekrar bağlantı, artımlı güncelleme ve olay gelmeden kartın kaldırılması KDS testinde doğrulandı. |
| Köprü kesintisinde bekleyen işler | Zamanlayıcı, köprüsü hâlâ bulunmayan işleri atlayıp sıradaki sayfaya geçer. Sonraki yazıcıların gönderimi ve gönderilmiş işlerin zaman aşımı denetimi sürer. | İlk 500 işin köprüsü çevrimdışıyken sonraki işin gönderildiği ve sonraki zaman aşımının işlendiği birim testi. |
| Yerel yazıcı | Aynı ağ adresi ve porta veya aynı USB hedefine açılan yazdırma işleri ajan içinde sıraya alınır. Ayrı fiziksel hedefler paralel çalışır. Tek bir kimliksiz yerel kayıt, paneldeki yazıcı adıyla eşlenebilir. Belirsiz ad eşleşmesi kullanılmaz. | İki panel kimliği tek ağ hedefine ve üçüncü bir kimlik ayrı hedefe gönderildi. İlk iki iş sırayla, üçüncü iş paralel başladı. Yerel isim eşlemesi ayrıca denetlendi. |
| Teslim belirsizliği ve tekrar | Yazdırma kuyruğunda “Teslim belirsiz” seçimi filtreyi sunucuda uygular. Teslim belirsizliğinde yeniden deneme veya aktarma düğmesi gösterilmez. Kesin hatada “İş yeniden kuyruğa alındı” bilgisi verilir. | Panel filtre isteği ve korumalı eylemler web testinde doğrulandı. Filtre sorgusu mevcut API DB senaryosuna eklendi. |

## Doğrulama sınırları

- Beş API birim dosyasında 30 test ve iki web dosyasında 22 test geçti. Yerel sahte panel ve yazıcı TCP senaryoları dâhil kasa ajanının 43 testi geçti.
- Bu çalışmada veritabanı testi başlatılmadı. Uçtan uca kontrol için `pos-print-queue.e2e-spec.ts`, `pos-bridge.e2e-spec.ts`, `pos-kitchen.e2e-spec.ts` ve `pos-kitchen-isolation.e2e-spec.ts` çalıştırılmalı.
- TCP senaryolarında fiziksel yazıcı yerine yerel sahte yazıcı kullanıldı. Fiziksel USB, ağ yazıcısı, terazi ve çekmece denenmedi. İki farklı ajanın veya farklı ağ adlarının işaret ettiği ortak yazıcı bu seri işleme denetiminin dışında.
- Teslim belirsizliği operatörün fiziksel çıktıyı ve ajan kuyruğunu kontrol etmesini hâlâ gerektiriyor. Canlı API olayları süreç içi. KDS tam sorgusu kaçırılan kart güncellemelerini yeniler. Köprü iş yönlendirmesinin çoklu süreç desteğini değiştirmez.
