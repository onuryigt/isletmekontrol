# Rezervasyon, bekleme listesi ve misafir kartı: ekran sözleşmesi

Rezervasyon ve misafir şubeye aittir. Başka hesabın ya da şubenin kaydı `404`.

**Yetenek:** masa planında (`GET /pos/floor`) masaların `reservation` alanı varsa (boş da olsa) sunucu yenidir. Alan hiç yoksa sunucu eskidir, rezervasyon ekranını göstermeyin.

`K` = `/pos/terminal/reservations` (kasa oturumu) ya da `/pos/reservations/:branchId` (panel). Oturtma yalnız kasada, silme yalnız paneldedir; öteki uçlar iki yerde aynıdır.

## 1. İzinler

| İzin | Ne açar | Hazır roller |
|---|---|---|
| `POS_RESERVATION` | Bütün uçlar, misafir telefonu ve notu | Sahip, işletme müdürü, şube müdürü, vardiya sorumlusu |
| `POS_GUEST_HISTORY` | Gelmeme ve iptal sayısı, engel notu, engelleme, misafirin son 20 kaydı | Sahip, işletme müdürü, şube müdürü |
| `POS_MANAGE` (panel) | Misafir kartını silme (KVKK) | Sahip, işletme müdürü, şube müdürü |

Kasada ayrıca satış izni (`POS_SELL`) gerekir. Var olan rollere göçle yazıldı: garson atayabilen `POS_RESERVATION`, satış ekranını yöneten `POS_GUEST_HISTORY` aldı. Rezervasyon izni olmayan garson yalnız masa planındaki kısa bilgiyi görür.

**Gelmeme geçmişi izni olmayana sunucu ne gösterir**

- Misafirde `noShows`, `cancelled`, `lastNoShowAt`, `blocked`, `block` alanları hiç gelmez.
- Geçmiş iş gününde iptal de gelmeme de `CLOSED` görünür; kapanış saati, kişisi ve nedeni boştur. Aynı günün kaydı açık adıyla görünür, çünkü işareti çoğu kez kendisi koyar.
- Engelli misafire rezervasyon uyarısız açılır.

Ekran bu alanlar yokken "bilgi gizli" gibi bir şey yazmamalıdır.

## 2. Kayıt

```json
{
  "id": "…", "version": 1, "status": "CONFIRMED", "name": "Deniz Misafir", "partySize": 4, "note": null,
  "day": "2027-03-10", "time": "19:30", "startsAt": "2027-03-10T16:30:00.000Z", "endsAt": "2027-03-10T18:30:00.000Z", "durationMinutes": 120,
  "tables": [{ "id": "…", "name": "M1" }], "tableRemoved": false, "seatsShort": false, "late": false, "tableBusy": false,
  "online": false, "review": null, "reviewUrl": null, "guestUrl": null, "ticket": null,
  "guest": { "id": "…", "name": "Deniz M.", "phone": "905321112233", "note": null, "visits": 3, "lastVisitAt": "…", "member": { "id": "…", "name": "…", "code": "…" },
             "noShows": 1, "cancelled": 0, "lastNoShowAt": "…", "blocked": true, "block": { "note": "…", "at": "…", "byName": "…" } },
  "seatedAt": null, "createdAt": "…", "createdByName": "…", "updatedByName": null, "closedAt": null, "closedByName": null, "closeReason": null
}
```

| `status` | Anlamı | Masa tutar mı |
|---|---|---|
| `PENDING` | Onay bekleyen istek | Hayır |
| `WAITING` | Bekleme listesi | Hayır |
| `CONFIRMED` | Onaylı | Evet |
| `SEATED` | Oturdu, adisyonu açık | Evet |
| `COMPLETED` | Adisyonu ödendi | Hayır |
| `TICKET_CANCELLED` | Oturdu ama adisyonu iptal edildi; yeniden oturtulabilir | Hayır |
| `CANCELLED`, `REJECTED`, `NO_SHOW` | İptal, reddedildi, gelmedi | Hayır |
| `CLOSED` | Geçmiş günün iptali ya da gelmemesi (izni olmayana) | Hayır |

- `name` rezervasyonun, `guest.name` müşteri kartının adıdır; farklı olabilir.
- `tableRemoved`: ayrılan masalardan biri salon planından kaldırıldı. Başka masa verin (bölüm 5).
- `seatsShort`: masaların sandalyesi kişi sayısına yetmiyor. Yalnız uyarıdır, kayıt engellenmez.
- `late`: saatinden 15 dakika geçti, gelmedi. "Gelmedi" kendiliğinden işaretlenmez.
- `queued`: bekleme listesinden geldi; masası verildikten sonra da kalır.
- `guestUrl`: misafirin kendi sayfası (durum, sıra, saat değişikliği, iptal, ön seçim). Telefonla alınan kayıtta da gelir; gün ve saat yalnız şubenin rezervasyon sayfası açıkken değişir ve yeniden onay bekler. Panel onay, sıra, ret ve yorum iletisini bu bağlantılarla personelin WhatsApp yazışmasına hazır koyar; gönderen personeldir.
- `tableBusy`: saatine 30 dakikadan az kaldı (ya da geçti) ama masasında açık adisyon var.

