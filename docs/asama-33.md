# 33. aşama: gün sonu kör sayım

Bu aşamada işletmeler gün sonunda kasayı ve seçtikleri ürünleri **kör sayım**
ile sayabiliyor. Personel saydığını yazar ama ne kadar olması gerektiğini
görmez; beklenen tutar ve fark yalnızca yöneticiye görünür. Fark izin verilen
payı aşarsa yöneticiye bildirim gider.

## Sayfalar

- **Gün sonu sayım** (`/panel/sayim`), yönetici paneli, `COUNT_MANAGE`
  yetkisiyle görünür. İki sekme var:
  - **Sayımlar:** tarih aralığı (varsayılan son 7 gün, en fazla 62 gün),
    işletme, şube, "yalnız farklı olanlar" ve "iptal edilenleri de göster"
    filtreleri; üstte sayım sayısı, farklı sayım, farklı kalem ve toplam kasa
    farkı. Satıra dokununca ayrıntı açılır: her kalem için sayılan, önceki
    sayım, gelen, satış, beklenen, fark ve izin verilen pay; beklenen
    hesaplanamıyorsa nedeni yazar. Sayım buradan gerekçeyle iptal edilebilir;
    iptal edilen sayım silinmez, raporda gri görünür ve aynı gün yeniden
    girilebilir. Bildirimdeki bağlantı (`?sayim=<id>`) ayrıntıyı doğrudan açar.
  - **Sayım şablonları:** hangi kalemlerin sayılacağı. Şablon işletmenin
    tamamı için ya da tek şube için tanımlanır.
- **Gün sonu sayım** kartı, personelin web görünümünde (`/m/sayim`) ve
  telefon uygulamasında (`/sayim`), `COUNT_SUBMIT` yetkisiyle görünür. Kişi
  çalıştığı şubeyi, sayımı ve günü (bugün ya da dün) seçer, kasadaki parayı
  ve ürünleri yazar. Kasadan çıkan para (ekmek, fatura gibi) açıklamasıyla
  ayrı yazılır; ürünlerde "bugün gelen" miktar isteğe bağlıdır. Kaydettikten
  sonra yalnızca "kaydedildi, sonucu yöneticiniz görür" yazar. O günün
  sayımı girilmişse form kapanır.

## Şablon kalemleri

- **Nakit (kasa):** beklenen ya "satıştan hesapla" ya "yalnızca kaydet".
  Kasada bırakılan sabit **açılış tutarı** (TL) ve izin verilen **pay** (TL)
  girilir.
- **Ürün / malzeme:** birim (adet, lt, kg…) ve beklenen:
  - **Yalnızca kaydet:** fark hesaplanmaz.
  - **Önceki sayım + gelen.**
  - **Önceki sayım + gelen − satılan:** satış kayıtlarında eşleşecek ürün
    adları ya da kodları yazılır (büyük-küçük harf fark etmez, en fazla 20).
- Bir şablonda en fazla 60 kalem, bir işletmede en fazla 30 şablon olur.
- Şablonu yalnızca kapsamı olan değiştirir: işletme geneli şablonu işletme
  yöneticisi ya da hesap sahibi, şube şablonunu o şubenin müdürü de
  düzenleyebilir. Şablon değişince geçmiş sayımlar değişmez; her sayım,
  girildiği andaki kalem ayarlarını saklar.

## Hesap

- **Nakit:** beklenen = açılış tutarı + nakit satış − kasadan çıkan.
  - Nakit satış, sayım anına kadar şubeye gelen satışlardaki **nakit
    ödemelerin** toplamıdır; iade düşülür, iptal edilen satış sayılmaz.
  - Dönem: bir önceki sayım dünden ya da bugünden ise o sayımdan, değilse
    iş gününün başından (şubenin saat diliminde) sayım anına kadar. Böylece
    gece yarısını geçen kapanışta satışlar iki kez sayılmaz.
  - **Satış ve kasa modülü kapalıysa** (27. aşama) beklenen hesaplanmaz,
    yalnızca sayılan tutar saklanır.
