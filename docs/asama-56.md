# 56. aşama: yapay zekâ asistanı, kredi, dış asistan bağlantısı ve vardiya önerisi

Bu aşama iki iş getirir:

1. **Yapay zekâ** (`AI` modülü, varsayılan kapalı): panelin sağından açılan
   asistan, yapay zekâ ayarları, aylık kredi ve kullanım geçmişi, ChatGPT ya
   da Claude gibi dış asistanların salt okunur bağlantısı (MCP).
2. **Planlama** (çekirdek, modül değil): kişi ve rol düzeyinde planlama
   sınırları (çalışma şekli, haftalık hedef, haftalık/günlük en fazla süre,
   dinlenme, üst üste gün, çalışabildiği günler, istasyonlar, not) ve bunlara
   bakan kural tabanlı **Plan öner**, hazır vardiya şeridiyle tek dokunuşta
   atama, kişinin haftalık hedefi ve "bu hafta planı olmayan N kişi".

Vardiya önerisi yapay zekâ kullanmaz; aynı plan ve kurallarla her zaman aynı
öneriyi verir ve AI modülü kapalıyken de çalışır.

## Yapılanlar

### Asistan (satır 231)

- Üst çubukta asistan düğmesi (yalnızca `AI_USE` ve modül açıkken). Sağdan
  açılan çekmece: kredi rozeti (kalan kredi, düşükse uyarı, bitince kırmızı),
  yeni konuşma, geçmiş, kapat.
- Günün saatine göre selam ("Günaydın, Ayşe"), öne çıkan dört hazır soru ve
  "Daha fazla soru": arama ve kategori (Satış ve ürünler, Gelir ve gider,
  Personel, Operasyon). Yalnızca kişinin yetkisinin yettiği sorular görünür.
- 15 hazır soru (bugün kim geç kaldı, şu an kim çalışıyor, dünkü ciro, bu
  haftanın cirosu, onay bekleyenler, kritik stok, bu haftanın saatleri, onay
  bekleyen fazla mesai, bu haftanın izinleri, yarın kim çalışıyor, açık
  vardiyalar, kadro açıkları, geciken görevler, bu ayın giderleri, vadesi
  geçen faturalar). Yanıt metin, tablo ve **kaynak bağlantılarıyla** gelir
  (verinin geldiği panel sayfası); hazır sorular kredi harcamaz.
- Serbest yazılan soru, Türkçe karakterleri sadeleştirilmiş anahtar
  sözcüklerle hazır soruya eşlenir; eşleşmezse sağlayıcı varsa ona gider
  (kredili), yoksa asistan hazır soruları önerir.
- Model seçimi: "Otomatik" ve sağlayıcıya göre gruplanmış modeller (kredi
  çarpanı, "Önerilen" işareti). Sağlayıcı yoksa görünmez.
- Belge ekleme: .txt, .csv, .md, .json (en çok 100 KB, tarayıcıda okunur,
  sunucuya yalnızca metin gider).
- Geçmiş: başlıkta ve mesajlarda arama, en yeni/en eski sıralama, onaylı
  silme. Konuşmalar **yalnızca soran kişiye** görünür ve 90 gün saklanır.
- Aynı asistan Yapay zekâ sayfasının "Asistan" sekmesinde tam sayfa da açılır.

### AI Ayarları (satır 117)

- Sağlayıcı kartları (tanımlı değilse açıklama), model bilgi tablosu (sıra,
  sağlayıcı, hız, kredi çarpanı, açıklama), "Model sırasını yönet" penceresi
  (Otomatik, listenin başındakini kullanır).
- Özellik anahtarları: asistan, serbest soru, belge okuma, vardiya önerisi
  açıklaması, fatura okuma, dış asistan bağlantısı.
- Kişi başı aylık kredi sınırı ve uyarı eşiği (kalan yüzde).

### AI Kredisi (satır 291, 292)

- Bakiye: kalan kredi, aylık ücretsiz (kullanılan / verilen, çubuk), ek kredi.
- Kullanım geçmişi tablosu: Tarih, Hareket, Kullanan, Kredi (±), Kalan,
  Ayrıntı (özellik, model, not). Tarihe ve krediye göre sıralanır.
