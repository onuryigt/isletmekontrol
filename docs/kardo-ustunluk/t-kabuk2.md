# İkinci tur: kabuk2 (menü, palet, yardım balonu, bildirimler, destek, yenilikler, mağaza)

Dal: `kardo/t-kabuk2`. Göç yok (sunucu değişiklikleri mevcut tablolarla yapıldı). Kardo'ya bu turda girilmedi; kaynak `denetim-c.md` satır 24, 27–31, `denetim-b.md` madde 25 ve ilk tur `kabuk.md` "Yapılmayanlar".

## Denetim maddeleri

| Kaynak | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| C-24 ⌘K paleti | Her sayfada tek satırlık açıklama; sonuçlar menü gruplarına göre başlıklı | İkinci satırda yalnız grup adı; bölümler "Sayfalar / Ayarlar / kayıtlar / Eylemler" | Menüdeki bütün sayfalar için kendi metnimizle tek satırlık açıklama (`lib/navDescriptions.ts`; satırdaki `desc` alanı da kabul edilir). Aramada sayfa sonuçları menü grubu başlıkları altında, alt satırda açıklama; klavye sırası görünen sırayla aynı. Boş aramada "Son açılanlar" satırında grup · açıklama (`components/shell/CommandPalette.tsx`, `lib/shellIndex.ts`) | Kapandı. Biz: açıklama ve grup başlıklarına ek olarak kayıt araması (kişi, fiş, fatura, ürün) Kardo'da yok |
| C-27 Yardım balonu | Sağ altta bağlama göre balon: "bu sayfayı göstereyim mi?", rehberler, panel turu, destek | Üst çubuk yardım menüsünde hepsi var. "Göstereyim mi?" önerisi de aslında vardı: `TourHost` ilk girişte sağ altta "Kısa bir tur ister misiniz?" kartı (erteleme, bir daha gösterme) — denetim bunu kaçırmış | Sağ altta kalıcı yardım balonu: sayfanın adı, menüdeki yeri ve açıklaması; "Bu sayfayı göster" (süre ve tur durumu), panel turu, rehberler, yardım merkezi, açık sayfa eklenmiş destek talebi, her yerde ara; "Balonu gizle" (hesaba göre hatırlanır, üst çubuk yardım menüsünden geri açılır). Öneri kartı balonun üstüne kaydırıldı (`components/shell/HelpBubble.tsx`, `TopBarTools.tsx`, `TourHost.tsx`, `PanelLayout.tsx`) | Kapandı. Biz: sayfa açıklaması, tur süresi/durumu ve gizleme seçeneği ek. WhatsApp hattı dış hesap ister (aşağıda) |
| C-28 Ek paket mağazası | Kategori çipli paket listesi; kredi satın alma; taksit | Kategori açılır liste | Kategori çipleri: "Tümü" başta, her çipte sekme ve aramaya göre sayı, `aria-pressed`, dar ekranda tek satırda yatay kaydırma (`pages/panel/market/MarketPage.tsx`) | Çipler: eşit. Kredi satın alma ve taksit açık (aşağıda) |
| C-29 Bildirimler | Toplu okundu, toplu silme, ayrı sayfa | Zil listesi ve "tümünü okundu"; silme ucu ve sayfa yok | API: `DELETE /notifications/:id`, `POST /notifications/delete` (`{ids}` seçilenler ya da `{scope:'READ'}` okunmuşların tümü), `POST /notifications/read-selected`; her sorgu kişinin kendi bildirimiyle sınırlı ve satır güvenliği altında. Web: `/panel/bildirimler` sayfası (Tümü/Okunmamış sayılı sekmeler, satır seçimi, seçilenleri okundu/sil, okunmuşları sil, onay pencereleri, sayfalama, boş/yükleniyor/hata, dar ekranda kart); zilde "Tümünü gör"; menüde Genel › Bildirimler (`apps/api/src/notifications/*`, `pages/panel/notifications/NotificationsPage.tsx`, `components/NotificationBell.tsx`) | Kapandı. Eşit+ (silmeler onaylı, başkasının bildirimine dokunulamaz) |
| C-30 Destek talepleri | Talebi iptal; başlıkta sayı | Kapat/yeniden aç var; sayaç yok | Başlık "Destek talepleri (n süren / toplam)", sekmelerde sayı; liste yanıtında süzgeçten bağımsız `counts`. "Talebi iptal et": yalnız açan kişi, destek henüz yanıt vermemişken; talep kapanır, yazışmaya iptal notu düşer, ayrı denetim eylemi `support.ticket_cancelled` (`apps/api/src/support/*`, `apps/api/src/audit/audit.ts`, `pages/panel/support/SupportPage.tsx`, `SupportTicketPage.tsx`) | Kapandı. Biz: iptal denetim kaydında ayrı görünür, kişi yazarsa talep yeniden açılır |
| C-31 Yenilikler | Sütunlu tablo (Yenilik, Tür, Modüller, Tarih) | Kart listesi | Kart/tablo görünüm değiştirici; seçim tarayıcıda hatırlanır; dar ekranda her zaman kart (`pages/panel/help/ReleaseNotesPage.tsx`) | Kapandı. Biz: okunmamış rozeti ve ayrıntı sayfası ek |
| B-25 Muhasebe menüsü | Adisyonlar, Hesaplar, Satılan Ürünler, Ödemeler, Tutar Hatalı, Satış/Alış Faturaları ayrı satırlar | Bu sekmeler yalnız "Satış ekranı › Ödeme raporları" içinde; satış/alış faturası satırı yok | Muhasebe › Satış kayıtları: Günlük hesap, Satılan ürünler, Ödemeler, Tutar hatalı, Hesaplar (ödeme raporlarının sekmelerine derin bağlantı); Muhasebe › Cari ve fatura: Satış faturaları, Alış faturaları (`?tur=`). Menü artık adresteki sorguyu da tanıyor: sekme satırı etkinken yalnız o satır vurgulanır (`lib/navMenu.ts itemMatches/activeItem`, `NavMenu.tsx`) | Kapandı. "Adisyonlar" bizde "Satış ve kasa › Fişler" (aynı sayfa iki menüde tekrarlanmadı) |
| Kabuk açığı: Muhasebe tek grup | "Muhasebe Kayıtları" tek grup | "Gider ve kasa" ve "Cari ve fatura" ayrı gruplar | Tek "Muhasebe" grubu; alt başlıklar Satış kayıtları, Gider ve kasa, Cari ve fatura. Kaynak gruplar (`gider`, `cari`) ve kimlikleri korunur, çizimde `within: 'muhasebe'` ile birleşir; diğer ekipler satırlarını yine eskisi gibi ekler (`PanelLayout.tsx navFor`) | Kapandı |
| Kabuk açığı: raporlar tek grupta | Raporlar tek grupta, alt gruplu | Satış, gider-kasa, KDV, sadakat, denetim raporları kendi alanlarının gruplarında | Hepsi "Raporlar" grubunda: Satış (Satış raporları, Sadakat raporu), Finans (Gider ve kasa raporları, KDV raporları), Operasyon (Denetim raporu), Çalışan | Kapandı |
| Kabuk açığı: palette açıklama | — | Yok | C-24 ile kapandı | Kapandı |
| Denetim C 4. bölüm: "⌘K Biz" abartılı | Sayfa açıklaması ve grup başlığı yok | — | C-24 ile kapandı | Artık geçerli: Biz |

