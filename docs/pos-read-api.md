# Şubeye özel POS okuma anahtarı

## Kurulum

1. `20270301002900_pos_read` geçişini uygulayın ve Prisma Client üretin. Yeni POS anahtarları `ikpos_` ön eki kullanır. Eski sürümde çalışan sunucular bunları reddeder.
2. Satış ve kasa, POS ve Veri API'si modüllerini açın. Hesap sahibi veya hesap düzeyinde `API_MANAGE` yetkisi olan kullanıcı panelde **Ayarlar → API ve dış bağlantılar → Anahtar oluştur** yolunu izler.
3. **Yalnızca POS okuma** seçeneğini işaretleyin. En az bir açık şube seçin. Yeni şubeler kendiliğinden eklenmez. İsteğe bağlı bitiş tarihi belirleyin. Bir kez görünen anahtarı sunucunuzun gizli değer deposuna alın. Tarayıcıya, mobil uygulamaya veya URL'ye gömmeyin.
4. Panelde anahtarın altında listelenen şube kimliğini alın. Kullanım sekmesinde yanıtları izleyin. İptal edilen anahtar sonraki istekte 401 alır. Kapsam değişikliği için yeni anahtar oluşturun ve eskisini iptal edin.

Yönetim çağrıları oturumla yapılır. `POST /api-access/keys` gövdesinde `name`, `scope: "POS_READ"`, `branchIds` ve isteğe bağlı `expiresAt` bulunur. İptal için `POST /api-access/keys/{id}/revoke` kullanılır. Mevcut `READ` ve `READ_WRITE` anahtarları POS uçlarına erişemez. POS anahtarı aşağıdaki dört GET yoluyla sınırlıdır.

## Veri sözleşmesi

API taban adresine aşağıdaki yolları ekleyin. Her istek HTTPS üzerinden `Authorization: Bearer <anahtar>` başlığı ve tek bir `branchId` sorgu parametresi gerektirir.

Hata mesajlarının dilini seçmek için isteğe örneğin `Accept-Language: en` ekleyin. Desteklenen diller `tr`, `en`, `de`, `fr`, `es`, `ru` ve `ar`. Başlık yoksa veya desteklenen bir dil içermiyorsa Türkçe kullanılır. Yalnızca çevrilebilen `message` metni değişir. HTTP durumu ve `code` aynı kalır.

| Yol | Alanlar ve anlamları |
|---|---|
| `/v1/pos/catalog` | Aktif, arşivlenmemiş ve şubede satışa kapatılmamış ürünler. `id`, `productKey`, `code`, `name`, `category`, `saleUnit`, `openPrice`, `taxRate` (yüzde), `listPrice` (varsa şube fiyatı), `prepMinutes` (ürünün hazırlama süresi, dakika; yazılmamışsa boş). Liste fiyatı promosyon, zamanlı fiyat, seçenek veya anlık stok garantisi içermez. |
| `/v1/pos/sales` | POS fişleri. `id`, `soldAt`, `orderType`, `total`, `nonRevenueTotal`, `discountTotal`, `tipTotal`, `taxTotal`. Bahşiş fiş toplamından ayrıdır. |
| `/v1/pos/payments` | Fişe kayıtlı ödeme satırları. `id`, `saleId`, `method`, `amount`, `paidAt`. Bölünmüş ödemede aynı fiş için birden çok satır vardır. Banka mutabakatı için cihaz kayıtlarını ayrıca kontrol edin. |
| `/v1/pos/products` | Fişteki ürünler. `id`, `saleId`, `productKey`, `name`, `quantity`, `unitPrice`, `total`, `treat`, `nonRevenue`. Geçmiş satıştaki ürün adı ve fiyat korunur. |

Tüm satırlarda `branchId` ve `currency` bulunur. Parasal tutarlar ana para biriminde verilir. Örneğin 3250 kuruş 32.5 TRY olarak döner. Katalog dışında `from` ve `to` zorunludur. Şubenin iş günü kullanılır. Başlangıç ve bitiş dahil en çok 93 gün, biçim YYYY-AA-GG. Yanıtlardaki `businessDate`, `type` ve `status` fişe aittir. Ciro için yalnızca `COMPLETED` kayıtlarını alın. `SALE` tutarına `total - nonRevenueTotal` ekleyin, `RETURN` kayıtlarında aynı tutarı çıkarın. Ürün ve ödeme satırlarını aynı anda fişe bağlarken önce her grubu ayrı toplayın.

Yanıt `{ "items": [], "nextCursor": null }` biçimindedir. `limit` varsayılan 100, en çok 200. `nextCursor` doluysa aynı filtrelerle `cursor` olarak gönderin. Sıralama kimlik bazlıdır. Değişen verilerde tutarlı dışa aktarım için kapanmış iş gününü kullanın ve kimlik bazında güncelleyin. Varsayılan sınır sunucu örneği ve anahtar başına dakikada 120 istek. 429 durumunda `Retry-After` süresini bekleyin.

| Durum | Anlam |
|---|---|
| 400 | Eksik/geçersiz şube, tarih, limit veya imleç |
| 401 | Geçersiz, iptal edilmiş veya süresi geçen anahtar |
| 403 | Kapsam dışı şube veya uç, kapalı modül ya da askıdaki hesap |
| 429 | İstek sınırı aşıldı |

Doğrulama senaryoları `apps/api/test/pos-read-api.e2e-spec.ts` ve `apps/web/src/pages/panel/apiAccess.test.tsx` dosyalarında. Herkese açık örnek kasa gerçek API anahtarı üretmez.