## 3. Uçlar

Değiştiren her istek `clientRequestId` (UUID) taşır. Yanıt gelmezse **aynı** kimlikle yeniden gönderin: ikinci kayıt ya da adisyon açılmaz. Var olan kaydı değiştiren istek ekrandaki `version` değerini de taşır. Kimlikler büyük harfle de kabul edilir, yanıtta küçük harf döner.

| Uç | Gövde | Yanıt |
|---|---|---|
| `GET K?day=YYYY-AA-GG` | | `{ day, today, timezone, serverNow, items, requests }` |
| `GET K/:id` | | kayıt |
| `POST K` | `{ clientRequestId, name, partySize, day, time, durationMinutes?, phone?, note?, tableIds?, status?, acceptBlocked? }` | `201` kayıt |
| `PUT K/:id` | `{ clientRequestId, version, …değişenler }` | kayıt |
| `POST K/:id/confirm` | `{ clientRequestId, version, day?, time?, durationMinutes?, tableIds?, acceptBlocked? }` | kayıt |
| `POST K/:id/reject`, `/cancel`, `/no-show` | `{ clientRequestId, version, reason? }` | kayıt |
| `POST K/:id/seat` (kasa) | `{ clientRequestId, version, tableIds?, ticketId?, newTicket?, guestCount?, durationMinutes? }` | kayıt |
| `POST K/suggest` | `{ partySize, day?, time?, durationMinutes?, exceptId? }` | `{ startsAt, endsAt, tables, suggested }` |

- **Liste:** `day` verilmezse bugünün iş günü. `items` o günün bütün kayıtları, `requests` gününe bakılmadan saati geçmemiş bütün onay bekleyenlerdir. Bekleme listesi, `items` içindeki `WAITING` kayıtlarıdır; sırası `createdAt`.
- **Bekleme planı:** liste yanıtında `waiting`, yalnız bugün ve masası olan şubede; başka günde `null`, eski sunucuda yoktur. Yalnız personel içindir, misafirin sayfasına yazılmaz. Masa ayırmaz; kesin denetim masa verilirken yapılır.
  - `parties`: sıradaki her kayıt, ilk gelen önce. `tables` şimdi oturabileceği boş masalar (`minutes: 0`); boşsa `minutes` yaklaşık bekleme, 5 dakikaya yuvarlanmış; kestirilemiyorsa `null`, bir şey yazmayın. Önündekine düşen masa sonrakine önerilmez; şimdi sığmayan büyük grup küçüğün önünü kesmez ve boş masayı tutmaz. Birleşik oturan grubun bütün masaları doludur; aynı masada birden çok adisyon varsa süre en eskisinden sayılır. Ödenmiş ama temizlenecek masa 5 dakika sonraya yazılır. 2 saat içinde rezervasyonu olan masa önerilmez.
  - `walkIns`: kapıya şimdi gelen 2, 4 ve 6 kişi için sıradakilerden sonraki süre.
  - Süre, son 28 günde kapanan masa adisyonlarından okunur (10 dakika ile 6 saat arası, en az 20 adisyon): bu kadar oturmuş masalar çoğunlukla daha ne kadar oturmuş. `usualMinutes` olağan oturma süresidir.

```json
{ "waiting": { "usualMinutes": 65, "walkIns": [{ "partySize": 2, "minutes": 0 }, { "partySize": 4, "minutes": 25 }, { "partySize": 6, "minutes": null }],
  "parties": [{ "id": "…", "minutes": 0, "tables": [{ "id": "…", "name": "M2" }] }, { "id": "…", "minutes": 15, "tables": [] }] } }
```

