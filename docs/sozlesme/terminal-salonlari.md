# Terminalin bölümleri ve adisyon numarası: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Üç yeni satış ekranı ayarı:

- `areaIds: string[]`: terminalde görünen bölümler, `[]` hepsi. İşletme, profil ya da terminal düzeyinde verilir. `GET /pos/floor` yalnız bunları döner. Gizli bölümün adisyonları masasız listesine karışmaz, masasında yeni adisyon açılamaz, masasına adisyon ya da ürün taşınarak da açılmaz (403 `POS_AREA_HIDDEN`). Seçilen bölümlerin hepsi kaldırılmışsa tümü görünür.
- `startAreaId: string`: salon açılınca gösterilecek bölüm. `GET /pos/floor` kökünde `startAreaId`; `null` ise ekran son bakılan bölümü açar.
- `ticketNumberStart: 1-9.999.999`: adisyon numarası en az buradan sürer, yalnız işletme genelinde. Numara hiç geri gitmez: küçük sayı yazmak bir şey değiştirmez. Panel bunu alanın altında söylemeli.
