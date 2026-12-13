# 34. aşama: kasa bağlantı merkezi

Müşteri kasasını değiştirmeden gelir: satışlar kasadan buraya akar, kasadaki
adlar bizdeki karşılıklarına bağlanır ve gün sonu Z raporuyla karşılaştırılır.

Özellik, 27. aşamanın modül sisteminde **Kasa bağlantı merkezi**
(`POS_HUB`) modülüdür ve varsayılan olarak **kapalıdır**. Satış modülü
(`SALES`) de açık olmalıdır. Kapalıyken uçlar `403 MODULE_DISABLED` döner,
menü görünmez. Yetki: `POS_HUB_MANAGE` (hesap sahibi ve müdür rollerinde var;
kapsamı işletme ya da şube olabilir).

## Satış kaynakları

Üç yol aynı satış tablosuna yazar; kaynaklar şube başına birden fazla olabilir.

| Tür | Nasıl gelir | Nereden yönetilir |
| --- | --- | --- |
| `FILE` | CSV/Excel yükleme (7. aşama) | Satış kaynakları |
| `API` | Kasa yazılımı satışları gönderir (`POST /integrations/sales`) | Satış kaynakları |
| `PULL` | Biz kasanın API'sinden çekeriz (bu aşama) | Kasa bağlantı merkezi |

### Çekme bağlantısı (Kardo)

- Adaptör yapısı: `apps/api/src/pos-hub/adapters/`. Her adaptör `parseConfig`,
  `parseSecret`, `test` ve `pull` verir; yeni kasa markası yeni bir dosya ile
  eklenir (`adapters/index.ts`).
- Kardo: API anahtarı ya da istemci kimliği + sırrı (OAuth). Adres yalnızca
  `https://*.kardoapp.com` / `*.kardopos.com` olabilir.
