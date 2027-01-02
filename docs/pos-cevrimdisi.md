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
- **Kasaya yalnız QR ile giren kişi** (`qrOnly`): çevrimdışı PIN kaydı
  oluşturulmaz; varsa personel listesi ilk alındığında silinir (ekran işi,
  henüz yapılmadı: o zamana kadar eski kayıt 7 gün geçerli kalır). Ayrıntı:
  `docs/sozlesme/yonetici-oturum-yonetimi.md`.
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
  kayabilir; iş günü ve satış kaydı sunucu saatinden türer). Kampanya saati
  ayrıdır, bkz. §25.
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
| POS-5 ödeme ekranı: kişilere dağıtma, nakit dışı bölme (eşit ve ürüne göre nakit bölme açık, §14), "Adisyonu kapat" (`CLOSE`), ödeme düzeltme (`PAYMENT_EDIT`), yeniden açma (`REOPEN`), bekleyen kart ödemeleri (yokla / iptal), ⋮ › Cari hesaplar ve tahsilat, sadakat ve personel puanıyla ödeme, ödenmez | Kapalı | POS-5 komutları `QUEUEABLE_COMMANDS` izin listesinde yok; düğmeler "İnternet gerekli: …" der (`SaleScreen.tsx` `payGate` / `netGate`, `TicketPanel.tsx` `offlineHint`). Kuyrukta işlem bekleyen ya da çakışmalı adisyonda da ödeme alınmaz (önce kuyruk gönderilir). |
| İkram, iptal/zayi, indirim | Ayarla açık (`offline.allowOps`, varsayılan kapalı); ana kasa kurulu şubede kapalı | Onay istemeyen ve sınırı aşmayan işlem tutarıyla kuyruğa girer. Bkz. `sozlesme/kesintide-indirim-ve-iptal.md`. |
| Fiyat değiştirme, servis ücreti | Kapalı | Onay ya da sunucu kuralı ister (uzaktan onay yok). |
| Boş masaya taşıma, garson değiştirme | Açık | Bkz. `sozlesme/kesintide-masa-tasima.md`, `sozlesme/kesintide-garson-degistirme.md`. |
| Adisyon birleştirme, kalem taşıma | Kapalı | İki adisyonu birlikte değiştirir. |
| İki hesabı birlikte nakit alma | Açık | Hesaplar birleşmez, her birine kendi ödemesi yazılır. Bkz. `sozlesme/kesintide-birlikte-tahsil.md`. |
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
yöntemler, ödeme silme, iade, yeniden açma ve kişilere dağıtma
"İnternet gerekli: …" ile kapalıdır.

**Bölme nakitle açıktır.** "Böl" eşit pay ya da ürüne göre sorar. Her pay kuyruğa
ayrı bir tutarlı ödeme (`mode: 'AMOUNT'`) olarak girer; sunucu hangi ürünün
ödendiğini bilmez. Ürünün payı adisyon indirimi ve servis dahil toplamdan
hesaplanır, son ürün kalan kuruşu alır. Ödenen ürünler sayfa açık kaldıkça o
kasada hatırlanır; araya başka ödeme girerse ya da sayfa yenilenirse liste baştan
başlar, alınacak tutar yine kalanı aşmaz.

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
hem farka yazılmaz. Farkı ana kasa kopyası yazdıysa ya da nakit asıl ödemenin
kalanı olarak zaten farktaysa da aynı kod döner; cihazın kendi yazdığı farkta
içerik değişirse 409 `POS_CASH_DIFF_CONFLICT` (`sozlesme/uygulanan-islemler.md`).
Aynı ödemeden türeyen kimlikler sunucuda ortak kilitle sıraya girer (`pay-chain.ts`:
önce adisyon satırı, sonra zincir kilidi, sonra kasa oturumu). Onay iste­yen seçenekler (iade/kasada fazla, kısmi)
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
  Cihaz saati o açılıştan önceyse `GET /pos/day-end` `tillControl.lateOffline`
  sayar. Kasa sayılmış, gün sürüyorsa nakit yine `DRAWER_REQUIRED` alır; aynı
  kasa yeniden açılınca işlenir (`docs/pos-8.md`, "Kasa ve gün").
- Sayılmış kasanın ödemesini silen ya da yöntemini değiştiren komut `409
  TILL_CLOSED` alır; müşteriye iade yapılır.
- Gün sonu (Satış ekranı › Kasa ve gün sonu): `GET /pos/day-end`
  `control.offline` = cihaz kuyrukları, o gün çevrimdışı alınan ödemeler,
  eşlenecek kartlar, kasa farkları. Bir cihaz kuyruğunda ödeme bildirdiyse
  Z `409 POS_OFFLINE_QUEUE` ile durur; ekranda kırmızı uyarı ve *Bekleyemiyorum,
  bilerek kapat* (`offlineQueueAck: true`); bu durumda Z hareketine
  `offlineQueue` yazılır. Onayla birlikte görülen liste (`offlineQueueSeen`)
  gönderilirse kayıt anında değişen kuyruk `409 POS_OFFLINE_QUEUE_CHANGED` alır
  (`docs/pos-8.md`, "Görülen kuyruk"). Z sonrası gelen o günün nakdi `DAY_CLOSED` → kasa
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
- Sayfanın oluşturmasından sonra 45 saniye içinde yazıcıya gönderilemeyen iş basılmaz, `TIMEOUT` yazılır; yanıt vermeyen ağ yazıcısını arama da aynı anda kesilir (`OFFLINE`). Sayfa kasanın aldığı işin sonucunu 60 saniye bekler; iki ret de ondan önce ulaşır. Kasa işi 8 saniyede almazsa sayfa işi geri çeker.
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

## 23. Yerel merkez

> Durum: kodda (dal `pos/yerel-merkez`): bulut uçları (`hub.service.ts`,
> `hub.sign.ts`), sayfa çekirdeği (`apps/web/src/pages/pos/offline/hub/`) ve
> kasa uygulaması taşıyıcısı (`apps/windows-branch/Hub*.cs`). Gerçek cihazlarla
> deneme yapılmadı. Bu bölüm §1–§22'nin üzerine kurulur; onların kurallarını
> değiştirmez, yalnız "başka cihazdan gelen komut" yolunu ekler. Aşağıdaki
> §23.6, §23.9 ve "Mutfak fişi" kodla aynıdır; tasarım dönemi metninin kalan
> yerlerinde ayrıntı farkı olabilir.

Ürün sahibinin isteği: internet kesilince dükkândaki öteki cihazlar da
sipariş alabilsin, mutfak fişi çıksın, aynı masaya iki cihaz ayrı ayrı yazmasın.
Ayrı sunucu programı kurulmaz.

Kısa tanım: şubede panelden seçilmiş **bir** Windows kasa "ana kasa"dır.
İnternet varken hiçbir şey değişmez; herkes buluttaki sunucuyla konuşur.
İnternet kesilince öteki cihazlar komutlarını yerel ağdan ana kasaya gönderir.
Ana kasa komutu kendi çevrimdışı kuyruğuna (§2) alır, masa ve adisyon
sırasını o belirler, mutfak fişini o basar (§22), açık masa ve adisyonları
cihazlara yayınlar. İnternet gelince kendi kuyruğunu bugünkü eşitleyiciyle
(§2–§3) sunucuya aktarır; cihazlar buluta döner.

### 23.1 Kodda bulunanlar (tasarımı belirleyen)

- Kasa uygulaması (`Kasa.cs`) sayfayla yalnız `localStorage` üzerinden
  konuşur: terminal anahtarını `ik.pos.terminal`'dan 5 sn'de bir, yazdırma
  işini `ik.pos.lp.q`'dan saniyede bir `ExecuteScriptAsync` ile okur, sonucu
  `ik.pos.lp.r`'ye yazar. Sayfadan mesaj (`WebMessage`) kabul etmez. Merkez
  kanalı da bu kalıba uyar. Bu tur yazıcıyı beklemez: fişler arka planda sırayla
  basılırken (`LocalPrints.cs`) kalp atışı ve merkez kanalı saniyede bir sürer;
  o sırada gelen yeni yazdırma işi sayfanın kuyruğunda bekler.
- Kasa uygulaması `asInvoker` çalışır (`app.manifest`); yönetici yalnız ilk
  kurulumda `Setup.cs` ile `HKLM\SOFTWARE\IsletmeKontrol\Kasa\Origin` yazar.
  Derleme `dotnet` üstünde Roslyn ile .NET Framework 4.8 başvurularına yapılır
  (`build.py`: `mscorlib`, `System`, `System.Core`, `System.Net.Http`);
  denetimler (`BridgeTests.cs`) Linux CI'da da `dotnet tests.dll` ile koşar.
- Sunucuda `POST /pos/replay` personel oturumu ister (`authorization` +
  `x-pos-session`); eşitleyici her kaydı kendi personelinin jetonuyla gönderir
  (`sync.ts` `tokenFor(membershipId)`). Ana kasa başka cihazın personelinin
  jetonuna sahip olmayacağı için bulutta yeni bir aktarım yolu gerekir (§23.9).
- `clientOpId` hesap içinde tekildir (adisyon olayı, ödeme, kasa farkı
  tablolarında `@@unique([accountId, clientOpId])`). Aynı işlem iki yoldan
  gelse de bir kez uygulanır; tasarımın "çift kayıt yok" güvencesi buna dayanır.