- Süzgeçler adreste (`?sekme=kredi&donem=…&hareket=…&ozellik=…&kisi=…`):
  hazır dönemler (bu ay, geçen ay, son 30/90 gün, tarih seç), hareket türü,
  özellik, kullanan kişi. Kişi adına tıklamak o kişiye süzer.
- Toplamlar (harcanan, yüklenen, düşen), kişiye ve özelliğe göre dağılım.
- CSV ve Excel indirme (süzgeçlerle aynı veri; `report.exported` denetim
  kaydı).
- Kredi azalınca ve bitince yapay zekâ yöneticilerine ayda bir bildirim;
  bildirim kredi sekmesini açar.

### Dış asistan bağlantısı / AI-MCP (satır 232, 293)

- `POST /mcp`: MCP'nin akışsız HTTP biçimi, elle yazıldı (SDK yok).
  `initialize`, `ping`, `tools/list`, `tools/call`; bildirimler `202`.
  Araçlar asistanın hazır sorularıyla aynıdır ve hepsi `readOnlyHint` taşır.
- Kimlik: `Authorization: Bearer ikm_…`. Anahtar yalnızca oluşturulduğu anda
  bir kez gösterilir; veritabanında özeti (SHA-256) ve ilk 10 karakteri durur.
  Geçerlilik en çok 90 gün (varsayılan 30), kişi başı en çok 10 etkin bağlantı.
  Veri grupları seçilebilir (boşsa hepsi). Asistan, anahtarı oluşturan kişinin
  **o anki** yetkisiyle okur; kişi hesaptan çıkarsa, modül ya da bağlantı
  ayarı kapanırsa, hesap askıya alınırsa bağlantı çalışmaz.
