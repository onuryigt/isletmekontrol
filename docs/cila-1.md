# Cila 1: tasarım temeli

Cila ve sağlamlık turunun ilk adımı (plan: C1 temel → C2 panel kabuğu → C3 ekranlar → C4 kenar durumları + C5 performans → C6 test sitesinde uçtan uca). Tasarım dili: [tasarim-dili.md](tasarim-dili.md).

## Ne değişti
- Mor tema yerine "Sakin operasyon" teması: sıcak taş gri zemin, siyah birincil düğme, mavi yalnızca veri ve bağlantı, yeşil/amber/kırmızı yalnızca durum.
- Açık ve koyu tema; kullanıcı Açık / Koyu / Cihaz ayarı seçer (varsayılan cihaz ayarı). Tarayıcı çubuğu rengi ve `color-scheme` temaya uyar.
- Inter + Inter Tight yazı tipleri pakette; tablolarda eşit genişlikli rakam.
- MUI bileşen ayarları: düğme 36 px ve gölgesiz, alanlar küçük boy (iPhone'da 16 px yazı, sayfa büyümesin), alt çizgili sekmeler, segment düğmeler, sakin tablo başlığı, durum çipleri açık zemin + koyu yazı, dalgalanma efekti yerine görünür odak halkası.
- Ortak parçalar: `StatusBadge` (işaret + yazı), `StatTile`, `Meter` (beklenen işaretli, taşmaz, sıfır hedefte hata vermez), `SectionCard`.
- Yüzdeler Türkçe yazımla: "+%12,5", "%0".
- Sabit renkler kaldırıldı (personel ana ekranı, tanıtım sayfası, kiosk, satış çubuğu, bildirim noktası); uygulama simgesi ve manifest renkleri yeni zemine geçti.
- Expo uygulamasının renkleri aynı tokenlara eşitlendi.

## Testler
- `src/design/design.test.tsx`: her metin rengi her zeminde 4.5:1 (açık ve koyu), durum renkleri kendi açık zemininde 4.5:1, kaynakta sabit renk/degrade yok, rozet/kutu/çubuk davranışları, görünüm seçiminin saklanması ve bozuk değerin yok sayılması.
- Web: 28 dosya, 270 test geçti; tür denetimi ve üretim derlemesi temiz.

## Sonraki adım (C2)
Menüyü gruplamak (Genel, Personel, Satış, Ayarlar), paket dışı modülleri "Ekle" ile kilitli göstermek, şube ve tarih seçicisini her ekranda aynı yere almak.
