# Uygulama içeriği ve üye bildirimleri: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Eski panel ve eski müşteri uygulaması değişmeden çalışır.

**Yetenek bayrağı:** panelde `GET /mobile-admin` yanıtındaki, uygulamada `GET /mobile-app/home` yanıtındaki `features`. Yoksa sunucu eskidir.

Panel uçları `businessId` ister (GET, DELETE, dosya yükleme, şube ve otomatik kural uçlarında sorguda, ötekilerde gövdede). Uygulama uçları `x-app-token`, üye uçları `x-member-session` başlığıyla çağrılır.

## İzinler

| İzin | Açtığı |
|---|---|
| `MOBILE_CONTENT` | İçerik, sıralama, dosya yükleme, şube bilgileri |
| `MOBILE_NOTIFY` | Kampanya, kitle sayımı, gönderim kaydı, otomatik kurallar, bildirim görseli yükleme |
| `MOBILE_PAYMENT` | Uygulama ödemeleri ve iadeleri |
| `LOYALTY_MANAGE` | Hediye kataloğu, hediyeler, değerlendirmeler, siparişler, raporlar (eskisi gibi) |

- Bugün `LOYALTY_MANAGE` izni işletme ya da hesap kapsamında olan her rol ve kişisel istisna üç yeni izni de aldı. Kimse yetki kaybetmez; işletme sonradan ayırabilir.
- `GET /mobile-admin` dördünden biriyle açılır. `permissions: { content, notify, payment, loyalty }` hangi sekmelerin gösterileceğini söyler; izinsiz bölüm boş liste döner.
- Panelde "Mobil uygulama" sayfasının koşulu bugün yalnız `LOYALTY_MANAGE`. Dört izinden biri olarak genişletilmeli; üç izin adı web sözlüğüne eklenmeli.

## Görsel yükleme

