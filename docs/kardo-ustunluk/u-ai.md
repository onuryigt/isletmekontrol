# u-ai: üstünlük turu raporu

Dal `kardo/u-ai`. Göç: `20270301165000_u_ai_platform_holds_own_key_cap`. PG kapısı 54475.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| AI Kredisi / Asistan (a: önemli bulgu) | Satılan kredi gerçek modelde harcanıyor | `provider.ts` yalnız `none`/`fake`; kredi alan ama kendi anahtarı olmayan hesap yalnız kural tabanlı yanıt alıyordu | `api/src/ai/provider.ts` `PlatformAiProvider`: `AI_DRIVER=claude/openai/xai/gemini`, istemci `own-key/providers.ts`'tekinin aynısı (platform anahtarı `AI_API_KEY`). Model listesi, görev başına varsayılan model, model başına kredi çarpanı, süre sınırı ortamdan; hatalı ayarda sunucu başlamaz. Kredi: çağrıdan önce hesap kilidi altında ayırma (`ai_call_holds`, `ai-ledger.ts` `reserveCall/settleCall/releaseCall`), başarıda gerçek girdi/çıktı birimiyle düşüm, hata ve zaman aşımında iade (`502 AI_PROVIDER_*`, "kredi düşülmedi"), 10 dakikada kendiliğinden düşen ayırma. Vardiya açıklaması ve fatura okuma (`spendFor`) da aynı yoldan | Biz (aynı anda gelen istekler bakiyeyi aşamaz; hata/zaman aşımında görünür iade; görev başına model). Canlıda açmak ortam değişkeni işi |
| AI Ayarları (a: 23) | — (Kardo'da kendi anahtarda harcama tavanı yok) | Kendi anahtarda yalnız istek/birim sayacı | `own-key/own-keys.service.ts` `setCap`, `PUT /ai/own-keys/:provider/cap`; yönetici aylık tavan ($) ve milyon birim fiyatını girer; harcama sağlayıcının saydığı birimlerle ay ay (Türkiye saati) tutulur; eşikte (varsayılan %80) ve tavanda yöneticilere bildirim (`AI_OWN_KEY_CAP_NEAR/REACHED`, ayda bir); tavan dolunca istek sağlayıcıya gitmez (`429 AI_OWN_KEY_CAP`), platform kredisine sessizce düşülmez, hazır sorular çalışır. Ekran: `web/src/pages/panel/ai/OwnKeyCap.tsx` (harcama çubuğu, fiyatsız tavan engeli) | Biz |
| Sağda kalıcı asistan paneli (c: 78) | Eşitti | Kaynak yalnız sayfa düğmesi; serbest yanıtın neye dayandığı belli değildi | `api/src/ai/citations.ts`: serbest soruda kaynaklar K1, K2… diye modele verilir, model `[K1]` yazar; sunucu listede olmayan imi siler (uydurma kaynak gösterilemez), atıf alan kaynağı işaretler; her yanıta dayanak (`data/document/mixed/none`) ve veri anı yazılır. Ekran `web/src/components/assistant/AnswerSources.tsx`: im tıklanınca rapora gider; "Dayanak: panel verisi · … verisi"; verisiz yanıtta "Panel verisine dayanmıyor; genel bilgi olarak değerlendirin" uyarısı | Biz |

## Canlıda gerekenler

- Ortam değişkenleri: `AI_DRIVER` (`claude`|`openai`|`xai`|`gemini`), `AI_API_KEY` (zorunlu, sunucu gizli ayarında). İsteğe bağlı: `AI_MODELS`, `AI_TASK_MODELS`, `AI_MODEL_CREDITS`, `AI_TIMEOUT_MS`. Ayrıntı `docs/yapay-zeka-saglayici.md`, örnek `apps/api/.env.example`.
- Rol betiği: ek adım yok (`apply-app-role.js` tüm tablolara genel GRANT veriyor; yeni tablo RLS + FORCE + `tenant_isolation`).
- Göç: `20270301165000_u_ai_platform_holds_own_key_cap` (yeni `ai_call_holds`, `ai_own_keys`'e tavan sütunları).

## Yapılmayanlar

- Gerçek sağlayıcıyla canlı çağrı denenmedi (kural: dış adres yok); testler sahte taşıyıcıyla. Platform hesabı ve anahtarı kodla kapanmaz.
- Kendi anahtar tavanı tahminidir: fiyatı yönetici girer, kesin tutar sağlayıcı faturasındadır; aynı anda gelen birkaç istek tavanı en çok o isteklerin maliyeti kadar aşabilir (ayırma yapılmadı, bilinçli).
- Platformun kurulum asistanı anahtarı (`platform/ai-settings.controller.ts`, veritabanında mühürlü) bu sürücüyle birleştirilmedi; görev ortam değişkeni istiyordu.
- Vardiya açıklamasında ekrandan ayrı model seçilirse ayırma varsayılan modelin çarpanıyla yapılır (önceki davranış korunur).
- Kayıt düzeyinde (tek fatura, tek kişi) bağlantı: hazır araçların kaynakları sayfa düzeyinde kaldı.

## Sınama

- `apps/api`: `tsc --noEmit` temiz; birim 251 dosya / 2357 test geçti (yeni `src/ai/u-ai.spec.ts` 13 test).
- `apps/web`: `tsc --noEmit` temiz; `vitest run src/pages/panel/ai src/lib/rehber.test.tsx src/design/design.test.tsx src/i18n kabuk2.test.tsx` 6 dosya / 95 test geçti (3 yeni test `ai.test.tsx`).
- Veritabanı (PG 54475): `u-ai`, `ai`, `ai-own-keys`, `ai-s`, `ai-write`, `setup-wallet`, `platform-ai`, `rls-coverage` 8 dosya / 83 test geçti (yeni `test/u-ai.e2e-spec.ts` 7 test: ayırma sırasında bakiyede görünme, gerçek birimle düşüm, hata ve zaman aşımında iade, görev modeli ve çarpanı, kaynak imi denetimi, tavan bildirimleri ve 429, yetki).
- Panel dili: 6 yeni metin altı dilde `locales/<dil>/kabuk.ts`'e eklendi; `src/i18n` testleri geçti.

## Bizde zaten daha iyi olanlar

- Asistan konu sekmeleri, faturadan geri alınabilir taslak, yetme süresine göre kredi paketi önerisi (önceki turlar).
