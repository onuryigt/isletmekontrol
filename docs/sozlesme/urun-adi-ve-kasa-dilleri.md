# Ürün adı ve kasa dilinde Almanca, Fransızca, Arapça, İspanyolca: ekran sözleşmesi

Sunucu hazır. Kasa ekranı `de`, `fr`, `ar`, `es` dillerini gösterir (4. bölüm); ürün adı düzenleme ekranı ve basılı menü için aşağıdaki işler ayrıca denetlenmelidir. Yeni diller `de`, `fr`, `ar`, sonra eklenen `es`. Aşağıda `de`, `fr`, `ar` için yazılan her kural `es` için de geçerlidir; `es` yalnız bayrak listelerinde varsa gönderilir. Bugünkü ekran ve çevrimdışı kalan eski cihaz değişmeden çalışır; yeni göç yoktur.

**Yetenek bayrakları**

| Nerede | Alan | Anlamı |
|---|---|---|
| `GET /pos/menu?businessId=` kökü | `contentLanguages: ["en","ru","uz","pl","ro","sr","nl","de","fr","ar","es"]` | Ad, açıklama ve soru metni bu dillerde yazılabilir |
| `GET /pos/settings?businessId=` kökü | `languages: ["tr","en",…,"de","fr","ar","es"]` | Kasa dili olarak seçilebilenler |
| `GET /pos/terminal` içindeki `settings` ve `GET /pos/terminal/settings` | `languages` | Terminalin açık dilleri, ilki varsayılan |

Alan yoksa sunucu eskidir: `de`, `fr`, `ar` göndermeyin (`400`). Dil listesini ekrana sabit yazmak yerine bu alanlardan okuyun; adı bilinmeyen kodu kodun kendisiyle gösterin.

## 1. Çeviri yazma (panel)

Aşağıdaki metin alanlarının hepsi `{ "de": "Tee", "fr": "Thé", "ar": "شاي" }` biçimindedir. Yetki bugünkü gibi `POS_MANAGE`, işletme düzeyinde (`403`); başka hesabın kaydı `404`.

| Uç | Alanlar (en çok karakter) |
|---|---|
| `POST /pos/menu/items`, `PATCH /pos/menu/items/:id` | `nameI18n` (120), `descriptionI18n` (1000) |
| `POST /pos/menu/categories`, `PATCH /pos/menu/categories/:id` | `nameI18n` (120) |
| `POST /pos/option-groups`, `PATCH /pos/option-groups/:id` | `nameI18n` (60), `promptI18n` (120), `options[].nameI18n` (80) |
| `POST /pos/set-slots`, `PATCH /pos/set-slots/:id` | `nameI18n` (60), `promptI18n` (120) |
| `POST /pos/delivery/:branchId/feedback-forms[/:id]` | `i18n.name` (80), `i18n.welcome` (500), `questions[].i18n` (200), `questions[].options[].i18n` (80) |

Düzenlemede:

- Alan hiç gönderilmezse çeviriler olduğu gibi kalır (geri bildirim formu dışında: orada gönderilmeyen alanın eski dilleri silinir).
- `de`, `fr`, `ar` sözlükte yoksa kayıtlı metin **kalır**. Bu dilleri silmek için boş metin gönderin: `{ "en": "Tea", "de": "" }`.
- Öteki yedi dilde kural değişmedi: sözlük tam listedir, gönderilmeyen dil silinir. Bu yüzden her kayıtta dolu olan bütün dilleri, silinenleri de boş metin olarak gönderin.
- Alanın kendisi `null` ise bütün diller silinir.

Hatalar `400`: `Desteklenmeyen dil: …`, `Ad en çok … karakter olabilir.` İleti istek dilinde döner, hata kodu yoktur.

## 2. Okuma ve gösterme

Aynı alanlar `GET /pos/menu`, `GET /pos/option-groups`, `GET /pos/set-slots`, `GET /pos/menu/terminal` ve misafir menüsünde (`GET /pos/qr`, `GET /pos/qr/kiosk`: `names`, `categoryNames`, `categoryPathNames`, `descriptions`, grupta `nameI18n` ve `promptI18n`) döner. Yalnız dolu diller gelir. Kural tektir: seçilen dilde metin yoksa Türkçe asıl metni (`name`) gösterin.

```json
{ "name": "Çay", "names": { "en": "Tea", "de": "Tee", "ar": "شاي" }, "categoryNames": { "de": "Getränke" } }
```

