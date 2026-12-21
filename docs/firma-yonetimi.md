# Firma yönetimi

İlk yönetici için [kurulum adımlarını](asama-18.md) izleyin. Yönetici oturumu normal parolaya ek olarak doğrulayıcı uygulama gerektirir. Ortak hesap kullanmayın. Ekip üyelerini ilgili görev kapsamında yetkilendirin.

| Ekran | Kimin için | Ne yapılabilir |
| --- | --- | --- |
| /yonetim | Tüm ekip | İş kuyruğu, müşteri arama (Ctrl veya ⌘ + K) ve rol kısayolları |
| /yonetim/ayarlar | Yönetici | E-posta ve SMS marka adı, doğrulayıcı etiketi, yönetici oturum süresi, API anahtarı başına istek limiti, destek eki ve müşteri ekranı video sınırı |
| /yonetim/market | Yönetici, operasyon için tarife okuma | Şube ve modül fiyatları, yıllık indirim, yeni kurulum izinleri, yeni abonelikleri durdurma, fatura satıcı bilgileri |
| /yonetim/iletisim | Yönetici | Netgsm OTP ve günlük doğrulama sınırı, Resend, Postmark veya Brevo, bildirim ve özetler, destek ekibi adresi, gelen yanıt ayarları |
| /yonetim/destek | Yönetici ve destek | Talep inceleme ve müşterinin verdiği tek kullanımlık kodla süreli panel görüntüleme |
| /yonetim/tanilama | Yönetici ve destek | Son hatalar, yavaş istekler ve istek numarası. Yalnız yönetici hesap bazında ek izleme başlatır ve durdurur |
| /yonetim/kayit | Yönetici | Tarih, işlem, personel, müşteri veya hedef kimliğine göre denetim |
| /yonetim/hesaplar | Rol kapsamında tüm ekip | Müşteri portföyü, yaklaşan deneme sonları, hesap ve şube işlemleri |
| /yonetim/yapay-zeka | Yönetici | Asistan erişimi, modeller ve kredi tarifesi |
| /yonetim/guncellemeler | Yönetici ve destek | Kasa sürümleri ve dağıtım durumu |

## Devreye alma

1. Genel ayarlardaki varsayılanları kontrol edin. Yeni oturum süresi sonraki oturumlarda, yeni yükleme sınırları sonraki yüklemelerde geçerlidir. Çalışan API kopyaları ayarları yaklaşık 15 saniyede eşitler.
2. Posta sağlayıcısında gönderen adresini doğrulayın. Kendi test adresinize deneme gönderin ve teslimatı kontrol edin. Bildirim ve özetler kişi tercihlerine tabidir. Destek yanıtları için sağlayıcının yönlendirme ayarlarını ayrıca yapın. [Destek belgeleri](asama-54.md).
3. Netgsm onaylı başlığını girin. Gerçek test SMS'i ücretli olabilir. Devre dışı bırakmak telefon doğrulama zorunluluğunu etkiler. Anahtarları gerekçe veya destek mesajına yazmayın.
4. Market tarifesini örnek şube ve dönemle kontrol edin. Yeni fiyatlar sonraki yenilemelere yansır. Kurulumu kapatmak mevcut kurulumları iptal etmez. Entegrasyonlar ilgili modüle dahildir. Yeni abonelik kabulünü kapatmak mevcut aboneliklerin yenilemesini durdurmaz.
5. Ödeme ve fatura sağlayıcısının durumunu kontrol edin. Görünen yapılandırma gerçek işlem garantisi vermez. Gerçek ödeme ve yasal belge düzenleme öncesinde ayrı sağlayıcı doğrulaması yapın.
6. Destek provasında müşteri /panel/destek sayfasında 15, 30 veya 60 dakika seçer. Kod 10 dakika içinde tek kez kullanılabilir. Destek çalışanı /yonetim/destek sayfasında kodu ve gerekçeyi girer. Müşteri erişimi sonlandırdığında oturumun kapandığını doğrulayın. Salt okunur görüntüleme uzaktan masaüstü kontrolü vermez.
7. Tanılama olayları tek API sürecinin belleğinde en fazla bir saat tutulur. Yeniden başlatıldığında silinir. Denetim kayıtları veritabanındadır. Çoklu sunucu kullanımında olayları ve hız sınırlarını merkezi izleme altyapısıyla birleştirin.

## Dosyasız ilk kurulum

