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
  varsayılan olarak son siparişten sayar. Sipariş yoksa ya da taban
  açılışsa en eski açılıştan sayar. Süreler sunucu saatine dayanır.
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
  **Kalan miktar sayacı** yalnız ürünlerde kullanılır. Adetli ürünler için
  tam sayı, kilogramlı ürünler için en fazla üç ondalık girilir. Örneğin
  1,001 kg ile başlayan sayaç, iki ayrı 500 gramlık satıştan sonra
  0,001 kg gösterir. QR sepeti, telefon siparişi ve kasa aynı sayacı kullanır.
  Satış sırasında satır kilidi son miktarın iki kez satılmasını önler.
  Sayaç sıfırda ürünü kapatır. Kalem azaltma veya zayi dışındaki iptal
  çıkarılan miktarı geri koyar. İptali geri almak miktarı tekrar düşürür.
  Gün kapanışı 1 kg altında kalan pozitif miktarları da korur.
  Güncelleme mevcut tam sayaçları korur. Eski sürümde her tartım ayrı
  yuvarlandığından, geçişte tartılı ürünleri tekrar sayıp miktarı güncelleyin.
  Bu sayaç fiziksel depo stok hareketlerinden ayrıdır.
- **Anomali uyarısı.** Eşiği aşan (varsayılan 12 saat), toplamı eksi ya da kalemli ama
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
  çoklu adisyon, benim, onay bekliyor). Açık adisyonlar ve toplam geniş
  ekranda sağda, telefonda alt çekmecede. Boş masa →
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
`POS_TABLE_HAS_OPEN`, `POS_TABLE_HAS_RESERVATION` (`docs/sozlesme/rezervasyon.md`), `POS_AREA_HAS_OPEN`, `POS_PROFILE_IN_USE`.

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
- Anomali eşiği varsayılan 12 saat; geriye dönük düzeltmede ayar oldu
  (`staleMinutes`). Sayaç yalnız ürün için (seçenek ikili);
  set menü bileşeni sayacı düşürmez, yalnız tükendi işaretine bakar.
- Satış yapmayan roller (müşteri ekranı, mutfak ekranı, kiosk, köprü) bu
  aşamada yalnız rol ekranı gösterir; ekranları POS-6/POS-7/POS-10'da.
- Ayar gelmeyen (POS-3 öncesi) sunucuda satış ekranı POS-1 gibi hızlı
  satışla açılır.

## Bilinen eksikler

- Bölüm/profil adında eşzamanlı iki istek nadiren kodsuz 409 döner (veri
  tutarlı kalır).
- Kasa ajanı keşfiyle köprü önerisi yok (köprü elle seçilir); POS-6 yazıcı
  işiyle.
- Sipariş zili POS-6, kiosk ekranı POS-10 sonrasına kaldı. POS-10c ekran
  yerleşimi, POS-7 garson çağrısı ve zili ile D1d ürün görseli ayarı çalışır.
- Yazılımsal klavyeyi gizleme, masa araması ve ad alanlarında geçerli.
  Diğer satış alanları D1a kapsamında.

## Geriye dönük düzeltmeler (Kardo çizelgesi §2.5, D3-1…D3-13)

Kapananlar (eski "bilinen eksikler" dahil):

- **Masa listesi ve sırası (D3-1):** bölüm detayında "Masalar (n)" (ad, durum
  Boş/Dolu/Temizlenecek, sandalye); tutamaktan sürükleyerek ya da Boşluk +
  oklarla sıralanır (`PUT /pos/areas/:id/tables/order`, liste bölümün bütün
  masalarını içermeli). Sıra satış ekranındaki listeye ve "Yerleşim sırası"na
  yansır; kroki kaydı artık sırayı bozmaz (yeni masa sona eklenir).
- **Masa arşivi (D3-1):** `GET /pos/floor-plan?archivedTables=true` bölümün
  arşivli masalarını döner; `PATCH /pos/tables/:id {archived:false}` geri
  alır: eski hücresi boşsa oraya, değilse ilk boş hücreye; şubede aynı adlı
  etkin masa varsa **409 POS_TABLE_NAME_TAKEN**; bölüm arşivdeyse 400
  `POS_AREA_ARCHIVED`. `{archived:true}` krokiden kaldırmakla aynıdır.
- **Kroki (D3-2, C·P3-04):** aksesuarda Dikdörtgen/Daire görünümü
  (`fixtures[].shape`), satış ekranında daire çizilir; seçili öğenin sağ alt
  köşesinde boyut tutamağı (sürükledikçe hücreye yapışır; Shift+ok aynen
  çalışır); boş ızgarada açıklamalı boş durum. **Aksesuar–masa çakışması:**
  aksesuar masanın üstüne binemez (satış ekranında masa kartını örter);
  tasarımcıda kırmızı işaret ve "Kaydedilemez: …" uyarısı, sunucuda 400
  `POS_LAYOUT_FIXTURE_OVERLAP`. Yeni masa ve toplu masa aksesuarın altına
  düşmez. Aksesuarın aksesuarla üst üste gelmesi serbest (ör. bar üstünde yazı).
- **Özel renk (D3-3):** renk kuralında hazır renklerin yanında renk seçici ve
  `#RRGGBB` alanı; geçersiz kod alanda reddedilir.
