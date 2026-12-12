# 17. aşama: ödeme e-postaları ve e-Arşiv hazırlığı

Abonelikle ilgili e-postalar artık kendiliğinden gidiyor ve her başarılı
ödeme için bir fatura kaydı açılıyor. Fatura kesimi için kod hazır ve
testli (sahte entegratörle); gerçek kesim için Onur'un ve mali müşavirin
bir e-Arşiv/e-Fatura entegratörü seçmesi gerekiyor
(bkz. [e-arsiv-entegrator.md](e-arsiv-entegrator.md)). O zamana kadar
`INVOICE_DRIVER=log`: kayıt açılır, günlüğe "Fatura elle kesilmeli" yazılır.

## Abonelik e-postaları

| E-posta | Ne zaman | Zil bildirimi |
| --- | --- | --- |
| Ödemeniz alındı (makbuz) | Abonelik başlangıcı, yenileme, şube artırma başarılı olunca. Fatura önce denenir; kesildiyse numarası e-postada yazar, kesilmediyse "faturanız hazırlanıyor" der. Test sağlayıcısında konu "[TEST]" ile başlar. | Yok |
| Abonelik ödemesi alınamadı | Yenileme ilk kez başarısız olunca, bir kez. 12 saatte bir yapılan tekrar denemeler e-posta göndermez. Ek sürenin bittiği tarih ve abonelik sayfası bağlantısı (kartı değiştir / tekrar dene) yazar. | Var |
| Deneme süreniz bitiyor | Denemenin bitmesine 3 gün kala, bir kez. | Var |
| Hesabınız salt okunur oldu | Deneme ya da abonelik süresi bitince (neden yazılır: deneme bitti, iptal edildi, ödeme alınamadı). Bitişten 3 günden eskiyse gönderilmez, eski hesaplara toplu e-posta gitmesin. | Var |
| Kayıtlı kartınızın süresi doluyor | Kartın son kullanma tarihine 30 gün kala, bir kez. İptal edilmiş abonelikte gitmez. | Var |

- **Alıcılar:** hesap sahiplerinin doğrulanmış e-postaları ve fatura
  bilgisindeki e-posta (aynı adres bir kez). Doğrulanmamış adrese gitmez.
- **İşlem e-postası:** bildirim ayarlarından kapatılamaz. Zil bildirimleri
  ayrıca düşer; e-posta kanalı açık olan sahibe ikinci e-posta gitmez.
- **Sessiz saatler:** zamanlanmış e-postalar (deneme, kart, salt okunur,
  zamanlayıcının yenilemesi) sahibin sessiz saatleri bitince gider. Kişinin
  o an yaptığı işlemin makbuzu (abone ol, şube artır, "Şimdi tekrar dene")
  hemen gider.
- **Bir kez gönderim:** her e-posta önce `billing_notices` tablosuna
  hesap + tür + tekil anahtarla yazılır; zamanlayıcı her çalıştığında,
  ya da iki sunucu aynı anda çalışsa da ikinci kez gitmez.
- **Gönderilemezse:** 30 dakika sonra tekrar denenir, 5 denemede vazgeçilir
  ve günlüğe hata yazılır.
- **Kart süresi:** iyzico kayıtlı kartın son kullanma tarihini bildirmiyor.
  Bu uyarı ancak tarihi bildiren bir sağlayıcıda (şimdilik test sağlayıcısı)
  çalışır; iyzico'da sessiz kalır. Abonelik sayfası tarih varsa kartın yanında
  gösterir.

## e-Arşiv / e-Fatura hazırlığı

