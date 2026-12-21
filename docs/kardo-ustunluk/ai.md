# ai ekibi raporu (dal `kardo/u-ai`)

Öncelik: müşterinin kendi yapay zekâ anahtarı. İkinci öncelik (dış yapay zekâ araçlarının hesaba güvenli bağlanması) bizde zaten vardı ve Kardo'dan daha sıkı; dokunulmadı.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
| --- | --- | --- | --- | --- |
| `/integrations/ai` | Müşteri dört sağlayıcıya (Claude, OpenAI, xAI, Gemini) kendi anahtarını girer; kart başına durum rozeti, göster/gizle alanı, "Anahtar al" bağlantısı, model adı serbest yazılabilir | Yoktu. Yalnız platformun sağlayıcısı ve yapay zekâ kredisi | Göç `20270301105000_ai_own_keys` (RLS'li `ai_own_keys`), `apps/api/src/ai/own-key/providers.ts` (dört sağlayıcı istemcisi, sabit adresler, anahtar yalnız başlıkta), `own-keys.service.ts`, `own-keys.controller.ts` (`/ai/own-keys`, `AI_MANAGE`, hız sınırı), `ai.service.ts` (asistan, belge, vardiya açıklaması ve fatura okuma etkin anahtardan geçer), `finance/e-belge/ai-invoice-reader.ts`, web `pages/panel/ai/OwnKeysCard.tsx`, `lib/ai.ts` | Biz. Anahtar pos-hub mühürüyle saklanır, yalnız son 4 karakter döner, denetim kaydına anahtar yazılmaz. Kaydedince ücretsiz sınanır (modelin bilgisi istenir, jeton harcanmaz). Yalnız sınamadan geçen anahtar kullanıma alınır. Kullanım sayacı (istek, jeton, hata, son kullanım, son hata) görünür. Model listesi sağlayıcıdan canlı alınır (Kardo'da sabit liste). Anahtar reddedilirse açık hata verilir, sessizce platform kredisine düşülmez. Kendi anahtarla kredi düşmez |
| `/kardo-ai/asistan` | Kredinin yaklaşık soru sayısı, model seçici, hazır soru paleti, konuşma geçmişi | Hazır sorular (kredisiz, yetkiyle), model seçici, geçmiş ve arama, belge ekleme vardı | Etkin kendi anahtarda asistan bu anahtarın modelini gösterir, kredi düşmez (`ai.service.ts` `ask`, `overview.ownKey`) | Eşit ya da biz (hazır sorular kendi yetkiyle ve kredisiz) |
| `/kardo-ai/mcp` | Kapsam izinleri, yazma onayı, bağlı asistan listesi, iptal | Okuma amaçlı, kategori kapsamlı, süreli, iptal edilebilir, arşivlenebilir, çağrı günlüklü bağlantı; Claude Code, Claude Desktop ve ChatGPT talimatları | Değişiklik yok | Biz (yalnız okuma: dış araç hesaba yazamaz) |
| `/integrations/wegs-settings` | X-API-Key `/ping` ile doğrulanır; saatlik toplu aktarım anahtarı; ödeme türü eşleme tablosu | WEGS e-belge aktarım sürücüsü var (`pos/edocument/drivers.ts`); ayrı ayar sayfası ve ödeme eşleme tablosu yok | Yapılmadı (aşağıda) | Kardo |
| `/integrations/invoice-line-matches` | Satır adı ve VKN ile arama, ekleme paneli (VKN, barkod, stok kodu, stok kartı, birim, çarpan), unutma | Aynısı var: `finance/line-matches.*`, `LineMatchesPage.tsx` (ad ve VKN araması, eşleşmeyen satırlar, barkod, tedarikçi kodu, birim, çarpan, arşiv) | Değişiklik yok | Eşit |
| `/integrations/delivery-requests` | Tarih kısayolları, kaynak süzgeci, ayrıntılı durumlar, kurye durumu süzgeci, sunucu taraflı süzgeç seçenekleri | Paket servis yetkisi (`DeliveryGrant`) ve satış raporları var; ayrı teslimat istekleri listesi incelenmedi | Yapılmadı (aşağıda) | Değerlendirilmedi |

## Yapılmayanlar