- **Açma:** `status` verilmezse `CONFIRMED`; `PENDING` istek, `WAITING` bekleme. `WAITING` için gün ve saat gerekmez (şu an sayılır). `tableIds` boş olabilir, masa sonra verilir. İlk masa adisyonun açılacağı masadır; en çok 10 masa.
- **Güncelleme:** gönderilmeyen alan değişmez, `note` ve `phone` için `null` boşaltır. Oturan misafirde gün, saat ve masa değişmez (`409 RESERVATION_STATE`); masası adisyonun "Masa taşı" işlemiyle değişir, `durationMinutes` oturduğu andan sayılır.
- **Kaldırılmış masa:** istek yoldayken masa kaldırıldıysa gönderilen `tableIds` için `400 POS_TABLE_NOT_FOUND` döner; yeniden masa seçtirin.
- **Onay:** isteği onaylar, bekleyeni rezervasyona çevirir, yanlış kapatılanı (iptal, ret, gelmedi) geri açar. Masa yeniden denetlenir. `tableIds` verilmezse isteğin kendi masaları kalır; aralarında kaldırılmış olan varsa onay yine geçer ama yanıtta `tableRemoved: true` gelir: kaldırılan masa ayrılmış sayılmaz, personele başka masa seçtirin.
- **Gelmedi:** yalnız `CONFIRMED` ve saati gelmiş kayıtta.
- **Öneri:** `tables` her masa için `{ id, name, seats, areaId, areaName, free, occupied, dirty }`; `free` aralıkta rezervasyon yok, `occupied` şu an oturan var (açık adisyon ya da birleşik oturan grubun öteki masası), `dirty` ödenmiş ama temizlenmedi (yalnız yakın saatteki istekte); yeten temiz masa varken önerilmez. `suggested` yeten en küçük masa, yoksa aynı bölümde birlikte yeten masalar; yer yoksa `[]`. `exceptId`: düzenlenen kaydın kendi masaları boş sayılır.

**Saatler** şubenin saatidir. 00:30 takvimde ertesi gündür: `day` olarak ertesi günü gönderin. Listede ise satıştaki gibi iş gününe girer: şubenin iş günü 04:00'te bitiyorsa önceki günün listesinde görünür. Saatin ileri alındığı gece olmayan saat `400` alır. Süre gerçek dakikadır.

## 4. Oturtma ve adisyon

1. Masa boşsa yeni adisyon açılır: ad, kişi sayısı ve telefon (üyeyse üyeliği) adisyona geçer. Kasa açılışı, masalı satış gibi adisyon kuralları aynen geçerlidir ve kendi hata kodlarını verir.
2. Masada açık adisyon varsa `409 TABLE_OCCUPIED` ve `tickets: [{ id, number, tableId }]` döner. Kasiyere sorun: `ticketId` ile o adisyona bağlayın ya da `newTicket: true` ile ayrı adisyon açın (işletme masada birden çok adisyona izin veriyorsa). Bağlanan adisyonun dolu alanları değişmez. Satış yapamayan terminal (mutfak ekranı gibi) iki yolda da `403 TERMINAL_ROLE` alır.
3. Süre verilmezse rezervasyondaki süre oturduğu andan başlar ve sıradaki rezervasyona kadar **kısalır**: `endsAt` misafire söylenecek "masa şu saatte lazım" bilgisidir. Süreyi elle verirseniz kısalmaz, çakışırsa `409`.
4. Bekleyen misafir (`WAITING`) doğrudan oturtulur; onay bekleyen istek önce onaylanır.

Adisyon sonradan değişince rezervasyona ayrıca istek gerekmez, okunurken izlenir:

| Adisyonda | Rezervasyonda |
|---|---|
| Masa taşıma | Yalnız yeni masa tutulur; ayrılan masalardan birine taşındıysa hepsi kalır |
| Birleştirme | Birleştiği adisyonu ve onun masasını izler; aynı adisyondaki rezervasyonlar birbiriyle çakışmaz, süreleri uzatılabilir |
| Birleştirmeyi geri alma | Kendi adisyonuna ve masasına döner |
| Ödeme | `COMPLETED`, masalar boşalır; adisyon yeniden açılırsa `SEATED` olur |
| İptal | `TICKET_CANCELLED`, masalar boşalır, ziyaret sayılmaz |

Rezervasyonlu masaya kapıdan gelen misafir oturtulabilir, adisyon da taşınabilir: sunucu engellemez, plan uyarır.

## 5. Masa planı

`GET /pos/floor` içindeki her masada `reservation`: 3 saat içinde başlayacak ya da gecikmiş ilk onaylı rezervasyon, yoksa `null`:

```json
{ "id": "…", "name": "Deniz Misafir", "partySize": 4, "startsAt": "…", "minutesUntil": 25, "late": false }
```

Telefon, not ve engel taşımaz; planı gören herkese gelir. Rezervasyon değişince kasalara mevcut `floor` olayı gider; plan ve liste yenilenmelidir. Dakikayı `serverNow` ile güncel tutun.

**Masa kaldırma (salon planı).** Üzerinde süren ya da ileri tarihli rezervasyon olan masa kaldırılmak istenirse üç uç da (`PATCH /pos/tables/:id`, `PUT /pos/areas/:id/layout`, `PATCH /pos/areas/:id` ile `archived: true`) `409` döner:

```json
{ "code": "POS_TABLE_HAS_RESERVATION", "count": 2, "nextAt": "2027-03-10T16:30:00.000Z", "message": "…" }
```

