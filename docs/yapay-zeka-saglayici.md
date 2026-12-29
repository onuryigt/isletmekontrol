# Yapay zekâ sağlayıcısı

56. aşamadan beri uygulamada bir yapay zekâ asistanı var. Uygulama belirli bir
yapay zekâ firmasına bağlı değildir: sağlayıcı, sunucu ayarıyla seçilen ve tek
bir arayüzü (`apps/api/src/ai/provider.ts` içindeki `AiProvider`) uygulayan
bir sınıftır. Bu belge, sağlayıcının ne işe yaradığını, olmadığında neyin
çalıştığını ve yeni bir sağlayıcının nasıl bağlanacağını anlatır.

## Sağlayıcı olmadan ne çalışır

Varsayılan `AI_DRIVER=none`'dır. Bu durumda:

- Asistanın **hazır soruları** (bugün kim geç kaldı, dünkü ciro, bekleyen
  onaylar, kritik stok, bu haftanın saatleri, yarın kim çalışıyor, açık
  vardiyalar, kadro açıkları, geciken görevler, bu ayın giderleri, vadesi
  geçen faturalar ve diğerleri) kurallarla, kişinin kendi yetkisiyle yanıtlanır
  ve **kredi harcamaz**. Bu sorulara benzeyen serbest yazılmış sorular da
  aynı araca eşlenir.
- **Dış asistan bağlantısı (MCP)** çalışır: ChatGPT ya da Claude gibi bir
  asistan aynı salt okunur araçları çağırır. Yanıtı o asistan kendi
  sağlayıcısıyla yazar; bizde kredi harcanmaz.
- **Kural tabanlı vardiya önerisi** ("Plan öner") yapay zekâ kullanmaz ve her
  zaman çalışır.

Sağlayıcı gerektiren işler kapalı görünür:

| İş | Sağlayıcı yokken |
| --- | --- |
| Hazır sorulara uymayan serbest soru | Asistan hazır soruları önerir (kredisiz). |
| Belge okuma (eklenen .txt, .csv, .md, .json) | Ekleme düğmesi açıklamayla devre dışı. |
| Fotoğraf ya da PDF ile soru (`POST /ai/runs/file`) | `403 AI_FEATURE_OFF`; `fileQuestions.types` boş gelir. |
| Vardiya önerisinin açıklaması (`POST /ai/shift-explain`) | `403 AI_FEATURE_OFF`. |
| Fatura okuma (`AiService.spendFor(..., 'INVOICE_READ', ...)`) | `403 AI_FEATURE_OFF`. |

## Sürücüler

| `AI_DRIVER` | Ne yapar |
| --- | --- |
| `none` (varsayılan) | Sağlayıcı yok. `available=false`, model listesi boş. |
| `fake` | Test ve geliştirme için. Hiçbir yere bağlanmaz, girdiye göre hep aynı yanıtı verir. Üç model sunar: Dengeli (×1, önerilen), Hızlı (×0,5), Derin (×3). `NODE_ENV=production` iken açılmaz (sunucu başlamaz). |

| `claude`, `openai`, `xai`, `gemini` (u-ai) | Platform anahtarıyla gerçek sağlayıcı. İstemci, müşterinin kendi anahtarındaki istemcinin aynısıdır (`own-key/providers.ts`: sabit adres, yönlendirme yok, boyut ve süre sınırı). |

Gerçek sürücünün ortam değişkenleri:

| Değişken | Zorunlu | Anlamı |
| --- | --- | --- |
| `AI_API_KEY` | hayır (panelde anahtar yoksa evet) | Platformun sağlayıcı anahtarı. Biçimi sürücüyle uyuşmazsa sunucu başlamaz. Koda, günlüğe, yanıta yazılmaz. **Tek kaynak (k4-sadakat):** Platform > Yapay zekâ panelinde bu sağlayıcı için mühürlü ve açık bir anahtar varsa sürücü onu kullanır (en geç 30 sn içinde geçerli olur); yoksa bu değişkeni. Panel kullanılmıyorsa kurulum asistanı da aynı değişkeni okur (`POS_ONBOARDING_AI_ENABLED=true` iken). Kural `apps/api/src/ai/platform-key.ts`'te. İkisi de yoksa serbest soru "platform yapılandırması" hatasıyla, kredi düşmeden döner. |
| `AI_MODELS` | hayır | Virgüllü model listesi; ilki varsayılan. Boşsa sağlayıcının önerilen modelleri. |
| `AI_TASK_MODELS` | hayır | Görev varsayılanı (`INVOICE_READ=…,SHIFT_EXPLAIN=…`); hesabın kendi görev sırası varsa o geçerlidir. |
| `AI_MODEL_CREDITS` | hayır | Model başına kredi çarpanı (`model=1.5`). Boşsa öneri sınıfından: ucuz 0,5, orta 1, pahalı 3. |
| `AI_TIMEOUT_MS` | hayır | Yanıt süresi sınırı (1000–300000 ms; varsayılan 90000). |

### Modelleri yönetim panelinden sunmak (`AI_PANEL_CATALOG=on`)

Açıkken `AI_DRIVER=none` kalabilir: asistanın modelleri Platform > Yapay zekâ sayfasındaki "Asistan ve belge okuma" kataloğundan gelir. Yönetici modeli kayıtlı anahtarın listesinden seçer, müşteri açık modellerden birini kendisi seçer. Kredi çarpanı katalogda durur; OpenAI modellerinde liste fiyatına göre önerilir (`apps/api/src/platform/ai-prices.ts`), fiyat değişince o tablo elle güncellenir. Kayıt değişince liste yeniden kurulur.

