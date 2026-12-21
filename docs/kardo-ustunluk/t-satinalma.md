# İkinci tur · satinalma

Kapsam: Denetim B madde 1 (satın alma zinciri), 5 (sipariş önerisi) ve 13'ün "satın alma siparişiyle eşleme" kısmı. Bu turda Kardo'ya girilmedi; kaynak `denetim-b.md` ve `00-rea-harita.md`.

Dal `kardo/t-satinalma`, göç `20270301120000_purchasing`.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Satın alma (madde 1): talepler, talepten sipariş, siparişe karşı teslim, faturayla eşleme adayları, tedarikçi özeti ve karnesi | Talep → sipariş → mal kabul → fatura zinciri ve tedarikçi karnesi vardı | Yok. Stok girişi tedarikçiyi serbest metinle alıyordu | Göç ve 9 tablo (RLS + FORCE + `tenant_isolation`, hesap süzgeci kaydı); `apps/api/src/purchasing/` (servis, içgörü, denetleyici, saf hesap); `stock-invoices.ts`'de mükerrer stok koruması; web `pages/panel/purchasing/` (Özet, Talepler, Siparişler, Tedarikçiler, Ayarlar), menüde Stok ▸ Günlük işler ▸ Satın alma. **Kapandı.** | Biz. Kardo'da olmayanlar: talebi açan kendi talebini onaylayamaz (dört göz); onay sınırının üstündeki siparişi açan kişi onaylayamaz; teslim, mevcut stok girişi yolundan yazılır (son alış fiyatı, parti ve son kullanma, maliyet geçmişi); teslimi gerekçeyle geri alma; fatura ile teslim aynı malı iki kez stoğa sokamaz; her adım denetim kaydında; şube kapsamı; fiyatlar yalnız fiyat görme izni olana; Excel/CSV dışa aktarma; dar ekranda kart görünümü |
| Sipariş önerisi (madde 5): kural, öneri gerekçesi ve sapmalar, teslim takvimi | Kurala dayalı öneri, "neden" ve sapma açıklaması, tedarikçi teslim takvimi | Kartta kritik/azami seviye vardı, öneri üreten kod yoktu | `purchasing.ts` `suggest`/`nextDeliveries`; `purchasing-insights.service.ts` öneri ve öneriden sipariş; tedarikçi teslim takvimi (haftanın günleri, hazırlık süresi, en az sipariş tutarı, sipariş e-postası); web "Sipariş önerisi" sekmesi. **Kapandı.** | Biz. Öneri şubedeki bütün depoların bakiyesini, yoldaki (onaylı, gelmemiş) sipariş miktarını, son N gün tüketimini ve bir sonraki teslim gününü birlikte hesaplar; her satır gerekçesini adım adım yazar; son 7 gün sapması, eksi stok, eksik tedarikçi, taslakta bekleyen sipariş uyarılır; tedarikçi başına en az sipariş tutarı altı uyarısı; düzenlenen miktarla tek tıkla taslak sipariş |
| Faturalar (madde 13, yalnız satın alma eşlemesi) | Faturayı satın alma siparişiyle eşleme | Yok | Sipariş ayrıntısında eşleme adayları (aynı tedarikçinin alış faturaları, puan ve kapsama), satır satır sipariş / teslim / fatura miktarı ve fiyatı, fark işaretleri (miktar, fiyat, siparişte yok, faturada yok), fiyat toleransı ayarı; fark varsa eşleme not ister; eşleme kaldırılabilir. **Kapandı (eşleme kısmı).** Şubeye taşıma ve irsaliye PDF'i bu ekibin kapsamı dışında. | Biz. Üçlü karşılaştırma (sipariş, teslim, fatura) ve farkın nedeni kayda geçiyor; teslim alınmış siparişe eşlenen faturanın stok girişi kendiliğinden iptal edilir |
| Sipariş belgesi ve tedarikçiye gönderim | Sipariş PDF'i ve e-posta | Yok | `GET /purchasing/orders/:id/pdf` (KDV hariç tutarlı, vergi no'lu sipariş belgesi); `GET /purchasing/orders/:id/message` konu, alıcı, gövde; arayüzde "Metni kopyala" ve "Gönderildi olarak işaretle". **Kapandı (gerçek gönderim yok).** | Eşit/biz: belge ve metin var; gönderim kullanıcının kendi e-postasından |

