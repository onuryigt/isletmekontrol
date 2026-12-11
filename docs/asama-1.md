# 1. aşama: tasarım kararları

## Veri modeli

Hesap (müşteri firma, faturalanan birim) → İşletme → Şube. Kullanıcı (kişi)
hesaplardan bağımsızdır; bir kişi birden çok hesaba üye olabilir. Üyelik bir
kişiyi bir hesaba, bir role ve isteğe bağlı olarak işletme veya şubelere bağlar.

Hesaba ait her tabloda `account_id` vardır. İşletme–şube, rol–üyelik gibi
bağlar `(account_id, id)` çiftiyle kurulur; bu yüzden bir hesabın şubesi başka
hesabın işletmesine veritabanı düzeyinde bile bağlanamaz.

`users` tablosu hesaplar arası ortaktır ve yalnızca kimlik doğrulama
servisinden okunur.

## Hesaplar arası ayrım: iki kilit

1. **Uygulama kilidi.** Prisma'ya eklenen hesap filtresi her sorguya seçili
   hesabı ekler ya da yazılan verinin seçili hesaba ait olduğunu doğrular.
   Hesap seçilmemişse sorgu çalışmaz (hata verir).
2. **Veritabanı kilidi.** PostgreSQL satır düzeyi güvenlik (RLS) her hesap
   tablosunda açık ve `FORCE` durumundadır. Her istek kendi işleminde
   `app.account_id` ve `app.user_id` değerlerini ayarlar; politika yalnızca o
   hesabın satırlarını gösterir. Uygulama `NOSUPERUSER NOBYPASSRLS` bir rolle
   bağlanır ve bu rol süper kullanıcıysa açılmayı reddeder.

Kodda bir filtre unutulsa bile veritabanı başka hesabın verisini vermez.
`rls-coverage` testi yeni eklenen her tablonun RLS'li olduğunu denetler.

## Roller ve izinler

- İzinler kodda sabit bir listedir (`src/access/permissions.ts`). Her izin
  hangi kapsamlarda verilebileceğini söyler: hesap, işletme, şube, yalnız kendi.
- Roller hesaba özeldir. Kayıtta beş hazır rol açılır: Hesap Sahibi, İşletme
  Yöneticisi, Şube Müdürü, Vardiya Sorumlusu, Personel. Hesap bunları
  değiştirebilir veya kendi rollerini açabilir.
- Varsayılan yasak: rolde olmayan izin yoktur.
- Kimse kendinde olmayan bir izni veya kendinden geniş bir kapsamı başkasına
  veremez. Hesap Sahibi rolü değiştirilemez; hesapta en az bir sahip kalır.
- Vardiya, mesai, izin, görev ve rapor izinleri listede şimdiden vardır;
  ekranları sonraki aşamalarda gelecek.

## Hesap durumu

Deneme (14 gün), aktif, salt okunur (ödeme gecikince: okuma açık, yazma
kapalı), askıda (giriş kapalı). Ödeme ve plan limitleri sonraki aşamadadır.

## Sonraki adımlar

- E-posta/SMS doğrulama, parola sıfırlama, yenileme jetonu, isteğe bağlı 2FA
- Davet e-postası/SMS gönderimi (şimdilik jeton API yanıtında döner)
- Hesap/işletme/şube ayarları katmanı, plan ve şube limitleri, ödeme
- Web: V2 yönetim paneli ve V1 personel mobil web (PWA); mobil uygulama
- Redis, dosya depolama ve canlı bildirim kanallarının hesaba göre ayrılması
- Vardiya, mesai, izin ve görev modülleri