`POST /mobile-admin/files?businessId=…` (multipart, alan adı `file`; JPEG, PNG, WebP; en çok 10 MB ve 25 megapiksel; aşamalı JPEG ve geçmeli PNG'de 12,5 megapiksel). Yanıt: `{ id, url, width, height, size }`. Sunucu uzun kenarı 1920 piksele küçültür, WebP yapar, konum bilgisini atar.

- `url` olduğu gibi `imageUrl`, `coverUrl` ya da `frames[].imageUrl` alanına yazılır ve olduğu gibi `<img src>` olur.
- 24 saat içinde bir kayda bağlanmayan dosya silinebilir; sonra kaydetmek 400 döner, fotoğraf yeniden seçilir.
- Hatalar: 413 `FILE_TOO_LARGE`, 400 `IMAGE_PIXELS` (çok büyük; ekran küçültüp yeniden denemeyi önerir), 400 (tür ya da bozuk dosya), 503 `BUSY` (sırada çok görsel var; birkaç saniye sonra yeniden denenir). Gömülü resimle içerik kaydı da 503 dönebilir.
- Ekran fotoğrafı göndermeden önce uzun kenarı 1920 piksele küçültürse yükleme hızlanır ve sınıra takılmaz.
- Görsellerin herkese açık ucu bir ağdan dakikada 1200 isteğe kadar yanıt verir (429). Görseller telefonda kalıcı önbelleklenir.
- Kendi dosya adresimiz tam `https://…` hâliyle yapıştırılırsa sunucu göreli adrese çevirir; dönen değer kullanılır.
- Yeni alanlar yalnız yüklenen dosyayı ya da https adresini kabul eder. Eski ekranın gömülü (`data:`) gönderdiği JPEG, PNG ve WebP'yi sunucu kendisi dosyaya çevirir. GIF ve eskiden kaydedilmiş gömülü resimler olduğu gibi kalır.

## Yazının videosu

`GET /mobile-admin` yanıtında `features.video` varsa gösterin. `POST /mobile-admin/videos?businessId=…` (multipart, alan `file`; MP4 ya da WebM, en çok 25 MB; izin `MOBILE_CONTENT`). Yanıt `{ id, url, size }`; `url` yazının `videoUrl` alanına yazılır. Alan gönderilmezse kayıtlı video kalır, `null` kaldırır.

- Yalnız `ARTICLE` ve `GUIDE` türünde ve yalnız bu işletmeye yüklenmiş dosya kabul edilir. Video dönüştürülmez: telefonların hepsinde açılması için MP4 (H.264) önerilir; panel açılmayan dosyayı ön izlemede söyler.
- Uygulamada `GET /mobile-app/articles` satırında `video: true`, `GET /mobile-app/articles/:id` yanıtında `videoUrl` gelir. Video kendiliğinden başlamaz; yazının görseli kapağıdır.
- İşletmenin videoları toplam 500 MB'ı geçemez (400 `VIDEO_SPACE`). Bir günden eski, hiçbir yazıda kullanılmayan video sonraki yüklemede silinir.

## İçerik

`POST /mobile-admin/contents`, `PATCH /mobile-admin/contents/:id`. Tür (`kind`) değişmez.

| Tür | Kural |
|---|---|
| `STORY` | Yeni alan `coverUrl`. Boşsa uygulamaya ilk karenin adresi `coverUrl` olarak döner |
| `SLIDER`, `POPUP` | Eskisi gibi |
| `INTRO` | Girişten önceki tanıtım. `imageUrl` zorunlu, `title`, `body`, `linkUrl`. En çok 5 etkin; altıncısı 409 `INTRO_LIMIT` |
| `ARTICLE` | Yazı. `body` HTML (düz metni en çok 30.000, etiketleriyle 100.000 karakter), `summary` (en çok 300), `imageUrl`. `startsAt` yayın tarihidir; boşsa şimdi. Okunamayan tarih 400 döner |
| `GUIDE` | "Nasıl kullanılır" rehberi. `ARTICLE` ile aynı metin, özet, görsel ve video kuralları; sırası elle verilir, `startsAt` boş kalabilir |

- PATCH bütün içeriği yazar. Yalnız `coverUrl`, `summary` ve `sortOrder` gönderilmezse eski değerinde kalır; `coverUrl` ve `summary` `null` ile silinir.
- Yazıda şu etiketler kalır: p, br, strong, em, u, ul, ol, li, h2, h3, blockquote, a (yalnız https ya da `/` ile başlayan adres). Başka etiket, nitelik, betik ve metin içi görsel atılır. Kaydın döndürdüğü `body` temizlenmiş hâlidir; düzenleyici onu göstersin.
- `GET /mobile-admin`: `contents` yalnız eski üç türü taşır. Yeni türler `intro` (sıralı), `articles` (yenisi üstte) ve `guides` (sıralı; `features.guides`) alanındadır.
- Sıralama: `PUT /mobile-admin/contents/order` `{ businessId, kind, ids }`. `kind`: STORY, SLIDER, INTRO, GUIDE. `ids` o türdeki **bütün** içerikleri taşır (kapalı olanlar dahil); eksik ya da fazlaysa 409 `CONTENT_LIST_CHANGED`, liste yenilenir.

Uygulama:

- `home.intro`: `[{ id, title, body, imageUrl, linkUrl, updatedAt }]`. Boşsa doğrudan giriş açılır. Bir kez gösterildiğini telefon tutar.
- `home.guides`: `[{ id, title, summary, imageUrl, video, updatedAt }]`, en çok 50, işletmenin sırasıyla. Metni ve videosu `GET /mobile-app/articles/:id` ile okunur. Girişten önce de gösterilir.
- Panelde altı hazır taslak vardır (`loyalty/guideDrafts.ts`): kart, hediye, kupon, masadan sipariş, ana ekrana ekleme, bildirim. Panelin diliyle dolar; kaydedilen metin çevrilmez.
- `GET /mobile-app/articles?page=1&pageSize=20` (en çok 50): `{ items: [{ id, title, summary, imageUrl, publishedAt, updatedAt }], total, page, pageSize }`.
- `GET /mobile-app/articles/:id`: aynı alanlar ve `html`. Yayında değilse 404.

## Şube bilgileri

`PUT /mobile-admin/branches/:branchId?businessId=…` yeni alanlar: `appName`, `appAddress`, `imageUrl`, `reviewUrl`. Gönderilmeyen yeni alan değişmez, `null` siler. `GET /mobile-admin/branches` bunları şubenin kendi `name` ve `address` değerinin yanında verir.

- `reviewUrl` yalnız Google adresi olur (google.com ve ülke uzantıları, g.page, maps.app.goo.gl, g.co); başkası 400.
- `GET /mobile-app/branches`: `name` ve `address` uygulama için yazılanı, boşsa şubeninkini taşır. `imageUrl` ve `reviewUrl` boşsa `null` gelir; "Yorum yaz" düğmesi o zaman gösterilmez.

## Bildirim kampanyası

Durum: taslak → (ileri tarihli) → kuyrukta → gönderiliyor → gönderildi.

| İstek | Açıklama |
|---|---|
| `POST /mobile-admin/campaigns` | Eskilere ek `imageUrl`, `audience: "MEMBERS"` ve `memberIds` (en çok 1000) |
| `GET /mobile-admin/campaigns/:id` | Kampanya ve seçilen üyeler: `members: [{ id, name, code, consent }]` |
| `GET /mobile-admin/campaigns/:id/result` | Gönderilen bildirimden sonraki 7 günde gelenler (`features.campaignResult`, `LOYALTY_MANAGE`): `{ days, running, currency, reached: { members, came, cameBefore, spend, spendBefore, opened, openedCame }, missed: { members, came, cameBefore }, unknown }`. `cameBefore` ve `spendBefore` bir hafta öncenin aynı gün ve saatleridir; 7 gün dolmadıysa ikisi de geçen süre kadardır ve `running` doğrudur. `unknown` sonucu bilinmeyen üyelerdir. Ziyaret anı adisyonun açılışıdır. Birden çok para biriminde tutarlar `null`. Taslakta 404 |
| `GET /mobile-admin/auto-rules/:kind/result` | Otomatik kuralın sonucu (`auto-rules` yanıtında `results: true`, `LOYALTY_MANAGE`). Alanlar bildirim sonucuyla aynıdır, ek olarak `sentDays: 90`: son 90 günün, üstünden 7 gün geçmiş gönderimleri sayılır. Birkaç mesaj alan üyenin ulaşan ilk mesajı sayılır, açma bilgisi de o mesajındır. Hoş geldin kuralında 7 gün, mesajın ertesi gününden (işletme saatiyle 00.00) başlar: üye mesajı aldığında masadadır. Yanıttaki `nextDay: true` bunu söyler; ekran "Mesajın gittiği gün sayılmaz." yazar. `comparable: false` (doğum günü dışındaki kurallar) ise `cameBefore` ve `spendBefore` gösterilmez: bu kurallar üyenin son gelişine göre gittiği için bir hafta öncesi kıyas olmaz |
| `PATCH /mobile-admin/campaigns/:id` | Bütün alanlar yeniden gönderilir (`imageUrl` gönderilmezse kalır). Taslak değilse 409 `CAMPAIGN_NOT_DRAFT` |
| `POST /mobile-admin/campaigns/:id/send` | `{ businessId, scheduledAt? }`. `scheduledAt` boşsa hemen. Saat dilimi yazılır (`2027-03-01T18:30:00+03:00`), gelecekte ve en çok bir yıl sonra |
| `POST /mobile-admin/campaigns/:id/unschedule` | İleri tarihliyi taslağa alır. Gönderimi başladıysa 409 |
| `DELETE /mobile-admin/campaigns/:id` | Taslak ve ileri tarihli |
| `POST /mobile-admin/audience` | `{ businessId, memberIds }` → `{ members, withDevice, selected, noConsent }` |

- Yeni ekran `state` (`DRAFT`, `SCHEDULED`, `QUEUED`, `SENDING`, `SENT`) ve `audienceType` alanına bakar. `status` ve `audience` eski ekran içindir: ileri tarihli orada "Sırada", seçilen üyeler "Bütün üyeler" görünür. Seçilen sayısı `selectedCount`.
- Zamanlayıcı dakikada bir bakar; gönderim en çok bir dakika gecikir ve her üyeye bir kez olur. O ana kadar uygulama kapatıldıysa gönderilmez, taslağa döner ve işlem kaydına yazılır (`mobile.campaign_unscheduled`, `automatic: true`).
- **Yarıda kesilen gönderim:** sunucu gönderirken kapanırsa o andaki en çok 50 üyeye yeniden gönderilmez, çünkü bildirim gitmiş olabilir. Kampanyanın `unknown` alanı bu sayıyı verir (bitişten 10 dakika sonra kesinleşir); 0'dan büyükse "… üyenin sonucu bilinmiyor" yazılsın. Gönderim kaydında yeni ekran `outcome` alanına bakar: `SENT`, `FAILED`, `NO_DEVICE`, `SENDING`, `UNKNOWN`. Eski `status` bu ikisinde `FAILED` döner, nedeni `error` alanındadır.
- **İzin:** elle seçilen üyeye yalnız ticari ileti izni varsa gider; izin gönderim anında yeniden bakılır. `noConsent` göndermeden önce gösterilsin. "Bütün üyeler", bakiye ve gelmeyenler kitlesi eskisi gibidir: telefonunda bildirimi açmış üyeye gider.
- Üye seçme listesi `GET /loyalty/members` ucudur ve sadakat izni ister.
- Tarayıcı bildirimi görseli `image` alanında gelir. Hizmet çalışanı `showNotification` seçeneklerine `image` eklemeli; eklenmezse bildirim görselsiz görünür.

## İndirim kampanyasının uygulamadaki görünümü

Kampanya (promosyon) uçlarında, `GET/POST/PUT /pos/ops/promotions…`, isteğe bağlı `app` nesnesi vardır: `{ hidden, featured, pin, text, imageUrl }`. Kasadaki kuralı değiştirmez.

- `app` gönderilmezse kayıtlı görünüm kalır. Gönderilirse içinde olmayan alan varsayılana döner (`hidden`/`featured` false, ötekiler null).
- `pin` 1-99: sabit sıra, 1 en üstte. Sıralama: sabitler, öne çıkanlar, sonra öncelik.
- `imageUrl`: yukarıdaki yüklemeyle gelen adres ya da https. Yükleme `MOBILE_CONTENT` ya da `MOBILE_NOTIFY` ister.
- `text` en çok 500 karakter, müşterinin okuduğu açıklamadır. Kampanyanın `description` alanı personel notudur ve artık uygulamada (kampanya listesi, "Kuponlarım") gösterilmez.
- `GET /mobile-app/home` `campaigns[]` ekleri: `imageUrl`, `featured`, `left` (kalan hak; sınırsızsa null), `schedule`. `hidden` olan ve hakkı biten kampanya listede yoktur. Kampanya kodu gizliyken de kasada çalışır.

## Hoş geldin bildirimi

`GET /mobile-admin/auto-rules` yanıtında `items` dışında, ayrı `welcome` alanındadır. Kaydı: `PUT /mobile-admin/auto-rules/WELCOME?businessId=…` (öteki kurallarla aynı gövde; `days` en çok 30).

- Yalnız kural açıldıktan sonra üye olana, üyelik başına en çok bir kez gider. Kural kapatılıp açılınca aradaki ve eski üyelere gitmez.
- Üye olduktan sonra `days` gün içinde bildirimi açan üyeye, `sendHour` ile 21:00 arasında bir dakika içinde gider. Otomatik bildirimi kapatan üyeye gitmez.

## Öneri

Üye:

- `POST /mobile-app/suggestions` `{ message (5-1000), branchId?, clientRequestId? }` → `{ id, createdAt }`. Aynı `clientRequestId` ile yineleme `duplicate: true` döner.
- `GET /mobile-app/suggestions` → `items: [{ id, message, createdAt, branchName, replies: [{ text, createdAt }] }]`.
- Üye başına 24 saatte 3; aşılırsa 429 `SUGGESTION_LIMIT`. `features.suggestions` false ise form gösterilmez (409 `SUGGESTIONS_OFF`). Öneri şikâyet ekranına düştüğü için satış ekranı modülü açık olmalıdır.
- Şube seçilmezse üyenin son gittiği şubeye düşer; üyeye `branchName: null` döner.
- `GET /mobile-app/extras` içindeki eski `suggestions` alanı ürün önerisidir, bununla ilgisi yoktur.

Şikâyet ekranı (`/pos/complaints/:branchId`):

- Kayıtta `fromApp: true` ise tür "Uygulama önerisi" yazılır. `source` eski ekran için `OTHER` döner.
- Ayrıntıda `memberName` ve `canReplyInApp` gelir. Yanıt: `POST …/:id/action` `{ action: "REPLY", channel: "APP", note }`. Şube açıklaması gerekmez; metin üyenin telefonuna ve uygulamasına gider. `notified: false` ise telefonunda bildirim kapalıdır, yanıtı uygulamada görür.
- Zaman çizelgesinde bu yanıtın `data.toApp` alanı true, `data.channel` alanı boştur. Başka kanaldan verilen yanıtın notu üyeye gösterilmez.
- Üye silinirse öneri kalır, kişiyle bağı kopar.

## Bilinmesi gerekenler

- Hikâyede video yoktur; yazıda vardır ("Yazının videosu").

## Eski sürüme dönüş

Önceden bir şey durdurmak gerekmez; eski panel de açılır, çünkü yeni durumlar eski sürümün tanıdığı değerlerle saklanır.

- **Seçilen üyeler:** kampanya veritabanında "bakiyesi en az 2.147.483.647" kitlesiyle durur. Eski panelde öyle görünür; "Gönder"e basılsa da kimseye gitmez. Yarım kalan gönderim kalan üyelere gitmeden biter.
- **İleri tarihli:** eski panelde taslak görünür ve kendiliğinden gitmez. "Gönder"e basılırsa hemen gider. Yeni sürüm geri geldiğinde zamanı geçmiş olanlar hemen gönderilir: gitmesi istenmeyenler dönüşten önce taslağa alınsın.
- **Öneri:** şikâyet listesinde "Diğer" görünür; yanıtı üyeye gitmez.
- **Yazının videosu:** gösterilmez. Eski sürümde görsel yüklenirse bir günden eski videolar kullanılmıyor sanılıp silinir; dönüş uzun sürecekse video yeniden yüklenir.
- **Yazı, tanıtım, hikâye kapağı, şube uygulama bilgileri, hoş geldin:** gösterilmez, veri kalır.
- **Üç yeni izin:** eski sürüm yok sayar, sayfa yine `LOYALTY_MANAGE` ile açılır.