## Diğer ekipler için not

- Menüde `gider` ve `cari` grupları kaynakta ayrı durur, ekranda tek "Muhasebe" grubunda alt başlık olarak görünür. Satırınızı yine `gider` ya da `cari` dizisine ekleyin.
- Rapor sayfalarını `raporlar` grubuna `section: 'Satış' | 'Ürün' | 'Finans' | 'Operasyon' | 'Çalışan'` ile ekleyin.
- Yeni satıra tek satırlık açıklama: satırda `desc: '...'` ya da `lib/navDescriptions.ts` içine tek satır. Testte kapsam %90'ın altına düşerse uyarır.
- Aynı sayfanın sekmesine menü satırı gerekiyorsa adres `...?sekme=x` olabilir; menü sorguyu tanır.

## Yapılmayanlar

- Ek paket mağazasında yapay zekâ kredisi satın alma ve taksit seçeneği: gerçek ödeme sağlayıcısı gerekir (taksit "paket" ekibinin işi).
- Yardım balonunda WhatsApp destek hattı: işletme hesabı ve numarası gerekir.
- Telefonda (sm altı) yardım balonu gösterilmiyor: sayfa düğmelerini örtmesin diye; aynı bağlantılar üst çubuktaki yardım menüsünde.
- Destek talebinde ayrı "İptal edildi" durumu açılmadı: durum serbest metin; platform tarafındaki süren/kapanan süzgeçleri bozulurdu. İptal "kapandı + iptal notu + ayrı denetim eylemi" olarak tutuluyor.

