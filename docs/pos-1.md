# POS-1: Satış ekranı temeli, katalog, hızlı satış

Plan: `docs/pos-plan.md` (POS-1). Bu belge yapılanı, kararları ve sonraki
aşamaların (POS-2 …) dayanacağı parçaları anlatır.

## Ne yapıldı

- **Modül ve yetki.** Yeni ücretli modül `POS` ("Satış ekranı", `SALES`
  ister, varsayılan kapalı, öneri fiyat şube başına ₺490/ay). Yetkiler
  `POS_SELL` (terminalde satış) ve `POS_MANAGE` (katalog, şube fiyatı, ödeme
  yöntemi, terminal, PIN); kapsam ABR. Hazır roller: sahip ve işletme
  yöneticisi ikisi (işletme), şube müdürü ikisi (şube), vardiya sorumlusu ve
  personel `POS_SELL` (şube). Göç mevcut hesapların hazır rollerine de ekler.
- **Terminal.** `PosTerminal`, kiosk deseniyle: 15 dk'lık 8 karakterlik
  eşleme kodu → `ipt_...` cihaz anahtarı (yalnız SHA-256 özeti saklanır).
  Panelden "Bu cihazı terminal yap" kod yazmadan eşler. Kaldırılan
  terminalin anahtarı anında düşer. Cihaz uçları oturumsuzdur; anahtar dar
  `SECURITY DEFINER` fonksiyonlarıyla (`pos_terminal_resolve`,
  `pos_terminal_pairing_resolve`) hesaba çözülür, gerisi RLS altında.
- **Personel PIN'i.** `PosStaffPin` (4–6 rakam, scrypt; aynı rakam tekrarı ve
  ardışık PIN reddedilir). Yönetici ya da kişinin kendisi belirler
  (iade onayı verenlerde sınır: `docs/pos-4.md`, "Büyük iadede ikinci onay"). Terminalde
  şubede `POS_SELL`'i olan ve PIN'i bulunan kişiler listelenir; ad + PIN ile
  giriş, `pss_...` imzalı 12 saatlik personel oturumu (`X-Pos-Session`).
  5 hatalı denemede 15 dk kilit (423 `POS_PIN_LOCKED`, işlem kaydına yazılır);
  yöneticinin PIN'i yenilemesi kilidi açar. Oturum PIN'in özetinden türeyen
  sürüm taşır: PIN değişince eski oturumlar düşer. Yetki her istekte yeniden
  okunur (kişiye özel istisna dahil).
- **Satış kataloğu.** `PosMenuCategory` (renk, sıra, varsayılan rapor
  kategorisi), `PosMenuItem` (kod, barkod, fiyat, KDV on binde, renk, sıra,
  satışta mı, rapor kategorisi, `productKey`), `PosMenuItemPrice` (şube
  fiyatı ve "bu şubede satışa kapalı"). `productKey` satış satırının ürün
  anahtarıdır ve ad değişse de sabit kalır: reçete (stok düşümü), raporlar
  ve eşlemeler ürünü kaybetmez. Ürün kartında reçete maliyeti ve net fiyata
  göre kâr marjı görünür. Her fiyat değişikliği (varsayılan ya da şube)
  38. aşamanın `sale_price_changes` tablosuna eski/yeni, kim, neden ile
  yazılır ve "Fiyat değişiklikleri" raporunda görünür. "Kasadan gelen
  ürünleri içe al" eski kasanın ürünlerini aynı anahtarla kataloğa taşır.
- **Ödeme yöntemleri.** `PosPaymentMethod` (tür, ad, gün sonu kasa kapanış
  kalemi). İlk açılışta Nakit, Kredi kartı, Yemek kartı gelir. Kalem yalnız
  belirli adları sayıyorsa yöntemin adı o kalemin `label_match` listesine
  eklenir; tür uyuşmazlığı reddedilir. Son açık yöntem arşivlenemez.