Yeni kurulumlarda deploy/compose-injected.sh, Docker Compose için .env ve api.env okumadan çalışır. Hazır kurulumların dağıtım betikleri ve Hostinger test zamanlayıcısı aynı kalır. Bu betik eski anahtarları değiştiren bir geçiş aracı değildir.

Sunucunun gizli bilgi yöneticisinden SITE_ADDRESS, ACME_EMAIL, POSTGRES_PASSWORD ve APP_DB_PASSWORD ile en az 32 karakterlik birbirinden farklı JWT_SECRET, POS_SECRET_KEY, POS_SESSION_SECRET, PERSONNEL_DATA_KEY ve PLATFORM_2FA_KEY sağlayın. URL içinde kullanılabilen güvenli rastgele veritabanı parolaları seçin. Anahtarları şifreli şekilde yedekleyin. Bunları kaybetmek kayıtlı bağlantı bilgilerini ve doğrulama sırlarını okunamaz hale getirebilir.

Önce deploy/compose-injected.sh config -q çalıştırın. Yeni kurulumda deploy/compose-injected.sh up -d --build kullanılır. Komutlara sır eklemeyin. Dağıtım sırasında genel config çıktısını kaydetmeyin. Sahte değerlerle yalnızca yapılandırmayı doğrulamak için deploy/test-injected.sh çalıştırılabilir.

Veritabanı bağlantısı, imzalama ve şifreleme anahtarları, ağ, alan adı, yedekleme, ödeme altyapısı ve çalışma zamanlayıcıları sunucu sorumluluğunda kalır. Mevcut SMTP gönderimi sunucudan çalışmaya devam edebilir. Panelden seçilen posta sağlayıcısı önceki sunucu ayarının yerini alır. Yeni sağlayıcı eklemek için bir bağdaştırıcı gerekir.

## İletişim ayarları (e-posta, SMS, kayıtta telefon doğrulaması)

Yönetim panelinde **İletişim ayarları** sayfası yalnız `yonetici` rolüne görünür (destek ve operasyon göremez, değiştiremez); iki adımlı doğrulama gerekir. Panelde kayıt yoksa sunucudaki `MAIL_DRIVER` / `SMS_DRIVER` ortam değişkenleri aynen geçerlidir. Panelden kaydedilen ayar onların yerine geçer ve API yeniden başlatılmadan en geç 15 saniyede bütün kopyalara yayılır. Parolalar veritabanında `POS_SECRET_KEY` (yoksa `JWT_SECRET`) ile şifrelenir; panel yalnız "Kayıtlı" gösterir, boş bırakılan parola eskisini korur. Her değişiklik ve deneme gönderimi firma işlem kaydına değer içermeden yazılır.

**E-posta (Hostinger örneği):** Sağlayıcı `SMTP`, sunucu `smtp.hostinger.com`, bağlantı noktası `465 · TLS`, kullanıcı adı ve gönderici adresi Hostinger'da açılmış posta kutusu (ör. `bildirim@alanadiniz.com`), parola o kutunun parolası. İzinli bağlantı noktaları 465, 587 ve 2525'tir; yerel ya da özel ağ adresine çözülen sunucular reddedilir. Postaların istenmeyen kutusuna düşmemesi için alan adının DNS kayıtlarında SPF (`v=spf1 include:_spf.mail.hostinger.com ~all`) ve Hostinger'ın verdiği DKIM kaydı tanımlı olmalı; DMARC önerilir. Kaydetmeden önce **Kaydetmeden test et** ile kendi adresinize deneme gönderin: ekran "Bağlantı kurulamadı", "Kimlik reddedildi" ya da başarı iletisini gösterir.

**SMS:** Netgsm kullanıcı kodu, API parolası, BTK onaylı başlık ve günlük doğrulama sınırı girilir.

**Kayıtta telefon numarasını SMS ile doğrula** anahtarı varsayılan olarak kapalıdır. Kapalıyken kayıt, yeni hesap ve telefon değişikliği SMS kodu istemez ve göndermez; hesap e-posta koduyla doğrulanır, telefon doğrulanmamış kaydedilir. Açıkken eski SMS doğrulama akışı geçerlidir. SMS sağlayıcısı kapalıyken anahtar açılamaz; SMS sağlayıcısı panelden kapatılırsa anahtar da kapanır. Anahtar SMS bildirimlerini etkilemez.