- Dakikada 60 çağrı sınırı (`AI_MCP_RATE_PER_MINUTE`), her çağrı kayıtlı.
- Ekran: ChatGPT ve Claude için adım adım kılavuz, üç uyarı kartı (yalnızca
  okur, sizin yetkinizle, anahtarı paylaşmayın), "Bağlı asistanlar" (durum,
  veri grupları, son kullanım, çağrı sayısı, kalan gün; iptal ve arşiv
  onaylı; arşiv anahtarı; "iptal ve süresi dolanları arşivle"; yönetici için
  hesaptaki herkesin bağlantıları), "Son erişimler" (son 30 çağrı), gelişmiş
  bölüm (sunucu adresi, Bearer başlığı, Claude Code tek satırı, Claude
  Desktop JSON'u, kopyala düğmeleri).

### Kişi düzeyi planlama sınırları (satır 127)

- Kişi kartı › Vardiyalar sekmesinde **Mesai planlama**: çalışma şekli (tam,
  yarı zamanlı, çağrı üzerine), haftalık hedef saat, haftalık en fazla,
  günlük en fazla, en az dinlenme, üst üste en fazla gün, çalışabildiği
  günler, istasyonlar (ilki ana istasyon), planlama notu. Her değerin
  kaynağı yazılır (kişiye özel, rolden, işletmeden). Kişi kendi sınırlarını
  görür, düzenleyemez.
- Planlama ayarları › **Rol sınırları**: aynı alanlar rol için (ör. yarı
  zamanlı rolüne 20 saat hedef). Hesap genelinde vardiya yönetimi ister.
- Öncelik kişi > rol > işletme. Kişi ve rol sınırı işletme kuralını yalnızca
  **daraltır**; daha geniş değer `400 PLANNING_LIMIT_INVALID` ile reddedilir.
- Sınırlar vardiya uyarılarına girer: haftalık sınır kişiye göre, yeni
  `DAILY_HOURS` (günlük en fazla) ve `WORK_DAY` (çalışamadığı gün) uyarıları,
  dinlenme ve ardışık gün kişiye göre daraltılmış. Haftalık özet kişinin
  sınırını, kaynağını, hedefini ve çalışma şeklini döner.

### Toplu giriş: Plan öner ve hızlı vardiya (satır 134)

- Vardiya planında **Plan öner**: önce kadro kurallarındaki açıkları, sonra
  (isteğe bağlı) haftalık hedefi dolmayanları doldurur. Aday: o gün izinde
  değil, çakışan vardiyası yok, müsaitliğine aykırı değil, çalışabildiği gün,
  dinlenme ve ardışık gün kuralına uyuyor, haftalık ve günlük en fazlayı
  aşmıyor. Sıra: hedefine en uzak, ana istasyonu uyan, bu hafta en az
  çalışan. Hazır vardiya varsa onun saatleri ve istasyonu kullanılır.
- Önizleme penceresi: özet, gün gün öneri tablosu (seçim kutuları, neden
  etiketleri), kapanmayan açıklar, kişilere göre planlı/önerilen/hedef/sınır.
  "Kişilere bildir" seçeneği. Uygula, seçilenleri tek işlemde yazar; plan
  arada değiştiyse `409 SUGGESTION_CONFLICT` ve öneri yenilenir.
- Bu haftanın önerileri listesi ve **Geri al** (onaylı): öneriyle eklenen ve
  sonradan değiştirilmemiş, başlamamış vardiyalar silinir; gerisi kalır.
- **Hazır vardiya şeridi**: bir hazır vardiya seçilince hücredeki "+" o
  saatlerle (ve istasyonla) doğrudan yazar; uyarı ya da engel çıkarsa
  ayrıntılı pencere aynı saatlerle açılır.
- Kişi satırında haftalık hedef ("Hedef 20 sa" ya da "Hedef yok"), haftalık
  saat kişinin kendi sınırına göre renklenir; planın üstünde "Bu hafta planı
  olmayan N kişi".

## Kararlar ve varsayımlar

- **Modül:** `AI`, varsayılan kapalı, şube başına aylık ₺240 (yer tutucu,
  `BILLING_PRICING_JSON` ile değişir), aylık 500 ücretsiz kredi
  (`aiMonthlyCredits`). Kategori "Bağlantılar ve yapay zekâ" (57. aşamanın
  kategorileri).
- **Yetkiler:** `AI_USE` (hesap, işletme, şube kapsamı) hesap sahibi,
  işletme yöneticisi, şube müdürü ve vardiya sorumlusu şablonlarında; Personel
  şablonunda yok. `AI_MANAGE` (yalnız hesap kapsamı) hesap sahibinde.
- **Sağlayıcı:** sağlayıcıdan bağımsız arayüz, varsayılan `AI_DRIVER=none`,
  testler için `fake` (üretimde açılmaz). Gerçek sağlayıcı istemcisi, anahtar
  ya da SDK yok (`docs/yapay-zeka-saglayici.md`).
- **Kredi:** her başlayan 400 birim (girdi + 3 × çıktı) 1 kredi × model
  çarpanı, en az 1. Ücretsiz kredi ay sonunda düşer (`EXPIRY` hareketi), ay
  Türkiye saatiyle. Aylık yükleme ve düşüm tembel yapılır (ilk istekte), ayrı
  bir zamanlayıcı yok. Ek kredi satışı ve platform düzeltmesi için uç yok
  (defterde `ADJUSTMENT` türü hazır).
- **Hazır sorular kredisizdir** ve sağlayıcı yokken de çalışır; serbest metin
  hazır soruya eşlenirse yine kredisizdir.
- **Konuşmalar** yalnızca sahibine görünür (yönetici de göremez), 90 gün
  saklanır; süresi geçenler kişi geçmişini açtığında silinir. Kişisel veri
  dışa aktarımında kişinin konuşmaları, bağlantıları ve planlama sınırları
  vardır; hesap dışa aktarımında yapay zekâ ayarları, kredi defteri ve
  bağlantıların özetleri (anahtar özetleri hariç).
- **MCP:** yazma aracı **yok**. Kardo'nun "işlem türü bazında yazma izni"
  bilerek yapılmadı: bağlantı anahtarı bir parola gibi taşınır, yazma
  yetkisi taşıması riski büyütür. Gerekirse ayrı bir aşamada onaylı yazma
  (taslak oluşturup panelde onaylatma) önerilir.
- **MCP oturumu tutulmaz** (akışsız HTTP); toplu (batch) istek reddedilir.
  `GET` ve `DELETE /mcp` `405` döner.
- **Vardiya önerisi açıklaması** (`POST /ai/shift-explain`): sağlayıcı
  yokken plandaki `409` yerine `403 AI_FEATURE_OFF` döner; özellik kapalıyla
  aynı yanıt, ekranda tek bir durum.
- **Fatura okuma** `AiService.spendFor(access, 'INVOICE_READ', iş)` ile
  kredi denetimi, düşüm ve kayıt yapar (55 ile bağ, yukarıda).
- **Vardiya önerisi** `SHIFT_MANAGE` ister ve çekirdektedir. Geri alma yalnız
  haftanın en son uygulanan önerisi için açıktır.
- **Rol sınırları** hesap genelinde vardiya yönetimi ister; kişi sınırı
  kişinin şubelerini kapsayan vardiya yönetimiyle düzenlenir.
- **Hazır vardiya şeridi** seçimi sayfada tutulur, adrese yazılmaz; şube
  değişince bırakılır.
- **Paketler arası bağlar:** 51. aşamanın üst çubuğu önce indi; asistan
  düğmesi yeni üst çubukta tema ile bildirim zili arasına oturdu, komut
  paleti Yapay zekâ sayfasını ve alt sekmelerini (bağlantılar, kredi) bulur.
  57. aşamanın modül kategorisi kullanıldı. 55. aşama önce indi; bu aşama
  belgeden okuma bağını kurdu (aşağıda).
- **Belgeden okuma (55 ile bağ):** `INVOICE_READER_DRIVER=ai` yeni okuyucu
  sürücüsüdür (`finance/e-belge/ai-invoice-reader.ts`). Sağlayıcıya
  `readDocument` eklendi; dönen JSON doğrulanıp taslak faturaya çevrilir,
  kredi `spendFor(access, 'INVOICE_READ', …)` ile düşer, okunamayan belge
  kredi harcamaz. Okuyucu durumu hesaba göredir (modül, ayar, kredi) ve
  kapalıysa nedeni faturadaki "Belgeden oku" düğmesinin altında yazar.
  Kredi Gider ve kasa yetkisiyle okuyan kişiden düşer; `AI_USE` istenmez
  (özellik hesap ayarıyla açılıp kapanır). Varsayılan `none` olarak kalır.
- **Belge ekleme** yalnız düz metin dosyalarını alır; PDF'ten metin çıkarma
  bu aşamada yok (yeni bağımlılık gerektirir).
- Demo verisi eklenmedi (tasarım hattına ait). Önerilen demo verisi: yarı
  zamanlı rolü (20 sa hedef), bir kişide çalışabildiği günler, bir hazır
  vardiya, iki asistan konuşması ve bir dış asistan bağlantısı.

## Yetkiler

| Yetki | Kapsam | Ne yapar |
| --- | --- | --- |
| `AI_USE` | Hesap, işletme, şube | Asistanı kullanır, kendi konuşmalarını görür ve siler, kendi dış asistan bağlantılarını oluşturur ve iptal eder. |
| `AI_MANAGE` | Hesap | Yapay zekâ ayarları, kredi ve kullanım geçmişi (indirme dahil), hesaptaki bütün dış asistan bağlantılarını görme ve iptal etme. |
| `SHIFT_MANAGE` | (var olan) | Plan öner, uygula, geri al; kişi planlama sınırları (kişinin şubelerini kapsamalı); rol sınırları (hesap kapsamı). |

## Uçlar

| Uç | Yetki | Not |
| --- | --- | --- |
| `GET /ai` | `AI_USE` | Selam, sağlayıcı, özellikler, modeller, bakiye, hazır sorular; yöneticiye ayarlar. |
| `PUT /ai/settings` | `AI_MANAGE` | Bilinmeyen ya da yinelenen model sırası `400`. |
| `POST /ai/ask` | `AI_USE` | `{text, tool?, model?, conversationId?, attachment?}`; `402 AI_CREDITS_EXHAUSTED`, `429 AI_USER_LIMIT`, `403 AI_FEATURE_OFF`. |
| `GET /ai/conversations`, `GET`/`DELETE /ai/conversations/:id` | `AI_USE` | Yalnız kendi konuşmaları; başkasınınki `404`. |
| `GET /ai/usage`, `GET /ai/usage/export?format=csv\|xlsx` | `AI_MANAGE` | Süzgeçler: `from`, `to`, `kind`, `feature`, `membershipId`. |
| `POST /ai/shift-explain` | `AI_USE` + `SHIFT_MANAGE` | Sağlayıcı gerekir, kredili. |
| `GET`/`POST /ai/connections`, `POST /ai/connections/archive-inactive`, `POST /ai/connections/:id/revoke`, `POST /ai/connections/:id/archive` | `AI_USE` (`all=true` için `AI_MANAGE`) | Etkin bağlantı arşivlenemez (`409 AI_CONNECTION_ACTIVE`). |
| `POST /mcp` | Bearer anahtar | `401` (geçersiz, süresi dolmuş `AI_CONNECTION_EXPIRED`), `403`, `429`. |
| `GET`/`PUT /planning/limits/people/:membershipId` | `SHIFT_MANAGE` ya da kişinin kendisi (yalnız görme) | Geçerli değerler ve kaynakları. |
| `GET /planning/limits/roles`, `PUT /planning/limits/roles/:roleId` | `SHIFT_MANAGE` (yazma hesap kapsamı) | Boş gövde sınırları kaldırır. |
| `POST /shift-suggestions/preview` | `SHIFT_MANAGE` | `{branchId, weekStart (pazartesi), fillTargets?}`. |
| `POST /shift-suggestions/apply` | `SHIFT_MANAGE` | `409 SUGGESTION_CONFLICT`. |
| `GET /shift-suggestions?branchId&weekStart`, `POST /shift-suggestions/:id/undo` | `SHIFT_MANAGE` | |

Yeni tablolar (hepsi `account_id`, RLS ENABLE + FORCE, `tenant_isolation`):
`ai_settings`, `ai_conversations`, `ai_messages`, `ai_credit_entries`,
`ai_connections`, `ai_connection_calls`, `planning_limits`,
`shift_suggestion_runs`. Göç: `20270127000500_ai_assistant`. Anahtar çözümü
RLS'yi aşmak için `ai_connection_resolve(hash)` (SECURITY DEFINER, yalnız
iptal edilmemiş bağlantının kimliklerini döner).

