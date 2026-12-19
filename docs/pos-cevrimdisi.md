# Satış ekranında çevrimdışı çalışma (POS-10a, POS-10b)

> Durum: POS-10a (kalıcı kuyruk, bağlantı göstergesi, çevrimdışı açılış,
> çevrimdışı PIN, çakışma ekranı, test kipi) ve POS-10b (çevrimdışı nakit
> ödeme ve kapama, "sonra eşle" kart, ödeme çakışması ve kasa farkı, kasa /
> gün sonu mutabakatı, yazdırma kuyruğu sözleşmesi, raporda işaret) bu
> belgede. POS-10b bölümleri §14–§20.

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
  maybeSent?: boolean;      // gönderim denendi: yanıt kaybolmuş olabilir (aşağıya bakın)
}
```

Kayıtta personel jetonu tutulmaz (bkz. §6 "Ne nerede saklanır").

- Her komut önce kuyruğa yazılır (IndexedDB), sonra gönderilir. Çevrimiçiyken
  gecikme bir IndexedDB yazımıdır (ms).
- Ağ hatası ya da 5xx: kayıt silinmez, `queued` kalır; artan beklemeyle
  (1, 2, 4 … 30 sn) ve bağlantı geri gelince hemen yeniden denenir. AYNI
  `clientOpId` gider; sunucu tekrarı tek uygular (`duplicate: true`).
- Ekranda kuyruktaki kalem "Kuyrukta" rozetiyle durur; gönderildiğinde rozet
  kalkar.
- **Gönderilmiş olabilir:** her gönderimden önce kayda `maybeSent` yazılır.
  Yanıtı kaybolmuş (zaman aşımı, sayfa yenileme) bir eklemenin kalemi
  silinirse ekleme yerelde atılmaz; arkasına `REMOVE_LINE` kuyruklanır. Böylece
  sunucuda ekranda görünmeyen kalem kalmaz.
- **Geçici kalem kimlikleri:** sunucu her `ADD_ITEM` yanıtında (tekrar
  yanıtında da, olay kaydından) oluşturduğu/birleştirdiği kalemlerin
  kimliklerini `addedLineIds` ile döner; kuyruktaki sonraki komutların
  `tmp-…` kimlikleri bunlarla yeniden yazılır. Eski sunucuda yalnız bir önceki
  sürümle tam fark alınabiliyorsa eşlenir; değilse çakışma çıkar (yanlış kalem
  asla düzenlenmez).
- **Tek gönderen:** aynı cihazdaki sekmeler `navigator.locks`
  (`ik-pos-outbox`) ile tek gönderende buluşur; silinmiş kayıt güncellemeyle
  geri gelmez. "Yeni adisyona aktar" gibi taşımalar tek IndexedDB işleminde
  yazılır.
- Yalnız çevrimiçi komutlar (ödeme, ikram, iptal, indirim, taşıma …) kuyruğa
  girmez; o adisyonun kuyruğu boşalınca bellekteki eski yolla (3 deneme, aynı
  `clientOpId`) gönderilir. Kesikken "İnternet gerekli: …" ile reddedilir.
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
| Aynı | Hedef kalem silinmiş ya da hali değişmiş | Çakışma: "Kalem başka cihazda değişti." Seçenek: *Benim değişikliğimi uygula* (komut olduğu gibi güncel sürüme gönderilir: adet mutlak değerdir, son yazan kazanır) / *Sunucudakini koru*. Bu denetim 409 beklenmeden, gönderimden önce `base` ile de yapılır. |
| Aynı | Hedef kalem kayda geçmiş (taslak değil) ve adet düşürülüyor | Sunucu 400 (`POS_LINE_SENT`): çakışma, seçenek *Vazgeç* (kayda geçmiş kalem iptal/zayi ile çıkar; kesikken kapalı). |
| Her komut | `TICKET_CLOSED` | Çakışma: "Adisyon başka cihazda kapandı/iptal edildi." Seçenek: *Kuyruktaki ürünleri yeni adisyona aktar* / *Vazgeç*. |
| Her komut | `TICKET_LOCKED` (başka personelin kirası) | Çakışma: "Adisyonu X (Y cihazında) düzenliyor." Seçenek: *Devral* (yetkiliyse) / *Yeni adisyona aktar* / *Vazgeç*. |
| `OPEN` masaya | `TABLE_OCCUPIED` | Çakışma: "Masa başka cihazda açıldı (#N)." Seçenek: *Masadaki adisyona ekle* / *Vazgeç*. (*Ayrı adisyon aç* yok: sunucu bu hatayı yalnız çoklu adisyon kapalıyken verir.) |
| Her komut | 400 (ürün silinmiş, seçim geçersiz) | Çakışma: sunucunun mesajı. Seçenek: *Vazgeç*. |
| Her komut | 403 geçici (hesap salt okunur/askıda, şube kapalı, terminal rolü, modül kapalı) | Çakışma: *Yeniden dene* / *Vazgeç*. |
| Her komut | 401 oturum | `auth`: personelin PIN'i istenir, sonra sürer. |

"Vazgeç" bile kayda geçer (eşitleme günlüğü: kim, ne zaman, hangi işlem).

## 4. Bağlantı durumu

- **Çevrimdışı:** `navigator.onLine === false` ya da sağlık yoklaması
  (`GET /api/health`, 3 sn'de bir) art arda 2 kez başarısız (1,5 sn arayla;
  herhangi bir API isteği ağ hatası alınca hemen yoklanır). "Wi-Fi var
  internet yok" en çok 4,5 sn'de yakalanır (Playwright d: 2,5 sn). API
  istekleri 10 sn'de zaman aşımına düşer (yanıt veremeyen ağ da kesik sayılır).
- **Bağlantı zayıf:** yoklama başarılı ama yavaş (> 2 sn), ya da son 30 sn'de
  ağ hatası + başarı karışık, ya da canlı akış koptu ama yoklama başarılı.
  Kesintiden dönüşte gösterge 30 sn "Bağlantı zayıf" kalır (bilinçli: dalgalı
  bağlantıda "Çevrimiçi" ile "Çevrimdışı" arasında çırpınmasın); kuyruk bu
  sırada gönderilir.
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
- `POST /pos/tickets/:id/commands` gövdesine isteğe bağlı `offline`, `clientAt`
  (5 dk'dan ileri cihaz saati sunucu saatine çekilir, reddedilmez). `ADD_ITEM`
  yanıtında `addedLineIds` (tekrar yanıtında da). Adisyonun `openedAt`'i
  sunucu saatidir; cihazın saati `clientOpenedAt`'te durur (cihaz saati
  kayabilir; iş günü ve satış kaydı sunucu saatinden türer).
- `POST /pos/replay` `{ ops: [{ kind: 'OPEN', body } | { kind: 'COMMAND', ticketId, body }] }`
  (en çok 100): sırayla uygulanır; her biri için `{ opId, status: 'ok' | 'duplicate' | 'error' | 'skipped', ticket?, error? }`.
  Bir adisyonda hata olunca aynı adisyonun sonraki işlemleri `skipped`.
  Bütün işlemler oturumdaki personel adına, normal `open`/`command` yolundan
  geçer (kural, kira, sürüm, tekrar denetimi aynı); canlı olaylar yayılır.
- `POST /pos/terminal/sync-reports` `{ id?, startedAt, endedAt?, queued, sent, conflicts, discarded?, test?, detail?: [{ at, type, opId?, ticketId?, code?, message?, staffName?, count? }] (≤200) }`:
  eşitleme raporu; `PosTerminal.lastSyncAt` ve denetim kaydı
  `pos.offline_sync`. Panelde terminal listesinde son eşitleme ve son kesinti
  özeti görünür (`GET /pos/terminals`: `lastSyncAt`, `lastSync`).
- Ayar: `PUT /pos/settings { businessId, offline: { enabled, maxMinutes (30–720), allowCash } }`
  (işletme düzeyi; terminal `settings.offline` ile okur). Kapalıysa terminal
  kesikken işlem kuyruklamaz; sunucu zaten kuyruklanmış işlemi reddetmez
  (kayıtlı satışı atmamak için).
- Göç: `20270301001100_pos_10a_cevrimdisi` (adisyon/olay `offline`,
  `offline_number`, `client_opened_at`, `client_at`; terminal `last_sync_at`;
  `pos_settings.offline`; RLS'li `pos_sync_reports`).
- Adisyon ve olaylarda `offline` işareti (POS-10b raporlarda gösterir).

## 8. Kesikken açık / kapalı işlemler

| İşlem | Kesikken | Not |
| --- | --- | --- |
| Ürün ekleme (seçenek, porsiyon, set menü, not), adet, kalem notu, taslak kalem silme | Açık | Kuyruğa girer. |
| Hızlı satış adisyonu açma, masa açma (kişi sayısı, müşteri adı) | Açık | İstemci kimliği + geçici numara (Ç-1, Ç-2 …); dönüşte sunucu numarası. |
| Adisyonu bekletme, başka açık adisyona geçme | Açık | Son bilinen haller. |
| PIN ile giriş, kilit | Açık | Yalnız cihazda önceden girmiş personel. |
| Nakit ödeme ve adisyon kapama (POS-10b) | Açık (ayar `offline.allowCash`, varsayılan açık) | Kuyruğa girer (`PAY`, tutarla, `expectedRemaining` ile); para üstü cihazda; kalan sıfırlanınca adisyon "Kapandı (kuyrukta)" olur, açık listelerden düşer, masa cihazda boşalır. Kısmi nakit de alınır (adisyon açık kalır). Bkz. §14. |
| Kart / yemek kartı "sonra eşle" (POS-10b) | Ayarla açık (`offline.cardLater`, varsayılan kapalı) | Bağımsız ödeme cihazından çekilir, kuyruğa `matchLater` ile girer; panelde eşlenir (§18). |
| Kart (terminal), cari, sadakat, personel puanı, diğer ödeme | Kapalı | Sunucu/cihaz doğrulaması ister ("İnternet gerekli: X ile ödeme bağlantı gelince alınır. Çevrimdışıyken yalnız nakit alınır."). |
| Ödeme silme, iade, adisyon iptali | Kapalı | Kuyruğa yazılmaz. |
| POS-5 ödeme ekranı: hesap bölme (1/n, kalem, kişi), kalem bazlı ödeme (kesikken ödeme yalnız tutarla; POS-10b), "Adisyonu kapat" (`CLOSE`), ödeme düzeltme (`PAYMENT_EDIT`), yeniden açma (`REOPEN`), bekleyen kart ödemeleri (yokla / iptal), ⋮ › Cari hesaplar ve tahsilat, sadakat ve personel puanıyla ödeme, ödenmez | Kapalı | POS-5 komutları `QUEUEABLE_COMMANDS` izin listesinde yok; düğmeler "İnternet gerekli: …" der (`SaleScreen.tsx` `payGate` / `netGate`, `TicketPanel.tsx` `offlineHint`). Kuyrukta işlem bekleyen ya da çakışmalı adisyonda da ödeme alınmaz (önce kuyruk gönderilir). |
| İkram, iptal/zayi, indirim, fiyat değiştirme, servis ücreti | Kapalı | Onay ya da sunucu kuralı ister (uzaktan onay yok). |
| Masa taşıma/birleştirme, kalem taşıma, garson atama | Kapalı | İki adisyonu birlikte değiştirir. |
| Tükendi işaretleme, masa temizleme | Kapalı | Diğer cihazları etkiler. |
| Eşlemeyi kaldırma | Kapalı | Kesikken cihaz kilitlenmesin. |
| Kasa vardiyası, gün sonu, Z raporu (POS-8), ÖKC/e-belge işlemleri (POS-9) | Kapalı | Sunucu ve mali cihaz ister; e-belge araçları kesikken gizlenir. |
| Mutfağa gönderme, marş (ata, gönder, atla), yeniden basma, servis edildi, hesap fişi, çağrı numarası (POS-6) | Kapalı | Yazıcı/KDS sunucu kuyruğundan gider. Kesikken eklenen ürünler kuyruk gönderilince ayara göre (`offline.kitchenOnSync`: `ASK` varsayılan / `AUTO`) mutfağa gider; bkz. §17. |
| Kampanya / kupon uygulama ve kaldırma, silmeyi / taşımayı geri alma (POS-4b) | Kapalı | Sunucu kuralı ve süreli geri alma kaydı ister. |
| Uzaktan onay talebi (POS-10c), paket servis ve platform siparişleri (POS-7) | Kapalı | Onaycıya / platforma ulaşmak internet ister; yerinde PIN onayı da POS-4 komutu olduğundan kapalı. |
| Kilit (D1-13 oturum iptali) | Açık | Kesikken kilit yerelde olur; sunucudaki oturum iptali bağlantı gelince gönderilir. Kişinin kuyrukta gönderilmemiş işi varsa iptal, kuyruk o jetonla gönderilince yapılır. |

Kapalı düğmeler görünür ama devre dışıdır ve "İnternet gerekli" etiketi taşır.

## 9. Kardo ile karşılaştırma

Kardo bulut kipinde istemci kuyruğu yoktur; kesikken satış durur, ödeme
yanıtı kaybolursa istemci bilmez (`K pos/14:92`, `K kod/C:281`). Ayrı yerel
ağ sunucusu kipi (KardoOffline) vardır; o kipte yazdırma kuyruğu kalıcıdır
(`K kod/C:16-19, 85-98`). Kaynak: `origin/kardo-canli-inceleme`
`docs/kardo-inceleme/pos/17-cevrimdisi-davranis.md`. Kardo kodundan sabit
alınmadı; yalnız davranış karşılaştırıldı.

| Konu | Kardo (bulut kipi) | Kardo (KardoOffline) | Biz (POS-10a) |
| --- | --- | --- | --- |
| Kesikken satış | Durur (`K pos/17` §1) | Yerel sunucuda sürer | Sürer; kalıcı kuyruk (IndexedDB) |
| Bekleyen işlem sayacı | Yok | Yok (istemcide) | "Kuyrukta N işlem" + liste |
| Çift kayıt koruması | Yok | Bilinmiyor | `clientOpId`, toplu yeniden oynatmada da |
| Wi-Fi var internet yok | Uyarı çıkmaz (yalnız `navigator.onLine`) | Yerel sunucu bildirir | ≤ 4,5 sn'de "Çevrimdışı" (yoklama + istek sonucu) |
| Kesikken yenileme | PIN ekranı açılır, giriş/ürün düşer | — | Satış ekranı son verilerle açılır |
| Kesikken PIN | Yok | — | PBKDF2 doğrulayıcı + şifreli jeton |
| Masa kilidi kesintide | Sessizce TTL'e bırakılır | — | Yerelde tutulur; dönüşte alınamazsa çakışma ekranı |
| Çakışma | Bilinmez | — | Açık ekran: ne oldu, seçenekler; "Vazgeç" bile günlükte |
| Deneme kipi | `offline_test_active` ayarı var, içeriği bilinmiyor | — | "Çevrimdışını dene" + eşitleme günlüğü + panelde rapor |
| Ödeme yanıtı kaybı | İstemci bilmez | — | POS-10b: aynı anahtarla sorgu |
| Yazdırma kuyruğu | Yok | Kalıcı | POS-10b: kuyruk sözleşmesi + sahte yazıcı |

Kardo'nun önünde olduğu tek yer yerel ağ sunucusu kipidir (birden çok
kasa kesikken birbirini görür). Bizde kesikken her cihaz kendi kuyruğunu
tutar; iki cihaz aynı adisyonu değiştirirse dönüşte çakışma ekranı çıkar.
Yerel ağ sunucusu (kasa ajanı üzerinden LAN hub) POS-10 sonrası aday.

## 10. Ekranlar

| Ne | Bileşen |
| --- | --- |
| Üst çubuk göstergesi (Çevrimiçi / Bağlantı zayıf / Çevrimdışı, "Kuyrukta N işlem", çakışma sayısı) | `pages/pos/ConnectionIndicator.tsx` (`TopBar connection=`) |
| Bağlantı paneli (durum, kuyruk, çakışmalar, eşitleme günlüğü, "Şimdi gönder", "Çevrimdışını dene", kesikken açık/kapalı listesi, stok uyarısı) | `ConnectionPanel.tsx` |
| Çakışma ekranı | `ConflictDialog.tsx` ("Çakışmayı aç" bildiriminden ya da panelden) |
| Deneme kipi bandı, eşitleme bildirimleri ("Ç-1 → #41"), kuyruk için PIN | `OfflineLayer.tsx` |
| Kuyrukta rozeti | `QueuedBadge.tsx` (adisyon satırlarında) |
| Çevrimdışı PIN bandı, kişi başına "çevrimdışı girebilir/giremez" | `PinScreen.tsx` |
| Ödemede "İnternet gerekli" | `TicketPanel.tsx` (`offlineHint`) |

"Çevrimdışını dene" terminalde onay yetkisi (`POS_APPROVE`) olan personele
görünür (terminalde `POS_MANAGE` bayrağı yok). Deneme kipi bütün `/api`
isteklerini gerçek kesinti gibi (ağ hatası) düşürür.

## 11. Testler

- Web birim (fake-indexeddb): `offline/outbox.test.ts`, `rebase.test.ts`,
  `sync.test.ts`, `connectivity.test.ts`, `offlinePin.test.ts`,
  `runtime.test.ts`; bileşen: `PosOffline.test.tsx`; hizmet çalışanı:
  `src/pwa.test.ts`.
- API e2e: `apps/api/test/pos-offline-replay.e2e-spec.ts` (aynı komut iki kez
  → tek kayıt; aynı toplu yeniden oynatma iki kez; sırasız; sürüm çakışması
  ve atlama; masa dolu; kimlik çakışması; kira; rapor; ayar; hesap yalıtımı;
  `addedLineIds`); birim `src/pos/offline.spec.ts`.

### Uçtan uca (Playwright) testler

`apps/web/e2e/` satış ekranının çevrimdışı davranışını gerçek tarayıcıda (üretim derlemesi, gerçek hizmet çalışanı) dener: duman testi, çevrimdışı ekleme (a), kesikken yenileme (b), çevrimdışı PIN (c), "Wi-Fi var internet yok" (d), hızlandırılmış 30 dk kesinti (e, Playwright saat API'si), iki cihazlı çakışmalar (f1 kalem değişti, f2 adisyon kapandı, f3 devralındı, f4 masa dolu). Asıl iddia: işlem sunucuda **tam bir kez** (SQL ile denetlenir).

- Çalıştırma: `node apps/web/e2e/run.mjs` (hepsi) ya da `node apps/web/e2e/run.mjs smoke a f` (ad öneki yeter; `f` → f1–f4).
- Gerekenler: Chromium + `playwright` kütüphanesi ve PostgreSQL süper kullanıcı bağlantısı (`E2E_ADMIN_URL`, varsayılan `localhost:5434`). Paket kurulmaz, `prisma generate` çalıştırılmaz.
- Her koşuda `isletme_pw` veritabanı yeniden açılır, migration'lar ve uygulama rolü uygulanır. API kaynaktan (ts-node) :3901'de, web `vite build` çıktısı :4901'de çalışır; `/api` aynı kökenden vekillenir. Tohum HTTP ile yazılır.
- `--keep` ortamı açık bırakır (sonraki koşu yeniden kullanır), `--no-build` var olan derlemeyi kullanır, `setup` / `teardown [--drop]` ayrı komutlardır.
- `--ref <git-sürümü>` API ve web'i o sürümün kopyasından çalıştırır ("önce" ölçümü için; çalışma ağacına dokunmaz). `E2E_LENIENT=1` ön koşulları uyarıya çevirir (eksik özelliği belgelemek için).
- Bağlantı dönünce gösterge 30 sn "Bağlantı zayıf" kalabilir (§4); testler "Çevrimiçi"yi 40 sn bekler.
- Ekran etiketleri tek dosyada: `apps/web/e2e/lib/selectors.mjs`. Hata olursa ekran görüntüsü ve günlükler `E2E_WORK_DIR` altında (`artifacts/`, `logs/`).
- CI'da koşmaz (CI'da tarayıcı ve ikinci veritabanı kümesi yok); PR öncesi elle koşulur.

"Önce" ölçümü (`--ref 4889fd2`, özellik yokken): a–f'nin hepsi düştü —
kesikken eklenen ürün "Sunucuya ulaşılamadı" ile siliniyor, yenilemede
"Satış ekranı açılamadı", PIN açılmıyor, internet kesik ama gösterge
değişmiyor, katalog boş, çakışma ekranı yok, masa açılamıyor.

## 12. Varsayımlar

- Plan ile çizelge çelişkisi şöyle çözüldü: kesikken yalnız **nakit**
  alınabilir (POS-10b); kart/terminal/yemek kartı/cari/sadakat, ödeme silme
  ve iade kesikken kapalıdır.
- Çevrimdışı süre sınırı varsayılanı 240 dk (plan ölçütü en az 30 dk).
- Kuyruk 500 kayıt; 400'de uyarı. Sayaç kayıt sayar (çevrimdışı açılan
  adisyon da bir "işlem").
- Kesikken açılan adisyonun açılış saati sunucuya ulaştığı andır; cihaz saati
  ayrıca saklanır.
- Personel jetonu kuyruk kaydında tutulmaz; sekme kapanırsa bekleyen
  işlemler için personelin PIN'i istenir.

## 13. Yapılmayanlar (POS-10a)

| Madde | Neden | Nerede kapanacak |
| --- | --- | --- |
| Kesikken nakit ödeme, kapama, yazdırma kuyruğu, raporda işaret | Ödeme POS-5'e bağlı | POS-10b — kapandı (§14–§20) |
| Hareketsizlik kilidinin ödeme penceresi açıkken durması (D1-14'ün ödeme kısmı) | D1 dalının işi; kuyruk kısmı burada yapıldı | POS-D1 |
| Yerel ağ sunucusu (çok kasanın kesikken birbirini görmesi) | Mimari ayrı iş | POS-10 sonrası aday |
| Kesikken uzaktan onay | Uzaktan onay henüz yok | POS-10 (uzaktan onay) |
| Playwright testlerinin CI'da koşması | CI'da tarayıcı ve ek veritabanı yok | CI işi ayrıca eklenmeli (POS-10b ile birlikte önerilir) |

## 14. Çevrimdışı ödeme (POS-10b)

Kesikken yalnız **nakit** alınır (ayar `offline.allowCash`, varsayılan açık).
Kart ve yemek kartı yalnız işletme "sonra eşle"yi açtıysa (`offline.cardLater`,
varsayılan kapalı), yöntem elle onaya izin veriyorsa ve bağımsız ödeme cihazından çekildiyse alınır.
Kuyruk sunucuya ulaşmadan bu izinlerden biri kapatılırsa `POS_CARD_LATER_DISABLED`
döner. Kartı tekrar çekmeden cihaz kaydıyla yöneticiye başvurun. Diğer
yöntemler, ödeme silme, iade, yeniden açma, bölme ve kalem bazlı ödeme
"İnternet gerekli: …" ile kapalıdır.

| Kural | Ayrıntı |
| --- | --- |
| Kayıt | `PAY` kuyruğa girer: `mode: 'AMOUNT'`, `amount`, nakitte `tendered`, `expectedRemaining` (cihazın gördüğü kalan), kartta `matchLater: true`; `clientOpId`, `offline: true`, `clientAt`. Aynı `clientOpId` sunucuda tek ödeme satırıdır (`pos_ticket_payments (account_id, client_op_id)` tekil). |
| Para üstü | Cihazda hesaplanır ve "Ödeme alındı" ekranında gösterilir; sunucu aynı `tendered` ile aynı para üstünü yazar. |
| Kapanış | Kalan sıfırlanır ve "ödeme tamamlanınca kapat" açıksa adisyon cihazda "Kapandı (kuyrukta)" olur: açık listelerden ve masa planından düşer (masa cihazda boşalır); iade / yeniden açma düğmeleri gizlenir. Sunucu kuyruğu alınca adisyon `PAID` olur. |
| Kısmi nakit | Alınır; adisyon açık kalır ("Kuyruğa yazıldı: Nakit ₺X alındı, kalan ₺Y"). Kalanı bağlantı gelince başka yöntemle de ödenebilir. |
| Kapanış zamanı | Sunucu, cihaz saati güvenli sınırdaysa (`offline-time.ts`: şimdiden ileri değil, en çok 12 sa geride, cihazdaki açılıştan 5 dk'dan önce değil) kapanışı cihaz saatine yazar; değilse sunucu saati. İş günü adisyonun iş günüdür: gece yarısını aşan kesintide ödeme alındığı güne düşer. |
| Sunucu denetimi | Kuyruktan gelen ödemede nakit dışı yöntem `POS_OFFLINE_PAYMENT_KIND` (400), bölme/kalem kipi `POS_OFFLINE_PAYMENT_MODE` (400), çevrimiçi "sonra eşle" `POS_MATCH_LATER_ONLINE` (400), kalan değişmişse `POS_OFFLINE_PAY_STALE` (409; `remaining`, `expectedRemaining`, `amount`, `total`). Kuyruğa yazılmış nakit, ayar sonradan kapatılsa da reddedilmez: para kasaya girmiştir. |
| Kuyruktaki ödemede yanıt kaybı | Gönderilmiş olabilecek ödeme (`maybeSent`) yeniden gönderilmeden önce `GET /pos/ops/:clientOpId` ile sorulur. Uygulanmışsa adisyon sunucudan alınır. Tekrar gönderim aynı anahtarla yapılır. |
| Çevrimiçi ödemede yanıt kaybı | Önce işlem anahtarı sorgulanır. Sorgu da iletilemezse ve çevrimdışı nakit açıksa onaysız nakit ödeme aynı anahtarla, ilk görülen kalan tutar korunarak kuyruğa alınabilir. Kuyruk yazımı başarısız olursa veya sonuç belirsizse yeni tahsilat engellenir. Aşağıdaki kontrolü uygulayın. |

## 15. Ödeme çakışması ve kasa farkı (POS-10b)

Ödeme **hiçbir zaman** sessizce atılmaz ve "Vazgeç" seçeneği yoktur: para
müşteriden alınmıştır. Çakışma ekranı alınan tutarı, cihazdaki ve
sunucudaki kalanı gösterir; seçenekler tutarla yazılır.

| Durum | Seçenekler |
| --- | --- |
| Sürüm farkı, adisyon açık | Güncel sürümle yeniden gönderilir (kalan denetimi sunucuda). |
| Kalan değişti, alınan ≤ yeni kalan | *Alınan ₺X nakdi bu adisyona işle* / *₺X müşteriye geri verildi* / *₺X kasada fazla olarak kalsın* |
| Kalan değişti, alınan > yeni kalan | *Kalanı (₺Y) işle, fazlasını (₺Z) müşteriye iade et* / iade / kasada fazla |
| Adisyon başka cihazda kapandı, iptal, bulunamadı, kalan başka yerde ödendi | *müşteriye geri verildi* / *kasada fazla* |
| Kilit, bekleyen marş, geçici 403 | *Devral* (yetkiliyse) / *Yeniden dene* / kasa farkı |

"Kasa farkı" seçenekleri `POST /pos/offline/cash-diffs`
`{ clientOpId, ticketId?, paymentMethodId?, amount, resolution: REFUNDED|KEPT, reason: TICKET_CLOSED|AMOUNT_CHANGED|OVERPAID, note?, clientAt? }`
ile RLS'li `pos_cash_diffs` tablosuna yazılır (denetim `pos.offline_cash_diff`).
Aynı `clientOpId` ikinci kez aynı kaydı döner; ödeme o anahtarla zaten
işlendiyse (fazlası dışında) 409 `POS_OP_APPLIED`: aynı para hem adisyona
hem farka yazılmaz. Onay iste­yen seçenekler (iade/kasada fazla, kısmi)
ikinci dokunuşla onaylanır.

## 16. Kasa ve gün sonu mutabakatı (POS-10b)

- Cihaz kuyruğunun özeti bağlantı varken her kuyruk değişikliğinde (1,5 sn
  birleştirilerek) `POST /pos/terminal/queue-status { pending, payments, paymentTotal, oldestAt }`
  ile terminale yazılır (`pos_terminals.queue_*`).
- Finans kasa kapanışı uyarıları (`closings.service.ts` `posOfflineWarnings`):
  `POS_OFFLINE_QUEUE` (bir cihazda gönderilmemiş ödeme var; gönderim uyarı
  onayı, finans onayı gerekçe ister — `STALE_DATA` gibi), `POS_OFFLINE_PAYMENTS`
  (o gün çevrimdışı alınıp işlenen ödemeler: sayı, tutar),
  `POS_CARD_UNMATCHED` (eşlenecek kartlar), `POS_CASH_DIFFS` (kasada fazla /
  iade toplamları). Panelde uyarı rengi: kuyruk ve eşlenmemiş kart sarı,
  diğerleri bilgi.
- Sunucu hiç geri bağlanmayan cihazın kuyruğunu bilemez: uyarı yalnız son
  bildirimi gösterir.
- **POS-8 kasası:** sunucu nakdi yalnız şubenin açık kasasıyla alır
  (veritabanı kuralı `pos_check_drawer`: `DRAWER_REQUIRED`, gün sonu
  alındıysa `DAY_CLOSED`). Cihaz kasa durumunu bağlantı varken öğrenir ve
  saklar (girişte, her eşitleme sonunda, bağlantı gelince, çevrimiçi nakit
  denemesinde; IndexedDB `meta.drawer`). **Kesikte nakit yalnız son
  eşitlemede kasa açıksa** alınır; kapalıysa "Kasa başlatılmamış:
  çevrimdışıyken nakit alınamaz", hiç öğrenilmediyse "Kasa durumu
  bilinmiyor" yazar (kasa ucu olmayan eski sunucuda kural yoktur).
- Kuyruktaki nakit sunucuda `DRAWER_REQUIRED` alırsa çakışma ekranı
  *Kasayı başlattım, yeniden dene* (aynı `clientOpId`, çift tahsilat yok) ya
  da kasa farkı sunar; `DAY_CLOSED` alırsa yalnız kasa farkı (diğer
  komutlarda *Yeni adisyona aktar* / *Vazgeç*). Toplu yeniden oynatma bu
  veritabanı hatalarını 409'a çevirir; kuyruk durmaz.
- Nakit, eşitlendiği anda açık kasa oturumuna ve adisyonun iş gününe
  yazılır (kapanış zamanı §14); beklenen nakde ve X/Z'ye girer.
- Gün sonu (Satış ekranı › Kasa ve gün sonu): `GET /pos/day-end`
  `control.offline` = cihaz kuyrukları, o gün çevrimdışı alınan ödemeler,
  eşlenecek kartlar, kasa farkları. Bir cihaz kuyruğunda ödeme bildirdiyse
  Z `409 POS_OFFLINE_QUEUE` ile durur; ekranda kırmızı uyarı ve *Bekleyemiyorum,
  bilerek kapat* (`offlineQueueAck: true`); bu durumda Z hareketine
  `offlineQueue` yazılır. Z sonrası gelen o günün nakdi `DAY_CLOSED` → kasa
  farkı.

## 17. Yazdırma kuyruğu ve mutfak (POS-10b)

Sözleşme (`offline/printQueue.ts`, IndexedDB `meta` deposunda `printq`):

```ts
{
  id: `${clientOpId}:${'RECEIPT' | 'KITCHEN'}`; // tekil; sunucudaki POS-6 işinin dedupeKey'i de `<clientOpId>:<yazıcı>:<tür>`
  opId; kind; ticketId; label;                   // "Ç-2 · Nakit ₺120,00"
  status: 'waiting' | 'sent' | 'printed' | 'failed' | 'none';
  createdAt; updatedAt; serverJobIds?; error?;
}
```

- Durum metinleri: Bekliyor / Gönderildi / Basıldı / Hata / Yazdırma yok.
  Kaynak: `GET /pos/ops/:clientOpId` yanıtındaki `print.jobs` (POS-6
  durumları: PENDING/DISPATCHED/RECEIVED → Gönderildi, PRINTED → Basıldı,
  FAILED → Hata, hepsi CANCELLED ya da iş yok → Yazdırma yok; işlem
  uygulanmadıysa Bekliyor). 10 sn'de bir ve her eşitleme sonunda yenilenir.
- "Yeniden dene" sunucudaki işi `POST /pos/print/jobs/:id/retry` ile kuyruğa
  geri koyar. Bitmiş işler 24 sa sonra listeden düşer; bekleyen iş
  kaldırılamaz. Geçici adisyon kimliği sunucununkine çevrilir.
- Bağlantı panelinde "Yazdırma kuyruğu" bölümü (durum rozeti, hata metni,
  Yeniden dene). Testler için `FakePrinter` (uygula / hata / bas / yeniden dene).
- Mutfak: kesikken eklenen ürünlerin adisyonu kuyruk boşalınca
  `offline.kitchenOnSync` ayarına göre `AUTO` ise kendiliğinden `SEND` edilir,
  `ASK` (varsayılan) ise "Mutfağa gönder…" bildirimi ve bağlantı panelinde
  "Mutfağa gönderilmeyi bekleyenler" (Mutfağa gönder / Gönderme) çıkar.
  Gönderim yeni `clientOpId` ile; mutfak fişi de yazdırma kuyruğuna girer.

## 18. Raporlarda işaret ve kart eşleme (POS-10b)

- Satış ekranı "Önceki adisyonlar": "Çevrimdışı" rozeti (adisyon çevrimdışı
  açıldı ya da ödemesi çevrimdışı alındı), süzgeç *Çevrimdışı: Tümü / Yalnız
  çevrimdışı / Çevrimdışı hariç* (`/pos/receipts?offline=only|exclude`),
  ayrıntıda ödeme satırında "çevrimdışı" ve "kart eşlenecek".
- Panel › Ödeme raporları › Ödemeler: "Çevrimdışı" rozeti (cihaz saatiyle),
  süzgeçler *Çevrimdışı* (`offline=only|exclude`) ve *Kart eşleme*
  (`match=UNMATCHED|MATCHED|NOT_FOUND`), CSV'de iki sütun. "Eşlenecek" kart
  satırında **Eşle**: *Cihaz raporunda var* (son 4 hane, onay kodu isteğe
  bağlı) ya da *Cihaz raporunda yok* (açıklama zorunlu; ödeme silinmez)
  → `POST /pos-admin/tickets/:id/payments/:paymentId/match` (`POS_PAYMENT_EDIT`,
  denetim `pos.offline_card_matched`, adisyon olayı `PAYMENT_MATCH`).
- Panel › Ödeme raporları › **Kasa farkı** sekmesi
  (`/pos-admin/reports/cash-diffs`, sayfalı, CSV): kayıt ve cihaz saati, fiş,
  şube/terminal, karar, neden, personel, tutar; özet kasada fazla / iade.
- Panel fiş ayrıntısındaki adisyon düzeltme kartı: "Çevrimdışı" ve "Kart
  ödemesi eşlenecek" rozetleri, ödeme satırında "Çevrimdışı alındı (saat)".
- Panel › Satış ekranı › Ayarlar: **Çevrimdışı satış** kartı (açık/kapalı,
  en uzun kesinti 30–720 dk, nakit, kart "sonra eşle", mutfağa gönderme)
  → `PUT /pos/settings { businessId, offline }`.
- Not (POS-10a hatası, burada düzeltildi): terminal çevrimdışı ayarını
  `settings.offline` yerine yanlış yerden okuyordu; işletme ayarı terminale
  hiç geçmiyordu (`TerminalApp.tsx`).

## 19. Testler (POS-10b)

- API e2e: `apps/api/test/pos-offline-payment.e2e-spec.ts` (aynı paket iki
  kez → tek ödeme satırı; yanıt kaybı → `GET /pos/ops` ile sorgu, ikinci
  ödeme yok; kalan değişti → 409; adisyon kapandı → kasa farkı tekil, RLS'li,
  işlenmiş ödemeye fark yok; nakit dışı ret ve "sonra eşle" + panel eşleme;
  cihaz saati sınır dışı → sunucu saati, rapor ve fiş listesinde işaret; gün
  sonu kuyruk uyarısı ve gerekçe; POS-8 gün sonu `POS_OFFLINE_QUEUE` ve
  bilerek kapatma, Z sonrası kuyruk `DAY_CLOSED` 409). Ayar beklentileri
  `pos-offline-replay.e2e-spec.ts`te.
- Web birim (fake-indexeddb): `offline/printQueue.test.ts` (tekil iş kimliği,
  kalıcılık, sahte yazıcı durumları, 24 sa temizlik), `rebase.test.ts`
  (ödeme çakışma seçenekleri, tutarlı metinler), `sync.test.ts` (gönderilmiş
  olabilecek ödeme önce sorulur). Bileşen: `PosOfflinePayment.test.tsx`
  (kesikte nakit + para üstü + "Kapandı (kuyrukta)" → tek ödeme; nakit
  kapalıysa "İnternet gerekli"; yanıt kaybı; adisyon kapandı → kasa farkı;
  kalan değişti → bu adisyona işle; kasa kapalıyken kesikte nakit yok;
  `DRAWER_REQUIRED` → "Kasayı başlattım, yeniden dene" → tek ödeme; çevrimiçi
  adisyona kesikte eklenen ürün ödeme tutarına girer), `drawer/Drawer.test.tsx`
  (gün sonunda çevrimdışı uyarılar ve bilerek kapatma), `posPayments.test.tsx` (rozet, süzgeç,
  eşleme, kasa farkı sekmesi), `posSettings.test.tsx` (çevrimdışı kartı).
  Ortak sahte sunucu: `pages/pos/offlineTestKit.tsx`.
- Playwright: `apps/web/e2e/scenarios/g-offline-cash.mjs` — çevrimiçi
  adisyon, kesikte ürün + nakit (hazır tutar, para üstü) → "Kapandı
  (kuyrukta)" → bağlan → sunucuda tek nakit ödeme satırı (çevrimdışı,
  `client_op_id`, `client_at`), adisyon `PAID`, kopya işlem yok.

## 20. Yapılmayanlar (POS-10b)

| Madde | Neden | Nerede kapanacak |
| --- | --- | --- |
| Gerçek yazıcı / ÖKC ile çevrimdışı fiş basımı (kesikte cihazdan doğrudan yazdırma) | Yazıcı ve ÖKC sunucu kuyruğundan (POS-6/9) gider; yerel ağ köprüsü yok. Kesikte fiş bağlantı gelince basılır, durum yazdırma kuyruğunda izlenir. | Yerel ağ sunucusu / kasa ajanı (POS-10 sonrası) |
| Kesikte kart terminali (entegre POS cihazı), cari, sadakat, personel puanı, bölme ve kalem bazlı ödeme | Sunucu ya da cihaz doğrulaması ister | Yerel ağ sunucusu ile yeniden değerlendirilir |
| Kesikte kasa açma, ara çekim, gider, gün sonu | POS-8 kasası şube geneli ve sunucuda kilitli | Kapsam dışı (bilinçli) |
| Hiç geri bağlanmayan cihazın kuyruğunu sunucunun bilmesi | Sunucu yalnız son bildirimi görür | Kapanmaz (uyarı metni bunu söyler) |
| Bağımsız kart cihazının gün sonu dosyasıyla otomatik eşleme | Banka/cihaz entegrasyonu yok; eşleme elle | Banka mutabakatı işi |
| Playwright testlerinin CI'da koşması | CI'da tarayıcı ve ek veritabanı yok | CI işi |

## 21. Yanıtı kaybolan ödeme için saha kontrolü

1. Müşteriden tekrar ödeme almayın. Adisyonun ödeme geçmişini ve varsa banka cihazının işlem kaydını kontrol edin. Sunucuda kayıt bulunmaması, cihazdan para çekilmediğini kanıtlamaz.
2. Ödeme sonucu belirsizken aynı adisyonda yeniden ödeme denemesi yalnızca önceki işlemi sorgular. İşlem kaydı bulunursa durumunu inceleyin. Bekleyen cihaz işleminde sonucun gelmesini bekleyin.
3. İlk iki dakika içindeki olumsuz sorgu kilidi kaldırmaz. İki dakika sonrasında kasiyerin başlattığı sorgu eski işlem için kayıt bulamazsa inceleme uyarısı verilir. O dokunuşta yeni ödeme gönderilmez. Cihaz ile adisyon uyuşmuyorsa yöneticiyi çağırın.
4. Tarayıcı kalıcı kayıt yazamıyorsa belirsiz işlem yalnızca bellekte tutulabilir. Bu durumda ekranı kapatmayın ve başka kasadan tekrar tahsil etmeyin. Cihazda ve sunucuda sonucu doğrulayın.

### Tekrarlanabilir yazılım testleri

- `CashRecovery.test.tsx` ilk denemede 65 TL kalan adisyonun başka cihazdan 40 TL'ye düştüğü durumda yeniden gönderim için 65 TL beklentisinin korunduğunu sınar. Kuyruğa yazılamayan ilk ödemenin işlem anahtarını saklar ve ikinci isteği engeller.
- `LostPayment.test.ts` erken olumsuz sorgu, farklı işlem anahtarı ve kayıt deposu hatalarını kapsar.
- API tarafında `pos-offline-payment.e2e-spec.ts` değişmiş kalan tutarın `POS_OFFLINE_PAY_STALE` ile reddedilmesini sınar. Gerçek banka cihazı ve mali yazıcı için ayrıca saha provası gerekir.

## 22. Bağlantı yokken kasadan yazdırma

Sunucuya ulaşılamadığında fişi sunucu bastıramaz. Windows kasa uygulaması açıksa satış ekranı mutfak fişini ve kapanış fişini kendisi üretir, kasa uygulaması yazıcıya gönderir.

**Akış**

1. Çevrimiçiyken satış ekranı `GET /pos/print/kit` ile yazdırma paketini alır ve tarayıcıda saklar (10 dakikada bir ve her eşitlemeden sonra tazelenir): bu kasanın basabildiği ağ ve USB yazıcıları, ürün → istasyon → yazıcı yönlendirmesi, yazdırma kuralları ve ayarları, fiş şablonları, adisyon yazıcısı, çekmece ayarı, ödeme yöntemlerinin fiş ve çekmece tercihleri.
2. Kesikken kasiyer "Mutfağa gönder (kasadan basılır)" düğmesine basar ya da nakit ödeme alır. Fiş, sunucudaki çizim kodunun kopyasıyla (`apps/web/src/lib/printRender`, sapma testiyle korunur) üretilir.
3. Sayfa işi `localStorage` içindeki `ik.pos.lp.q` listesine yazar. Kasa uygulaması saniyede bir okur, işi listeden alır, yazıcıya gönderir ve sonucu `ik.pos.lp.r` içine yazar. Kasa uygulaması açık olduğunu `ik.pos.till` kaydıyla bildirir; düz tarayıcıda bu kayıt yoktur ve yerel basım kapalı kalır. Kasa penceresi sayfadan mesaj kabul etmez; kanal yalnız bu depodur.
4. Basılan fişler kuyruktaki `SEND` ya da `PAY` işlemine `localPrinted` alanıyla yazılır: `<yazıcı>:KITCHEN:<toplam adet × 1000>`, `<yazıcı>:RECEIPT`, `DRAWER`.
5. Bağlantı gelince sunucu işlemi uygular. İşaretli yazıcının işi `PRINTED` olarak ve "Bağlantı yokken kasada basıldı." notuyla kaydedilir, yazıcıya yeniden gönderilmez. `DRAWER` işareti varsa çekmece yeniden açılmaz.

**Güvenlik kuralları**

- `localPrinted` yalnız kuyruktan gelen (`offline: true`) ve bir kasadan yapılan işlemde dikkate alınır.
- Mutfak işaretindeki adet, sunucunun o yazıcıya göndereceği toplam adetle aynı değilse işaret yok sayılır ve fiş basılır. Yanlış taraf çift fiştir, eksik fiş değil.
- Kasa aynı işi iki kez basmaz (`basildi.txt`, `baslandi.txt`). Yazıcıya ulaşıp ulaşmadığı bilinmeyen iş yeniden gönderilmez ve "basılmadı" sayılır; o fiş bağlantı gelince sunucudan çıkar.
- 60 saniyeden eski iş basılmaz. Kasa işi 8 saniyede almazsa sayfa işi geri çeker.
- Yazıcı ayrıntısı işin içindedir: kasa internetsiz açılmış olsa da basar.

**Sınırlar**

- Yalnız Windows kasa uygulamasında çalışır. Garson telefonu ve ikinci kasa kesikken basamaz (ikinci aşama).
- Kesikte yalnız o kesintide eklenen ürünler mutfağa basılır; sunucudaki ürünlerin mutfak durumu bilinmediği için onlar bağlantı gelince gider.
- Marş bekletme uygulanmaz: gönderilen her ürün hemen basılır. Set menü bileşenleri ayrı istasyonlara bölünmez; bu durumda adet tutmayacağı için fiş bağlantı gelince sunucudan da çıkar.
- Yedek yazıcıya geçiş yoktur. Basamayan yazıcının fişi bağlantı gelince sunucudan basılır.
- Fişte geçici numara (`Ç-n` sırası) yazar; sunucu numarası sonradan verilir. Yerel fişteki toplam, sunucunun hesapladığından (kampanya, servis ücreti) farklı çıkabilir. Logo basılmaz.
- Paket hiç alınmadıysa (kasa ilk kez internetsiz açıldıysa) yerel basım yapılmaz.
- Yanıtı kaybolan ödeme (§21) kuyruğa düşerse ve sunucu ödemeyi zaten uygulamışsa kapanış fişi iki kez çıkabilir.

**Testler**

- `apps/api/test/pos-local-print.e2e-spec.ts`: paket ucu; işaretli mutfak fişi ve kapanış fişinin `PRINTED` kaydı; adet tutmayınca, işaret yokken ve çevrimiçi komutta yeniden basım; geçersiz işaretin reddi; çekmece.
- `apps/web/src/pages/pos/offline/localPrint.test.ts`: yönlendirme, kapanış fişi, çekmece, işaretler, ikinci basımın engeli, kasa kanalının zaman aşımı ve geri çekme.
- `apps/windows-branch/BridgeTests.cs`: yerel fişin işteki yazıcıya gitmesi, çift baskı engeli (yeniden başlatmadan sonra da), kesin hatada yeniden deneme, belirsiz teslimde yeniden göndermeme.
- Gerçek yazıcıda denenmedi.

