DURUM: tamam

# Yeni panel — modüller arası ilişkilerin doğrulanması (ajan: ilişkiler)

Okuma: 13 Aralık 2026 (TR). Yalnızca yapı; değerler yalnızca DENEME kayıtlarının sahte değerleri.

## A. Stoklu ürün "DENEME - SİL Hammadde" — detay, hareketler, maliyet

**Detay sayfası (/stock/stock-items/<kimlik>)**
- Maliyet Geçmişi'nde tek satır var: 13 Ara, maliyet 1, birim kg, "Fatura / Transfer" sütunu boş (—). Bu satır ilk dalgada elle girilen maliyet kaydı. **DENEME-SIL-001 alış faturası maliyet kaydı oluşturmamış** (faturada birim fiyat 1 olduğu için değer aynı kalırdı; ama yeni satır yok, kaynak belge sütunu boş).
- "Kullanılan Ürünler" kartı menü modülünden besleniyor: aynı menü ürünü iki satırda görünüyor — "DENEME - SİL Ürün / Reçete / 1 kg" (ürünün Ham Maddeler satırı) ve "DENEME - SİL Ürün / Opsiyon / 1 kg" (ürüne bağlı "DENEME - SİL Ekstra" ürün opsiyonu). Satış payı sütunu %0 (satış yok). "DENEME - SİL Ürün - Kopya" burada görünmüyor (kopya reçeteyi taşımamış olabilir ya da menü ürünü olduğu için reçetesi yok — bkz. F).
- "Ürün Opsiyonları" kartı: "DENEME - SİL Öğe — 1 kg" (Ürün Opsiyonları sayfasındaki "DENEME - SİL Opsiyon" seçim grubunun öğe reçetesi). Yani stoklu ürün detayı hem ürün-opsiyonu (ürüne özel ekstra) hem seçim-grubu öğesi reçetelerini geri gösteriyor; ilki "Kullanılan Ürünler"de "Opsiyon" etiketiyle, ikincisi ayrı kartta.
- Ürün Bilgileri: oluşturulma/güncellenme saati; kritik/maksimum seviye boş.

**Stok Hareketleri › Hareket Akışı (/…/stock-movements)**
- Depo açılır listesi varsayılan "Satış Deposu (varsayılan)"; alt yazı bunun Ana Depo olduğunu söylüyor (satış deposu = Ana Depo).
- Ana Depo için 2 hareket listelendi: "Stok Girişi +1 kg → 1 kg" ve "Depo Transfer - <işletme> (Ana Depo) → <işletme> (DENEME - SİL Depo)" altında transfer açıklaması "DENEME - SİL Transfer", "-1 kg → 0 kg".
- **Fire (atık) hareketi Hareket Akışı'nda görünmüyor**, oysa Tüm Hareketler'de Ana Depo için var. İki görünüm farklı kaynak kullanıyor gibi (Hareket Akışı eski hareket tablosu, Tüm Hareketler yeni defter). Ürün geliştirme açısından önemli tutarsızlık.
- "Tüketen Ürün Sayısı 1" ve altta "Tüketen Ürünler: DENEME - SİL Ürün" (reçete ilişkisi; opsiyon/öğe kullanımları burada sayılmıyor).

**Tüm Hareketler (defter, /…/ledger)** — varsayılan aralık son 31 gün, sütunlar Tarih (saatli), Hareket Türü, Kaynak, Depo, Miktar, Hareketten Sonraki Bakiye. Bulunan hareket türleri ve kaynak sayfaları:

| hareket türü | kaynak sütunu | depo | miktar | sonraki bakiye | hangi sayfa oluşturdu |
|---|---|---|---|---|---|
| Stok Girişi | "Stok girişi" (bağlantı → stok girişi detayı) | Ana Depo | +1 kg | 1 kg | Stok Girişi (/stock/stock-inputs) |
| Depo Transferi | "Depo transferi" (düz metin) | Ana Depo | -1 kg | 0 kg | Depo Transferleri |
| Depo Transferi | "Depo transferi" (düz metin) | DENEME - SİL Depo | +1 kg | 1 kg | Depo Transferleri (aynı transferin ikinci bacağı) |
| Fire | "Fire kaydı" (düz metin) | Ana Depo | -1 kg | -1 kg | Atık Ürünler |

- Bakiye depo bazında yürütülüyor (aynı satırda yalnız o deponun bakiyesi).
- **Fatura türünde hareket yok** → taslak (onaysız) alış faturası DENEME-SIL-001 stok miktarını değiştirmemiş. Hareket türü listesinde "Fatura" ve "Fatura Onayı Kaldırıldı" bulunduğundan, faturanın stoğa ancak onaylanınca yazıldığı anlaşılıyor (onay kural gereği denenmedi).
- Sayım (Stok Kartı Eşitleme / Sayım Düzeltmesi) ve reçete tüketimi (Satış / Üretimde Kullanıldı) türünde hareket yok (eşitleme yapılmadı, satış yok).

**Stok Tüketimi (/…/stock-usages)** — varsayılan aralık dün bitişli son 30 gün; toplam tüketim 0 kg, maliyet 0. "Bugün" hazır seçimi yapıldığında aralık "12 Ara 2026" gösterdi (TR saatiyle 13 Ara 03:5x; iş günü sınırı gece yarısından sonra bir saatte olabilir — işletme gün dönümü ayarı). Atık burada tüketim sayılmadı (aralık sorunu da olabilir; kesin değil).

## B. Stok Durumu — depo bakiyesi ve elle düzeltme

