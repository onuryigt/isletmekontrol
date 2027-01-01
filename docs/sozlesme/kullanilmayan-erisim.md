# Uzun süredir kullanılmayan erişim: ekran sözleşmesi

Panele ya da kasaya girişi açık olduğu hâlde aylardır hiç hareketi olmayan kişiler. Ayrılışı kaydedilmemiş çalışanın ya da işi biten
muhasebecinin girişi açık kalmasın diye hatırlatır; hiçbir erişimi kendisi kapatmaz. Göç: `20270301289900_kullanilmayan_erisim`
(`member_security.idle_kept_at`).

`GET /members/idle`, yetki `MEMBER_MANAGE`. Yanıt `{ days, items }`: `membershipId`, `personName`, `roleName`, `unitNames`, `till`
(yalnız kasada çalışan kişi), `lastAt` (bilinen son hareket; kaydı yoksa `null`), `memberSince`, `wide` (para, personel ya da ayar
yetkisi var). Önce yetkisi geniş olanlar, sonra en eskiler. Uç yoksa bölüm görünmez.

`POST /members/:id/idle/keep`: "Erişimi kalsın", 180 gün sorulmaz. Kişi üzerinde iş yapmanın ortak kuralları geçerlidir
(`members/manage-person.ts`).

## Kural

- Üyeliği en az 60 günlük, açık ve ayrılmamış kişiler. Hesap sahibi ve bakan kişinin kendisi yazılmaz. PIN'i olmayan
  kasa personeli de yazılmaz: giremez.
- Hareket sayılanlar: bu hesaba panel ya da telefondan giriş, kasada giriş ve PIN, mesai kaydı, yazılmış vardiya (ileri tarihli de),
  onaylı izin, yeniden işe alınma ve erişimin yeniden açılması. Sonuncusu 60 günden eskiyse ya da hiç yoksa kişi yazılır.
- Yönetici yalnız yönetebildiği kişileri görür; yetkisi kendisininkinden geniş olan yazılmaz.
- Kişinin başka hesaptaki üyeliği ya da girişi hiçbir yerde belli olmaz: yalnız bu hesabın kayıtları okunur.

Bilinen sınır: panel girişi kayıtları tutulmaya başlamadan önceki girişler bilinmez; öyle kişide "kayıtlı hareketi yok" yazar.

Ekran: Kişiler sayfasında ekip sekmesinin üstünde.
