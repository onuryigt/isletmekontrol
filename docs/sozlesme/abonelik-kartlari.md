# Abonelikte birden çok kart

Hesap sahibi abonelik için en fazla 5 kart saklar ve hangisinden ödeneceğini seçer (bildirim-mobil-95).

- **Kullanılan kart** `subscriptions` satırında kalır; yenileme, şube ve modül farkı yalnız ondan çekilir. **Öteki kartlar** `billing_cards` tablosundadır. Seçim değişince ikisi yer değiştirir, yani bir kart iki yerde birden durmaz.
- Kart numarası bizde yoktur. Sağlayıcının kart anahtarı hiçbir yanıtta dönmez, hesap dökümüne yazılmaz.
- `GET /billing`: `cards: [{ id, label, expiresAt }]` (yalnız şimdiki sağlayıcının kartları, kullanılan hariç), `provider.maxCards`.
- `POST /billing/card`: yeni kart ekler ve kullanılan kart yapar; eskisi saklanır. Sınırdaysa ödeme sayfası açılmadan 400. Sağlayıcı aynı anahtarı geri verirse kart iki kez görünmez; aynı karta yeni anahtar verirse ayırt edilemez, sahip fazlasını siler.
- `POST /billing/cards/:id/default` → `{ renewal }`: bekleyen yenileme yoksa `null`; varsa bu kartla hemen denenir (`RENEWED`, `FAILED`, denenemediyse, ör. son bir dakikada denendiyse `SKIPPED`; sonucu bekleyen bir çekim varsa `ERROR`: para alınmış olabilir, yeniden ödeme önerilmez). Süresi dolan kart 400.
- Son seçim geçerlidir: açık kalan kart ekleme sayfası seçimden sonra tamamlanırsa kart değişmez, ondan çekim yapılmaz, doğrulama tutarı iade edilir. Yarım kalan sayfa seçimden sonraki yenilemeyi de durdurmaz.
- Makbuz çekilen kartı yazar (`payments.method_label`); kart sonradan değişse de aynı kalır.
- `DELETE /billing/cards/:id` → 204. Yalnız kullanılmayan kart silinir, sağlayıcıdan da silinir. Kullanılan kart silinmek istenirse önce başkası seçilir.
- Ödeme alınamazsa öteki kartlar kendiliğinden denenmez: hangi karttan çekileceğine sahip karar verir.
- Yeniden abone olurken kart kaydedilmezse eski kart saklanır ama kendiliğinden kullanılmaz.
- Abonelik bitince saklanan kartlar listelenir ve silinir, seçilemez. Yeniden abone olurken kart sınırına bakılmaz: ödeme kart sayısı yüzünden durmaz, sonraki kart ekleme sınırda durur.
- Hesap kalıcı silinince bütün kartlar sağlayıcıdan silinir.
- Yalnız hesap sahibi; hesap salt okunurken de açıktır, seçim için ücretli abonelik sürüyor olmalıdır.