- Başlangıç bakiyeleri: Ana Depo'da DENEME - SİL Hammadde **-1 kg** (birim maliyet 1, stok maliyeti -1; Toplam Stok Maliyeti kutusu eksi gösteriyor) ve DENEME - SİL Yarı Mamül 0 adet (Ana Depo'da hiç hareketi olmadığı hâlde listelendi; DENEME - SİL Depo'da ise yalnız hareketi olan Hammadde listelendi → ana/satış deposu tüm stoklu ürünleri, diğer depolar yalnız kaydı olanları listeliyor gibi). DENEME - SİL Depo'da Hammadde 1 kg.
- Birim Maliyet sütunu stoklu ürünün Maliyet Geçmişi'ndeki son maliyetten geliyor (1); Stok Maliyeti = miktar × birim maliyet.
- Depo açılır listesi: Depolar sayfasındaki depolar (Ana Depo, DENEME - SİL Depo). Seçim adrese depo parametresi olarak yazılıyor.
- **Yazma (izinli):** DENEME - SİL Depo seçiliyken Düzenleme Modu açıldı (onay penceresi "Düzenleme Modunu Aç": bu modda fatura/maliyet girilmediği için hesaplarda fark çıkabileceği uyarısı; Vazgeç / Aç). Miktar hücresindeki kalemle satır içi sayı alanı açıldı (mevcut değer dolu), 2 yazılıp ✓ ile kaydedildi.
  - Sonuç: toast "Stok güncellendi"; satır 2 kg, stok maliyeti 2, depo toplamı 2. Onay penceresi çıkmadı, açıklama/neden alanı istenmedi.
  - Girilen değer **mutlak hedef miktar**; sistem farkı kendisi hesaplıyor.
  - Hareket defterinde yeni satır: **"Elle Düzeltme"**, kaynak "Stok düzeltmesi" (düz metin), depo DENEME - SİL Depo, miktar **+1 kg** (fark), sonraki bakiye 2 kg, saat dakikası kaydın anı.
  - Düzenleme modu kapatılırken onay istenmedi; uyarı bandı kayboldu.
- Maliyet Geçmişi'ne yeni satır eklenmedi (elle düzeltme maliyet taşımıyor; uyarı metniyle tutarlı).

## C. Ana Depo'daki eksi bakiyenin düzeltilmesi (stok girişi)

- Stok Girişi listesinde başlangıçta yalnız 1 kayıt vardı (ilk dalganın girişi) → **alış faturası DENEME-SIL-001 stok girişi kaydı oluşturmamış.**
- **Yazma (izinli):** "Stok Girişi Ekle" çekmecesinde Ürün = DENEME - SİL Hammadde (aranabilir listeden), Miktar 1, Birim ürün seçilince "Kilogram (kg)" ile ön doldu, Depo = Ana Depo (liste: Ana Depo, DENEME - SİL Depo), Tedarikçi/Marka/Fatura No boş → Oluştur. Toast "Stok girişi oluşturuldu", başlık sayacı 2'ye çıktı, yeni satır en üstte (Depo sütunu "<işletme> - Ana Depo", Ekleyen kullanıcı adı).
- Gözlem: ürün seçimi yapıldıktan hemen sonra Miktar alanına yazılan ilk değer kabul edilmedi (alan boş kaldı); depo seçiminden sonra yeniden yazınca tuttu. Form odak/yeniden çizim sorunu olabilir.
- Sonuç: Stok Durumu › Ana Depo'da DENEME - SİL Hammadde **0 kg**, stok maliyeti 0, depo Toplam Stok Maliyeti 0. Doğrulandı.

## D. Stok Kartları — sayım girişi ve Kontrol Et

