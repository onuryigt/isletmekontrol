DURUM: tamam

# 12 — Kardo Loyalty (Ajan B): Loyalty Ürünleri, Loyalty Adisyonları, Hareketler, Müşteriler

Okuma: 13 Aralık 2026 (TR). Yalnızca yapı; gerçek veri yok.

## Genel not
Loyalty aboneliği açılınca sol menüdeki "Kardo Loyalty" tek girişli tanıtım bağlantısı olmaktan çıktı; açılır gruba dönüştü (alt girişler: Genel Bakış, Kurulum, Program Kurgusu, Cüzdan Ayarları — Ajan A; Loyalty Ürünleri, Loyalty Adisyonları, Hareketler, Müşteriler — bu dosya). Breadcrumb biçimi: Gösterge Paneli › Kardo Loyalty › <sayfa>. Ortak yollar /loyalty/... altında.

### Loyalty Ürünleri — /loyalty/products
- Menü yolu: Sol menü › Kardo Loyalty › Loyalty Ürünleri.
- Amaç: Ürün bazında loyalty indiriminin kaç adet üründe ve toplam ne kadar uygulandığını gösteren SALT OKUNUR rapor. (Adı yanıltıcı: bu bir ürün tanımlama/CRUD ekranı DEĞİL; ödül ürünü ya da puan fiyatı burada tanımlanmıyor.) Alt başlık: ürün bazında loyalty indirim toplamları.
- Üst düğmeler / işlemler: yok (Ekle, dışa aktarma, yazdırma düğmesi yok).
- Filtreler:
  - Tarih aralığı | tarih aralığı seçici (tam genişlik çubuk, takvim simgesi, sağda temizle "X") | ön ayarlar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel | varsayılan: son 7 gün (bugün dahil, 7 günlük aralık "gg Aaa yyyy → gg Aaa yyyy" biçiminde). Açılır pencerenin başında "En fazla 90 gün" notu (özel aralık üst sınırı; "Tüm zamanlar" ön ayarı yine de seçilebiliyor). "Özel" seçilince iki aylık yan yana takvim (ay ve yıl açılır kutuları, önceki/sonraki ok düğmeleri, hafta Pazartesi başlar), altta "Temizle" ve "Uygula" düğmeleri. "Tüm zamanlar" seçilince sağdaki X kayboluyor. Tarih URL'ye yazılmıyor (yalnız bileşen durumu).
  - Kategori | tek seçimli, aramalı açılır liste ("Ara" kutusu) | menü kategori ağacı iki düzeyli (ana kategori + girintili alt kategoriler; hem ana hem alt seçilebiliyor) — POS Menü kategorilerinin aynısı | varsayılan: boş (tüm kategoriler). Seçim URL'ye ?product_category_id=<kategori kimliği> olarak yazılıyor.
- Sekmeler / görünüm seçenekleri: yok.
- Tablo: sütunlar Ürün | Kategori | Adet | Toplam İndirim (sağa hizalı, para). Başlıklar tıklanabilir değil, sıralama yok. Satır işlemi ya da satır tıklama davranışı görülemedi (liste boş).
- Toplu işlemler / dışa aktarma / sayfalama / arama: yok (sayfalama görünmedi; liste boş olduğu için gizli olabilir).
- Boş durum: tablo içinde tek satır — seçilen aralıkta loyalty indirimi uygulanmış ürün olmadığını söylüyor; düğme önermiyor. "Tüm zamanlar" ile de boş.
- Ekle / Düzenle formu: yok.
- Pencereler: tarih seçici açılır penceresi (ön ayar listesi + özel takvim); kategori açılır listesi.
- Detay sayfası: yok.
- Kaydet sonrası davranış: uygulanmaz.
- İlişkiler / geçişler: veri POS adisyon satırlarından gelir (loyalty indirimi uygulanmış satış satırları; ürün başına adet ve indirim tutarı toplanıyor) — demek ki loyalty indirimi satır/ürün düzeyinde dağıtılıp saklanıyor. Kategori filtresi POS › Menü kategori ağacından besleniyor. Loyalty Adisyonları sayfasının ürün kırılımı gibi çalışıyor.
- Menü dışı alt sayfalar: yok.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: dolu tablo (satır tıklanınca ürün detayına/adisyon listesine gidiyor mu, sayfalama, toplam satırı var mı) — veri yok.

