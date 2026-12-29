# Silinen ödemeyi geri alma: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yanlış ödeme silindiğinde yeniden girmek yerine aynı kayıt geri gelir (alan kişi, saat, bahşiş ve ürün payları korunur).

- Kasa: `POST /pos/tickets/:id/commands` `{ "type": "PAYMENT_RESTORE", "paymentId": "…" }`
- Panel: `POST /pos-admin/tickets/:id/payments/:paymentId/restore` (gövde boş olabilir)
- Panelde eski onay: `restore`, `void` ve `return` isteklerinde isteğe bağlı `expectedVersion`, onay açılırken ekranda duran `ticket.version` değeridir. Adisyon bu arada değiştiyse 409 `TICKET_VERSION` ve güncel `ticket` döner, hiçbir şey yazılmaz. Gönderilmezse bugünkü gibi son sürüm kullanılır.
- Yetki: `POS_TAKE_PAYMENT` ve `POS_PAYMENT_VOID` birlikte. Düğme, açık adisyonda durumu `VOIDED` olan ödemenin yanında görünür.
- Tutar kalanı kapatıyorsa adisyon kendiliğinden kapanabilir (ödemedeki kural); yanıttaki `status` okunmalıdır.
- 409 `POS_PAYMENT_NOT_RESTORABLE`: cihazda ya da uygulamada iptal edilmiş, cari, puan, personel puanı ya da ödenmez. 409 `POS_PAYMENT_EXCEEDS` (`remaining`) ve `POS_PAYMENT_LINES_CHANGED`: yeri dolmuş, ödeme yeniden alınır. Kasası sayılmış ya da günü kapanmışsa kasa ve gün hataları döner.
- Geri alma, normal ödemenin kurallarına uyar:
  - Adisyonu kapatırsa mali fiş ödemedeki gibi kesilir. Yazarkasa meşgulse 423 `TICKET_FISCAL_LOCKED`, bağlı değilse ödemedeki kesinti hatası döner.
  - Kaydedilmemiş ürün kayda geçer ve mutfağa gider. "Kaydetmeden ödeme yok" açıksa 409 `POS_DRAFT_LINES`, bekleyen marş varsa 409 `POS_PENDING_COURSES`.
  - Yöntemin bugünkü kısıtları aranır: 403 `POS_METHOD_ROLE`, 422 `METHOD_NOT_LOYALTY`.
  - Sınırlı kampanyanın hakkı bu arada başka adisyona gittiyse 409 `POS_PROMO_CHANGED`; yanıttaki adisyon yeni tutarıyla gelir, ödeme yeniden geri alınabilir.
  - Yazarkasa bir kasaya bağlıysa panelden geri alma 503 `FISCAL_UNAVAILABLE` alır; ileti kasaya yönlendirir.
- Ürün sonradan indirim aldıysa ya da fiyatı değiştiyse kalem bazlı ödeme geri gelmez: 409 `POS_PAYMENT_LINES_CHANGED`.
- Çekmece açılmaz; para el değiştirmez.
