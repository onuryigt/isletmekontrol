# Derinlik turu: Puantaj

Puantaj ekranı bordrodan önce bakılan yer. Bu turda yalnız web tarafı değişti; sunucu hesabı aynı.

## Eklenenler

- **Ay gezinme:** ay kutusunun iki yanında önceki / sonraki ay düğmeleri. Bu aydan ileriye gidilmez.
- **Geçen ayla kıyas:** aynı süzgeçle bir önceki ayın puantajı ayrıca istenir.
  - Net çalışma kartında kişi başı ortalama ve geçen aya göre yüzde fark.
  - Fazla mesai kartında geçen ayın toplamı ve yüzde fark.
  - İzin kartında geçen ayın devamsız gün sayısı.
  - Ay sürüyorsa yüzde verilmez ("geçen ayın tamamı N saat"); yarım ayı tam ayla kıyaslamak yanıltır.
  - Geçen ayın isteği hata verirse kıyas notu sessizce düşer.
- **Bordrodan önce bakın kartı:** çıkışı yapılmamış günler, devamsız günler, en çok fazla mesai yapan beş kişi. Her isim kişi kartına götürür; açık kayıt varsa Giriş-çıkış ekranına düğme.
- **Tablo:**
  - "Kişi ara" ve "Sırala" (ada göre, en çok çalışan, en çok fazla mesai, en çok devamsızlık).
  - Kişi adı kişi kartına bağlantı (Kişileri görme yetkisi varsa).
  - Bugünün sütunu çerçeveli ve `aria-current="date"`.
  - Alt satır "Gün toplamı": o gün toplam net çalışma ve çalışan kişi sayısı.

## Yardımcılar (TimesheetPage.tsx)

`shiftMonth`, `monthLabel`, `payrollChecks`, `extraMinutes`, `dayTotals`, `arrangeRows`, `daysText`, `compareNote`.

## Testler

`timesheet.test.tsx`: 3 yeni test (yardımcılar; kontrol kartı + arama + gün toplamı + kişi kartı; ay düğmeleri).
