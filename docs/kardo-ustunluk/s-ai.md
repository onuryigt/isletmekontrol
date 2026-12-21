# s-ai ekibi raporu (son tur)

Dal: `kardo/s-ai` (taban `origin/kardo/ustunluk`; yöneticinin `role-templates.ts` düzeltmesi birleştirmeyle alındı, dosyaya elle dokunulmadı).
Göçler (aralık 20270301146000–146999):
- `20270301146000_ai_conversation_topics`: `ai_conversations.topic`, `ai_conversations.archived_at`
- `20270301146100_ai_own_key_task_models`: `ai_own_keys.task_models` (JSONB, varsayılan `{}`)

Yeni tablo yok; RLS kapsamı değişmedi (`rls-coverage` geçti).

## Kapanan

| Madde | Yapılan (dosya) | Sonuç |
| --- | --- | --- |
| 1. Sohbete fotoğraf/PDF yükleyip fatura taslağı | `POST /ai/invoice-draft` (çok parçalı `file`, `branchId`, `kind`, `conversationId?`). Okuma fatura formundaki okuyucuyla aynı yoldan geçer (`EInvoiceService.readDocument`: işletme kapsamı, sürücü, kredi ya da **hesabın kendi anahtarı**). Okunan taslak `INVOICE_DRAFT` olarak yazılır (bakiye ve stok etkilenmez), yazma günlüğüne "Asistan" kaynağıyla düşer, geri alınabilir. Alışta tedarikçi vergi no ile bulunamazsa adla aranır, o da yoksa okunan adla cari kart açılır (ayrı, geri alınabilir `PARTY_CREATE` kaydı). Okunamayan belge no / tarih yer tutucuyla dolar ve yanıtta "düzeltin" notu çıkar. Soru ve yanıt konuşmaya yazılır (konu: Gelir ve gider), yanıtta "Taslak faturayı aç" bağlantısı. Panelde: ataç düğmesi resim/PDF'i bu akışa yönlendirir; ayrıca "Fatura fotoğrafı ya da PDF'inden taslak" düğmesi, Alış/Satış ve şube seçimi. `api/src/ai/invoice-draft.ts`, `invoice-draft.service.ts`, `write-actions.service.ts` (`writeAssistantDraft`), `ai.controller.ts`, `web/.../AssistantPanel.tsx`, `web/src/lib/ai.ts` | **Kapandı. Biz iyiyiz** (taslak geri alınabilir, cari de açılıyor, notlar açık) |
| 2. Konu sekmeleri: konuya göre ayır, yeniden adlandır, arşivle | Konuşma açılırken konu kendiliğinden verilir (hazır sorunun kategorisi, yoksa anahtar sözcük kökleri, yoksa Genel). `PATCH /ai/conversations/:id` ile ad, konu, arşiv/arşivden çıkar (yalnız kendi konuşması; denetim kaydında başlık yok). Liste `topic` ve `archived` süzgeci, konu başına sayı ve arşiv sayısı döner. Panelde sekmeler: Hepsi · her konu (sayılı) · Arşiv; satırda düzenle / arşivle / sil. `api/src/ai/topics.ts`, `ai.service.ts`, `ai.dto.ts`, `audit.ts` (`ai.conversation_updated`), `AssistantPanel.tsx` | **Kapandı. Eşit ya da biz** (arama + konu + arşiv birlikte) |
| 3. API erişiminde anahtar başına kullanım | `GET /api-access/usage` `byKey` artık trafiği olmayan anahtarları da sıfırla döner; her satırda kapsam, durum, arşiv, son kullanım. Kullanım sekmesinde "Anahtar başına kullanım" tablosu (ad → o anahtara süzer, durum rozeti, istek, ret, yazma, son kullanım). `api-access.service.ts`, `web/src/api/types.ts`, `ApiAccessPage.tsx` | **Kapandı. Eşit** |
| 4. Kendi anahtarda görev başına model (yönetici ek işi) | `ai_own_keys.task_models`: Asistan / Fatura okuma / Vardiya açıklaması için ayrı model; boşsa anahtarın ana modeli. `route(access, task)` görev modelini seçer (`spendFor` özelliğe göre, `ask` ASSISTANT). Kaydetmede her ayrı model sağlayıcıda ücretsiz sınanır; çalışmayanın adı yanıtta (`failedModel`). Kullanım artık model adına göre değil anahtar satırının kimliğine yazılır (görev modeli kullanılınca sayaç kaybolmasın diye). Bilinmeyen görev ve geçersiz model adı 400. Kartta "Görev başına model (isteğe bağlı)" açılır bölümü. `own-key/own-keys.service.ts`, `own-keys.controller.ts`, `ai.service.ts`, `OwnKeysCard.tsx`, `lib/ai.ts` | **Kapandı. Eşit** (platform tarafındaki görev sırasıyla aynı seçenek artık kendi anahtarda da var) |
| 5. "Çaba" seçicisi gerçekten düşünme çabasını ayarlasın (yönetici ek işi) | Seçim sağlayıcının **belgelediği** alana gider, belgede olmayan modelde istek eskisi gibi kalır. Kaynaklar 21 Aralık 2026'da okundu ve `own-key/effort.ts` başında yazılı: Anthropic Messages `output_config.effort` (low/medium/high; Opus 4.5+, Sonnet 4.6+, Haiku 5.5, Fable/Mythos); OpenAI Responses `reasoning.effort` (gpt-5 ve sonrası, o serisi; gpt-4.x'e gönderilmez); xAI `reasoning_effort` (grok-4.3/4.5/4.6/4.7; grok-4.3 "high" kabul etmediği için "medium"e indirilir). Düşünme çıktı sınırına sayıldığından bu modellerde sınır düşük 2048 / orta 8192 / yüksek 16000'e çıkar; yanıt uzunluğunu yine yönerge belirler (Anthropic belgesi de uzunluğun yönergeyle ayarlanmasını öneriyor). Gemini (kapanış turunda eklendi): `generationConfig.thinkingConfig.thinkingLevel` (LOW/MEDIUM/HIGH). Alan ve değerler https://ai.google.dev/api/generate-content başvurusundan, model başına desteklenen düzeyler https://ai.google.dev/gemini-api/docs/thinking "Controlling thinking" tablosundan okundu. Yalnız tabloda adı geçen 12 sohbet modeline gönderilir; model o düzeyi desteklemiyorsa en yakın desteklenene iner (ör. gemini-3-pro-preview yalnız low/high destekliyor, orta seçilince low gider). Tablodaki gemini-2.5-flash-lite, başvurudaki "Gemini 3 öncesi modelde hata" notuyla çeliştiği için dışarıda bırakıldı; tabloda olmayan modellerde (ör. gemini-3.5-flash) eski davranış sürer. Platform sağlayıcısı (`AI_PROVIDER`) yalnız none/fake olduğu için orada değişiklik yok. Panelde seçicinin adı zaten "Yanıt ayrıntısı" (denetim2-a'nın önerdiği ad). `own-key/effort.ts`, `own-key/providers.ts`, `provider.ts`, `ai.service.ts` | **Kapandı (kendi anahtarda, dört sağlayıcıda; belgede adı geçen modellerde).** Platform sağlayıcısı: eski davranış. t-ai2'nin "Kapandı. Eşit" beyanı bu turdan önce abartılıydı (denetim2-a satır 149); şimdi destekleyen modellerde gerçek ayar gidiyor |

