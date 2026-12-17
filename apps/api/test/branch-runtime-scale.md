# 1.000 şubede modül ve yetki sorgusu

`GET /modules/branches/:branchId/runtime` isteğini tek işletme ve 1.000 yapay şubeden oluşan bir deneme hesabında ölçtük. Hesapta satış, POS, kasa bağlantı merkezi ve yapay zekâ açıktı. Ayrı bir test hesabı, hesaplar arası erişim denetiminde kullanıldı.

| Şube ayarı | Ölçülen istek | Medyan | p95 |
| --- | ---: | ---: | ---: |
| Tümü hesap ayarlarını devralıyor | 120 | 16,65 ms | 23,71 ms |
| 100 şube tüm modülleri kapatmış | 120 | 17,31 ms | 28,30 ms |
| 500 şube tüm modülleri, 500 şube yalnızca yapay zekâyı kapatmış | 120 | 20,19 ms | 26,73 ms |

Her senaryoda 10 ısınma isteğini ölçüm dışında bıraktık. Ardından hesap sahibi oturumuyla aynı sırada 120 ayrı şubeyi sorguladık. Şube dizisinde her adımda 137 ilerledik ve sona ulaşınca başa döndük. Her yanıtın hesap, işletme, şube, etkin modül ve işlem izinlerini kontrol ettik. Medyan sıralı listenin ortasındaki iki değerin ortalaması, p95 ise 114. değerdir.

Test, tek şube yetkili yöneticinin komşu şubeye erişemediğini ve hesapların birbirinden ayrıldığını da doğruladı. API dokuz geçerli modül anahtarını birlikte kabul etti. 1.000 tekrarlı anahtar ve tanımsız anahtar içeren istekleri reddetti. Bir şubenin değişmesi diğerinin satış yetkisini etkilemedi. Bu ek kontroller süre hesabına girmedi.

## Ölçüm koşulları

- Paylaşımlı Linux x86_64 ortamında 4 CPU kotası, 16 GiB bellek, Node.js 24.22.3 ve geçici PostgreSQL 16.16 kullanıldı.
- Supertest her isteği yerel NestJS HTTP sunucusuna gönderdi. Kimlik doğrulama, şube izinleri, kısıtlı uygulama rolüyle satır düzeyi güvenlik ve JSON yanıtı ölçüme dahildi. Test uygulamasında istek hızı sınırlayıcısı kapalıydı.
- İstekler tek tek gönderildi. Sonuçlar yoğun saatlerde eşzamanlı kullanıcı kapasitesini veya internet üzerinden yanıt süresini göstermiyor. Tek koşuda senaryolar arasındaki küçük farklar paylaşımlı makinenin yükünden etkilenebilir.

## Tekrarlama

Bağımlılıklar ve Prisma istemcisi hazırken `apps/api` dizininde, PostgreSQL 16 sunucu araçları kurulu bir ortamda çalıştırın. Test varsayılan olarak atlanır. Yerel betik `.pgtest` dizinini yenilediği için aynı çalışma dizininde başka bir yerel veritabanı testi çalıştırmayın.

```sh
BENCH_BRANCH_RUNTIME=1 PG_PORT=55563 npm run test:local -- --selectProjects db --testPathPattern=branch-runtime-scale
```

Gerekirse `PG_BIN` ile PostgreSQL araçlarının dizinini seçin. Betik yalnızca yerel geçici kümeyi kullanır ve çıkışta durdurur. Sonuçları test çıktısında `BRANCH_RUNTIME_BENCH` satırında bulabilirsiniz.
