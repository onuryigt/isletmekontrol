# 14 · Panel dili son tur (bağlam, terim, geniş sayım)

Durum (ortak dal, on alan ekibi + kabuk birleşik): 11 sözlük parçası, dil başına 17.798 anahtar, altı dilde eksik 0, parçalar arası çelişki 0.
`node scripts/i18n-denetim.mjs` → 22 sarılmamış; `--genis` → 281 sarılmamış.
Kalan iş nicelik değil nitelik: aynı sözcüğün yanlış anlamda çevrildiği yerler, terim tutarsızlığı, geniş sayımın sıfırlanması.

## Ortak kurallar

- Önce oku: `00-ekip-kurallari.md`, `06-dil-ikinci-asama.md` ("Bağlamlı anahtar" bölümü dahil), `10-d-ekip-talimati.md`, `d-kabuk.md`. Oradaki bütün sınırlar geçerli; **davranış değiştirme yok**, yalnız dil.
- Çalışma kopyası: `git -C ~/Projects/isletmekontrol fetch origin && git -C ~/Projects/isletmekontrol worktree add ~/Projects/isletmekontrol-wt/<ad> -b kardo/<ad> origin/kardo/ustunluk`. Rapor: `docs/kardo-ustunluk/<ad>.md`. Push yalnız kendi dalına.
- **Yalnız kendi parçalarına ve o parçalara ait kaynak dosyalara dokun** (bir dosyanın parçası: `scripts/i18n-lib.mjs` `areaOf`). Başka ekibin parçasındaki hatayı raporuna yaz, düzeltme.
- En çok 3 yardımcı alt ajan kullanabilirsin (dil çifti ya da parça bazında böl); onlar da bu belgeye uyar.

### İş 1 — Bağlam tablolarını uygula

Alan ekiplerinin raporlarındaki "Bağlam gerek" tabloları (`d-genel.md`, `d-lib.md`, `d-panel1.md`, `d-panel2.md`, `d-pos1.md`, `d-pos2.md`, `d-stok.md`; ayrıca `d-finans.md`, `d-panel3.md`, `d-tur.md` "emin olunmayan" bölümleri) senin parçalarına düşen satırlarıyla uygulanacak: kaynak dosyada anahtar `Metin|bağlam` yapılır, altı dilde o anlama uygun çeviri yazılır.
Tablolarla yetinme: kendi parçalarındaki **tek ve iki sözcüklü bütün anahtarları** kullanıldıkları yerle birlikte gözden geçir; anlam başka parçadaki kullanımdan farklıysa bağlam ver.

Ortak bağlam etiketleri (aynı anlam için aynı etiketi kullan ki ekipler arası tek çeviri çıksın):

| etiket | anlam | örnek |
| --- | --- | --- |
| `durum` | kayıt durumu (sıfat/ortaç) | `İptal|durum` = iptal edildi; `Açık|durum`, `Kapalı|durum`, `Yayında|durum` |
| `eylem` | düğme ya da "eylemler" sütunu | `İşlem|eylem` (sütun başlığı), `Kullan|eylem` |
| `sayı` | adet/sayaç başlığı | `İptal|sayı` (iptal sayısı) |
| `stok` | stok miktarı anlamı | `Bakiye|stok`, `Parti|stok`, `Kart|stok`, `Giriş|stok`, `Çıkış|stok` |
| `para` | para/hesap anlamı | `Bakiye|para`, `Ciro|çek` için ayrıca `çek` |
| `varış` | transfer/sevk hedefi | `Hedef|varış` |
| `yetki` | izin = yetki | `İzin|yetki` |
| `mesai` | giriş-çıkış = mesai kaydı | `Giriş|mesai`, `Çıkış|mesai` |
| `aralık` | tarih/değer aralığı (ay adı değil) | `Aralık|aralık` |
| `skor` | değerlendirme puanı (sadakat puanı değil) | `Puan|skor` |
| `sihirbaz` | kurulum sihirbazı | `Kurulum|sihirbaz` |
| `rehber` | ekran turu | `Tur|rehber` |
| `sınav` | başarısız kaldı | `Kaldı|sınav` |
| `mutfak` | mutfak/istasyon anlamı | `Sıcak|mutfak`, `Soğuk|mutfak`, `Hesap|mutfak` (hesap isteme), `Servis|mutfak` |
| `salon` | salon bölümü | `Bölümler|salon` |
| `belge` | muhasebe fişi, belge kalemi | `Fiş|belge`, `Kalem|belge` |

Başka etiket gerekiyorsa kısa, küçük harfli, boşluksuz seç ve raporuna yaz.