- İleti ne yapılacağını söyler: rezervasyonlara başka masa verin ya da iptal edin. Onay alanını bilmeyen eski panelde de yol budur; rezervasyon kalmayınca masa eskisi gibi kaldırılır.
- Yeni ekran sayıyı ve en yakın saati gösterip "yine de kaldır" derse aynı isteğe `acceptReservations: true` eklenir. Açık adisyonu olan masa bununla da kaldırılamaz (`POS_TABLE_HAS_OPEN`).
- Onaylanınca rezervasyonlar iptal **olmaz**: `CONFIRMED` kalır, `tableRemoved: true` olur. Oturturken ve onaylarken kaldırılan masa sayılmaz: geriye masa kalıyorsa onunla oturtulur, kalmıyorsa oturtma `400 RESERVATION_TABLE_REQUIRED` verir ve `tableIds` ile başka masa ister. Masa geri getirilirse `tableRemoved` kendiliğinden kalkar.
- Kaldırılan masa artık planda görünmediği için rezervasyonu da planda görünmez; listeyi izleyin.

## 6. Misafir kartı

Ayrı defter yoktur: misafir, paket servisteki müşteri kartıdır (`docs/sozlesme/musteri-karti.md`). Telefon verilince kart bulunur, yoksa açılır. Kayıtlı ad değişmez. Telefonsuz rezervasyonun kartı olmaz (`guest: null`).

| Uç | Gövde | Yanıt |
|---|---|---|
| `POST K/guests/lookup` | `{ phone }` | `{ guest }`, tanınmıyorsa `{ "guest": null }` |
| `GET K/guests/:id` | | `{ guest, reservations? }` |
| `PUT K/guests/:id` | `{ note?, block? }` | aynı |
| `DELETE K/guests/:id` (panel) | | `{ id, erased: true }` |

- `reservations` (son 20 kayıt) yalnız `POS_GUEST_HISTORY` izniyle gelir.
- `block` dolu metinse misafir engellenir, `null` engeli kaldırır. İzni olmayanın gönderdiği `block` her zaman `403` alır; ekran alanı göstermemeli ve göndermemelidir.
- Engelli misafire kayıt açarken izinli kişi `409 RESERVATION_GUEST_BLOCKED` alır. Notu gösterin, onaylarsa isteği `acceptBlocked: true` ile yeniden gönderin.
- Silme (KVKK): kart, adresler, not ve engel silinir; rezervasyonlar "Silinmiş misafir" adıyla sayı olarak kalır. Engel de silindiği için kişi yeniden gelirse tanınmaz; silmeden önce bunu söyleyin. Açık rezervasyonu, siparişi ya da adisyonu olan misafir silinmez (`409 GUEST_BUSY`).
- Sadakat üyeliği ayrıdır. Aynı kişi, aynı telefon demektir: üyeye elle bağlanmış başka telefonlu kartın yalnız üyelik bağı kopar, rezervasyonu, adı ve notu kalır. Üye silinince aynı kişinin rezervasyon ve adisyondaki adı, misafir notu ve engel notu da silinir. Saati geçmemiş onaylı, bekleyen ve bekleme listesindeki kayıtları "Üyelik silindi" nedeniyle iptal edilir, masaları boşalır; oturan misafirin kaydı ve hesabı sürer: açık adisyonda ad ve etiket hemen silinir, müşteriye özel kampanya kapanışa kadar geçerli kalır, puan yazılmaz ve kimlik satışa geçmez. Üye silinirken aynı üye başka adisyona yazılıyorsa silme onu da bulur; üç denemede bitiremezse `503 BUSY` döner ve hiçbir şey silinmez, yeniden deneyin. Kasalara ayrıca olay gitmez, plan bir sonraki yenilemede güncellenir.

**Silmede ne gider, ne kalır**

