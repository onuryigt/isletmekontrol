# POS-3: Salon, masa planı, adisyon kilidi, canlı güncelleme, terminal profilleri

Plan: `docs/pos-plan.md` (POS-3 ve "Kardo karşılaştırması ekleri", `K pos/10`
ekleri). Önceki aşamalar: `docs/pos-1.md`, `docs/pos-2.md`. Kardo kayıtları
(`docs/kardo-inceleme/`, `kardo-kayitlari` dalı) masa, adisyon, terminal,
yetki ve tükendi sayfaları için yeniden okundu (aşağıda).

## Ne yapıldı

- **Bölüm ve masa (`PosArea`, `PosTable`).** Bölüm şubeye aittir: ad, sıra,
  ızgara (satır × sütun, 3–30; Kardo'nun 5×8 … 13×21 hazır boyutları
  panelde düğme), satış ekranında kroki ya da liste (`showPlan`), renk
  zamanlayıcısı (bölüm kuralı yoksa işletmeninki) ve aksesuarlar (Kardo'nun
  on aksesuarı: şemsiye, kasa, kapı açık/kapalı, havuz, yangın söndürücü,
  palet, yatay/dikey bölücü, tuvalet; ek olarak bar, mutfak, bitki, merdiven,
  pencere, yazı). Masa: ad (şubede tekil), şekil (dikdörtgen/daire), konum ve
  boyut (hücre), döndürme (0/90/180/270), sandalye. Yeni bölüm listenin
  başına gelir; bölüm ve masa arşivlenir (açık adisyon varken olmaz).
- **Yerleşim sürümü.** Bölümün yerleşimi tek seferde kaydedilir
  (`layoutVersion`); iki yönetici aynı anda kaydederse ikincisi 409
  `POS_LAYOUT_VERSION` alır. Izgara dışı, çakışan ya da aynı adlı masa 400.
  Listede olmayan masa arşivlenir; açık adisyonlu masa kaldırılamaz (409
  `POS_TABLE_HAS_OPEN`). Toplu masa: adet, önek ("Masa", "B"), adlar şubede
  kaldığı numaradan devam eder, ilk boş hücrelere yerleşir.
- **Terminal profili ve ayar kalıtımı (`PosTerminalProfile`, `PosSettings`).**
  Ayar katmanları: kod varsayılanı → işletme → profil → terminal; her katman
  yalnız değiştirdiği anahtarı saklar (`pos/settings.ts`). Anahtarlar:
  masalı/hızlı satış, PIN sonrası açılış (masa planı/hızlı satış), masada
  "Kaydet" sonrası (PIN ekranı/masa planı/adisyonda kal), hareketsizlik
  kilidi (0 = kapalı ya da 10–3600 sn; varsayılan POS-1'in 5 dk'sı), açılışta
  kişi sayısı sor / zorunlu, müşteri adı sor, çoklu adisyon, ödeme bitince
  masa boşalsın (kapalıysa "temizlenecek"), açık adisyonlar listesi,
  "Benim masalarım", masa kartında garson, renk zamanlayıcısı, ekran
  yerleşimi, ürün görseli, sipariş zili, ekran klavyesini gizle, garson
  çağrısı ve zili. Profilin **rolü**: Kasa, Sipariş terminali (ödeme alamaz),
  Müşteri ekranı, Mutfak ekranı, Kiosk, Yazdırma köprüsü (Kardo'nun altı
  türü). Terminale profil, kendine özel ayar ve aynı şubeden **köprü
  terminal** atanır. Ayar değişince terminaller canlı akıştan haber alır.
