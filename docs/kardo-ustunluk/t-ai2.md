# ai2 ekibi raporu (ikinci dalga)

Kapsam: Denetim A'nın "Yapay Zekâ Bağlantısı / AI - MCP", "Kardo Asistan", "AI Ayarları", "Ayarlar ▸ API" satırları; ilk tur `ai.md` açıkları; `pos/onboarding/ai.ts` içindeki `tool_choice` doğrulaması. Bu turda Kardo'ya girilmedi; karşılaştırma denetim notlarına göre yapıldı.

Dal: `kardo/t-ai2`. Göç: `20270301128000_ai_write_oauth` (aralık 20270301128000–128999).

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
| --- | --- | --- | --- | --- |
| AI ▸ Yapay Zekâ Bağlantısı / Ayarlar ▸ AI - MCP (yazma araçları) | Dış asistan fatura taslağı, cari kart aç/güncelle, tahsilat, vardiya yazabiliyor | Bütün MCP araçları salt okunur (`mcp.ts`) | Altı yazma aracı: `kayit_ara` (kimlik bulma, salt okunur), `fatura_taslagi_yaz`, `tahsilat_taslagi_yaz`, `vardiya_taslagi_yaz` (doğrudan TASLAK), `cari_kart_oner`, `cari_kart_guncelleme_oner` (panelde onay bekleyen öneri). Her araç girdi şeması taşır, bağlantı sahibinin güncel yetkisiyle ilgili servisten geçer (şube kapsamı, modül, iş kuralları orada). Bağlantı başına dakikada 10 yazma sınırı. `api/src/ai/write-tools.ts`, `write-actions.service.ts`, `mcp.ts`, `mcp.controller.ts` | **Kapandı. Biz iyiyiz:** hiçbir araç kesinleştiremez, onaylayamaz, silemez; tutar ve ad denetim kaydına yazılmaz; her yazma geri alınabilir |
| AI - MCP ("Son yazma işlemleri" günlüğü) | Yazma günlüğü | Yok | Panelde "Son yazma işlemleri": durum süzgeci, kişinin kendi / yöneticide herkesin kayıtları, sayfalama, onay, ret, geri alma (taslak silinir, açılan cari arşivlenir, güncellenen cari eski değerine döner), cari önerisinde önce→sonra, kayda git bağlantısı, CSV/Excel. `ai_write_actions` tablosu (RLS + FORCE). `web/src/pages/panel/ai/AiWriteLog.tsx`, `write-actions.controller.ts` | **Kapandı. Biz iyiyiz** (Kardo'da geri alma ve önce/sonra görünmüyor) |
| AI - MCP (bağlantı başına yazma anahtarı) | Bağlantı başına yetki | Yok | "Yalnız okuma / Açık" anahtarı; açarken onay penceresi, denetim kaydı (`ai.connection_write_toggled`); sahibi ya da yapay zekâ yöneticisi değiştirir. `AiConnectionsTab.tsx` | **Kapandı. Eşit ya da biz** |
| AI - MCP / `/oauth/consent` (OAuth onay ekranı) | ChatGPT/Claude bağlayıcı listesinden tek tıkla bağlanma, kapsam seçimi | Yalnız elle kopyalanan jeton | OAuth 2.1: üst veri (RFC 8414, RFC 9728), durumsuz dinamik istemci kaydı (RFC 7591, imzalı istemci kimliği), yalnız PKCE S256, imzalı 5 dakikalık tek kullanımlık kod, `/baglan/yapay-zeka` onay ekranı (hesap seçimi, veri grupları, taslak yazma izni, süre, reddet). Oluşan bağlantı aynı jeton kurallarıyla (≤90 gün, iptal edilebilir, her çağrıda güncel yetki). MCP 401 yanıtı `resource_metadata` taşır. Ters vekil `/.well-known/oauth-*` yollarını API'ye iletir. `api/src/ai/oauth*.ts`, `OAuthConsentPage.tsx`, `deploy/Caddyfile` | **Kapandı (kod). Gerçek ChatGPT/Claude ile denenmedi** (dış hesap gerekir); akış uçtan uca testte sınandı |
| Kardo Asistan (sesle soru) | Mikrofon | Yok | Tarayıcıda `SpeechRecognition` varsa mikrofon düğmesi (tr-TR), yoksa gizli. `AssistantPanel.tsx` | **Kapandı. Eşit** |
| Kardo Asistan (grafikli cevap) | Grafik | Yalnız tablo | Sayısal sütunlu tabloda Tablo/Grafik geçişi; kütüphanesiz SVG çubuk grafik, erişilebilir ad. `AssistantPanel.tsx` (`AnswerChart`), `lib/ai.ts` (`chartable`, `parseTrNumber`) | **Kapandı. Eşit** |
| Kardo Asistan (mesaj puanlama) | Beğen/beğenme | Yok | Asistan yanıtına yararlı/yararlı değil (aynı puana yeniden basınca kalkar); yalnız kendi konuşması; yöneticiye 30 günlük model başına özet. `POST /ai/messages/:id/rating`, `AiSettingsTab.tsx` | **Kapandı. Biz iyiyiz** (model başına özet) |
| Kardo Asistan (çaba seçici) | Model + çaba | Yalnız model | Kısa / Dengeli / Ayrıntılı: yanıt uzunluğu sınırı ve yönerge. Sağlayıcıya özel çaba parametresi gönderilmez (modeller arasında desteği farklı). `ai.service.ts` (`EFFORT`), `own-key/providers.ts`, `AssistantPanel.tsx` | **Kapandı. Eşit** |
| Kardo Asistan (faturadan taslak) | Asistandan fatura taslağı | Fatura okuyucu yalnız fatura formunda | Asistanda (fatura okuma açık ve INVOICE_CREATE varsa) "Fatura fotoğrafından taslak oluştur" kısayolu, var olan okuyuculu forma gider; dış asistan için `fatura_taslagi_yaz`. | **Kısmen kapandı.** Fotoğrafı doğrudan sohbete yükleyip taslak üretme yok (okuyucu formda; ikinci yükleme yolu açmak yerine var olanı kullandık) |
| Kardo Asistan (konu sekmeleri) | Konu sekmeleri | Konuşma geçmişi ve arama var | — | **Açık.** Geçmiş + arama + kategoriye göre hazır sorular aynı işi görüyor; ayrı sekme eklenmedi |
| Entegrasyonlar ▸ AI Ayarları (görev başına model) | Fatura okuma, asistan için ayrı sıra | Tek `modelOrder` | `ai_settings.task_model_order`; Asistan ve belge soruları / Fatura okuma / Vardiya açıklaması için ayrı seçim, seçilmeyen genel sırayı izler; bilinmeyen model 400. Menü içe aktarma zaten ayrı (kurulum ekranında seçilen model ve platform anahtarı). `ai.service.ts` (`orderFor`, `mergeTaskOrder`), `AiSettingsTab.tsx` | **Kapandı. Eşit.** Kendi anahtarda tek model sürer (aşağıda) |
| Ayarlar ▸ API (yazma olayları günlüğü) | Yazma olayları | — | Tabanda zaten var: `GET /api-access/writes` ve API sayfasında "Yazma" sekmesi | **Zaten vardı.** Denetimin "yok" tespiti bu dal için geçerli değil |
| Ayarlar ▸ API (değişiklik günlüğü) | API changelog | — | Tabanda zaten var: API sayfasında "Yenilikler" sekmesi (`ApiReleaseNotesTab`, kapsam API, uyumsuz değişiklik yürürlük uyarısı) | **Zaten vardı** |
| Ayarlar ▸ API (kredi/kontör bakiyesi) | Bakiye | Yapay zekâ kredisi Yapay zekâ ▸ Kredi'de | — | **Açık.** API çağrısı kontörle satılmıyor; gösterilecek bakiye yok |
| `pos/onboarding/ai.ts` `tool_choice` | — | Zorunlu `tool_choice: {type: 'tool'}` | Sağlayıcının güncel belgesiyle doğrulandı (aşağıda). `type: 'auto'` + `disable_parallel_tool_use`, araç yönergede isteniyor; yanıttaki tek `tool_use` bloğu seçiliyor, araçsız ya da iki araçlı yanıt reddediliyor. `ai.ts`, `ai.spec.ts` | **Kapandı** |

## `tool_choice` doğrulaması

Sağlayıcının güncel "Define tools ▸ Forcing tool use" belgesi: `tool_choice` türü `tool` ya da `any` olan istek bazı güncel modellerde (Opus 5.5, Sonnet 5.5, Fable 5.x, Mythos 5.x) düşünme ayarından bağımsız 400 döner; önerilen yol `auto` bırakıp aracı yönergede istemek. Menü içe aktarmada model kullanıcının seçimine bırakıldığı için bu gerçek bir hata riskiydi. Değişiklik yapıldı; canlı sağlayıcı çağrısı yapılmadı (yalnız sahte taşıyıcıyla sınandı).

## Denetim A 4. bölüm (yanlış/abartılı ai hükümleri)

- "MCP: Biz (yalnız okuma)": düzeltildi. Artık yazma araçları, yazma günlüğü ve OAuth onay ekranı var; yazma bağlantı başına kapalı başlar.
- "Asistan: Eşit ya da biz": ses, grafik, puan, çaba eklendi; faturadan taslak kısayol düzeyinde. Konu sekmeleri yok. Doğru hüküm: "eşit, konu sekmelerinde Kardo".
- "WEGS e-belge aktarım sürücüsü var": yanıltıcıydı; sürücü yalnız deneme verisi üretir. Gerçek WEGS dış hesap gerektirir; bu ekip yapmadı.

## Kararlar

- **Dört göz:** cari önerisini öneriyi doğuran bağlantının sahibi de onaylayabilir. Onay adımı yapay zekâ ile kayıt arasındaki insan denetimidir; küçük işletmede ikinci kişi şartı özelliği kullanılamaz kılar. Onaylayan, öneren ve "kendi önerisi" bilgisi denetim kaydına yazılır.
- **Taslak doğrudan yazılır, cari öneri bekler:** taslak fatura/tahsilat/vardiya hiçbir bakiyeyi, stoğu ya da personeli etkilemez; cari kart ise hemen her ekranda görünür, o yüzden onaya bağlandı.
- **OAuth'ta yenileme jetonu yok:** bağlantı süresi (≤90 gün) dolunca bağlayıcı yeniden onay ister. İstemci kaydı tablosuz (imzalı); imza anahtarı `AI_OAUTH_SECRET`, yoksa `JWT_SECRET`'tan türetilir.
- **Kendi anahtarda görev başına model yok:** kendi anahtar tek model saklar; ilk tasarımdaki `ai_own_keys.task_models` sütunu kullanılmayacağı için göçten çıkarıldı.

## Yapılmayanlar

- Gerçek ChatGPT/Claude bağlayıcısıyla OAuth denemesi: yapılmadı, nedeni: dış hesap gerekir.
- Gerçek sağlayıcıyla çaba ve `tool_choice` denemesi: yapılmadı, nedeni: dış hesap ve para gerekir.
- Girişten sonra onay ekranına kendiliğinden dönüş: giriş sayfası başka ekibin ortak dosyası; istek oturum belleğinde saklanıyor, Yapay zekâ sayfasında "Onaya dön" uyarısı çıkıyor.
- Asistan konu sekmeleri ve API kontör bakiyesi: yukarıdaki nedenlerle açık.
- WEGS ayarları: dış hesap gerekir (ilk turla aynı).

## Sınama

Yalnız dokunulan dosyalar; ağır komutlar sıra betiğiyle, PG_PORT 54429.

- Sunucu tip denetimi (`apps/api`, `tsc --noEmit`): temiz.
- Web tip denetimi (`apps/web`, `tsc --noEmit`): temiz.
- Sunucu birim testleri: `ai/write-tools.spec.ts`, `ai/oauth.spec.ts` (görev başına model ve çaba yardımcıları dahil), `ai/ai.spec.ts`, `pos/onboarding/ai.spec.ts`: 4 dosya, 57 test geçti (OAuth ve yazma araçları değişiklikten sonra yeniden: 2 dosya, 17 test geçti).
- Veritabanı testleri: yeni `test/ai-write.e2e-spec.ts` (19 test: yazma anahtarı, araç listesi, kimlik arama, fatura/tahsilat/vardiya taslağı, hata kaydı, geri alma, cari öneri onay/ret/geri alma, cari güncelleme önce/sonra, hesap yalıtımı, dışa aktarma, OAuth üst veri, kayıt, yetkilendirme, onay, PKCE, tek kullanımlık kod, görev başına model doğrulaması, yanıt puanı) ve `test/ai.e2e-spec.ts`: 2 dosya, 49 test geçti. `test/ai-own-keys.e2e-spec.ts` ve `test/rls-coverage.e2e-spec.ts` (yeni tablo RLS kapsamı) geçti.
- Web testleri: yeni `pages/panel/ai/ai2.test.tsx` (10 test: sayı okuma, grafik, önce/sonra, görev modeli, onay ekranı parametreleri, ses yokken gizleme, yazma anahtarı, günlük onay ve geri alma, görev başına model ayarı, OAuth onay ekranı) ve mevcut `ai.test.tsx`: 2 dosya, 24 test geçti.
- Testin yakaladığı iki hata düzeltildi: puan kaydı olmayan bir ilişkiyi okuyordu (500), onay penceresi kapanırken boş kayda erişip sayfayı düşürüyordu.
- Gerçek sağlayıcı ya da gerçek bağlayıcı ile deneme yok (dış hesap).

## Bizde zaten daha iyi olanlar

- Yazma işlemlerinde geri alma ve cari güncellemede önce/sonra karşılaştırması.
- Bağlantı başına veri grubu kısıtı, süre sınırı, her çağrıda güncel yetki; OAuth ile açılan bağlantı da aynı kurallara bağlı.
- Hazır sorular kredisiz; yanıt puanlarının model başına yönetici özeti.
- Kendi anahtarla dört sağlayıcı (ilk tur).