### Loyalty Adisyonları — /loyalty/receipts
- Menü yolu: Sol menü › Kardo Loyalty › Loyalty Adisyonları.
- Amaç: Loyalty aktivitesi (kazanım ya da kullanım/indirim) olan POS adisyonlarının salt okunur listesi. Alt başlık: loyalty aktivitesi olan adisyonlar.
- Üst düğmeler / işlemler: yok (Ekle, dışa aktarma yok).
- Filtreler:
  - Tarih aralığı | tarih aralığı seçici | Loyalty Ürünleri'ndekiyle aynı ön ayarlar (Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel; "En fazla 90 gün" notu; Özel = iki aylık takvim + Temizle/Uygula) | varsayılan son 7 gün | URL'ye yazılmıyor.
  - Arama | metin kutusu, yer tutucu "Müşteri adı veya telefon" | müşteriye göre (ad ya da telefon) süzer; yazdıkça çalışıyor gibi (ayrı Ara düğmesi yok) | URL'ye yazılmıyor.
- Sekmeler / görünüm seçenekleri: yok.
- Tablo: sütunlar Adisyon No | Tarih | Müşteri | Mod | Loyalty İndirimi | İşlemler. Başlıklar düz metin, sıralanamıyor. "Mod" sütunu adisyondaki loyalty kurgusunu gösteriyor (beklenen değerler: Damga | Para Puan | Yüzdelik İndirim — boş liste nedeniyle doğrulanamadı). "İşlemler" sütunu satır işlemi (büyük olasılıkla adisyon detayına git / görüntüle) içeriyor — liste boş olduğundan görülemedi.
- Toplu işlemler / dışa aktarma / sayfalama: görünmedi.
- Boş durum: tablo içinde tek satır — seçilen aralıkta loyalty aktivitesi olan adisyon olmadığını söylüyor; düğme yok. "Tüm zamanlar" ile de boş.
- Ekle / Düzenle formu: yok (adisyonlar POS'ta oluşur).
- Pencereler: tarih seçici açılır penceresi.
- Detay sayfası: görülemedi (satır yok). Beklenen: normal adisyon detayı (Raporlar/Adisyonlar) ya da loyalty özetli adisyon görünümü.
- İlişkiler / geçişler: POS adisyonu → bir müşteriye (loyalty üyesine) bağlanınca ve kurguya göre kazanım/kullanım olunca bu listeye düşer. Bağlantı anahtarları: adisyon numarası (POS adisyonu), müşteri (Loyalty Müşterileri), mod (Program Kurgusu), indirim tutarı (Loyalty Ürünleri'nde ürün kırılımına dağıtılmış hâli). Hareketler sayfasındaki kazanma/kullanma kayıtları bu adisyonlardan doğar.
- Menü dışı alt sayfalar: yok/görülemedi.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: dolu satır, İşlemler menüsünün öğeleri, satır tıklama hedefi, Mod rozetlerinin gerçek değerleri, sayfalama.

### Hareketler — /loyalty/transactions
- Menü yolu: Sol menü › Kardo Loyalty › Hareketler.
- Amaç: Loyalty bakiyesine (puan/damga/para puan/indirim hakkı) etki eden tüm hareketlerin salt okunur defteri (ledger). Alt başlık: puan kazanım ve harcama hareketleri.
- Üst düğmeler / işlemler: yok. Manuel hareket ekleme (puan ekle/çıkar/düzeltme) düğmesi bu sayfada YOK.
- Filtreler:
  - Tarih aralığı | tarih aralığı seçici (aynı ön ayarlar: Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Bu ay, Geçen ay, Tüm zamanlar, Özel; "En fazla 90 gün" notu) | varsayılan: Tüm zamanlar (diğer iki rapordan farklı) | URL'ye yazılıyor: date_from, date_to — göreli belirteçlerle (ör. son 7 gün = "today-6" … "today"); Tüm zamanlar seçiliyken parametre yok.
  - Tür | tek seçimli açılır | Tüm Türler (varsayılan) | Kazanım | Harcama | İade | URL: transaction_type = earn | spend | refund.
  - Durum | tek seçimli açılır | Tüm Durumlar (varsayılan) | Onaylandı | Beklemede | Reddedildi | URL: status = confirmed | pending | declined.
  - Arama | metin, yer tutucu "Müşteri adı veya telefon" | URL'ye yazılmıyor.
- Sekmeler: yok.
- Tablo: sütunlar Tarih | Müşteri | Tür | Durum | Tutar (sağa hizalı). Başlıklar sıralanamıyor. İşlemler sütunu YOK (satır menüsü beklenmiyor). Satır tıklama hedefi görülemedi (liste boş).
- Toplu işlemler / dışa aktarma / sayfalama: görünmedi.
- Boş durum: tablo içinde "Kayıt bulunamadı." (genel boş iletisi, düğme yok).
- Ekle / Düzenle formu: yok.
- Pencereler: tarih seçici; Tür açılır listesi; Durum açılır listesi.
- Detay sayfası: görülemedi.
- İlişkiler / geçişler: Hareket = (tarih, müşteri, tür, durum, tutar). Kazanım hareketleri POS adisyonlarından (Loyalty Adisyonları) doğar; Harcama = ödül/indirim/bakiye kullanımı; İade = iade/iptal edilen adisyonun loyalty etkisini geri alan ters kayıt. Durum alanı onay akışı olduğunu gösteriyor (hareket önce "Beklemede" oluşup "Onaylandı" ya da "Reddedildi" olabiliyor — muhtemelen adisyon kapanınca/ödeme onaylanınca kesinleşme ya da POS Onay Talepleri ile bağlantı; doğrulanamadı). Müşteri bakiyeleri (Müşteriler sayfası) bu defterin toplamıdır.
- Menü dışı alt sayfalar: yok.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: Tutar sütununun birimi (puan mı TL mi damga mı — muhtemelen kurguya göre değişiyor); "Süre dolumu" ve "Manuel düzeltme" türlerinin olmaması (türler yalnız Kazanım/Harcama/İade); Beklemede durumunun neyi beklediği; dolu satır ve detay.

### Müşteriler (Loyalty kartları) — /loyalty/cards
- Menü yolu: Sol menü › Kardo Loyalty › Müşteriler. Navigasyon aramasındaki açıklaması: loyalty müşteri kartları, bakiye ve durum yönetimi. (Yolun adı "cards": kayıt birimi "müşteri" değil "loyalty kartı"; her satır bir müşterinin kartı.)
- Amaç: Loyalty programına kayıtlı müşteri kartlarını, bakiyelerini, kampanya izinlerini ve durumlarını listelemek. Alt başlık: loyalty kartları ve bakiyeleri.
- Üst düğmeler / işlemler:
  - "Excel'e aktar" (indirme simgeli düğme; TIKLANMADI). Altında bilgi notu: e-posta adresleri yalnız kampanya izni veren müşteriler için dosyaya eklenir (KVKK/ileti izni kuralı dışa aktarıma uygulanıyor). Dışa aktarma biçimi: yalnız Excel (tek seçenek, açılır menü yok).
  - "Müşteri Ekle" düğmesi YOK — panelden elle müşteri/kart açılmıyor; kayıt kasada (QR/telefon) ya da müşterinin kendi web/cüzdan kartı akışıyla oluşuyor olmalı.
- Filtreler (tek satır, soldan sağa):
  - Arama | metin, yer tutucu "Ad, telefon, kart kodu veya izinli e-posta" | yazınca yanında "Filtrele" düğmesi beliriyor (yazdıkça değil, düğme/Enter ile uygulanıyor) | URL: user=<metin>. Not: e-posta ile arama yalnız izinli e-postalarda çalışıyor.
  - Tarih aralığı | tarih aralığı seçici (aynı ön ayarlar + "En fazla 90 gün" + Özel takvim) | varsayılan Tüm zamanlar | URL: date_from, date_to (göreli belirteç, ör. son 30 gün = today-29 … today) | büyük olasılıkla kayıt (kart oluşturma) tarihine göre süzer.
  - E-posta doğrulaması | tek seçimli açılır | "E-posta: tümü" (varsayılan) | E-postası doğrulanmış | E-postası doğrulanmamış | URL: email_verified=<değer> (değer tarayıcı aracınca gizlendi; büyük olasılıkla true/false).
  - Kampanya izni | tek seçimli açılır | "İzin: tümü" (varsayılan) | İzin yok | İzin verdi | İzni geri çekti | URL: email_marketing_consent=<değer> ("İzin verdi" = granted; diğerleri görülmedi, muhtemelen none / revoked).
  - "Filtreleri temizle" (X simgeli metin düğme) — tüm süzgeçleri sıfırlıyor, sıralamayı koruyor.
- Sekmeler / görünüm: yok.
- Tablo: sütunlar Müşteri | Telefon | Kart Kodu | E-posta | Kampanya izni | Puan (sıralanır) | İşlem (sıralanır) | Durum (sıralanır) | Kayıt (sıralanır) | İşlemler.
  - Sıralama URL parametresi sort=<alan>, azalan için başına "-": Puan → earned_point, İşlem → transactions_count, Durum → status, Kayıt → created_at. Varsayılan Kayıt azalan (-created_at). Başlık düğmesinin erişilebilirlik etiketi geçerli yönü söylüyor ("Kayıt: azalan sıralı. Sıralamayı değiştir.").
  - Diğer sütunlar sıralanmıyor.
  - "Puan" sütununun alan adı earned_point: bakiye değil "kazanılmış puan" olabilir (toplam kazanım mı güncel bakiye mi — Sorulacak).
  - "Durum" kart durumu (aktif / pasif-engelli gibi; değerler görülemedi). "İşlemler" sütunu satır menüsü içeriyor (durum yönetimi, detay — görülemedi).
- Sayfalama / toplu işlemler: görünmedi (liste boş; seçim kutusu yok).
- Boş durum: "Kayıt bulunamadı." — Tüm zamanlar ve filtresiz de boş; düğme önermiyor.
- Ekle / Düzenle formu: yok (bkz. Müşteri Ekle yok).
- Pencereler: tarih seçici; E-posta açılır listesi; İzin açılır listesi. (Excel'e aktar tıklanmadı.)
- Detay sayfası: görülemedi (kayıt yok). Satır tıklama / İşlemler menüsü üzerinden müşteri detayı, hareket geçmişi, puan düzeltme, kartı engelleme gibi öğeler beklenir.
- Kaydet sonrası: uygulanmaz.
- İlişkiler / geçişler: Hareketler ve Loyalty Adisyonları'ndaki "Müşteri" bu kart kaydına bağlı; İşlem sayısı = hareket sayısı (transactions_count); Kart Kodu cüzdan kartındaki barkod/QR koduyla (Kurulum'daki kod biçimi) eşleşip kasada müşteriyi tanıtıyor; e-posta doğrulama + kampanya izni ayrı alanlar (pazarlama izni yönetimi). Cari Hesap / Müşteriler (/cari...) ile bağı görülmedi — loyalty müşterisi ayrı bir kayıt türü gibi duruyor.
- Menü dışı alt sayfalar: yok/görülemedi.
- Eski panele göre fark: eski panelde yok.
- Görülemeyen / sorulacak: satır menüsü, müşteri detay sayfası, durum değerleri, Excel dosyasının sütunları, kademe (tier) rozetinin listede görünüp görünmediği (kademe sütunu yok), puan sütununun anlamı.

## Kayıt türleri ve alanları (arayüzden çıkarılan model)
1. Loyalty kartı / müşterisi (yol: cards) — alanlar: müşteri adı, telefon, kart kodu (barkod/QR), e-posta, e-posta doğrulandı mı (bool), e-posta pazarlama izni (yok / verdi / geri çekti — üç durumlu, zaman damgalı olabilir), kazanılan puan (earned_point), işlem sayısı (transactions_count), durum (status), kayıt tarihi (created_at). Görünürde kademe alanı yok.
2. Loyalty hareketi (yol: transactions) — alanlar: tarih, müşteri (kart), tür (earn / spend / refund), durum (confirmed / pending / declined), tutar. Tutar birimi kurguya göre (damga, puan, TL) — doğrulanamadı.
3. Loyalty adisyonu (yol: receipts) — ayrı kayıt değil, POS adisyonunun loyalty görünümü: adisyon no, tarih, müşteri, mod (kurgu), loyalty indirimi, işlemler.
4. Loyalty ürün özeti (yol: products) — kayıt değil, toplama raporu: ürün, kategori, adet, toplam indirim; loyalty indiriminin adisyon satırlarına (ürünlere) dağıtıldığını gösteriyor.

## İş kuralları
- Hareket türleri yalnız üç: Kazanım, Harcama, İade. Arayüzde "süre dolumu", "manuel düzeltme", "hediye" türü yok.
- Hareketlerin onay durumu var: Beklemede → Onaylandı | Reddedildi.
- Dışa aktarmada e-posta yalnız kampanya izni verenler için yazılıyor; arama da yalnız izinli e-postada çalışıyor.
- Panelden elle müşteri kartı açılmıyor; hareket elle girilmiyor (bu dört sayfada hiç yazma işlemi yok; tümü salt okunur, tek eylem Excel'e aktar).
- Tarih seçicide "En fazla 90 gün" sınırı (özel aralık için), "Tüm zamanlar" ön ayarı ayrıca var.
- Varsayılan tarih: Loyalty Ürünleri ve Loyalty Adisyonları son 7 gün; Hareketler ve Müşteriler Tüm zamanlar.

## İlişkiler
- POS adisyonu → (müşteri kartı bağlanınca) Loyalty Adisyonları; adisyon satırları → Loyalty Ürünleri (ürün/kategori bazında indirim); adisyon kapanışı/iadesi → Hareketler (earn/spend/refund); Hareketler toplamı → Müşteriler (puan, işlem sayısı).
- Menü kategori ağacı → Loyalty Ürünleri kategori filtresi.
- Kurulum'daki kod biçimi (barkod/QR) → Müşteriler "Kart Kodu".
- Program Kurgusu (mod) → Loyalty Adisyonları "Mod" sütunu.

## Menü dışı yollar ve görünümler
1. /loyalty/products?product_category_id=<id> (kategori süzgeçli görünüm).
2. /loyalty/transactions?date_from=&date_to=&transaction_type=(earn|spend|refund)&status=(confirmed|pending|declined).
3. /loyalty/cards?sort=(±earned_point|±transactions_count|±status|±created_at)&date_from=&date_to=&user=&email_verified=&email_marketing_consent=.
4. Loyalty Adisyonları / Loyalty Ürünleri: tarih ve arama URL'ye yazılmıyor.
(Ajan A'nın sayfalarının yolları gözlemle: /loyalty/dashboard, /loyalty/setup, /loyalty/program, /loyalty/payment-methods — onların kaydı Ajan A'da.)

## Pencereler listesi
1. Tarih aralığı seçici (ön ayar listesi; dört sayfada ortak).
2. Tarih seçici "Özel" iki aylık takvim (Temizle / Uygula).
3. Loyalty Ürünleri › Kategori aramalı açılır listesi.
4. Hareketler › Tür açılır listesi.
5. Hareketler › Durum açılır listesi.
6. Müşteriler › E-posta doğrulaması açılır listesi.
7. Müşteriler › Kampanya izni açılır listesi.
8. Navigasyon arama paleti (üst çubuk "Ara…") — Loyalty sayfalarını açıklamalarıyla listeliyor; Loyalty Adisyonları açıklamasında "ve detayları" ifadesi geçiyor (adisyon detayı var gibi).

## Görülemeyenler
- Tüm listeler boş olduğundan: satır menüleri (İşlemler), müşteri detayı, adisyon detayı, hareket detayı, rozet/durum değerleri, sayfalama, dolu tablo davranışı.
- Excel dosyasının içeriği (tıklanmadı).
- Müşteri Ekle formu ve puan ekle/çıkar pencereleri: bu sayfalarda bu düğmeler yok.

## Sorulacaklar
- Loyalty "ürünü" (ödül ürünü, puan fiyatı) nerede tanımlanıyor? Bu sayfa yalnız rapor; muhtemelen Program Kurgusu'nda (Ajan A).
- Müşteri kartı nasıl oluşturuluyor (yalnız POS/QR/web kart mı)? Panelden manuel puan düzeltme var mı (müşteri detayında olabilir)?
- Hareket durumu "Beklemede" neyi bekliyor; "Reddedildi" ne zaman oluyor?
- Müşteriler "Puan" (earned_point) güncel bakiye mi toplam kazanım mı; damga/para puan modunda ne gösteriyor?
- Kademe (tier) bilgisi listede neden yok; nerede görünüyor?
- Deneme kaydı açılmadı: Loyalty Ürünleri'nde ekleme formu yok.
