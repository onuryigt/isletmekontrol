# RC6 özel test kasası

Yalnızca test.theroofoffice.com için. Linux x86_64 ve Docker Compose v2 gerekir.
API ve PostgreSQL konteynerin içinde 127.0.0.1 adresinde kalır. Yalnızca
giriş denetimli web servisi sunucunun 127.0.0.1:8106 adresine bağlanır.
Yeni birim ilk açılışta örnek verilerle dolar. Başka bir kurulumun .env,
.kasa veya veri dizinlerini kopyalamayın. Gerçek müşteri bilgileri kullanmayın.

## İlk kurulum

1. Ayrı, temiz bir çalışma ağacında test/rc6-private-host dalının doğrulanmış
   sürümünü açın. Eski projede dal değiştirmeyin. Boş alanı ve 8106 kapısını kontrol edin.
2. Depo kökünde `bash deploy/private-rc6/setup.sh` çalıştırın.
   Hesap sahibi yeni kullanıcı adını ve benzersiz şifresini terminalde kendisi girer.
   Şifre ekrana yazılmaz. Sadece tuz ve scrypt özeti saklanır. Var olan hesabın
   üzerine yazılmaz. Sonraki başlatmalarda bu klasörde `docker compose up -d --wait` yeterli.
3. Eski test sitesinin yedeğini ve TLS yapılandırmasını doğrulayın. Yalnızca
   bu alan adının Nginx yapılandırmasında tüm uygulama yollarını (akış dahil)
   aynı 8106 servisine gönderin. Host ve X-Forwarded-Proto başlıklarını sunucu
   belirlemeli. TLS sunucu bloğunda örnek konum aşağıdadır. HTTP üzerinde
   sertifika doğrulaması dışında yalnızca HTTPS yönlendirmesi kalmalı.

```nginx
location / {
    proxy_pass http://127.0.0.1:8106;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 1h;
}
```

4. `nginx -t` başarılıysa Nginx yapılandırmasını yeniden yükleyin. Dışarıdan
   kök adres girişe yönlenmeli, şifresiz API, akış ve dosya istekleri 401 vermeli.
   Girişten sonra örnek PIN ve terminali doğrulayın. Kilitle personel seçimine
   döner. Güvenli çıkış özel oturumu kapatır. Oturum en fazla 8 saat sürer.
5. Geri dönüş için yedek sanal sunucu yapılandırmasını geri yükleyin,
   `nginx -t` ve yeniden yüklemeden sonra bu klasörde `docker compose stop`
   çalıştırın. Veritabanı birimlerini silmeyin.

Yerel test için web derlemesi sonrasında depo kökünde
`node --test deploy/private-rc6/server.test.mjs` çalıştırın.