Denetim kayıtları: `ai.settings_updated`, `ai.connection_created`,
`ai.connection_revoked`, `ai.connection_archived`, `ai.conversation_deleted`,
`planning_limit.updated`, `shift_suggestion.applied`,
`shift_suggestion.undone`.

## Testler

- API birim: `src/ai/ai.spec.ts` (16), `src/workforce/planning-limits.spec.ts`
  (5), `src/workforce/shift-suggest.spec.ts` (10),
  `src/finance/e-belge/ai-invoice-reader.spec.ts` (4).
- API e2e: `test/ai.e2e-spec.ts` (30: sağlayıcısız, sahte sağlayıcılı ve
  yapay zekâ okuyuculu üç uygulama, belgeden okuma ve kredisi, kredi, ay dönümü, kişi sınırı, konuşma gizliliği, MCP el
  sıkışma, araçlar, yetki, süre, iptal, hız sınırı, hesaplar arası ayrım,
  kişisel dışa aktarım), `test/shift-suggest.e2e-spec.ts` (12: sınır
  doğrulama, kaynaklar, öneri, uygulama, çakışma, geri alma, hesaplar arası
  ayrım). `rls-coverage`, `privacy`, `modules`, `paid-modules` güncel.
- Web: `pages/panel/ai/ai.test.tsx` (11), `pages/panel/shiftSuggest.test.tsx`
  (7).

## Kardo'da görülemedi

- Kardo'nun dış asistan (MCP) **kurulum ekranı** görülemedi; kılavuz ve
  gelişmiş bölüm MCP'nin genel kurulum biçimine göre yazıldı.
- Kardo'nun kredi satın alma akışı görülemedi; ek kredi satışı yapılmadı.
- Kardo'nun önerinin hangi sırayla kişi seçtiği görülemedi; sıralama
  kuralları yukarıdaki gibi kendimiz belirledik.
