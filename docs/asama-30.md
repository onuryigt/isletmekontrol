# 30. aşama: puantaj ve fazla mesai

Bu aşamada yönetici panelinde **Puantaj** sayfası var. Seçilen ayda kişi kişi,
gün gün **net çalışma**, izin, devamsızlık, hafta tatili ve resmi tatil
görünüyor; işletmenin ayarına göre **fazla mesai** hesaplanıyor. Sonuç Excel
ya da CSV olarak indirilebiliyor; bordroya giden özet her kişi için toplam
saat, fazla mesai ve çalışılan gün içeriyor.

## Sayfa

**Puantaj** (`/panel/puantaj`), `REPORT_VIEW` yetkisiyle görünür. Kapsam
raporlarla aynıdır: şube müdürü yalnızca kendi şubelerini, işletme yöneticisi
işletmesini, hesap yöneticisi hepsini görür.

- **Filtreler:** ay, işletme (birden fazla varsa) ve şube. Puantaj her zaman
  tek işletme için hesaplanır, çünkü fazla mesai ayarı ve tatiller işletme
  bazındadır.
- **Tablo:** satırlar kişiler, sütunlar ayın günleri. Hücrede net süre
  (`7:30`) ya da kısaltma: **İ** izinli, **D** devamsız, **HT** hafta tatili,
  **RT** resmi tatil. `*` çıkışı yapılmamış kayıt demektir. Fazla mesai,
  hafta tatilinde ya da resmi tatilde çalışma olan hücreler sarıdır; hücrenin
  üstüne gelince ayrıntı görünür. Satır sonunda kişinin net ve fazla mesai
  toplamı var.
- **Bordro özeti:** kişi başına çalışılan gün, net, normal, fazla mesai,
  hafta tatili çalışması, resmi tatil çalışması, katsayılı toplam (saat),
  izin türlerine göre gün ve devamsız gün; altta toplam satırı.
- **İndir:** Excel (üç sayfa: Puantaj, Bordro özeti, Bilgi), bordro özeti
  CSV'si ve gün gün CSV. CSV'ler raporlardaki gibi Excel uyumludur (UTF-8
  BOM, `;` ayırıcı, ondalık virgül). Her indirme denetim kaydına yazılır.

## Kurallar

- **Net çalışma:** giriş-çıkış süresi eksi ücretsiz molalar (29. aşama).
  Kayıt, girişin yapıldığı güne (şubenin saat diliminde) yazılır; gece
  yarısını geçen vardiya giriş gününe sayılır. Açık kayıt o ana kadar sayılır.
- **İzin:** onaylı izin günleri. O gün çalışma da varsa gün "çalıştı" sayılır.
- **Devamsız:** planlı vardiyası bitmiş, hiçbir şubede girişi olmayan ve izinli
  olmayan kişi. Vardiya planı olmayan günde devamsızlık yazılmaz.
- **Hafta tatili:** işletmenin hafta tatili günü (varsayılan pazar). Kişiye
  özel gün seçilebilir ya da "yok" denebilir.
- **Resmi tatil:** işletmenin tatil listesindeki günler.
- **Fazla mesai:** yalnızca olağan günlerde (hafta tatili ve resmi tatil
  dışında) hesaplanır.
  - Günlük sınır varsa, günün sınırı aşan kısmı fazla mesaidir.
  - Haftalık sınır varsa (hafta pazartesi başlar), günlük aşım düşüldükten
    sonra kalan saatler toplanır; sınırı aştığı andan itibaren fazla
    mesaidir ve sınırın aşıldığı güne yazılır. Aynı saat iki kez sayılmaz.
  - Ay başı ve sonundaki yarım haftalarda hesap haftanın pazartesisinden
    başlar, yalnızca dönemdeki günler gösterilir.
- **Hafta tatilinde ve resmi tatilde çalışma** fazla mesaiye karışmaz, ayrı
  sütunlarda gösterilir.
- **Katsayılı toplam** = normal + fazla mesai × katsayı + hafta tatili
  çalışması × katsayı + resmi tatil çalışması × katsayı. Varsayılan
  katsayılar 1,5 / 1,5 / 2. Bu sütun bilgi içindir; ücret hesabı mali
  müşavir ya da bordro programında yapılır.

## Ayarlar

Sayfadaki **Puantaj ayarları** düğmesi:

- **Günlük ve haftalık normal süre (saat):** boş bırakılırsa o sınır yoktur.
  Varsayılan: günlük yok, haftalık 45 saat. Günlük 1–24, haftalık 1–168 saat.
- **Hafta tatili:** gün ya da "Yok".
- **Katsayılar:** 1 ile 5 arası.
- Bu alanları yalnızca `BUSINESS_UPDATE` yetkisi olan değiştirir.
- **Resmi tatiller:** gün ya da en fazla 31 günlük aralık eklenir, silinir.
  **Türkiye'nin sabit resmi tatillerini ekle** seçilen yıl için 1 Ocak,
  23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos ve 29 Ekim'i ekler
  (olanlar atlanır). Ramazan ve Kurban bayramının tarihleri her yıl
  değiştiği için elle eklenir.
- **Kişiye özel hafta tatili:** `ATTENDANCE_MANAGE` yetkisiyle; şube
  müdürü yalnızca kendi şubesinde çalışan kişiler için değiştirebilir.

## API

| Yöntem | Yol | Yetki | Açıklama |
| --- | --- | --- | --- |
| GET | `/timesheet?month=YYYY-MM` ya da `?from&to` (en fazla 62 gün), `&businessId&branchId&membershipId&format=json\|csv\|csv-grid\|xlsx` | `REPORT_VIEW` | puantaj; dönem verilmezse bu ay |
| GET | `/timesheet/settings?businessId` | `REPORT_VIEW` | ayarlar, tatiller, kişiye özel hafta tatilleri |
| PUT | `/timesheet/settings` | `BUSINESS_UPDATE` | sınırlar, hafta tatili, katsayılar |
| POST | `/timesheet/holidays` | `BUSINESS_UPDATE` | `{ businessId, from, to?, name }` |
| POST | `/timesheet/holidays/turkey` | `BUSINESS_UPDATE` | `{ businessId, year }` |
| DELETE | `/timesheet/holidays/:id` | `BUSINESS_UPDATE` | tatili siler |
| PUT | `/timesheet/rest-days` | `ATTENDANCE_MANAGE` | `{ businessId, membershipId, restDay }`; `null` işletme ayarına döner, `0` yok |

## Veri

- `timesheet_settings` (işletme başına bir satır), `business_holidays` ve
  `member_rest_days` tabloları; üçünde de hesap bazlı RLS
  (`tenant_isolation`) ve değer sınırları için CHECK kısıtları.
- Üç tablo hesabın KVKK dışa aktarımına eklendi. Ayar, tatil ve hafta tatili
  değişiklikleri denetim kaydına yazılır.
- Excel dosyası dış kütüphane olmadan üretilir (formül yok, hücreler metin ya
  da sayı).

## Kapsam dışı

- Telefondaki personel uygulamasında puantaj özeti yok (kişi kendi
  kayıtlarını zaten görüyor).
- Dini bayram tarihleri otomatik gelmiyor; yarım gün tatiller (arife)
  desteklenmiyor.
- Gece yarısını geçen kayıt iki güne bölünmüyor, giriş gününe yazılıyor.
- Devamsızlık yalnızca vardiya planından çıkıyor.
- Ücret hesabı yapılmıyor; katsayılı toplam saat bilgi amaçlı.