| Parça | Ne yapıyor |
| --- | --- |
| Fatura kaydı (`invoices`) | Her başarılı ödeme (kart doğrulama hariç) için bir kayıt; ödeme başına tekil. Alıcı bilgisi kayda o anki haliyle yazılır: fatura bilgisi sonradan değişse de tekrar deneme aynı bilgiyle keser. Her kayda bir ETTN (UUID) verilir; tekrar denemede aynı ETTN gider, entegratör aynı faturayı ikinci kez kesmez. |
| Belge türü | Kesimden hemen önce alıcının vergi numarası entegratöre sorulur: GİB'de e-Fatura kullanıcısıysa **e-Fatura** (TEMELFATURA), değilse **e-Arşiv** (EARSIVFATURA). e-Arşivde internet satışı bilgileri (web adresi, ödeme şekli "kredi/banka kartı", ödeme aracısı iyzico, ödeme tarihi) doldurulur. |
| Taslak kontrolleri | Kurumsalda 10 haneli VKN ve vergi dairesi, bireyselde 11 haneli TCKN; bireyselde ad ve soyad ayrılır; ilçe boşsa "Merkez". Net + KDV = ödenen, KDV oranı fiyat ayarına uygun olmalı. Uymazsa kesilmez, "elle bakın" diye günlüğe yazılır (tekrar denenmez). |
| Tekrar deneme | Entegratör geçici hata verirse (ağ, bakım) 15 dk, 1 sa, 4 sa, 12 sa, sonra günde bir; en çok 8 deneme. Aynı anda iki sunucu aynı faturayı denemesin diye 10 dakikalık kilit alınır. |
| Arayüz | `apps/api/src/billing/invoice-provider.ts`: `checkTaxpayer` ve `issue`. Seçilen entegratör için bu iki işlev yazılacak; geri kalan her şey hazır. Sahte sağlayıcı (`fake`) testler içindir, üretimde açılmaz. |
| Abonelik sayfası | Ödemeler tablosunda "Fatura" sütunu: "e-Arşiv TST2026000000001" ya da "Hazırlanıyor". |
| KVKK dışa aktarma | Ödemelerle birlikte fatura numarası, ETTN, türü ve tarihi de çıkar. |
| Hesap silinince | Hesabın fatura kayıtları da silinir. Yasal saklama (VUK, 10 yıl) entegratörün arşivindedir; avukat ve mali müşavirle teyit edilmeli. |

## Ayarlar (`deploy/api.env.example`)

| Ayar | Anlamı |
| --- | --- |
| `INVOICE_DRIVER` | `log` (varsayılan: kayıt açılır, elle kesilir) ya da `fake` (yalnızca geliştirme). Entegratör seçilince onun adı eklenecek. |
| `INVOICE_SELLER_*` | Faturadaki satıcı: unvan, VKN, vergi dairesi, adres, ilçe, il, e-posta, web adresi (zorunlu); posta kodu, telefon, MERSİS, ticaret sicil (isteğe bağlı). Gerçek entegratör açıkken eksikse API başlamaz. Şirket kurulunca doldurulur. |
| `BILLING_JOBS_INTERVAL_MINUTES` | Abonelik e-postaları ve fatura tekrar denemeleri zamanlayıcısı. 0 kapalı; önerilen `15`. Yalnızca bir sunucuda açmak yeterli. |

E-postaların gerçekten gitmesi için 11. aşamadaki e-posta servisinin
(`MAIL_DRIVER`) açılmış olması gerekir.

## Onur'un yapacakları

1. **Entegratör seçimi:** mali müşavirle [karşılaştırmaya](e-arsiv-entegrator.md)
   bakıp bir entegratör seçmek, şirket kurulduktan sonra hesap açmak
   (e-Fatura/e-Arşiv başvurusu entegratör üzerinden yapılır) ve API
   bilgilerini almak. Seçim gelince bağlantı kodu yazılır.
2. **Satıcı bilgileri:** şirket kurulunca unvan, VKN, vergi dairesi, adres,
   MERSİS ve web adresi `INVOICE_SELLER_*` ayarlarına girilir.
3. **Mali müşavire sorulacaklar:** abonelik faturası ödeme gününde mi
   kesilmeli; e-Arşivde internet satışı bilgileri yeterli mi; fatura
   açıklaması ("Abonelik başlangıç: 2 şube, aylık") uygun mu; şube artırma
   farkı ayrı fatura mı olmalı.
4. **Avukat:** fatura kayıtlarının saklama süresi ve hesap silinince ne
   olacağı KVKK metnine yazılmalı.

## Test

- `src/billing/invoice.spec.ts`: taslak (e-Arşiv/e-Fatura, Türkiye saati,
  bireysel ad-soyad, hatalı veri), sahte entegratör (aynı ETTN tek fatura),
  ortam ayarları.
- `src/billing/notices.spec.ts`: hangi gün hangi e-postanın gerektiği ve
  e-posta metinleri.
- `test/billing-notices.e2e-spec.ts`: makbuz ve fatura numarası, e-Fatura
  yolu, entegratör hatasında tekrar deneme, ödeme alınamadı e-postasının
  bir kez gitmesi, deneme bitiyor / salt okunur, doğrulanmamış adres,
  sessiz saatler, kart süresi, gönderilemeyen e-postanın tekrar denenmesi.
