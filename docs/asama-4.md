# 4. aşama: abonelik altyapısı ve yasal metin taslakları

Ürün artık deneme, ücretli abonelik, şube sınırı ve ödeme akışını biliyor.
Gerçek bir ödeme sağlayıcısı **bağlı değil**: test ödemesi çalışıyor, gerçek
para çekilmiyor. Kullanım koşulları ve KVKK aydınlatma metni **taslak**;
avukat incelemesinden geçmeden yayına alınmamalı.

## Ekranlar

| Adres | Kim için | Ne var |
| --- | --- | --- |
| `/panel/abonelik` | Yalnızca hesap sahibi | Durum, kalan deneme günü, şube sayısı ve aylık/yıllık seçimi, KDV'li tutar, abone olma, şube artırma/azaltma, dönem değiştirme, iptal ve iptalden vazgeçme, fatura bilgileri, ödeme geçmişi |
| `/panel/subeler` | Şube düzenleyen | Şubeyi arşivleme, arşivdekini geri açma; şube sınırına takılınca sahibe "Aboneliğe git" |
| `/kullanim-kosullari`, `/kvkk` | Herkes (oturum gerekmez) | Taslak yasal metinler, sayfanın başında "TASLAK" uyarısı |
| `/kayit`, `/davet` | Yeni kullanıcı | İki zorunlu onay kutusu; bağlantılar yeni sekmede açılır |

Panelde hesap salt okunur olduğunda nedeni yazılır (deneme bitti / abonelik
bitti); sahibe "Aboneliğe git" düğmesi çıkar. Denemenin son 3 gününde sahibe
"Abone ol" hatırlatması görünür.

## Fiyat

Fiyatlar kodda sabit değil, `BILLING_PRICING_JSON` ile değişir
(`apps/api/src/billing/pricing.ts`). Varsayılanlar fiyat önerisinden:

- 1 şube: aylık 990 TL
- 2–9 şube: şube başına aylık 790 TL (2 şube 1.580 TL)
- 10. şubeden sonrası: her ek şube aylık 590 TL (10 şube 9 × 790 + 590)
- Yıllık ödeme: 10 aylık ücret (2 ay bedava)
- Fiyatlar KDV hariç; KDV (%20) ayrı gösterilir ve tahsil edilir
- Kurulum ücreti yok; 14 gün deneme, kart istenmez

Tutarlar her yerde kuruş cinsinden tam sayı. Herkese açık `GET /billing/plans`
ve `GET /billing/quote?branches=&period=` fiyat sayfası için kullanılabilir.

## Kararlar

- **Deneme.** Kayıtta 14 gün deneme başlar. Denemede en fazla 5 etkin şube
  açılabilir (`trialBranchLimit`). Deneme sürerken abone olunursa ücretli
  dönem deneme bitince başlar; kalan deneme günleri kaybolmaz.
- **Deneme telefon, vergi numarası ve kişi başına bir kez.** Kayıtta cep
  telefonu zorunlu. Aynı telefonla (0532…, +90 532…, 532… aynı sayılır),
  aynı kişiyle ya da fatura bilgisinde aynı VKN/TCKN ile ikinci kez deneme
  alınamaz; bakış bütün hesaplar arasındadır. Böyle açılan hesap denemesiz
  başlar: hemen salt okunur olur (neden `TRIAL_NOT_AVAILABLE`) ve sahibi abone
  olunca açılır. Denemedeki bir hesap fatura bilgisine başka hesapta
  kullanılmış bir vergi numarası girerse denemesi o anda biter (ödeme yapmış
  hesaba dokunulmaz). Kayıtlar `trial_claims` tablosunda değerin kendisi değil
  normalleştirilmiş değerin özeti (sha256) olarak tutulur ve hesap silinse de
  kalır. Ayrıntı: `docs/deneme-siniri.md`.
- **Deneme ya da abonelik bitince hesap salt okunur olur.** Okuma serbest,
  yazma kapalı (`403 ACCOUNT_READ_ONLY`, nedeniyle birlikte). Veriler
  silinmez. Hesap sahibi yine de abonelik ekranını kullanabilir: fatura
  bilgisi kaydetme ve abone olma salt okunurda da açık. Durum veritabanında
  bir işin değiştirmesini beklemeden her istekte tarihten hesaplanır, yani
  deneme bittiği saniyede hesap salt okunur görünür.
- **Ödeme alınamazsa 3 gün tolerans.** Yenileme ödemesi alınamazsa abonelik
  "ödeme alınamadı" durumuna geçer, 12 saatte bir yeniden denenir; dönem
  sonundan 3 gün sonra hâlâ alınamadıysa hesap salt okunur olur. İptal
  edilmiş abonelikte tolerans yok, dönem sonunda biter.
- **Şube sınırı.** Etkin (arşivlenmemiş) şube sayısı, satın alınan şube
  sayısını aşamaz (`402 BRANCH_LIMIT`). Aynı anda iki şube açma isteği
  sınırı aşmasın diye hesap satırı kilitlenir. Arşivlenen şube sınıra
  sayılmaz; geri açarken sınıra bakılır. Hesabın son etkin şubesi
  arşivlenemez. Aboneliği olmayan ve elle etkinleştirilmiş hesaplarda sınır
  yoktur.
