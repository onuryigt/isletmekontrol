# 8. aşama: günlük satış kartları ve personel maliyeti oranı

Genel bakış ekranı artık işletme sahibine günün durumunu tek bakışta verir:
bugünün net cirosu, dün ve geçen haftanın aynı günüyle karşılaştırma, şube
kırılımı ve personelin bugün kaça mal olduğu, bunun ciroya oranı. Kasa
markasına bağlı bir şey eklenmedi; satış verisi 7. aşamadaki dosya ve kasa
bağlantısından gelir.

## Ücret verisi

| Tablo | Ne tutar |
| --- | --- |
| `member_pay_rates` | Kişi (üyelik), ücret tipi (`HOURLY` / `MONTHLY`), tutar (kuruş), aylık çalışma saati (aylıkta saatlik maliyete bölmek için, varsayılan 225), geçerlilik başlangıcı (gün), giren kişi |

- Ücret **geçmişlidir**: her kayıt bir günden itibaren geçerlidir. Bir günün
  maliyeti o gün geçerli olan kayıtla hesaplanır; zam geçmiş günleri
  değiştirmez. Aynı kişi ve gün için ikinci giriş öncekinin yerine geçer.
- Girilen tutar **işverene toplam maliyettir** (brüt ücret, SGK primi vb.
  dahil). SGK ya da vergi hesabı yapılmaz; işletme kendi rakamını girer.
- Tablo `account_id` taşır ve RLS ile hesaba kilitlidir. Kişi listesi
  (`/members`) ücret içermez. Kişisel veri dışa aktarımında kişi kendi ücret
  geçmişini görür; hesap dışa aktarımında bütün kayıtlar vardır.
- İşlem kaydına "ücret girildi / silindi" yazılır; **tutar yazılmaz**.

## İzinler

| İzin | Kapsam | Ne açar |
| --- | --- | --- |
| `PAYROLL_VIEW` | hesap / işletme / şube | Ücretleri, personel maliyetini ve oranı görmek |
| `PAYROLL_MANAGE` | hesap / işletme | Ücret girmek, değiştirmek, silmek |

- Hazır rollerden yalnızca **hesap sahibi** bu izinlere sahiptir (geçiş
  mevcut sahip rollerine de ekler). Müdür ve personel rolleri ücret görmez;
  sahip isterse özel bir role verebilir.
- Hesap sahibi dışında kimse kendi ücretini giremez ya da değiştiremez.
- Kapsam kişinin çalıştığı şubelere göredir: işletme kapsamlı bir yetkili,
  bütün hesapta çalışan (birimi olmayan) hesap sahibinin ücretine dokunamaz.

## Genel bakış ucu

`GET /overview/daily?day=YYYY-MM-DD&businessId=&branchId=`

- `day` verilmezse bugün; gelecek gün reddedilir. Gün, şubenin (yoksa
  işletmenin) saat dilimine göredir.
- Üç gün döner: seçilen gün, bir önceki gün, geçen haftanın aynı günü.
  Bugün seçiliyse ayrıca önceki iki günün **şu anki saate kadarki** kısmı da
  döner; ekran karşılaştırmayı bununla yapar (öğlen 12'deki ciro dünün
  tamamıyla değil, dünün öğlen 12'sine kadarıyla kıyaslanır).
- `sales` yalnızca `SALES_VIEW` kapsamındaki şubeler için gelir, izin yoksa
  `null`. Rakamlar: net ciro, brüt, iade, fiş, ortalama sepet, iptal sayısı.
- `labor` yalnızca `PAYROLL_VIEW` kapsamındaki şubeler için gelir, izin
  yoksa `null`. Maliyet giriş-çıkış kayıtlarından hesaplanır (gün sınırında
  kesilir, içeride olanlar şu ana kadar sayılır); planlanan vardiyaların
  maliyeti de ayrıca verilir. Ücreti girilmemiş kişiler `missingRates`
  listesinde döner ve maliyete katılmaz.
- **Oran** (personel maliyeti / net ciro, %) yalnızca hem satış hem ücret
  izninin kapsadığı şubeler için hesaplanır; toplam oran da yalnız bu
  şubeler üzerinden. Ciro sıfırsa oran boştur.
- İki izin de yoksa 403; kapsam dışındaki işletme ya da şube filtresi 403,
  başka hesabın kimliği 404.

## Ekranlar

- **Genel bakış:** satış izni olanlara üç kart (bugün, dün, geçen hafta aynı
  gün; değişim yüzdesi, fiş, ortalama sepet, iade/iptal), ücret izni
  olanlara maliyet kartı (oran, maliyet, çalışılan ve planlanan saat).
  Birden çok şube varsa şube tablosu ve şube seçimi; gün seçici. Bugün
  açıksa beş dakikada bir yenilenir. Satış hiç gelmemişse "Satış kaynağı
  ekle" yönlendirmesi; ücreti eksik kişi varsa uyarı ve "Ücret gir".
- **Kişiler:** ücret izni olana her kişinin güncel ücreti ve "Ücret"
  düğmesi; pencerede geçmiş, yeni ücret (saatlik/aylık, aylık saat,
  geçerlilik günü) ve kayıt silme.

## Bilinen sınırlar

- Maliyet giriş-çıkış kaydına dayanır; kayıt eksikse maliyet eksik çıkar.
  Fazla mesai, gece zammı, prim gibi kalemler yoktur.
- Aylık ücret gün sayısına değil çalışılan saate bölünür; izin günleri ve
  ücretli izin maliyete yansımaz.
- Ciro KDV dahildir; oran buna göre hesaplanır.