- **Boş adisyon (D3-4):** hiç kalem eklenmemiş, kişi sayısı ve adı girilmemiş
  masa adisyonu kira bırakılınca (masadan çıkış, Kaydet, kilit) ya da kira
  süresi dolunca (terminal kapandı; masa planı okunurken) kendiliğinden iptal
  olur (`DISCARD {auto: released | lease_expired}` olay günlüğünde). Kişi
  sayısı ya da ad girilen masa bilerek açılmıştır (müşteri oturdu, sipariş
  sonra) ve "Sipariş bekliyor" olarak kalır — Kardo'da bu durum gösterilemez.
  Masasız (hızlı satış) adisyon bu kurala girmez. Kişi sayısı zorunluyken
  açılış penceresi Esc ya da dışarı dokunmayla kapanmaz (Kardo K kod/A:29);
  "Vazgeç" kalır çünkü pencere kapanınca henüz adisyon yoktur. Masa aç + 1
  ürün + Kaydet, kişi sorusu kapalıyken 3 dokunuş (Kardo 3).
- **Salon turu ve sayaç (D3-5):** "Bölümler (n)"; "Rehber · 3 adım"
  (bölüm ekle → masa ekle → kroki kaydet).
- **Yakında (D3-6):** "Ödeme tamamlanınca adisyonu kapat" (POS-5), "Sipariş
  zil numarası" ve "Hesap yazdırılınca masa rengi" (POS-6) ayar sayfasında
  pasif ve "Yakında" rozetli (`SETTING_SOON`).
- **Ad ver (D3-7):** adisyon başlığında "Ad ver" çipi, "müşteri adı sor"
  ayarından bağımsız.
- **Tükendi (D3-8):** pencerede kim ve ne zaman işaretledi; tükendi ürünün
  adisyonda var olan kaleminin adedi artırılamaz (**409**
  `POS_ITEM_UNAVAILABLE`; azaltmak serbest; yeni ekleme 400 kalır); masa
  planının üst çubuğunda da "Tükendi"; panelde **Tükenen ürünler** sayfası
  (`GET /pos/branch-stock-outs`, `DELETE /pos/branch-stock-outs/:id`,
  POS_MANAGE; kaldırma bütün terminallere `menu` olayıyla yansır).
- **Dar ekran (D3-9):** masa planında 900 px altında yan panel yerine
  "Açık adisyonlar · ₺toplam" düğmesi ve alttan çekmece.
- **Çok süreç (D3-11):** `PosEventsService` her süreçte ayrı bir bağlantıyla
  `LISTEN pos_events` eder; yayın yerelde hemen teslim edilir ve `NOTIFY` ile
  öbür süreçlere gider. İletide süreç kimliği var: kendi yayını iki kez
  teslim edilmez. NOTIFY yükü 8000 baytla sınırlı: olay yalnız kimlik/sürüm
  taşır, çok şubeli olayda şube listesi parçalanır, tek şubede bile sığmazsa
  metin alanları düşer. Bağlantı koparsa 0,5–30 sn artan beklemeyle yeniden
  bağlanır; dönünce yerel dinleyicilere `floor`, `menu`, `settings` (tam
  tazeleme) verir ve öbür süreçlere `resync` iletisi gönderir.
  `POS_EVENTS_BRIDGE=off` köprüyü kapatır; bağlantı adresi
  `POS_EVENTS_DATABASE_URL` → `APP_DATABASE_URL` → `DATABASE_URL`.
- **Uzun açık eşiği (C·P3-17, Y-7 ilk parça):** `staleMinutes` ayarı
  (60–2880 dk, varsayılan 720 = 12 sa; işletme → profil → terminal). Masa
  kartı, açık adisyonlar ve "Uyarılı" süzgeci eşiği buradan alır. Panel dikkat
  listesi (`POS_LONG_OPEN`) POS-8'de.
- **Renk tabanı (D3-13):** `colorBase` işletme ayarı (`LAST_ORDER` varsayılan,
  Kardo gibi son siparişten; `OPENED` açılıştan) ve bölüm ayarı
  (`PosArea.colorBase`, boş: işletme). "Hesap istendi" ve "ödeme alınıyor"
  masada zamanlayıcı nötr; hesap fişi basılınca 5 dk gri kuralı POS-6'da.

Bilinçli farklar (Kardo'dan farklı, madde sayılmaz):

- **Garson atama (C·P3-07, Kardo K kod/A:114):** Kardo'da adisyonun sahibi
  personel, yetkisi olmasa da adisyonu başka personele atayabiliyor. Bizde
  yetkisiz kişi masayı yalnız kendine alabilir; başkasına atamak
  `POS_ASSIGN_WAITER` ister (403 `POS_ASSIGN_NOT_ALLOWED`). Bilinçli olarak
  daha sıkı: atama masanın sorumluluğunu ve garson raporunu değiştirir.
- **Boş adisyon:** Kardo adisyonu ilk üründe yaratır; biz açılışta yaratıp
  boş kalırsa iptal ederiz (yukarıda). Fark: kişi sayısı girilmiş masa
  ürünsüz de "dolu" görünür.

[D1d devri](pos-d1d.md) ile açılışta ve “Ad ver” penceresinde Türkçe
ekran klavyesi, çoklu adisyonda son sipariş hesabı, tükendi işaretinin
şube saati, onay rozeti ve telefon düzeni tamamlandı. POS-4 taşıma,
birleştirme ve ürün taşıma işlemlerini getirdi. Para çekmecesi (POS-6/8),
ödeme sonrası kapatma (POS-5), sipariş zil numarası ve hesap fişi rengi
(POS-6), müşteri ekranı, KDS, yazıcı ve zil (POS-6), ÖKC (POS-9) ve
kiosk (POS-10 sonrası) bekliyor.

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