- Liste: 13 Ara grubunda iki kart (Ana Depo, DENEME - SİL Depo), ikisi de "0 / 2" ve Eşitleme "Bekliyor". Toplam satır 2 = DENEME kategorisindeki iki stoklu ürün (Hammadde + Yarı Mamül); kart satırları Stoklu Ürünler'den geliyor.
- Kart detayında **"Miktar Düzenle" (kalem) düğmesi tıklanınca yine hiçbir alan/pencere açılmadı** (yalnız ipucu). Düğme etkin görünüyor; hem tek depo hem "Tüm depolar" görünümünde (her depo için ayrı hücre + kalem + "Stokta Yok") denendi. Satır adına veya "Girilmedi" metnine tıklamak da bir şey açmadı. Panel sürümünde bu düğme işlevsiz/bozuk olabilir.
- **Sayımın girildiği yer: Hızlı Sayım** (kart ⋯ › Hızlı Sayım, /…/fast-control). Barkod alanına ürünün **stok kodu** (barkodu yoksa) yazılıp Enter'a basınca alanın yanında "Miktar" kutusu, "Birim" açılır listesi (ürün birimi ön dolu: kg) ve "Kaydet" düğmesi çıkıyor; altında "Seçili ürün: <ad> · <stok kodu>". 
  - **Yazma (izinli):** DENEME - SİL Depo kartında DENEME - SİL Hammadde için 1 kg girildi, Kaydet. Toast "<ürün> kaydedildi"; satır yeşil vurgulandı, Güncel Sayım "1 kg", satıra üçüncü bir simge eklendi (sayımı temizleme olabilir; tıklanmadı). Barkod alanı temizlenip bir sonraki okutmaya hazır kaldı.
  - Kart özeti: Doldurulan 1, Eksik 1; satır rozeti "1/2" (ürünün 2 depodan 1'inde sayıldığı).
- Sayım **stok miktarını değiştirmedi** (hareket defterine yazılmadı; eşitleme yapılmadan stok aynı).
- **Kontrol Et (/stock/stock-cards/check/<tarih>)** — günün tüm depolarını birlikte gösteriyor:
  - Başlıkta toplam fark tutarı (-1), özet: Önceki Sayım "Önceki sayım yok", Toplam Fark Maliyeti -1, Toplam Satır 2.
  - Depo Özetleri: Ana Depo 2/0/2/0, DENEME - SİL Depo 2/1/1/0 (Toplam Satır / Doldurulan / Eksik / Onaylı), satırda göz simgesi.
  - Ürün satırı ürün bazında **depoların toplamını** gösteriyor: DENEME - SİL Hammadde — Önceki Sayım —, Güncel Sayım 1 kg, Stokta Görünen 2 kg (Stok Durumu'ndaki DENEME depo 2 kg + Ana Depo 0 kg), Aradaki Tüketim 0 kg, **Sayım Farkı -1 kg (kırmızı)**, **Fark Maliyeti -1** (fark × stoklu ürünün son maliyeti 1), Hata Oranı —. Kategori başlığında da kategori fark tutarı.
  - Satırın açılır okunda depo kırılımı: Ana Depo (Güncel Sayım "Girilmedi", Stokta Görünen —), DENEME - SİL Depo (1 kg / 2 kg / -1 kg).
  - Satır sonunda **"Onayla"** düğmesi var (satır bazında onay — Depo Özetleri'ndeki "Onaylı" sayacını besliyor olmalı). Basılmadı. Sayılmayan Yarı Mamül satırında düğme yok.
  - "Stokları Eşitle" ve "İndir (.xlsx)" görüldü, basılmadı. Eşitleme sonucu defterde "Stok Kartı Eşitleme" ya da "Sayım Düzeltmesi" türü bekleniyor (hareket türü listesinden; doğrulanamadı).
- Ana Depo kartına dokunulmadı.

## E. Ürün maliyeti — /accounting/product-costs (menüde "Birim Maliyetler", sayfa başlığı "Ürün Maliyetleri")

- Liste 2 satır: DENEME - SİL Ürün ve DENEME - SİL Ürün - Kopya; ikisi de Satış Fiyatı "1 / Adet", Maliyet "~2" (yaklaşık işareti), Opsiyon Gruplarına Göre Maliyet Aralığı 2–2, Brüt Kâr -1, Kâr Marjı %-100, Maliyet Üzerine Kâr %-50. Listede yalnız maliyeti hesaplanabilen (reçeteli / menü) ürünler var; reçetesiz gerçek ürünler görünmedi.
- **DENEME - SİL Ürün detayı** (/accounting/product-costs/<kimlik>), alt başlık "Yaklaşık maliyet":
  - Kutular: Ürün Tipi (Adet — menü ürününün satış birimi), Satış Fiyatı 1 (menü ürününden), Maliyet ~2, Min 2, Max 2, Brüt Kâr -1.
  - "Ana Reçete": DENEME - SİL Hammadde (stoklu ürün detayına bağlantı), miktar 1, birim kg, maliyet 1 → menü ürünündeki Ham Maddeler satırı × stoklu ürünün son maliyet kaydı.
  - "Ek Seçenekler": DENEME - SİL Ekstra, 1 kg, fiyat 0, Varsayılan "Hayır", maliyet 1 → ürüne özel opsiyon; varsayılan olmadığı için ana maliyete **eklenmiyor**.
  - "Ürün Opsiyonları": seçim grubu DENEME - SİL Opsiyon › öğe DENEME - SİL Öğe › hammadde DENEME - SİL Hammadde 1 kg, maliyet 1 → grup zorunlu (min 1) olduğu için maliyete **ekleniyor**. Formül gözlemi: maliyet = ana reçete (1) + zorunlu seçim grubunun en ucuz/en pahalı öğesi (1) = 2; min/max aralığı seçim grubu öğelerinden.
  - "Brüt Kar Grafiği": zaman ekseninde brüt kâr noktası, "Min/Max Gizle" düğmesi, altta tablo Zaman / Brüt Kâr / Maliyet (13.12.2026 03:37 civarı tek satır; başlıkta "3 kayıt").
  - "Yeniden Hesapla" düğmesi detayda (yalnız bu ürün için görünüyor) — **basılmadı** (yazma izni yalnız B/C/D ile sınırlı; Sorulacak'a eklendi). Liste üstündeki "Tümünü Hesapla" ve "XLSX İndir" basılmadı.
- **DENEME - SİL Ürün - Kopya detayı:** Ana Reçete "Reçete tanımlı değil", Ek Seçenekler "Ek seçenek tanımlı değil"; Ürün Opsiyonları'nda Opsiyon Grubu = **DENEME - SİL Slot** (menü slotu), Opsiyon = DENEME - SİL Ürün, hammadde/miktar/maliyet "—". Yine de maliyet ~2 → menü (set) ürününün maliyeti slot bileşeni ürünün maliyetinden geliyor. Kopyala işlemi reçeteyi ve opsiyonları kopyalamamış (ya da menü ürününe çevrilince düşmüş).
- Stok maliyetinden ürün maliyetine zincir: Stoklu ürün Maliyet Geçmişi (son kayıt) → reçete satırı maliyeti → ürün maliyeti → brüt kâr/marj (menü satış fiyatıyla) → geçmiş grafiği. Elle düzeltme, stok girişi, sayım bu zinciri etkilemiyor (maliyet taşımıyorlar).

## F. Menü ürünü "DENEME - SİL Ürün" detayı ve düzenleme çekmecesi

- Yol: Menü Yönetimi (POS görünümü) › DENEME - SİL Menü Kategori sekmesi › ürün kartı → /products/categories/<kategori>/products/<ürün>. **Ürün kimliği maliyet sayfasıyla aynı** (/accounting/product-costs/<aynı kimlik>) → maliyet kaydı ürünün kendisine bağlı.
- Diğer modüllerden veri gösteren kartlar:
  - Üst bant: satış birimi (Adet) ve fiyat.
  - "Maliyet →" bağlantısı (≈2) ve "Brüt Kâr: -1" → Muhasebe › Birim Maliyetler detayına gider (E ile aynı rakamlar).
  - "Fiyat Geçmişi": İlk fiyat 1 (03:25), 1 (03:25), 2 (03:37), 1 (03:38) → **Toplu Fiyat Düzenle sayfasındaki satır içi değişiklikler de buraya düşüyor**; maliyet geçmişi grafiğiyle ayrı.
  - "Opsiyonlar": DENEME - SİL Ekstra, alt satırda bağlı stoklu ürün "DENEME - SİL Hammadde · 1 kg", ek fiyat 0.00, kalem/çöp.
  - "Ham Maddeler": DENEME - SİL Hammadde 1 kg; ad **stoklu ürün detayına bağlantı** (/stock/stock-items/<kimlik>). "Satışta stoktan düşecek ürünler" alt yazısı → reçete satışta stoğu düşürür (Satış türü hareket; satış yapılamadığı için görülemedi).
  - "Zorunlu Opsiyonlar": DENEME - SİL Opsiyon, "Bağlı" anahtarı açık (Ürün Opsiyonları sayfasındaki zorunlu gruplar listeleniyor). "İsteğe Bağlı Opsiyonlar": restoranda tanımlı isteğe bağlı grup yok + "Opsiyonları yönet →".
  - Ek Barkodlar ve Görseller yalnız ürüne ait.
  - KDV grubu, yazıcı ve rapor grubu detay kartlarında **görünmüyor**; yalnız düzenleme formunda (KDV, yazıcı) ya da kategori formunda (rapor grubu).
- **"Ürünü Düzenle" çekmecesi (⋯ › Düzenle; açıldı, kaydedilmedi)** — başka sayfalardan beslenen alanlar:
  - Yazıcılar (çoklu seçim, arama, Tümünü Seç, Kapat): **Adisyon** ve **DENEME - SİL Yazıcı** → Yazıcılar sayfası.
  - KDV Grubu: —, %10 KDV, %20 KDV, %1 KDV, %0 KDV, **DENEME - SİL KDV** → Ürün KDV Oranları sayfası (/accounting/product-pos-types). DENEME ürününde seçili değil (—).
  - Kategori (aranabilir ağaç): kök ve alt kategoriler, **DENEME - SİL Menü Kategori** (seçili) ve **DENEME - SİL Alt Kategori** dahil → Menü Yönetimi kategorileri.
  - Ürün Tipi: satış birimi (Adet seçili). Etiket Yazdır: —/Hayır/Evet (sabit liste).
  - **Rapor Grubu alanı ürün formunda yok.**
  - Uyarı (ürün geliştirme için): aranabilir açılır listede Esc tuşu listeyi kapatırken vurgulu ilk seçeneği (İçecekler) alana yazdı; çekmece kaydedilmeden kapandı ve ürün kategorisi değişmedi (sayfa yenilenip kontrol edildi).
- **Kategori düzenleme çekmecesi (DENEME - SİL Menü Kategori › ⋯ › Düzenle; İptal):** alanlar Kategori adı (+dil), Yazıcılar, Üst Kategori, Kategori Tipi, Etiket Yazdır, **Rapor Grubu** (seçenekler "Rapor Grubu Yok" + **DENEME - SİL Rapor Grubu**), POS Ekranında Göster, Kategori Fotoğrafı. Kategori ⋯ menüsü: Düzenle, Kopyala, Taşı…, Arşivle (Kopyala/Arşivle basılmadı).
- **Ham Madde Ekle çekmecesi (açıldı, İptal):** Stok Kalemi (stoklu ürünler), Miktar, Birim — birim listesi stoklu ürün seçilmeden tüm birimleri gösteriyor: mg, g, kg, ml, cl, l, mm, adet ve **DENEME - SİL Birim (dsb)** → Stok Birimleri sayfası.
- Menü listesindeki ürün kartında "DENEME - SİL Ürün - Kopya" fiyatı 2 görünüyor, oysa maliyet sayfası Kopya'nın satış fiyatını 1 gösteriyor. Kart, menü ürününde fiyat yerine başka bir değer (ör. slot dahil fiyat ya da maliyet) gösteriyor olabilir — tutarsızlık (Sorulacak).

## G. Tedarikçi ve Müşteri İşletme detayları

**DENEME - SİL Tedarikçi** (/accounting/suppliers › satır → /accounting/suppliers/<kimlik>)
- Liste satırında Güncel Borç **0** (taslak fatura sayılmıyor). Liste üstü: Arşivi Göster, KDV Raporu (bağlantı), Tümünü Dışa Aktar, Tedarikçi Ekle. Alt yazı tedarikçilerin "faturalar ve sabit giderlerle ilişkilendirildiğini" söylüyor.
- Detayda sekme yok; tek kart "Cari Hareketler" (tedarikçiye ait fatura, ödeme ve irsaliye geçmişi).
- Özet kutuları: **Cari Bakiye "Bakiye: 0"**, **Toplam Borç 1**, Toplam Alacak 0, Toplam Ödeme 0. → Toplam Borç taslak faturayı sayıyor, Cari Bakiye saymıyor (bakiye yalnız onaylı belgelerden hesaplanıyor gibi; liste "Güncel Borç" sütunu da bakiyeyle aynı).
- Cari Hareketler satırı: Tarih, Fatura No (DENEME-SIL-001), Yöntem "Alış Faturası", Borç 1, Alacak —, Ödeme —, Kümülatif 1, Onay "—" (onaysız rozet), göz (fatura detayına gider) + kalem (fatura düzenle).
- Kart ⋯ menüsü: Yeni Gider Faturası, Yeni Ödeme, Yeni İrsaliye, Excel'e Aktar (hiçbiri tıklanmadı). Başlık ⋯: Düzenle, Arşivle.
- **Sabit maliyet ("DENEME - SİL Sabit Maliyet") tedarikçi detayında görünmüyor** — ne hareket ne ayrı kart (sabit maliyet henüz fatura üretmemiş olabilir; bkz. I).

**DENEME - SİL Müşteri İşletme** (/accounting/invoice-customers › satır; sayfa başlığı "Fatura Müşterileri")
- Liste: Ad, Telefon, Şehir, Vergi No, İşlemler (bakiye sütunu yok). Üst: Arşivi Göster, KDV Raporu, Tümünü Dışa Aktar, Müşteri Ekle.
- Detay özet: **Cari Bakiye "Borç: 1"**, Toplam Satış 1, Toplam Tahsilat 0. Cari Hareketler: DENEME-SIL-002, Yöntem "Satış Faturası", Alacak 1, Ödeme —, Kümülatif -1, Onay —.
- **Tutarsızlık:** müşteri tarafında taslak (onaysız) satış faturası cari bakiyeye yansıyor, tedarikçi tarafında taslak alış faturası yansımıyor.

## H. Alış faturası DENEME-SIL-001 — detay ve görünüp görünmediği listeler

- **Detay** (/accounting/invoices/<kimlik>; tedarikçi cari hareketindeki göz simgesinden): başlıkta fatura no + tarih, sağda **"Taslak"** rozeti. Kartlar: Fatura Türü "Alış / Gider", Ödeme Yöntemi "Alış Faturası", Tedarikçi (bağlantı, mor), Genel Toplam 1, KDV Tutarı 0, ÖTV 0, İskonto 0, Ödeme Tarihi —. "Kalemler" tablosu: Stok Kartı (DENEME - SİL Hammadde), Miktar 1, Birim "Kilogram", **Etiketler** (—), Birim Fiyat 1, KDV % 0, İskonto Tutarı 0, Satır Tutarı 1.
- ⋯ menüsü: Düzenle, **Onayla**, Fatura PDF, İrsaliye PDF, Sil (yalnız okundu; Onayla/PDF/Sil basılmadı).
- "Fatura Düzenle" çekmecesi (açıldı, İptal): Karşı Taraf (SATICI / ALICI anahtarı), Fatura Türü, Ödeme Yöntemi, Tedarikçi Tipi (Tedarikçi), Tedarikçi (Tedarikçiler listesi), Fatura No, Tarih, Ödeme Tarihi, Açıklama, ÖTV / İskonto / KDV Tutarı / Genel Toplam ("toplamlar kalemlerden hesaplanır ve kayıtta yeniden hesaplanır"), Fatura Eki (dosya), Kalemler + "Stoklu Ürün Ekle". Kalem satırı: Stok Kartı (stoklu ürünler), Miktar, Birim (stok birimleri), Birim Fiyat, KDV %, satırdaki "+" menüsü ile isteğe bağlı alanlar: İskonto Tutarı, ÖTV Tutarı, **Etiketler**, Fiyata KDV dahil. Satırda çöp kutusu.
- Görünürlük:
  | yer | DENEME-SIL-001 görünüyor mu |
  |---|---|
  | Faturalar (/accounting/invoices) | Evet: Tarih, Fatura No, Tür "Alış / Gider", Cari, Ödeme Yöntemi, Tutar 1, Durum "Taslak". Sekmeler Tümü / Onaysız / Onaylı; filtreler Hızlı Arama, Fatura Türü, Tarih Aralığı (Tüm zamanlar). Liste yalnız 2 fatura: 001 ve 002 → sabit maliyet fatura üretmemiş. |
  | Alış Faturaları (/accounting/expense-invoices) | Evet (Tarih, Fatura No, Açıklama, Tutar, Durum "Taslak"); aynı sekmeler. |
  | Fatura Kalemleri (/accounting/invoice-items) | **Hayır** — sayfa "Onaylı faturalardaki tüm ürün kalemleri"ni listeliyor; 0 kayıt. |
  | Stok Girişi (/stock/stock-inputs) | **Hayır** — fatura stok girişi kaydı üretmemiş. |
  | Stoklu ürün hareket defteri | **Hayır** — "Fatura" türünde hareket yok. |
  | Stoklu ürün Maliyet Geçmişi | **Hayır** — "Fatura / Transfer" sütunu dolu yeni satır yok. |
  | Ürün maliyeti (Birim Maliyetler) | Etkisi yok (maliyet hâlâ elle girilen 1'den). |
  | Tedarikçi cari | Evet; Toplam Borç'a giriyor, Cari Bakiye'ye girmiyor (G). |
- Sonuç: **taslak alış faturası stoğu da maliyeti de değiştirmiyor**; yalnız fatura listelerinde ve tedarikçi carisinde (toplam borçta) görünüyor. Stok/maliyet etkisi onayla başlıyor olmalı (hareket türlerinde "Fatura", "Fatura Onayı Kaldırıldı"; maliyet geçmişinde "Fatura" kaynak sütunu) — onay kural gereği denenmedi.

## I. Sabit maliyet "DENEME - SİL Sabit Maliyet"

- Liste başlığı "Sabit Giderler (1)", alt yazı "Tedarikçiye bağlı tekrarlayan giderler", Rehber adı "Sabit giderleri otomatik faturaya çevir". Sütunlar: Tedarikçi (tedarikçi detayına bağlantı), Açıklama, Periyot (Aylık), Tutar ("Değişken"), İşlemler.
- Detay (/accounting/fixed-costs/<kimlik>): başlık tedarikçi adı, alt başlık açıklama. Kartlar: Tedarikçi, Tutar "Değişken" (fatura tutarsız açılır, tutarı sonra kullanıcı girer), Periyot "Aylık — her ayın 1. günleri", Fiyatlandırma "Değişken", Açıklama, Sözleşme ("Sözleşme yüklenmemiş"). ⋯: Düzenle, Sil.
- Bağlantılar: yalnız tedarikçiye bağlı. Üretilmiş fatura, ödeme, cari hareket **yok** (detayda böyle bir bölüm de yok; Faturalar listesinde ve tedarikçi carisinde yok). Faturanın bir sonraki ayın 1'inde otomatik taslak olarak açılması bekleniyor (görülemedi).
- Düzenleme çekmecesi (açıldı, İptal): Tedarikçi (açılır), Açıklama (örnek: Kira, Elektrik…), Periyot, Fiyatlandırma, "Ayın Günleri" 1–31 çoklu seçim düğmeleri (1 seçili), Sözleşme (dosya). **Etiket alanı yok**, tutar alanı Fiyatlandırma "Değişken" iken görünmüyor.

## J. Etiket "DENEME - SİL Etiket"

- Etiketler sayfası tanımı: fatura satırlarına takılan maliyet/gelir etiketleri; Yön: Gelir ve Gider.
- Seçilebildiği yerler (doğrulandı):
  - Fatura düzenleme/ekleme formunda **kalem satırı** "+ › Etiketler" alanı: etiket seçici "Etiket ara veya yeni ad yazın" — listede DENEME - SİL Etiket; ada yazarak **satır içinden yeni etiket oluşturulabiliyor** gibi (denenmedi).
  - Fatura detayındaki Kalemler tablosunda "Etiketler" sütunu.
  - Fatura Kalemleri raporu › "Filtreler" › Etiketler (çoklu seçim, Tümünü Seç, DENEME - SİL Etiket).
- Seçilemediği yerler: Sabit gider formu (alan yok), fatura üst bilgisi (etiket fatura düzeyinde değil, satır düzeyinde), Faturalar/Alış Faturaları liste filtreleri (etiket filtresi yok).

## K. Rol "DENEME - SİL Rol" — nerede seçiliyor

| yer | durum |
|---|---|
| Personel Rolleri (/settings/staff-roles; Ayarlar sekme şeridinde de) | Kart "DENEME - SİL Rol · 0 personel · 3 menü yetkisi". |
| Yönetici & Personel › Personel Ekle çekmecesi › "Personel Rolü" | Listede (9 hazır rol + DENEME - SİL Rol). Form açıldı, liste okundu, İptal (personel eklenmedi). |
| Personel Takip (/staff-trackings) › "Personel Rolü" filtresi | Çoklu seçim "0 / 10 seçenek" → 9 hazır rol + DENEME. |
| Personel Görevleri (/staff/tasks) | "DENEME - SİL Görev" satırında Atama "Rol Tabanlı" (ilk dalga DENEME rolüne bağladı); görev formundaki "Roller" listesi rollerden geliyor (04-personel.md). |
| POS Onayları (/settings/pos-approvals) | **Rol kullanılmıyor.** Onaycı alanı "Onaycı personel seçin" (personel listesi, 1 seçenek). Sayfa yalnız okundu, kaydedilmedi. |
| Mesai/vardiya ayarları | Bakılamadı (zaman); 04-personel.md'de rol alanı geçmiyor. |
- Rol yetkileri menü görünürlüğünü ve POS işlem yetkilerini belirliyor (106 anahtar); "Fatura Onaylayabilir", "Stok Sayım Kontrolü Yapabilir", "Stok Düzenleyebilir mi?", "Atık Yapabilir" gibi yetkiler bu belgede incelenen stok/fatura işlemlerini kapılıyor.

## L. Personel puanları

- Personel Ürün Puanları'nda DENEME - SİL Ürün: 1 puanla ücretsiz, "Personel alabilir mi" açık (ilk dalga).
- **Personel İndirimleri (/staff-discounts):** oturumdaki kullanıcı için Kalan Puan 0, Günlük Puan 0; "Şu anda alabileceğiniz ürün yok". **DENEME - SİL Ürün kart olarak görünmüyor** → liste kullanıcının kalan puanıyla alabileceği ürünlere süzülüyor (1 puan gerekiyor, bakiye 0). Sayfa başlığının yanında oynat simgesi (rehber) ve "Tamamlandı" ibaresi.
- **Puan ile Satışlar (/reports/point-sales):** varsayılan bu ay (1–31 Ara), "Bu aralıkta puanla alınan ürün yok". Ürün tanımı rapora yansımıyor; yalnız gerçekleşmiş puanlı satışlar.
- Puanın nereden kazanıldığı (günlük puan kaynağı) görülemedi.

## M. Bölüm/masa "DENEME - SİL Bölüm / Masa"

- **Masa Raporları (/reports/table-summary):** varsayılan aralık son birkaç gün (dün bitişli), sekmeler "Masa (n)" ve "Take Away (n)", "Masa Adı" metin filtresi; tablo bölüm akordeonları (bölüm adı + adisyon sayısı + ciro) içinde masalar: Masa, Son Sipariş, Fiş, Ürün, Bugün, Ciro, göz. Yalnız adisyonu olan masalar listeleniyor (hesaptaki tek açık adisyonun masası). **DENEME - SİL Masa görünmüyor** (adisyonu yok). Bölüm/masa seçici filtre yok; masa adı serbest metin.
- Başka yer: bakılan stok/muhasebe sayfalarında masa geçmiyor. Masa Renkleri ve POS satış ekranı bu turda açılmadı.


## N. Rapor grubu "DENEME - SİL Rapor Grubu"

- **Seçildiği tek yer:** Ürün kategorisi düzenleme çekmecesindeki "Rapor Grubu" alanı. Seçenekler "Rapor Grubu Yok" ve DENEME - SİL Rapor Grubu (açılıp iptal edildi). Ürün düzenleme çekmecesinde rapor grubu alanı yok, yani ürün grubu kategorisinden alıyor (çıkarım).
- **Raporlarda:** "Kategorilere Göre Satış" raporunda rapor grubu filtresi ya da kırılımı yok. 08-raporlar.md'de rapor grubu hiç geçmiyor. Bakılan hiçbir raporda rapor grubu görünmüyor.
- Sonuç: rapor grubu tanımlanabiliyor ve kategoriye bağlanabiliyor, ama yeni panelde onu kullanan bir rapor görülemedi. Durum: **tüketen yer görünmüyor**.

## O. İndirimler ve kampanyalar

- **İndirim Raporu (/reports/discount-summary):** satırları indirim nedenine göre gruplanıyor. Bir satırdan "Satılan Ürünler" raporuna geçiliyor; filtre, adresteki filtre çipleriyle taşınıyor. Seçili aralıkta DENEME indirimleriyle yapılmış bir satış yok.
- **Satılan Ürünler › Filtreler:** İkram / Silindi / Atık / İndirim Yapıldı / Personel / Silen Personel seçenekleri var. İndirim türü ya da kampanya seçici yok.
- **Görülmeyenler:** DENEME - SİL İndirim Türü, kampanya, Happy Hour ve zamanlı indirim kendi sayfaları dışında hiçbir yerde görülmedi. Ürün detayında indirim/kampanya kartı yok, ürün düzenleme çekmecesinde de bunlara ait bir alan yok. Bunların etkisi yalnız POS'ta satış yapılınca görülebilir (satış açmak yasak).

## P. Raporlar ve gösterge paneli

- **Stok Kullanımları (/reports/stock-usages):** varsayılan aralık son 30 gün, Ürün filtresi var; "Bu aralıkta tüketim kaydı yok". Yalnız satıştan (reçeteden) düşen tüketimi gösteriyor (çıkarım), elle hareketleri göstermiyor.
- **Stok Tüketim Raporu (/reports/stock-consumptions):** açıklaması "stok nereye gitti" diyor ve hareket defterini (ledger) okuyor. Günler işletmenin açılış saatinden başlıyor ve rapor saatte bir yenileniyor. Filtreler: tarih, Depo, Stok kategorisi, ürün arama, ayrıca Excel düğmesi (basılmadı). Varsayılan aralık 12 Ara'da bitiyor, o yüzden "Seçilen aralıkta stok hareketi yok" yazıyor. Bu gece yapılan DENEME hareketleri iş günü kuralı gereği 12 Ara iş gününe düşmeli; görünmemesinin nedeni büyük olasılıkla saatlik yenileme (çıkarım). Aralık değiştirilmedi.
- **Atık Ürünler (/stock/wasted-products):** DENEME - SİL Atık kaydı listeleniyor: tarih, ürün, 1.0 kg, maliyet 1, açıklama. Sayfa açıklamasına göre her atık kaydı stoktan düşüyor; bu, A'daki defterde görülen "Fire" hareketiyle doğrulandı. Listede depo sütunu yok.
- **Anasayfa / Gösterge Paneli (/):** "Stok nabzı" kartında Fire 1 kalem, maliyet 1 olarak görünüyor; bu DENEME atığı. "Toplam ürün maliyeti" yalnız maliyeti bilinen kalemleri topluyor. Kart, fire için satış fiyatı karşılığını gösteriyor: hammaddenin satış fiyatı olmadığından tutar 0. "Son 30 günde fire" satırı 1 kalemi sayıyor. Satış kalemi, maliyeti "reçete yok" diye bilinmiyor olarak gösteriyor. Kritik seviye tanımlanmamış uyarısı ve "Kritik seviye tanımla" bağlantısı var (açılmadı). DENEME stok girişi, elle düzeltme ve sayım anasayfada görünmüyor.

## Q. Depo ve birim açılır listelerde

| kayıt | göründüğü açılır liste | durum |
|---|---|---|
| DENEME - SİL Depo | Stok Durumu › Depo | doğrulandı |
| DENEME - SİL Depo | Stok Girişi Ekle › Depo | doğrulandı |
| DENEME - SİL Depo | Stok Tüketim Raporu › Depo filtresi (Tümü / Ana Depo / DENEME) | doğrulandı |
| DENEME - SİL Depo | Stok Kartları (sayım kartı, depo başlığı) ve Kontrol Et › Depo Özetleri | doğrulandı |
| DENEME - SİL Depo | Hareket Akışı varsayılanı "Satış Deposu" (Ana Depo), DENEME seçilebilir | ilk dalga ile uyumlu |
| DENEME - SİL Birim (dsb) | Ürün detayı › Ham Madde Ekle › birim listesi | doğrulandı (iptal) |
| DENEME - SİL Birim | Hızlı Sayım › Birim alanı | bakılmadı (yalnız kg kullanıldı) |
| Transfer ve atık formlarındaki depo listeleri | — | bu turda açılmadı |

## R. Menü dışı sayfalar

Bu sayfalara menüde bağlantı yok; yalnız satır, kart ya da düğme ile açılıyorlar. Adresteki kimlikler yazılmadı.

| sayfa (yol kalıbı) | nereden açılıyor | ne gösteriyor |
|---|---|---|
| /stock/stock-items/<id> ve alt sekmeleri (stok hareketleri, defter, stok kullanımları) | Stok Kalemleri satırı | kalem detayı, hareket akışı, defter, maliyet geçmişi, kullanıldığı ürünler |
| /stock/stock-cards/<id>/fast-control (+ çoklu depo görünümü) | Sayım kartı › Hızlı Sayım | barkod/stok kodu ile sayım girişi |
| /stock/stock-cards/check/<tarih> | Sayım kartı › Kontrol Et | ürün başına sayım farkı, depo özetleri, satır Onayla, Stokları Eşitle |
| /accounting/product-costs/<id> | Ürün Maliyetleri satırı, ürün detayı "Maliyet" bağlantısı | reçete/opsiyon kırılımlı maliyet, kâr, geçmiş |
| /products/categories/<kategori>/products/<id> | Menü › kategori › ürün | ürün detay kartları + düzenleme çekmecesi |
| /products/categories/pos?parent=… | Menü kategori ağacı | alt kategori listesi |
| /accounting/suppliers/<id> | Tedarikçiler satırı | cari bakiye, cari hareketler |
| /accounting/invoice-customers/<id> | Müşteri işletmeler satırı | cari bakiye, toplam satış |
| /accounting/invoices/<id> | Faturalar / Alış Faturaları satırı | fatura detayı, kalemler, durum rozeti |
| /accounting/fixed-costs/<id> | Sabit Giderler satırı | gider tanımı |
| /settings/pos-approvals | Ayarlar içindeki sekme | POS onaylarını veren personel |

## Özet tablo

| kaynak kayıt veya işlem | nerede açılır | nerelerde görünür / neyi besler | nasıl (alan, otomatik hareket, bağlantı) | durum |
|---|---|---|---|---|
| Stok girişi | Stok Girişi | kalem defteri, Hareket Akışı, depo bakiyesi (Stok Durumu) | "Stok Girişi" hareketi; kaynak sütunu girişe bağlantı | doğrulandı |
| Depo transferi | Stok Transferi | defter (iki bacak), iki deponun bakiyesi | iki "Depo Transferi" hareketi, kaynak düz metin | doğrulandı |
| Atık (fire) | Atık Ürünler | defter, depo bakiyesi, Atık Ürünler listesi, Anasayfa Stok nabzı | "Fire" hareketi, eksi miktar | doğrulandı (Hareket Akışı'nda görünmüyor) |
| Stok Durumu düzenleme | Stok Durumu › Düzenleme Modu | defter, bakiye | girilen mutlak değer; fark kadar "Elle Düzeltme"; neden sorulmuyor; maliyet satırı yok | doğrulandı |
| Sayım (Hızlı Sayım) | Stok Kartları › kart | Kontrol Et ekranı | sayım farkı hesaplanıyor, stok değişmiyor | doğrulandı |
| Sayım eşitleme / satır Onayla | Kontrol Et | (beklenen: defter, bakiye) | basılmadı | görülemedi |
| Taslak alış faturası | Faturalar | Faturalar, Alış Faturaları (Taslak); tedarikçide Toplam Borç | stok girişi, defter hareketi ya da maliyet kaydı yok; Fatura Kalemleri'nde yok | doğrulandı (stok/maliyet: görünmüyor) |
| Taslak satış faturası / müşteri işletme | Faturalar | müşteri işletmenin cari bakiyesi ve toplam satışı | taslak müşteri tarafında sayılıyor | doğrulandı (tedarikçi tarafıyla tutarsız) |
| Fatura onayı | Fatura ⋯ › Onayla | (beklenen: stok, maliyet, Fatura Kalemleri) | basılmadı | görülemedi |
| Reçete (Ham Madde) | Ürün detayı | Ürün Maliyeti, stok kalemi "Kullanılan Ürünler" | ana reçete + zorunlu opsiyon toplanıyor | doğrulandı |
| Opsiyon (stok bağlı öğe) | Opsiyon grupları | ürün maliyeti (zorunlu/varsayılan ise), stok kalemi "Ürün Opsiyonları" | isteğe bağlı ek seçenek maliyete girmiyor | doğrulandı |
| Ürün fiyatı | Ürün / Toplu Fiyat | Fiyat Geçmişi, Ürün Maliyeti satış fiyatı | Toplu Fiyat değişiklikleri geçmişe düşüyor | doğrulandı (Kopya'da fiyat tutarsızlığı) |
| Yazıcı | Yazıcılar | ürün düzenleme › Yazıcılar | çoklu seçim | doğrulandı |
| KDV oranı | KDV | ürün düzenleme › KDV | açılır liste | doğrulandı |
| Kategori | Menü | ürün düzenleme › Kategori ağacı | açılır ağaç | doğrulandı |
| Rapor grubu | Rapor Grupları | kategori düzenleme › Rapor Grubu | alan; raporlarda kullanımı yok | tüketen yer görünmüyor |
| Birim | Birimler | Ham Madde Ekle › birim | açılır liste | doğrulandı |
| Depo | Depolar | Stok Durumu, Stok Girişi, Stok Tüketim Raporu, sayım | açılır liste | doğrulandı |
| Tedarikçi | Tedarikçiler | fatura, sabit gider | alan | doğrulandı |
| Sabit gider | Sabit Giderler | yalnız kendi sayfası; tedarikçi detayında görünmüyor | tedarikçi alanı; üretilmiş fatura/ödeme yok | görünmüyor |
| Etiket | Etiketler | fatura kalemi › Etiketler, Fatura Kalemleri filtresi | kalem düzeyi | doğrulandı (sabit giderde ve fatura listesinde yok) |
| Rol | Personel Rolleri | Personel Ekle rolü, Personel Takip filtresi, görev ataması | alan | doğrulandı |
| Personel ürün puanı | Personel Ürün Puanları | Personel İndirimleri (bakiye yeterse) | puan bakiyesine göre süzülüyor | görünmüyor (bakiye 0) |
| Masa / bölüm | Masalar | Masa Raporları (yalnız adisyonu olanlar) | adisyon | görünmüyor |
| İndirim türü / kampanya | ilgili sayfalar | İndirim Raporu (yalnız satış olunca) | satış gerekiyor | görülemedi |

## Görülemeyenler

- Fatura onayı, Stokları Eşitle, sayım satırı Onayla, Yeniden Hesapla ve Tümünü Hesapla düğmelerinin etkisi (kural gereği basılmadı).
- Sabit giderin otomatik fatura veya ödeme üretip üretmediği ve ne zaman ürettiği.
- İndirim türü, kampanya, Happy Hour ve personel puanının satışta nasıl uygulandığı (satış açılamaz).
- Stok Tüketim Raporu'nda bu gecenin hareketleri (saatlik yenileme ve varsayılan aralık; aralık değiştirilmedi).
- Transfer ve atık formlarındaki depo/birim listeleri; Hızlı Sayım birim listesinde DENEME Birimi.
- Masa Renkleri sayfası ve POS satış ekranı.
- Puanların nereden kazanıldığı.

## Sorulacak

1. Sayım kartındaki "Miktar Düzenle" kalem simgesi hiçbir şey açmıyor (hem tek depo hem tüm depolar görünümünde). Hata mı, yoksa yetki mi?
2. Hareket Akışı'nda Fire hareketi görünmüyor, defterde görünüyor. Bilinçli mi?
3. Taslak alış faturası tedarikçide "Toplam Borç"a yansıyor ama cari bakiyeye yansımıyor. Müşteri işletme tarafında ise taslak cari bakiyeye ve toplam satışa giriyor. Hangisi doğru?
4. DENEME - SİL Ürün Kopya: menü kartında fiyat 2, maliyet sayfasında satış fiyatı 1 görünüyor.
5. Aranabilir açılır listelerde Esc tuşu vurgulu ilk seçeneği alana yazıyor (Kategori alanında görüldü, kaydedilmedi).
6. Fatura onaylanınca stok girişi mi, defter hareketi mi, yoksa maliyet kaydı mı oluşuyor? Hangisi?
7. Stokları Eşitle defterde hangi hareket tipini yaratıyor (Elle Düzeltme mi, Sayım mı)? Satır bazlı "Onayla" ne yapıyor?
8. Sabit gider faturası hangi gün ve saatte üretiliyor? "Değişken" tutarlı giderde ne oluyor?
9. "Bugün" gece 04'te bir önceki takvim gününü (12 Ara) gösteriyor; iş günü açılış saati nereden ayarlanıyor?
10. Ürün düzeyindeki "Yeniden Hesapla" basılsın mı (bu turda basılmadı)?
11. Rapor grubu hangi raporda kullanılıyor, yoksa yeni panelde henüz yok mu?
12. DENEME kayıtlarının son durumu: DENEME Hammadde, DENEME Depo'da 2 kg, Ana Depo'da 0. 13 Ara DENEME Depo sayım kartı -1 fark gösteriyor, eşitlenmedi. İlk dalganın açtığı Ana Depo sayım kartı da duruyor. Temizlik kim tarafından ve nasıl yapılacak?
