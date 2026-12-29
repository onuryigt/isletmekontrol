# 35. aşama: prim ve hedef

Bu aşamada işletmeler personeline **kademeli hedef primi** ve **puan ve
ödül** planları tanımlayabiliyor. Hesap her okumada canlı yapılır; yönetici
dönem bittikten sonra primi "ödendi" ya da ödülü "verildi" olarak işaretler.
Personel kendi primini, hedefe ne kadar kaldığını ve puanını web görünümünde
ve telefon uygulamasında görür.

Özellik, 27. aşamanın modül sisteminde **Prim ve hedef** (`BONUS`) modülüdür
ve varsayılan olarak **kapalıdır**. Hesap sahibi Ayarlar > Modüller'den açar.
Kapalıyken uçlar `403 MODULE_DISABLED` döner, menü ve kartlar görünmez.

## Sayfalar

- **Prim ve hedef** (`/panel/prim`), yönetici paneli, `BONUS_MANAGE`
  yetkisiyle görünür. "Yeni plan" ile iki tür plan açılır. Plan kartına
  dokununca dönem sonuçları açılır; önceki ve sonraki dönemlere geçilebilir.
  - **Kademeli hedef:** her kişinin değeri, ulaştığı kademe, sonraki
    kademeye kalan ve prim tutarı. Bitmiş dönemde "Ödendi işaretle" (notla),
    yanlışsa "Geri al".
  - **Puan ve ödül:** satış, görev ve elle eklenen puanlar, kazanılan
    ödüller. Bitmiş dönemde ödül "verildi" işaretlenir. "Puan ekle/düş" ile
    gerekçeli elle düzeltme yapılır.
- **Primim** kartı, personelin web görünümünde (`/m/prim`) ve telefon
  uygulamasında (`/prim`), `BONUS_SELF` yetkisiyle görünür. Kişinin dahil
  olduğu her plan için bu dönemin ilerlemesi, kademeler ya da puan kuralları
  ve ödüller, son iki dönemin durumu ("ödendi", "ödenecek", "prim yok").

## Plan ayarları

- **Kapsam:** işletmenin tamamı ya da tek şube. Kimlerin dahil olduğu
  pozisyon (rol) ve/veya kişi listesiyle seçilir; ikisi de boşsa şubede
  çalışan herkes. Hesap sahibi yalnızca kişi listesinde adı varsa dahildir.
- **Dönem:** aylık (varsayılan) ya da haftalık (pazartesi başlar).
- **Ölçü (hedef planında):** ciro (TL), satılan ürün adedi (eşleşecek ürün
  adları ya da kodları) ya da fiş (adisyon) sayısı.
- **Kademeler:** en fazla 10; her biri alt sınır, isteğe bağlı üst sınır,
  oran ve sabit tutar. Ulaşılan kademenin oranı değerin **tamamına**
  uygulanır, değer o kademenin üst sınırında kesilir. Ciroda oran yüzde
  (en fazla %100), adet ve fişte birim başına TL'dir.
- **Puan planı:** ürün kuralları (ör. "latte" satışı başına 1 puan, en
  fazla 20 kural), tamamlanan görev başına puan ve en fazla 10 ödül eşiği.
- Bir işletmede en fazla 30 etkin plan olur. Plan arşivlenince geçmiş
  ödeme kayıtları kalır.

## Satışı kime yazıyoruz

Satış kayıtlarında henüz garson → personel eşlemesi yok (34. aşamada
gelecek). Bu yüzden iki seçenek var:

- **Mesaiye göre (SHIFT):** satış, o anda o şubede giriş yapmış ve plana
  dahil olan kişiler arasında eşit bölünür. Kimse yoksa "kimseye yazılmayan"
  olarak ayrı gösterilir.
- **Şube toplamı (BRANCH):** şubenin toplamı herkese sayılır (takım hedefi).

İptal edilen satış sayılmaz. Satış modülü kapalıysa satışa dayalı değerler
hesaplanmaz ("satış verisi yok"), görev ve elle puanlar sayılmaya devam eder.

## API

| Yöntem | Yol | Yetki | Açıklama |
| --- | --- | --- | --- |
| GET | `/bonus/my` | `BONUS_SELF` | kişinin planları, bu dönem ve son iki dönem; her planda `businessToday` (işletmenin takvimindeki bugün, `/bonus/plans` ve sonuçtaki plan da aynı alanı taşır) |
| GET | `/bonus/plans` | `BONUS_MANAGE` | planlar ve bu dönemin özeti |
| POST | `/bonus/plans` | `BONUS_MANAGE` | plan oluştur |
| PUT | `/bonus/plans/:id` | `BONUS_MANAGE` | planı değiştir (sonuçlar yeniden hesaplanır) |
| DELETE | `/bonus/plans/:id` | `BONUS_MANAGE` | planı arşivle |
| GET | `/bonus/plans/:id/results?day=` | `BONUS_MANAGE` | `day` gününü içeren dönemin sonuçları |
| GET | `/bonus/plans/:id/points` | `BONUS_MANAGE` | elle puan düzeltmeleri |
| POST | `/bonus/plans/:id/points` | `BONUS_MANAGE` | `{membershipId, points, reason, businessDate?}` |
| POST | `/bonus/payouts` | `BONUS_MANAGE` | ödendi / verildi işaretle (yalnızca bitmiş dönem) |
| DELETE | `/bonus/payouts/:id` | `BONUS_MANAGE` | işareti geri al |

Tutarlar API'de TL, veritabanında kuruş. Ödendi işaretlenince o anki tutar
kayda yazılır; plan sonradan değişse de ödenen tutar değişmez.

## Yetkiler

- `BONUS_MANAGE`: hesap sahibi (hesap geneli) ve işletme yöneticisi
  (işletme geneli). Şube müdürü ve vardiya sorumlusu prim yönetmez.
- `BONUS_SELF`: herkes, yalnızca kendi primini görür.

## Veri

- `bonus_plans`, `bonus_payouts`, `bonus_point_adjustments` tabloları;
  hesap bazlı RLS (`tenant_isolation`) ve değer sınırları için CHECK
  kısıtları. Aynı kişi ve dönem için tek ödeme kaydı.
- Plan, ödeme ve puan değişiklikleri denetim kaydına yazılır; üç tablo
  hesabın KVKK dışa aktarımına eklendi.

## Kapsam dışı

- Garson eşlemesi yok; satış mesaiye ya da şubeye göre yazılır (34. aşama).
- Prim bordroya otomatik eklenmez; ödeme işareti yalnızca kayıttır.
- Telefon uygulamasında yönetici ekranı yok; yönetici web panelini kullanır.