- Misafir menüsünün ve kioskun dil seçimine üç dili ekleyin. Arapçada sayfa `dir="rtl"` olur; tutar ve telefon soldan sağa kalır.
- Basılı menü: `GET /pos/delivery/:branchId/qr-menu/pdf?lang=de` (`fr`, `ar`). Sabit yazılar da o dildedir.

## 3. Dosya

`GET /pos/menu/export`: en az bir üründe yazılmış her dil için sona sütun eklenir: `Ürün (de)`, `Açıklama (de)`. xlsx'te "Kategoriler" sayfasına `Kategori (de)`, "Seçim grupları" sayfasına `Grup (de)`, `Soru (de)`, `Seçenek (de)`. Çevirisi olmayan işletmenin dosyası bugünküyle aynıdır. Bugünkü içe aktarma ekranı bu başlıkları tanımaz ve atlar.

`POST /pos/menu/items-import` satırlarına iki isteğe bağlı alan eklendi. Ekran `Ürün (xx)` ve `Açıklama (xx)` başlıklarını bunlara çevirir; dolu hücre metin olarak gider:

```json
{ "businessId": "…", "dryRun": true, "rows": [
  { "row": 2, "category": "İçecekler", "name": "Çay", "price": "45,50",
    "nameI18n": { "de": "Tee", "ar": "شاي" }, "descriptionI18n": { "de": "Schwarz" } } ] }
```

Uzun metin ve bilinmeyen dil yalnız o satırı düşürür (`status: "error"`, `message`):

```json
{ "row": 2, "status": "error", "message": "Diğer dildeki ürün adı en çok 120 karakter olabilir (de)." }
```

Bu çeviri hataları istek dilinde döner; öteki satır iletileri bugünkü gibi Türkçedir.

Bu iki alanı yalnız `contentLanguages` varsa gönderin. Zaten katalogda olan ürün bugünkü gibi atlanır, çevirisi dosyadan güncellenmez. Kategori ve seçenek çevirileri dosyada yazılıdır ama içe aktarılmaz.

## 4. Kasa dili

`PUT /pos/settings` ve terminal profili ile terminalin `settings.languages` ayarı üç dili de alır; ilk sıradaki varsayılandır.

```json
{ "businessId": "…", "settings": { "languages": ["de", "tr", "ar"] } }
```

`400 POS_SETTINGS_INVALID`: boş liste, tekrar eden ya da bilinmeyen dil. Hiç ayar yapılmamış işletmenin varsayılan listesi değişmedi (`tr, en, nl, ru, uz, pl, ro, sr`); yeni diller seçilince açılır.

Terminal iki liste alır:

```json
{ "settings": { "languages": ["tr"], "…": "…" }, "languages": ["de", "tr", "ar"], "version": "…" }
```

- Yeni ekran kökteki `languages` alanını okur, yoksa `settings.languages`.
- `settings.languages` eski ekran içindir: bilmediği diller çıkarılmıştır; varsayılan onlardan biriyse Türkçe başa geçer.
- Panel uçlarında (`GET /pos/settings`, profiller) ayar katmanı tam listedir. Bugünkü panel bilmediği dili adsız gösterir, kaydederken silmez.

**Kasa ekranının kapsamı.** Dört dil panelden açılınca kasanın dil seçicisine gelir; Arapçada ekran sağdan sola döner, tuş takımı ve tutarlar soldan sağa kalır. Giriş, masa planı, ürün seçimi, sepet, ödeme, bölme, ödeme geçmişi ve bağlantı uyarıları on bir dilde eksiksizdir (`terminalDaily.test.tsx` bu dosyalarda dile bağlanmamış metin bırakmaz). Mutfak ve fiş penceresinin içi, indirim, ikram, taşıma, paket servis ve gün sonu pencerelerinin bir bölümü bütün yabancı dillerde hâlâ Türkçedir. Ödeme yöntemi ve sebep adları işletmenin yazdığı gibi görünür.

**Hata dili.** Terminal her isteğe kasada seçilen dili `Accept-Language` başlığıyla koymalıdır (bugün panelin dilini gönderiyor). `tr, en, de, fr, es, ru, ar` için ileti o dilde döner; `nl, uz, pl, ro, sr` için sunucu çevirisi yoktur, Türkçe döner. Hata kodu ve durum kodu dile göre değişmez.

**Rapor baskısı.** `language` alanı üç dili de alır. `de`, `fr` ve `es` kendi dilinde, `ar` İngilizce basılır (fiş yazıcısının harf tablosunda Arapça yoktur); yanıttaki `language` gerçekte basılan dildir.
