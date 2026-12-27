# 52. aşama: yerel kasa ajanı, bağlantı günlüğü, veri API'si

Kasası satışları kendisi gönderemeyen işletmeler için kasa bilgisayarında
çalışan küçük bir program (yerel kasa ajanı) eklendi. Her gönderim, çekme ve
ajan sinyali artık bir olay olarak kaydedilir; kaynak kartı son 24 saatin kabul
ve ret sayısını, "gecikti" eşiğine ek olarak "koptu" eşiğini gösterir; kaynak
duraklatılabilir, gönderim kuru denemeyle (yazmadan) sınanabilir ve her hata
kodunun panelde bir arıza kılavuzu vardır. Hesap sahibi, kendi yazılımlarının
verilere erişmesi için veri API'si anahtarları oluşturur; her anahtarın günlük
kullanımı, reddedilen istekleri ve dışarıdan yapılan her yazma kaydı
`/panel/ayarlar/api` sayfasında görünür.

## Yapılanlar

| Kod | Ne | Durum |
| --- | --- | --- |
| B1 | Yerel kasa ajanı (`apps/kasa-ajani`, `docs/kasa-ajani.md`) | var |
| B2 | Olay günlüğü, günlük kabul/ret sayacı, "koptu" eşiği, duraklatma, kuru deneme | var |
| R16 | Hata koduna göre arıza kılavuzu (panelde "Ne yapmalı?") | var |
| B3 | Veri API'si: hesap düzeyinde anahtar ve `/v1` okuma uçları | var |
| N12 | Kullanım (günlük sayaç, istek kaydı, ret nedenleri) ve yazma kayıtları | var |

Site şeması satırları: 294 (API anahtarları), 295 (API kullanım), 296 (API
yazma kayıtları) bu aşamayla karşılanır. "Yenilikler" sekmesi 51. aşamanın
sürüm notlarına bağlıdır; aşağıdaki "Kararlar" bölümüne bakın.

## Yerel kasa ajanı (B1)

- Bağımlılıksız Node 20 programı (ESM, `node --test` ile 11 test). Ayrıntı:
  `docs/kasa-ajani.md` ve `apps/kasa-ajani/README.md`.
- Panelde **Kasa bağlantı merkezi > Yerel ajan**: "Ajan kur" şubeyi, okuma
  yöntemini (klasör ya da deneme), klasör yolunu, dosya biçimini (JSON ya da
  CSV) ve CSV için sütun eşlemesinin alınacağı dosya kaynağını sorar;
  `kasa-ajani.json` yapılandırmasını üretir. İçindeki kasa anahtarı yalnızca o
  anda indirilebilir. "Programı indir" anahtar içermeyen `kasa-ajani.zip`
  paketini verir.
- Ajanlar listesi: ad, bilgisayar, sürüm, şube, kaynak, durum (çalışıyor,
  gecikti, koptu, henüz bağlanmadı), son sinyal, kuyruktaki dosya, son hata.
  Kaldırma onay ister.
- Ajan sinyali 30 dakikadır gelmiyorsa (kaynak duraklatılmamış, anahtar iptal
  edilmemişse) yöneticilere bir kez "koptu" bildirimi gider; sinyal gelince
  sıfırlanır. Bildirim satış gecikmesi uyarısıyla aynı kategoridedir.

## Bağlantı günlüğü (B2, R16)

- `sales_source_events`: her kasa gönderimi (satış, fiyat değişikliği, gün
  sonu, dosya satırları), çekme, ajan sinyali ve veri API'si yazması için tür,
  sonuç (kabul, ret, deneme), kayıt / yeni / güncellenen sayısı, hata kodu ve
  kısa ileti, HTTP durumu, süre, anahtar öneki ve ajan. Gönderilen verinin
  kendisi saklanmaz.
- Kaynak kartı: son 24 saat "14 kabul, 2 ret, 1 deneme", son ret kodu, ajan
  özeti; ayarlarda **"Koptu" say** eşiği (gecikme uyarısından uzun olmalı).
- **Duraklatma**: kasa bağlantısı (API) ve çekme (PULL) kaynakları
  duraklatılır, isteğe bağlı neden yazılır. Duraklatılmış kaynağa gelen
  gönderim `423 SOURCE_PAUSED` ile reddedilir ve günlüğe yazılır; ajan veriyi
  kuyrukta bekletir. Çekme kaynağında çekme durur (eski `paused` ayarı aynı
  alana bağlandı). Dosya kaynağı duraklatılmaz.
