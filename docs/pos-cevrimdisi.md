# Satış ekranında çevrimdışı çalışma (POS-10a, POS-10b)

> Durum: POS-10a (kalıcı kuyruk, bağlantı göstergesi, çevrimdışı açılış,
> çevrimdışı PIN, çakışma ekranı, test kipi) bu belgeyle gelir. POS-10b
> (çevrimdışı nakit ödeme, yazdırma kuyruğu sözleşmesi, raporda işaret)
> ayrı PR'dır; ilgili bölümler "POS-10b" diye işaretli.

Ürün sahibinin isteği: "internet çekerse patlamayalım". Hedef: bulut kipinde
(yerel sunucu olmadan) internet kesikken satış sürer; bağlantı gelince hiçbir
işlem çift yazılmaz ve hiçbir işlem sessizce kaybolmaz; kasiyer her an ne
olduğunu görür.

## 1. Bileşenler

| Parça | Yer | Görev |
| --- | --- | --- |
| Yerel depo | `apps/web/src/pages/pos/offline/idb.ts` | IndexedDB `ik-pos` (yoksa bellek). Depolar: `outbox`, `snapshots`, `pins`, `meta`, `synclog`. |
| Kalıcı kuyruk | `offline/outbox.ts` | Komutlar sırayla, `clientOpId` ile; sayfa yenilense/tarayıcı kapansa da kalır. |
| Eşitleyici | `offline/sync.ts` | Bağlantı varken kuyruğu adisyon adisyon, sırayla gönderir (`POST /pos/replay`); geçici kalem kimliklerini sunucununkilerle eşler; 409'da yeniden uygular (rebase); uygulanamayanı çakışma listesine koyar. |
| Yeniden uygulama kuralı | `offline/rebase.ts` | Saf işlev: güncel adisyon + bekleyen komut → yeniden gönder ya da çakışma (neden + seçenekler). |
| Bağlantı izleyici | `offline/connectivity.ts` | `navigator.onLine` + `GET /api/health` yoklaması + canlı akış durumu + gerçek isteklerin sonucu → Çevrimiçi / Bağlantı zayıf / Çevrimdışı. |
| Çevrimdışı PIN | `offline/offlinePin.ts` | PBKDF2 ile tuzlu, yavaş özet; personel oturum jetonu AES-GCM ile PIN'den türeyen anahtarla sarılı. |
| Anlık görüntüler | `offline/snapshots.ts` | Terminal bilgisi, satış paketi, ayarlar, masa planı, açık adisyonlar, işlem ayarları. |
| Eşitleme günlüğü | `offline/syncLog.ts` | Ne zaman koptu, kaç işlem kuyruklandı, ne zaman gönderildi, çakışma. Bağlantı gelince sunucuya rapor. |
| Sunucu | `apps/api/src/pos/offline.*` | İstemci kimlikli adisyon açma, toplu yeniden oynatma, eşitleme raporu, terminal `lastSyncAt`. |

## 2. Kuyruk sözleşmesi

Kuyruk kaydı (`OutboxEntry`):

```ts
{
  seq: number;              // IndexedDB sıra numarası (gönderim sırası)
  opId: string;             // clientOpId (UUID v4), kuyruğa girerken bir kez
  terminalId: string;
  ticketId: string;         // istemci kimlikli adisyon da olabilir
  kind: 'OPEN' | 'COMMAND';
  open?: { id: string; tableId?: string; guestCount?: number; customerName?: string; tempNumber: number };
  cmd?: TicketCommand;
  base?: { lineId?: string; quantity?: number; note?: string | null }; // rebase için komut anındaki hal
  membershipId: string; staffName: string;
  createdAt: string;        // cihaz saati (ISO)
  state: 'queued' | 'sending' | 'conflict' | 'auth';
  attempts: number; lastError?: { status: number; code?: string; message: string };
}
```

- Her komut önce kuyruğa yazılır (IndexedDB), sonra gönderilir. Çevrimiçiyken
  gecikme bir IndexedDB yazımıdır (ms).
- Ağ hatası ya da 5xx: kayıt silinmez, `queued` kalır; artan beklemeyle
  (1, 2, 4 … 30 sn) ve bağlantı geri gelince hemen yeniden denenir. AYNI
  `clientOpId` gider; sunucu tekrarı tek uygular (`duplicate: true`).
