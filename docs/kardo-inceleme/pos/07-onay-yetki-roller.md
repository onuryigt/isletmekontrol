# 07 · POS onayları (uzaktan onay), onay talepleri, roller ve işlem yetkileri

Kaynak: `/settings/pos-approvals`, `/pos-action-requests`, `/settings/staff-roles` ("Yönetici" rolünün düzenleme diyaloğu açılıp kaydetmeden kapatıldı). Yalnız Chrome ile incelendi.

## POS onayları (ayar)
- **Onay isteyen işlemler** (her biri için aç/kapa ve **tutar eşiği**; tutar eşiğe eşit ya da büyükse işlem onaya kadar uygulanmıyor; onaycı personelin kendisine onay sorulmuyor):
  - **Kalem iptali:** gönderilmiş kalemlerin bir kısmının silinmesi.
  - **Adisyon iptali:** silme sonunda iptal edilebilir kalem kalmıyorsa. Sistem hangisi olduğuna kendisi karar veriyor. Gönderilmemiş taslak kalemler onaya düşmüyor.
  - **İkram** (tutar satır toplamı).
  - **Fiyat düşürme** (yalnız düşüş eşiğe tabi).
  - **Ödeme silme** (başarılı ödemenin silinmesi).
  - **Zayi** (tutar satır toplamı).
  - **İndirim** (personel kalem ya da adisyon indirimi, TL karşılığı). Otomatik promosyonlar hariç.
- **Onaycılar:** işletmenin ve genel merkezin aktif personeli; çoklu seçim. Onaycılara **KardoBoss** push bildirimi gidiyor.
- **SMS yedeği:** belirtilen sürede (1–120 dk) karar verilmezse onaycılara SMS linki gidiyor.
- **Bildirim kanalı:** onaycı başına uygulama seçimi (Boss ya da POS). **KardoPos bildirimi cihaza gidiyor**, kişiye değil; yöneticinin telefonundaki POS uygulaması ya da onay cihazı seçiliyor.

## Onay talepleri (geçmiş ve bekleyenler)
Filtreler: durum, işlem, talep eden, zaman. Bekleyen talep buradan da onaylanıp reddedilebiliyor. APK raporuna göre talepten sonra adisyon değiştiyse işlem uygulanmıyor; adisyon ÖKC'ye kilitliyse hiçbir şey uygulanmıyor.

## Roller
Hazır roller: Yönetici, Barista, Şef, Garson, Müdür, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer, Mesai; özel rol eklenebiliyor. Yönetici rolünde 108 yetkiden 104'ü açık.
- **Menü yetkileri:** panel sayfaları bölüm bölüm ("Tümünü seç" ile), artı "Satış Ekranına Git".
- **İşlem yetkileri** (POS'a dair olanlar):
  - Ödeme alabilir
  - İkram yapabilir; indirim yapabilir
  - Adisyonda fiyat değiştirebilir
  - Ürün iptali yapabilir; ödeme iptal yapabilir
  - **Ödenmez ödeme yapabilir**
  - Atık yapabilir
  - POS ekranında ödeme düzenleyebilir
  - **Para çekmecesini açabilir**
  - POS ekranında raporları görebilir
  - POS ekranında **cari hesapları yönetebilir**
  - POS ekranında **ürün tükendi durumunu** yönetebilir
  - POS ekranında **masa taşıyabilir**, **masa birleştirebilir**, **masalar arası ürün taşıyabilir**
  - **Masayı başka personele atayabilir**
  - **Sadakat işlemi** yapabilir
  - **Başka personelin kilitlediği masayı devralabilir**
  - Yeni siparişlerde bildirim; Kardo ödeme bildirimleri; Kardo Boss erişimi; Kardo Asistan erişimi
- Panel ve muhasebe tarafı: ödemeleri düzenle, fatura onayla ya da kaldır, stok sayım kontrolü, pano, kasa kapanışı sil/düzenle/onayla, personel bilgisi düzenle, kritik stok bildirimi, teslim/gönderim formu.
- POS'a personel girişi **kişisel PIN** ile yapılıyor ("Herkes POS'a kendi şifresiyle girsin", kurulum adımı).

## Zayıf yanlar
- Yetkiler ikili (var/yok). Rol başına tutar limiti yok; limit yalnız onay eşiğinde ve işletme genelinde.
- Onay akışı iyi tasarlanmış ama POS tarafındaki bekleme deneyimi (garson ekranında ne görünüyor) panelden anlaşılmıyor (bkz. 09).

## Biz nasıl daha iyi yaparız
- **Rol başına limitler:** indirim %, ikram ₺ ve günlük iptal adedi; limit aşılınca uzaktan onay. İkili yetki ile eşikli onay tek modelde.
- Onay talebinde bağlam kartı: adisyon özeti, personelin bugünkü iptal/ikram sayısı ve şüphe skoru.
- Yerinde yönetici onayı (PIN ya da kart okutma) ile uzaktan onayın aynı kayıt modelinde birleşmesi.
- Onay zaman aşımı politikası: otomatik ret mi, bekletme mi seçilebilsin.
