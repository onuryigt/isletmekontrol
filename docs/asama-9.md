# 9. aşama: personel maliyeti raporu ve şube ciro hedefi

İşletme sahibi artık personel maliyetini haftalık ve aylık görebilir, şube ve
kişi kırılımıyla, ciroya oranıyla ve CSV olarak. Her şubeye günlük ciro hedefi
konabilir; şube dünü hedefin altında kapatırsa yetkililere uygulama içinde
bildirim gider. E-posta ya da SMS servisi eklenmedi.

## Personel maliyeti raporu

`GET /reports/labor-cost?groupBy=week|month&from=&to=&businessId=&branchId=&membershipId=`

- `PAYROLL_VIEW` gerekir. Şubeler bu iznin kapsamından gelir; kapsam dışı
  işletme, şube ya da kişi filtresi 403, olmayan kişi 404.
- Aralık verilmezse haftalıkta son 8 hafta, aylıkta bu ay ve önceki 2 ay.
  Hafta pazartesi başlar; gün sınırları her şubenin kendi saat dilimine göre.
- Maliyet 8. aşamadaki gibi giriş-çıkış kayıtlarından ve o gün geçerli
  ücretten hesaplanır; planlanan vardiya maliyeti ayrıca verilir.
- **Net ciro ve oran** yalnızca kullanıcının `SALES_VIEW` ile de gördüğü
  şubeler için gelir. Ciroyu göremeyen kişi yalnız maliyeti görür
  (`salesVisible: false`, `net` ve `ratio` boş).
- Dönüş: toplam, dönemler (her dönemde şube kırılımı), şubeler, kişiler
  (her kişinin dönem kırılımı), ücreti girilmemiş kişiler (`missingRates`)
  ve kapsam dışında kalan kişi sayısı (`hiddenPeople`).
- `&format=csv&by=branch|person`: şube ya da kişi satırlarıyla CSV (BOM, `;`).
  Her indirme işlem kaydına `report.exported` olarak yazılır.

Ekran: **Panel → Personel maliyeti** (yalnızca `PAYROLL_VIEW` olana
görünür). Haftalık/aylık seçimi, tarih ve şube filtresi, özet kartlar,
dönem, şube ve kişi tabloları, iki CSV düğmesi, ücreti eksik kişi uyarısı.

## Şube ciro hedefi

| Tablo | Ne tutar |
| --- | --- |
| `branch_sales_targets` | Şube başına 7 günlük hedef (pazartesiden pazara, kuruş; 0 = o gün hedef yok), bildirim açık mı, eşik yüzdesi (1-100, varsayılan 100), kontrol saati (0-23, varsayılan 9), son değiştiren |
| `branch_sales_target_results` | Şube ve gün başına sonuç: hedef, net ciro, fiş sayısı, durum (`MET` / `MISSED` / `NO_DATA`), gönderilen bildirim sayısı |

Her iki tablo da `account_id` taşır ve RLS ile hesaba kilitlidir.

Uçlar:

- `GET /sales-targets` (`SALES_VIEW`): görülen şubeler, hedefleri ve son
  günlerin sonuçları.
- `PUT /sales-targets/:branchId`, `DELETE /sales-targets/:branchId`
  (`SALES_MANAGE`): hedef koyma, değiştirme, kaldırma. Tutarlar TL girilir.
  İşlem kaydına `sales.target_set` / `sales.target_deleted` yazılır.

Kontrol:

- `SALES_TARGET_CHECK_INTERVAL_MINUTES` (önerilen 15; 0 ya da boş: kapalı)
  aralığıyla çalışır. Yalnızca bir sunucuda açın.
- Her şube, kendi saatiyle kontrol saati geçince **dünün** net cirosunu
  hedefle karşılaştırır. Her gün bir kez değerlendirilir.
- Net ciro hedefin eşik yüzdesinin altındaysa `MISSED`; o günün şubesini
  kapsayan ve `SALES_VIEW` izni olan herkese `SALES_TARGET_MISSED` bildirimi
  gider ("Kadıköy: 10 Aralık cirosu hedefin altında", "Net ciro X TL, hedef
  Y TL (%Z)"). Bildirime basınca genel bakış o gün ve şubeyle açılır.
- O gün hiç satış gelmemişse `NO_DATA` yazılır, bildirim gitmez (kasa
  bağlantısı kopmuş olabilir; yanlış alarm vermemek için).
- Deneme ya da aktif abonelikte olmayan hesaplar atlanır.

Ekranlar:

- **Satışlar** sayfasının altında "Ciro hedefleri" tablosu: şube, hedef
  özeti, son günlerin sonuçları. Yönetici her gün için ayrı tutar, eşik,
  kontrol saati ve bildirim açık/kapalı girebilir.
- **Genel bakış**: hedefi olan şubeler için hedef çubuğu (gerçekleşme
  yüzdesi) ve şube tablosunda "Hedefe göre" sütunu.

## Bilinen sınırlar

- Kontrol yalnızca dünün tamamı için yapılır; gün içi "hedefin gerisindesiniz"
  uyarısı yok.
- Sunucu kapalıyken geçen günler sonradan değerlendirilmez.
- Şube toplamları o şubede çalışan herkesi içerir (genel bakışla aynı).
  Yetkilinin kapsamadığı kişilerin satırı gösterilmez, yalnız sayısı
  (`hiddenPeople`) görünür; ancak gizli kişi tek ise şube toplamından
  görünen kişiler çıkarılarak onun maliyeti hesaplanabilir.
- Bildirim yalnızca uygulama içidir. Mobil uygulamaya anlık bildirim ve
  e-posta/SMS, servis seçildikten sonra eklenecek.