- Ekranda kuyruktaki kalem "Kuyrukta" rozetiyle durur; gönderildiğinde rozet
  kalkar.
- Sıra: aynı adisyonun komutları sırayla; bir adisyonda çakışma varsa o
  adisyonun sonraki komutları bekler, diğer adisyonlar sürer.
- Sınırlar: en çok **500** kayıt; %80'de uyarı; doluyken yeni komut kabul
  edilmez ("Kuyruk dolu: bağlantı gelene kadar yeni işlem eklenemez") —
  mevcut kayıtlar asla atılmaz. Çevrimdışı satış süresi işletme ayarıdır
  (varsayılan **240 dk**, 30–720); dolunca yeni adisyon açılmaz, mevcut
  kuyruk korunur. Kayıt yaşı oturum süresini (12 sa) geçerse gönderim için
  personelin PIN'i istenir (`auth`).

## 3. Yeniden uygulama (409) kuralları

| Komut | Sunucuda değişmişse | Sonuç |
| --- | --- | --- |
| `ADD_ITEM`, `SET_CUSTOMER`, `SET_TICKET_NOTE` gibi eklemeli komutlar | Sürüm farklı | Güncel sürümle yeniden gönderilir. |
| `SET_QUANTITY`, `UPDATE_LINE`, `SET_NOTE`, `REMOVE_LINE` | Hedef kalem duruyor ve komut anındaki hali (`base`) değişmemiş | Yeniden gönderilir. |
| Aynı | Hedef kalem silinmiş/kayda geçmiş/hali değişmiş | Çakışma: "Kalem başka cihazda değişti." Seçenek: *Benim değişikliğimi uygula* (güncel halin üzerine) / *Sunucudakini koru*. |
| Her komut | `TICKET_CLOSED` | Çakışma: "Adisyon başka cihazda kapandı/iptal edildi." Seçenek: *Kuyruktaki ürünleri yeni adisyona aktar* / *Vazgeç*. |
| Her komut | `TICKET_LOCKED` (başka personelin kirası) | Çakışma: "Adisyonu X (Y cihazında) düzenliyor." Seçenek: *Devral* (yetkiliyse) / *Yeni adisyona aktar* / *Vazgeç*. |
| `OPEN` masaya | `TABLE_OCCUPIED` | Çakışma: "Masa başka cihazda açıldı (#N)." Seçenek: *Masadaki adisyona ekle* / *Ayrı adisyon aç* (çoklu adisyon açıksa) / *Vazgeç*. |
| Her komut | 400 (ürün silinmiş, seçim geçersiz) | Çakışma: sunucunun mesajı. Seçenek: *Vazgeç*. |
| Her komut | 401 oturum | `auth`: personelin PIN'i istenir, sonra sürer. |

"Vazgeç" bile kayda geçer (eşitleme günlüğü: kim, ne zaman, hangi işlem).

## 4. Bağlantı durumu

- **Çevrimdışı:** `navigator.onLine === false` ya da sağlık yoklaması art
  arda 2 kez başarısız (yoklama 1,5 sn arayla; herhangi bir API isteği ağ
  hatası alınca hemen yoklanır). "Wi-Fi var internet yok" ≤ 5 sn'de yakalanır.
- **Bağlantı zayıf:** yoklama başarılı ama yavaş (> 2 sn), ya da son 30 sn'de
  ağ hatası + başarı karışık, ya da canlı akış koptu ama yoklama başarılı.
- **Çevrimiçi:** yoklama hızlı ve canlı akış bağlı.
- Üst çubukta her zaman küçük gösterge (simge + metin; yalnız renge dayanmaz,
  `role="status"`), kuyrukta işlem varsa "Kuyrukta N işlem" sayacı. Göstergeye
  dokununca **Bağlantı** paneli: durum, kuyruk, çakışmalar, eşitleme günlüğü,
  "Şimdi gönder", yönetici için "Çevrimdışını dene".

## 5. Çevrimdışı açılış

