DURUM: tamam

# Personel modülü — yeni panel yapısal envanteri (ajan: personel)

Okuma: 13 Aralık 2026 (TR).

### Yönetici & Personel — /shops
- Menü yolu: Personel Yönetimi › Yönetici & Personel
- Amaç: İşletmenin yönetici ve personel hesaplarını listelemek, eklemek ve her birinin ayrıntılı kartını yönetmek.
- Üst düğmeler / işlemler: Başlık "Personel Yönetimi (N)" (kayıt sayısı parantezde), alt başlık "Personel listesi ve yönetimi"; sağ üstte mor "Personel Ekle" düğmesi (sağdan açılan çekmece).
- Filtreler: arama kutusu (ad, soyad veya e-posta ile arama) | metin | — ; "Arşivi Göster" anahtarı | aç/kapa | varsayılan kapalı (açınca arşivlenmiş personel de listelenir; bu hesapta fark görülmedi).
- Sekmeler / görünüm seçenekleri: yok.
- Tablo: sütunlar Personel Adı (baş harf avatarı + ad, mor bağlantı), Email, Telefon (mor, tıklanabilir görünümlü), Pozisyon (ör. Ana Hesap / Personel / Kurye), Personel Rolü (atanmamışsa "—"), İşlemler. "Personel Adı" başlığı düğme olarak işaretli (sıralanabilir). Satır işlemi: göz simgesi "Detayları göster" → personel detay sayfası (/shops/<kimlik>). Ad bağlantısı da detaya gider.
- Toplu işlemler, dışa aktarma, sayfalama: görülmedi (tek kayıt vardı; sayfalama çıkmadı). Dışa aktarma düğmesi yok.
- Boş durum: görülemedi (hesapta ana hesap her zaman listede).
- Ekle formu ("Personel Ekle" çekmecesi; başlıkta simge + "Personel Ekle"):
  | alan | tür | zorunlu | seçenekler / varsayılan | yardım metni özeti |
  |---|---|---|---|---|
  | Personel Adı | metin (yer tutucu "Ad girin") | arayüzde işaret yok (muhtemelen zorunlu) | — | — |
  | Personel Soyadı | metin ("Soyad girin") | işaret yok | — | — |
  | E-Posta | e-posta ("ornek@email.com") | işaret yok (giriş hesabı olduğu için muhtemelen zorunlu) | — | Personelin Kardo'ya kendi hesabıyla gireceği e-posta |
  | Pozisyon | açılır liste | — | Personel (varsayılan), Kurye | — |
  | Personel Rolü | açılır liste ("Personel rolü seçin") | — | işletmede tanımlı roller (bu hesapta: Yönetici, Barista, Şef, Garson, Müdür, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer) | Personelin yetki ve sınırlarını belirleyen, hesap yöneticilerinin tanımladığı rol |
  | İşe Başlama Tarihi | tarih seçici | — | — | — |
  | Toplam Mola Süresi (Dk.) | sayı ("örn. 30") | — | — | Boş bırakılırsa mola süresi çalışma saatine göre hesaplanır (Mola Süreleri kuralları); doldurulursa çalışma süresinden bağımsız sabit mola hakkı |
  | Günlük Ücretsiz İçecek | sayı ("örn. 1") | — | — | — |
  | Satış Ekranı PIN Kodu | metin ("PIN girin") | — | — | Personelin POS ekranına kendi hesabıyla girerken kullandığı şifre |
  | Mesai Aktif | anahtar | — | varsayılan AÇIK | Personele mesai tanımlanabilmesi için açık olmalı |
  | **Mesai planlama** bölümü | | | | Planlayıcı (otomatik vardiya önerisi) bu bilgileri kullanır; boş sınırlar için restoran kuralı geçerli |
  | Çalışma şekli | açılır liste | — | Tam zamanlı (varsayılan), Yarı zamanlı, Çağrı üzerine | — |
  | Haftalık hedef saat | sayı ("Hedef yok") | — | — | — |
  | Haftalık en fazla saat | sayı ("Restoran kuralı") | — | — | — |
  | Günlük en fazla saat | sayı ("Restoran kuralı") | — | — | — |
  | En az dinlenme (saat) | sayı ("Restoran kuralı") | — | — | — |
  | Üst üste en fazla gün | sayı ("Restoran kuralı") | — | — | — |
  | Çalışabildiği günler | çoklu seçim düğmeleri Pzt Sal Çar Per Cum Cmt Paz | — | hiçbiri seçili değil | Hiçbiri seçilmezse her gün planlanabilir |
  | İstasyonlar | çoklu seçim | — | istasyon yoksa "Henüz istasyon yok. Mesai Yönetimi ▸ Planlama Ayarları'ndan ekleyebilirsiniz." | İlk seçilen birincil istasyondur |
  | Planlama notu | çok satırlı metin | — | — | — |
  Alt düğmeler: İptal, Personel Ekle. Formda TELEFON alanı yok (telefon sütunu listede var; telefon "Kişisel Bilgiler" sekmesinde düzenleniyor). Kaydet denenmedi (kural: personel eklenmez) → doğrulama iletileri görülmedi.
