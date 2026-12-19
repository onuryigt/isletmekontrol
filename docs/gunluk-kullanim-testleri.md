# Günlük kullanım incelemesi

Bu turdaki öncelik, çalışanın zaten bilinen bir bilgiyi tekrar girmesini önlemek ve yanlış işletmeye, şubeye veya siparişe kayıt düşmesini engellemekti.

## Mesai sırasında hangi şube seçilir?

| Durum | Beklenen davranış |
|---|---|
| Açık giriş var | Çıkış o kaydın şubesinde yapılır. Vardiya değişse de kayıt taşınmaz. |
| Tek yetkili şube | Şube adı görünür. Seçim istenmez. |
| Birden fazla şube, şu an tek şubede vardiya | Gece yarısını geçen vardiya dahil o şube önerilir. Gerekirse çalışan yetkili olduğu başka şubeyi seçebilir. |
| Aktif vardiya yok | Şubenin yerel gününde kalan vardiyalar tek şubedeyse o şube önerilir. |
| Birden fazla olasılık veya çok şubeli ve plansız çalışan | Açıklama gösterilir ve seçim istenir. Yarınki vardiya bugünkü girişe uygulanmaz. |
| Ekran açıkken otomatik öneri değişti | Sunucu eski öneriyle giriş yapmaz. Güncel plan yeniden yüklenir. |

Konum, kiosk ve ikinci onay kuralları geçerlidir. Geçici görevi vardiya planında ve çalışanın yetkili şubelerinde tanımlamak gerekir.

## Saha kontrol listesi

Aşağıdaki kontroller örnek veriler içindir. Gerçek satış, tahsilat veya personel kaydı oluşturmayın.

| Ekran | Deneme | Beklenen sonuç |
|---|---|---|
| Çalışan | Tek şubeli çalışanla giriş-çıkış ekranını açın. | Şube seçmeye gerek kalmadan giriş düğmesi görünür. |
| Yönetici | İki şubeli kişinin takvimini açın. | Mevcut vardiya düzenlenebilir. Yeni vardiya için şube belirlenir. |
| Mobil yönetici | İki şubeli çalışanda eksik mesai kaydı açın. | İlk şube kendi kendine seçilmez. |
| Kasa | Birden çok ürüne uyan kısa bir ad yazıp Enter tuşuna basın. | İlk ürün kendiliğinden sepete girmez. |
| Masalar | Masa arayın, sonra başka salona geçin. | Önceki arama yeni salonun masalarını gizlemez. |
| Ödeme | İki kalem seçin, ardından kalem seçimini kaldırın. | Ürün ve adet özeti görünür. Seçim kaldırılınca tutar tuşları geri gelir. |
| Paket servis | Telefonu yazıp gel al ve teslimat arasında geçiş yapın. | Numara korunur. Geçersiz eski adresin yerine yenisi istenirken sepet korunur. |
| Kurye | Tek uygun kurye varken atamayı açın. | Kurye önerilir. Atama için kullanıcı onayı gerekir. |
| Stok | Depo seçip giriş, fire veya sayım başlatın. | Form seçtiğiniz depoyu kullanır. |
| Sayım | Miktar girin, başka şablona geçip geri dönün. | Aynı sayfa açıkken taslak şube, tarih ve şablon bazında korunur. |
| Finans | Tüm şubeler görünümünden kasa kapanışı ve satış anahtarı ekranlarını açın. | Hedef kesin değilse ilk şubeye işlem yapılmaz. |
| Destek | Listeyi süzün, müşteri hesabına girip geri dönün. | Seçili destek kaydı ve filtreler korunur. |

## Doğrulama sınırı

Otomatik testler yazılım davranışını denetler. Bu liste fiziksel Windows dokunmatik kasa, barkod okuyucu, iPhone ve tablet üzerinde tamamlanmış bir saha kabulü anlamına gelmez. Mobil uygulama kodunun dağıtımı web sitesinden ayrıdır.
