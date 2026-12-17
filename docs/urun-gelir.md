# Şube yazılımı için gelir önerileri

Karaali Pidecisi pilotunda önce kurulum ve mutabakat için harcanan süreyi ölçelim. Aşağıdaki teklifler fiyatlandırma önerisidir. Henüz satışa açılmış paketler değildir.

| Teklif | Müşterinin alacağı hizmet | Ücret modeli | Pilotta ölçülecek sonuç |
| --- | --- | --- | --- |
| Eski kasadan geçiş | GoPOS dışa aktarımlarını eşleme, mükerrer müşteri denetimi, örnek gün karşılaştırması ve teslim tutanağı | Veri kaynağı başına tek seferlik kurulum | Aktarılan kapalı günlerin kaçında satış, iade ve ödeme toplamları kaynakla aynı çıktı? |
| Paket servis mutabakatı | Yetkili bağlantılardan gelen sipariş, komisyon ve ödeme farklarının haftalık özeti | Aylık ek hizmet | İşletme kaç farkı doğruladı ve ne kadar alacağı takip edebildi? |
| Menü hazırlama | Onaylı menü taslağı ve ürün fotoğrafı düzenleme için ek kredi | Kullanıcı onaylı kredi paketi | Onaylanan ürün başına harcanan kredi ve düzenleme süresi |
| Muhasebe bağlantısı | Muhasebeciye seçilen şubenin günlük net cirosunu ve ürünlerini okuma yetkisi, ilk bağlantı desteği | Veri API’si aboneliğine ek tek seferlik bağlantı hizmeti | Elle veri girişi süresi ve günlük özet ile kasa raporu arasındaki fark |
| Yoğun saat desteği | Açılış öncesi kasa, yazıcı ve bağlantı kontrolü, kayıtlı taleplerde öncelikli geri dönüş | Aylık destek paketi | İlk geri dönüş süresi ve satışın kesintiye uğradığı dakika |

## İlk pilot

İlk hafta tek bir kapalı günü işletme sorumlusuyla karşılaştıralım. Kaynak veriyi değiştirmeden satış, iade ve tahsilat farklarını belgeleyelim. İkinci hafta aynı işi yeniden yaparken harcanan süreyi ve destek ihtiyacını kaydedelim. İlk teklif için müşterinin doğruladığı faydayı ve hizmetin gerçek işçilik maliyetini birlikte kullanalım.

Modüller abonelikteki toplam şube sayısına göre ücretlendirilir. Şube ayarından erişimi kapatmak fiyatı değiştirmez. İlk ödemeye uygulanan şube indirimi yalnız seçili modülün bir şubelik tutarını etkiler. Yenileme fiyatı indirimsiz gösterilir.

Paket servis bağlantıları için sağlayıcı onayı ve yetkili test erişimi gerekir. Geçişte müşteri verisini işleme iznini, saklama süresini ve silme sorumlusunu yazılı belirleyelim. Uzaktan yardımda her oturum için müşteri onayı alalım.