- **Adisyon ve hızlı satış.** `PosTicket` (OPEN/PAID/CANCELLED, `version`,
  şubede artan `number`, iş günü), `PosTicketLine`, `PosTicketPayment`,
  `PosTicketEvent` (yalnız eklenir). Komutlar `POST /pos/tickets/:id/commands`:
  `ADD_ITEM` (ürün ya da barkod; aynı ürün adedi artırır), `SET_QUANTITY`,
  `REMOVE_LINE`, `SET_CUSTOMER` (telefon ya da sadakat kart kodu; ham telefon
  saklanmaz, maskeli etiket ve üye adı gösterilir), `PAY` (tek ödeme,
  adisyonu kapatır; nakitte verilen ve para üstü), `DISCARD` (boş adisyon).
  Aynı `clientOpId` ikinci kez uygulanmaz (`duplicate: true`); sürüm
  tutmazsa 409 `TICKET_VERSION` ve güncel adisyon; kapanmış adisyonda 409
  `TICKET_CLOSED`. Eşzamanlı komutlar satır kilidiyle sıralanır.
- **Tek yazma yolu.** Her komut aynı işlemde adisyonu var olan
  `sales-writer.upsert` ile şubenin "Satış ekranı" kaynağına (yeni tür
  `SalesSourceKind.POS`, şube başına bir tane, ilk satışta açılır) yazar:
  açıkken `OPEN`, ödenince `COMPLETED`. Kalemi kalmayan açık adisyonun
  kaydı silinir (stok kancası geri alır). Yazmadan önce kaynağın eşlemeleri
  katalogdan doldurulur (ürün → rapor kategorisi, ödeme adı → tür, personel
  → üyelik); POS'ta elle eşleme gerekmez. Sonuç: Satışlar, Fişler, 38. aşama
  raporları, şüpheli işlem bildirimi, stoktan düşüm, sadakat puanı ve prim
  değişmeden çalışır. `sales-writer`'a iki isteğe bağlı alan eklendi
  (`NormalizedItem.productKey`, `NormalizedSale.customerRef`); verilmezse
  davranış aynıdır.
- **Para.** `pos/money.ts`: kuruş, KDV dahil, kalem tutarı adet × fiyat
  (yarım kuruş yukarı), KDV kalem başına ayrıştırılır; para üstü ve hızlı
  nakit önerileri. Web tarafında aynı kurallar `lib/pos.ts`.
