# Derinlik turu: Roller ve izinler

Roller sayfası rol adı, kişi ve izin sayısı gösteren kartlardı. Hangi rolün neye eriştiği ancak tek tek düzenleme penceresini açarak görülebiliyordu.

## Neler eklendi
- **Karşılaştır sekmesi:** izin × rol tablosu, gruplara ayrılmış; her hücrede kapsam (Hesap / İşletme / Şube / Kendisi) ya da "—". "Yalnız rollere göre değişenler" anahtarı ortak izinleri gizler.
- **Hassas izin uyarısı:** kartta "Dikkat: ücretleri görür, kişi ekler ve çıkarır…" (hesap ayarları, roller, kişiler, ücretler, satış kaynakları, kasa bağlantısı).
- **Roldeki kişiler:** kartta ilk dört kişi kişi kartına bağlantılı, kalanı sayı olarak.
- **Kopyala:** bir rolden yeni rol; yeni rol penceresinde "Şu rolden başla" seçimi. Sizin veremeyeceğiniz kapsam sizin kapsamınıza daraltılır, hiç sahip olmadığınız izin alınmaz ve pencere bunu söyler.

API değişikliği yok.

## Testler
`src/pages/panel/rolesDepth.test.tsx`: yardımcılar (hassas izinler, tablo, kopyalama kuralı, kişiler) ve ekran (uyarı, kişi kartına geçiş, karşılaştırma, kopyalayıp kaydetme).
