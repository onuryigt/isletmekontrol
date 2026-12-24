# Vade, açık adisyon, gelmeyen kişi ve toplu okuma bildirimi: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni uç yoktur. Bugünkü ekran aynen çalışır: bildirimler zilde ve telefonda görünür. Kalan ekran işi aşağıdaki iki bağlantı, bir anahtar ve etiketlerdir.

**Yetenek bayrağı:** `GET /reminder-settings` yanıtındaki `defaults.noShowEnabled` alanının varlığıdır. Alan yoksa sunucu eskidir; 2. bölümdeki anahtar gösterilmez.

## 1. Yeni bildirim türleri

`GET /notifications` satırları (öteki alanlar değişmedi):

| `kind` | Kime | `entityType` / `entityId` | `link` |
|---|---|---|---|
| `FINANCE_INVOICE_DUE` | Faturanın şubesinde `FINANCE_VIEW` olan | `INVOICE` / fatura | `/panel/finans/faturalar?belge=<fatura>` |
| `FINANCE_INVOICE_BATCH_READ` | Yalnız partiyi başlatan (partiyi hâlâ görebiliyorsa) | yok | `/panel/finans/toplu-fatura-okuma?parti=<parti>` |
| `ATTENDANCE_NO_SHOW_TEAM` | Şubede `ATTENDANCE_MANAGE` olan | `BRANCH` / şube | `/panel/gec-kalanlar` |
| `POS_OPEN_TICKETS` | Şubede `POS_MANAGE` olan | `BRANCH` / şube | `/panel/satis-ekrani/kasa?sube=<şube>` |

```json
{ "kind": "FINANCE_INVOICE_DUE", "title": "Ödeme vadesi: Hal Sebze",
  "body": "HAL-12 numaralı alış faturası: kalan ₺70,00 12.03.2027 tarihinde ödenecek (fatura toplamı ₺120,00).",
  "entityType": "INVOICE", "entityId": "uuid", "link": "/panel/finans/faturalar?belge=uuid" }
{ "kind": "FINANCE_INVOICE_BATCH_READ", "title": "Toplu fatura okuma bitti: Pazartesi", "body": "18 belge okundu, 2 belge okunamadı.",
  "entityType": null, "entityId": null, "link": "/panel/finans/toplu-fatura-okuma?parti=uuid" }
{ "kind": "ATTENDANCE_NO_SHOW_TEAM", "title": "Mesaiye gelmeyen: 2 kişi", "body": "Merkez · 10.03.2027: Ali (08:00–12:00), Can (14:00–22:00)." }
{ "kind": "POS_OPEN_TICKETS", "title": "Gün bitti, 2 adisyon açık kaldı: Merkez", "body": "Ödenmemiş kalan ₺220,00. Adisyonlar: #41 Masa 4, #45." }
```

Metinler alıcının dilinde gelir, ekran çevirmez.

**Zilde yapılacak** (`NotificationBell` tür eşlemesi; bugün ilk satır doğru, ötekiler yanlış ya da bağlantısız açılır):

- `FINANCE_INVOICE_DUE`: bugünkü `FINANCE_INVOICE_` kuralı faturayı açar, iş yok.
- `FINANCE_INVOICE_BATCH_READ`: bugün fatura listesini açar. `link` `^/panel/finans/toplu-fatura-okuma\?parti=<uuid>$` biçimindeyse o açılmalı; bu denetim `FINANCE_INVOICE_` kuralından önce yazılır.
- `ATTENDANCE_NO_SHOW_TEAM`: `/panel/gec-kalanlar`.
- `POS_OPEN_TICKETS`: `/panel/satis-ekrani/kasa?sube=<entityId>`; `entityType` `BRANCH` değilse `/panel/satis-ekrani/kasa`.

`GET /notifications/preferences`: iki `FINANCE_*` türü ve `POS_OPEN_TICKETS` "Gider ve kasa" (`FINANCE`), `ATTENDANCE_NO_SHOW_TEAM` "Mesai, mola ve onaylar" kategorisindedir. "Gider ve kasa" artık `FINANCE_VIEW` ya da `INVOICE_CREATE` izni olana da gösterilir. Bu kategorinin açıklamasına "vadesi yaklaşan alış faturaları, gün bitince açık kalan adisyonlar ve toplu okuma sonucu" eklenmelidir; açıklama ekran sözlüğünde anahtar olduğundan sunucu metni ve sözlük birlikte değişir.

## 2. Ayarlar