- **Kuru deneme**: bütün gönderim uçlarına `?dryRun=1` eklenince istek
  doğrulanır, sonucu döner, hiçbir şey yazılmaz; günlüğe "Deneme" yazılır.
- **Olay günlüğü** sekmesi: kaynak, sonuç, tür ve tarih süzgeçleri (adres
  çubuğunda tutulur), toplamlar, en sık ret nedenleri (tıklayınca süzer),
  satır satır olaylar ve her ret satırında "Ne yapmalı?". Kılavuzun tamamı
  aynı sekmeden açılır. Satış kaynakları sayfasındaki kartta da sayaç ve
  retlere bağlantı vardır.

## Veri API'si (B3)

- Anahtar `ika_` ile başlar (kasa anahtarları `ikp_`). Yalnızca özeti
  saklanır; oluşturulunca bir kez gösterilir.
- Anahtarın adı, notu, yetkisi (okuma ya da okuma ve yazma), şube kapsamı
  (bütün şubeler ya da seçilenler), son kullanma tarihi, son kullanım, iptal ve
  arşivi vardır. Yetki, şube ve son kullanma sonradan değişmez.
- Uçlar (`Authorization: Bearer ika_…`):

| Uç | Ne döner | Gereken modül |
| --- | --- | --- |
| `GET /v1/me` | anahtarın adı, yetkisi, şubeleri | - |
| `GET /v1/branches` | işletmeler ve şubeler | - |
| `GET /v1/staff` | personel: ad, rol, şube, durum (e-posta, telefon, kimlik yok) | - |
| `GET /v1/shifts?from=&to=` | vardiyalar | - |
| `GET /v1/attendance?from=&to=` | giriş-çıkış (konum yok) | - |
| `GET /v1/sales/summary?from=&to=` | şube ve gün bazında ciro | Satış ve kasa |
| `GET /v1/sales/receipts?from=&to=` | fişler | Satış ve kasa |
| `GET /v1/stock/levels` | depo stok bakiyeleri | Stok |
| `POST /v1/sales?branchId=&dryRun=1` | satış yazma (kasa bağlantısı biçimi) | Satış ve kasa, okuma ve yazma anahtarı |

Veri grubu (satış, personel, stok) ayrı verilen anahtar, geçiş süreli yenileme ve dış
sisteme olay bildirimi: `docs/sozlesme/dis-olay-bildirimi.md`. Dış programdan müşteri, paket
siparişi ve adisyon (`/v1/customers`, `/v1/orders`, `/v1/tickets`): `docs/sozlesme/dis-siparis.md`.
Kasa personeli yazma (`/v1/staff`), kasa ve adisyon hareketi okuma (`/v1/cash-movements`,
`/v1/ticket-events`): `docs/sozlesme/dis-personel.md`.

- Sayfalama `limit` (en çok 200) ve `cursor`; tarih aralığı `from`/`to`
  (YYYY-AA-GG) en çok 93 gün.
- `from` ve `to` şubenin kendi günüdür: vardiya ve giriş-çıkış şubenin saat
  dilimine, fiş ve özet satışın iş gününe (`businessDate`) göre süzülür.
- Özetin birimi satışın saklanan para birimidir. Her satırda `currency`
  vardır; kapsamda tek birim varsa üstteki `currency` odur, birden çoksa
  `null` olur ve `currencies` birimleri sayar. Aynı şube ve günde iki birim
  varsa iki satır döner; satırlar birimi ayrılmadan toplanmamalıdır.
- Ret kodları: `KEY_INVALID`, `KEY_REVOKED`, `KEY_EXPIRED`,
  `ACCOUNT_SUSPENDED`, `ACCOUNT_READ_ONLY` (yazma), `MODULE_DISABLED`,
  `RATE_LIMIT` (`Retry-After` başlığıyla), `SCOPE`, `BRANCH_SCOPE`,
  `BAD_RANGE`. Her biri Türkçe iletiyle döner.

## Kullanım ve yazma kayıtları (N12)

- **Kullanım**: son 7 ya da 30 günün günlük istek grafiği, toplam istek, ret
  ve yazma, ret nedenleri; **İstek kaydı** tablosu (zaman, anahtar, yöntem ve
  yol, sonuç, süre) "Sonuç" süzgeciyle (başarılı, reddedilen) ve "Daha fazla
  göster" ile.