## İşlem kaydı ve müşteri seçimi

Yönetim panelindeki **İşlem kaydı** sayfası yalnız `yonetici` rolüne açıktır. Varsayılan görünüm tüm sistemdir ve her satırda işletme adı görünür. Sayfanın başındaki **Müşteri seç** kutusuna işletme adı yazılınca hesap listesindeki aramayla müşteri bulunur; seçilen müşteri adres çubuğunda (`?accountId=`) taşınır, böylece bağlantı paylaşılabilir ve hesap sayfasındaki "Tüm kaydı gör" bağlantısı doğrudan bu görünümü açar. "Tüm sisteme dön" seçimi kaldırır. Müşteri seçiliyken iki sekme vardır: **Ekibimizin işlemleri** (firma ekibinin o hesapta yaptıkları) ve **Müşterinin çalışanları** (müşterinin kendi panelindeki işlem geçmişinin aynısı; salt okunur, dışa aktarma yok). Müşterinin kaydı yalnız o hesabın bağlamında okunur ve bu sekmenin açılması firma işlem kaydına "Müşterinin kendi işlem geçmişi görüntülendi" olarak düşer; aynı kişi aynı hesabı 30 dakika içinde yeniden açarsa ya da eski sayfaları çekerse yeni satır yazılmaz.

## İşletme türü: tek işletme, çok şubeli, franchise

Her hesabın bir işletme türü vardır (`accounts.business_model`). Tür yalnız panelde neyin görüneceğini ve franchise uçlarının açık olup olmadığını belirler; modül hakkı, ödeme ve şube çalışma durumu türe bakmaz.

| Tür | Panelde görünen |
|---|---|
| **Tek işletme** (`SINGLE`, varsayılan) | "İşletmeler" ve "Şubeler" yerine tek "İşletme bilgileri" girişi. Franchise kuralları, Modül talepleri ve Modüller'deki "Şube ayarları" sekmesi gizli. Şube ayarı yazan uç 403 döner. |
| **Çok şubeli** (`MULTI_BRANCH`) | İşletmeler, Şubeler ve şubeye özel modül ayarları açık. Franchise ekranları ve "Merkez/Şube öder" dili gizli. |
| **Franchise** (`FRANCHISE`) | Hepsi açık (franchise kuralları, modül talepleri, merkez/şube ödeme seçimi). |

Franchise uçları (`/modules/franchise`, `/modules/franchise-requests`) tür franchise değilse 403 döner. Franchise sayfalarına adresle girilirse panel ana sayfasına dönülür.

**Kim neyi değiştirir**

- **Kayıtta müşteri** "Tek işletme" ya da "Birden fazla şubem var" seçer. Fiyat sayfasından birden fazla şubeyle (`?sube=N`, N>1) gelindiyse çok şubeli ön seçilidir. Franchise kayıtta seçilemez (400).
- **Hesap sahibi** İşletme bilgileri sayfasındaki "Birden fazla şubem var" düğmesiyle, onay penceresinden sonra çok şubeliye geçer. Tek etkin şubesi kaldıysa "Tek işletmeye dön" ile geri döner. Tek işletmeli hesapta "Şube ekle" önce aynı onayı ister; ikinci şube açılınca (ya da arşivden geri alınınca) tür kendiliğinden çok şubeli olur. Müşteri franchise'a geçemez, franchise'tan çıkamaz. Her değişiklik hesabın işlem geçmişine "İşletme türü değişti" olarak düşer.
- **Firma yöneticisi (ADMIN)** hesap sayfasındaki "İşletme türü ve franchise" bölümünden gerekçeyle (12–300 karakter) hesabı franchise'a çevirir ya da geri alır (çok şubeli; tek etkin şube varsa tek işletme). Ekranda görülen tür arada değiştiyse istek 409 ile reddedilir. Değişiklik platform işlem kaydına ve hesabın işlem geçmişine ("Destek ekibi işletme türünü değiştirdi") düşer. Destek ve operasyon görevlileri türü değiştiremez. Hesap listesinde tür etiketi görünür.

**Geçiş (göç `20270301007200_account_business_model`)**: mevcut hesaplar birden fazla etkin şubesi varsa çok şubeli, franchise kuralı ya da talebi varsa franchise, diğerleri tek işletme olarak doldurulur. Göç yalnız sütun ekler ve doldurur; kayıtlı franchise kuralları silinmez.