## Açık kalan

- **Gemini 2.5 ve tabloda olmayan Gemini modelleri:** belge çeliştiği / ad geçmediği için çaba ayarı gönderilmiyor.
- **Gerçek sağlayıcı ile deneme:** kodla kapanmaz. Hiçbir gerçek sağlayıcı çağrısı yapılmadı; tüm sınamalar sahte taşıyıcı ve sahte belge okuyucuyla. Gerçek anahtarla (Claude, OpenAI, xAI) bir kez denenmeli: özellikle `output_config.effort` ile modelin düşünme payı ve grok-4.3'ün "medium" tavanı.

## Testler

- API tip denetimi: temiz. Web tip denetimi: temiz.
- API birim testleri: 233 dosya, **2244/2244** geçti (yeni `src/ai/s-ai.spec.ts`: 7 test — konu, taslak gövdesi, düşünme çabası gövdesi ve desteklemeyen modelde eski gövde, görev modeli okuma).
- Veritabanı testleri (PG 54457): `ai-s` (yeni, 5), `ai`, `ai-write`, `ai-own-keys`, `api-access`, `platform-ai`, `rls-coverage` — 7 dosya, **89/89** geçti (bir önceki koşuda yalnız yeni dosyadaki sorgu hatası düşüyordu, düzeltildi ve yeni dosya 5/5 yeniden koşuldu). Yöneticinin duyurduğu 409 hatası birleştirmeden sonra görülmedi.
- Web testleri (tam koşu, yük altında): 339 dosya, 3372 testten 3363 geçti, 9 düştü. Bunlardan benim değişikliğimden olan 2'si (`ai.test.tsx`: geçmiş listesi sunucu konu sayısı dönmezse çöküyordu, kendi anahtar kaydı gövdesi) düzeltildi; 4 POS testi tekrar koşuda geçti (yük kaynaklı zaman aşımı). Düzeltmeden sonra yeniden koşu: `src/pages/panel/ai`, `components/assistant`, ApiAccess, POS'un 4 dosyası, tasarım ve rehber — yalnız ortak dalda zaten düşen 2 test kaldı: `design.test.tsx` sabit renk (kalan 4 dosya bana ait değil; `AssistantPanel.tsx` içindeki grafik rengi tema rengine çevrildi, 5'ten 4'e indi) ve `rehber.test.tsx` (turu olmayan 8 sayfa, bana ait değil).
- Kapanış turu ekleri: web testleri `ai.test.tsx` (konu sekmesiyle süzme, yeniden adlandırma + konu değiştirme, arşivleme ve arşiv sekmesi; fotoğraftan taslak kutusu: tür, şube, çok parçalı yükleme, yanıtın sohbete düşmesi; görev başına modelin yalnız değişince gönderilmesi) ve `apiAccess.test.tsx` (anahtar başına kullanım: trafiksiz/iptal/arşivdeki anahtar, durum rozeti, ada basınca süzme). İki dosya 26/26 geçti. API birim testleri 237 dosya, 2272/2272 (Gemini gövde testleri dahil).