## Sınama

Hepsi `agir.sh` sırasından, Node 22 ile.

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → hatasız.
- `apps/api` veritabanlı (PG_PORT=54435): `test/notifications.e2e-spec.ts`, `test/support.e2e-spec.ts` → 24/24 geçti (yeni: yalnız kendi bildirimini okundu yapma/silme, başka kişi ve hesaba karşı; iptal yalnız açan kişi ve yanıt gelmeden, liste sayaçları).
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → hatasız.
- `apps/web` yeni testler: `pages/panel/kabuk2.test.tsx` 12/12 (sorgulu menü satırı eşleşmesi, Muhasebe birleşimi ve sırası, kaynak grup kimlikleri, Raporlar alt başlıkları, Bildirimler satırı, açıklama kapsamı, palet dizininde açıklama/alt başlık, çizimde tek etkin satır, palette grup başlıkları ve açıklama, yardım balonu gizle/geri aç, balondan tur başlatma); `notifications/NotificationsPage.test.tsx` 11, `support/SupportCancel.test.tsx` 4, `help/ReleaseNotesView.test.tsx` 3, `market/MarketPage.test.tsx` 16 → hepsi geçti.
- Menü yapısına dokunan mevcut testler: `navMenu`, `shell`, `finance`, `ledger`, `ebelge`, `loyalty`, `salesReports`, `phase51`, `businessModel`, `apiAccess`, `receipts`, `modules`, `phase54`, `ackDocuments`, `posHub`, `notices`, `stock`, `MarketPage` → geçti. Yeni yapıya göre güncellenen beklentiler: Muhasebe grubu ve alt başlıkları (`finance`, `ledger`, `ebelge`), raporların Raporlar grubunda olması (`finance`, `loyalty`, `salesReports`), grup listesi (`navMenu`, `shell`).
- `pos/posPanel.test.tsx` "menü izne ve modüle göre görünür" düşüyor: beklenen listede "Onay talepleri" ve "Şikâyetler" yok. Bu dal POS menü dosyalarına dokunmadı (`git diff <çıkış noktası> -- apps/web/src/pages/panel/pos/` boş); hata dalın çıkış noktasında (`57ffd298`) da var, ilgili POS ekiplerinin satır eklemesinden geliyor.
- Alt ekibin yanlışlıkla bir kez bütün web paketini koşturduğu turda (dosya listesi boş kaldı) 3065 testten 15'i düştü; düşenler bu dalın dokunmadığı dosyalarda (`design.test`, POS ekranı testlerinde zaman aşımları, `posPanel`). Değişiklik öncesiyle karşılaştırma yapılmadı.
- Tarayıcıda elle sınama yapılmadı (yerel sunucu açılmadı).

## Bizde zaten daha iyi olanlar

- ⌘K kayıt araması (kişi, fiş, fatura, ürün) ve son açılanlar.
- Açılır ve hatırlanan menü grupları, menü içi süzgeç, süreli "Yeni" etiketi, simge şeridi.
- Destek talebine dosya eki; süreli destek erişim kodu.
- Yeniliklerde okunmamış rozeti; konum satırı; renk modu.