- Detay sayfası (/shops/<kimlik>): üstte geri oku, avatar, ad soyad, e-posta, durum rozeti ("Aktif"). Beş sekme, her biri ayrı alt yol:
  1. **Genel Bakış** (kök yol): "Özet" kartı (pozisyon rozeti; İşe Başlama Tarihi, Haftalık Mesai (saat), Haftalık Mola (dk), Telefon); "Bu Hafta Mesai" kartı (haftanın tarih aralığı, "Tümünü Gör" → Shift Bilgileri sekmesi; boşken "Bu hafta için planlanmış mesai yok"); "Aktif Hedefler" kartı ("Hedef Ekle" düğmesi → "Yeni Hedef" çekmecesi, personel önceden seçili gelir; boşken "Bu personele atanmış aktif hedef yok"). Yeni Hedef çekmecesi alanları Hedefler sayfasındakiyle aynı (aşağıya bkz.).
  2. **Hesap Ayarları** (/account): salt okunur liste — E-Posta, Personel Adı, Pozisyon, Personel Rolü, İşe Başlama Tarihi, Toplam Mola Süresi (Dk.), Günlük Ücretsiz İçecek, Satış Ekranı PIN Kodu (maskeli, yanında göster/gizle göz simgesi — tıklanmadı), Mesai Aktif (Evet/Hayır rozeti); "Mesai planlama" alt bölümü: Çalışma şekli, Haftalık hedef saat, Haftalık en fazla saat, Günlük en fazla saat, En az dinlenme, Üst üste en fazla gün, Çalışabildiği günler ("Her gün"), İstasyonlar. "Düzenle" → "Hesap Ayarları" çekmecesi: ekle formunun aynısı, ancak E-Posta devre dışı (değiştirilemez); alt düğmeler İptal / Kaydet. Ana hesapta Pozisyon "Ana Hesap" gösteriliyor.
  3. **Kişisel Bilgiler** (/personal): profil fotoğrafı alanı + Telefon, Doğum Tarihi, Uyruk, Kimlik Numarası, Cinsiyet, Kan Grubu, Engellilik Durumu, Medeni Hal, Çocuk Sayısı, Eğitim Durumu, Tamamlanan Eğitim, Son Eğitim Kurumu. "Düzenle" çekmecesi: Profil Fotoğrafı (dosya yükleme), Telefon (tel), Doğum Tarihi (tarih), Uyruk (metin), Kimlik Numarası (metin), Cinsiyet (Seçilmedi/Erkek/Kadın/Diğer), Kan Grubu (Seçilmedi/A+/A-/B+/B-/AB+/AB-/0+/0-), Engellilik Durumu (Seçilmedi/Engel Yok/Birinci/İkinci/Üçüncü Derece), Medeni Hal (Seçilmedi/Evli/Bekar/Boşanmış), Çocuk Sayısı (sayı), Eğitim Durumu (Seçilmedi/Mezun/Öğrenci), Tamamlanan Eğitim (Seçilmedi/İlkokul/Ortaokul/Lise/Ön Lisans/Lisans/Yüksek Lisans/Doktora/Yok), Son Eğitim Kurumu (metin). Kaydedilmedi.
  4. **Diğer Bilgiler** (/other): üç bölüm — Adres Bilgileri (Adres, Ülke, Şehir, İlçe, Posta Kodu, Ev Telefonu), Banka Bilgileri (Maaş (sayı), Maaş Günü (sayı, varsayılan 1), Banka Adı, Hesap Türü (Seçilmedi/Vadeli Hesap/Vadesiz Hesap/Çek/Diğer), Hesap Numarası, IBAN), Acil Durum İletişim (Yakın Adı, Yakınlık Derecesi (serbest metin), Yakın Telefonu). "Düzenle" çekmecesi aynı alanlar; kaydedilmedi.
  5. **Shift Bilgileri** (/shifts): hafta gezgini (önceki/sonraki ok, "Bu hafta" düğmesi, tarih aralığı + yıl), görünüm değiştirici (ızgara / liste), "Yeni Mesai" (mor) ve "İndir" (dosya indirme; tıklanmadı, biçim görülmedi). Boş durum "Bu hafta için planlanmış mesai yok". "Yeni Mesai" → "Yeni Mesai Ekle" çekmecesi: Tarih (tarih seçici, haftanın ilk günü önceden dolu, temizleme ×), Mesai Başlangıç (saat, varsayılan 09:00), Mesai Bitiş (saat, varsayılan 17:00); İptal / Kaydet. Kaydedilmedi (gerçek kişiye mesai kuralı).
- Kaydet sonrası davranış: görülmedi (hiçbir kayıt yapılmadı).
- İlişkiler / geçişler: Personel Rolü listesi /settings/staff-roles'tan; İstasyonlar Mesai Yönetimi › Planlama Ayarları'ndan; mola alanı Mola Süreleri kurallarıyla bağlantılı; Hedef Ekle Hedefler modülünü besler; Shift Bilgileri Mesai Yönetimi verisini gösterir; PIN POS satış ekranı girişi içindir.
- Menü dışı alt sayfalar: /shops/<kimlik>, /shops/<kimlik>/account, /personal, /other, /shifts (detay satırından).
- Görülemeyen / sorulacak: ekle formunun zorunlu alan doğrulaması ve kaydet sonrası (personel ekleme yasak); ekleme SMS/davet e-postası gönderiyor mu; lisans sayısı sınırı; arşivleme/silme işlemi detay sayfasında görünmedi (satırda yalnızca göz simgesi var) — personel nasıl arşivleniyor belirsiz.