- **Yazma kayıtları**: kasa anahtarlarının ve veri API'si anahtarlarının
  yazdığı her kayıt: Zaman, Araç, Kayıt, Bağlantı, Onaylayan (anahtarı
  oluşturan), Hedef (şube ve kaynak). Tarih, Onaylayan ve Araç süzgeçleri.
- Dışarıdan yapılan yazmalar işlem geçmişine `api.write` olarak düşer.

## Yetkiler ve modül

| Yetki | Ne yapar | Şablonda |
| --- | --- | --- |
| `API_MANAGE` (yeni, grup "Bağlantılar", hesap kapsamı) | Veri API'si anahtarlarını oluşturur, düzenler, iptal eder, arşivler; kullanım ve yazma kayıtlarını görür | yalnızca hesap sahibi |
| `POS_HUB_MANAGE` | Yerel ajan kurar ve kaldırır, olay günlüğünü görür, kaynağı duraklatır ve açar | değişmedi |
| `SALES_MANAGE` | Satış kaynakları sayfasında sayaçları görür | değişmedi |

Yeni modül **Veri API'si ve dış bağlantılar** (`API_ACCESS`): varsayılan
kapalı, denemede açılabilir, abonelikte satın alınmadıysa kilitli, şube başına
aylık ₺190 (yer tutucu; `docs/ucretli-moduller.md`). Kapalıyken `/v1`
istekleri `403 MODULE_DISABLED` döner, API sayfası menüde kilitli görünür.
Yerel ajan, olay günlüğü ve duraklatma Kasa bağlantı merkezi (`POS_HUB`)
modülünün parçasıdır.

## Panel uçları

| Uç | Yetki |
| --- | --- |
| `GET /pos-hub/events?sourceId&branchId&kind&outcome&errorCode&from&to&cursor&limit` | POS_HUB_MANAGE |
| `GET /pos-hub/error-guide` | POS_HUB_MANAGE |
| `POST /pos-hub/sources/:id/pause` `{reason?}`, `POST /pos-hub/sources/:id/resume` | POS_HUB_MANAGE |
| `GET /pos-hub/agents?sourceId`, `DELETE /pos-hub/agents/:id` | POS_HUB_MANAGE |
| `POST /pos-hub/agents/setup`, `GET /pos-hub/agents/package` | POS_HUB_MANAGE |
| `PATCH /pos-hub/sources/:id` `{downAfterMinutes}` | POS_HUB_MANAGE |
| `GET/POST /api-access/keys`, `PATCH /api-access/keys/:id`, `POST /api-access/keys/:id/revoke`, `POST /api-access/keys/:id/restore`, `POST /api-access/keys/archive-revoked` | API_MANAGE |
| `GET /api-access/usage?days&keyId`, `GET /api-access/requests?keyId&result&reason&cursor`, `GET /api-access/writes?keyId&approvedById&kind&branchId&from&to&cursor` | API_MANAGE |
| `POST /integrations/sales/heartbeat`, `POST /integrations/sales/rows` (kasa anahtarı) | - |

Göç: `20270127000100_api_access_agent` (tablolar `sales_source_events`,
`pos_agents`, `api_keys`, `api_usage_daily`, `api_request_logs`; hepsi
`account_id`, ENABLE + FORCE RLS ve `tenant_isolation`; `sales_sources`
alanları `paused_at`, `pause_reason`, `down_after_minutes`,
`down_notified_at`; anahtar çözümleme ve kayıt budama işlevleri).

## Kararlar ve varsayımlar

- Duraklatma tek alanda tutulur (`sales_sources.paused_at`); çekme kaynağının
  eski "durdur" ayarı aynı alanı yazar.
- Ret olayları ayrı bir işlemde yazılır; ret, isteğin geri alınan işleminden
  etkilenmez. Tanınmayan anahtarla gelen istek hiçbir hesaba ait olmadığından
  kaydedilmez (`KEY_INVALID`).
- Ajan sinyalleri her dakika değil; ilk sinyal, durum değişikliği, sessizlik
  sonrası ve 15 dakikada bir olay olarak yazılır. Ajanın son durumu her
  sinyalde güncellenir.
- Kasa anahtarlarıyla gelen her gönderim olay günlüğüne yazılır; işlem
  geçmişine `api.write` anahtar başına en çok saatte bir düşer (kasa dakikada
  bir gönderebilir). Veri API'si yazmaları her istekte işlem geçmişine düşer.