Denetim maddeleri:
- Madde 1: kapandı.
- Madde 5: kapandı.
- Madde 13 (satın alma siparişiyle eşleme kısmı): kapandı. Aynı maddenin "faturayı başka şubeye taşıma" ve "irsaliye PDF'i" kısımları bu ekibe verilmedi.

## Yapılmayanlar

- Gerçek e-posta gönderimi yok (görev gereği). Sunucu yalnız metni üretir; kullanıcı kopyalayıp gönderir ve siparişi "gönderildi" işaretler.
- Eşleme kaldırılıp fatura yeniden onaylanırsa (onayı kaldır + yeniden onayla) stok etkisi yeniden çalışır; bu durumda teslimle girmiş mal faturadan bir daha girebilir. Eşleme duruyorsa koruma çalışıyor; eşlemeyi kaldırmadan önce uyarı yok.
- Yeni izin eklenmedi; mevcut stok izinleri kullanıldı (görme: stok görme/giriş/yönetim; talep: giriş ya da yönetim; karar, sipariş, eşleme: yönetim; teslim: giriş). Yalnız stok girişi izni olan kişi Özet, Öneri ve Tedarikçiler sekmelerini görmez (fiyat içerdikleri için uçlar görme ya da yönetim izni ister).
- Özetteki açık/geciken sayıları karne dönemiyle (varsayılan 90 gün) sınırlı; sipariş listesindeki sayaçlar tüm zamanı sayar.
- Sipariş araması numara ve notlarda arar; tedarikçi için ayrı süzgeç var, ürün adında arama yok.
- Dar ekran (360–390 px) kodla (kart görünümü) sağlandı; tarayıcıda gözle bakılmadı.

## Sınama

Ortak sıradan (`agir.sh`), PG_PORT=54421:

- API tip denetimi (`apps/api`, `tsc --noEmit`): temiz, çıkış 0.
- Web tip denetimi (`apps/web`, `tsc --noEmit`): temiz, çıkış 0.
- Birim: `src/purchasing/purchasing.spec.ts` 17/17 geçti (teslim takvimi, öneri ve gerekçesi, fatura karşılaştırması ve tolerans, karne puanı, teslim sonrası durum).
- Veritabanı: `test/purchasing.e2e-spec.ts` 9/9 geçti: talepte dört göz ve tedarikçi sorma adımı; onay sınırında dört göz; kısmi ve tam teslimde stok seviyesi; fatura adaylarında miktar ve fiyat farkı, not zorunluluğu, mükerrer stok girişinin iptali; önce eşlenip sonra onaylanan faturanın stoğa ikinci kez girmemesi; teslimi geri alma ve teslimsiz kapatmanın iptal olması; öneri gerekçesi ve öneriden sipariş; karne, özet, Excel/CSV, PDF, e-posta metni; hesaplar arası yalıtım.
- `test/rls-coverage.e2e-spec.ts`: 3/4. Düşen denetim bu daldan değil: `PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft` başlangıç dalında (`kardo/ustunluk` 283ded41) hesap süzgecine kayıtlı değil. Satın almanın 9 modeli eksik listesinde yok; RLS ve FORCE denetimleri geçti.
- Web: `src/pages/panel/purchasing` ve `src/pages/panel/stock/stock.test.tsx` 27/27 geçti (satın almada 11: sekmeler, fiyat izni olmadan gizlenen sekmeler, özet kutucuğundan süzgeç, boş durum, öneri "Neden?" ve grup siparişi, teslimde varsayılan kalan miktar, dört göz uyarısı ve 403 iletisi, eşlemede fark notu ve mükerrer stok bildirimi, gönderim metni, tedarikçi sorma adımı, ret gerekçesi).

## Bizde zaten daha iyi olanlar

- Stok girişi altyapısı (son alış fiyatı, maliyet geçmişi, parti ve son kullanma takibi, iptal hareketleri) hazırdı; teslim alma bunu yeniden yazmadan kullanıyor.
- Alış faturasının onayında stoğa giriş (ilk turdan) zaten vardı; eşleme bunun üstüne kuruldu, ikili kayıt engellendi.
- Denetim kaydı, şube kapsamı ve satır güvenliği her yeni tabloda ve uçta aynı desende.