- Anahtar veritabanında **AES-256-GCM** ile şifreli saklanır (`POS_SECRET_KEY`,
  yoksa `JWT_SECRET`'tan türetilir) ve bir daha gösterilmez; ekranda yalnızca
  son 4 karakteri görünür.
- Kardo API ücretli bir ek pakettir ve her istek kredi harcar. Bu yüzden:
  değişmeyen adisyonların ayrıntısı tekrar okunmaz, bir çalışmada en çok
  150 adisyon ayrıntısı okunur (kalanı sonraki çalışmada), katalog günde bir
  yenilenir, başlangıç tarihi verilmezse son 24 saatten başlanır.
- Hata durumunda bekleme süresi katlanarak artar (en çok 6 saat; `429`'da
  kasanın istediği kadar). Anahtar geçersiz, kredi bitti, paket yok gibi
  hatalarda ilk seferde, diğerlerinde 3. ardışık hatada yöneticiye bildirim
  gider.
- Zamanlayıcı: `POS_HUB_INTERVAL_MINUTES` (önerilen 5; boşsa kapalı).

### Kasa gönderiyorsa: ek alanlar

`POST /integrations/sales` artık şunları da alır (hepsi isteğe bağlı):

- satırda `taxRate` (yüzde, ör. 10) ve/veya `taxLabel` (kasadaki KDV adı),
- fişte ve satırda `staff: { id, name }` (garson),
- ödemede kasadaki ödeme adı (`label`).

38. aşamada eklenen alanlar (masa, kişi sayısı, kanal, ikram, bahşiş, servis
bedeli, indirim adı, iptal notu, cihaz, açık adisyon, iş günü, silinen
kalemler, banka künyesi, fiyat değişiklikleri) `docs/asama-38.md` içinde
anlatılır; çekme bağlantıları da aynı alanları taşır.

Z raporu: `POST /integrations/sales/z-reports`, aynı şube anahtarıyla.

```json
{ "zReports": [{ "businessDate": "2026-12-10", "zNo": "0042", "total": 12450.5, "receiptCount": 131, "cashTotal": 3200, "cardTotal": 9250.5 }] }
```

## Eşlemeler

Kasadan gelen her yeni ad kendiliğinden listeye düşer (kategori, ürün, KDV,
ödeme türü, garson). Aynı adlı kategori, KDV oranı yazan ad ("%10", "KDV 10%")
ve bilinen ödeme adları (nakit, kart, yemek kartı…) kendiliğinden eşlenir.

- **Kategori / ürün →** bizim ürün kategorilerimiz (işletme başına). Ürün
  eşlenmezse kasadaki kategorisinin eşlemesi kullanılır.
- **KDV →** oran. **Ödeme →** nakit, kart, yemek kartı, online, diğer.
- **Garson →** personel. Tek aday varsa öneri gösterilir. Eşlenen garsonun
  satışı, 35. aşamanın prim planlarında "kişiye yazılan satış" olarak sayılır;
  eşlenmemişse satış eskisi gibi mesaidekilere bölünür.
- Yoksayılan ad uyarılarda sayılmaz.
- Eşleme değişince o kaynağın geçmiş satışları da güncellenir. "Geçmişi
  yeniden tara" eski satışlardaki adları da okur.

## Gün sonu mutabakatı

- Z raporu kasadan gelir (gönderme ya da çekme) ya da elle girilir.
- Şube/gün (ve varsa kaynak) için Z toplamı ile bizdeki net satış (tamamlanan
  satış − iade, şubenin iş günü penceresinde) karşılaştırılır. Fark kaynağın
  "kabul edilen fark"ından (varsayılan 1 TL) büyükse **tutmuyor**.
- Kasadan gelen tutmayan Z için yöneticiye bir kez bildirim gider (geç gelen
  satışlar için 60 dakika beklenir). Elle girende sonuç hemen ekranda görünür.
- **Tutarı hatalı fişler:** ödemeler toplamı ya da kalemler toplamı fiş
  toplamını tutmayan fişler.

## Veri gecikmesi

Her kaynakta "şu kadar süre veri gelmezse uyar" ayarı var (çekme bağlantısında
varsayılan 3 saat). Şube açıkken (satış hedefindeki açılış-kapanış saatleri)
süre aşılırsa bir kez bildirim gider; veri gelince uyarı sıfırlanır.

## Sayfa

**Kasa bağlantı merkezi** (`/panel/kasa-merkezi`), "Satış ve kasa" menüsünde:

- **Kaynaklar:** her kaynağın durumu (güncel, veri gecikiyor, bağlantı
  hatası, durduruldu), son veri, son çekme; "Şimdi çek", "Bağlantıyı dene",
  "Çekmeyi durdur", ayarlar (ad, gecikme uyarısı, kabul edilen fark, çekme
  sıklığı, yeni anahtar). "Kasa bağla" ile Kardo bağlantısı kaydetmeden
  denenebilir.
- **Eşlemeler:** kaynak, tür, arama, "yalnızca eşlenmemiş"; kategori listesi
  düzenleme.
- **Gün sonu mutabakatı:** tarih aralığı ve şube, Z raporları ve durumları,
  "Z raporu gir", tutarı hatalı fişler.

Bildirim bağlantıları `?kaynak=…` ve `?sekme=mutabakat&gun=…&sube=…` ile
ilgili yere açılır.

## API

`/pos-hub` altında (hepsi `POS_HUB_MANAGE`): `GET /`, `POST connections/test`,
`POST connections`, `PATCH sources/:id`, `POST sources/:id/test`,
`POST sources/:id/sync`, `GET|PATCH sources/:id/mappings(/:mappingId)`,
`POST sources/:id/rescan`, `GET|POST categories`, `PATCH|DELETE categories/:id`,
`GET|POST day-closes`, `DELETE day-closes/:id`, `GET flagged`.

Veri: `product_categories`, `pos_mappings`, `pos_day_closes` tabloları ve
`sales_sources`, `sales`, `sale_items`, `sale_payments` üzerindeki yeni
sütunlar (göç `20270105000000_pos_hub`); hepsinde hesap bazlı RLS.

## Testler

- API: `src/pos-hub/pos-hub.spec.ts` (birim) ve `test/pos-hub.e2e-spec.ts`
  (modül kapısı, yetki, eşleme ve geçmişe uygulama, garson → prim, Z ve
  bildirimler, tutarı hatalı fişler, gecikme, sahte Kardo ile çekme ve hata,
  hesaplar arası sızıntı).
- Web: `src/pages/panel/posHub.test.tsx`.

## Açık kalanlar

- Kardo API ek paketi ve anahtarı işletme sahibinin kararı ve masrafıdır;
  gerçek bir hesapla henüz denenmedi (sahte sunucuyla denendi).
- Başka kasa markaları için adaptör, müşteri talebine göre eklenecek.
