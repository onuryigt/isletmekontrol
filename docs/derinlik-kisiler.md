# Derinlik turu: Kişiler ve personel kartı

## Kişiler listesi (`/panel/kisiler`)
- Arama: ad, e-posta, telefon (Türkçe küçük harf).
- Süzgeçler: şube (birden çok şube varsa), rol, durum çipleri: Hepsi, Şu an işte, Bugün izinde, Pasif.
- Her satırda şu anki durum rozeti (İşte · şube · giriş saati / Molada / izin türü) ve bu ayın özeti:
  "Bu ay X / Y planlı · n geç · n gelmedi".
- Satıra basınca personel kartı açılır. Ücret, düzenle, çıkar düğmeleri yerinde.
- Veri: `GET /members/overview?month=YYYY-AA` (ATTENDANCE_VIEW kapsamındaki kişiler; yetki yoksa boş liste).

## Personel kartı (`/panel/kisiler/:id`)
39. aşamadan beri kart sekmelidir (`docs/asama-39.md`): künye ve sekmeler personel dosyasından gelir, aşağıdaki ay
görünümü "Genel görünüm" sekmesinde çizilir. Liste de aynı aşamada ayrılanlar arşivi, onay bekleyenler ve dosya
rozetleriyle genişledi.

`GET /members/:id/profile?month=YYYY-AA` tek istekte döner:
- Kişi: rol, şubeler, katılma tarihi (kıdem yazısı), şu anki durum.
- Ay rakamları: çalışılan / planlı saat, dakiklik yüzdesi (zamanında ÷ zamanında+geç+gelmedi), ortalama gecikme,
  mola, çıkışı unutulan kayıt.
- Ay takvimi: her gün Geç / Gelmedi / Zamanında / İzinli / Planlı / Fazla mesai / boş.
- Son 6 ayın saat eğilimi, son 8 giriş-çıkış (elle girilenler işaretli), önümüzdeki 14 günün vardiyaları.
- İzinler: yılın kullanılanı türe göre, bekleyen ve yaklaşan izinler.
- Ücret: geçerli ve sıradaki ücret, ayın gerçekleşen ve planlı maliyeti (yalnız PAYROLL_VIEW).
- Satış: net, fiş sayısı, ortalama fiş, ekip içi sıra, ekip ortalaması, günlük satış ve en çok sattığı 5 ürün
  (yalnız SALES_VIEW; satış `sales.staff_membership_id` ile eşlenir).
- Görevler: bu ay biten, açık, süresi geçen.

## Yetki
- Kart: kendi kartı değilse MEMBER_VIEW kişiyi kapsamalı, yoksa 404. Her bölüm kendi izniyle (`visible` alanı).
- Şube müdürü kendi şubesindeki kişiyi görür, ücreti görmez; başka şubedeki kişi için 404.

## Testler
- API: `member-profile.spec.ts` (4), `member-profile.e2e-spec.ts` (8).
- Web: `people.test.tsx` (11).
