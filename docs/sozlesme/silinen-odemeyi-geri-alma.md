# Silinen ödemeyi geri alma: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yanlış ödeme silindiğinde yeniden girmek yerine aynı kayıt geri gelir (alan kişi, saat, bahşiş ve ürün payları korunur).

- Kasa: `POST /pos/tickets/:id/commands` `{ "type": "PAYMENT_RESTORE", "paymentId": "…" }`
- Panel: `POST /pos-admin/tickets/:id/payments/:paymentId/restore` (gövde boş)
- Yetki: `POS_TAKE_PAYMENT` ve `POS_PAYMENT_VOID` birlikte. Düğme, açık adisyonda durumu `VOIDED` olan ödemenin yanında görünür.
- Tutar kalanı kapatıyorsa adisyon kendiliğinden kapanabilir (ödemedeki kural); yanıttaki `status` okunmalıdır.
- 409 `POS_PAYMENT_NOT_RESTORABLE`: cihazda ya da uygulamada iptal edilmiş, cari, puan, personel puanı ya da ödenmez. 409 `POS_PAYMENT_EXCEEDS` (`remaining`) ve `POS_PAYMENT_LINES_CHANGED`: yeri dolmuş, ödeme yeniden alınır. Kasası sayılmış ya da günü kapanmışsa kasa ve gün hataları döner.
