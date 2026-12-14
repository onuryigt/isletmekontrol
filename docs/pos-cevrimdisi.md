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
| Nakit ödeme ve adisyon kapama | POS-10b | Kuyruğa girer; para üstü cihazda. |
| Kart, terminal, yemek kartı, cari, sadakat ödemesi | Kapalı | Sunucu/cihaz doğrulaması ister. |
| Ödeme silme, iade, adisyon iptali | Kapalı | Kuyruğa yazılmaz. |
| POS-5 ödeme ekranı: hesap bölme (1/n, kalem, kişi), kalem bazlı ödeme, "Adisyonu kapat" (`CLOSE`), ödeme düzeltme (`PAYMENT_EDIT`), yeniden açma (`REOPEN`), bekleyen kart ödemeleri (yokla / iptal), ⋮ › Cari hesaplar ve tahsilat, sadakat ve personel puanıyla ödeme, ödenmez | Kapalı | POS-5 komutları `QUEUEABLE_COMMANDS` izin listesinde yok; düğmeler "İnternet gerekli: …" der (`SaleScreen.tsx` `payGate` / `netGate`, `TicketPanel.tsx` `offlineHint`). Kuyrukta işlem bekleyen ya da çakışmalı adisyonda da ödeme alınmaz (önce kuyruk gönderilir). |
| İkram, iptal/zayi, indirim, fiyat değiştirme, servis ücreti | Kapalı | Onay ya da sunucu kuralı ister (uzaktan onay yok). |
| Masa taşıma/birleştirme, kalem taşıma, garson atama | Kapalı | İki adisyonu birlikte değiştirir. |
| Tükendi işaretleme, masa temizleme | Kapalı | Diğer cihazları etkiler. |
| Eşlemeyi kaldırma | Kapalı | Kesikken cihaz kilitlenmesin. |
| Kasa vardiyası, gün sonu, Z raporu (POS-8), ÖKC/e-belge işlemleri (POS-9) | Kapalı | Sunucu ve mali cihaz ister; e-belge araçları kesikken gizlenir. |
| Mutfağa gönderme, marş (ata, gönder, atla), yeniden basma, servis edildi, hesap fişi, çağrı numarası (POS-6) | Kapalı | Yazıcı/KDS sunucu kuyruğundan gider; kesikken eklenen ürünler kuyruk gönderilince "Gönder" ile mutfağa gider. |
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
| Kesikken nakit ödeme, kapama, yazdırma kuyruğu, raporda işaret | Ödeme POS-5'e bağlı | POS-10b (`pos/10b-cevrimdisi-odeme`) |
| Hareketsizlik kilidinin ödeme penceresi açıkken durması (D1-14'ün ödeme kısmı) | D1 dalının işi; kuyruk kısmı burada yapıldı | POS-D1 |
| Yerel ağ sunucusu (çok kasanın kesikken birbirini görmesi) | Mimari ayrı iş | POS-10 sonrası aday |
| Kesikken uzaktan onay | Uzaktan onay henüz yok | POS-10 (uzaktan onay) |
| Playwright testlerinin CI'da koşması | CI'da tarayıcı ve ek veritabanı yok | CI işi ayrıca eklenmeli (POS-10b ile birlikte önerilir) |
