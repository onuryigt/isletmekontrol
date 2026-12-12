# 16. aşama: iyzico ödeme hazırlığı

Abonelik ödemeleri artık iyzico ile alınabilir. Kod hazır ve testli; gerçek
ödeme için Onur'un iyzico üye işyeri hesabı ve anahtarları gerekiyor (aşağıda
"Onur'un yapacakları"). Anahtarlar girilene kadar hiçbir şey değişmez:
geliştirmede test sağlayıcısı (`fake`), sunucuda ödeme kapalı (`none`) kalır.

## Nasıl çalışıyor

| Durum | Ne olur |
| --- | --- |
| İlk abonelik | Sahip "Abone ol"a basar, iyzico'nun kendi ödeme sayfasına gider (Checkout Form). Kart bilgisi bize hiç gelmez. iyzico sonucu tarayıcıyla `/api/billing/return/iyzico` adresine `token` olarak gönderir; sonucu bu token ile iyzico'ya imzalı istekle sorarız, sonra sahip `/panel/abonelik?odeme=basarili` sayfasına döner. |
| Kart saklama | Ödeme sayfasında kart kaydedilirse iyzico `cardUserKey` ve `cardToken` verir; bunlar `iyz:<cardUserKey>:<cardToken>` olarak saklanır (kart numarası değil). |
| Yenileme ve şube artırma | Kayıtlı karttan 3D'siz çekim (`/payment/auth`). Yanıt gelmezse (zaman aşımı) çekim yapılmış olabilir: aynı ödemenin sonucu bizim anahtarımızla (`/payment/detail`) sorulur, iki kez çekilmez. |
| Ödeme alınamazsa | Abonelik "Ödeme alınamadı" olur, 12 saatte bir tekrar denenir, ek süre (3 gün) bitince hesap salt okunur olur (4. aşama). Sahip panelde **Şimdi tekrar dene** (dakikada en çok bir) ya da **Kartı değiştir** diyebilir. |
| Kart değiştirme | Ödeme sayfasında yeni kart girilir; doğrulama için 1 TL çekilir ve aynı gün iade edilir (`/payment/cancel`). Bekleyen yenileme varsa yeni karttan hemen denenir. Kart doğrulama ödemesi listede "Kart doğrulama (iade edildi)" görünür, faturası kesilmez. İade yapılamazsa günlüğe "elle iade edin" hatası yazılır. |
| Bildirim (webhook) | `POST /api/billing/webhooks/iyzico`. `X-IYZ-SIGNATURE-V3` başlığı geldiyse doğrulanır, yanlışsa reddedilir. Bildirime güvenilmez, sonuç yine iyzico'ya sorulur. Tarayıcı dönüşü kaçarsa (sekme kapandı) aboneliği bildirim açar. Aynı sonuç iki kez işlenmez. |
| Tutar kontrolü | iyzico'nun bildirdiği tutar bizim beklediğimizden farklıysa abonelik açılmaz, ödeme "destekle iletişime geçin" ile başarısız sayılır ve günlüğe hata yazılır. |
| Hesap silinince | 30 günlük bekleme sonunda hesap silinirken iyzico'daki kayıtlı kart da silinir. |
| Fatura kancası | Her başarılı abonelik, yenileme ve şube artırma ödemesinde fatura kancası çalışır. Şimdilik yalnızca günlüğe "Fatura kesilmeli: ödeme ..." yazar (`INVOICE_DRIVER=log`). e-Arşiv/e-Fatura entegratörü seçilince bu kancaya bağlanacak (`apps/api/src/billing/invoice-issuer.ts`). |

Taksit kapalı (tek çekim), para birimi TL, sepet ürünü "Yazılım aboneliği"
(sanal ürün). iyzico'nun "abonelik ürünü" yerine kart saklama seçildi:
şube başı fiyat ve şube artırmada kalan gün farkı (kıstelyevm) abonelik
ürünüyle yapılamıyor, ayrıca iyzico ikisinin birlikte kullanılmasına izin
vermiyor.

## Ayarlar (`deploy/api.env.example`)

