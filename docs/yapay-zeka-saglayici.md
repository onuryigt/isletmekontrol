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
| Fatura okuma (`AiService.spendFor(..., 'INVOICE_READ', ...)`) | `403 AI_FEATURE_OFF`. |

## Sürücüler

| `AI_DRIVER` | Ne yapar |
| --- | --- |
| `none` (varsayılan) | Sağlayıcı yok. `available=false`, model listesi boş. |
| `fake` | Test ve geliştirme için. Hiçbir yere bağlanmaz, girdiye göre hep aynı yanıtı verir. Üç model sunar: Dengeli (×1, önerilen), Hızlı (×0,5), Derin (×3). `NODE_ENV=production` iken açılmaz (sunucu başlamaz). |

Gerçek bir sağlayıcı istemcisi bu aşamada **yazılmadı**: anahtar, SDK ya da
dışarıya giden istek yoktur.

## Arayüz

```ts
interface AiProvider {
  readonly driver: string;
  readonly available: boolean;          // serbest metin üretebilir mi
  models(): AiModel[];                  // anahtar, ad, sağlayıcı, hız (1–3), kredi çarpanı, önerilen mi, açıklama
  complete(input: AiCompletionInput): Promise<AiCompletion>;
  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead>;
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