- **Web.** Tam ekran `/satis` (eşleme → PIN → satış ekranı: kategori,
  ürün ızgarası, arama, barkod tamponu, adisyon paneli, nakit/kart ödeme ve
  para üstü, bekletme ve bekleyenler, müşteri, son satışlar, F2/F8/F9
  kısayolları, 5 dk hareketsizlikte kilit). Panel: `/panel/satis-ekrani/katalog`,
  `/odeme-yontemleri`, `/terminaller` (terminaller ve personel PIN'leri),
  `/pinim`. Satış kaynakları sayfası POS kaynağını "Satış ekranı" olarak
  gösterir, anahtar ve kapatma düğmesi çıkmaz.
- **Demo.** `demo/demo-pos.ts`: modülü açar, demo satışlarındaki ürünleri
  kategori kategori kataloğa alır, her şubeye bir terminal ekler.

## Kim kimin PIN'ini yönetir

PIN'i bilen kişi kasada o kişinin adına oturum açar. PIN belirlemek, üretmek ve
kaldırmak (`PUT/DELETE /pos/staff/:membershipId/pin`) bu yüzden şu kurala bağlıdır
(`src/pos/pin-rights.ts`):

- Kişi kendi PIN'ini her zaman yönetir.
- Hesap sahibinin PIN'ini yalnız hesap sahibi yönetir.
- Diğerlerinde yetkili, kişinin satış yaptığı en az bir şubede `POS_MANAGE`
  taşır **ve** kişinin PIN'le kullanabildiği bütün izinlere en az aynı
  genişlikte sahiptir. Kişiye özel istisnalar iki tarafta da sayılır. "Kendisi"
  kapsamındaki izinler (kendi mesaisi, izni, primi) başkasına yetki vermediği
  için sayılmaz.
- PIN'le kullanılabilen izinler `PIN_PERMISSIONS` listesindedir
  (`src/access/till-permissions.ts`): satış ekranı, el terminali ve PIN'le
  verilen onayın gerçekten okuduğu izinler. İşletme, şube, rapor, finans ya da
  özlük görme gibi yalnız panelde işe yarayan izinler sayılmaz; bu yüzden yalnız
  satış izinleri olan özel bir "kasa sorumlusu" rolü, panel görme izni taşıyan
  kasiyerin PIN'ini yönetebilir.
- PIN oturumunun yetkisi de aynı listeyle sınırlanır (`PIN_SESSION_PERMISSIONS`,
  ek olarak yalnız asistan düğmesini gösteren `AI_USE`). Satış ekranında yeni bir
  izin okunacaksa listeye eklenir, eklenmezse oturumda bulunmaz.
- Kişi `POS_MANAGE` ya da `POS_APPROVE` taşıyorsa yetkili de bu izni onun
  taşıdığı bütün açık şubelerde taşımalıdır. Bu izni olmayan kasiyer ve garson birden
  çok şubede çalışsa da her şubesinin müdürü PIN'ini yönetir.

Aynı şubedeki hazır roller:

| Yetkili | Personel (kasiyer, garson, kurye) | Vardiya Sorumlusu | Şube Müdürü | İşletme Yöneticisi | Hesap Sahibi |
| --- | --- | --- | --- | --- | --- |
| Şube Müdürü | evet | evet | aynı şubelerdeyse evet, daha çok şubedeyse hayır | hayır | hayır |
| İşletme Yöneticisi | evet | evet | evet | aynı işletmelerdeyse evet | hayır |
| Hesap Sahibi | evet | evet | evet | evet | evet |

Denetçi satış yapmaz, PIN'i olmaz. Yalnız PIN'le çalışan kasa personelinin
taşıyabildiği izinler sınırlıdır; şube müdürü hepsini yönetir. Yetki yetmezse
403 `POS_PIN_WIDER_RIGHTS` döner. `GET /pos/staff` satırında ve
`GET /pos/staff/:id/pin-status` yanıtında `canManage` aynı kuralı söyler.

### Yetki artınca verilen PIN kalkar

Kişi `POS_APPROVE` ya da `POS_MANAGE` iznini yeni kazanır ya da daha çok şubede
taşımaya başlarsa, başkasının belirlediği PIN'i kaldırılır; kişi yenisini kendisi
belirler (Hesabım) ya da yetkili biri yeniden verir. Kişinin kendi belirlediği
PIN durur. PIN kalkınca, elle kaldırmadaki gibi, onunla açılmış satış ekranı
oturumları da biter.

`POS_APPROVE` taşıyan kişi aynı şubede `POS_REFUND` ya da `POS_PAYMENT_VOID`
kazanınca da kural aynıdır: PIN'ini bilen müdür yoksa kendi iadesini ya da ödeme
silmesini onun adına onaylardı. Onay yetkisi olmayan kasiyerin iade izni
kazanması PIN'ini düşürmez. Bu yetkileri kazanmayan kişide (kasiyer, garson,
kurye) hiçbir şey değişmez.

| Değişiklik | Yanıt |
| --- | --- |
| `PATCH /members/:id` (rol, birim) | PIN kaldırıldıysa `pinRemoved: true` |
| `PUT`, `DELETE …/permission-overrides…` | PIN kaldırıldıysa `pinRemoved: true` |
| `POST /branches/:id/copy` (`memberIds` gönderildiyse) | PIN'i kaldırılan kişinin `members.added[]` satırında `pinRemoved: true` |
| `POST /invitations/accept` | PIN kaldırıldıysa `pinRemoved: true`. Davette verilen PIN de böyledir: bu izinleri taşıyan role davet edilen kişi PIN'ini kendisi belirler. |
| `PATCH /roles/:id` (`permissions` gönderildiyse) | `pinRemoved`: PIN'i kaldırılan kişi sayısı (0 olabilir) |

Karşılaştırma değişiklikten önceki ve sonraki şubeler üzerinden, hesabın PIN
kilidi altında yapılır (`src/pos/pin-authority.ts`). Süreli geri alınmış izin
(bitiş tarihi olan `REVOKE`), süre dolunca geri geleceği için kişide duruyor
sayılır: bu sürede de PIN'ini yalnız o izne göre belirleyebilecek kişi belirler,
süreli geri almayı eklemek, kaldırmak ya da süresinin dolması PIN'i düşürmez.
Kalıcı geri alma izni gerçekten kaldırır; ona sonradan bitiş tarihi konursa kişi
izni yeniden kazanmış sayılır ve verilen PIN kalkar. Kişinin o an kasada ne
yapabildiği bundan etkilenmez. Yeni şube açmak tek başına PIN kaldırmaz; kişi
şube kopyalamayla yeni şubeye eklenirse kural uygulanır. Bu kayıtlar hesabın PIN sırasına girer: sıra doluysa 409
`POS_PIN_BUSY` dönebilir, istek yeniden gönderilir.