| Ayar | Anlamı |
| --- | --- |
| `PAYMENT_DRIVER=iyzico` | iyzico'yu açar. Boşsa ve iki anahtar da varsa iyzico seçilir. |
| `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` | iyzico panelinden alınan anahtarlar. Depoya yazılmaz, yalnızca sunucudaki `.env` dosyasına. |
| `IYZICO_ENV` | `sandbox` (varsayılan, test) ya da `production` (gerçek para). |
| `IYZICO_ALLOW_SANDBOX=1` | Üretim sunucusunda test ortamını açmaya izin verir (yalnızca deneme sunucusu için). Yoksa üretimde `sandbox` ile API başlamaz: test ödemesi gerçek abonelik açmasın diye. |
| `IYZICO_CARD_CHECK_KURUS` | Kart değiştirirken çekilip iade edilen tutar, kuruş (100–1000, varsayılan 100 = 1 TL). |
| `IYZICO_SERVER_IP` | Zamanlanmış yenilemede alıcı IP'si yerine gönderilen adres (sunucunun IP'si). |
| `IYZICO_TIMEOUT_MS` | iyzico isteği zaman aşımı (varsayılan 30000). |
| `API_PUBLIC_URL` | iyzico'nun sonucu gönderdiği API adresi. Varsayılan `APP_URL` + `/api`. |
| `INVOICE_DRIVER` | Fatura kancası; şimdilik yalnızca `log`. |
| `BILLING_RENEWAL_INTERVAL_MINUTES` | Gerçek ödeme açılınca `60` yapılır (şu an 0, kapalı). |

## Onur'un yapacakları

1. **iyzico üye işyeri başvurusu** (şirket kurulunca, şirket adına):
   genellikle vergi levhası, imza sirküleri, ticaret sicil gazetesi, kimlik,
   şirket banka hesabı (IBAN) ve sitede mesafeli satış sözleşmesi, iade
   koşulları, gizlilik/KVKK metinleri ile iletişim bilgileri istenir. Kesin
   liste iyzico'nun başvuru ekranındadır.
2. **Test (sandbox) hesabı** açıp test anahtarlarını almak: önce deneme
   sunucusunda `IYZICO_ENV=sandbox` ile baştan sona denenir.
3. iyzico'dan şu özellikleri istemek (hesap temsilcisi ya da destek):
   - **Kart Saklama** (ödeme formunda kart kaydetme),
   - **Kayıtlı karttan 3D'siz çekim** (yenileme ve şube artırma için),
   - **Webhook imzası (X-IYZ-SIGNATURE-V3)**.
4. iyzico panelinde **bildirim adresini** girmek:
   `https://<alan-adı>/api/billing/webhooks/iyzico`.
5. Canlı anahtarları sunucudaki `.env` dosyasına yazmak, `PAYMENT_DRIVER=iyzico`,
   `IYZICO_ENV=production`, `BILLING_RENEWAL_INTERVAL_MINUTES=60`.
6. Avukat: mesafeli satış sözleşmesi ve KVKK metninde ödeme kuruluşu olarak
   iyzico'nun adı ve kart saklama bilgisi.

## Test

- `apps/api/src/billing/iyzico.spec.ts`: iyzico yanıtları sahte `fetch` ile
  taklit edilir; istek imzası (IYZWSv2), tutar biçimi, yanıt ve webhook
  imzaları, ödeme sayfası, sonucu sorma, 3D bekleme, dolandırıcılık
  incelemesi, kayıtlı karttan çekim, zaman aşımında sonucu sorma, iade ve
  kart silme. Beklentiler iyzico belgeleri ve resmi Node.js kütüphanesinin
  (iyzipay) hesaplarıyla karşılaştırıldı. Gerçek iyzico'ya bağlanılmadı
  (test hesabı yok).
- `apps/api/test/billing.e2e-spec.ts`: dönüş adresi, kart değiştirme ve iade,
  elle tekrar deneme, yeni kartla bekleyen yenileme, fatura kancası.
- `apps/web/src/pages/panel/billing.test.tsx`: dönüş mesajları, kart
  değiştirme yönlendirmesi, "Şimdi tekrar dene".

Gerçek bir test hesabıyla ilk denemede bakılacaklar: ödeme sayfasında "kartımı
kaydet" seçeneğinin görünmesi, dönüşte kartın kaydedilmesi, 1 TL'lik kart
doğrulamanın iadesi ve webhook imzası.
