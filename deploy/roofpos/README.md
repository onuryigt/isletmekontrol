# Roof POS giriş adresleri

Bu ek, üretim uygulamasının 8110 numaralı yerel HTTP girişini kullanır. Çalışan kasa, test kurulumu ve CRM için mevcut yayın sözleşmesi korunur. DNS yönetimi ve dış HTTPS vekili, Docker web imajının dışındadır.

## Geçiş sırası

1. API ve web sürümlerini birlikte test edin. Veritabanı geçişini ve uygulama izinlerini standart yayın süreciyle uygulayın. Yeni tek satırlık sahip tablosu başlangıçta boştur. Bu durumda eski yönetim adresi çalışır, yeni HQ ve Team erişimi kapalıdır.
2. DNS bölgesini yedekleyin. Aşağıdaki 11 adı üretim HTTPS sunucusuna bağlayın. Mevcut MX, TXT, kök, www ve özel kayıtları koruyun. Çakışan adresleri elle inceleyin. Her iki kurumsal alan adının posta alımını doğrulayın.
3. Önce 443 portunun hangi hizmet tarafından dinlendiğini doğrulayın. Dış vekil Caddy ise bu dizindeki Caddyfile dosyasını mevcut ana yapılandırmaya import edin. İkinci dinleyici başlatmayın. Başka bir vekil varsa aynı kuralları ona uyarlayın. Durum sayfasını /srv/roofpos-status/index.html yoluna koyun. Asıl Host başlığının API’ye kadar korunduğunu, bilinmeyen hostların reddedildiğini ve TLS sertifikalarını doğrulayın. İstemciden gelen yönlendirme başlıkları ile portal seçilmez.
4. Şirket sahibinin doğrulanmış kurumsal adresiyle tek bir etkin ADMIN kaydı bulunmalı. Kullanıcı henüz yoksa mevcut platform-admin.js olustur akışını güvenli yönetim terminalinde kullanın. Parola belirleme bağlantısını günlüğe veya sohbete yazmayın. Eski CRM girişinde hesap sahibinin parolası ve iki adımlı doğrulaması ile giriş yaptığını doğrulayın. Yeni çalışanlara müşteri hesabı açılması gerekmez. İşletmesiz personel de platform-admin.js ile oluşturulabilir.
5. Üretim projesinin migrate konteynerinde aşağıdaki kontrolü çalıştırın. HQ adresi yalnızca ilk kurulumda verilir. Uygulama rolü bağlamayı yazamaz.

```sh
node scripts/roofpos-owner.js check "$OWNER_EMAIL"
```

6. HQ ve Team sertifikaları, web sürümü, /api/health/ready ve gelen host eşleşiyorsa geçişi tamamlayın. Doğru dağıtım ve sahibi doğrulamadan çalıştırmayın.

```sh
node scripts/roofpos-owner.js activate "$OWNER_EMAIL"
```

Bu işlem yönetim oturumlarını ve süreli destek görünümlerini kapatır. Satış terminalleri etkilenmez. Başka bir adrese yeniden bağlama reddedilir. Sorun halinde sahip kaydını silmeyin veya eski yönetim kapısını açmayın. Aynı kullanıcı kimliği, posta, yönetici rolü, doğrulayıcı ve vekil başlığını inceleyin. Önceki bir uygulama sürümüne dönmek gerekirse önce dış vekilde tüm yönetim API yollarını kapatın. Eski sürümler sahip kuralını bilmez.

7. HQ’da yalnızca kurulumda sabitlenen kimlik, doğrulanmış e-posta ve aktif ADMIN ile oturum açılabildiğini sınayın. HQ → Ekip bölümünde doğrulanmış @roofpos.com hesaplarına Teknik destek veya Müşteri operasyonları rolü atayın. İki hesapla ayrı ayrı giriş yaparak doğrudan sayfa erişimini, rolü kaldırmayı ve oturumun kapanmasını sınayın. Eski CRM ile müşteri adreslerinde yönetim API’sine erişilememeli.

## Adresler

| Alt alan | İşlev |
| --- | --- |
| hq | Tek şirket sahibi |
| team | Rol atanmış çalışanlar |
| app | İşletme paneli |
| pos | Satış terminali, /satis |
| menu | QR menü, /menu ve /menu/işletme |
| market | İşletme panelinde market |
| support | İşletme panelinde destek |
| partners | İş ortaklığı başvurusu için mevcut destek formu. Bağımsız bayi paneli içermez. |
| developers | İşletmenin API erişimi ve anahtar yönetimi |
| api | Sadece /v1/ altındaki veri API’si |
| status | API ve veritabanı için anlık sağlık kontrolü |

Pazaryeri, destek, iş ortaklığı ve geliştirici bağlantıları app.roofpos.com oturumunu kullanır. QR menüye doğrudan erişim için işletmenin geçerli bağlantısı gerekir. Mevcut Windows ve tarayıcı terminallerini alan adı değiştirerek otomatik taşımayın. Tarayıcı depolaması adrese bağlıdır.

## Doğrulama

```sh
python3 deploy/roofpos/check_routes.py
npm run test:db -w apps/api -- --runTestsByPath test/roofpos-portals.e2e-spec.ts test/rls-coverage.e2e-spec.ts
npm test -w apps/web -- src/pages/platform/roof src/pages/platform/staffSite
```

Veritabanı testleri için yalnızca atılabilir bir PostgreSQL örneğini TEST_ADMIN_URL ile verin. Rota testi yerel HTTP ile yapılır ve gerçek DNS, TLS veya posta teslimatını doğrulamaz.