- **Adisyon ve masa.** `POST /pos/tickets` masayla açılır (`orderType`
  DINE_IN; masasız TAKEAWAY), kişi sayısı ve müşteri adı alır, garson açan
  kişidir. Çoklu adisyon kapalıyken dolu masaya ikinci adisyon 409
  `TABLE_OCCUPIED` (masa başına işlem kilidiyle; eşzamanlı iki açılışta biri
  kazanır). Yeni komutlar: `SET_INFO` (kişi, müşteri adı), `SET_WAITER`
  (başkasına atama `POS_ASSIGN_WAITER`), `SET_STAGE` (sipariş / hesap
  istendi / ödeme alınıyor). Kalem eklenince "son sipariş" zamanı yazılır,
  hesap isteği düşer.
- **Altı masa durumu.** Boş, Temizlenecek, Sipariş bekliyor (açık, kalemsiz),
  Açık, Hesap istendi, Ödeme alınıyor; masada birden çok adisyon varsa en
  ileri durum (`pos/floor.ts`, web'de `lib/posFloor.ts`). Renk zamanlayıcısı
  en eski adisyonun açılışından geçen dakikaya göre; süre sunucu saatine
  göre hesaplanır (terminal saati kaysa da doğru).
- **Düzenleme kirası (kilit).** Personel bazlıdır. Adisyonu açan ya da
  komut gönderen kirayı alır (60 sn); ekran 20 sn'de bir yeniler, adisyondan
  çıkınca bırakır. Başka personelin etkin kirası varken komut ve kira isteği
  409 `TICKET_LOCKED` (kim, hangi terminal, ne zamandan beri ve güncel
  adisyon). Aynı kişi başka terminalde açarsa kira oraya geçer, eski terminal
  salt okunura düşer. `POS_TABLE_TAKEOVER` yetkisi olan **devralır**:
  olay günlüğüne `TAKEOVER`, işlem kaydına `pos.ticket_takeover` yazılır,
  kirayı kaybeden terminale `takeover` bildirimi gider. Ödeme ve iptal kirayı
  temizler; terminal kapanırsa kira 60 sn'de düşer.
- **Canlı güncelleme (`GET /pos/stream`, SSE).** Şube başına; olaylar yalnız
  neyin değiştiğini söyler (`ticket`, `floor`, `menu`, `settings`,
  `takeover`), terminal ilgili özeti yeniden okur; kopan bağlantıda olay
  kaybı olmaz. 15 sn'de bir `ping` (sunucu saati), oturum 5 dk'da bir
  yeniden denetlenir. İstemci başlık taşımak için fetch akışı okur; koparsa
  artan beklemeyle (1–15 sn) yeniden bağlanır, bu arada masa planını 5 sn'de
  bir yoklar ve üst çubukta "Yeniden bağlanıyor" görünür. Caddy'de akış için
  `flush_interval -1`.
- **Tükendi (`PosStockOut`).** Şube başına ürün ya da seçenek; satış
  ekranından `POS_STOCK_OUT` ile (kategori sekmeli, aramalı pencere).
  Pakette `soldOut`; ürün kartı pasif ve rozetli, seçenek pencerede pasif,
  varsayılan seçili gelmez, menü bileşeni seçilemez. Sunucu `ADD_ITEM`'ı 400
  `POS_ITEM_UNAVAILABLE` (`soldOut: true`) ya da `POS_OPTION_UNAVAILABLE` ile
  reddeder. İşaret kaldırılana kadar kalır (kim, ne zaman listede).
  **Kalan adet sayacı** (yalnız ürün): "5 kaldı" yazılır; her satışta koşullu
  düşer (son adedi iki terminal aynı anda satamaz), yetmezse 400 "yalnız N
  adet kaldı", sıfırda ürün tükendi olur; kalem çıkarılınca ya da adet
  azaltılınca geri artar. Ürün kartında "N kaldı" (3 ve altı sarı).
- **Anomali uyarısı.** 12 saatten uzun açık, toplamı eksi ya da kalemli ama
  sıfır toplamlı adisyon masa kartında ve açık adisyonlar listesinde uyarı
  rozetiyle görünür; listede "Uyarılı" süzgeci (Kardo'da 19 saatlik eksi
  toplamlı adisyon uyarısız duruyordu, `K pos/11`).
- **Satış kaydı ve masa raporu.** Masa satışı `sales` tablosuna gerçek masa
  kimliğiyle (`table_key = pos:<masaId>`), masa adı, bölüm adı, kişi sayısı,
  DINE_IN ile yazılır; garson satışın personelidir. Masa raporu satış
  ekranındaki masalardan aralıkta hiç adisyon açılmayanları sıfırla listeler
  ("Adisyon açılmayan masa" kartı; ek süzgeç varken yalnız satışlı masalar).
  Masa geçmişi `pos:` anahtarıyla çalışır.
- **Yetkiler.** `POS_TABLE_TAKEOVER`, `POS_STOCK_OUT`, `POS_ASSIGN_WAITER`
  (POS modülüne bağlı; sahip, işletme yöneticisi, şube müdürü, vardiya
  sorumlusu hazır rollerde; mevcut hesaplara göçle eklenir). Salon,
  profiller ve ayarlar `POS_MANAGE`.
- **Demo.** İki profil (Kasa, Salon el terminali), her şubede Salon (kroki,
  kasa, kapı, tuvalet) ve Bahçe; ilk şubeye el terminali.

## Ekranlar

- **Satış ekranı (`/satis`).** PIN sonrası ayara göre masa planı ya da hızlı
  satış; satış yapmayan rolde rol ekranı. Masa planı: bölüm sekmeleri (dolu
  masa sayısıyla), "Benim masalarım", kroki (ızgara konumunda masalar,
  daire masalar, silik aksesuarlar) ya da liste, masa ara (numara yazıp
  Enter; harf/rakam yazınca arama kutusuna odaklanır), liste görünümünde
  sıralama (yerleşim, durum, son sipariş, en uzun açık, tutar) ve süzgeç
  (tümü, dolu, boş, hesap istendi, uyarılı), F4 hızlı satış,
  durum göstergesi. Masa kartında durum, tutar, kişi, açık kalma süresi,
  son siparişten beri süre, garson, kalıcı rozetler (başkası düzenliyor,
  çoklu adisyon, benim). Sağda açık adisyonlar ve açık toplam. Boş masa →
  kişi sayısı (1–8 düğmeleri, daha kalabalık için adım) ve müşteri adı →
  adisyon; dolu masa doğrudan, çoklu adisyonda seçim ve "Yeni adisyon";
  temizlenecek masada "Temizlendi". Adisyonda masa başlığı, bölüm, kişi
  (dokununca değişir), garson (yetkiliyse başkasına), durum ve süre;
  alt düğmeler Temizle / Hesap iste / Kaydet (ayara göre). Sipariş
  terminalinde ödeme düğmeleri yok. Başkası düzenliyorsa uyarı şeridi
  (kim, hangi terminal), her şey kapalı; "Yenile" ve yetkiliyse "Devral".
  Esc masa planına döner. Üst çubukta Masalar, Tükendi (yetkiliyse) ve
  bağlantı durumu.
- **Panel › Satış ekranı › Salon ve masalar (`/panel/satis-ekrani/salon`).**
  Şube seçimi; bölüm listesi (sürükleyerek ve klavyeyle sıralama, ekle,
  yeniden adlandır, arşivle / arşivi göster ve geri al), bölümün kroki/liste
  anahtarı ve renk zamanlayıcısı ("işletme kuralını kullan", önizleme).
  **Kroki tasarımcısı:** ızgaraya yapışan sürükle-bırak (fare ve dokunmatik),
  seçili masada ad, şekil, genişlik/yükseklik, döndürme, sandalye; aksesuar
  paleti; klavye: oklar taşır, Shift+ok boyutlandırır, R döndürür, Delete
  siler, Ctrl+D çoğaltır, Esc seçimi bırakır, Ctrl+Z / Ctrl+Shift+Z geri al /
  yinele; canlı çakışma denetimi (kaydet kapalı ve nedeni yazılı), kaydet
  değişiklik yokken pasif, kaydedilmemiş değişiklikte çıkış uyarısı, 409
  yerleşim sürümünde "başkası değiştirdi, yeniden yükle" penceresi. Izgara
  boyutu (Kardo'nun hazır boyutları + 3–30) ve toplu masa. Açık adisyonlu
  masada rozet. Izgara erişilebilir (`role="grid"`, konumlu etiketler).
- **Panel › Satış ekranı › Ayarlar ve profiller (`/panel/satis-ekrani/ayarlar`).**
  İşletme geneli ayar formu (Akış / Masa / Cihaz grupları, varsayılan
  göstergesi, sıfırla); profil listesi (ad, rol ve açıklaması, terminal
  sayısı); profil düzenleyicide yalnız değiştirilen anahtar saklanır
  ("İşletmeden: Açık", "İşletmeye bırak"); hazır profiller tek tıkla (Kasa,
  Salon el terminali, Bar, Mutfak ekranı); arşiv (kullanılıyorsa 409 mesajı).
- **Panel › Terminaller.** Rol rozeti, profil ve köprü terminal seçimi,
  "Özel ayarlar" (profilin üstüne) ve geçerli ayar özeti.

## API

| Uç | Kim | Ne |
| --- | --- | --- |
| `GET /pos/floor-plan?branchId&archived` | POS_MANAGE (şube) | Bölümler, masalar (açık adisyon sayısıyla), işletmenin renk kuralları |
| `POST /pos/areas`, `PATCH /pos/areas/:id`, `PUT /pos/areas/order` | POS_MANAGE (şube) | Bölüm: ad, ızgara, kroki/liste, renk kuralları, arşiv, sıra |
| `PUT /pos/areas/:id/layout` | POS_MANAGE (şube) | Yerleşim (masalar + aksesuarlar, `layoutVersion`) |
| `POST /pos/areas/:id/tables` | POS_MANAGE (şube) | Toplu masa |
| `GET/PUT /pos/settings?businessId` | POS_MANAGE (işletme) | İşletme ayarları, profiller, varsayılanlar |
| `POST /pos/terminal-profiles`, `PATCH /pos/terminal-profiles/:id` | POS_MANAGE (işletme) | Profil: ad, rol, ayarlar, arşiv |
| `PATCH /pos/terminals/:id` | POS_MANAGE (şube) | + `profileId`, `settings`, `bridgeTerminalId` |
| `GET /pos/terminal` | Cihaz | + `settings` (rol ve geçerli ayar) |
| `GET /pos/terminal/settings` | Terminal + personel | Geçerli ayar, kaynakları, sürüm, personelin `can` yetkileri |
| `GET /pos/floor` | Terminal + personel | Masa planı özeti (durum, adisyon özetleri, kira, sunucu saati) |
| `POST /pos/tables/:id/clean` | Terminal + personel | Temizlendi |
| `POST /pos/tickets` | Terminal + personel | + `tableId`, `guestCount`, `customerName` |
| `POST /pos/tickets/:id/lock` (`{takeover}`), `POST /pos/tickets/:id/unlock` | Terminal + personel | Düzenleme kirası, devralma |
| `GET/PUT /pos/stock-outs` | Terminal + personel (`PUT`: POS_STOCK_OUT) | Tükendi listesi ve işaret |
| `GET /pos/stream` | Terminal + personel | Canlı akış (SSE) |

Yeni hata kodları: 409 `TABLE_OCCUPIED` (`tickets`), 409 `TICKET_LOCKED`
(`lock`, `ticket`), 403 `TERMINAL_ROLE` (`role`), 403
`POS_TAKEOVER_NOT_ALLOWED`, 403 `POS_ASSIGN_NOT_ALLOWED`, 403
`POS_STOCK_OUT_NOT_ALLOWED`, 400 `POS_TABLE_NOT_FOUND`,
`POS_TABLE_SALES_OFF`, `POS_QUICK_SALES_OFF`, `POS_GUEST_COUNT_REQUIRED`,
`POS_WAITER_INVALID`, `POS_SETTINGS_INVALID`, `POS_PROFILE_INVALID`,
`POS_BRIDGE_INVALID`, `POS_LAYOUT_INVALID`, `POS_LAYOUT_OUT_OF_GRID`,
`POS_LAYOUT_FULL`, `POS_AREA_NAME_TAKEN`, `POS_TABLE_NAME_TAKEN`,
`POS_PROFILE_NAME_TAKEN`, `POS_AREA_ARCHIVED`; 409 `POS_LAYOUT_VERSION`,
`POS_TABLE_HAS_OPEN`, `POS_AREA_HAS_OPEN`, `POS_PROFILE_IN_USE`.

Göç: `20270301000400_pos_3_masalar` (beş yeni tablo RLS'li; adisyona masa,
kişi, müşteri adı, garson, kira ve durum alanları; terminale profil, ayar,
köprü; yetkilerin hazır rollere eklenmesi).

## Testler

- API birim: `pos/settings.spec.ts` (kalıtım, tutarlılık, doğrulama, roller,
  renk eşiği 30/60 dk, altı durum).
- API e2e: `pos-tables` (bölüm, yerleşim, sürüm, arşiv, toplu masa, masaya
  açılış, çoklu adisyon, kişi zorunlu, komutlar, durumlar, renk, satış kaydı,
  masa raporu, hesap ayrımı), `pos-lock` (eşzamanlı kira, devralma, aynı kişi
  başka terminal, süre dolması, ödeme sonrası), `pos-profiles` (kalıtım,
  bar/salon, roller), `pos-stream` (gerçek SSE: olay sırası 2 sn içinde,
  ayar/paket/plan olayları, devralma yalnız kaybedene, kapanınca dinleyici
  temizliği, yeniden bağlanma), `pos-stock-out`.
- Web: `pages/pos/PosTables.test.tsx` (durum/renk/arama/kira saf mantığı, SSE
  ayrıştırma ve yeniden bağlanma, masa planı → açılış → Kaydet, salt okunur
  ve devralma, sipariş terminali, canlı olayla tazeleme ve kopma, yoklama,
  rol ekranı, tükendi), panel testleri (aşağıda).

## Kardo kayıtlarıyla karşılaştırma

| Kardo (kayıt) | Bizde |
| --- | --- |
| Bölümler: ad, satır × sütun (5×8 … 13×21, varsayılan 5×10), sürükle sıralama, arşiv [KK 02:7-24] | Aynısı; ızgara 3–30 serbest, hazır boyutlar düğme |
| Kroki: hücreye yerleşim, 10 aksesuar, masa genişlik/yükseklik/sandalye/dikdörtgen-daire; döndürme yok [K pos/02:25; KK 02:33-41] | Aynısı + döndürme, klavyeyle taşıma/boyut, geri al, canlı çakışma denetimi, 6 ek aksesuar |
| "POS'ta tasarım modu" bölüm başına [KK 02:23] | `showPlan` bölüm başına; ayrıca terminalde kroki/liste anahtarı (yerelde hatırlanır) |
| Toplu masa "Masa Adedi" [KK 02:30] | Adet + önek + sandalye; adlar şubede devam eder |
| Masa durumu Boş/Dolu [KK 02:27-29] | Altı durum |
| Masa renkleri: renk + dakika, işletme geneli [KK 02:46-60] | Aynısı + bölüme özel kural |
| İşletme ayarları (masalı/hızlı satış, sipariş sonrası yönlendirme, parola sonrası sayfa, otomatik şifre ekranı 10–180 sn, ödeme bitince masayı kapat, açık masaları göster, benim masalarım, masa kartında personel, çoklu adisyon, açılışta müşteri adı ve sayısı) [KK 09:133; K pos/06:11-19] | Hepsi; işletme → profil → terminal kalıtımı; kişi sayısı zorunlu ayrı |
| Masa kilidi, zorla alma, "masa devralındı" [K pos/10:31]; personel bazlı [K pos/02:22] | Personel bazlı 60 sn kira; kim/hangi terminal/ne zamandan beri görünür; yetkiyle devral, olay günlüğü ve işlem kaydı |
| Terminal türleri (6) ve bağlı terminal, görünüm, foto, zil, yazılımsal klavye, garson çağırma [K pos/10:14-25; E 01:143-146] | Profil rolü (6) + köprü terminal + aynı anahtarlar; sipariş terminali ödeme alamaz (sunucuda) |
| Tükendi: POS'ta kategori sekmeli ekran, ürün ve opsiyon [K pos/10:28] | Aynısı; canlı yayılır, sunucu reddeder, kim/ne zaman |
| Yetkiler: tükendi yönetimi, kilitli masayı devralma, masayı başka personele atama [KK 04:69] | `POS_STOCK_OUT`, `POS_TABLE_TAKEOVER`, `POS_ASSIGN_WAITER` |
| Masa raporu yalnız adisyonu olan masalar [KK 08:126-148] | Açılmayan masalar da sıfırla |

İç ekranların canlı incelemesi (`kardo-canli-inceleme` dalı,
`docs/kardo-inceleme/pos/11-satis-ekrani-ic-ekranlar.md`, dddcffb) sonrası:

| Kardo (`K pos/11`) | Bizde |
| --- | --- |
| Masa kartı: tutar, son sipariş, açılış süresi; bölüm sekmeleri; bölümler arası masa arama | Aynısı + durum, kişi, garson, kilit, uyarı rozetleri; yazarak arama |
| Sıralama yalnız Varsayılan ↔ Son sipariş | Beş sıralama + beş süzgeç, "Benim masalarım" |
| 19 saat açık, eksi toplamlı adisyon uyarısız | 12 sa üstü / eksi / kalemli sıfır toplam rozeti ve "Uyarılı" süzgeci |
| Ürün satış durumu: Ürünler/Opsiyonlar, Tükenenler sayacı, ikili "Satışta" | Aynısı + kalan adet sayacı, sıfırda otomatik tükendi, canlı yayılım |
| Boş durumlar sessiz | Masa planı, liste, süzgeç, Benim masalarım, açık adisyonlar ve tükendi penceresinde açıklamalı boş durum |
| Self Servis düğmesi tanımlı self servis masasını açar | Bizde "Hızlı satış" (F4) masasız adisyon; ayrı self servis masası gerekmez (paket/gel-al POS-7) |

Kayıtlarda olup POS-3 dışına bırakılanlar: masa taşıma/birleştirme/ürün
taşıma (POS-4), "hesap yazdırılınca renk değiştir" (yazdırma POS-6; bizde
"Hesap iste" aynı durumu verir), "ödeme tamamlanınca adisyonu kapat" (parçalı
ödeme POS-5; bugün ödeme adisyonu her zaman kapatır), müşteri başı servis
ücreti (POS-4), garson çağırma ve zil (POS-7 QR), terminal başına yazıcı ve
mutfak ekranı (POS-6), ÖKC kilidi ve rozeti (POS-9), onay bekliyor rozeti
(POS-4/10). Eski paneldeki "terminal = ayrı e-posta/parola hesabı" modeli
alınmadı: bizde cihaz eşleme kodu + personel PIN'i.

## Varsayımlar

- Satış ekranının iç ekranları Kardo'da canlı görülemedi; masa planı, açılış
  penceresi, kilit şeridi ve tükendi penceresi kendi tasarımımızdır.
- Kira süresi 60 sn, yenileme 20 sn (planın "kira 60 sn sonra düşer" ölçütü).
  Kardo'da süre kayıtta yok.
- "Sipariş bekliyor" = adisyon açıldı, henüz kalem yok (mutfağa gönderim
  POS-6'da; o zaman "mutfağa gitmemiş kalem var" anlamı da eklenebilir).
- "Ödeme bitince masayı kapat" bizde masanın boşalması ya da
  "temizlenecek" olmasıdır; adisyonun kapanması POS-5'te ayrı ayar olur.
- Tükendi işareti elle kaldırılana kadar kalır (Kardo'da kalıcılık kayıtta
  yok). Gün sonunda kendiliğinden sıfırlama POS-8 (gün sonu) ile ayar olarak
  eklenebilir.
- Hareketsizlik kilidi Kardo'nun 10–180 sn aralığını kapsar; POS-1'in 5 dk
  varsayılanı korunsun diye üst sınır 3600 sn, 0 = kapalı.
- Anomali eşiği 12 saat sabit (ayar değil); gerekirse POS-8 gün sonu
  ayarlarıyla ayarlanabilir yapılır. Sayaç yalnız ürün için (seçenek ikili);
  set menü bileşeni sayacı düşürmez, yalnız tükendi işaretine bakar.
- Satış yapmayan roller (müşteri ekranı, mutfak ekranı, kiosk, köprü) bu
  aşamada yalnız rol ekranı gösterir; ekranları POS-6/POS-7/POS-10'da.
- Ayar gelmeyen (POS-3 öncesi) sunucuda satış ekranı POS-1 gibi hızlı
  satışla açılır.

## Bilinen eksikler

- Canlı yayın süreç içidir (tek API süreci). Birden çok süreçte PostgreSQL
  LISTEN/NOTIFY köprüsü `PosEventsService.publish`'e bağlanmalı.
- Tükendi işaretli ürünün adisyonda zaten olan kaleminin adedi artırılabilir
  (engel yeni ekleme için).
- Bölüm/profil adında eşzamanlı iki istek nadiren kodsuz 409 döner (veri
  tutarlı kalır).
- Panelde tükendi listesi yok (satış ekranında var).
- Kasa ajanı keşfiyle köprü önerisi yok (köprü elle seçilir); POS-6 yazıcı
  işiyle.
- Ekran yerleşimi (`layout`), ürün görseli, zil ve garson çağrısı anahtarları
  saklanır ve terminale iner; davranışları ilgili aşamalarda (POS-1b görsel,
  POS-6/7).

## POS-4 için notlar

- Masa taşıma/birleştirme: `PosTicket.tableId` değişir; hedef masada
  `TABLE_OCCUPIED` kuralı (`multiTicket`) ve masa başına işlem kilidi
  (`pg_advisory_xact_lock('pos-table:<id>')`) kullanılmalı; iki adisyonun da
  kirası denetlenmeli (`lockView`, `lockedError`). Satır taşımada alt satırlar
  (`parentLineId`) üst kalemle birlikte gider.
- Her yeni komut `apply` içinde kira ve rol denetiminden geçer (otomatik);
  ek yetki `ctx.access.coversBranch('POS_…', branch)` ile, hata kodu
  `POS_…_NOT_ALLOWED` deseninde. Yerinde yönetici PIN'i için `PosStaffPin`
  doğrulaması (`staff.service.ts` `login`) yeniden kullanılabilir.
- `POS_ASSIGN_WAITER` (garson atama) POS-3'te geldi; POS-4'teki "masayı
  başka personele atama" bu yetki ve `SET_WAITER` komutudur.
- Müşteri başı servis ücreti `guestCount`'u kullanır.
- Olay yayını: komutlar `announce` ile `ticket` olayı yayar; yeni masa
  işlemleri `floor` olayı da yaymalı (iki masa değişir).
- Terminal rolü `terminalSettings(tx, terminalId)`; ayar anahtarı eklemek
  için `settings.ts` `DEFAULT_SETTINGS` + `normalizePartial` + web
  `lib/posFloor.ts` `SETTING_META` (ör. "not zorunlu" ayarları).
