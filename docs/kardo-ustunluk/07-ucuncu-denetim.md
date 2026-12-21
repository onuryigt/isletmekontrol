# Üçüncü bağımsız denetim: görev

Amaç: Kardo'nun işletme panelindeki her satır için "Biz mi, Eşit mi, Kardo mu" hükmünü yeniden vermek. İkinci denetimden (`denetim2-{a,b,c,d}.md`) sonra son tur (`04-son-tur.md`, dallar `kardo/s-*`) ve kapanış turu (`05-kapanis-turu.md`, dallar `kardo/k-*`) ortak dala birleşti. Bu denetim o işlerin gerçekten kapanıp kapanmadığını koddan doğrular.

## Kurallar

1. **Kardo'ya girilmez.** Tarayıcı açılmaz, Kardo'nun hiçbir adresine istek atılmaz. Kardo tarafının tek kaynağı `docs/kardo-ustunluk/00-rea-harita.md` (gerekirse `menu-kardo-inceleme.md`, `salon-kardo-inceleme.md`, `rapor-inceleme.md`).
2. **Bizim taraf yalnız koddan okunur.** Çalışma kopyası `~/Projects/isletmekontrol-wt/ustun` (dal `kardo/ustunluk`). Hiçbir dosya değiştirilmez, commit atılmaz, derleme/test/sunucu çalıştırılmaz, paket kurulmaz, alt ajan açılmaz. Yalnız okuma: `grep`, dosya okuma, `git log`/`git show`.
3. **Ekip raporlarına güvenilmez.** Raporlar (`s-*.md`, `k-*.md`, `t-*.md`) yalnız "nereye bakacağım" ipucudur. Her hüküm için kodda kanıt gösterilir: dosya yolu ve satır ya da işlev/uç adı. Raporda "yapıldı" denip kodda bulunamayan şey "yok" sayılır ve ayrıca not edilir.
4. **Hüküm ölçütü (ikinci denetimle aynı):**
   - **Biz:** Kardo'da olmayan somut bir fazlalık kodda gösterilebiliyor (ve Kardo'nun o satırdaki hiçbir yeteneği bizde eksik değil).
   - **Eşit:** ikisinde de var, belirgin fark gösterilemiyor.
   - **Kardo:** Kardo'da olup bizde olmayan ya da bizde belirgin biçimde zayıf olan bir şey var.
   - Kodla kapanmayan (dış hesap, sözleşme, fiziksel cihaz, mağaza yayını gerektiren) eksikler **Kardo (kodla kapanmaz)** diye ayrı işaretlenir; sahte sağlayıcıyla uçtan uca çalışan akış "var" sayılır ama bu not düşülür.
5. **Kapsam ve satır numaraları** ikinci denetimdeki dosyanla aynıdır (`denetim2-<harf>.md` başlığındaki kapsam). Aynı satır numaralarını ve sırayı kullan; satır ekleme/çıkarma yapma. Böylece iki denetim satır satır karşılaştırılabilir.
6. Kişisel ya da ticari veri (müşteri, personel adı, telefon, tutar) rapora yazılmaz.

## Bekleyen teslimler

Şu iki ekibin son geçişi denetim başlarken henüz birleşmemiş olabilir; bu maddeleri kodda bulamazsan hükmü var olan koda göre ver ve satıra "bekleyen teslim" notu düş:
- Eğitim (`kardo/k-egitim`): yüz yüze eğitim oturumu ve yoklama, eğitim ihtiyacı kaydı, prim paylaşımı kayıtlarının defterde kilidi.
- Müşteri uygulaması (`kardo/k-mobil`): gel-al siparişi, uygulamadan ödemenin adisyona işlenmesi, hediye kodunun satış ekranında girilmesi.
- Panel dili: altyapı ve kabuk 7 dilde; sayfa içeriklerinin çevirisi sürüyor (ikinci aşama).

## Çıktı

Tek dosya: `/private/tmp/claude-501/s/802815808784/scratchpad/denetim3/denetim3-<harf>.md` (depoya yazma). Biçim:

```
# Üçüncü denetim: <harf>
Kapsam: …   Bakılan uç: <git rev-parse --short HEAD>

## Satır satır karşılaştırma
### <bölüm>
| # | Kardo sayfası | Kardo'da | Bizde (kanıt: dosya:satır) | Hüküm | İkinci denetimdeki hüküm |

## Kardo kalan satırlar
Her biri için: tam olarak ne eksik, kodla kapanır mı, kapanırsa en küçük iş tanımı (2–4 satır, hangi modül/dosya).

## Eşit kalan satırlar
Her biri için tek satır: bu satırı "Biz" yapacak en küçük somut fazlalık (gerçekten işe yarayan; süs değil). Öneri yoksa "öneri yok" yaz.

## Raporla kod arasındaki tutarsızlıklar
Ekip "yapıldı" demiş, kodda bulunamayan ya da yarım olan şeyler.

## Sayım
Biz N, Eşit N, Kardo (kodla kapanır) N, Kardo (kodla kapanmaz) N; ikinci denetime göre değişen satır sayısı.
```

Son mesaj kısa olsun: dosya yolu, sayım, "Kardo (kodla kapanır)" satırlarının numaraları ve birer cümlelik özeti.