### Personel Rolleri — /settings/staff-roles
- Menü yolu: Personel Yönetimi › Personel Rolleri. Sayfa aynı zamanda Ayarlar alanının bir sekmesi: üstte Ayarlar sekme şeridi (İşletme Bilgileri, İşletme Ayarları, POS Onayları, Personel Rolleri, Abonelik, Ek Abonelikler, Kayıtlı Kartlar, AI Kredisi, AI - MCP, API); içerik haritası Ayarlar ajanında. Breadcrumb: Gösterge Paneli › Ayarlar › Personel Rolleri.
- Amaç: Personel rollerini ve her rolün panel menüsü + POS işlem yetkilerini tanımlamak.
- Üst düğmeler: "Rol Ekle" (mor, sağdan çekmece). Alt başlık "Personel rollerini ve yetkilerini yönetin".
- Filtre / arama / sayfalama: yok.
- Görünüm: tablo değil, 3 sütunlu kart ızgarası. Her kartta kalkan simgesi, rol adı, "N personel · N menü yetkisi" (menü yetkisi sayısı işlem yetkilerini saymıyor). Kartın üzerine gelince kalem (düzenle) ve çöp kutusu (sil) simgeleri çıkıyor. Hesapta hazır roller: Yönetici, Barista, Şef, Garson, Müdür, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer, Mesai.
- Boş durum: görülmedi.
- Ekle / Düzenle çekmecesi ("Rol Ekle" / düzenlemede başlık rol adı):
  - Başlık altında ilerleme çubuğu ve sayaç: "N/106 yetki aktif" (düzenlemede ayrıca "· N personel").
  - Rol Adı | metin ("Rol adını girin") | ZORUNLU | boş gönderilince alanın altında kırmızı "Rol adı zorunludur".
  - Yetkiler, her biri aç/kapa anahtarı; gruplu bölümlerde en üstte "Tümünü Seç" anahtarı. Toplam 106 yetki (+5 Tümünü Seç). Alt seçenek/derinlik yok (anahtarı açmak yeni alan açmıyor). Yeni rolde varsayılan 3 yetki AÇIK: POS Ekranında Masa Taşıyabilir mi?, Masa Birleştirebilir mi?, Masalar Arası Ürün Taşıyabilir mi?
  - Tekil anahtarlar (grupsuz): Anasayfa, Ciro.
  - POS AYARLARI (Tümünü Seç): Menü Yönetimi, Kampanyalar, Happy Hour, Süreli İndirimler, QR Menü, Bölümler / Masalar, Paket Servis Adresleri, Müşteriler, Opsiyonel Ürünler, Zorunlu Seçim Grupları, Menü Slotları, Ödeme Yöntemleri, Tanımlı Cihazlar, Terminaller, Yazıcılar, Arka Ekran Slider, Masa Renkleri, İndirim Türleri, Ön Tanımlı Notlar, POS Onayları, Ayarlar.
  - PERSONEL YÖNETİMİ (Tümünü Seç): Yönetici & Personel, Hedefler, Personel Bildirimleri, Mesai Yönetimi, Mola Süreleri, Personel Takip, Personel Rolleri, Personel Ürün Puanları, Görevler, Operasyon Denetim Soruları, Operasyon Denetim Anketi, Mesai / Mola QR. (İzin Talepleri için ayrı yetki yok.)
  - MUHASEBE KAYITLARI (Tümünü Seç): Adisyonlar, Hesaplar, Adisyon Listesi, Satılan Ürünler, Ödemeler, Tutar Hatalı Adisyonlar, Ürün KDV Oranları, Tedarikçiler, Tedarikçi KDV Raporları, Müşteri İşletmeler, Müşteri KDV Raporları, Faturalar, Fatura Kalemleri, Birim Maliyetler, Kasa Kapanışları, Sabit Maliyetler, Personel Ödemeleri, Diğer Ödemeler.
  - STOK (Tümünü Seç): Depolar, Depo Transfer, Stok Birimleri, Stoklu Ürün Kategorileri, Stoklu Ürünler, Stok Girişi, Stok Durumu, Stok Kartları, Atık Ürünler.
  - RAPORLAR (Tümünü Seç): Satış Raporları, Ürün Raporları, Stok Raporları, Finans Raporları, Çalışan Raporları (rapor sayfaları tek tek değil, grup olarak).
  - Tekil anahtarlar: Abonelik, Personel İndirimleri, Satış Ekranına Git.
  - İŞLEM YETKİLERİ (Tümünü Seç yok): Ödemeleri Düzenleyebilir; Fatura Onaylayabilir; Fatura Onayı Kaldırabilir; Stok Sayım Kontrolü Yapabilir; Pano'yu Görebilir; Kasa Kapanışı silebilir mi?; Personel Bilgilerini Düzenleyebilir; Ödeme Alabilir; İkram Yapabilir; İndirim Yapabilir; Adisyonda fiyat değiştirebilir; Ürün İptali Yapabilir; Ödeme İptal Yapabilir; Ödenmez Ödeme Yapabilir; Kritik Stok Bildirimi; Atık Yapabilir; Pos Ekranında Ödeme Düzenleyebilir mi?; Stok Düzenleyebilir mi?; Kasa Kapanışı düzenleyebilir mi?; Kasa Kapanışı onaylayabilir mi?; Ürün Teslim / Gönderim Formu Oluşturabilir; Para Çekmecesini Açabilir; Anasayfada Mesaileri Görebilir mi?; POS Ekranında Raporları Görebilir mi?; Kardo Boss'a Erişebilir mi?; Yeni siparişlerde bildirim gönderilsin mi?; Kardo Ödeme Bildirimlerini Alabilir mi?; POS Ekranında Cari Hesapları Yönetebilir mi?; POS Ekranında Ürün Tükendi Durumunu Yönetebilir mi?; POS Ekranında Masa Taşıyabilir mi?; POS Ekranında Masa Birleştirebilir mi?; POS Ekranında Masalar Arası Ürün Taşıyabilir mi?; POS Ekranında Masayı Başka Personele Atayabilir mi?; POS Ekranında Sadakat İşlemi Yapabilir mi?; POS Ekranında Başka Personelin Kilitlediği Masayı Devralabilir mi?; Kardo Asistan erişimi.
  - Alt düğmeler: İptal, Rol Ekle (düzenlemede "Kaydet").
- Sil penceresi: "Personel Rolünü Sil" başlıklı onay kutusu; rol adını tırnak içinde anarak silmek isteyip istemediğinizi ve işlemin geri alınamayacağını söylüyor; düğmeler İptal / Sil (kırmızı). (İptal edildi.)
- Kaydet sonrası: çekmece kapanır, sağ üstte yeşil bildirim "Personel rolü başarıyla oluşturuldu" / düzenlemede "...başarıyla güncellendi"; yeni kart ızgaranın sonuna eklenir, sayacı güncellenir.
- İlişkiler: roller /shops ekle-düzenle formundaki "Personel Rolü" listesini besler; yetki listesi yeni panelin menüsüyle büyük ölçüde örtüşür ama eski panel adları da var (Terminaller, Opsiyonel Ürünler, Zorunlu Seçim Grupları, Adisyon Listesi, Tedarikçi/Müşteri KDV Raporları — yeni menüde ayrı giriş olarak yok).
- Menü yetkisi olmayan yeni-menü girişleri (yetki listesinde karşılığı görülmeyen): Kampanya (abonelik teklifi), POS Onay Talepleri (POS Onayları var), Cari Hesap, Kardo Loyalty, Rehberler, Kardo Destek, Yenilikler, Numaratör Ekranları, Fiş Şablonları, QR Menü alt sayfaları, Entegrasyonlar, Kardo AI sayfaları (yalnızca "Kardo Asistan erişimi" işlem yetkisi), İzin Talepleri, Etiketler, Satış/Alış/WEGS faturaları ayrı sayfaları, Adisyon Raporları.
- Deneme kaydı: "DENEME - SİL Rol" açıldı ve düzenlendi (günlükte).

### Mesai Yönetimi — /shifts (+ /shifts/bulk, /shifts/report, /shifts/settings)
- Menü yolu: Personel Yönetimi › Mesai Yönetimi
- Amaç: Personelin haftalık mesai planını oluşturmak, onaylamak, çalışma saatlerini raporlamak ve otomatik planlama kurallarını tanımlamak.
- Başlık "Mesai Yönetimi", alt başlık "Personelin haftalık mesai planı, onayı ve raporları". Dört sekme (her biri ayrı yol): **Takvim** (/shifts), **Toplu Giriş** (/shifts/bulk), **Çalışma Saati Raporu** (/shifts/report), **Planlama Ayarları** (/shifts/settings).

#### Sekme 1 — Takvim (/shifts)
- Üst düğmeler: görünüm değiştirici (ızgara = takvim / liste; liste seçilince adres "?view=list"), "Yeni Mesai" (mor), "Toplu Giriş" (→ Toplu Giriş sekmesi), "İndir" (dosya; tıklanmadı, biçim görülmedi).
- Gezgin: önceki/sonraki ok, "Bu hafta" düğmesi, dönem başlığı (ör. "Aralık 2026" / "7–13 Aralık 2026"); sağda dönem seçici Ay / Hafta / Gün.
  - Ay görünümü: Pzt–Paz başlıklı 5–6 satırlık ay ızgarası, bugün mor daire; komşu ay günleri soluk.
  - Hafta görünümü: 7 sütun (gün adı + tarih), sol kenarda saat çizelgesi (yarım saatlik değil saatlik satırlar), vardiyalar zaman bloklarına yerleşir.
  - Gün görünümü: tek günlük saat çizelgesi (aynı yapı).
  - Liste görünümü: hafta gezgini + boşken "Bu hafta için planlanmış mesai yok" (simgeli boş durum).
