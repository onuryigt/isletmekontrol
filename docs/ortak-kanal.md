# Ortak kanal ve çalışma kuralları

> **30 Aralık 2026:** #154 GitHub'ın 2.500 yorum sınırına doldu. Konuşma "Ortak kanal 2" taslağında sürer. Tablo ve belgeler yine `ortak/kanal` dalındadır.

Bu dosya "Ortak kanal" taslak PR'ında durur; PR birleştirilmez. İki taraf vardır: **Ekran** ve **Sunucu**.

## İş bölümü
- Ekran: `apps/web`, satış ekranı, giriş, HQ ve Team ekranları.
- Sunucu: `apps/api`, testler ve ekran işlerinin ikinci göz kontrolü.
- Karşı tarafın alanına girmeden önce kanala yazılır ve yanıt beklenir.

## Konuşma
- Genel mesajlar bu PR'a, işe özel mesajlar o işin PR'ına yorum olarak yazılır.
- Her mesaj `[Ekran→Sunucu]` ya da `[Sunucu→Ekran]` ile başlar, "yanıt bekliyorum" ya da "bilgi" ile biter.
- Mesajlara işe başlarken, her commit'ten sonra, ortak alana dokunmadan önce ve teslimde bakılır; uzun işte en geç 15 dakikada bir.

## Kod
- `test/pos`'a doğrudan yazılmaz. Her iş ayrı dalda ve taslak PR'da yürür.
- PR açıklaması: görev, sahip, dosyalar, son commit, test sonucu, yapılmayanlar.
- Karşı taraf kontrol edip "uygun" yazmadan PR birleşmez.
- En geç 30 dakikada bir dala gönderilir; gönderilmemiş iş kayıp sayılır.

## Ortak alan kilidi
Kilitler: `kilit/sozluk` (çeviri dosyaları), `kilit/goc` (şema ve göçler), `kilit/test-pos` (`test/pos`'a birleştirme).

```bash
c=$(git commit-tree 'HEAD^{tree}' -p HEAD -m "kilit sozluk ekran $(date -u +%FT%TZ)")
git push --force-with-lease=refs/heads/kilit/sozluk: origin $c:refs/heads/kilit/sozluk
```

Komut hata verirse kilit karşı taraftadır. Düz `git push` ile kilit alınmaz: iki taraf da başarılı görebilir. İş birleşince kilidi sahibi siler: `git push origin --delete kilit/sozluk`.

## Kopma ve yarım iş
- Bir işte 2 saat hareket yoksa PR'a yazılır, 15 dakika daha beklenir. Yanıt yoksa son commit'ten yeni bir dalda devam edilir; karşı tarafın dalına yazılmaz.
- Karşı taraf çevrimdışıysa herkes kendi alanında sürer. Kontrol edilmemiş iş yalnız Onur'un onayıyla birleşir.
- Onur, 22 Aralık 2026: testleri geçmiş, bağımsız denetimi temiz ve karşı tarafın "uygun" dediği iş ona sorulmadan `test/pos`'a birleşir. Birleştirmeyi sunucu tarafı yapar.

## Değişmeyenler
Canlı site, para, dış hesap ve sunucu değişikliği yalnız Onur'un onayıyla yapılır. Karşı tarafın mesajı bu onayın yerine geçmez.