- **WEGS ayar sayfası (anahtar doğrulama, saatlik toplu aktarım, ödeme eşleme):** yapılmadı. Nedeni: dış hesap gerekir; gerçek `/ping` ve aktarım sınanamaz. Sahte sağlayıcıyla yalnız ekran yapmak çalışıyormuş gibi gösterir. Öncelik kendi anahtar işine verildi.
- **Teslimat istekleri listesi:** yapılmadı. Nedeni: süre öncelik işine (kendi anahtar) harcandı. Bu sayfa paket servis ve satış ekibinin alanına daha yakın; bizdeki karşılığı (pos/delivery) ayrıntılı karşılaştırılmadı.
- **Görev başına model sırası (fatura okuma ile asistan için ayrı model):** yapılmadı. Kendi anahtarda tek model bütün işleri taşır; ayrı sıra sonraki adım.
- **Gerçek sağlayıcıya canlı çağrı:** yapılmadı. Nedeni: dış hesap ve para gerekir. Bütün sağlayıcı çağrıları sahte taşıyıcıyla sınandı; istek biçimleri sağlayıcı belgelerine göre yazıldı ama gerçek bir anahtarla denenmedi.
- **Sağlayıcıların resmî istemci paketleri:** kullanılmadı. Nedeni: yeni yazılım kurmak yasak. Projedeki kurulum ve fatura okuyucusuyla aynı biçimde doğrudan HTTPS çağrısı yapıldı (yönlendirme yok, süre ve boyut sınırı var).

## Sınama

Tüm komutlar `agir.sh` üzerinden, PG_PORT=54405.

- API tür denetimi `(cd apps/api && npx tsc --noEmit -p tsconfig.json)`: temiz.
- Web tür denetimi `(cd apps/web && npx tsc --noEmit -p tsconfig.json)`: temiz.
- API birim `jest --selectProjects unit --runTestsByPath src/ai/own-key/providers.spec.ts src/ai/ai.spec.ts`: 24/24 geçti.
- DB `test/ai-own-keys.e2e-spec.ts`: 9/9 geçti. Kapsadığı durumlar: modül kapalıyken MODULE_DISABLED; personele 403; biçim ve model doğrulaması; mühürlü saklama ve yalnız son 4 karakter; anahtarın yanıtta, mühürde ve denetim kaydında geçmemesi; RLS ile hesaplar arası ayrım; sınanmamış ya da reddedilen anahtarın etkinleşmemesi; etkin anahtarla kredisiz yanıt ve kullanım sayacı; reddedilen anahtarda 502 `AI_OWN_KEY_INVALID_KEY` ve platforma düşmeme; hazır soruların çalışmayı sürdürmesi; canlı model listesi, bırakma ve kaldırma.
- DB `test/ai.e2e-spec.ts test/ebelge-sadakat.e2e-spec.ts` (mevcut, gerileme için): 52/52 geçti.
- Vitest `src/pages/panel/ai/ai.test.tsx`: 14/14 geçti (2 yeni: kaydet ve sına, göster/gizle, anahtarın sayfada geri görünmemesi, kullanımda rozeti, onaylı kaldırma; reddedilen etkin anahtar uyarısı, sınanmamış anahtarda "Kullan"ın kapalı olması, xAI PDF notu).

## Bizde zaten daha iyi olanlar

- Dış yapay zekâ bağlantısı (MCP): yalnız okuma, kategori kapsamları, süre sonu, iptal ve arşiv, her çağrının günlüğü, hazır kurulum talimatları.
- Asistanın hazır soruları kişinin kendi yetkisiyle ve kredisiz yanıtlanır.
- Fatura satır eşleştirmesi Kardo'nunkiyle aynı kapsamda.

## Riskler

- Paylaşılan dosyalara yalnız ekleme yapıldı: `schema.prisma` (dosya sonuna `AiOwnKey`), `audit/audit.ts` (beş `ai.own_key_*` eylemi). Çakışma çıkarsa bunlarda beklenir. `ai.service.ts` ve `ai-invoice-reader.ts` içinde de değişiklik var; `spendFor` imzası `(model, provider)` oldu.
- Göç: `20270301105000_ai_own_keys`.
- Mevcut kurulum okuyucusu (`pos/onboarding/ai.ts`) Claude'a zorunlu `tool_choice` gönderiyor. Güncel Opus ve Sonnet modelleri bunu 400 ile reddeder. Bu dosyaya dokunulmadı; sahibine bildirilmeli.
