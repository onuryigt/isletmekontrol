# Şirket personeli

Yönetim ekibinin yetkileri müşteri hesaplarındaki çalışan rollerinden bağımsızdır. Şirket sahibi ilk kez sunucuda `scripts/platform-admin.js ekle <e-posta> --rol yonetici` komutu ile tanımlanır. Her personel kendi hesabını kullanır.

1. Yeni çalışan kişisel oturumunu normal kayıt veya mevcut davet akışıyla oluşturur ve e-postasını doğrular.
2. Şirket sahibi yönetim panelinde personel sayfasından çalışanın doğruladığı e-postayı girer. Rolü ve adresi kontrol edip onaylar. Bu işlem kişiye doğrudan şirket genelinde erişim verir, davet göndermez.
3. Çalışan kendi parolası ile giriş yapıp yönetim alanında doğrulayıcı uygulamasını eşler. Her yönetim oturumu iki adımlı doğrulama gerektirir.

| Yetki | Operasyon | Teknik destek | Şirket sahibi |
| --- | --- | --- | --- |
| Hesaplar ve görevle ilgili özet | Evet | Evet | Evet |
| Deneme uzatma, ödeme takibi, fatura ve bildirim işlemleri | Evet | Hayır | Evet |
| Teknik talepler ve süreli salt okunur müşteri görünümü | Hayır | Evet | Evet |
| Kasa yayın ve sürüm takibi | Hayır | Evet | Evet |
| Personel, hesap askıya alma, yayın ayarları, yapay zekâ, yenilik içeriği, denetim | Hayır | Hayır | Evet |

Rol veya erişim değişikliği yönetim oturumlarını ve açık müşteri görüntülemelerini geçersiz kılar. Oturumları kapatmak tek başına tekrar girişi engellemez. İşten ayrılan personelin erişimini kapatın. Personelin müşterilerde bağımsız üyelikleri varsa bunlar kendi hesaplarından yönetilir.

Veritabanı geçişinden sonra uygulama rolü izinlerini `scripts/apply-app-role.js` ile yenileyin. Sürüm bilgisi taşımayan eski yönetim oturumları yeni bir doğrulama gerektirir.

## Şubenin süreli paket servis izni

Şubede kasa ayarlarını yönetebilen müşteri, kurulumun Paket ve kurye bölümünden 15, 30 veya 60 dakika için izin verebilir. İzin aynı bölümden erken kapatılabilir. Yetkiyi veren üyelik veya şube erişimi kaldırılırsa ayar yapılamaz.

İzin süresinde şirket sahibi ve operasyon ekibi yalnızca telefonla sipariş, kendi kuryesine atama, onayda çıktı, hazırlama süresi sorusu ve ileri tarihli sipariş seçeneklerini değiştirebilir. Kurye seçimi, fiyatlar ve bağlantı bilgileri bu ekranda bulunmaz. Her değişiklik için müşterinin görebileceği bir gerekçe girin. Kişisel veri veya anahtar yazmayın. Müşteri ve şirket işlem kayıtlarında önceki ve yeni seçenekler saklanır. Ayarlar veya izin değişirse ekranı yenileyin.