**Vade:** yeni ayar yoktur. `PUT /finance/control-settings` içindeki `dueReminderDays` (0-14, varsayılan 0: vade günü) artık alış faturasını da kapsar. Alanın adı "Taksit, ödeme sözü ve alış faturası vadesinden kaç gün önce" olmalıdır.

**Gelmeyen kişi:** `PUT /reminder-settings/:businessId` isteğe bağlı `noShowEnabled` alır (`BUSINESS_UPDATE`):

```json
{ "noShowEnabled": false }
```

```json
{ "businessId": "uuid", "customized": true, "updatedAt": "2027-03-10T09:00:00.000Z", "policy": { "notStartedEnabled": true, "notStartedMinutes": 15, "noShowEnabled": false } }
```

(`policy` bütün alanları taşır; örnekte kısaltıldı.) Alan hiç gönderilmediyse `notStartedEnabled` değerini izler: bugünkü ekranda "giriş yapılmadı" bildirimini kapatan bunu da kapatmış olur. Bir kez gönderilince iki anahtar ayrılır. Ekran alanı yalnız kullanıcı bu anahtara dokunduysa göndermelidir.

Toplu okuma ve açık adisyon bildiriminin ayrı ayarı yoktur; kişi kategoriyi ya da türü kapatır.

## 3. Kurallar

- **Fatura:** onaylı, iade olmayan, kalanı olan alış faturası. Bildirim ayarlanan günden vadeye kadar ilk fırsatta bir kez gider; geç onaylanan fatura kaçmaz, vadesi geçene gitmez. Vade değişirse yeni vade için bir kez daha gider. Süren ödeme planındaki fatura taksitinden bildirilir. Şubeler arası belge için gitmez. Onay bekleyen ödeme kalandan düşülmez.
- **Toplu okuma:** okunacak belge kalmayınca bir kez. Yeniden okuma ikinci bildirim göndermez. Sunucu okurken kapanırsa zamanlayıcı partiyi sürdürür; üç denemede okunamayan belge `FAILED` olur.
- **Gelmeyen kişi:** iş gününün bitişinden 60 dakika sonra, geceyi aşan vardiyada vardiya bitince. Sonradan gelen, izinli olan ve hesaptan ayrılan yazılmaz. Saatlik izin yalnız vardiyayı bütünüyle kapsıyorsa kişiyi izinli sayar. Şubede o gün dahil son 14 iş gününde hiç mesai girişi yoksa bildirim gitmez, ilk giriş yapılan günden itibaren kendiliğinden başlar; `noShowEnabled` açıkça `true` gönderilmişse girişe bakılmadan gider. "Henüz giriş yapmadı" bildirimi vardiya başında ayrıca gitmeyi sürdürür.
- **Açık adisyon:** iş gününün bitişinden 60 dakika sonra; o günün kasası hâlâ açıksa 6 saat sonra. Tutar ödenmemiş kalandır, alınmış ve ertesi güne taşınan kısım yazılmaz. Tutarı yalnız `POS_REPORTS_VIEW` izni olan görür, ötekine "Adisyonlar: #41. Tahsil edip kapatın ya da iptal edin." gelir. Teslim günü gelmemiş ileri tarihli sipariş açık kalmış sayılmaz, teslim günü bitince sayılır; çevrimiçi ödenmiş siparişin tutarı kalana girmez. Bir adisyon bir kez bildirilir; kapanıp yeniden açılır ve yine kalırsa yeniden.

`GET /notice-log` (bildirim günlüğü) `kinds` listesine `NO_SHOW` ("Mesaiye gelmedi") ve `OPEN_TICKET` ("Gün bitti, adisyon açık kaldı") eklendi. Etiketler sunucudan Türkçe gelir; ekran öbür türler gibi kendi sözlüğünden çevirir.

## 4. Hata kodları

| Durum | Ne zaman |
|---|---|
| `400` | `noShowEnabled` doğru/yanlış değil, `dueReminderDays` 0-14 dışında |
| `403` | `BUSINESS_UPDATE` (hatırlatma) ya da `FINANCE_APPROVE` (vade günü) o işletmede yok |
| `404` | İşletme bu hesapta yok ya da arşivde |

## 5. Çalışma

Bildirimler var olan zamanlayıcılardan gider: `FINANCE_JOBS_INTERVAL_MINUTES` (vade, yarım kalan okuma), `SCHEDULED_NOTICES_INTERVAL_MINUTES` (gelmeyen kişi), `POS_TILL_WARN_INTERVAL_MINUTES` (açık adisyon). Yeni ortam değişkeni yoktur.
