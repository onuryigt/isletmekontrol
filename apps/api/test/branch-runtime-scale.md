# 1.000 şubede modül ve yetki sorgusu

`GET /modules/branches/:branchId/runtime` isteğini tek işletme ve 1.000 yapay şubeden oluşan bir deneme hesabında ölçtük. Hesapta satış, POS, kasa bağlantı merkezi ve yapay zekâ açıktı. Ayrı bir test hesabı, hesaplar arası erişim denetiminde kullanıldı.

## Sıralı istekler

| Şube ayarı | Ölçülen istek | Medyan | p95 |
| --- | ---: | ---: | ---: |
| Tümü hesap ayarlarını devralıyor | 120 | 20,85 ms | 27,53 ms |
| 100 şube tüm modülleri kapatmış | 120 | 22,06 ms | 29,98 ms |
| 500 şube tüm modülleri, 500 şube yalnızca yapay zekâyı kapatmış | 120 | 21,43 ms | 32,94 ms |

Her senaryoda 10 ısınma isteğini ölçüm dışında bıraktık. Ardından hesap sahibi oturumuyla aynı sırada 120 ayrı şubeyi sorguladık. Şube dizisinde her adımda 137 ilerledik ve sona ulaşınca başa döndük. Her yanıtın hesap, işletme, şube, etkin modül ve işlem izinlerini kontrol ettik. Medyan sıralı listenin ortasındaki iki değerin ortalaması, p95 ise 114. değerdir.

Test, tek şube yetkili yöneticinin komşu şubeye erişemediğini ve hesapların birbirinden ayrıldığını da doğruladı. API dokuz geçerli modül anahtarını birlikte kabul etti. 1.000 tekrarlı anahtar ve tanımsız anahtar içeren istekleri reddetti. Bir şubenin değişmesi diğerinin satış yetkisini etkilemedi. Bu ek kontroller süre hesabına girmedi.

## Aynı anda sekiz okuma

En yoğun şube ayarı senaryosunda sekizer istekli iki ısınma grubunun ardından 30 grup ölçtük. Her grupta altı komşu şubeyi, başka hesaptaki bir şubeyi ve erişime kapalı bir hedefi aynı anda sorguladık. Tüm grup tamamlanınca sonraki gruba geçtik. Ölçüm sırasında yalnızca okuma istekleri gönderdik.

| Kontrol | İstek | Doğrulanan sonuç |
| --- | ---: | --- |
| Bütün modülleri kapalı şube | 90 | Satış, ödeme ve rapor izinleri kapalı. Ekran listesi boş. |
| Yalnızca yapay zekâ kapalı şube | 90 | Satış ve ödeme açık. Yapay zekâ ile kurulum kapalı. |
| İkinci hesabın kendi oturumu | 30 | Doğru hesap, işletme ve şube döndü. Satış raporu açık, POS kapalı. |
| Şube müdürü kendi kapsamının dışında | 15 | HTTP 403. Şube ve yetki alanları yanıtta yok. |
| Birinci hesabın diğer hesaba ait şubeyi sorgulaması | 15 | HTTP 404. Şube ve yetki alanları yanıtta yok. |

**240 isteğin tamamında beklenen yanıt geldi.** Başarılı 210 okumanın medyanı 85,42 ms, p95 değeri 95,20 ms ve en uzun süresi 100,34 ms oldu. Beklenen 30 erişim reddini bu sürelerden ayrı tuttuk. Sekizli grubun bütünü için medyan 87,78 ms, p95 98,39 ms ve en yüksek süre 108,07 ms oldu.

Grup sürelerinin toplamına göre saniyede 91,55 istek tamamlandı. Hesaba erişim retleri de dahil. Bu oran tek çalıştırmada gözlenen yerel okuma hızıdır. Test, şubelerin eşzamanlı satış kapasitesini, ödeme gecikmesini veya sürekli yük altındaki kararlılığı ölçmez.

## Ölçüm koşulları

- Paylaşımlı Linux x86_64 ortamında 4 CPU kotası, 16 GiB bellek, Node.js 24.22.3 ve geçici PostgreSQL 16.16 kullanıldı.
- Supertest her isteği yerel NestJS HTTP sunucusuna gönderdi. Kimlik doğrulama, şube izinleri, kısıtlı uygulama rolüyle satır düzeyi güvenlik ve JSON yanıtı ölçüme dahildi. Test uygulamasında istek hızı sınırlayıcısı kapalıydı.
- Tek ve sekiz eşzamanlı istek ölçümleri aynı koşuda alındı. İnternet gecikmesi ve fiziksel cihazlar kapsam dışında kaldı. Paylaşımlı makinenin yükü ölçümleri etkileyebilir.

## Tekrarlama

Bağımlılıklar ve Prisma istemcisi hazırken `apps/api` dizininde, PostgreSQL 16 sunucu araçları kurulu bir ortamda çalıştırın. Test varsayılan olarak atlanır. Yerel betik `.pgtest` dizinini yenilediği için aynı çalışma dizininde başka bir yerel veritabanı testi çalıştırmayın.

```sh
BENCH_BRANCH_RUNTIME=1 PG_PORT=55563 npm run test:local -- --selectProjects db --testPathPattern=branch-runtime-scale
```

Gerekirse `PG_BIN` ile PostgreSQL araçlarının dizinini seçin. Betik yalnızca yerel geçici kümeyi kullanır ve çıkışta durdurur. Sonuçları test çıktısında `BRANCH_RUNTIME_BENCH` satırında bulabilirsiniz.