- **Ürün:** beklenen = önceki sayım + gelen (− satılan). İlk sayımda önceki
  olmadığı için fark yoktur. Satılan, önceki sayımdan bu sayıma kadar
  eşleşen ürünlerin satış adedidir.
- **Fark** = sayılan − beklenen. Farkın mutlak değeri paydan büyükse kalem
  **farklı** sayılır (pay boşsa her fark).
- Beklenen değer kayıtta değil, her okumada hesaplanır; sonradan içeri
  alınan satışlar da yansır.
- Farklı kalem varsa, o şubeyi kapsayan `COUNT_MANAGE` yetkili kişilere
  **Sayımda fark** bildirimi gider (sayımı giren hariç). Bildirim ayarlarında
  yeni **Sayım** kategorisi var.

## Yetkiler

| Rol | Yetki |
| --- | --- |
| Hesap sahibi | `COUNT_MANAGE` (hesap) |
| İşletme yöneticisi | `COUNT_MANAGE` (işletme), `COUNT_SUBMIT` |
| Şube müdürü | `COUNT_MANAGE` (şube), `COUNT_SUBMIT` |
| Vardiya sorumlusu, personel | `COUNT_SUBMIT` |

Personel yalnızca çalıştığı şubede sayım girer ve hiçbir uç ona beklenen
değeri ya da farkı döndürmez.

## API

| Yöntem | Yol | Yetki | Açıklama |
| --- | --- | --- | --- |
| GET | `/counts/my` | `COUNT_SUBMIT` | kişinin şubeleri, şablonları (yalnız ad, tür, birim), girilebilen günler, girilmiş sayımlar |
| POST | `/counts` | `COUNT_SUBMIT` | `{templateId, branchId, businessDate, entries[{itemId, counted, received?, cashOuts?[{amount, note}]}], note?}`; aynı şablon, şube ve gün için tek geçerli sayım (409) |
| GET | `/counts/templates?businessId&branchId` | `COUNT_MANAGE` | şablonlar |
| POST | `/counts/templates` | `COUNT_MANAGE` | şablon ekle |
| PUT | `/counts/templates/:id` | `COUNT_MANAGE` | şablon değiştir; gönderilmeyen kalemler arşivlenir |
| DELETE | `/counts/templates/:id` | `COUNT_MANAGE` | şablonu arşivle |
| GET | `/counts?from&to&businessId&branchId&flagged&includeVoided` | `COUNT_MANAGE` | sayım raporu (en fazla 62 gün) |
| GET | `/counts/:id` | `COUNT_MANAGE` | sayım ayrıntısı |
| POST | `/counts/:id/void` | `COUNT_MANAGE` | `{reason}` ile iptal |

Tutarlar API'de TL, veritabanında kuruş.

## Veri

- `count_templates`, `count_template_items`, `count_sessions`,
  `count_entries` tabloları; dördünde de hesap bazlı RLS
  (`tenant_isolation`) ve değer sınırları için CHECK kısıtları. Aynı gün
  için tek geçerli sayım, kısmi benzersiz dizinle sağlanır.
- Sayım girişi, iptali ve şablon değişiklikleri denetim kaydına yazılır.
  Dört tablo hesabın KVKK dışa aktarımına eklendi.

## Kapsam dışı

- Reçete / malzeme çarpanı yok: bir ürünün satışı yalnızca kendi adı ya da
  koduyla eşleşir (ör. "latte" satışı sütten düşülmez).
- Açılış tutarı sabittir; günden güne değişen kasa devri yok.
- Sayım düzeltilmez; iptal edilip yeniden girilir.
- Personel yalnızca bugün ve dün için sayım girebilir.
- Telefon uygulamasında yönetici sayım raporu yok; yönetici web panelini
  kullanır. Bildirim telefonda bildirimler listesini açar.
