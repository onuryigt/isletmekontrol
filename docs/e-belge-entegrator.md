# Gelen e-Fatura entegratörü ve belge okuyucu

55. aşama gelen e-Faturaları ve belgeden okumayı sağlayıcıdan bağımsız iki
arayüzle kurar. Bu depoda **gerçek bir entegratör istemcisi ya da okuyucu
yoktur**; varsayılan sürücüler "bağlı değil" der, testler sahte sürücüyle
çalışır. Gelen e-Fatura entegratör olmadan da **UBL-TR XML dosyası
yüklenerek** alınır; bu yol gerçek ve sağlayıcısızdır.

Abonelik faturalarını kesmek için entegratör seçimi ayrı bir konudur:
`docs/e-arsiv-entegrator.md`.

## Gelen e-Fatura: `EInvoiceProvider`

Dosya: `apps/api/src/finance/e-belge/einvoice-provider.ts`.

```ts
interface EInvoiceProvider {
  readonly key: string;   // ayarda saklanan anahtar, ör. "FAKE"
  readonly label: string; // ekranda görünen ad
  testConnection(creds): Promise<{ ok: boolean; message: string }>;
  listIncoming(creds, since: Date | null, limit: number): Promise<{ uuid: string; xml: string }[]>;
}
```

- `creds`: kullanıcı adı, şifresi çözülmüş parola ya da API anahtarı ve
  işletmenin VKN'si. Parola yalnızca sürücüye verilir; hiçbir yere yazılmaz,
  günlüğe düşmez.
- `testConnection` başarısızsa kullanıcıya gösterilecek **açık bir neden**
  döner (ör. "Entegratör kullanıcı adını ya da parolayı kabul etmedi.").
  Gizli bilgi içermemelidir.
- `listIncoming` UBL-TR XML'leri döner. Uygulama her belgeyi yerel
  okuyucuyla okur, alıcı VKN'si işletmeninkiyle uyuşmayanı almaz, aynı
  ETTN'yi ikinci kez yazmaz. Sürücü hata verirse `EInvoiceProviderError`
  fırlatır; mesajı kullanıcıya gösterilir.

Sürücüyü `EINVOICE_DRIVER` seçer (virgülle birden fazlası verilebilir):

| Değer | Ne yapar |
| --- | --- |
| `none` (varsayılan) | Entegratör yok; ekranda yalnızca XML yükleme. |
| `fake` | Testler ve geliştirme: bellekteki örnek belgeleri verir, ağa çıkmaz. |

Entegratör parolası `EINVOICE_SECRET_KEY` (en az 32 karakter; yoksa
`JWT_SECRET`) ile AES-256-GCM şifrelenir. Anahtar değişirse kayıtlı parolalar
çözülemez; ayardan yeniden girilmesi gerekir.

### Gerçek bir entegratör eklemek

1. `EInvoiceProvider` uygulayan bir sınıf yazın (ör.
   `finance/e-belge/providers/<ad>.ts`). Yalnızca HTTPS kullanın, zaman aşımı
   koyun, yanıttaki hata kodlarını Türkçe ve açık bir nedene çevirin.
2. `einvoiceProvidersFromEnv` içine yeni bir değer ekleyin (ör.
   `EINVOICE_DRIVER=none,<ad>`). Ayar ekranındaki seçim listesi kayıtlı
   sürücülerden gelir.
3. Entegratörün test ortamına karşı birim testi yazın; e2e testler `fake`
   sürücüyle kalır. Gerçek kimlik bilgisi depoya girmez.
4. Zamanlanmış alma istenirse mevcut "Yenile" servisini (`sync`) bir iş
   kuyruğundan çağırın; bu aşamada alma elle ve bildirimlidir.

## Belgeden okuma: `InvoiceReader`

Dosya: `apps/api/src/finance/e-belge/invoice-reader.ts`.

```ts
interface InvoiceReader {
  readonly driver: string;
  readonly enabled: boolean;
  read(input: { fileName: string; mimeType: string; bytes: Buffer }): Promise<InvoiceDraft>;
}
```

- `InvoiceDraft` fatura formunun dolduracağı taslaktır (belge no, tarih,
  vade, tedarikçi adı ve VKN, kalemler, beklenen toplam, uyarılar). Okuyucu
  **hiçbir şey kaydetmez**; kullanıcı formda kontrol edip kaydeder.
- Okuyamazsa `InvoiceReaderError` fırlatır; mesajı kullanıcıya gösterilir.
- e-Fatura XML'i okuyucuya hiç gitmez; her zaman yerel UBL-TR okuyucusuyla
  okunur.

Sürücüyü `INVOICE_READER_DRIVER` seçer:

| Değer | Ne yapar |
| --- | --- |
| `none` (varsayılan) | Okuyucu bağlı değil; formdaki "Belgeden oku" düğmesi kapalıdır. |
| `fake` | Testler: dosyadan bağımsız sabit bir taslak döner. |

### 56. aşama: yapay zekâ okuyucusu

Yapay zekâ ile okuma bu arayüze yeni bir sürücü olarak bağlanır:

1. 56. aşamanın AI sağlayıcısını saran bir `InvoiceReader` yazın; çıktıyı
   `InvoiceDraft`'a çevirin (tutarlar kuruş, birim fiyat kuruşun iki
   ondalığına kadar, KDV oranı yüzde).
2. `invoiceReaderFromEnv` içine yeni bir değer ekleyin (ör.
   `INVOICE_READER_DRIVER=ai`) ya da sağlayıcı açıksa onu seçin.
3. Kota ve kredi düşümü sürücünün içinde yapılır; okuma başarısızsa kredi
   düşülmemelidir.
4. Okunan kalemler yine satır eşleşmelerinden geçer; kullanıcı kaydedene
   kadar hiçbir şey yazılmaz.
