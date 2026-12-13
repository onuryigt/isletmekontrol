# 7. aşama: kasa satışlarını içeri alma ve satış raporları

İşletme sahibi artık kasadaki satışları panele alıp şube, işletme, gün ve saat
bazında ciroyu görebilir. Altyapı hiçbir kasa markasına bağlı değildir; bu
aşamada belirli bir kasa firmasıyla entegrasyon **yapılmadı**. Satışlar iki
yolla gelir:

1. **Dosya (CSV / Excel):** kasadan indirilen satış raporu panelden yüklenir.
   Sütunlar kaynak başına bir kez eşlenir, sonraki dosyalar aynı eşlemeyle
   okunur. Aynı fiş ikinci kez yüklenirse atlanır.
2. **Kasa bağlantısı (push API):** kasa yazılımı satışları şubeye özel bir
   anahtarla bizim API'mize gönderir. Bu, kasa firmasının yazacağı küçük bir
   bağlantıdır; biz yalnızca kapıyı açtık.

## Veri modeli

| Tablo | Ne tutar |
| --- | --- |
| `sales_sources` | Satış kaynağı: işletme, ad, tür (`FILE` / `API`), dosya kaynağında sabit şube (isteğe bağlı) ve kayıtlı sütun eşlemesi |
| `sales_api_keys` | Kasa anahtarı: kaynak, şube, ad, ilk 10 karakter (`ikp_…`), SHA-256 özeti, son kullanım, iptal zamanı. Anahtarın kendisi saklanmaz |
| `sales_imports` | Her dosya yüklemesi: dosya adı, satır, yeni/tekrar/hatalı sayıları, hatalar, geri alınma zamanı |
| `sales` | Fiş: şube, kaynak, dış kimlik (`externalId`), fiş no, zaman (UTC), tür (`SALE` / `RETURN`), durum (`COMPLETED` / `CANCELLED`), toplam, indirim, KDV, para birimi |
| `sale_items` | Fiş satırları: ürün adı, kategori, kod, miktar (3 ondalık), birim fiyat, satır tutarı |
| `sale_payments` | Ödemeler: tür (`CASH`, `CARD`, `MEAL_CARD`, `ONLINE`, `OTHER`), kasadaki adı, tutar |

- Bütün tablolar `account_id` taşır ve satır düzeyi güvenlikle (RLS) hesaba
  kilitlidir; `test/rls-coverage.e2e-spec.ts` yeni tabloları da denetler.
- Tutarlar **kuruş** olarak tam sayıdır; KDV dahil ve indirim düşülmüştür.
- Bir kaynakta aynı `externalId` iki kez olamaz (`(account_id, source_id,
  external_id)` tekil). Dosyada tekrar atlanır; kasa bağlantısında aynı fiş
  yeniden gelirse **güncellenir** (ör. sonradan iptal).
- İade ayrı bir fiştir (`type = RETURN`, tutar pozitif). Raporlarda düşülür.
  İptal edilen fiş (`status = CANCELLED`) ciroya girmez, ayrı sayılır.
- Raporlarda gün ve saat, şubenin (yoksa işletmenin) saat dilimine göredir.

## İzinler

| İzin | Kapsam | Ne açar |
| --- | --- | --- |
| `SALES_VIEW` | hesap / işletme / şube | Satışlar sayfası, özet, fiş listesi, CSV |
| `SALES_MANAGE` | hesap / işletme | Satış kaynakları, dosya yükleme, anahtar oluşturma/iptal, geri alma |

Hazır roller: hesap sahibi ikisini de hesap kapsamında, işletme yöneticisi
ikisini işletme kapsamında, şube yöneticisi yalnızca `SALES_VIEW`'u kendi
şubesi için alır. Mevcut hesaplardaki bu rollere geçişte (migration) eklendi.
Personel satış göremez. Salt okunur hesapta yükleme ve kasa gönderimi
reddedilir (`ACCOUNT_READ_ONLY`), raporlar görülebilir.

## Dosya yükleme

Panel → **Satış kaynakları** → *Yeni kaynak* (Dosya) → *Dosya yükle*.

- Dosya önce tarayıcıda okunur (`apps/web/src/lib/sheet.ts`): `.xlsx` (ilk
  sayfa) ve CSV. CSV'de ayraç (`;`, `,`, sekme, `|`) ve Türkçe Windows
  kodlaması (windows-1254) kendiliğinden bulunur. Eski `.xls` okunmaz;
  kullanıcıya .xlsx ya da CSV olarak kaydetmesi söylenir. Yeni paket eklenmedi.
- Üstte rapor başlığı olan dosyalarda başlık, en az iki dolu hücresi olan ilk
  satır sayılır.
- Eşleme ekranı başlıklardan tahmin yapar (Fiş No, Adisyon No, Tarih, Saat,
  Şube, Toplam, Ödeme Tipi, Ürün Adı, Adet, Birim Fiyat, Tutar…). Kayıtlı
  eşlemenin bütün sütunları dosyada varsa kayıtlı eşleme kullanılır.
- İki düzen: **her satır bir fiş** ya da **her satır bir ürün satırı** (aynı
  fiş numaralı satırlar tek fişte toplanır).
- Tarih biçimi (gün.ay.yıl, ay/gün/yıl, yıl-ay-gün), kuruş ayracı, Excel seri
  tarihleri, `11.12.2026 13:45` gibi birleşik tarih-saat desteklenir.
- "İptal", "iade", "Yemeksepeti", "Multinet" gibi değerler durum, tür ve
  ödeme tipine çevrilir; tanınmayan ödeme adı `OTHER` olarak, adıyla saklanır.