- `sw.js`: `/satis` gezinmesinde ağ yoksa önbellekteki `index.html`;
  `/assets/*` önbellekten; kurulumda `index.html`'in bağladığı varlıklar ve
  satış ekranı parçaları önceden önbelleğe alınır. `/api` hâlâ önbelleğe
  alınmaz (kişisel veri tarayıcı önbelleğinde tutulmaz; veri IndexedDB'de).
- Açılışta `GET /pos/terminal` ağ hatası verirse terminal bilgisi, ayar,
  personel listesi, satış paketi, masa planı ve açık adisyonların son hali
  IndexedDB'den gelir ve ekran **çevrimdışı kip** ile açılır (hata ekranı
  yerine). Kesikken "Eşlemeyi kaldır" görünmez/kapalıdır.

## 6. Çevrimdışı PIN (güvenlik tasarımı)

- Yalnız **bu cihazda daha önce çevrimiçi PIN girişi yapmış** personel
  çevrimdışı girebilir. Çevrimiçi başarılı girişte cihazda kayıt oluşur:
  `salt` (16 bayt rastgele), `iterations` (PBKDF2-SHA-256, 210 000),
  türetilen 512 bitin ilk yarısı **doğrulayıcı** (saklanır), ikinci yarısı
  **AES-GCM anahtarı** (saklanmaz). Sunucudan gelen personel oturum jetonu
  bu anahtarla şifrelenip saklanır. Düz PIN ve düz jeton saklanmaz.
- Çevrimdışı girişte PIN aynı tuz ve sayıyla türetilir; doğrulayıcı sabit
  süreli karşılaştırılır; jetonun şifresi çözülür (AES-GCM doğrulama etiketi
  ikinci denetimdir). Kuyruğa yazılan işlemler bu jetonla gönderilir; jeton
  süresi (12 sa) dolmuşsa işlem `auth` durumunda bekler, bağlantı gelince
  personel PIN girer.
- Yanlış deneme sınırı sunucuyla aynı: **5** hatalı denemede o kişinin
  çevrimdışı girişi **15 dk** kilitlenir (sayaç IndexedDB'de, sayfa yenileme
  sıfırlamaz). Kayıt son çevrimiçi girişten **7 gün** sonra geçersizdir.
  PIN sunucuda değişirse eski jeton sunucuda reddedilir (PIN sürümü); bir
  sonraki çevrimiçi girişte kayıt yenilenir.
- Hareketsizlik kilidi kesikken oturumu silmez; kilit ekranına düşer. Aynı
  kişi PIN'iyle açar; başka kişi kendi kaydıyla girer. Aynı kişinin
  çevrimdışı denemeleri sırayla değerlendirilir (aynı anda gelen tahminlerin
  her biri sayaca yazılır).
