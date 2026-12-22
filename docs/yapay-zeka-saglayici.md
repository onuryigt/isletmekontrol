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
| Vardiya önerisinin açıklaması (`POST /ai/shift-explain`) | `403 AI_FEATURE_OFF`. |
| Dosyaya soru (`POST /ai/file-questions`) | `403 AI_FEATURE_OFF`, neden `NO_PROVIDER`. |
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
| `AI_PDF_COUNT_VERIFIED` | hayır | `true` yalnız `AI_DRIVER=claude` ile kabul edilir ve PDF'e soruyu açar. Varsayılan kapalıdır; aşağıdaki "PDF neden kapalı" bölümünü okumadan açmayın. |

Kredi akışı (platform sürücüsü):

1. Sağlayıcıya gitmeden önce tahmini kredi (metin uzunluğu ÷ 4 + en çok çıktı) hesap kilidi altında `ai_call_holds` tablosunda ayrılır. Ayrılan tutar bakiyeden ve kişi sınırından düşülmüş görünür; aynı anda gelen istekler bakiyeyi aşamaz.
2. Başarıda ayırma kapanır ve sağlayıcının döndürdüğü gerçek girdi/çıktı birimleriyle hesaplanan kredi tek bir kullanım hareketi olarak yazılır (ay, ayırmanın ayıdır).
3. Sağlayıcı hatasında ya da zaman aşımında ayırma geri bırakılır; kredi düşmez, konuşmaya yazılmaz, kullanıcı `502 AI_PROVIDER_<kod>` ve "kredi düşülmedi" metnini görür. Sunucu çökerse ayırma 10 dakikada kendiliğinden düşer.

## Arayüz

```ts
interface AiProvider {
  readonly driver: string;
  readonly available: boolean;          // serbest metin üretebilir mi
  models(): AiModel[];                  // anahtar, ad, sağlayıcı, hız (1–3), kredi çarpanı, önerilen mi, açıklama
  complete(input: AiCompletionInput): Promise<AiCompletion>;
  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead>;
  askDocument?(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer>;   // dosyaya soru
  countDocument?(input: AiDocumentQuestionInput): Promise<AiDocumentCount>;  // aynı isteğin girdi birimi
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

`askDocument` bir fotoğraf ya da PDF hakkındaki tek soruyu yanıtlar; istekte
yalnız yönerge, soru ve dosya bulunur. Yanıt çıktı sınırında kesildiyse
`truncated` döner. `countDocument` aynı isteği göndermeden birimlerini sayar.
`askDocument` yoksa dosyaya soru, `countDocument` yoksa yalnız PDF kapalıdır.

## Dosyaya soru

Kullanıcı bir dosya hakkında soru sorar ve harcanabilecek en çok krediyi
önceden onaylar. Kurallar `apps/api/src/ai/file-question.service.ts` içindedir.

1. **Denetim** (`POST /ai/file-questions`): dosya gönderilmez, yalnız özeti
   (SHA-256), boyutu ve türü gelir. Sağlayıcıya gidilmez, kredi ayrılmaz.
   Yanıttaki `maxCredits` azami tutardır; onay `ai_call_holds` tablosunda
   `quoted` durumunda 10 dakika bekler.
2. **Çalıştırma** (`POST /ai/file-questions/:id/run`): dosya, soru ve onaylanan
   tutar gelir. Bir bayt bile farklıysa `409 AI_APPROVAL_MISMATCH`. Dosya
   denetlenir, onay tek kazananla `reserved` olur, sağlayıcıya bir kez gidilir.
   Yanıt, mesajlar ve tek kullanım hareketi (`call:<onay>`) aynı işlemde
   yazılır. Düşen kredi gerçek kullanımdır, onaylanan tutarı aşamaz.
3. **Durum** (`GET /ai/file-questions/:id`): bağlantı koptuğunda sonuç buradan
   okunur. `FAILED` ve `EXPIRED` için kredi düşmemiştir.

Azami tutar = girdi bütçesi + 3 × çıktı sınırı, 400'e bölünüp yukarı
yuvarlanır ve modelin çarpanıyla çarpılır. Girdi bütçesi fotoğrafta 4 000,
PDF'te 40 000 birimdir (5 sayfa × 8 000); üstüne yönergenin ve sorunun bayt
sayısı eklenir. Çıktı sınırı düşünme dahil 2 048 birimdir. Bütçeler tahmindir:
yayından önce gerçek fiş, fatura ve sözleşmelerle model başına ölçülmelidir.

- Dosya yalnız bellekte durur; diske, günlüğe ya da veritabanına yazılmaz.
  Fotoğraf en çok 1 568 piksele küçültülüp JPEG olarak yeniden yazılır (konum
  bilgisi kalmaz). Sınırlar: 8 MB, 50 megapiksel, kısa kenar en az 32 piksel.
- Küçük bir JPEG binlerce taramayla sunucuyu dakikalarca meşgul edebilir: 100
  taramadan fazlası çözülmeden `AI_FILE_UNREADABLE` alır. Sunucu başına aynı
  anda en çok iki fotoğraf çözülür; parola özeti aynı iş parçacıklarını kullanır.
- Dosyası denetlenen onay aynı sunucuda `RUNNING` görünür ve ikinci çalıştırma
  `409 AI_APPROVAL_RUNNING` alır. Dosya reddedilirse onay yeniden `QUOTED` olur.
- Yalnız platform sağlayıcısı kullanılır. Hesabın kendi anahtarı etkinse
  özellik kapalıdır (`OWN_KEY`).
- Dosya sorusu ve yanıtı konuşmada görünür ama sonraki soruların geçmişine
  girmez; yeni soru için dosya ve onay yeniden gerekir.
- Kişi başına 15 dakikada 30 denetim ve 20 çalıştırma yapılabilir. Sayaç sunucu
  başınadır; birden çok sunucuda sınır o kadar katına çıkar.

### PDF neden kapalı

PDF'in kaç birim tutacağı dosyadan güvenle bilinemez. Bu yüzden PDF yalnız,
soru gönderilmeden önce sağlayıcının birim sayma ucuyla denetlenebiliyorsa
sunulur. Claude için istek yazıldı (`/v1/messages/count_tokens`), ama gerçek
sağlayıcıyla denenmedi. Açmadan önce gerçek anahtarla şunlar doğrulanmalıdır:
uç PDF belge bloğunu kabul ediyor, sayım ücretsiz, dönen sayı aynı isteğin
kullanımındaki girdi birimiyle uyuşuyor. Sonra `AI_PDF_COUNT_VERIFIED=true`
verilir. OpenAI, xAI ve Gemini'de PDF kapalıdır; fotoğraf hepsinde çalışır.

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
