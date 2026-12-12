# 15. aşama: tanıtım ve satış sayfaları

Oturumu olmayan ziyaretçi artık kök adreste ürünü anlatan bir tanıtım sayfası
görür; oradan fiyatlara ve 14 günlük ücretsiz denemeye (kayda) geçer. Oturum
açmış kullanıcı kök adreste eskisi gibi kendi ana ekranına (panel ya da
personel görünümü) gider.

## Sayfalar

| Adres | Ne var |
| --- | --- |
| `/` (oturumsuz) | Giriş bölümü, 8 özellik, kimler için, üç adımda başlangıç, fiyat özeti, sıkça sorulanlar, kayıt çağrısı |
| `/fiyatlar` | Aylık/yıllık seçimi, kademe kartları (yıllıkta şube başı aylık eşdeğer), şube sayısına göre KDV dahil hesaplayıcı, her abonelikte olanlar, sıkça sorulanlar |
| `/kayit?sube=3&donem=yillik` | Fiyat sayfasındaki seçimi gösterir; kayıttan sonra saklanır ve abonelik ekranı (`/panel/abonelik`) ilk açılışta bu şube sayısı ve dönemle gelir. Ödeme alınınca seçim silinir. |

Üst menüde Özellikler, Kimler için, Fiyatlar, Sorular, Giriş yap ve
"Ücretsiz deneyin" var; telefonda menü sağdan açılır. Alt bilgide Kullanım
Koşulları ve KVKK Aydınlatma Metni (4. aşamadaki taslaklar) bağlantıları var.
Giriş ve kayıt ekranlarında logoya basınca tanıtım sayfasına dönülür.

## Tek yerden değişenler

- **Ürün adı (yer tutucu):** `apps/web/src/config.ts` içindeki `BRAND`
  ("İşletme Kontrol"), kod değiştirmeden derlemede `VITE_BRAND` ile. Ad
  kesinleşince `apps/web/index.html` (başlık, paylaşım etiketleri, noscript
  metni) ve `apps/web/public/manifest.webmanifest` de güncellenmeli.
- **Fiyatlar:** sayfada hiçbir tutar elle yazılmadı. Kademeler, deneme süresi,
  denemedeki şube sınırı, KDV oranı ve yıllıkta bedava ay sayısı herkese açık
  `GET /billing/plans`, hesaplayıcının tutarları `GET /billing/quote` ucundan
  gelir; ikisi de sunucudaki `BILLING_PRICING_JSON` ayarını okur (4. aşama).
  API yanıt vermezse sayfa açılır ama sayı göstermez.
- **Metinler:** özellikler, kimler için, adımlar ve sıkça sorulanlar
  `apps/web/src/pages/site/content.ts` içinde. Yalnızca ürünün bugün
  yaptıkları yazıldı: müşteri logosu, kullanıcı yorumu ya da uydurma sayı yok.

## Arama motorları

- Her herkese açık sayfa başlığı, açıklamayı, `og:` paylaşım etiketlerini ve
  kanonik adresi kendisi ayarlar (`apps/web/src/lib/pageMeta.ts`).
- `index.html` içinde varsayılan açıklama, paylaşım etiketleri ve JavaScript
  kapalıysa görünen kısa bir tanıtım (noscript) var.
- Üretimde `robots.txt` ve `sitemap.xml` Caddy tarafından site adresiyle
  (`SITE_ADDRESS`) üretilir (`deploy/Caddyfile`). Panel, personel ekranları ve
  API taranmaz; site haritasında `/`, `/fiyatlar`, `/kayit` ve iki yasal metin
  var. Geliştirmede `apps/web/public/robots.txt` kullanılır.
- Kurulum denemesi (`deploy/smoke-test.sh`) artık fiyat sayfasının,
  `robots.txt`'nin, site haritasının ve `/api/billing/plans` ucunun yanıt
  verdiğini de kontrol ediyor.
- Tanıtım sayfası tek sayfalık uygulamanın içinde. Google sayfayı çalıştırarak
  okur; diğer arama motorları ve paylaşım önizlemeleri için sayfaların derleme
  sırasında düz HTML'e çevrilmesi (prerender) ileride eklenebilir.

## Hız

Panel ve personel ekranları artık ayrı dosyalarda ve gerektiğinde yükleniyor.
Tanıtım sayfası ve giriş için indirilen uygulama kodu 152 KB'tan 92 KB'a
(gzip) indi; kütüphane dosyası (155 KB) aynı.

## Kalanlar (sahibin kararı)

- Ürün adı, logo ve alan adı.
- Kesin fiyatlar (`BILLING_PRICING_JSON` ile, kod değişmeden).
- Avukat incelemesi: kullanım koşulları, KVKK metni, mesafeli satış sözleşmesi;
  şirket unvanı ve iletişim bilgileri alt bilgiye eklenmeli.
- İstenirse: ekran görüntüleri ya da kısa tanıtım videosu, iletişim/demo
  talep formu (e-posta servisi seçilince), ayrı alan adında tanıtım sitesi.