| Yer | Sonuç |
|---|---|
| Rezervasyonun bugüne dek açtığı ya da bağlandığı bütün adisyonlar (iptal edilip yeniden oturtulan dahil) | Misafirin adı ve telefonunu taşıyan etiket silinir. Bağlanılan adisyonda başkasının adı ya da etiketi varsa kalır |
| Misafirin telefonu ya da aynı telefonlu üyeliğin kartı okutulmuş öteki adisyonlar | Ad ve etiket silinir; tutar ve ürünler kalır |
| Üyenin eski telefonuyla yazılmış adisyon, satış ve rezervasyonlar | Numaranın onda durduğu güne kadar olanlar silinir. Ölçü, müşterinin adisyona ya da rezervasyona **yazıldığı** andır; adisyonun açıldığı an değil. Numara sonradan başkasına geçtiyse yeni sahibinin kayıtları, puanı ve etiketi kalır |
| Silinenin adıyla yazılmış ama puanı numaranın yeni sahibine işlenmiş satış | Ad ve etiket silinir. Kimlik ve puan yeni sahibinindir, **kalır** |
| Kimin olduğu bilinemeyen kayıt: eski sürümün oturttuğu adisyon, numara değişirken açık olan başka kasa satışı, yazıldığı an saklanmadan değiştirilmiş eski rezervasyon | Numara iki kişide de durduysa **kalır**; başkasının verisi silinmesin diye |
| Misafir kartındaki not ve engel | Yazıldığı gün numara silinen üyedeyse silinir. Numara başkasına geçtikten sonra yazılan not ve engel **kalır**; ekran notu ya da engeli değiştirmeden yeniden kaydederse yazılma anı ilerlemez. Sunucu bir süre eski sürüme döndürülürse o arada yazılan notun anı eski kalabilir ve not önceki sahibininmiş gibi silinebilir. Ne zaman yazıldığı bilinmeyen not (bu alan gelmeden önceki notlar), numara başka üyede de durduysa **kalır** |
| Çevrimdışı kasadan geç gelen müşteri seçimi, silinen üyenin telefonuyla | Numara artık üyesizdir: adisyona ve satışa numaranın özeti ve maskeli telefon yeniden yazılır, **kalır**. Kart koduyla gelen seçim yazılmaz |
| Telefonu bu kaydı tutmayan sürüm çalışırken değişmiş üye (`20270301259400` göçünden önce ya da eski sürüme dönülen sürede) | Puan kazandığı ya da puanla ödediği fişler ve aynı numarayla son puan hareketine kadar yazılanlar silinir. Hiç puan hareketi yoksa eski numara bilinemez, o kayıtlar **kalır** |
| Silinenin kartı ya da telefonu seçilmiş adisyondaki ad | Silinir. Ad, adisyona bağlanan başka misafirin rezervasyonundan geldiyse kalır; iki kişinin adı aynıysa silinir |
| Müşterisi seçilmemiş adisyona elle yazılmış ad | **Kalır.** Serbest metindir, kime ait olduğu bilinemez. Silinmesi istenirse adisyonda elle boşaltılır |
| Adisyon olay kaydı: açılışta ya da sonradan elle yazılan ad, müşteri seçerken yazılan kısa ad ve maskeli telefon ("Ayşe U. · 0532 *** ** 01") | **Kalır.** Olay kaydı değiştirilemez, veritabanı güncellemeyi reddeder. Rezervasyondan açılan adisyonun açılış olayında ad yoktur, yalnız rezervasyon kimliği vardır |
| Yazdırma kuyruğundaki basılmış fiş kopyaları | **Kalır.** Üzerinde ad olabilir |
| Fatura ve öteki mali belgeler | **Kalır** (yasal saklama süresi) |

Silme ekranında "kişinin bütün izleri silindi" denmemelidir.

**Silmeden sonra adisyon**

- Uygulanmış kampanya donar: kişi başı sınır, müşteri türü ve "müşteri gerekli" koşulu yeniden sorulmaz. Adisyon açıkken ya da kapanıp yeniden açılınca toplam bu yüzden artmaz. Ürün, saat, alt tutar ve toplam kullanım sınırı koşulları sürer; koşulu tutmayıp düşen kampanya kapanmış ve yeniden açılmış adisyonda geri gelmez. Çevrimdışı kasanın sınırlı otomatik kampanyayı düşürme kuralı değişmez.
- Kişi başı sınır, hak ödeme alınırken sayıldığı için birden çok açık adisyonda aşılabilir: üyenin indirimli birkaç açık adisyonu varken üye silinirse hepsi indirimi korur. Üye silmek sadakat yönetme yetkisi ister.
- Sadakat teklifi (`GET /pos/tickets/:id/loyalty`) bu adisyonda `member: null` döner, puanla ödeme `400 LOYALTY_NO_MEMBER` alır ve müşteri kartı gelmez; numaranın yeni üyesi olsa da. Yeni üye kasada seçilirse adisyon onundur.
- Müşteri boşaltılırsa ya da yeni müşteri seçilirse donma biter, kampanyalar yeni duruma göre hesaplanır.
- Silinmiş üyenin kart koduyla gelen müşteri seçimi (geç gelen çevrimdışı komut dahil) kabul edilir ama kimlik yazılmaz; adisyon müşterisiz görünür.
- Masadaki adisyona yeni misafir oturtulur ya da uygulamadan sipariş bağlanırsa silinmiş kimlik boş sayılır, yeni kişininki yazılır ve kampanyalar yeni kişiye göre yeniden hesaplanır (toplam değişebilir). Ödeme alınmışsa kimlik ve toplam değişmez.
- Kapanmış adisyonun puanı, numara sonradan başkasına geçse de kazanan üyede kalır: iade ve yeniden açma onun puanını düzeltir, yeni sahibine geçmez. Yeniden açılan adisyonda müşteri yeniden seçilirse ya da numaranın bugünkü sahibi kendi puanıyla öderse adisyon onundur. Yeniden açılan adisyonun sadakat kartı numaranın bugünkü sahibini gösterir; kasiyer müşteriyi yeniden seçmezse ve puanla ödeme olmazsa kazanım yine eski sahibinindir. Kazanımı başka üyede duran kaydın kimliğine silme dokunmaz.

