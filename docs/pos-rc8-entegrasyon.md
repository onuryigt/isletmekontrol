# RC8 entegrasyon kontrolü

Kök dizinde geliştirme bağımlılıkları kurulu olmalı. Kontrol, komutu çalıştıran sürecin ortamını okur. Sunucuya, mağazaya ve cihaza bağlanmaz. Fiş basmaz, tahsilat yapmaz ve kurye çağırmaz.

```sh
node scripts/pos-integrations.cjs
node scripts/pos-integrations.cjs /yerel/dizin/kasa-ajani.json
NODE_ENV=production node scripts/pos-integrations.cjs
```

İkinci komutta yalnızca yerel dosya yolunu verin. Dosyayı repoya eklemeyin. Çıktı anahtar, adres, cihaz adı veya PIN içermez. `bridge` alanı dosya verilmediyse boş kalır. `tokenPresent` yalnızca eşleme bilgisinin dosyada bulunduğunu gösterir. Köprü eşlemesi ayrıca sunucuda doğrulanmalıdır.

- `demo` simülasyonu, `unavailable` kullanılabilir sürücü bulunmadığını, `disabled` kapalı sürücüyü gösterir.
- `network_configured` ve `usb_configured` yerel bağlantı bilgisinin bulunduğunu gösterir. Linux USB aygıt yolu, Windows paylaşım adı ister. macOS için kasa ajanının ağ sürücüsü kullanılabilir.
- Geçersiz dosya, eksik yazıcı adresi, desteklenmeyen USB yapılandırması veya geçersiz bulut sürücüsü çıkış kodu 1 üretir. Çıkış kodu 0 yalnızca yapılandırma kontrolünün tamamlandığı anlamına gelir. `liveVerified` her zaman false kalır.

## İşletmede yapılacak doğrulama

1. Kasa ajanının doğru şubeye eşlendiğini ve son sinyalin güncel olduğunu panelde kontrol edin. Test yazıcısıyla Türkçe karakter, kesim, kâğıt bitti uyarısı ve bağlantı geri geldiğinde tek baskı davranışını sınayın.
2. ÖKC için üreticinin onaylı sürücüsü ve test cihazı gerekir. Bellek sürücüsü yalnızca denemeye açıktır. Üretici test ortamında satış, zaman aşımı sonrası durum sorgusu, iptal, iade ve toplam mutabakatını sınayın.
3. Platform ve dış kurye sürücüleri şu an simülasyondur. Üretimde `DELIVERY_PLATFORM_DRIVER=fake` verilse bile bağlantı onayı üretilmez. Her sağlayıcı için ilgili test mağazası, API sözleşmesi ve sürücü gerekir. Aynı dış siparişin iki kez gelmesini, kabul, ret, durum bildirimi ve sipariş kapatma akışlarını doğrulayın.

## Yerel testler

```sh
node scripts/pos-integrations.test.cjs
node --test apps/kasa-ajani/test/yazdirma.test.js
cd apps/api
npm run test:unit -- --testPathPattern='pos/(printing|drawer/fiscal|edocument|delivery)'
npm run test:local -- --selectProjects db --runTestsByPath test/pos-{bridge,delivery,device-health,events-bridge,fiscal-fake,platform-fake,print-queue}.e2e-spec.ts
```

Son komut Bash ve yerel PostgreSQL sunucu araçlarını gerektirir. Geçici test kümesi kullanır. Aynı çalışma dizininde başka veritabanı testi çalışırken başlatmayın.