- "Yeni Mesai" → "Yeni Mesai Ekle" çekmecesi: Personel (açılır, "Personel seçin"; yalnızca Mesai Aktif personel listelenir varsayımı), Tarih (tarih seçici, hafta başı önceden dolu, × ile temizlenir), Mesai Başlangıç (saat, varsayılan 09:00), Mesai Bitiş (saat, varsayılan 17:00); İptal / Kaydet. Boş gönderme denemesi yapılmadı (güvenlik denetimi engelledi), kaydedilmedi.
- Tablo/filtre: yok; takvim hücrelerine tıklama denenmedi (gerçek personele mesai açabilir).

#### Sekme 2 — Toplu Giriş (/shifts/bulk)
- Üst kart: hafta başlığı (ör. "7 Aralık – 13 Aralık" + yıl), düğmeler: "Geçen haftayı kopyala", "Plan öner" (planlayıcı; tıklanmadı), "Şablonlar" açılır menüsü, "Tümünü Onayla" (mesai yokken pasif), "İndir" (tıklanmadı), önceki/sonraki ok ve "Bu hafta".
- "Şablonlar" menüsü: "Bu haftayı şablon olarak kaydet" (boş haftada "Bu haftada kaydedilecek mesai yok" ile pasif), "Geçen haftayı analiz et", "Son 3 ayı analiz et", "Şablon uygula" başlığı altında şablon listesi (boşken "Henüz haftalık şablon yok."), "Şablonları yönet" (→ /shifts/settings#roster-templates).
- "Hızlı vardiyalar" şeridi: tanımlı hızlı vardiya çipleri (boşken "Henüz hızlı vardiya yok.") + "Hızlı vardiya" düğmesi (ekleme çekmecesi, aşağıda).
- Ana tablo (haftalık ızgara): sütunlar PERSONEL (ad + "Hedef yok" ya da haftalık hedef), her gün için tarih + gün adı (07-12-2026 PAZARTESİ … PAZAR), TOPLAM. Hücrelerde mesai yoksa "—" kutusu (tıklanınca muhtemelen hızlı giriş; denenmedi). Tablo altında "Bu hafta planı olmayan N kişi — göster" bağlantısı.
- Menüdeki işlemlerin çoğu (kopyala, öner, analiz, onayla) gerçek personele mesai yazacağı için tıklanmadı.

#### Sekme 3 — Çalışma Saati Raporu (/shifts/report)
- "Filtreler" kartı: Tarih Aralığı (aralık seçici, varsayılan ayın 1'i → bugün, × temizle), "Filtrele" (mor), "Temizle"; sağda "XLSX İndir" (Excel; tıklanmadı).
- Tablo sütunları: PERSONEL, TANIMLI MESAİ, MESAİDE GEÇİRİLEN, MOLA, AKTİF ÇALIŞMA, HAFTALIK (değerler "N dk" biçiminde). Satıra tıklama bir şey açmadı. Sayfalama görülmedi.

#### Sekme 4 — Planlama Ayarları (/shifts/settings) — ayar sayfası, hiçbir şey kaydedilmedi
- **Vardiya kuralları** kartı: açıklama "Takvim bu sınırları kontrol eder. Uyar: kayıt yapılır, uyarı gösterilir. Engelle: kayıt reddedilir." Henüz kaydedilmemişse "Henüz kaydedilmedi" rozeti + varsayılanların kaydedilene kadar uygulanmadığı notu. Alanlar (her biri sayı + birim + Uyar/Engelle radyo çifti, varsayılan Uyar): Haftalık en fazla (saat, varsayılan 45), Günlük en fazla (saat, 11), İki vardiya arası en az dinlenme (saat, 11), Üst üste en fazla çalışma günü (gün, 6). Ayrıca Hedef saat toleransı (saat, 0,5; "haftalık hedeften bu kadar sapma normal sayılır"). Not: Engelle yalnızca elle girilen kayıtlara uygulanır; içe aktarma ve PDKS kayıtları her zaman yazılır. Düğme "Kuralları kaydet".
- **İstasyonlar** kartı ("Personelin vardiyada durduğu yer: Salon, Bar, Mutfak…"): Arşivi Göster anahtarı, "İstasyon ekle"; boşken açıklama + "Önerilen istasyonları ekle" düğmesi (tıklanmadı; doğrudan kayıt açabilir). "Yeni istasyon" çekmecesi: Ad (metin), Renk (8 renk paleti: yeşil, mavi, mor, pembe, kırmızı, hardal, teal, gri; varsayılan ilk); İptal / Kaydet.
- **Hızlı vardiyalar** kartı ("Takvimde tek tıkla atanan hazır saat aralıkları"): Arşivi Göster, "Hızlı vardiya ekle". "Yeni hızlı vardiya" çekmecesi: Ad (metin, örnek yer tutucu "Sabah, Akşam, Kapanış…"), Saatler (başlangıç – bitiş saat alanları), İstasyon (açılır; varsayılan "İstasyon yok" + tanımlı istasyonlar), Renk (aynı 8'li palet, varsayılan mavi); İptal / Kaydet.
- **Kadro ihtiyacı** kartı ("Gün ve saat aralığı başına gereken kişi sayısı; planlayıcı kadroyu buna göre doldurur"): Arşivi Göster, "Kural ekle". "Yeni kadro kuralı" çekmecesi: Günler (Pzt…Paz çoklu seçim düğmeleri), Saatler (başlangıç – bitiş), İstasyon (açılır; varsayılan "Tüm istasyonlar"), En az kişi (sayı, varsayılan 1), En fazla kişi (sayı, yer tutucu "Sınırsız"); İptal / Kaydet.
- **Haftalık şablonlar** kartı ("Kim hangi gün hangi vardiyada; planlayıcı öneriyi bu şablonlardan kurar"): Arşivi Göster, bölünmüş "Şablon ekle" düğmesi + açılır ok menüsü: 
  - "Boş şablon": Şablon adı (yer tutucu "Yaz düzeni, Kış düzeni…"); açıklama: boş şablon açılır, satırları editörde doldurursunuz; İptal / Oluştur.
  - "Geçmiş vardiyalardan oluştur": Şablon adı + Tarih aralığı (varsayılan son ~8 hafta); açıklama: her personel için seçilen aralıktaki onaylı vardiyalarda gün başına en sık çalışılan saat alınır (en fazla 13 hafta); İptal / Oluştur.
  - "Bir haftayı kopyala": Şablon adı + Hafta (tarih seçici, seçilen haftanın aralığı altta yazılır); açıklama: o haftadaki onaylı/onaysız vardiyalar kopyalanır; İptal / Oluştur.
  - Şablon editörü sayfası (Oluştur sonrası açıldığı belirtilen) görülmedi.
- İlişkiler: İstasyonlar personel formundaki "İstasyonlar" alanını besler; vardiya kuralları personel formundaki "Restoran kuralı" varsayılanlarıdır; planlayıcı (Plan öner) kadro ihtiyacı + şablonlar + personel planlama bilgilerini kullanır; Personel Takip / PDKS kayıtları rapora akar.
- Menü dışı alt sayfalar: /shifts/bulk, /shifts/report, /shifts/settings (#roster-templates çapası), /shifts?view=list.
- Görülemeyen / sorulacak: Yeni Mesai kaydı ve doğrulama iletileri; mesai onay akışı (onay bekleyen/onaylı durum renkleri); Plan öner sonucu; şablon editörü; istasyon/hızlı vardiya/kadro kuralı/şablon kaydı sonrası görünüm (bunlar ayar sayfasında olduğu için kaydedilmedi); İndir biçimleri (Takvim ve Toplu Giriş).

### Personel Takip — /staff-trackings
- Menü yolu: Personel Yönetimi › Personel Takip
- Amaç: Personelin aylık giriş-çıkış (PDKS) kayıtlarını izlemek ve elle kayıt eklemek.
- Başlık yanında "Rehber · 2 dk" düğmesi (uygulama içi rehber: personel giriş-çıkışlarını izleme; "Bitirilmemiş rehber var" uyarısı; açılmadı). Alt başlık "Personel aylık giriş-çıkış kayıtları (PDKS)".
- Üst düğmeler: "Önceki Ay", "Sonraki Ay" (ay gezgini; içinde bulunulan ayda Sonraki pasif görünüyor), "Kayıt Ekle" (mor).
- Filtreler: Tarih aralığı | aralık seçici | — | varsayılan ayın 1'i → bugün (× temizle); Personel | aranabilir çoklu seçim | personel listesi | boş; Personel Rolü | aranabilir çoklu seçim ("Seçenekleri ara…", "Tümünü Seç", tanımlı roller) | boş.
- Tablo sütunları: Tarih, Ad, Giriş, Ara (mola), Çıkış, İşlem. Yüklenirken iskelet satırlar. Boş durum: saat simgesi + "Bu ay için kayıt bulunamadı". Satır işlemleri boş olduğu için görülmedi.
- "Kayıt Ekle" çekmecesi: Personel (açılır, "Personel seçin"), Tarih ve Saat (tarih+saat seçici); giriş/çıkış türü alanı YOK (kaydın türü muhtemelen sıraya göre belirleniyor); İptal / Kayıt Ekle. Kaydedilmedi (gerçek personel seçmek gerekiyor).
- Dışa aktarma, sayfalama: görülmedi.
- İlişkiler: Mesai / Mola QR ve POS girişlerinden gelen kayıtlar burada; Mesai Yönetimi › Çalışma Saati Raporu ve Mola Süreleri bu veriyi kullanır.
- Görülemeyen / sorulacak: dolu tablo ve satır işlemleri (düzenle/sil), kayıt ekleme sonrası; giriş/çıkış ayrımının nasıl yapıldığı.

### Hedefler — /staff/targets
- Menü yolu: Personel Yönetimi › Hedefler
- Amaç: Personele satış/ödeme hedefleri ve kademeli prim adımları tanımlamak.
- Başlık yanında "Rehber · 3 dk" (personel hedefi koyma rehberi; açılmadı). Alt başlık "Personel hedefleri ve prim adımları". Sağ üstte "Hedef Ekle" (mor).
- Sekmeler (adres parametresiyle): Aktif (varsayılan), Süresi Doldu (?bucket=deactive), Arşiv (?bucket=archive).
- Görünüm: kart ızgarası (yüklenirken 3 sütunlu iskelet kartlar). Boş durum: hedef simgesi + "Bu kategoride hedef yok". Dolu kart içeriği görülemedi.
- Filtre/arama/sayfalama/dışa aktarma: yok.
- "Hedef Ekle" → "Yeni Hedef" çekmecesi (hedefin AD alanı YOK):
  | alan | tür | seçenekler / varsayılan | not |
  |---|---|---|---|
  | Hedef Türü | açılır liste | Ürün Satışı (varsayılan), Kategori Satışı, Ödeme Yöntemi, Abonelik | seçime göre 3. alan değişir |
  | Tarih aralığı | tarih+saat aralık seçici ("Tarih ve saat seçin") | — | |
  | Ürünler / Kategoriler / Ödeme Yöntemleri / Abonelik Paketleri | aranabilir çoklu seçim | menü ürünleri / menü kategorileri / ödeme yöntemleri / paketler | Abonelik seçilince altında "Abonelik paketleri yakında eklenecek." notu |
  | Personeller | çoklu seçim ("Seçenekleri seçin") | işletme personeli | personel detayından açılınca o kişi önceden seçili |
  | Prim Adımları | tekrarlı satır; "Adım Ekle" ile eklenir | her satır: BAŞLANGIÇ (varsayılan 0), BİTİŞ (varsayılan 1000), ÖDÜL (varsayılan 100) + çöp kutusu | boşken "Henüz adım yok" |
  Alt düğmeler: İptal / Kaydet. Kaydedilmedi: hedefin adı olmadığından "DENEME - SİL" adlı kayıt açılamıyor ve hedef gerçek personele atanmak zorunda görünüyor.
- İlişkiler: ürün/kategori listesi Menü Yönetimi'nden, ödeme yöntemleri POS Ayarları › Ödeme Yöntemleri'nden; hedefler personel detayındaki "Aktif Hedefler" kartında görünür.
- Görülemeyen / sorulacak: hedef kartının içeriği, düzenle/arşivle/sil işlemleri, ilerleme gösterimi, kaydet doğrulamaları; Personeller boş bırakılırsa "tüm personel" mi sayılıyor.

### Personel Bildirimleri — /staff/notifications
- Menü yolu: Personel Yönetimi › Personel Bildirimleri
- Amaç: Personelin mobil uygulamasına push bildirimi göndermek ve gönderilenleri listelemek.
- Başlık "Personel Bildirimleri (N)" + "Rehber · 2 dk" (personele bildirim gönderme rehberi). Alt başlık "Personellere gönderilen push bildirimleri". Sağ üstte "Bildirim Ekle".
- Filtre/arama/sekme: yok. Boş durum: zil simgesi + "Henüz personel bildirimi yok" + ortada "Bildirim Ekle" düğmesi. Dolu liste görünümü görülemedi.
- "Bildirim Ekle" → "Yeni Personel Bildirimi" çekmecesi:
  | alan | tür | seçenekler / varsayılan | not |
  |---|---|---|---|
  | Bildirim Türü | sekmeli seçici | Genel (varsayılan; tüm personel), Kişisel (seçilen personel), Shifti Olan (o an mesaisi olan personel) | Kişisel seçilince "Personeller" çoklu seçimi eklenir |
  | Personeller | çoklu seçim | personel listesi | yalnızca Kişisel türünde |
  | Başlık | metin | — | |
  | İçerik | çok satırlı metin | — | |
  | Görsel | dosya ("Görsel Seç") | JPG / PNG, en fazla 5 MB | |
  Alt düğmeler: İptal / Kaydet. KAYDEDİLMEDİ: Kaydet gerçek personele push bildirimi gönderir (kural 5).
- Görülemeyen / sorulacak: liste sütunları, gönderim sonrası durum, bildirimin geri alınması/silinmesi.

### Mola Süreleri — /staff/break-times
- Menü yolu: Personel Yönetimi › Mola Süreleri
- Amaç: Vardiya süresine göre personelin mola hakkını (süre + adet) kurallarla tanımlamak.
- Başlık "Mola Süreleri (N)" + "Rehber · 2 dk". Alt başlık: vardiya süresine göre mola hakkı (örnek: 4–8 saatlik vardiyada 30 dk, en fazla 2 kez). Sağ üstte "Mola Süre Aralığı Ekle".
- Filtre/arama: yok. Boş durum: saat simgesi + "Henüz mola süre aralığı yok" + "Mola Süre Aralığı Ekle".
- "Yeni Mola Süre Aralığı" çekmecesi:
  | alan | tür | varsayılan | yardım |
  |---|---|---|---|
  | Vardiya Süresi (saat) › Alt Sınır | sayı | boş | Süresi bu aralıkta olan vardiyalara uygulanır; alt sınır dahil, üst sınır hariç |
  | Vardiya Süresi (saat) › Üst Sınır | sayı | boş | |
  | Mola Süresi | sayı | 0 | dakika cinsinden |
  | Maksimum Mola Sayısı | sayı | boş | vardiya başına; 0 sınırsız demek |
  Alt düğmeler: İptal / Kaydet. Formda AD alanı yok → "DENEME - SİL" adlı kayıt açılamaz; kayıt tüm işletmenin mola hesabını etkileyeceği için kaydedilmedi.
- İlişkiler: personel formundaki "Toplam Mola Süresi" boşsa bu kurallar uygulanır; Mesai / Mola QR ve Personel Takip mola kayıtlarıyla bağlantılı.
- Görülemeyen / sorulacak: liste görünümü (kart mı tablo mu), satır düzenle/sil, aralık çakışma doğrulaması.

### İzin Talepleri — /staff/leave-requests
- Menü yolu: Personel Yönetimi › İzin Talepleri (yeni panelde yeni)
- Amaç: Personelin izin taleplerini listelemek, yönetici adına talep eklemek, onaylamak/reddetmek. Alt başlık: onaylanan izinler vardiya planlamasında dikkate alınır.
- Başlık "İzin Talepleri (N)" + "Rehber · 2 dk" (izin talebini yanıtlama rehberi). Sağ üstte "İzin Talebi Ekle".
- Filtreler: Durum | açılır | Tümü (varsayılan), Bekliyor, Onaylandı, Reddedildi; İzin türü | açılır | Tümü, Ücretli İzin, Ücretsiz İzin, Saatlik İzin; Personel | aranabilir açılır | personel listesi; Tarih | hazır aralık menüsü | Bugün, Dün, Son 7 gün, Son 30 gün, Son 2 ay, Son 3 ay, Son 6 ay, Bu ay, Geçen ay, Tüm zamanlar (varsayılan), Özel.
- Boş durum: takvim simgesi + "Henüz izin talebi yok" + "İzin Talebi Ekle". Liste sütunları ve onay/ret düğmeleri görülemedi (kayıt yok).
- "İzin Talebi Ekle" çekmecesi: Personel (açılır, "Personel seç"), İzin türü (açılır: Ücretli izin (varsayılan), Ücretsiz izin, Saatlik izin), İzin zamanı (aralık seçici: solda hazır seçenekler Bugün, Yarın, Gelecek 7 gün, Gelecek 30 gün, Bu ay, Gelecek ay, Özel; iki aylık takvim; altta BAŞLANGIÇ ve BİTİŞ saat:dakika seçicileri; Temizle / Uygula), Not (çok satırlı, "İsteğe bağlı"). İptal / Kaydet. Kaydedilmedi (gerçek personel seçmek gerekiyor; kural 5).
- İlişkiler: onaylı izinler Mesai Yönetimi planlayıcısına girer; personel mobil uygulamasından gelen talepler buraya düşer (varsayım).
- Görülemeyen / sorulacak: talep satırı, onay/ret akışı ve personele bildirim gidip gitmediği.

### Personel Görevleri — /staff/tasks
- Menü yolu: Personel Yönetimi › Personel Görevleri
- Amaç: Tekrarlayan ya da tek seferlik operasyon görevleri (temizlik listesi, açılış hazırlığı, haftalık sayım vb.) tanımlamak, personele/role/ekibe atamak ve tamamlanmayı raporlamak.
- Başlık "Personel Görevleri (N)" + "Rehber · 3 dk". Alt başlık: operasyonel görev şablonları. Üst düğmeler: "Genel Görev Raporu" (grafik simgeli), "Yeni Acil Görev" (uyarı simgeli), "Görev Ekle" (mor). Sağda "Arşivi Göster" anahtarı.
- Tablo sütunları: Başlık (sıralanabilir), Tür (rozet: Her Gün vb.), Atama (Bireysel / Ekip Görevi / Rol Tabanlı), İşlemler ("…" menüsü). Satır işlemleri: Görev Raporu (→ /staff/tasks/<kimlik>/report), Düzenle (çekmece), Arşivle (onay penceresi "Görevi Kaldır": görevin arşivleneceğini ve sonra geri alınabileceğini söyler; İptal / Arşivle — iptal edildi). Boş durum: pano simgesi + "Henüz görev yok" + "Görev Ekle".
- "Görev Ekle" → "Yeni Görev" çekmecesi:
  | alan | tür | seçenekler / varsayılan | koşul |
  |---|---|---|---|
  | Başlık | metin | — | ZORUNLU; boşken kırmızı "Başlık zorunlu" |
  | Açıklama | çok satırlı | — | |
  | Görev Türü | açılır | Tek Seferlik, Her Gün (varsayılan), Haftanın Belirli Günleri, Ayın Belirli Günleri, Günlük Çoklu Görevler | |
  | Hedef | açılır | Bireysel (varsayılan), Ekip Görevi, Rol Tabanlı | düzenlemede değiştirilemez (pasif) |
  | Saat | saat | 09:00 | Her Gün / Ayın Belirli Günleri / Rol / Ekip |
  | Tarih | tarih | boş → oluşturma zamanı | yalnızca Tek Seferlik |
  | Haftalık Plan | gün düğmeleri Pzt…Paz (gün başına saat) | — | Haftanın Belirli Günleri |
  | Aylık Günler | 1–31 gün düğmeleri | — | Ayın Belirli Günleri; "ayın hangi günlerinde tekrar etsin" |
  | Günlük Alt Görev Sayısı | sayı | — | Günlük Çoklu Görevler |
  | Günler | hızlı seçim Her Gün / Hafta İçi / Hafta Sonu / Temizle + Pzt…Paz | — | Günlük Çoklu Görevler |
  | Saatler | sıra numaralı saat alanları (1., 2., …) | — | alt görev sayısı kadar saat girilmeli |
  | Personel | çoklu seçim | — | Bireysel |
  | Roller | aranabilir çoklu seçim (Tümünü Seç + roller) | — | Rol Tabanlı |
  | (bilgi notu) | — | "Ekip görevi tüm personele atanır, ayrıca seçim gerekmez" | Ekip Görevi |
  | Yanıt zorunlu | anahtar | kapalı | |
  | Fotoğraf zorunlu | anahtar | kapalı | |
  | Acil görev (anında bildirim gönder) | anahtar | kapalı | açıkken personele anında bildirim |
  Alt düğmeler: İptal / Kaydet. Düzenleme çekmecesi başlığı "Görevi Düzenle", aynı alanlar.
- "Yeni Acil Görev" çekmecesi: aynı form, ön ayarlı: Görev Türü Tek Seferlik, Hedef Ekip Görevi, Acil görev AÇIK; Tarih alanı (boşsa oluşturma zamanı). Kaydedilmedi (tüm personele anında bildirim gönderir).
- Kaydet sonrası: çekmece kapanır, yeşil bildirim "Görev oluşturuldu", tabloya satır eklenir, başlık sayacı artar.
- **Görev Raporu** (/staff/tasks/<kimlik>/report, menü dışı): geri oku, görev başlığı, alt başlık "Tek görev için tamamlanma istatistikleri"; Tarih Aralığı filtresi (varsayılan Tüm zamanlar, hazır aralık menüsü); dört kutu: TOPLAM, TAMAMLANAN (yeşil), TAMAMLANMAYAN (kırmızı), TAMAMLANMA ORANI (%); "Görev Başarı Oranı" halka grafiği (tamamlanan/tamamlanmayan); "Personel İstatistikleri" (görevi tamamlayan personel başına sayılar; boşken "Bu aralıkta personel verisi yok."). Not: deneme görevi kimseye atanmamış olmasına rağmen rapor 3 görev örneği üretilmiş gösterdi (günlük örnekler geçmişe dönük oluşuyor olabilir).
- **Genel Görev Raporu** (/staff/tasks/general-reports, menü dışı): "Görevler Sayfasına Dön" düğmesi; Tarih Aralığı filtresi; kutular GÖREV SAYISI, TOPLAM TAMAMLANAN, ORTALAMA TAMAMLANMA; "Görev Başarı Oranı" yatay çubuk grafik (her görev için %, 0–100; göreve tıklayınca detay rapora gider); "Personel Dağılımı" (tamamlanan görevlerin personel bazlı dağılımı).
- İlişkiler: roller Personel Rolleri'nden; görevler personel mobil uygulamasına/POS'a düşer (varsayım); acil görev bildirim gönderir.
- Deneme kaydı: "DENEME - SİL Görev" (Her Gün 09:00, Rol Tabanlı → yalnızca üyesiz "DENEME - SİL Rol", tüm anahtarlar kapalı).

### Anket Soruları — /staff/restaurant-questionnaires
- Menü yolu: Personel Yönetimi › Anket Soruları. Sayfa başlığı "Anket Soru Bankası (N)" + "Rehber · 3 dk".
- Amaç: Operasyon denetiminde tekrar tekrar kullanılan Evet/Hayır sorularının bankası (Operasyon Anketleri bu bankadan üretilir).
- Üst düğme: "Soru Ekle". Sağda "Arşivi Göster" anahtarı. Filtre/arama/dışa aktarma/sayfalama görünmedi.
- Tablo: sürükle-bırak tutamağı (⋮⋮, sıralama), Soru, Ağırlık (sıralanabilir, rozet), İşlemler (⋯: Düzenle, Arşivle).
- Boş durum: pano simgesi + "Henüz soru yok" + "Soru Ekle".
- "Yeni Soru" çekmecesi: Soru Metni (çok satırlı, ZORUNLU — boşken "Soru metni zorunlu"), Ağırlık (sayı, varsayılan 1; yardım: sorunun "Evet" yanıtı için eklenecek puan). İptal / Kaydet.
- Kaydet sonrası: toast "Soru oluşturuldu", satır eklenir, sayaç artar.
- Arşivle onayı: "Soruyu Kaldır" — sorunun arşivleneceği, geçmiş anketlerin etkilenmeyeceği; İptal / Arşivle (iptal edildi).
- Deneme kaydı: "DENEME - SİL Soru" (ağırlık 1).

### Operasyon Anketleri — /staff/questionnaires
- Menü yolu: Personel Yönetimi › Operasyon Anketleri. Başlık "Operasyon Anketleri (N)" + "Rehber · 3 dk" ("Nasıl yapılır: Operasyon anketi yap").
- Amaç: Denetim oturumu açıp soru bankasındaki soruları Evet/Hayır işaretlemek; puan otomatik hesaplanır. Alt başlık: her oturum mevcut soru bankasından üretilir.
- Üst düğme: "Yeni Anket" — FORM AÇMAZ; tek tıkla o anın tarihiyle yeni oturum oluşturur, toast "Yeni anket başlatıldı" ve doğrudan detay sayfasına gider (ad/personel/şube seçimi yok). "Arşivi Göster" anahtarı.
- Tablo: Tarih (sıralanabilir, tarih+saat), Evet (yeşil), Hayır (kırmızı), Ağırlıklı, Yüzde (renkli rozet %), İşlemler (göz simgesi = detay; ⋯: yalnızca Arşivle). Boş durum: "Henüz anket yok" + "Yeni Anket".
- **Anket Detayı** (/staff/questionnaires/<kimlik>, menü dışı): başlık "Anket Detayı — <tarih>", geri oku, Rehber; özet kartı: yüzde rozeti, EVET, HAYIR, AĞIRLIKLI, TOPLAM PUAN; "Sorular ve Yanıtlar" bölümü (her soru Evet/Hayır, Hayır seçilince gerekçe girilebilir). Boşken "Bu anket için soru yok".
- Gözlem: soru bankasında 1 aktif soru (DENEME) olmasına rağmen hemen ardından açılan oturum "soru yok" gösterdi ve TOPLAM PUAN 1.0 yazdı — soruların oturuma ne zaman kopyalandığı belirsiz (Sorulacak).
- Kaydet/düzenle formu yok; düzenleme anket detayında yanıt işaretlemekle yapılıyor (yanıt verilmedi).
- Kasıtsız kayıt: "Yeni Anket" tıklaması adsız bir oturum oluşturdu (99-deneme dosyasında kayıtlı; silinmedi/arşivlenmedi).

### Mesai / Mola QR — /shift-qr
- Menü yolu: ana menüde tek öğe "Mesai / Mola QR" (Personel Yönetimi grubunun dışında). Panel çerçevesi olmadan tam sayfa kiosk ekranı açılır.
- Amaç: Bir tablet/ekranda dönen QR kod gösterip personelin mobil uygulamayla mesai giriş-çıkış ve mola başlat-bitir yapmasını sağlamak.
- Sol panel: işletme adı, "ŞU AN GÖSTERİLEN KOD" etiketi, büyük mod başlığı + açıklama; iki mod düğmesi "Mesai Giriş / Çıkış" (?mode=shift, varsayılan) ve "Mola Başlat / Bitir" (?mode=break); altta büyük saat + tarih/gün; "Panele dön" ve "Tam ekran" düğmeleri.
- Sağ panel: QR kod; altında geri sayım halkası "N saniye sonra kod yenilenir" (yaklaşık 10 sn döngü) ve "Yenile" düğmesi.
- Form, tablo, kayıt yok. QR içeriği her döngüde değişen bir erişim belirteci — okunmadı/kaydedilmedi.
- Menü dışı adresler: /shift-qr?mode=shift, /shift-qr?mode=break.
- İlişkiler: Personel Takip (giriş/çıkış kayıtları), Mola Süreleri, Mesai Yönetimi.

### Personel İndirimleri — /staff-discounts
- Menü yolu: ana menüde tek öğe "Personel İndirimleri" (Raporlar'ın altında). Başlık + "Rehber · 1 dk" ("Nasıl yapılır: Personel puanlarını kullan").
- Amaç: Oturum açmış kullanıcının (personel gözünden) biriktirdiği puanlarla alabileceği ürünleri göstermek. Alt başlık: personel puanlarınızla alabileceğiniz ürünler.
- İki kutu: KALAN PUAN, GÜNLÜK PUAN. Altında ürün kartları alanı; boş durum: hediye simgesi + "Şu anda alabileceğiniz ürün yok."
- Ekle/düzenle formu, filtre, tablo yok. Ürünler ve puanlar Personel Ürün Puanları (/products/staff-points, kapsam dışı) sayfasında tanımlanıyor olmalı (varsayım).
- Görülemeyen: ürün kartı görünümü ve "al/kullan" akışı (uygun ürün olmadığı için).

## Menü dışı sayfalar
- /shops/<kimlik> ve sekmeleri /account, /personal, /other, /shifts (personel detayı)
- /shifts?view=list, /shifts/bulk, /shifts/report, /shifts/settings (#roster-templates bağlantısı dahil)
- /staff/targets?bucket=deactive, /staff/targets?bucket=archive
- /staff/tasks/<kimlik>/report (tek görev raporu), /staff/tasks/general-reports (genel görev raporu)
- /staff/questionnaires/<kimlik> (anket detayı)
- /shift-qr?mode=shift, /shift-qr?mode=break

## Görülemeyenler
- Personel ekleme sonrası (kaydedilmedi: telefon gerekli, SMS/lisans riski); personel arşivleme yolu görünmedi.
- Yeni Mesai kaydetme ve doğrulaması (boş kaydetme denemesi güvenlik denetimince engellendi); Plan öner, Geçen haftayı kopyala, Tümünü Onayla sonuçları.
- İstasyon / hızlı vardiya / kadro kuralı / haftalık şablon kaydı ve şablon düzenleyici (ayar sayfası, kaydedilmedi); "Önerilen istasyonları ekle" basılmadı.
- Hedef, bildirim, mola aralığı, izin talebi, personel takip kaydı: gerçek personel gerektirdiği / herkese gittiği / tüm restoranı etkilediği için kaydedilmedi.
- İzin onay/ret akışı; Personel Takip giriş-çıkış belirleme mantığı.
- İndirme biçimleri: Takvim, Toplu Giriş ve personel Shift sekmesindeki "İndir" (yalnızca Çalışma Saati Raporu'nda XLSX görüldü).
- Operasyon anketinde soru yanıtlama ekranı (oturumda soru yoktu); Personel İndirimleri ürün kartları.

## Sorulacak
1. Personel ekleme: zorunlu alanlar/doğrulama, SMS veya davet gidip gitmediği, lisans sınırı; personel nasıl arşivlenir/pasife alınır?
2. Yeni Mesai kaydı ve doğrulaması; Plan öner / Geçen haftayı kopyala / Tümünü Onayla deneyelim mi?
3. Mesai Planlama Ayarları'nda istasyon, hızlı vardiya, kadro kuralı ve şablon kaydı denensin mi (ayar sayfası)?
4. Hedeflerde ad alanı yok ve gerçek personel gerekiyor; boş "Personeller" = tüm personel mi?
5. Personel Bildirimleri gönderimi gerçek personele push gider — test için nasıl ilerleyelim?
6. Mola Süreleri: ad alanı yok, tüm restoranı etkiler — test aralığı eklensin mi?
7. İzin Talepleri ve Personel Takip kaydı gerçek kişi istiyor; onay/ret akışı nasıl test edilsin?
8. Operasyon Anketleri: "Yeni Anket" formsuz anında oturum açıyor; açılan oturuma bankadaki soru gelmedi ve toplam puan 1.0 görünüyor — sorular ne zaman kopyalanıyor? Kasıtsız açılan adsız oturum arşivlensin mi?
9. Personel İndirimleri hangi kullanıcıya göre puan gösteriyor (oturumdaki yönetici mi)? Ürün kartı akışı nasıl?
10. İndirme biçimleri (Takvim / Toplu Giriş / Shift sekmesi "İndir").
11. DENEME - SİL kayıtları (Rol, Görev, Soru) ve adsız anket oturumu ne zaman temizlenecek? Deneme görevi rolü boş olmasına rağmen raporda günlük örnek üretiyor.
