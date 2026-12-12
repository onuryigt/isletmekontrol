# Cila 4: kenar durumları

Bu turda ürünün "gerçek hayatta" bozulabileceği yerler tek tek denendi. Her biri
`apps/api/test/edge-cases.e2e-spec.ts` içinde gerçek PostgreSQL ve kısıtlı
uygulama rolüyle sınanıyor.

## Bulunan ve düzeltilen hata: çıkışı unutulan mesai

**Önce:** Personel çıkış yapmayı unutunca kayıt açık kalıyordu. Puantaj, personel
maliyeti, prim ve dakiklik raporları bu kaydı "şu ana kadar çalışıyor" sayıyordu.
Bir gece unutulan çıkış 20–30 saatlik mesai, dolayısıyla sahte fazla mesai ve
şişmiş bordro demekti. Ertesi gün personel yeniden giriş yapamıyordu ("zaten
içeridesiniz").

**Sonra:**
- 14 saati geçen açık kayıt "çıkışı yapılmamış" sayılır (`src/workforce/open-record.ts`).
  Hesaplarda süresi **0** yazılır; yönetici çıkış saatini girene kadar hiçbir
  rapora ücretli saat olarak girmez.
- Personel yeniden giriş yaptığında (düğme ya da QR) eski kayıt kendiliğinden
  kapatılır, `clock_out_missing = true` işaretlenir, denetim kaydına
  "Çıkışı yapılmamış mesai kaydı kapatıldı" yazılır, yeni giriş açılır.
- Çıkışa basarsa da aynı şekilde kapatılır; süre sayılmaz.
- Genel bakışta yöneticiye "çıkış yapmamış" olarak düşer. Yönetici çıkış saatini
  girince işaret kalkar ve süre sayılır.
- Panel: kayıt "Çıkış yok" etiketiyle görünür; düzenleme penceresi çıkış saati
  girilmeden kaydetmez. Personel ekranı: "… girişinizin çıkışı yapılmamış" uyarısı.
- Bu kayıtla mola başlatılamaz.

Yeni sütun: `attendance_records.clock_out_missing` (geçiş `20270110000000`).

## Aynı anda iki istek

| Durum | Sonuç |
|---|---|
| Çift dokunuşla iki giriş | Tek kayıt; ikinci istek "Zaten giriş yaptınız" (409). Veritabanındaki tekil dizin + anlamlı hata. |
| Aynı QR iki kez aynı anda | Tek giriş; ikincisi `QR_DUPLICATE`. |
| Aynı satış dosyası aynı anda iki kez | Fişler bir kez yazılır (tekil fiş numarası). İkinci istek genel bir 409 alabilir; veri bozulmaz. |

## Gece yarısını geçen vardiya

22:00–06:00 mesai başladığı güne 480 dk olarak yazılır, ertesi gün boş kalır.

## Salt okunur hesap (otomatik tarama)

Test, uygulamadaki **bütün** denetleyici uçlarını kendisi listeler. Değiştiren her
uç (izin verilen istisnalar dışında) süresi bitmiş hesapta `ACCOUNT_READ_ONLY`
ile kapalı olmalı. Yeni bir uç eklenip korunmayı unutulursa test düşer.

## Hesaplar arası sızıntı (otomatik tarama)

A hesabı, B hesabının bütün kimlikleri (hesap, işletme, şube, kişi, vardiya,
kayıt, görev, izin, rol) ile **bütün** uçları dener. B'ye ait hiçbir metin
yanıtlarda görünmemeli, B'nin `account_id` taşıyan bütün tablolarının özeti
(md5) taramadan önce ve sonra aynı kalmalı. RLS'in yanında uygulama katmanının
da sızdırmadığını gösterir.

## Faz 34'e not (kasa bağlantısı)

- Aynı anda gelen iki webhook/eşitleme genel 409 dönebilir; dostça mesaja çevrilebilir.
- Aynı şubeye hem dosya hem kasa API kaynağı bağlanırsa aynı satış iki kez sayılabilir; kaynak kurulurken uyarı düşünülmeli.

## Mobil (Expo)

Uygulama `missingClockOut` alanını henüz göstermiyor; API unutulmuş kaydı "açık"
saymadığı için giriş düğmesi doğru çalışıyor. Uyarı metni bir sonraki mobil
turunda eklenecek.
