# Derinlik turu: İzinler

`/panel/izinler` artık karar vermeyi kolaylaştıran bir ekran.

- **Özet kartları:** bekleyen talep (en eskisi 3 günden fazla beklediyse uyarı), bugün izinde olanlar (adlarıyla),
  önümüzdeki 7 günde izne çıkacak kişi, bu ay ekipte onaylı izin günü.
- **Bekleyen talepler:** her kartta kişinin şubesi, kaç gün önce istendiği, bu yıl kullandığı onaylı izin günü,
  aynı şubeden aynı günlere düşen onaylı/bekleyen izinler ve o günlerdeki vardiyalar. Kişi adına basınca personel
  kartı açılır (MEMBER_VIEW ile).
- **Takvim:** 5 haftalık şerit, kişi kişi izin çubukları; tür rengi, bekleyen izin kesik çizgili. 4'er hafta ileri/geri,
  "Bu haftaya dön".
- **Tümü:** kişi araması, durum ve tür süzgeci; tablo.

Sunucu (`GET /leaves`, geriye uyumlu eklemeler): `branchNames`, `usedDaysThisYear` (talebin yılında, kendisi hariç onaylı
gün), `overlaps` (onaylayanın kapsadığı kişilerden, aynı şubede, aynı günlere düşen onaylı/bekleyen izinler; reddedilen ve
geri çekilenler sayılmaz). Liste "bekleyen" süzgeciyle istense de çakışmalar bütün geçerli izinlerden bulunur.

Testler: API `leave-context.e2e-spec.ts` (2), web `leaves.test.tsx` (5).