- `kit()` (`print-terminal.service.ts`) yalnız bu terminalin basabildiği
  yazıcıları verir: başka kasaya USB ile bağlı yazıcı ana kasanın paketine
  girmez.
- IndexedDB `ik-pos` sürüm 1'dir (`idb.ts`); yeni depo sürüm yükseltmesi ister.
- `apps/mobile` personel uygulamasıdır (vardiya, izin, görev, sayım, müdür
  özetleri). Garson siparişi, masa planı ya da adisyon ekranı **yoktur**;
  mobil istemci bu tasarımın yalnız sözleşmesini (§23.11) alır.

### 23.2 Roller ve seçim

| Rol | Kim | Görev |
| --- | --- | --- |
| Ana kasa | Panelde şube için seçilen tek Windows kasa terminali | Yerel ağda dinler, komutları kendi kuyruğuna alır, sıra ve kilidi verir, mutfak fişini basar, durumu yayınlar, internet gelince aktarır. |
| İstemci | Aynı şubenin öteki Windows kasaları; ileride garson ve patron uygulamaları | İnternet yokken komutu ana kasaya gönderir, ana kasanın yayınladığı masa ve adisyonları gösterir. |
| Bulut | Mevcut sunucu | Ana kasayı ve şube sırrını tutar, adresi dağıtır, aktarılan işlemi asıl cihaz ve personel adına kaydeder. |

- Ana kasa **elle ve açıkça** seçilir (panel → şube → cihazlar → "Ana kasa").
  Kendiliğinden seçim, oylama ya da yedek ana kasa yoktur: iki merkez, iki
  ayrı doğru demektir. Yalnız kasa uygulamasıyla bağlanmış (köprü yeteneği
  `hub` bildiren) terminal seçilebilir. Panel, kablolu ve sürekli açık kasanın
  seçilmesini önerir.
- Ana kasa değiştirilirken eski ana kasanın kuyruğu boş olmalıdır (panel
  `lastSyncAt` ve kuyruk durumunu gösterir, `POST /pos/terminal/queue-status`).
- Tek alt ağ varsayılır. Misafir ağı, ayrı VLAN ya da istemci yalıtımı açık
  Wi-Fi'de istemci ana kasaya ulaşamaz; bu durum saha kontrol listesinde.

### 23.3 Taşıma

**Karar: `TcpListener` üzerinde elle yazılmış küçük HTTP/1.1 (istek-yanıt + uzun yoklama). WebSocket yok, TLS yok, `HttpListener` yok.**

- `HttpListener` `http://+:port/` için URL ACL (`netsh http add urlacl`) ister;
  bu yönetici işidir ve http.sys'e bağımlılık getirir. Seçilmedi.
- .NET Framework 4.8'de `HttpListener` olmadan sunucu tarafı WebSocket hazır
  gelmez; çerçeveleme ve maskeleme elle yazılmalıdır. Yayın için uzun yoklama
  yeterli olduğundan WebSocket seçilmedi.
- `TcpListener(IPAddress.Any, port)` yönetici izni istemez. İstek gövdesi en
  çok 64 KB, başlık 8 KB, bağlantı başına 10 sn okuma süresi, eşzamanlı en çok
  32 bağlantı; fazlası kapatılır. İmzası henüz doğrulanmamış bağlantı adres
  başına en çok 4, hepsi birlikte en çok 16 (`MaxUnverifiedTotal`): aynı
  makinenin birçok adres takma adı bütün yuvaları dolduramaz, yarısı doğrulanmış
  istemcilere kalır (sayaç `refused-unverified`). Yalnız `GET` ve `POST`,
  yalnız `/v1/...` yolları.
- **Kapı:** sabit `47820/tcp`. `HKLM\SOFTWARE\IsletmeKontrol\Kasa\HubPort`
  ile değiştirilebilir (yalnız yönetici). Kapı doluysa ana kasa dinlemez ve
  pencerede "Ana kasa dinleyemiyor: kapı kullanımda" yazar; başka kapıya
  kendiliğinden geçmez (elle IP yedeği sabit kapıya dayanır).
- **Güvenlik duvarı:** dinleme ilk açıldığında Windows izin penceresi çıkar ve
  standart kullanıcı onaylayamaz. Bu yüzden kural kurulumda verilir: `Setup.cs`
  yönetici kipinde `netsh advfirewall firewall add rule name="IsletmeKontrol
  Kasa" dir=in action=allow program=<KasaSube.exe> protocol=TCP
  localport=47820 profile=private,domain` (keşif için aynı kural UDP 47821).
  Genel (public) ağ profiline kural yazılmaz; ağ "Genel" görünüyorsa saha
  listesinde "Özel yapın" adımı vardır. Kural yoksa istemciler ana kasaya
  ulaşamaz; bulut bunu istemcinin bildirdiği "ulaşılamadı" sayısından panelde
  gösterir.
- TLS yoktur (yerel ağda geçerli sertifika yok; .NET Framework 4.8'de
  `AesGcm` da yok). Bütünlük ve kimlik HMAC ile sağlanır (§23.6); içerik şifresiz
  gider. Bu yüzden kanaldan **hiçbir jeton, PIN, kart verisi ya da gizli anahtar
  geçmez**; yalnız sipariş içeriği, masa adı ve personel adı geçer.

### 23.4 İş mantığı nerede

**Karar: C# yalnız taşıyıcıdır. Kararları sayfadaki mevcut çevrimdışı beyin (`OfflineRuntime`) verir.**

- Ana kasada gelen istek C# tarafında imza, zaman, nonce ve boyut
  denetiminden geçer; geçen istek `ik.pos.hub.in` kuyruğuna yazılıp sayfada
  `ik-hub` olayı tetiklenir (`ExecuteScriptAsync`). Sayfa kararı verir,
  sonucu `ik.pos.hub.out[requestId]`'ye yazar; C# 200 ms'de bir okur ve yanıtı
  döner. Yayın durumu sayfa tarafından `ik.pos.hub.state` (sürüm numaralı) içine
  yazılır, C# uzun yoklamaları buradan besler.