## API

| Uç | Kim | Ne |
| --- | --- | --- |
| `GET/POST /pos/terminals`, `POST /pos/terminals/pair-here`, `PATCH/DELETE /pos/terminals/:id`, `POST /pos/terminals/:id/pairing-code` | POS_MANAGE (şube) | Terminaller |
| `GET /pos/staff?branchId`, `PUT/DELETE /pos/staff/:membershipId/pin` | POS_MANAGE (şube) | Personel PIN'leri; listede kişi başına `canManage` |
| `GET/PUT /pos/me/pin` | POS_SELL | Kendi PIN'i |
| `GET /pos/menu`, `GET /pos/menu/link-options`, `POST /pos/menu/categories`, `PATCH /pos/menu/categories/:id`, `PUT /pos/menu/categories/order`, `POST /pos/menu/items`, `PATCH /pos/menu/items/:id`, `PUT /pos/menu/items/order`, `POST /pos/menu/import` | POS_MANAGE (işletme) | Katalog |
| `PUT /pos/menu/items/:id/branches/:branchId` | POS_MANAGE (şube) | Şube fiyatı ve satış durumu |
| `GET/POST /pos/payment-methods`, `PATCH /pos/payment-methods/:id` | POS_MANAGE (işletme) | Ödeme yöntemleri |
| `POST /pos/terminal/pair`, `GET /pos/terminal`, `POST /pos/session` | Cihaz anahtarı | Eşleme, terminal ve personel listesi, PIN girişi |
| `GET /pos/session`, `GET /pos/menu/terminal` (ETag), `POST/GET /pos/tickets`, `GET /pos/tickets/:id`, `POST /pos/tickets/:id/commands` | Cihaz + personel oturumu | Satış |

Terminal hataları: 401 `POS_TERMINAL_NOT_PAIRED`, 401 `POS_SESSION_REQUIRED`,
403 `MODULE_DISABLED` (`POS` ya da `SALES`), 403 `ACCOUNT_READ_ONLY` (yazma),
403 `POS_BRANCH_CLOSED`, 403 `POS_NOT_ALLOWED`.

## Varsayımlar

- "Şube fiyatı (geçerlilik)" şube başına geçerli fiyat ve satış durumu
  olarak yapıldı; ileri tarihli fiyat planlama yok (fiyat geçmişi fiyat
  değişikliği kaydında).
- POS-1'de açık adisyondan kalem çıkarmak gerekçe istemez (ödemeden önceki
  sepet düzeltmesi); her çıkarma olay günlüğünde kişi ve zamanla durur.
  Gerekçeli kalem silme, ikram, indirim ve iptal POS-4'te.
- Kişi terminalde adına dokunup PIN girer (PIN-yalnız giriş yok); PIN'ler
  hesapta tekil olmak zorunda değildir.
- Modül fiyatı öneridir (₺490/şube/ay).

## Sahte sağlayıcı ve gerçek entegrasyona kalanlar

POS-1 gerçek cihaz gerektirmez: kart ödemesi "kart" yöntemiyle kaydedilir,
terminal sorgusu yoktur (POS-5'te `CARD_TERMINAL_DRIVER`). ÖKC/yazarkasa,
fiş yazdırma ve satış e-belgesi bu aşamada yoktur (POS-6, POS-9).

## POS-2 için notlar

- Seçimli kalem: `PosTicketLine`'a `parentLineId` eklenip `ADD_ITEM`
  seçimlerle genişletilir; `ticketToSale` (`pos/mirror.ts`) alt satırları
  `inBundle` ile yazar. Toplam ve KDV `pos/money.ts` `totalsOf`'tan.
- Komut eklemek: `pos.dto.ts` `COMMAND_TYPES` + `tickets.service.ts`
  `apply` içinde yeni `case`; olay günlüğü ve satış yansıtması ortaktır.
- Opsiyonun reçete eşi `StockRecipeOption.saleKey` ile, ürününki
  `PosMenuItem.productKey` ile.