- Ajan durumu: son sinyal 5 dakikadan yeniyse çalışıyor, 30 dakikadan yeniyse
  gecikti, daha eskiyse koptu.
- "Yerel kasa ajanı" kaynağı açılırken gecikme eşiği 60 dakika, "koptu"
  eşiği 240 dakika varsayılır. "Koptu" eşiği gecikme eşiğinden uzun olmalı,
  şubenin kapalı saatleri sayılmaz, duraklatılmış kaynakta işlemez, bir kez
  bildirir ve veri gelince sıfırlanır.
- CSV okuyan ajan, sütun eşlemesini aynı işletmenin bir dosya kaynağından
  kopyalar; satırlar sunucuda bu eşlemeyle okunur (ajan eşleme bilmez). JSON
  okuyan ajan kasa bağlantısı biçimini gönderir.
- Yapılandırma (anahtar içerir, bir kez) ve program paketi (anahtar içermez)
  ayrı indirilir. Ajan tek dosyalık program olarak paketlenmez, Node 20
  gerekir; Windows'ta oturum açılışında başlayan zamanlanmış görev kurulur.
- Deneme adaptörü (`ornek`) varsayılan olarak kuru deneme gönderir; satış
  kaydı oluşmaz.
- Markaya özel veritabanı adaptörü yazılmadı; eklenme yolu
  `docs/kasa-ajani.md`'de.
- Veri API'si yazması (`POST /v1/sales`) işletmenin "Veri API'si" adlı
  kendiliğinden açılan kasa bağlantısı kaynağına yazar; şube anahtarın
  kapsamında olmalıdır.
- İstek sınırı anahtar başına dakikada 120 istek (`API_RATE_LIMIT_PER_MIN`,
  0 sınırsız). Aşılınca `429 RATE_LIMIT` ve `Retry-After`.
- İstek kaydında yalnızca yöntem, sorgusuz yol, durum, süre ve ret kodu
  tutulur; gövde ve sorgu değerleri tutulmaz. Günlük sayaçlar (İstanbul günü)
  süresiz, satırlar ve olay günlüğü 90 gün tutulur; budama
  `API_LOG_PRUNE_HOURS` saatte bir çalışır (0 kapalı; yayında 24).
- `/v1/staff` e-posta, telefon ve kimlik bilgisi vermez; `/v1/attendance`
  konum vermez.
- Salt okunur hesap (deneme ya da abonelik bitti) API'den okuyabilir, yazamaz
  (`ACCOUNT_READ_ONLY`); askıdaki hesap hiç istek alamaz.
- "İptal edilenleri arşivle" iptal edilmiş ve süresi dolmuş anahtarları
  kapsar; arşivden geri alınan anahtar iptal edilmiş olarak kalır.
- Ajan "koptu" bildirimi kaynağa bağlanır (bildirim kaydı türü
  `SALES_SOURCE`); tıklayınca Yerel ajan sekmesi açılır.
- API sayfasındaki "Yenilikler" sekmesi ve API değişikliği e-postası 51.
  aşamanın sürüm notlarına bağlıdır; 51 henüz birleşmediği için bu aşamada
  eklenmedi. 51 birleşince sekme sürüm notlarının API kapsamına bağlanır,
  e-posta yalnızca API anahtarı olan hesaplara gider.
- Modül kategorisi (57. aşama) önce birleştiği için `API_ACCESS`
  "Bağlantılar ve yapay zekâ" (`connections`) kategorisine kondu.

## Testler

- API e2e: `test/pos-agent.e2e-spec.ts` (16), `test/api-access.e2e-spec.ts`
  (19): ikinci hesabın anahtarları, olayları, ajanları ve kayıtları
  göremediği ve değiştiremediği; modül kapalıyken `MODULE_DISABLED`; iptal,
  süre, kapsam, şube kapsamı, salt okunur hesap, istek sınırı; duraklatma
  (423), kuru deneme; ajan kurulumu, sinyal, satır gönderimi, paket.
  `rls-coverage`, `privacy` (dışa aktarmada anahtar özeti yok), `modules`,
  `paid-modules` güncellendi.
- API birim: `src/pos-hub/agent.spec.ts`, `src/api-access/api-access.spec.ts`.
- Ajan: `apps/kasa-ajani/test/agent.test.js` (11).
- Web: `src/pages/panel/apiAccess.test.tsx` (7),
  `src/pages/panel/posAgent.test.tsx` (6).