## Riskler

- Arşivlenen konuşmalar da son mesajdan 90 gün sonra silinir (saklama kuralı değişmedi).
- Fotoğraftan okunan taslakta belge no / tarih okunamazsa yer tutucu (`OKUNAN-YYYYAAGG-SSDDSS` / bugün) yazılır; kişi düzeltmezse onaya bu değerlerle gider. Yanıtta ve taslakta not var.
- Alışta tedarikçi bulunamazsa okunan adla cari kart açılır; yanlış okunan ad yanlış kart demektir. Kart ayrı yazma kaydıdır ve geri alınabilir (arşivlenir).
- Çaba seçimi orta (varsayılan) iken destekleyen Claude modellerinde `output_config.effort: medium` gider; Opus 5.5 ve Haiku 5.5'te bu zaten varsayılan, diğerlerinde (varsayılanı high) bir kademe düşük düşünme demektir. Kişi "Ayrıntılı" seçerek high'a çıkabilir.
- Kendi anahtarda sınama her ayrı model için bir istek yapar (ücretsiz model bilgisi isteği).

## Çakışma beklenen dosyalar

`apps/api/prisma/schema.prisma` (iki alan eklendi), `apps/api/src/audit/audit.ts` (bir satır), `apps/api/src/ai/ai.parts.ts` (bir servis), `apps/web/src/api/types.ts`, `apps/api/src/ai/ai.service.ts`, `apps/api/src/ai/own-key/providers.ts`, `apps/api/src/ai/own-key/own-keys.service.ts`, `apps/web/src/lib/ai.ts`, `apps/web/src/components/assistant/AssistantPanel.tsx`, `apps/web/src/pages/panel/ApiAccessPage.tsx`, `apps/web/src/pages/panel/ai/OwnKeysCard.tsx`.

## Yapılmayanlar

- Gerçek sağlayıcı ve gerçek belge okuyucu ile deneme: kodla kapanmaz.
- Yeni sayfa ve menü satırı eklenmedi (tur gerekmedi). Kardo'ya girilmedi.