- **Ne nerede saklanır (POS-10a):**

  | Yer | İçerik | Ömür |
  | --- | --- | --- |
  | IndexedDB `ik-pos` / `pins` | Kişi başına: ad, baş harfler, terminal, tuz, tur sayısı, doğrulayıcı (256 bit), AES-GCM `iv` ve **şifreli** jeton, jetonun bitişi, son çevrimiçi giriş, hatalı deneme sayacı, kilit bitişi. Düz PIN ve düz jeton YOK. | 7 gün (son çevrimiçi girişten); eşleme kaldırılınca silinir. |
  | IndexedDB `outbox` | Kuyruk kayıtları: komut, adisyon, `membershipId`, personel adı, zaman, durum. **Jeton yok.** | Sunucu uygulayana ya da kişi vazgeçene kadar. |
  | IndexedDB `snapshots`, `meta`, `synclog` | Son bilinen haller (terminal, personel listesi, ayar, katalog, masa planı, açık adisyonlar), geçici numara sayacı, eşitleme günlüğü. | Tazelenerek; eşleme kaldırılınca silinir. |
  | sessionStorage `ik.pos.session` | O an girişli personelin oturumu (düz jeton; POS-1'den beri). | Sekme kapanınca ya da kilitlenince silinir. |
  | sessionStorage `ik.pos.tokens` | Kuyrukta gönderilmeyi bekleyen işi olan personelin düz jetonu (kuyruğu onun adına göndermek için). | Kilitte ve her eşitleme sonunda kuyrukta işi kalmayanınki silinir; sekme kapanınca hepsi gider (sonra işlemler `auth`: PIN istenir). |
  | localStorage `ik.pos.terminal`, `ik.pos.package` | Cihaz anahtarı, son satış paketi (POS-1'den beri). | Eşleme kaldırılana kadar. |
- Sınır (dürüst not): 4–6 haneli PIN'in arama uzayı küçüktür; cihazın
  IndexedDB'si ele geçirilirse PBKDF2 yalnız yavaşlatır. Bu yüzden saklanan
  jeton kısa ömürlüdür (12 sa), yalnız bu terminalde geçer (jeton terminal
  kimliği taşır) ve eşlemesi kaldırılan terminalde hiçbir işe yaramaz.

## 7. Sunucu uçları

- `POST /pos/tickets` gövdesine isteğe bağlı `id` (UUID v4, istemci üretir),
  `offline: true`, `clientAt` (ISO), `tempNumber`. Aynı `clientOpId` ile
  ikinci istek aynı adisyonu döner; aynı `id` başka işlemle gelirse 409.
- `POST /pos/tickets/:id/commands` gövdesine isteğe bağlı `offline`, `clientAt`.
- `POST /pos/replay` `{ ops: [{ kind: 'OPEN', body } | { kind: 'COMMAND', ticketId, body }] }`
  (en çok 100): sırayla uygulanır; her biri için `{ opId, status: 'ok' | 'duplicate' | 'error' | 'skipped', ticket?, error? }`.
  Bir adisyonda hata olunca aynı adisyonun sonraki işlemleri `skipped`.
- `POST /pos/terminal/sync-reports`: eşitleme raporu (kopma/dönüş zamanı,
  kuyruklanan/gönderilen/çakışan sayısı, test kipi mi); `PosTerminal.lastSyncAt`.
- Adisyon ve olaylarda `offline` işareti (POS-10b raporlarda gösterir).

## 8. Kesikken açık / kapalı işlemler

| İşlem | Kesikken | Not |
| --- | --- | --- |
| Ürün ekleme (seçenek, porsiyon, set menü, not), adet, kalem notu, taslak kalem silme | Açık | Kuyruğa girer. |
| Hızlı satış adisyonu açma, masa açma (kişi sayısı, müşteri adı) | Açık | İstemci kimliği + geçici numara (Ç-1, Ç-2 …); dönüşte sunucu numarası. |
| Adisyonu bekletme, başka açık adisyona geçme | Açık | Son bilinen haller. |
| PIN ile giriş, kilit | Açık | Yalnız cihazda önceden girmiş personel. |
| Nakit ödeme ve adisyon kapama | POS-10b | Kuyruğa girer; para üstü cihazda. |
| Kart, terminal, yemek kartı, cari, sadakat ödemesi | Kapalı | Sunucu/cihaz doğrulaması ister. |
| Ödeme silme, iade, adisyon iptali | Kapalı | Kuyruğa yazılmaz. |
| İkram, iptal/zayi, indirim, fiyat değiştirme, servis ücreti | Kapalı | Onay ya da sunucu kuralı ister (uzaktan onay yok). |
| Masa taşıma/birleştirme, kalem taşıma, garson atama | Kapalı | İki adisyonu birlikte değiştirir. |
| Tükendi işaretleme, masa temizleme | Kapalı | Diğer cihazları etkiler. |
| Eşlemeyi kaldırma | Kapalı | Kesikken cihaz kilitlenmesin. |

Kapalı düğmeler görünür ama devre dışıdır ve "İnternet gerekli" etiketi taşır.

## 9. Kardo ile karşılaştırma

Kardo bulut kipinde istemci kuyruğu yoktur; kesikken satış durur, ödeme
yanıtı kaybolursa istemci bilmez (`K pos/14:92`, `K kod/C:281`). Ayrı yerel
ağ sunucusu kipi (KardoOffline) vardır; o kipte yazdırma kuyruğu kalıcıdır
(`K kod/C:16-19, 85-98`). Bizim fazlamız: bulut kipinde kesintisiz satış,
kalıcı kuyruk ve sayacı, üç durumlu gösterge, çakışma ekranı, çevrimdışı
PIN, test kipi ve eşitleme günlüğü.
