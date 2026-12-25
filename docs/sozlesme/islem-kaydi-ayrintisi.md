# İşlem kayıtlarında eski ve yeni değer

Sunucu tarafı hazır; ekran yapılacak (İşlem geçmişi). Bugünkü alanlar değişmedi, eskiden yazılmış kayıtlar da okunur.

## Yetenek bayrağı

`GET /audit-trail` satırında `changes` alanı var (değişiklik yoksa boş liste). Eski sunucuda alan hiç gelmez.

## Uç

`GET /audit-trail` (izin `AUDIT_VIEW`, bütün hesap kapsamı). Süzgeçler bugünkü gibidir. Her satıra eklenenler:

| Alan | Anlamı |
|---|---|
| `changes[]` | Değişen alanlar, eski ve yeni değeriyle |
| `changesTotal` | Değişen satır sayısı, saklanmayanlar dahil. Toplu işlemde en çok 200 satır saklanır; `changes` uzunluğundan büyükse farkı "ve N satır daha" yazılır |

`changes` satırı:

| Alan | Anlamı |
|---|---|
| `field`, `label` | Alan kodu ve istek dilinde adı |
| `kind` | `money` (kuruş), `rateBp` (on binde; 1000 = %10), `percent`, `number`, `bool`, `date`, `list`, `text`, `code` |
| `item` | Değişen satır: ürün, seçenek, rol, izin ya da fatura kalemi. Kaydın kendisi değiştiyse `null` |
| `branchId`, `branchName`, `channel` | Şubeye ya da kanala özel değer (`DELIVERY` paket) |
| `from`, `to` | Eski ve yeni ham değer; `null` boş demektir. Tabloda olmayan alanda `label` alan kodunun kendisidir ve değer nesne olabilir; ekran nesneyi olduğu gibi yazmamalı |
| `fromText`, `toText` | Sabit kodun okunur adı (ör. `PERCENT` için "Yüzde"); doluysa ham değerin yerine gösterilir |

Örnek, `GET /audit-trail?action=pos.prices_bulk_updated&limit=1`:

```json
{
  "items": [{
    "id": "11111111-1111-4111-8111-111111111111", "action": "pos.prices_bulk_updated", "label": "Satış ekranı fiyatları toplu değişti",
    "meta": { "updated": 1 }, "createdAt": "2026-05-01T09:00:00.000Z",
    "changes": [{ "field": "price", "label": "Fiyat", "kind": "money", "item": "Çay", "branchId": null, "branchName": null, "channel": null, "from": 2500, "to": 2600, "fromText": null, "toText": null }],
    "changesTotal": 1
  }],
  "nextBefore": null
}
```

## Neler yazılır

- **Fiyat:** ürün kartı, paket fiyatı, toplu değişiklik ve geri alması, dosyadan fiyat, şube farkını merkeze döndürme, fiyat versiyonu, ileri tarihli fiyat (`meta.effectiveFrom` başlangıç zamanı), seçenek fiyatı. Şube fiyatında `null` merkez fiyatı demektir.
- **İndirim:** indirim türü, rol sınırları, genel kurallar, onay kuralları, promosyon.
- **Rol:** izin izin kapsam (`field: "permission"`; `from: null` eklenen, `to: null` kaldırılan izin), kişinin rolü, durumu ve birimleri.
- **Ödeme yöntemi:** yöntemin tanımı; alınmış ödemenin yöntemi değişince yeni `pos.payment_corrected` kaydı (`entityId` adisyon, `meta.number` adisyon no). Teslim edilmiş paketin ödemesi düzeltilince `pos.delivery_payment_fixed` (`field: "paymentMethod"`).
- **Sadakat:** program ve şube programı kuralları (`earnRateBp`, `minSpend`, `discountFrequency`…), kademeler (`item` kademe adı; `tierThreshold`, `tierRateBp`, `minSpend`, `tierCap`).
- **Stok:** şubeye özel kritik ve azami seviye (`critical`, `max`, `branchId` dolu); transfer fiyat kuralı (`markupBp`, maliyet yetkisi olmayana gelmez).
- **Fatura:** başlık alanları ve kalemler. Eklenen kalemde `from`, çıkarılanda `to` boştur.
- **Vardiya kuralları** (`planning_rule.updated`): `minRestHours`, `restMode`, `maxConsecutiveDays`, `consecutiveMode`, `weeklyMode` (kipler `kind: "code"`; metni "Uyar" ya da "Engelle").
- **İzin ayarı** (`leave.settings_updated`): `rejectReasonRequired`. Hazır izin hakkı ve izin türü ayarlarının eski değeri yazılmaz.
- **Çalışma bölümü:** `department.updated` (`name`, `sortOrder`), `department.archived` ve `department.restored` (`archived`). `meta.name` bölümün bugünkü adıdır.
- **Giriş kaydı** (`attendance.updated`): `clockInAt`, `clockOutAt`, `department` (bölümün adı; `null` bölümsüz).
- **Görevde merkez onayı** (`task.approval_changed`): `approvalRequired`.
- **Denetim itirazı kararı** (`inspection.appeal_decided`): `scorePct` ve `passed`; itiraz reddedilince ikisi de gelmez.
- **Eğitim puanı** (`training.session_scored`): `score`; `item` katılan kişidir.

İzin adı (`item`) ve işlem adı (`label`) işlem listesindeki gibi Türkçe gelebilir; ekran kendi sözlüğünden çevirir.

## Maliyet

Bütün şubelerde stok değerini göremeyen kişiye stok, üretim ve satın alma maliyeti; bunun yanında bütün hesabın finansını da göremiyorsa alış faturası, irsaliye, bunların itirazı, gelen e-Fatura ve okunan faturanın tutarları gelmez. Alan hem `changes` hem `meta` içinden, hem de dosyadan çıkarılır; ekran "gizlendi" yazmak zorunda değildir. Satış faturasının tutarları gizlenmez.

## İzin nedeni

Bütün hesabın izinlerini göremeyen kişiye (`LEAVE_APPROVE` ya da `LEAVE_MANAGE` hesap kapsamında yok) `leave.*` kayıtlarının `meta.type` ve `meta.note` alanları gelmez; dosyada da yoktur. Kişi, tarih ve karar kalır. Ret nedeni işlem kaydına hiç yazılmaz.

## Eğitim puanı

Bütün hesabın personel dosyasını göremeyen kişiye (`PERSONNEL_VIEW` ya da `PERSONNEL_MANAGE` hesap kapsamında yok) `training.*` kayıtlarının puanı gelmez; dosyada da yoktur. Kişinin adı ve oturum kalır.
