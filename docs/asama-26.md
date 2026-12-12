# 26. aşama: kurulum sihirbazının sadeleşmesi

Onur'un test sunucusundaki notlarından (12 Aralık):

1. Kurulumda "İlk şube" sorulması gereksiz; tek şubeli işletme de olabilir.
2. Satış ve kasa bağlantısı hazır kurulu gelmesin; müşteri isterse ve kasası
   uygunsa sonradan eklenen isteğe bağlı bir özellik olsun.
3. Son adımda "Şimdilik geç" seçilip **Devam et**'e basılınca ekran
   değişmiyordu.

## Ne değişti

### Şube sorulmuyor

- Kayıt formunda ve yeni hesap açma penceresinde "İlk şube adı" alanı
  kalktı. Kayıtta açılan tek şube işletmenin adını alır (eskiden "Merkez").
  API `branchName` alanını hâlâ kabul ediyor (eski istemciler için); boş
  gelirse işletme adı kullanılır.
- Kurulum sihirbazında şube adımı yok. Tek şubeli işletme hiç şube sormadan
  kurulur; ek şubeler **Şubeler** sayfasından eklenir. Konum, giriş-çıkış
  çemberi ve çalışma saatleri de oradan (ve ciro hedefi ekranından)
  girilir.
- Sihirbazın işletme adımında işletme adı değişirse ve işletmenin tek şubesi
  hâlâ kayıttaki adını taşıyorsa (işletmenin eski adı ya da "Merkez"), şube
  de yeni adı alır. Elle adı verilmiş şubeye ve birden çok şubeli işletmeye
  dokunulmaz.

### Satış adımı sihirbazdan çıktı

- Sihirbazda satış/kasa adımı yok; kayıtta satış kaynağı ya da kasa
  anahtarı açılmaz. Satış kaynakları sayfası eskisi gibi duruyor; 27.
  aşamada isteğe bağlı bir modül olacak.

### "Şimdilik geç" hatası

- Neden: sihirbaz bir adımdan sonra sıradaki yapılmamış adımı arıyor,
  bulamazsa ilk **atlanmış** adıma dönüyordu. Son adım atlanınca o adımın
  kendisi "sıradaki" sayılıyor, sihirbaz aynı ekranda kalıyordu.
- Şimdi: sonraki yapılmamış adım, yoksa önceki yapılmamış adım; ikisi de
  yoksa "kurulum bitti" ekranı ve **Panele geç** düğmesi. Atlanan adımlar
  panelin kurulum kartından **Şimdi yap** ile yapılır.

### Sihirbaz adımları

E-posta doğrulama (kartta ayrı satır), işletme bilgileri, ekip daveti.
Kartta "x/3 adım" yazar.

## API

- `PUT /onboarding/branch` ve `PUT /onboarding/sales` kaldırıldı (404).
- `POST /onboarding/steps/:step/skip` yalnızca `BUSINESS` ve `TEAM` alır.
- `GET /onboarding` yanıtında `sales` ve `salesMethod` yok; `branch` yalnızca
  `{ id, name }` (davetler bu şubeye bağlanır).
- Eski hesapların kurulum kaydında kalan `BRANCH` ve `SALES` değerleri
  sayılmaz; veritabanında değişiklik (migration) yok. `account_onboarding.sales_method`
  sütunu artık kullanılmıyor, ileride kaldırılabilir.

## Testler

- API: adım mantığı (eski kayıtlar dahil), uçtan uca kurulum akışı (şube
  adının işletme adından gelmesi, adın birlikte değişmesi, elle verilmiş ad
  ve çok şubede dokunulmaması, kaldırılan uçlar, son adım atlanınca
  kurulumun bitmesi). API 593 test geçti.
- Web: sihirbazda şube ve satış adımı olmadığı, kurulumun baştan sona
  tamamlanıp panele dönülmesi, son adım atlanınca "bitti" ekranına
  geçilmesi, bütün adımlar atlanınca da bitmesi; kayıt formunda şube alanı
  olmadığı. Web 190 test geçti.

## Onur'a kalanlar

Yeni hesap, ödeme ya da dış hizmet gerekmiyor. Test sunucusunda görmek için
sunucuda `git pull` ve `dc up -d --build` yeterli; sonra yeni bir hesapla
kayıt olup sihirbazı deneyin.
