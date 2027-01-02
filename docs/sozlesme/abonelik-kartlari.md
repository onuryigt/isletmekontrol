# Abonelikte birden çok kart

Hesap sahibi abonelik için en fazla 5 kart saklar ve hangisinden ödeneceğini seçer (bildirim-mobil-95).

- **Kullanılan kart** `subscriptions` satırında kalır; yenileme, şube ve modül farkı yalnız ondan çekilir. **Öteki kartlar** `billing_cards` tablosundadır. Seçim değişince ikisi yer değiştirir, yani bir kart iki yerde birden durmaz.
- Kart numarası bizde yoktur. Sağlayıcının kart anahtarı hiçbir yanıtta dönmez, hesap dökümüne yazılmaz.
- `GET /billing`: `cards: [{ id, label, expiresAt }]` (yalnız şimdiki sağlayıcının kartları, kullanılan hariç), `provider.maxCards`.
- `POST /billing/card`: yeni kart ekler ve kullanılan kart yapar; eskisi saklanır. Sınırdaysa ödeme sayfası açılmadan 400. Sağlayıcı aynı anahtarı geri verirse kart iki kez görünmez; aynı karta yeni anahtar verirse ayırt edilemez, sahip fazlasını siler.
- `POST /billing/cards/:id/default` → `{ renewal }`: bekleyen yenileme yoksa `null`; varsa bu kartla hemen denenir (`RENEWED`, `FAILED`, son bir dakikada denendiyse `SKIPPED`, sonuç belirsizse `ERROR`). Süresi dolan kart 400.
- `DELETE /billing/cards/:id` → 204. Yalnız kullanılmayan kart silinir, sağlayıcıdan da silinir. Kullanılan kart silinmek istenirse önce başkası seçilir.
- Ödeme alınamazsa öteki kartlar kendiliğinden denenmez: hangi karttan çekileceğine sahip karar verir.
- Yeniden abone olurken kart kaydedilmezse eski kart saklanır ama kendiliğinden kullanılmaz.
- Hesap kalıcı silinince bütün kartlar sağlayıcıdan silinir.
- Yalnız hesap sahibi; hesap salt okunurken de açıktır, seçim için ücretli abonelik sürüyor olmalıdır.