Dış bağlantısı kapalı deneme sunucusunda `DEMO_EGRESS_AI=on` yalnız yapay zekâ sağlayıcılarının sabit adreslerini (443) açar; öteki adresler kapalı kalır (`apps/api/src/common/demo-egress.ts`). Kapalıyken anahtar testi `CLOSED` döner.

Kredi akışı (platform sürücüsü):

1. Sağlayıcıya gitmeden önce tahmini kredi (metin uzunluğu ÷ 4 + en çok çıktı) hesap kilidi altında `ai_call_holds` tablosunda ayrılır. Ayrılan tutar bakiyeden ve kişi sınırından düşülmüş görünür; aynı anda gelen istekler bakiyeyi aşamaz.
2. Başarıda ayırma kapanır ve sağlayıcının döndürdüğü gerçek girdi/çıktı birimleriyle hesaplanan kredi tek bir kullanım hareketi olarak yazılır (ay, ayırmanın ayıdır).
3. Sağlayıcı hatasında ya da zaman aşımında ayırma geri bırakılır; kredi düşmez, konuşmaya yazılmaz, kullanıcı `502 AI_PROVIDER_<kod>` ve "kredi düşülmedi" metnini görür. Soru, geçmiş ve belge modele sığmazsa kod `AI_PROVIDER_CONTEXT_LIMIT` olur. Sunucu çökerse ayırma 10 dakikada kendiliğinden düşer. Arka planda yürüyen soru (`POST /ai/runs`) hatayı işin durumuna yazar; ayrıntı `docs/sozlesme/asistan-arka-plan.md`.

## Arayüz

```ts
interface AiProvider {
  readonly driver: string;
  readonly available: boolean;          // serbest metin üretebilir mi
  models(): AiModel[];                  // anahtar, ad, sağlayıcı, hız (1–3), kredi çarpanı, önerilen mi, açıklama
  complete(input: AiCompletionInput): Promise<AiCompletion>;
  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead>;
  readsPdf?: boolean;                   // soruyla birlikte PDF okuyabilir mi
  askDocument?(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer>;
  countDocument?(input: AiDocumentQuestionInput): Promise<number | null>;
}
```

`readDocument` belgeden alan okur (şimdilik yalnız `kind: 'INVOICE'`): girdi
model, dosya adı, MIME türü ve dosyanın baytları; çıktı serbest JSON ve
birimler. Uygulama JSON'u doğrulayıp kendi biçimine çevirir
(`docs/e-belge-entegrator.md`, `INVOICE_READER_DRIVER=ai`).

`complete` girdisi: seçilen model, Türkçe sistem yönergesi, konuşmanın son
mesajları, varsa eklenen belgenin metni ve gerekiyorsa araçların ürettiği
hazır veri (JSON). Çıktı: yanıt metni, kullanılan model ve sağlayıcının
saydığı girdi/çıktı birimleri. Kredi bu birimlerden hesaplanır.

`askDocument` fotoğraf ya da PDF ile sorulan soruyu yanıtlar; yöntem yoksa özellik
kapalıdır. Girdi yönerge, soru, model, derinlik, çıktı sınırı ve dosyadır; sohbet
geçmişi ve işletme verisi gitmez. `countDocument` PDF'in girdi birimini ücretsiz
sayar; sayamayan sağlayıcı `null` döner.

En yüksek tutar soru gönderilmeden hesaplanır (`file-question.ts`): fotoğraf 4.000,
PDF sayfası 8.000 birim, yönerge ile sorunun bayt sayısı ve sağlayıcıya gönderilen
çıktı sınırı. Kişi onaylar, tutarın tamamı ayrılır; sağlayıcı daha çok birim saysa da
onaylanandan fazlası düşmez, aradaki maliyet platformundur. Ekran için:
`docs/sozlesme/asistan-dosya-sorusu.md`.

## Yeni sağlayıcı bağlamak

1. `apps/api/src/ai/` altında `AiProvider`'ı uygulayan bir sınıf yazın.
   Anahtarı ortam değişkeninden okuyun; kod, depo ya da veritabanında
   tutmayın.
2. `aiProviderFromEnv` içine yeni bir `AI_DRIVER` değeri ekleyin.
3. Modelleri `models()` ile verin. Kredi çarpanını o modelin maliyetine göre
   seçin: çarpan 1, "Dengeli" modelin kredisidir.
4. Asistan yalnızca araçların ürettiği veriyi bağlam olarak verir; sağlayıcıya
   veritabanı ya da yazma yetkisi verilmez. Sağlayıcı yanıtında yalnızca bu
   veriye dayanmalıdır (sistem yönergesi bunu söyler).
5. Kişisel veri sağlayıcıya gider. Sözleşmede verinin eğitimde
   kullanılmadığını ve saklama süresini kontrol edin; gizlilik metnini buna
   göre güncelleyin.

## Kredi

- Her hesap, modül açıkken ay başında (Türkiye saatiyle) **500 ücretsiz
  kredi** alır. Kullanılmayan ücretsiz kredi ay sonunda düşer, devretmez.
  Ek kredi (ileride satın alınacak) devreder; bu aşamada ek kredi satışı yoktur.
- Bir yanıtın kredisi: her başlayan 400 birim (girdi + 3 × çıktı) bir kredi,
  modelin çarpanıyla çarpılır; en az 1.
- Yapay zekâ yöneticisi kişi başı aylık sınır koyabilir (aşınca `429
  AI_USER_LIMIT`). Bakiye bitince `402 AI_CREDITS_EXHAUSTED`. Hazır sorular
  ikisinden de etkilenmez.
- Kalan kredi uyarı eşiğinin (varsayılan %20) altına inince ve bitince yapay
  zekâ yöneticilerine ayda bir bildirim gider.
- Bütün hareketler `ai_credit_entries` defterindedir; Yapay zekâ › Kredi
  sekmesinde süzülür ve CSV/Excel olarak indirilir.
