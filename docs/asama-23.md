# 23. aşama: web'de vardiya talepleri (yönetici paneli ve personel mobil web)

22. aşamada telefona gelen vardiya değişikliği, takas ve devir talepleri
artık web'de de var. Telefon uygulamasını indiremeyen personel tarayıcıdan
(V1, `/m`) talep açabilir; yönetici web panelinden (V2, `/panel`) talepleri
görüp onaylar ya da notla reddeder. API değişmedi; 22. aşamanın uçları
kullanılıyor.

## Ne eklendi

### Personel (V1 mobil web, `/m/vardiya`)

- **Vardiyam** sayfası telefondakiyle aynı düzende: önce **Size gelen
  teklifler** (Kabul et / Geri çevir), sonra önümüzdeki iki hafta, en altta
  **Talepler** (durum, yönetici notu, açık talebi Geri çek).
- Kişinin kendi ileri tarihli her vardiyasının altında **Değişiklik iste**
  bağlantısı var; o vardiya için açık talep varsa yerine "… talebi açık"
  yazar.
- **Değişiklik iste** sayfası (`/m/vardiya/talep?vardiya=…`): saat
  değişikliği, takas ya da devir; isteğe bağlı not. Saat denetimi telefondaki
  kodun aynısı (`apps/web/src/lib/shiftRequests.ts`, mobildeki dosyanın
  kopyası). Gönderince Vardiyam'a döner, talep öne alınmış ve çerçeveli.

### Yönetici (V2 panel)

- Menüye **Vardiya talepleri** eklendi (izin: `SHIFT_MANAGE`). Onayınızı
  bekleyen talep sayısı menüde kırmızı rozetle görünür.
- **Vardiya talepleri** sayfası (`/panel/vardiya-talepleri`): "Açık" ve
  "Sonuçlanan" (son 30 gün) sekmeleri, birden çok şube varsa şube süzgeci.
  Onay bekleyenler önde. Her talepte kim ne istiyor, not, talep ve karar
  zamanı.
- **Çakışma uyarısı** telefondakiyle aynı kuralla çalışır: sunucu her bekleyen
  talep için "onaylansa uygulanabilir mi" denetimini yapar (aynı saatte başka
  vardiya, onaylı izin, kişi artık o şubede değil, vardiya geçmiş). Sorun
  varsa "Şu an onaylanamaz: …" uyarısı çıkar ve **Onayla** kapalıdır.
  Yönetici **Reddet…** ile isteğe bağlı not yazarak reddeder; notu personel
  görür.
- Kişi kendi talebine karar veremez (hesap sahibi hariç); sayfada "Bu talebe
  siz karar veremezsiniz" yazar.
- **Vardiya planı** sayfasında seçili şubede onay bekleyen talep varsa üstte
  uyarı ve **Talepleri aç** düğmesi; açık talebi olan vardiyalar planda
  turuncu çerçeveyle görünür.

### Web bildirimleri

Zildeki bildirime tıklayınca artık doğrudan ilgili talep açılır:

| Olay | Kime | Açılan sayfa |
|---|---|---|
| Onay bekleyen talep | Yönetici | `/panel/vardiya-talepleri?id=…`, talep en üstte ve çerçeveli |
| Takas/devir teklifi, geri çevrildi, onaylandı, reddedildi | Personel | `/m/vardiya?talep=…`, talep en üstte ve çerçeveli |

Talep o arada sonuçlandıysa yönetici sayfasında "artık açık değil:
onaylandı/reddedildi" bilgisi çıkar; silinmişse personel sayfasında "artık
listede yok" yazar.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/web/src/pages/panel/ShiftRequestsPage.tsx` | Yönetici talepler sayfası, ret penceresi |
| `apps/web/src/pages/panel/ShiftPlanPage.tsx` | Plan üstü uyarı, açık talepli vardiya işareti |
| `apps/web/src/pages/panel/PanelLayout.tsx` | Menü öğesi ve rozet |
| `apps/web/src/pages/staff/MyShiftsPage.tsx`, `ShiftRequestPage.tsx`, `StaffShell.tsx` | Vardiyam, Değişiklik iste |
| `apps/web/src/lib/shiftRequests.ts`, `format.ts`, `queries.ts`, `api/types.ts` | Ortak mantık, metinler, sorgular, tipler |
| `apps/web/src/components/NotificationBell.tsx` | Bildirimden talebe doğrudan geçiş |
| `apps/web/src/routes.tsx` | Yeni yollar |
| `apps/web/src/pages/shiftRequests.test.tsx` | 16 yeni test (web'de toplam 186) |

## Kapsam dışı

- Talepler hâlâ şube içinde; başka şubeden iş arkadaşıyla takas yok.
- Açık talep süresi dolunca kendiliğinden kapanmaz (22. aşamadaki gibi).
- Yönetici web'de talep adına vardiyayı elle de değiştirebilir (Vardiya
  planı); bu durumda talep onaylanırken sunucu yeniden denetler ve sorun
  varsa uyarır.

## Onur'a kalanlar

Bu aşama yeni bir hesap, ödeme ya da ayar gerektirmiyor. Daha önce yazılanlar
geçerli (telefona gerçek bildirim için Expo/Apple/Firebase, mağaza hesapları,
test sunucusu kurulumu).

Test sunucusu açılınca denemek için:

1. Bir personel hesabıyla tarayıcıdan `/m/vardiya` açın, bir vardiyada
   **Değişiklik iste** → Takas seçip gönderin.
2. İş arkadaşının hesabıyla zildeki bildirime tıklayın, teklif üstte açılır;
   **Kabul et**.
3. Yönetici hesabıyla panelde zile tıklayın; **Vardiya talepleri** sayfası
   talep üstte olarak açılır. **Onayla** deyin ve Vardiya planı'nda iki
   kişinin saatlerinin yer değiştirdiğini görün.
