# Firma yönetimi ve uzaktan destek pilotu

Firma sahibi ekibi, hesap durumlarını, yayın kapsamını, yapay zekâ erişimini ve işlem kayıtlarını yönetir. İlk sahip yalnızca güvenilen sunucu kurulumunda atanır. Mac provası kendi örnek kullanıcısını oluşturur. Her görevli kendi hesabını ve doğrulayıcısını kullanır.

| Görev | Sorumluluk | Yetki sınırı |
|---|---|---|
| Firma sahibi | Ekip, müşteri hesapları, tahsilat ve yayın onayı, maliyet kontrolü | Ekip ekranından yeni firma sahibi atanamaz |
| Müşteri operasyonları | Kurulum, eğitim, deneme süresi, faturalar, izinli paket servis ayarları | Teknik görüntüleme, sağlayıcı anahtarı ve yayın yönetimi kapalı |
| Teknik destek | Gelen talepler, kasa sürümleri, gerekçeli müşteri görünümü, Windows yardımı | Müşteri görünümü en fazla 60 dakika ve salt okunur. Ödeme, fatura ve uzaktan ayar düzenleme kapalı |

## Karaali kabul akışı

1. Firma sahibi Ekip ekranında doğrulanmış bir hesabı müşteri operasyonlarına, ikinci hesabı teknik desteğe ekler. Her çalışan ayrı bir tarayıcı profilinden giriş yapar. Rol değiştirildiğinde eski yönetim oturumu geçersiz olmalıdır.
2. Müşteri kurulum sırasında kendi şubesinde Kurulum ve test → Paket ve kurye → Uzaktan teslimat ayarları üzerinden 15, 30 veya 60 dakika izin verir. Operasyon görevlisi Hesaplar üzerinden şubeyi açar. Telefon siparişi, kurye atama, hazırlama süresi, kabul sonrası çıktı veya ileri tarihli sipariş ayarını gerekçesiyle değiştirir. Müşteri izni kapatır. Açık kalmış formdaki ikinci kayıt reddedilmelidir. Değişiklikler iki tarafta kayıtlı kalır. İptal önceki değişikliği geri almaz.
3. Arızada müşteri destek talebi açar. Teknik ekip önce kasa ve sürüm durumuna bakar. Gerekirse gerekçeli salt okunur görünümü kullanır. Taleplere kart bilgisi, müşteri listesi, erişim kodu veya parola eklenmez.
4. Bilgisayar desteği için önceden doğrulanmış numara üzerinden talebi ve yetkili kişiyi teyit edin. Satışı durdurup hassas ekranları kapatın. Destek görevlisi kendi Windows cihazında Microsoft Hızlı Yardım'ı açar. Müşteri Kasa Destek üzerinden Hızlı Yardım'a geçer. Tek kullanımlık kod doğrulanmış konuşmada iletilir. Ekran paylaşımı ve denetim ayrı onay ister. Hızlı Yardım ekranından bağlantıyı bitirin. Uygulanan değişikliği müşteriyle doğrulayıp talebe sonuç yazın.
5. Hızlı Yardım ayrı bir Microsoft oturumudur. Firma erişimini kapatmak bu oturumu sonlandırmaz. Panelin işlem kaydı ekran hareketlerini kaydetmez. Bu pilotta gözetimsiz erişim veya şirket politikasıyla yönetilen uzak masaüstü yoktur.
6. Örnek Windows kasasında ilk kurulum adımına dokunmadan Yeni 1.1 seçeneğini bekleyin. Güncellemeden sonra kurulum raporunu açın. Bu uygulamada yalnız imzalı örnek arayüz güncellenir. Yönetim panelinin kasa dağıtım ayarları eşlenmiş terminallerin özelliklerini yönetir. Windows kurulum dosyası dağıtımı bu ayarlara bağlı değildir.

## Destek modeli için kaynaklar

- [Simpra 7x24 Destek](https://simprasuite.com.tr/7x24-destek/) çok kanallı destek ve talep takibi anlatıyor. Pilot için tek destek kutusu ve talep üzerinden yardım akışı seçildi.
- [Kardo POS](https://kardopos.com/) sık sorulan sorularda uzaktan kurulum ve eğitim videolarını açıklıyor. Pilot için süreli kurulum izni ve adım adım kılavuz seçildi.
- [Microsoft Hızlı Yardım](https://learn.microsoft.com/en-us/windows/client-management/client-tools/quick-assist) bağlantı, ayrı denetim izni ve güvenlik sınırlarını açıklıyor.

Bu kaynaklar firmaların iç personel rollerini veya kullandıkları uzak bağlantı yazılımını doğrulamıyor. Pilot hizmet saatleri ve yanıt süreleri ticari hizmet taahhüdü oluşturmaz.