- **Ön izleme** veritabanına yazmaz: yeni, daha önce alınmış ve hatalı satır
  sayısı, yeni fişlerin net tutarı, ilk 20 fiş. Hatalı satırlar satır
  numarası ve nedeniyle listelenir ve alınmaz.
- Bir dosyada en fazla 20.000 satır, 100 sütun; istek gövdesi en fazla 15 MB
  (`JSON_BODY_LIMIT`).
- **Geri alma:** Yükleme geçmişinden bir yükleme geri alınırsa o dosyayla
  gelen fişler silinir; aynı dosya sonra yeniden yüklenebilir.

## Kasa bağlantısı (kasa firmaları için)

Panel → **Satış kaynakları** → *Yeni kaynak* (Kasa bağlantısı) → *Anahtar
oluştur*. Her anahtar bir şubeye bağlıdır ve yalnızca oluşturulduğu anda
gösterilir. İptal edilen anahtar hemen geçersiz olur.

```
POST /api/integrations/sales
Authorization: Bearer ikp_...
Content-Type: application/json

{
  "sales": [
    {
      "externalId": "A-1042",
      "receiptNo": "1042",
      "soldAt": "2026-12-11T13:45:00+03:00",
      "type": "SALE",
      "status": "COMPLETED",
      "total": 185.50,
      "discountTotal": 10,
      "taxTotal": 16.86,
      "items": [
        { "name": "Latte", "category": "Sıcak içecek", "code": "LAT", "quantity": 2, "unitPrice": 75 },
        { "name": "Kurabiye", "quantity": 1, "unitPrice": 45.50, "total": 35.50 }
      ],
      "payments": [{ "method": "CARD", "amount": 185.50 }]
    }
  ]
}
```

- Yanıt: `200 {"received": 1, "created": 1, "updated": 0}`.
- `externalId` kasadaki benzersiz fiş kimliğidir; aynı kimlikle yeniden
  gönderilen fiş güncellenir (kalemleri ve ödemeleri değiştirilir).
- `soldAt` saat dilimi içermelidir (`Z` ya da `+03:00`).
- Tutarlar TL, KDV dahil, en fazla 2 ondalık. Satır `total` verilmezse
  miktar × birim fiyat alınır.
- `method`: `CASH`, `CARD`, `MEAL_CARD`, `ONLINE`, `OTHER` ya da kasadaki ad
  ("Multinet", "Yemeksepeti"…); ad tanınırsa türe çevrilir.
- Bir istekte en fazla 500 fiş, fişte en fazla 500 kalem ve 20 ödeme.
- 38. aşamadan beri fiş, kalem ve ödeme isteğe bağlı ek alanlar da taşır:
  açık adisyon (`status: "OPEN"`), masa, kişi sayısı, kanal, satış türü,
  bahşiş, servis bedeli, ikram, indirim adı ve nedeni, iptal notu ve iptal
  eden, cihaz, açılış ve kapanış zamanı, iş günü, silinen kalemler
  (kalemde `removed: true`) ve ödemede banka künyesi. Fiyat değişiklikleri
  `POST /api/integrations/sales/price-changes` ile gönderilir. Alanların
  tam listesi ve anlamı: `docs/asama-38.md`, "Fişte alınan ek alanlar".
- `GET /api/integrations/sales/me` bağlantı testidir: anahtarın şubesini ve
  işletmesini döner.
- Hatalar: `401` geçersiz/iptal edilmiş anahtar, `400` doğrulama hatası
  (bütün istek reddedilir), `403` hesap salt okunur ya da şube kapatılmış,
  `429` istek sınırı (IP başına 15 dakikada 600 istek).
- Anahtar veritabanında yalnızca SHA-256 özetiyle durur. Anahtardan hesabı
  bulan `sales_api_key_resolve` fonksiyonu `SECURITY DEFINER`'dır ve yalnızca
  özetle eşleşen, iptal edilmemiş, kaynağı kapatılmamış anahtarı döner;
  uygulama rolü RLS'yi aşamaz.

## Raporlar

Panel → **Satışlar**. Tarih aralığı (en fazla 366 gün), işletme, şube ve
karşılaştırma (önceki eşit dönem ya da geçen yılın aynı günleri) seçilir.

- Özet kartları: net ciro, fiş sayısı, ortalama sepet (değişim yüzdesiyle),
  iptal sayısı ve tutarı.
- Sekmeler: şubeler, işletmeler (önceki dönem net ve değişimle), günler,
  saatler, ödeme tipleri (pay yüzdesiyle), en çok satan ürünler, kategoriler,
  iptal ve iade fişleri.
- Her tablo CSV indirilebilir (`GET /api/sales/export?table=…`); indirme
  işlem kaydına yazılır.
- Kapsam yetkiyle sınırlıdır: şube yöneticisi yalnızca kendi şubesini görür,
  başka şubeyi istemek `403` döner.

API uçları: `GET /sales/summary`, `GET /sales/export`, `GET /sales`,
`GET /sales/:id`, `GET|POST|PATCH|DELETE /sales-sources…`,
`POST /sales-sources/:id/preview`, `POST /sales-sources/:id/imports`,
`GET /sales-sources/:id/imports`, `POST /sales-sources/imports/:id/undo`,
`POST|DELETE /sales-sources/:id/keys…`.

## Bilinçli olarak yapılmayanlar

- Belirli bir kasa markasıyla (ör. kasa firmasının kendi API'sinden çekme)
  entegrasyon. Hangi markalarla başlanacağı ve o firmalardan API erişimi
  alınıp alınamayacağı işletme kararıdır.
- Stok, reçete, maliyet ve kâr hesabı; e-fatura / e-arşiv.
- Mobil uygulamada satış ekranı (yöneticiler web panelini kullanır).