### Son 90 günün sonucu (yalnız panel)

`GET /pos/reservations/:branchId/results` `POS_GUEST_HISTORY` de ister; yoksa `403 GUEST_HISTORY_NOT_ALLOWED`. Gün listesinde `results: true` varsa uç vardır ve kişi okuyabilir.

- `came`, `guests`, `noShow`, `lostGuests`, `cancelled`: rezervasyon ve kişi sayısı. Adisyonu iptal edilen oturma, ret ve bekleyen istek sayılmaz. `unmarked`: bitişi geçtiği hâlde sonucu işaretlenmemiş onaylı kayıt; orana girmez. Sonuçlananların beşte birini geçerse `measured: false` olur: gelmeme oranı gösterilmez, `worst` boştur.
- `worst`: gelmeme oranı genel oranın en az 1,5 katı olan gruplar (en az 10 sonuçlanmış kayıt ve 3 gelmeme, en çok 4 grup; rastlantıyla çıkma olasılığı %10'un bakılan grup sayısına bölümünü aşan yazılmaz). `kind`: `LEAD` (kaç gün önce alındı: `SAME`, `NEAR` 1–2, `WEEK` 3–6, `LONG` 7+), `SOURCE` (`ONLINE`, `STAFF`), `PARTY`, `DAY` (iş günü, 1 pazartesi), `HOUR` (şubenin saati).
- `queue`: bekleme listesi ayrı sayılır: oturan, oturmadan çıkan, süresi geçtiği hâlde işaretlenmemiş (`unmarked`), beklemenin ortancası (dakika). Hiç yoksa `null`.
- `spend`: `SALES_VIEW` yoksa `null`. Kişi sayısı yazılmış ödenmiş masaların iade düşülmüş tutarı ve kişisi; `other*` rezervasyonsuz masalar (bekleme listesinden oturanlar dahil).
- `calls`: önümüzdeki 7 günde rezervasyonu olan, bu şubede daha önce gelmemiş misafirler, en yakın 30; toplamı `callCount`.

## 7. Hatalar

| Kod | Durum | Ne yapmalı |
|---|---|---|
| `RESERVATION_CONFLICT` | 409 | `conflicts: [{ reservationId, tableId, tableName, startsAt, endsAt }]`; başka masa ya da saat önerin |
| `RESERVATION_VERSION_CONFLICT` | 409 | Başkası değiştirdi; kaydı yenileyin (`version` günceldir) |
| `RESERVATION_STATE` | 409 | Durum bu işleme uygun değil; listeyi yenileyin |
| `RESERVATION_NOT_DUE` | 409 | "Gelmedi" için saati gelmedi ya da oturtmaya bir günden çok var |
| `RESERVATION_GUEST_BLOCKED` | 409 | Uyarıyı gösterin, `acceptBlocked` ile yineleyin |
| `RESERVATION_REQUEST_USED` | 409 | Yeni `clientRequestId` üretin |
| `TABLE_OCCUPIED`, `TICKET_LOCKED`, `TICKET_CLOSED` | 409 | Adisyon hataları; ilki için bölüm 4 |
| `GUEST_BUSY` | 409 | Açık rezervasyonu, siparişi ya da adisyonu var, silinmez |
| `GUEST_CHANGED` | 409 | Misafir kartı aynı anda silindi; aynı isteği yeniden gönderin |
| `POS_TABLE_HAS_RESERVATION` | 409 | Masa kaldırma; bölüm 5 |
| `TEXT_INVALID` | 400 | `field` alanında kaydedilemeyen karakter var |
| `TERMINAL_ROLE` | 403 | Bu terminal satış yapamaz |
| `RESERVATION_TIME_REQUIRED`, `RESERVATION_TIME_INVALID`, `RESERVATION_PAST` | 400 | Gün ve saat alanında gösterin |
| `RESERVATION_TABLE_REQUIRED`, `RESERVATION_TICKET_NO_TABLE`, `POS_TABLE_NOT_FOUND` | 400 | Masa seçtirin |
| `RESERVATION_NOT_ALLOWED`, `GUEST_BLOCK_NOT_ALLOWED` | 403 | İzin yok |
| `RESERVATION_NOT_FOUND`, `GUEST_NOT_FOUND` | 404 | |

## 8. Misafirin internet sayfası

Şube başına herkese açık bir sayfa. Misafir kişi, gün ve boş saat seçer, ad ve telefonla istek bırakır. İstek `PENDING` açılır, **masa tutmaz**; personel onaylayınca kesinleşir. Masası seçilmeden onaylanan rezervasyon da boş saat hesabında yer tutar: kişi sayısına yetecek masalar onun için ayrılmış sayılır. Sayfa kapalı gelir. Listede bu kayıtlarda `online: true` vardır.

**Ayar (panel).** `GET` ve `PUT /pos/reservations/:branchId/page`. Okumak `POS_RESERVATION`, değiştirmek `POS_MANAGE` ister (`canEdit`).

| Alan | Sınır | İlk değer |
|---|---|---|
| `enabled` | | `false` |
| `stepMinutes` | 15, 30, 60 | 30 |
| `noticeMinutes` (en az kaç dakika önce) | 0-10080 | 60 |
| `daysAhead` | 1-180 | 30 |
| `maxParty` | 1-50 | 8 |
| `durationMinutes` | 30-480 | 120 |
| `lastMinutes` (son saat kapanıştan ne kadar önce) | 0-360 | 60 |
| `phone`, `note` (sayfada herkes görür) | 20, 300 harf | `null` |
| `queue` (kapıdaki misafir sıraya karekodla girer) | isteğe bağlı; gönderilmezse değişmez | `false` |

`PUT` bütün alanları ve `version` değerini taşır; hiç kaydedilmemişse `0`. Arada değiştiyse `409 RESERVATION_PAGE_CHANGED`. Yanıtta `url` (imzalı, değişmez) ve `tables` (masa sayısı; `0` ise saat önerilemez) da gelir.

**Misafir uçları (oturumsuz).** `P` = `/public/rezervasyon`

| Uç | Yanıt |
|---|---|
| `GET P/:token` | `{ businessName, branchName, phone, address, timezone, today, lastDay, closedDays, maxParty, note, acceptsEmail? }` |
| `GET P/:token/slots?day=&partySize=` | `{ day, times: ["19:00", …] }` |
| `POST P/:token` `{ clientRequestId, day, time, partySize, name, phone, note?, email? }` | istek |
| `GET P/sira/:token` | `{ businessName, branchName, phone, maxParty, waiting }` |
| `POST P/sira/:token` `{ clientRequestId, name, phone, partySize }` | istek (`queue` ile) |
| `GET P/istek/:ref`, `POST P/istek/:ref/cancel` | istek: `{ ref, status, day, time, partySize, businessName, branchName, phone, canCancel, canChange, page?, queue?, tableReady?, emailUpdates, canReview, review }` |
| `GET P/istek/:ref/takvim.ics` | onaylanan rezervasyonun takvim dosyası; öteki durumlarda `409 RESERVATION_STATE` |
| `GET P/istek/:ref/slots?day=&partySize=` | `{ day, times }`; değiştirilen rezervasyonun kendi masası boş sayılır, saat kaydın süresiyle (sayfanınkinden uzunsa) aranır. Kendi saati aralığa uymasa da listededir, kalabalık artmıyorsa hep durur. Değişince uzun süre kısalmaz |
| `POST P/istek/:ref/change` `{ day, time, partySize }` | istek. Aynı saatte daha az kişi onayı bozmaz. Öteki değişiklik kaydı `PENDING` yapar, masasını boşaltır ve personele haber verir. Aynı değerler yeniden gelirse bir şey yazılmaz. `canChange` yoksa ya da `false` ise `409 RESERVATION_STATE`; `page` boş günlerin okunduğu sayfanın anahtarıdır |
| `POST P/istek/:ref/review` `{ stars: 1-5, comment? (en çok 500 harf) }` | istek |

- **Boş saat:** çalışma saati, özel gün ve tatil kuralı içinde, kişi sayısına masa (gerekirse birleşik masa) bulunan saat. Onay bekleyen istekler masayı dolu saymaz. Çalışma saati girilmemişse ciro hedefinin saatleri, o da yoksa 09:00-23:00.
- **Sızdırmama:** yanıtta masa adı (masası hazır olan sıradaki misafirin kendi masası dışında), müşteri kartı ve engel yoktur; engelli misafir de aynı yanıtı alır, izinli personel listede görür. "Gelmedi" misafire `CLOSED` görünür.
- **Sınırlar:** bir telefonun en çok 3, şubenin en çok 100 bekleyen internet isteği olur (`409 RESERVATION_TOO_MANY`). Adres ve telefon başına istek hızı da sınırlıdır.
- **Kapanınca:** ayar, modül, şube kuralı ya da abonelik kapalıysa `403 RESERVATION_PAGE_CLOSED`. Daha önce istek bırakan misafir kendi isteğini yine görür ve iptal eder.
- **Sıra:** bekleme listesindeki misafirin sayfasında `queue: { ahead }` (o günün listesinde önünde kaç kayıt var), masası verilip boşalınca `tableReady: { name }` gelir. Masasız onaylandıysa, verilen masada açık adisyon varsa ya da saati 15 dakika içindeyse `tablePending: true` gelir: misafir masaya çağrılmaz, sayfa yenilenmeyi sürdürür. Süre tahmini yapılmaz, başkasının adı söylenmez. `status` eski sayfa için `PENDING` kalır; önceki günden kalan kayıt `CLOSED` yazar (gün dönüşü seçilmemiş şubede gece yarısından önceki 6 saat sürer). Personel yalnız WhatsApp'tan "masa hazır" yazar ama masa vermezse sayfa sırada göstermeyi sürdürür. İnternet sayfası kapalı olsa da açılır; bağlantıyı personel WhatsApp yazışmasından gönderir ya da misafir karekodla kendisi girer. Başka güne çevrilen kayıt sıradan rezervasyon gibi görünür.
- **Karekodla sıraya girme:** ayar `queue`; yanıtta `queueUrl` ve `queueQr` (PNG) gelir. `enabled` kapalıyken de çalışır, modül ve abonelik yine aranır (`403 RESERVATION_QUEUE_CLOSED`). Karekod internet sayfasıyla aynı imzalı anahtarı taşır; bağlantıyı bilen kapıda olmadan da sıraya girebilir ve bir telefonun sırada olup olmadığını anlayabilir (telefon başına saatte 6 deneme). Aynı telefon o gün sırada, masası verilip henüz oturmadıysa da, bir kez durur (`409 RESERVATION_ALREADY_WAITING`; bağlantı yanıtta söylenmez), listede en çok 100 kişi bekler. Kayıt `WAITING`, `online: true`, `queued: true` açılır; ayrı bildirim gitmez, liste yenilenir.
- **Ziyaret sonrası yorum:** misafir oturtulduktan sonra 30 gün boyunca kendi bağlantısından bir kez puan ve yorum bırakır (`canReview`). Aynı istek yeniden gelirse kayıtlı yorum döner. Personel kaydında `review: { stars, comment, at }`; yorum yoksa `reviewUrl` misafire gönderilecek bağlantıdır (telefonla alınan kayıtta da vardır). Misafir kartı silinince yorum metni silinir, puan sayı olarak kalır. Sayfa kapansa da eski ziyaretin yorumu yazılır.
- **E-posta (isteğe bağlı):** sunucuda e-posta gönderimi kurulu ve zamanlayıcı açıksa (`POS_TILL_WARN_INTERVAL_MINUTES`, kasa uyarılarıyla ortak) sayfa `acceptsEmail: true` döner ve adres sorulur; kurulu değilse alan gelmez, gönderilen adres saklanmaz. Bu aralıkla duruma bakılır ve misafire, isteği bıraktığı dilde yazılır: onay, işletmenin reddi ya da iptali, onaydan sonra gün, saat ya da kişi değişikliği, başlangıca 24 saat kala hatırlatma. Son 24 saatte onaylanan rezervasyona ayrıca hatırlatma gitmez; misafirin kendi iptali, masa ve not değişikliği yazılmaz. Onay ve değişiklikte takvim dosyası eklidir. Gönderilemeyen e-posta 1, 5, 30 ve 120 dakika sonra yeniden denenir. Misafirin yazdığı ad ve not e-postaya girmez (adres başkasının olabilir). Adres şifreli durur, personele gösterilmez; ziyaretten bir gün sonra ve misafir silinince silinir.
- **Bildirim:** yeni istek, misafirin iptali ve ziyaret puanı (yorum metni yazılmaz), `POS_RESERVATION` izni olanlara gider ("Rezervasyon istekleri" başlığından kapatılır). Telefon yazılmaz.

| Kod | Durum | Ne yapmalı |
|---|---|---|
| `RESERVATION_SLOT_TAKEN` | 409 | Saatleri yenileyin, başka saat seçtirin |
| `RESERVATION_PARTY_TOO_BIG` | 400 | En çok kişi sayısını gösterin |
| `RESERVATION_LINK_INVALID` | 403 | Bağlantı bozuk |
| `RESERVATION_REVIEWED` | 409 | Yorum zaten yazılmış; sayfayı yenileyin |
| `RESERVATION_REVIEW_CLOSED` | 409 | Ziyaret yok ya da 30 günü geçti |

## 9. Sonra

- Ön ödeme yoktur; ödeme kuruluşu sözleşmesi gerekir.
- Misafire SMS ve "masanız hazır" iletisi gönderilmez; personelin telefonla aldığı kayıtta e-posta sorulmaz.
- Gecikme (15 dk) ve planda görünme (3 saat) sabittir. Personelin açtığı kayıtta süre verilmezse 120 dakikadır.
- Yorum bağlantısı misafire kendiliğinden gönderilmez; internetten isteyen kendi sayfasında görür, ötekine personel gönderir.