- Sebep: sıra, kilit, yeniden uygulama (`rebase.ts`), geçici kalem eşleme
  (`outbox.ts` `tmpOwner`), yerel fiş (`localPrint.ts`) ve eşitleme
  (`sync.ts`) zaten sayfada ve sınanmış. C#'ta ikinci bir adisyon modeli iki
  doğru demektir. Seçilmeyen seçenek (durumu C#'ta tutmak) bu kodun C#'a
  kopyalanmasını ve iki modelin eşitlenmesini gerektirirdi.
- **Sayfa kapalı ya da yeniden yükleniyorsa:** C# isteği tutmaz, 4 sn içinde
  sayfadan yanıt gelmezse `503 HUB_NOT_READY` döner. İstemci aynı
  `requestId` ve aynı `opId` ile yeniden dener (§23.8). Sayfa açılınca kuyruk
  ve yerel durum IndexedDB'den gelir (§5); kaybolan bir şey yoktur, çünkü
  onaylanmamış istek istemcide durmaktadır. `ik.pos.hub.in` sayfa açılışında
  boşaltılır; içindeki istekler zaten yanıtlanmamıştır ve istemci yeniden
  gönderir.
- Sayfa yalnız `/satis` ekranında ve terminal eşliyse merkez rolünü üstlenir
  (`ik.pos.hub` kaydı varsa ve terminal kimliği paneldeki ana kasa kimliğiyle
  aynıysa). Ana kasa penceresi kilit ekranındayken de (personel girişi yok)
  merkez çalışır; işlemleri kendi personeli adına değil, gönderen cihazın
  personeli adına kuyruklar.
- **Kilit ekranında buluta aktarım.** Aktarım ucu (§23.9) personel oturumu
  istemez. Aktarılacak işlemin adisyonu ana kasada bilinmiyorsa (sayfa
  yenilendi, adisyon başka cihazda açıldı) sürümü gerekir: girişli personel
  varsa adisyon onun jetonuyla okunur; yoksa ana kasa terminal kimliğiyle
  `POST /pos/hub/tickets` ile yalnız `id`, `version`, `status` sorar ve aktarım
  personelsiz sürer. Bu yolda adisyonun kalemleri okunmadığı için "kalem başka
  cihazda değişti" ön denetimi (§2) eşitleyicide yapılmaz; ana kasa komutu
  kabul ederken `base` denetimini zaten yapmıştır, sunucu da sürüm
  uyuşmazlığında `TICKET_VERSION` döner. Ana kasanın kendi personelinin
  kuyruğu (`POST /pos/replay`) personel jetonu ister; o kayıtlar giriş yapılınca
  gider (bugünkü §2 davranışı).

### 23.5 Protokol

Bütün gövdeler JSON. Her istekte ve yanıtta `v` alanı (protokol sürümü,
şimdilik `1`) ve `app` (gönderen uygulama sürümü) bulunur. Ana kasa
`minV`–`maxV` aralığını `/v1/merhaba` yanıtında bildirir; aralık dışındaki
istemci `426 HUB_VERSION` alır ve ekranda "Ana kasa ile sürüm uyumsuz"
yazar (internet gelene kadar yalnız kendi kuyruğuyla çalışır).

| Yol | Yön | Amaç |
| --- | --- | --- |
| `POST /v1/merhaba` | istemci → ana kasa | Tanışma: cihaz kimliği, uygulama ve protokol sürümü. Yanıt: ana kasa terminal kimliği, ad, `now` (saat farkı için), `minV/maxV`, `stateVersion`. |
| `POST /v1/komut` | istemci → ana kasa | Tek komut. Gövde: `requestId`, `entry` (aşağıda). Yanıt: `accepted` / `duplicate` / `rejected` + gerekçe + güncel adisyon. |
| `POST /v1/kilit` | istemci → ana kasa | Adisyon düzenleme kiralaması al / yenile / bırak. |
| `GET /v1/durum?since=<sürüm>` | istemci → ana kasa | Uzun yoklama (en çok 20 sn). Değişiklik yoksa 20 sn sonra boş yanıt döner (kalp atışı). |

**Komut biçimi.** İstemci `OutboxEntry` (§2) biçimini olduğu gibi gönderir:
`opId`, `ticketId`, `kind` (`OPEN` / `COMMAND`), `open`, `cmd`, `base`,
`membershipId`, `staffName`, `createdAt`. Bunlara `origin` eklenir:
`{ terminalId, deviceTime, sig }` (`sig`, §23.6). Böylece `opId`, `base` ve
`tmp-…` kalem kimlikleri yeniden kullanılır: ana kasa kaydı kendi kuyruğuna
koyduğunda eşitleyici bugünkü gibi çalışır.

- İzinli komutlar: kuyruğa girebilen komutlar (§2), `SEND` (mutfağa gönder)
  ve kesintide tutarla alınan nakit ödeme (`PAY`, §24). Yalnız çevrimiçi
  komutlar ve öteki ödemeler ("sonra eşle" kart, kalem/kişi bölme, onaylı
  ödeme) ana kasa üzerinden kabul edilmez: `rejected: ONLINE_ONLY` ya da
  geçersiz istek. Nakitte fiş ve çekmece ödemeyi alan cihazda (§22) çıkar.
- `OPEN`: geçici numarayı (`Ç-n`) ana kasa verir; istemcinin verdiği numara
  yok sayılır. Böylece iki cihaz aynı `Ç-3`'ü basmaz.
- Ana kasa kendi kuyruğundaki kayda `origin` ve `relayed: true` yazar. Kuyruk
  sınırı (500, §2) ana kasanın kuyruğu için ortaktır.

**Durum yayını.** `GET /v1/durum` yanıtı:

```json
{ "v": 1, "version": 1842, "full": false,
  "hub": { "terminalId": "…", "cloud": "offline", "pending": 37, "conflicts": 0 },
  "tickets": [ { "id": "…", "tableId": "…", "label": "Masa 3 · Ç-4", "lines": [], "total": 0, "lockedBy": { "terminalId": "…", "staffName": "…", "until": "…" } } ],
  "removed": ["…"] }
```

- `since` yoksa, ana kasanın son 200 değişikliğinden eskiyse ya da ana kasa
  yeniden başladıysa (`epoch` değiştiyse) `full: true` ile tam anlık görüntü
  döner: açık adisyonlar (yerel + sunucudan son bilinen; `localFloor.ts`
  `withLocalTickets`), masa durumu, kilitler. Değilse yalnız değişen
  adisyonlar ve kapananlar (`removed`).
- Menü, ayar ve masa planı yayınlanmaz: her istemci bunları internet varken
  kendi anlık görüntüsüne (§5, `snapshots.ts`) almıştır.

**Kalp atışı ve eşikler.**

| Ölçü | Değer |
| --- | --- |
| Uzun yoklama süresi | 20 sn (boş yanıt = kalp atışı) |
| Komut zaman aşımı | 5 sn; sonra aynı `requestId`/`opId` ile 1, 2, 4 … 15 sn arayla yeniden |
| "Ana kasa" göstergesi | yeşil: son başarılı yanıt ≤ 25 sn; sarı: 25–45 sn ya da son 3 denemeden biri başarısız; kırmızı: > 45 sn ya da üst üste 3 başarısız |
| Kilit kiralaması | 60 sn; açık ekranda 20 sn'de bir yenilenir |
| Nonce ve zaman penceresi | ±90 sn (ana kasa saatine göre), nonce 5 dk saklanır |

### 23.6 Kimlik ve güven

- **İki ayrı sır.** Bulut ana kasa seçilince şube için iki sır ve artan
  `epoch` üretir (şifreli saklar, `hub.sign.ts`):
  - **Taşıma sırrı:** yalnız ana kasaya gider (`GET /pos/hub` → `secret`).
    Her istemci yalnız kendi taşıma anahtarını alır:
    `deviceKey = HMAC-SHA256(secret, "dev:" + terminalId)`. Yerel ağdaki istek
    ve yanıt imzası bununla atılır; ana kasa her cihazınkini türetebilir.
  - **İşlem sırrı (`opSecret`):** buluttan hiç çıkmaz. Her terminal (ana kasa
    dahil) yalnız kendi işlem anahtarını alır:
    `opKey = HMAC-SHA256(opSecret, "op:" + terminalId)`. Taşıma sırrından
    türetilemez; ana kasa başka cihaz adına geçerli işlem imzası üretemez.
- Anahtarlar internet varken tazelenir. Sayfa onları yalnız kasa
  uygulamasının okuduğu kayda yazar; ekran durumunda, kuyrukta ve günlükte yer
  almazlar (testle denetlenir).
- **İstek imzası.** Başlıklar: `X-IK-Device`, `X-IK-Epoch`, `X-IK-Time`,
  `X-IK-Nonce`, `X-IK-Sig` = `HMAC-SHA256(deviceKey, method + "\n" + path +
  "\n" + time + "\n" + nonce + "\n" + SHA256(body))`. Ana kasa yanıtı da imzalar.
  Doğrulama kasa uygulamasında (C#) yapılır; bilinmeyen cihaz, eski dönem,
  yanlış imza, saat farkı ya da tekrar eden nonce sayfaya hiç ulaşmaz.
- **İşlem imzası (`origin.sig`).** Kasa uygulaması atar (sayfa anahtarı
  görmez): `HMAC-SHA256(opKey, opId + "|" + ticketId + "|" + kind + "|" +
  membershipId + "|" + SHA256(kanonik gövde))`. Gövdeden zarf alanları
  çıkarılır: `clientOpId`, `version`, `offline`, `clientAt`, `localPrinted`,
  `tempNumber`. Geçici kalem kimliği (`tmp-…`) imzada kalır; ana kasa sunucu
  kimliğini koyunca eşlemeyi `origin.lines` ile bildirir, bulut her eşlemeyi
  aynı adisyonda o eklemenin kalemi olarak doğrular. `origin.epoch` imzalayan
  anahtarın dönemidir.
- **Ana kasa imzayı doğrulamaz** (işlem anahtarını bilmez); yalnız
  `origin.terminalId`'nin isteği gönderen cihaz olduğunu denetler ve imzayı
  olduğu gibi taşır. Doğrulama bulutta, aktarım ucundadır.
- **Dönem.** Bulut son 5 dönemin anahtarlarını kabul eder (`HUB_EPOCH_WINDOW`);
  daha eskisi `HUB_EPOCH` ile döner. Ana kasa değişince eskisi 7 gün
  (`HUB_HANDOVER_MS`) daha aktarım yapabilir; süre dolunca ya da ana kasa
  kapatılınca `HUB_NOT_HUB`. Devirler `pos_branch_hubs.handovers` listesinde
  (`[{ terminalId, until }]`, en çok 5, her biri kendi süresiyle) tutulur: hızlı
  A→B→C değişiminde A'nın hakkı ezilmez; yeniden ana kasa olan listeden çıkar.
- **Personel kanıtı.** Ana kasa personeli yeniden doğrulamaz. Bulut aktarımda
  personelin etkin ve satış yetkili olduğunu ve köken cihazda **işlemden önceki**
  7 gün içinde (`HUB_STAFF_PROOF_MS`, cihazdaki çevrimdışı PIN kaydının ömrü;
  oturum geçersizleştirme ve eşleme anından sonra) internet varken PIN ile
  girdiğini denetler; yoksa `HUB_STAFF_NOT_ALLOWED` (kayıt silinmez, asıl
  cihazda çözülür). Pencere aktarım anına göre değil işlemin zamanına göre
  ölçülür: işlem zamanı ana kasanın işlemi aldığı an (`origin.hubAt`, sunucu
  saatine çevrilmiş) ile cihazın `clientAt`'ından erken olanı, en çok 7 gün
  (`HUB_OP_MAX_AGE_MS`, eski ana kasanın aktarım hakkı) geriye ve şimdiden ileri
  değil. İşlemden sonraki giriş sayılmaz (5 dk saat payı). Bunun için
  `pos_staff_logins.recent` son girişleri tutar (saatte en çok bir, en çok 64,
  ~15 gün). Kanıtı yalnız PIN'li çevrimiçi giriş (`login`, `loginByPin`) yazar;
  telefondan QR onayıyla açılan oturum PIN değildir, yazmaz. Oturum yenileme
  ucu yoktur; çevrimdışı PIN girişi sunucuya gitmez, yazmaz.
- **İptal.** Terminal kaldırılınca şube sırları aynı işlemde hemen yenilenir
  (yeni dönem, başlangıç anı `keys[].t`). Ana kasa `GET /pos/hub` yanıtında
  şubenin geçerli terminal listesini alır (`hub.terminals`: eşli ve
  kaldırılmamış terminal kimlikleri, küçük harf) ve kasa uygulamasına iletir;
  listede olmayan cihaz yerel ağda `401 HUB_DEVICE_REVOKED` alır (keşif de
  yanıtlanmaz). Liste hiç gelmediyse (eski sayfa) her geçerli anahtar kabul
  edilir; liste bir kez geldiyse sonraki kayıtta yoksa son bilinen liste
  bellekte kalır — kesintide ana kasa iptal edilmiş cihaza yeniden açılmaz.
  Bulutta kaldırılmış terminalin aktarılan işlemi iptalden **önce** yapılmışsa
  kabul edilir (kesintide yapılmış satış kaybolmaz) ve `pos.hub_relay_flagged`
  ile işaretlenir; **sonra** yapılmışsa `403 HUB_TERMINAL_REVOKED` ve
  `pos.hub_relay_rejected`. "Sonra" sinyali, güçlüden zayıfa: (1) ana kasanın
  işlemi aldığı andaki dönem (`origin.hubEpoch`) iptalden sonra başlamış;
  (2) ana kasanın alış anı (`origin.hubAt`, gönderimdeki `sentAt` ile ana kasa
  saat farkı düzeltilerek) iptalden 1 dakikadan (`HUB_REVOKE_GRACE_MS`) fazla
  sonra; (3) bu alanlar yoksa cihazın `clientAt`'ı. `hubAt`/`hubEpoch`'u ana
  kasa yazar; istemcinin gönderdiği köken bu alanları taşıyamaz (protokol
  yalnız `terminalId, deviceTime, sig, epoch, terminalName` alır). Sınırlar:
  ana kasa saati gönderimden önce değiştirilirse düzeltme yanılır; iptalden
  hemen önce cihazda yapılıp ana kasaya iptalden sonra ulaşan işlem de
  reddedilir; `clientAt` cihaz beyanıdır (yalnız eski sayfa için). Yetkisi
  alınmış personelin işlemi reddedilir.

### 23.7 Kilit, sıra ve çakışma

- **Sıra:** ana kasa tek yazandır. Gelen komutlar tek tek, geliş sırasıyla
  işlenir (`navigator.locks` `ik-pos-outbox` altında, §2 "tek gönderen").
- **Masa kilidi:** dolu masaya `OPEN` gelirse ana kasa yeni adisyon açmaz;
  `rejected: TABLE_BUSY` ve masadaki adisyonun kimliğini döner, istemci o
  adisyona geçer.
- **Adisyon kilidi:** istemci adisyon ekranını açınca `/v1/kilit` ile 60 sn'lik
  kiralama alır ve 20 sn'de bir yeniler. Kiralama başkasındaysa ekran salt
  okunur açılır ("Masa 3 şu an Kasa 2'de · Ayşe"). Ana kasanın kendi ekranı da
  aynı kurala uyar. Kiralama süresi dolan adisyon serbest kalır; ayrıca her
  komut `base` taşıdığından (§2) kilitsiz gelen eski komut `rebase.ts`
  kurallarıyla yeniden uygulanır ya da çakışmaya düşer. Kilit kolaylıktır,
  güvence `base` denetimidir.
- **Ana kasa yeniden başlarsa:** kiralamalar bellektedir ve kaybolur; `epoch`
  değişir, istemciler tam anlık görüntü alır ve açık ekranlar kiralamayı
  yeniden ister. Kuyruk ve adisyonlar IndexedDB'de kalır.
- **İnternet dönünce:** ana kasa kendi kuyruğunu `sync.ts` ile aktarır;
  aktarılan işlemler sunucuda başka cihazdan yapılmış değişiklikle çakışırsa
  bugünkü kurallar (§3, `rebase.ts`) uygulanır. Çakışma listesi **ana kasada**
  görünür; istemcide ilgili adisyon "Ana kasada bekliyor" rozetiyle salt okunur
  kalır. Bu dönemde iki merkez yoktur: sunucu tek doğrudur, ana kasa yalnız
  geride kalan işini bitirir.

### 23.8 Geçiş ve hata durumları

**İstemcinin yol seçimi** (personel kip seçmez; her 3 sn'de yeniden
değerlendirilir):

1. Ana kasa ulaşılabilir ve `hub.cloud` `offline` ya da `pending > 0` ise →
   **ana kasa üzerinden** (istemcinin kendi interneti olsa bile). Gerekçe:
   aynı anda bir kısım cihaz buluta, bir kısmı ana kasaya yazarsa aynı masa iki
   yerde değişir.
2. Değilse, bulut ulaşılabilir ise → **bulut** (bugünkü yol).
3. İkisi de yoksa → **yalnız kendi kuyruğu** (bugünkü §1–§22 davranışı; ikinci
   kasa kendi yazıcısına §22 ile basar).

Ekranda iki ayrı gösterge: **İnternet** (mevcut `Connectivity`: çevrimiçi /
zayıf / çevrimdışı) ve **Ana kasa** (yeşil / sarı / kırmızı, §23.5 eşikleri;
ana kasanın kendisinde "Merkez: n cihaz bağlı · k işlem bekliyor").

**Tek kez işlenme.** İstemci komutu önce kendi kuyruğuna (`outbox`) yazar,
sonra ana kasaya gönderir; kayda `relayState: 'sending' | 'relayed'` ve §2'deki
`maybeSent` gibi `maybeRelayed` yazılır.

- `accepted` ya da `duplicate` gelince kayıt `relayed` olur ve istemcinin
  kendi eşitleyicisi onu **göndermez**; yayın adisyonu içerene kadar ekranda
  "Ana kasada" rozetiyle kalır, sonra silinir.
- Yanıt gelmezse aynı `opId` ile yeniden gönderilir; ana kasa kendi kuyruğunda
  ya da aktarılmışlar günlüğünde (`relaylog` deposu, 7 gün) `opId`'yi bulursa
  `duplicate` döner.
- Ana kasa bir daha hiç ulaşılamazsa ve kayıt `maybeRelayed` ise, internet
  gelince istemci kaydı **kendisi** gönderir. Ana kasa da göndermişse sunucu
  `clientOpId` tekilliğiyle ikincisini `duplicate` sayar. Yanlış taraf
  "iki yoldan gitmiş tek kayıt"tır, kayıp değil. Mutfak fişi bu durumda iki
  kez çıkabilir (§22 kuralı: eksik fiş yerine çift fiş).

| Durum | Davranış |
| --- | --- |
| Ana kasa kapandı / uyudu | Göstergeler kırmızı; istemci 3. yola düşer. Kasa uygulaması açıkken bilgisayarın uykuya girmesini zaten engeller (README "Pencere"). Ana kasa açılınca istemci `merhaba` + tam anlık görüntüyle döner; kendi kuyruğundaki ana kasaya hiç gitmemiş kayıtları sırayla ana kasaya gönderir. |
| Ana kasanın IP'si değişti | İnternet yoksa: istemci UDP 47821 yayınıyla yeniden bulur (§23.10); bulamazsa son bilinen adreslerin hepsini dener; personel "Ana kasa adresi" alanına elle IP girebilir. İnternet varsa: bulut yeni adresi dağıtır. |
| Sayfa yeniden yükleniyor | `503 HUB_NOT_READY`; istemci aynı `opId` ile yeniden dener (§23.4). |
| Kısmi internet: ana kasada var, istemcide yok | Ana kasa `cloud: online` ve `pending = 0` yayınlar; istemci yine ana kasaya gönderir (bulut yok). Ana kasa kaydı kuyruğa alır ve eşitleyici hemen sunucuya yollar: ana kasa vekil gibi çalışır. Kilit ve sıra yine ana kasadadır. |
| Kısmi internet: istemcide var, ana kasada yok | 1. kural: ana kasa ulaşılabilirse istemci ana kasaya yazar, bulut atlanır. Ana kasa ulaşılamazsa istemci buluta yazar; bu adisyonlar ana kasaya dönüşte sunucudan gelir, ana kasanın kuyruğundaki aynı masa işlemleri §3 kurallarıyla çakışabilir. Saha listesi: ana kasa kablolu olmalı. |
| Ana kasa kuyruğu dolu | `rejected: QUEUE_FULL`; istemci kaydı kendi kuyruğunda tutar (3. yol). |
| İki cihaz kendini ana kasa sanıyor | Olamaz: rolü yalnız paneldeki seçim verir; seçim kesikte değişmez. Eski ana kasa seçimi internet gelince öğrenir, kuyruğu boşaldıktan sonra dinlemeyi bırakır. |

### 23.9 Bulut tarafı değişiklikleri

- **Şema:** `PosBranchHub` (şube başına bir satır): `branchId`,
  `hubTerminalId`, `secret` (şifreli saklanır), `epoch`, `addresses` (son
  bildirilen yerel adres ve kapı listesi), `reportedAt`. Adisyon olayına ve
  ödemeye `relayTerminalId` (nullable): işlemi sunucuya hangi ana kasanın
  taşıdığı. Asıl `terminalId`, `membershipId`, `staffName` işlemi yapan cihaz
  ve personeldir.
- **Seçim ucu (panel):** `PUT /pos/branches/:id/hub` `{ terminalId | null }`:
  yetki şube yönetimi; sır ve epoch yenilenir; denetim kaydı.
- **`GET /pos/hub` (terminal):** ortak `{ role, terminalId, name, epoch,
  addresses, port, opKey }`; ana kasaya ek olarak taşıma `secret`, istemciye
  kendi `deviceKey`'i; ikisine de bir önceki dönemin karşılığı (`prev`).
  Ana kasa seçilmemişse `null`. `/pos/terminal` yanıtına özet eklenir.
- **Adres bildirimi (rendezvous):** ana kasa köprüsü (`Bridge.Hello`) yetenek
  bildirimine `hub: { addresses: ["192.168.1.20"], port, epoch }` ekler; bulut
  `PosBranchHub.addresses`'i günceller ve istemcilere `GET /pos/hub` ile verir.
- **Aktarım ucu:** `POST /pos/hub/replay`. Yetki: ana kasanın terminal
  anahtarı (personel oturumu gerekmez; ana kasa ekranında kimse giriş yapmamış
  olabilir) ve terminalin o şubenin ana kasası ya da devir süresindeki eski
  ana kasa olması (`HUB_NOT_HUB`). Gövde `ReplayDto` ile aynıdır; her işleme
  `origin: { terminalId, membershipId, staffName, deviceTime, sig, epoch?,
  lines? }` eklenir. Sunucu her işlem için: `sig`'i köken terminalin işlem
  anahtarıyla (son 5 dönem, §23.6) doğrular; köken
  terminalin aynı şubede olduğunu, personelin etkin ve satış yetkili olduğunu
  denetler; `StaffCtx`'i köken terminal ve personelle kurar,
  `relayTerminalId`'yi ana kasa yapar ve mevcut `replay` yolunu çağırır.
  `ReplayOpDto`'ya isteğe bağlı `origin` alanı eklenir; `POST /pos/replay`
  `origin`'li işlemi reddeder (yalnız aktarım ucu kabul eder).
- Ana kasanın kendi personelinin işlemleri bugünkü `POST /pos/replay` ile
  gider. Eşitleyici kaydı `relayed` alanına göre iki uca ayırır; aynı
  adisyonun sırası korunur (aynı adisyondaki kayıtlar tek uca, sırayla).
- **Adisyon başı ucu:** `POST /pos/hub/tickets` `{ ids }` (1–100 UUID).
  Yetki aktarım ucuyla aynı (terminal anahtarı, personel gerekmez, yalnız ana
  kasa ya da devir süresindeki eski ana kasa). Yanıt
  `{ tickets: [{ id, version, status }] }`: yalnız bu şubenin adisyonları;
  bulunmayan ya da başka şubenin/hesabın adisyonu yanıtta yoktur. Kalem, tutar,
  müşteri, not dönmez. Kilit ekranındaki ana kasanın eşitlemesi içindir (§23.4).
- **Yazdırma:** `localPrinted` (§22) zarf alanıdır, imzaya girmez. Aktarılan
  SEND'de ister asıl cihaz (kendi bastıysa) ister ana kasa (kendisi bastıysa)
  yazmış olsun sunucu kabul eder: işaretli yazıcının mutfak işi "basıldı"
  kaydedilir, yeniden basılmaz. Aynı `clientOpId` ikinci kez (öteki yoldan)
  gelirse `duplicate` döner ve mutfak işi yeniden oluşmaz.

#### Mutfak fişi (kesikte başka cihazın gönderimi)

- **Asıl cihaz kendi yazıcısından bastıysa** (SEND `localPrinted` ile gelir):
  ana kasa basmaz, işareti olduğu gibi kuyruğuna alır ve buluta taşır.
  Yanıtta `print: { by: "client" }`.
- **Asıl cihaz basamadıysa** (yazıcısı yok ya da basamadı ve ana kasaya
  ulaşıyor): SEND işaretsiz gider. Ana kasanın interneti varsa basmaz
  (`by: "server"`, sunucu basar). Yoksa ana kasa kendi yazdırma paketiyle (§22
  akışı ve yönlendirmesi) basar: yalnız kesintide eklenip henüz basılmamış
  kalemler; fişte geçici numara ve "Garson: Ayşe (Kasa 2)" biçiminde asıl
  personel ve cihaz. Basılan yazıcıların işareti ana kasanın kaydına
  `localPrinted` olarak yazılır; basım bitene kadar kayıt buluta gönderilmez.
  Yanıt basımı en çok 2,5 sn bekler (kasa uygulaması sayfayı 4 sn bekler);
  sürerse `done: false` döner, son durum ilk sonuç kaydına yazılır ve tekrar
  gelen istek onu alır. Asıl cihaz yanıttaki işaretleri kendi kaydına da
  yazar; kayıt internet gelince kendi kuyruğundan giderse de fiş yeniden
  basılmaz.
- **Sonucu gelmeyen basım (istemci).** Yanıt `done: false` derse asıl cihaz
  kaydına `relay.printPending` yazar ve kaydı kendi kuyruğundan işaretsiz
  göndermez: ana kasaya ulaşıyorsa aynı işlemi yeniden sorar (ilk sonuç
  kaydının son durumunu alır, işaretleri yazar); ulaşamıyor ve internet varsa
  bulutu sorar (`GET /pos/ops/:id`): işlem ana kasadan gelmişse kendi gönderimi
  `duplicate` olur (sunucu tek mutfak işi oluşturur, e2e: "mutfağa gönderim iki
  yoldan gelirse tek mutfak işi"). 30 dk (`HUB_PRINT_UNSURE_MS`) içinde sonuç
  yoksa "mutfakta kontrol edin" uyarısıyla kendisi gönderir.
- **Ana kasa basarken kapanırsa.** Basım niyeti basımdan önce kayda
  (`hubPrint: { state: "printing", marks, lines }`) yazılır, bitince `done`.
  Açılışta `printing` kalmış kayıt yeniden basılmaz: beklenen işaretler ve
  "gönderildi" işareti yazılır, durum `unsure` olur, ilk sonuç kaydı
  `print.unsure: true` döner ve "Mutfak fişi belirsiz: mutfakta kontrol edin"
  uyarısı çıkar (çift fiş yerine tek uyarı). Basılmamış olabilir; bu bilinçli
  tercihtir.
- **Adisyon adı.** Ana kasa başka cihazın açtığı adisyonun masa adını kendi
  masa planından (`tableId`) bulur (ad imzalı alanlarda yoktur); masasız
  (paket, hızlı satış) geçici adisyon "Kasa 2 · Ç-3" biçiminde görünür.
- **Ana kasanın basamadığı istasyon** (yazıcısı paketinde yok, ör. başka kasaya
  USB ile bağlı; yazıcı hatası; paket ya da kasa uygulaması yok) sessiz
  kalmaz: yanıtta `missed: [{ station, reason }]` (`NO_PRINTER`, `FAILED`,
  `NO_KIT`), asıl cihazda uyarı, ana kasa ekranındaki göstergede ve bildirimde
  görünür. O yazıcı için işaret yazılmaz; internet gelince sunucu basar.
- **Aynı gönderim iki kez** (yeniden deneme, sayfa yenileme, asıl cihazın kendi
  kuyruğu): ana kasa ilk sonuç kaydından yanıtlar ve yeniden basmaz (içerik izi
  `localPrinted`'ı saymaz); bulut aynı `clientOpId`'yi bir kez uygular.
- Ödeme (`PAY`) ana kasa üzerinden yalnız §24 kuralıyla gider (kesintide,
  tutarla, nakit); "sonra eşle" kart ve bölmeli ödeme `HUB_ONLINE_ONLY`.
- **Rapor:** eşitleme raporu (`terminal/sync-reports`) ana kasa için aktarılan
  işlem sayısını cihaz cihaz içerir; panelde "kesintide Kasa 2'den 14 işlem,
  ana kasa üzerinden aktarıldı" görünür.

### 23.10 Keşif

Sırasıyla:

1. **Bulut (rendezvous):** internet varken `GET /pos/hub` adres listesini verir.
   İstemci bunu IndexedDB'de saklar. Kesik başladığında ilk denenen adres budur.
2. **Yerel ağ yayını:** istemci UDP 47821'e (255.255.255.255 ve alt ağ yayın
   adresi) `{ "q": "ik-hub", "b": SHA256(branchId)[0..8], "n": nonce }` gönderir;
   ana kasa imzalı `{ "addr", "port", "epoch", "sig" }` ile yanıtlar. Şube
   kimliğinin özeti dışında bilgi yayınlanmaz. mDNS seçilmedi: .NET Framework
   4.8'de hazır değil ve Android'de çok noktaya yayın kilidi ister.
3. **Elle IP:** kasa uygulamasının "Ana kasa adresi" alanı (ve ileride mobil
   ayarı). İmza yine zorunludur; elle girilen yanlış cihaz reddedilir.

### 23.11 İstemciler

**İkinci Windows kasa (bu sürüm).** Bağlantıyı C# kurar, sayfa köprüden
konuşur:

- C# `ik.pos.hub` kaydından ana kasa adresini ve `deviceKey`'i okur
  (`ik.pos.terminal` gibi, 5 sn'de bir), `merhaba` + uzun yoklama döngüsünü
  çalıştırır, durumu `ik.pos.relay.state`'e, bağlantı bilgisini
  `ik.pos.relay.link` (`{ at, ok, latencyMs, hubTerminalId }`) kaydına yazar.
- Sayfa göndereceği kaydı (`origin.sig` sayfada WebCrypto ile hesaplanır)
  `ik.pos.relay.q`'ya koyar; C# alır, imzalar, gönderir, sonucu
  `ik.pos.relay.r[opId]`'ye yazar (§22 yazdırma kanalıyla aynı kalıp, aynı
  "8 sn'de alınmazsa geri çek" kuralı).
- Düz tarayıcıda (kasa uygulaması yok) istemci rolü yoktur: tarayıcı yerel
  ağda imzalı HTTP isteğini yapabilir ama HTTPS sayfasından `http://192.168…`
  isteği karışık içerik ve özel ağ erişimi kurallarına takılır. Seçilmedi.

**Garson ve patron uygulamaları (sonra).** Sözleşme yalnız §23.5–§23.6'dır:

- Uygulama yerel uygulamadır (tarayıcı değil); HTTP'yi doğrudan yapar.
  Android'de `usesCleartextTraffic` yalnız özel ağ adreslerine açılır
  (network security config); iOS'ta yerel ağ izni ve `NSLocalNetworkUsageDescription`
  gerekir.
- `deviceKey` güvenli depoda (`expo-secure-store`) tutulur; çevrimdışı PIN
  `offlinePin.ts` kurallarının taşınmış haliyle.
- Uygulama kendi kuyruğunu tutar (en az: `opId`, `maybeRelayed`, yeniden
  gönderim). İnternet de ana kasa da yoksa garson uygulaması **sipariş almaz**
  ("Ana kasaya ulaşılamıyor"); yalnız Windows kasalar §1–§22 ile tek başına
  çalışır.
- Patron uygulaması `GET /v1/durum` ile salt okur (açık masalar, bekleyen
  işlem). Ciro ve rapor kesikte yoktur.
- Uygulamalar terminal olarak eşlenmelidir (`device-pairing.ts` akışı); kişisel
  personel uygulaması oturumu ana kasaya yazma yetkisi vermez.

### 23.12 Sınama

- **C# birim denetimleri** (`HubTests.cs`, `BridgeTests.cs` kalıbı: `Check`,
  `Until`, sahte kapılar): `TcpListener`'ı `127.0.0.1:0` üzerinde açar;
  HTTP ayrıştırma sınırları (64 KB, 8 KB, yarım istek, zaman aşımı), imza
  doğrulama, saat penceresi, nonce tekrarı, yanıt imzası, `503 HUB_NOT_READY`,
  uzun yoklamanın sürüm değişince erken dönmesi, UDP keşif yanıtı. Sayfa yerine
  `IHubPage` arayüzünün sahtesi kullanılır. Linux CI'da `dotnet tests.dll` ile
  koşar (yalnız geri döngü adresi; güvenlik duvarı sınanmaz).
- **Ortak imza vektörleri:** `apps/web/src/pages/pos/offline/hub/vectors.json`
  hem vitest hem C# denetiminde okunur; iki taraftaki HMAC ve kanonik gövde
  aynı sonucu vermelidir (`EscPos.cs` ile `escpos.js` özet karşılaştırması
  gibi).
- **Web vitest:** ana kasa tarafı (komut kabulü, `Ç-n` verme, `TABLE_BUSY`,
  kiralama, `duplicate`, kuyruk dolu, `origin` yazımı, aktarılan işlemin iki
  uca ayrılması) ve istemci tarafı (yol seçimi tablosu §23.8, `maybeRelayed`
  sonrası kendi gönderimi, iki gösterge) sahte taşıyıcıyla; mevcut
  `runtime.test.ts` / `sync.test.ts` kalıbı.
- **API e2e** (`apps/api/test/pos-hub.e2e-spec.ts`): ana kasa seçimi ve sır
  yenileme; `GET /pos/hub` iki rol; aktarım ucunda geçerli işlem, yanlış imza,
  başka şube terminali, ana kasa olmayan terminal, etkin olmayan personel,
  aynı `clientOpId`'nin hem `/pos/replay` hem `/pos/hub/replay`'den gelmesi
  (tek uygulama), `relayTerminalId` kaydı, `localPrinted`.
- **CI "Kasa penceresi (Windows)":** iki kasa **penceresi** aynı makinede
  bugün açılamaz: tek örnek kilidi ikinci açılışı ilk pencereye yönlendirir,
  ikisi aynı kapıyı ister ve gerçek sunucu adresi gerekir. Önerilen: aynı işte
  `tests.exe` içinde ana kasa `HubServer` ve istemci `HubClient` gerçek
  Windows ağ yığınında (geri döngü ve makinenin kendi yerel IP'si) uçtan uca
  konuşur; `netsh` kuralının kurulup kaldırılması yönetici adımı olarak
  sınanır. İki pencereli deneme için ayrı veri klasörü ve kapı alan bir deneme
  derlemesi gerekir; ilk dilimlere alınmaz.
- **Sahada:** iki gerçek kasa ve bir modemle: modemin WAN kablosu çekilir,
  Kasa 2'den sipariş → ana kasada mutfak fişi; ana kasa kapatılıp açılır;
  modem yeniden başlatılıp IP değişir; WAN geri takılır, panelde işlemlerin
  Kasa 2 personeli adına ve tek kez göründüğü doğrulanır.

### 23.13 Dilimler

Her dilim ayrı PR'dır ve kendi denetimleriyle tek başına birleşebilir;
özellik paneldeki "Ana kasa" seçimi yapılmadıkça kapalıdır.

| # | Dilim | Dosyalar | Bağımlılık |
| --- | --- | --- | --- |
| A | Bulut: ana kasa seçimi, sır, `GET /pos/hub`, aktarım ucu | `apps/api/prisma/schema.prisma` + yeni göç; yeni `apps/api/src/pos/hub.controller.ts`, `hub.service.ts`, `hub.dto.ts`, `hub.spec.ts`; `offline.dto.ts` (`origin`), `offline.service.ts` (köken ile `StaffCtx`, `relayTerminalId`); `printing/bridge.controller.ts` (Hello'da `hub` adresi); `apps/api/test/pos-hub.e2e-spec.ts` | yok |
| B | Kasa: taşıyıcı çekirdeği | yeni `apps/windows-branch/Hub.cs` (dinleyici, HTTP ayrıştırma, imza, nonce, uzun yoklama, UDP keşif, `HubClient`), `HubTests.cs`; `build.py` (`BRIDGE` listesine ekleme) | yok |
| C | Web: merkez çekirdeği (saf mantık) | yeni `apps/web/src/pages/pos/offline/hub/` (`protocol.ts` tipler ve sürüm, `sign.ts` WebCrypto HMAC, `vectors.json`, `server.ts` kabul/sıra/kilit/yayın, `client.ts` yol seçimi ve `maybeRelayed`, testleri); `idb.ts` (sürüm 2, `relaylog` deposu) | yok |
| D | Web: bağlama ve ekran | `runtime.ts` (merkez ve istemci rolü, `submit` yolu), `sync.ts` (iki uca ayırma), `outbox.ts` (`relayState`, `origin`), `connectivity.ts` (ana kasa göstergesi), `snapshots.ts` (`ik.pos.hub` saklama), satış ekranı göstergesi, panel "Ana kasa" seçimi | A, C |
| E | Kasa: pencereye bağlama ve kurulum | `Kasa.cs` (rol, `ik.pos.hub.*` / `ik.pos.relay.*` kanalı, elle IP alanı), `Setup.cs` (güvenlik duvarı kuralı, `HubPort`), `Policy.cs` (kapı okuma), `README.md`, `BASLA.txt` | B |
| F | Uçtan uca ve saha | `.github/workflows/kasa-pencere.yml` + `pencere-sina.ps1` (`HubServer`/`HubClient` Windows denemesi, `netsh` kuralı), saha kontrol listesi bu belgede | D, E |

- **Paralel yazılabilir:** A, B ve C birbirinin dosyasına dokunmaz; sözleşme
  bu bölümdür. D ile E de paralel yazılabilir (biri `apps/web`, öteki
  `apps/windows-branch`); ikisi yalnız `localStorage` anahtar adlarında
  (§23.4, §23.11) anlaşır.
- D, `runtime.ts` ve `sync.ts`'e dokunan tek dilimdir; bu iki dosyaya başka
  dilim dokunmaz.
- B ile C'nin imza vektörleri ortak dosyadır: önce C `vectors.json`'u yazar, B
  onu okur (B, C birleşmeden önce kendi kopyasıyla başlayıp birleşince
  ortak dosyaya geçebilir).

### 23.14 Yapılmayanlar (bu tasarım)

- İkinci kasadan nakit dışı ödeme ana kasa üzerinden (nakit §24'te yapıldı).
- Ana kasanın kendiliğinden devralınması, yedek ana kasa, cihazlar arası
  eşler-arası çakışma çözümü.
- Başka kasanın USB yazıcısına ana kasa üzerinden basım (ağ yazıcıları ve ana
  kasanın kendi yazıcıları basılır; basılamayan istasyon görünür biçimde
  bildirilir, fişi internet gelince sunucu basar).
- Birden çok alt ağ, VPN, ağlar arası yönlendirme.
- Yerel kanalda şifreleme (yalnız imza).
- Kesikte rapor ve ciro.

### 23.15 Açık sorular

- Aktarım ucunda iptal edilmiş terminalin işlemi kabul edilsin mi (öneri: kabul
  + işaret), personel yetkisi o an mı kesik anındaki haline göre mi
  değerlendirilsin (öneri: o an; yetkisi alınmış personelin işlemi çakışma
  listesine düşer).
- Taşıma sırrının kasa uygulamasında durması: ele geçerse yerel ağda ana kasa
  gibi davranılabilir, ama işlem anahtarı ayrı olduğundan başka cihaz adına
  bulutun kabul edeceği işlem üretilemez.

## 24. İkinci kasadan kesintide nakit ödeme (yerel merkez üzerinden)

Ürün kararı: kesintide ikinci kasa da nakit alabilir; kasiyer hiçbir durumda
ödeme alamaz hâlde kalmaz.

### 24.1 Akış (ikinci kasa, ana kasa yolunda)

1. Kasiyer nakit tutarı girer. Ödeme kuyruğa POS-10b biçimiyle hazırlanır
   (`mode: AMOUNT`, `amount`, `tendered`, `expectedRemaining`).
2. **Para alınmadan önce (1. aşama: ayırma)** ana kasadan kısa süreli ödeme
   ayırması istenir: ödemeyle aynı içerik, ayrı `opId` ve `reserve: true`
   (`/v1/komut`, en çok `payCheckMs` = 2,5 sn). Ana kasa yalnız denetler:
   adisyon kapanmış, hesap ödenmiş, kalan değişmiş ya da tutar kalandan
   fazlaysa `PAY_STALE` / `TICKET_CLOSED` (para alınmaz). Aynı adisyonda
   başka kasanın ödeme ayırması varsa `PAY_BUSY` döner; bu **engel değil
   bilgidir**: "Başka kasada (ad) ödeme alınıyor olabilir. Önce oraya sorun."
   ve "Yine de al" düğmesi (ödeme kuyruğa ve ana kasaya gider; çift tahsilat
   olursa bulut kasa farkına yazar). Adisyonu yalnız açık tutmak (kiralama)
   ayırma sayılmaz. Kabulde ana kasa yalnız bellekte ayırma tutar
   (`payReserveMs` = 75 sn); **ödeme oluşmaz, kuyruğa yazılmaz**. Kesin kayıt
   gelmezse ayırma kendiliğinden düşer. Aynı cihaz art arda yeniden ayırırsa
   toplam süre ilk ayırmadan en çok `payReserveMaxMs` (3 dk); sonra ayırma
   tutulmaz. Ana kasa ürün fiyatını
   ya da ödeneni bilmiyorsa karar buluta kalır.
3. Ayırma verildiyse ya da yanıt yoksa fiş ve çekmece §22 ile ödemeyi alan
   cihazda çıkar ve ödeme cihaz kuyruğuna yazılır. Yanıt yoksa ekranda
   "ana kasaya ulaşılamadı, ödeme bu cihazda bekliyor" yazar; kayıt sonra ana
   kasaya ya da internet gelince buluta gider.
4. **Kesin kayıt (2. aşama).** Para alındıktan sonra kuyruktaki kayıt fiş
   sonucuyla (`localPrinted`; boş liste "bu cihaz basamadı") ana kasaya
   gönderilir; işaret ayrı mesaj değildir, kaydın kendisindedir. Ulaşmazsa
   cihaz kuyruğu aynı `opId` ile yeniden dener; yol kaybolsa da cihazdaki
   kopya asıl kayıttır (bulut `clientOpId` ile tek sayar). Ana kasa kesin
   kaydı **reddetmez** (para alınmıştır; karar bulutta, 24.2) ve yalnız o
   kasanın kendi ayırmasını bırakır (başkasınınki süresine kadar uyarı olarak
   kalır). Cihaz kendi bastıysa işaret ana kasadaki kayda yazılır. **Cihazın
   yazıcısı yoksa** ana kasa kapanış fişini mutfak fişi yoluyla basar: niyet
   basımdan önce kalıcı yazılır, yarıda kalırsa yeniden basılmaz; çekmece ana
   kasada açılmaz. Basamazsa görünür uyarı; fişi internet gelince sunucu
   basar. Basım sürerken cihaz kaydını işaretsiz göndermez. Fiş sonucu ya da
   ana kasanın kararı belli olmadan ödeme buluta gitmez; işaretsiz gelen
   kayıt (eski sürüm) en çok `payMarkWaitMs` (60 sn) bekler, sonra buluta
   gider ve ana kasada "fiş belirsiz" uyarısı çıkar.
5. Ana kasa yayına ödeneni ekler (`HubTicket.paid`, `paidOps`); öteki
   cihazlar kalanı buradan hesaplar, gönderen kendi ödemesini iki kez saymaz.
6. İnternet gelince ana kasa ödemeyi asıl cihaz ve personel adına gönderir.
   Tutar, alınan nakit, yöntem ve görülen kalan imzalıdır (`origin.sig`).
   Bulut nakit olduğunu, ödeme yetkisini (`POS_TAKE_PAYMENT`, terminal rolü)
   ve personel kanıtını yeniden denetler. Ödeme satırı alan personele
   (`takenByMembershipId`) yazılır; kasa şube ve iş günü başınadır (POS-8),
   nakit günün açık kasasına ve X raporunda alan personele düşer. Aynı ödeme
   iki yoldan gelirse (`clientOpId`) bir kez uygulanır.

Kesintide kart, yemek kartı, cari ve öteki yöntemlerin düğmeleri kapalıdır;
altında "Çevrimdışı: yalnız nakit alınır" yazar, düğmenin erişilebilir
açıklaması nedenini söyler (§14 kuralı).

### 24.2 Bulutta çakışma ve fazla tahsilat (para kaybolmaz)

Ana kasa ile bulut arasında yarış kalırsa (ör. öteki ödeme buluta önce
ulaştı) bulut ödemeleri sırayla uygular; ana kasadan gelen nakit reddedilmez:

| Durum | Sonuç |
| --- | --- |
| Kalan değişti, alınan ≤ yeni kalan | Ödeme güncel kalanla işlenir; ana kasada bilgi: "hesap değişmişti, şu tutarla işlendi; para üstü şu" (`rebased`, `pos.hub_pay_rebased`). |
| Alınan > yeni kalan > 0 | Kalan kadarı işlenir, fazlası kasa farkı (`OVERPAID`). |
| Kalan 0, adisyon kapandı | Tamamı kasa farkı (`OVERPAID` / `TICKET_CLOSED`). |
| İş günü kapandı | Tamamı kasa farkı (`DAY_CLOSED`). |
| Personel ya da cihaz ödeme alamaz | Tamamı kasa farkı (`UNAUTHORIZED`). |
| Günün kasa oturumu yok (POS-8) | Tamamı kasa farkı (`DRAWER_REQUIRED`); "kasaya işlenmeli". |
| Kaldırılan kasa, iptalden önce alınmış | İşlenir, `pos.hub_relay_flagged` ile işaretlenir (§23.6). |
| Kaldırılan kasa, iptalden sonra | Reddedilir (`HUB_TERMINAL_REVOKED`); `pos.hub_relay_rejected` denetim kaydında tutar, alınan ve bahşişle görünür. |
| İmza geçerli, personel kalıcı reddedildi (`HUB_STAFF_NOT_ALLOWED`) | Ödeme işlenmez; tutarın tamamı kasa farkı (`UNAUTHORIZED`), kesin sonuç. İmza geçersizse yazılmaz (sahte kayıtla fark şişirilemez). |
| Ödeme kasada "alınmadı" diye kapatılmıştı | Tamamı kasa farkı (`PAYMENT_ABANDONED`); cihaz bir kısmını önceden farka yazdıysa kalanı ikinci fark olur. Notu kimin, ne zaman kapattığını yazar ve paranın gerçekten alınıp alınmadığının kontrolünü ister; adisyonda başka ödeme varsa "olası mükerrer" der (`docs/sozlesme/uygulanan-islemler.md`). |
| Öteki kalıcı sunucu reddi (nakit) | Tamamı kasa farkı (`REJECTED`), kesin sonuç. Geçici hatalar (oturum, bulunamadı, sürüm, bekleyen kart, 5xx) yeniden denenir. |
| Kasiyer çakışmayı cihazda zaten çözdü | Güvenilir bağ: aynı anahtarla cihazın yazdığı kasa farkı ya da "kalanı işle, fazlasını iade et"in türetilmiş anahtarlı ödemesi. Ana kasa kopyası işlenmez, fark yazılmaz. Bağ yoksa fark yazılır; aynı adisyonda aynı personelin başka ödemesi varsa notu "olası mükerrer: şu ödemeyle karşılaştırın" der. |

**Para değişmezi.** Alınan nakdin her kuruşu ya adisyon ödemesi, ya bahşiş,
ya para üstü, ya kasa farkıdır; toplam alınana eşittir. Kısmi işlemede
adisyona kalan kadarı, bahşiş olduğu gibi işlenir; ödeme satırının
`tendered` değeri farka giden kadar azaltılır, böylece verilen para üstü
aynı kalır. Hiçbir şey işlenemezse bahşiş dahil kasada kalan nakdin tamamı
(`amount + tip`) farka yazılır; verilen para üstü notta ve denetim kaydında
(`tendered`, `change`) durur. Aynı ödeme öteki yoldan işlenmişse
(`duplicate`) yeni fark yazılmaz, sonuç kayıtlı ödeme ve farktan verilir.
Kısmi işlenip farkı yazılamadan kesilen kayıt, tekrar geldiğinde eksik farkı
yazar. Eşzamanlı yazım çözülemezse o kayıt görünür hata (`POS_HUB_PAY_RACE`,
yeniden denenir) olur, paketin geri kalanı durmaz.

Kasa farkı `pos_cash_diffs` satırıdır: `KEPT`, asıl cihaz ve personel; notta
"iade/kontrol gerekli" (yetkide "yetki kontrolü gerekli") ve personel adı
yazar. Panelde Kasa farkı raporunda nedeniyle ("Ödeme alma yetkisi yok")
ve gün sonu kasa raporunda görünür; denetim kaydı `pos.hub_pay_held`. Ana
kasada uyarı gösterilir. Aynı ödeme sonra cihazın kendi kuyruğundan gelirse
yeniden işlenmez. Ana kasa bir ödemeyi sonradan reddederse kayıt silinmez:
cihaz kuyruğunda kalır ve internet gelince aynı kurala girer.

Yönetici kararı (ürün sahibi aksini derse değişir): değişmiş ama yeten kalanla
işleme ve yetkisiz nakdin kasa farkına düşmesi bu şekilde kalır.

**Ana kasada "at/sil" yok; kayıt takılı kalmaz.** Ana kasaya gelmiş nakit
ödeme kullanıcı eliyle atılamaz. Bulutun kalıcı reddinde (para izi kasa
farkında ya da denetim kaydında) kayıt kuyruktan "yöneticide" olarak düşer:
sonuç günlüğünde görünür kalır, adisyonun sonraki işlemleri beklemez. Geçici
hatalar yeniden denenir. Aynı ödemenin iki yoldan yarışı (`POS_HUB_PAY_RACE`)
en çok `PAY_RACE_MAX_ATTEMPTS` (5) kez kendiliğinden denenir; sonra görünür
çakışma olur (yalnız "yeniden dene"; "silinemez; asıl cihazda ya da yönetici
çözecek"). Ana
kasa bir ödemeyi sonradan reddederse kasiyere görünür uyarı çıkar ("parayı
yeniden tahsil etmeyin") ve kayıt cihaz kuyruğunda kalır.

**Mali belge.** Kasa farkına alınan tutar için mali belge (fiş/e-belge)
kesilmez; bilinçli: yönetici farkı çözerken (iade ya da kasaya işleme) karar
verir. Adisyona işlenen kısım bugünkü akışla belgelenir.

**İmza dışı alanlar.** `origin.sig` zarf alanlarını kapsamaz:
`clientOpId`, `version`, `offline`, `clientAt`, `localPrinted`, `tempNumber`.
`localPrinted` cihazın (ya da ana kasanın) bastığı fiş/çekmece işaretleridir;
yalnız sunucunun aynı fişi yeniden basıp basmayacağını belirler, tutara
dokunmaz. Değiştirilirse en kötü sonuç fazladan ya da eksik fiş olur.
`clientAt` cihazın işlem saatidir; iş günü ataması, raporda sıralama ve
kampanya saati (§25) için kullanılır, sunucu saatle sınırlar. Tutar, alınan, bahşiş,
yöntem ve görülen kalan imzalıdır.

### 24.3 Yapılmayanlar

- Kesintide kart, yemek kartı, cari, e-belge: değişmedi. e-belge için yeni akış
  yok; sunucu ödeme işlendiğinde bugünkü akışı çalıştırır.
- İade, ödeme silme, indirim kesintide kapalı kalır.
- Ana kasa yanıt vermeden kapanırsa (yanıt yolda kaldı) ödeme hem ana kasada
  hem cihazda olabilir: bulut bir kez uygular.
- Ödeme ayırması yalnız ana kasanın belleğindedir; ana kasa yeniden başlarsa
  ayırmalar düşer (ödeme oluşmadığı için para kaybı yok).
- Ana kasa kendi ayırmasını yeniden başlayınca unutur; uyarı o an görünmez
  (ödeme yine alınır, çift tahsilat bulutta kasa farkı olur).

## 25. Kesintide kampanya saati

Kural: kampanya, işlemin sunucuya ulaştığı ana değil **yapıldığı ana** bakar.
17:59'da indirimli satılan içecek 18:40'ta eşitlense de indirimli kalır.

- **Kalemin sipariş anı** (`orderedAt`): kesintide eklenen kalemde komutun
  `clientAt`'i, çevrimiçinde kayıt anı. Sonradan değişmez; adet, taşıma, bölme,
  birleştirme ve kısmi iptalde korunur.
- **Aynı ürün yeniden eklenirse** sunucu, kasanın kesintide gösterdiği kalemlere
  uyar; yoksa alınan nakit tutmaz. Yalın ürün kayda geçmemiş kaleme
  katılır ve onun anını taşır. Seçeneği ya da bileşeni olan ürünün her
  eklemesi ayrı kalemdir ve kendi anını taşır; yalnız tek eklemede dağıtılan
  aynı seçimler birleşir. Kasa bu kuralı değiştirirse sunucu da değişmelidir.
- **Kuyrukta azaltma ve silme:** kira kesintide dolmuş ya da araya öteki kasa
  girmiş olsa da, kayda geçmemiş ve aynı kişinin eklediği kalem taslak sayılır.
  Kayda geçmiş ya da başkasının eklediği kalem kuyruktan da azaltılamaz;
  iptal ya da zayi gerekir. Çevrimiçi kural değişmedi.
- **Hesap anı** (`promotionsAt`): kampanyalar her komutta o komutun anıyla
  hesaplanır. Kalem kampanyası kalemin sipariş anına, adisyon kampanyası hesap
  anına bakar. Hesap anı adisyonda geriye gitmez: geç gelen eski komut, sonra
  yapılmış işin sonucunu değiştirmez. Ödeme yeniden hesap yapmaz; ilk ödemeden
  sonra kampanya bugünkü gibi donar.
- **Yeni açılan kampanya:** otomatik kampanya, açıldığı andan önce verilmiş
  siparişe uygulanmaz; başlangıç tarihi daha eski yazılsa da böyledir. Yoksa
  kesintide alınan nakit, sonradan düşen tutarla uyuşmazdı. Elle seçilen ve
  kuponla uygulanan kampanyada bu sınır yoktur. Kapatılıp yeniden açılan ya da
  içeriği değiştirilen kampanyanın değişme anı tutulmaz; bu durum sınır dışıdır.
- **Kişiye özel kampanya:** `autoPromotions` satırında `name` boş gelir. Kasa boş
  adın yerine "İndirim" yazar.
- **Kasa saati:** `autoPromotions.serverNow` paketin hazırlandığı sunucu anıdır.
  Kasa, kendi saatiyle arasındaki farkı bununla bulur.
- Tarih, haftanın günü ve saat aynı andan, şubenin saat diliminde okunur.
  Kampanya günü takvim günüdür, iş günü kapanış saatine bakmaz (değişmedi).
- **Hangi komutta:** yalnız kuyruğa girebilen komutta ve terminalin çevrimdışı
  satışı açıkken. Kampanya/kupon seçme, taşıma, birleştirme gibi yalnız
  çevrimiçi yapılan işlemlerde ve çevrimdışı satışı kapalı kasada sunucu saati.
- **Biten kampanya:** süresi dolan otomatik kampanyayı şubenin açık adisyonunda
  bir kalem taşıyorsa, o adisyon kapanana dek `autoPromotions` paketinde kalır.
  Ayrıca bitişten sonra 12 saat her kasaya verilir: kuyruğu gönderilmemiş
  siparişi sunucu bilmez, kural düşerse kasa indirimsiz tutar gösterir, sunucu
  indirimli kaydederdi.
- **Sınırlı kampanya:** toplam ya da müşteri başına kullanım sınırı olan otomatik
  kampanya kesintide uygulanmaz; kalan hak doğrulanamaz. Kasa indirimsiz tutarı
  ve nedenini gösterir, nakit bu tutarla alınır. Sunucu kesintide yapılan
  işlemi aynı kuralla hesaplar. Adisyon indirimi kesintiden önce aldıysa ve kasa
  indirimsiz kalanla ödeme gönderdiyse indirim ödemeden önce düşer. Bağlantı
  gelince ilk işlemde kampanya yeniden değerlendirilir.
- **Sınırlar** (`offline-time.ts`): yalnız `offline: true` komutta. Beyan yoksa
  ya da bozuksa, 5 dk'dan ileri, 12 saatten eski veya adisyonun açılışından
  5 dk'dan öncesiyse sunucu saati geçerlidir. Cihazın açılış saati yalnız
  kesintide açılmış adisyonda alt sınırdır. Çevrimiçi komutta `clientAt`
  kampanyaya etki etmez.
- **Ana kasa üzerinden** (§23, §24): ikinci kasanın beyanı geçerlidir, ama ana
  kasanın işlemi aldığı andan 5 dk'dan ileri olamaz; ileriyse alma anı geçerlidir.
- `created_at` sunucu saati kalır: günlük satış sınırı, taslak denetimi,
  sıralama ve raporlar ona bağlıdır.
- **Kalan risk:** `offline: true` cihazın beyanıdır. Eşlenmiş kasada oturum
  açmış personel, isteği elle kurarak adisyonun açılışına kadar (en çok 12 saat)
  geri bir an bildirip bitmiş indirimi alabilir. Sunucu bunu gerçek kesintiden
  ayıramaz; olay kaydında `offline` ve `client_at` ile iz kalır. Cihazın saatini
  geri alıp interneti kesmek de aynı sonucu verir. Çevrimdışı satışı kapatmak
  bu yolu tümüyle kapatır.
- **Arşivli kategori:** kategorisi arşivlenen ürün satışta kalır ve kategorinin
  kampanyasını almayı sürdürür. Kasa bu ürünü kategorisiz gördüğünden sunucu,
  `autoPromotions` paketinde ürünü kampanyanın ürün listelerine (kapsam, tetik,
  koşul) tek tek ekler. İndirimin bitmesi istenirse kampanya kapatılır.
- Göç: `20270301185000_pos_siparis_ani` (`pos_ticket_lines.ordered_at`,
  `pos_tickets.promo_at`; ikisi de boş olabilir, eski kayıt doldurulmaz).
