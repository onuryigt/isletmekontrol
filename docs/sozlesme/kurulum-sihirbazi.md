# Kurulum sihirbazı: istek ve taslak plan

Durum: istek ve plan. Kod yazılmadı. İstek (25 Aralık): insanlar için ayrı bir kurulum sihirbazı sayfası; basit, ayrıntılı, kullanımı kolay; yanlış girilen sonradan düzeltilebilir; yapay zekâ destekli.

Hedef: teknik bilgisi olmayan biri kayıttan sonra 15 dakikada ilk deneme satışını yapar. Bu süre ölçülmedi, gerçek kullanıcıyla ölçülecek.

## Sayfa

Ayrı, tam sayfa. Pencere değil. Bir ekranda bir soru. Solda (telefonda üstte) adım listesi, altta "Geri" ve "Devam". Tasarım kuralı geçerlidir: sade, tek sarı düğme, renk yalnız durum anlatır.

| Adım | Sorulan | Yapay zekâ | Elle yol |
|---|---|---|---|
| 1. İşletme | Ad, tür (kafe, restoran, büfe…), hizmet: masa, hızlı satış, paket, QR | Bir cümlelik anlatımdan türü ve hizmetleri önerir | Kutulardan seçim |
| 2. Saatler | Açılış, kapanış, gün başlangıcı | Türe göre öneri | Saat seçimi |
| 3. Menü | Fotoğraf, PDF, yazı ya da Excel | Ürün, kategori, fiyat çıkarır; emin olmadığını işaretler | Hazır örnek menü ya da tek tek ekleme |
| 4. Masalar | Bölüm adı ve masa sayısı | "Bahçede 8, salonda 12" yazısını masaya çevirir | Sayı girme |
| 5. Ödeme | Nakit, kart, yemek kartı, veresiye | Yok | Seçim |
| 6. Ekip | Kişi, görev, kasa PIN'i | Görev için hazır yetki önerir | Tek tek ekleme; atlanabilir |
| 7. Kasa ve yazıcı | Eşleme kodu, yazıcı, deneme fişi | Yazıcı bulunamazsa adım adım yardım | Adres yazma; atlanabilir |
| 8. Deneme satışı | Bir sipariş ve nakit ödeme | Yok | Kontrol listesi ve bitiş |

## Kurallar

1. **Her cevap kendi adımında kaydedilir.** Sayfa kapansa, başka cihaza geçilse aynı yerden sürer.
2. **Her adıma sonradan dönülür.** Bitmiş adım özetiyle durur, "Düzenle" ile açılır. Kurulum bittikten sonra da aynı sayfa Ayarlar'dan açılır.
3. **Düzeltmek veri silmez.** Satışta kullanılmış ürün ya da masa silinmez, arşive alınır. Değişiklikten önce neyin değişeceği yazılır.
4. **Geri al.** Menü yükleme ve toplu masa ekleme tek dokunuşla geri alınır. Arada satış olduysa yalnız kullanılmayanlar geri alınır, kalanlar adıyla yazılır.
5. **Yeniden çalıştırmak iki kez eklemez.** Aynı ürün ve masa ikinci kez açılmaz.
6. **Yanlışı erken yakalar.** Fiyatı 0 ya da alışılmadık ürün, aynı adlı ürün, KDV'si boş satır, açılış ve kapanış saatinin aynı olması o ekranda söylenir ve nasıl düzeleceği yazılır.
7. **Yapay zekâ yalnız önerir.** Hiçbir fiyat, KDV ya da yetki kullanıcı onaylamadan kaydedilmez. KDV'yi tahmin etmez. Ücreti varsa önce yazılır.
8. **Yapay zekâ olmadan da biter.** Kapalıysa, kredi yoksa ya da yanıt gelmezse aynı adımda elle yol açıktır.
9. **Yardım düğmesi.** Kullanıcı takıldığı soruyu yazar, yanıt bulunduğu adıma göre gelir. Olmayan özelliği anlatmaz.
10. **Deneme satışı gerçek ciroya karışmaz.** Kurulum bitince temizlenir.
11. Her dilde aynı akış; telefon, tablet ve bilgisayarda çalışır.

## Bugün hazır olan

- Hesap adımları ve kaldığı yer: `apps/api/src/onboarding` (GET, `business`, `team/complete`, `steps/:step/skip`, `dismiss`, `resume`)
- İşletmeyi yazıdan tanıma, menü çıkarma, kurulum yardımı: `apps/api/src/pos/onboarding/ai.controller.ts` (`business`, `extract`, `guide`)
- Menüyü onayla kaydetme: `apply.controller.ts` (`apply`)
- Eksik denetimi: `readiness.controller.ts` (`readiness`)
- Hizmet seçimi: `ekran/kurulum-hizmetleri` dalı, birleşmedi

## İş bölümü

**Sunucu:** tek kurulum kaydı (adım, cevap, sürüm); türe göre hazır ayar; toplu masa ekleme ve geri alma; örnek menü ekleme ve kaldırma; menü yüklemeyi geri alma; deneme satışını ayırma ve temizleme. Yanıt sözleşmesi yazılınca bu dosyaya eklenir.

**Ekran:** sihirbaz sayfası, adım özetleri ve düzenleme. Eski iki pencere (hesap ve menü asistanı) bu sayfaya taşınır; iki ayrı sihirbaz kalmaz.

**Windows:** tek dosyalık kurulum, eşleme kodu, yazıcıyı kendisi bulma, deneme fişi. Arka plan programıyla birlikte yapılır.

## Bitti sayılması için

- Sıfırdan bir hesap yalnız bu sayfayla deneme satışına ulaşır; hem yapay zekâ açıkken hem kapalıyken denenir.
- Her adım sonradan düzeltilir, tekrar çalıştırınca çift kayıt oluşmaz; testi vardır.
- En az bir gerçek kullanıcıyla süre tutulur.