- **Şube artırma hemen, azaltma dönem sonunda.** Artırmada dönemin kalan
  günleri için fark (gün oranıyla) kayıtlı karttan hemen çekilir. Azaltma ve
  aylık/yıllık değişikliği bir sonraki yenilemede geçerli olur. Etkin şube
  sayısının altına inilemez; önce şube arşivlenmeli.
- **Abonelik yalnızca hesap sahibinde.** Önceki aşamadaki `BILLING_MANAGE`
  izni kaldırıldı; abonelik uçları `@OwnerOnly` ile korunuyor, menü ve sayfa
  başkasına görünmüyor. Para harcatan bir işin başka role verilmesi
  istenirse ileride ayrı bir izin olarak eklenebilir.
- **Ödeme sağlayıcısı takılabilir.** `PaymentProvider` arayüzü: ilk ödeme
  (kartla, gerekirse sağlayıcının sayfasına yönlendirerek), kayıtlı karttan
  yenileme ve fark tahsili, imzalı bildirim (webhook) doğrulama. Şimdilik iki
  uygulama var: `fake` (test ödemesi; production'da çalışmayı reddeder) ve
  `none` (ödeme kapalı; production varsayılanı). iyzico gibi gerçek bir
  sağlayıcı seçildiğinde yalnızca yeni bir `PaymentProvider` yazılır. Kart
  bilgisi bizde hiç tutulmaz; yalnızca sağlayıcının verdiği kart anahtarı ve
  "•••• 1234" gibi bir etiket saklanır.
- **Bildirim tekrarına dayanıklı.** Aynı ödeme için gelen ikinci bildirim
  hiçbir şeyi değiştirmez (`provider + providerRef` tekil). Bekleyen ödeme
  varken 30 dakika içinde ikinci ödeme başlatılamaz.
- **Otomatik yenileme işi** `BILLING_RENEWAL_INTERVAL_MINUTES` ile açılır
  (varsayılan kapalı). Hesaplar arası tarama, RLS'yi aşmadan yalnızca
  "yenilemesi gelmiş hesap kimliklerini" döndüren `SECURITY DEFINER` bir
  veritabanı fonksiyonuyla yapılır; her hesap sonra kendi bağlamında
  yenilenir.
- **Yasal onay kaydı.** Kayıtta ve davetle yeni kullanıcı olarak katılırken
  iki kutu zorunlu. Kim, hangi metnin hangi sürümünü, ne zaman ve hangi IP
  adresinden onayladı `legal_acceptances` tablosunda saklanır. Metin sürümü
  değişince yeniden onay istemek sonraki bir iş.
- **Fatura bilgileri.** Şirket için unvan, 10 haneli VKN ve vergi dairesi;
  şahıs için ad soyad ve T.C. kimlik numarası (sağlama kuralıyla). E-fatura /
  e-arşiv kesimi bu aşamada yok; bilgiler entegratöre gönderilmeye hazır.

## Yasal metinler

`apps/web/src/pages/legal/texts.ts` içinde. Köşeli parantezli yerler şirket
kurulunca doldurulacak: `[ŞİRKET UNVANI]`, `[ADRES]`, `[MERSİS NO]`,
`[VERGİ DAİRESİ / NO]`, `[KEP ADRESİ]`, `[İLETİŞİM E-POSTASI]`,
`[KVKK BAŞVURU E-POSTASI]`, `[ÖDEME KURULUŞU ADI]`, barındırma ve e-posta
sağlayıcıları, `[YETKİLİ MAHKEME VE İCRA DAİRELERİ]`. `[AVUKAT: …]` notları
avukatın özellikle bakması gereken yerler: tüketici aboneler için cayma hakkı,
ön bilgilendirme formu ve mesafeli satış sözleşmesi, KVKK m.12 veri işleme
sözleşmesi (abone veri sorumlusu, biz veri işleyen), konum verisi için açık
rıza, yurt dışı aktarım, sorumluluk sınırı. Metin sürümü
(`2026-12-11-taslak`) API'deki `apps/api/src/legal/legal.ts` ile aynı
tutulmalı.

## Satışa başlamadan önce

1. Ödeme kuruluşu hesabı (ör. iyzico) açılmalı; sonra `PaymentProvider`
   uygulaması yazılıp test ortamında denenmeli.
2. Gerçek e-posta servisi seçilmeli (parola sıfırlama ve ödeme bildirimleri).
3. Şirket kurulmalı; unvan, adres, MERSİS, vergi ve KEP bilgileri yasal
   metinlere girilmeli.
4. Yasal metinler, mesafeli satış sözleşmesi ve ön bilgilendirme formu
   avukat tarafından gözden geçirilmeli.
5. Fiyatlar kesinleşmeli (`BILLING_PRICING_JSON`).
6. E-fatura / e-arşiv entegratörü seçilmeli.
7. Telefon doğrulaması için bir SMS sağlayıcısı seçilmeli. Deneme sınırı
   var (telefon, vergi numarası ve kişi başına bir deneme), ama telefon
   doğrulanmadığı için başka numara yazan kişi yeniden deneme alabilir.
   Bkz. `docs/deneme-siniri.md`.