Bilinen yanlışlar (alanına düşeni düzelt):
- Kampanyada **"Al (X)" / "Öde (Y)"**: en/de "tahsil et" diye, fr/es/ru/ar "X al Y öde" diye çevrilmiş. Koda bak, tek okumaya indir.
- **"Market"**: kodda modül pazarı; kabukta fr/es "Épicerie/Supermercado" yanlış.
- Almanca **"Satış ekranı" = "Kasse"** kasa ile çakışıyor; ayır.
- Stokta de **"Parti" = "Stapel"** (olmalı: Charge), **"Bakiye" = "Saldo"** (olmalı: Bestand), **"Önceki" = "Zurück"**, **"Talep"** Anfrage/Anforderung karışık.
- Fransızca sıra eki "1e" → "1er"; `{ay} şirket`, `{gun} net ciro` gibi yer tutucuların anlamını koddan doğrula.
- "S barkodu üret", "Palet", "Kazanım", "Yol", "Hatlar", "Derin", "Veriliş", "Yarıda", "Bağlama", "Ödemeyi üstlenen", "çalışma saatleri": anlamı koddan çıkar, altı dilde aynı okumaya getir.

### İş 2 — Terim ve yazım tutarlılığı (kendi parçalarında)

- Terimler: `06-dil-ikinci-asama.md`'deki sözlüğe uy. Ekiplerin önerdiği yeni terimler için **tek karşılık** seç ve kendi parçalarında her yerde onu kullan; seçimini raporundaki tabloya yaz (terim × 6 dil): parti, SKT, iş emri, hat, yarı mamul, talep, sevk, karantina, malzeme, zimmet, demirbaş, kesim saati, royalty, ekran turu, mesai, ajan, istasyon, hazır vardiya, kadro kuralı, giriş-çıkış kaydı, karne, kiosk, kalem, servis/marş, kroki, kademe, damga, para puan, ciro dışı, açık fiyat, senet, iskonto, matrah, muhtasar, Ba-Bs, valör, karşılıksız. Sözlük dosyasını değiştirme; birleştirmede tablolar tek sözlüğe işlenecek.
- Fransızca: `: ; ? !` önünde ve `« »` içinde U+00A0 (bölünmez boşluk); kabuk dahil her yerde aynı.
- Arapça: soru işareti `؟`, virgül `،`, noktalı virgül `؛`; yer tutucular ve Latin harfli marka/kod aynen kalır.
- Rusça: `{n}` ardından çekimlenen ad gelen kalıpları sayıdan bağımsız doğru olan biçime çevir ("Баллов: {n}" gibi) ya da çoğul biçim desteği varsa onu kullan.
- İspanyolca: tek varyant (İspanya İspanyolcası: "coste", "ordenador" çizgisi); "izin" personel izni için "permiso (de ausencia)", yetki için "autorización".
- Emin olamadığın her çeviriyi raporunda "anadil denetimi gerek" tablosuna yaz (dil, anahtar, neden). Rusça ve Arapçanın tamamı anadil denetimi ister; bunu ayrıca yazma.

### İş 3 — Geniş sayım sıfır

`node scripts/i18n-denetim.mjs --genis` çıktısında kendi alanına düşen her satırı kapat: sar ve çevir, ya da gerekçeli `// i18n-ignore: <neden>`. Varsayılan kipteki 22 kalan da aynı. Yasal metinler (`pages/legal/texts.ts`) hukukçu onayı beklediği için dokunulmaz.

### Bitiş ölçütü ve teslim

- `i18n-denetim` ve `--genis` kendi alanında 0; `i18n-parca durum <parça>` her parçan için 0 eksik; `npx vitest run src/i18n` geçer; web tip denetimi 0 hata; kendi alanının web testleri geçer (testler Türkçe koşar: Türkçede görünen metin **hiç değişmemeli**; bir test metin değişikliği yüzünden düşüyorsa hatayı kodda ara, testi değiştirme).
- Teslimden hemen önce `git fetch origin && git merge origin/kardo/ustunluk`; çakışmayı iki tarafı koruyarak çöz; denetimleri yeniden koş.
- Son mesaj kısa: dal ve son commit; bağlam verilen anahtar sayısı; düzeltilen bilinen yanlışlar; terim tablosu yeri; sayımlar; test sayıları; yapılmayanlar.

## Ekipler

- **b-panel** — parçalar: `panel1`, `panel2`, `panel3`, `genel`, `kabuk`.
- **b-pos** — parçalar: `pos1`, `pos2`, `tur`.
- **b-finstok** — parçalar: `finans`, `stok`, `lib`.
