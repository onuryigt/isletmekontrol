# Tanıtım e-postası izni ve kayıt kaynağı

- `GET /auth/signup/form` yanıtında `accepts: ["marketingEmails", "source"]` varsa `POST /auth/signup` bu iki isteğe bağlı alanı alır. Yoksa sunucu eskidir, alanlar gönderilmez.
- `marketingEmails: true` yalnız kişi kutuyu kendisi işaretlerse gönderilir; kutu boş gelir. Gönderilmezse izin yoktur. Kayıtlı kullanıcıların hepsi izinsiz başlar.
- `source: { source, medium, campaign }`: adresteki `utm_source`, `utm_medium`, `utm_campaign`. En çok 80 harf; bilinmeyen alan ve bozuk değer sessizce atılır, kaydı düşürmez. Yalnız doğrudan kayıt sayfasına verilen bağlantıdan okunur (`app.roofpos.com/kayit?utm_source=…`). Tanıtım sitesi bu bilgiyi taşımaz ve saklamaz: KVKK sayfası tarayıcıda görünüm seçiminden başka bir şey saklanmadığını söyler. Çerez ve reklam kimliği yazılmaz.
- `GET /me/account` `user.marketingEmails`; `PUT /me/marketing-emails` `{ enabled }`. Değişiklik kişinin güvenlik kayıtlarına yazılır. Fatura, ödeme, parola ve bildirim e-postaları bu izne bağlı değildir.
- Yönetim: `GET /platform/accounts/:id` `account.signupSource` ve `members[].marketingEmails`.
- **Tanıtım e-postası gönderen bir iş henüz yok.** Yazılırsa yalnız `users.marketing_emails_at` dolu ve e-postası doğrulanmış kişilere gönderir, her iletide kapatma bağlantısı bulunur.
- Göçler: `20270301285300_tanitim_eposta_izni`, `20270301285400_kayit_kaynagi`.
