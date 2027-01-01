# Onay kurallarının sonucu

`POST /pos/ops/rules/preview` yanıtındaki `asked`, son 30 günde kasanın gerçekten sorduğu onaylardır. Kayıtlı kurallara bakar, taslağa değil.

- `approved` onay kaydından (yerinde PIN ve uzaktan), `refused` ve `unanswered` uzaktan taleplerden gelir. Kişinin geri çektiği talep ve PIN girilmeden vazgeçilen istek sayılmaz.
- `medianSeconds`: istek ile karar arasındaki ortanca süre.
- Kasada yöneticinin PIN girmeyip geri çevirdiği istek kaydedilmez. Bu yüzden `suggest` yalnız uzaktan sorulan isteklere bakar; yalnız PIN kullanan işletmede öneri çıkmaz.
- Yalnız kuralın son değişmesinden sonraki istekler sayılır. İsteklerin üçte ikisinden çoğu tek kişidense öneri yoktur.
- `suggest`: kuralın sorduğu en az 20 istek varsa, bunların en az yarısını kaldıran en küçük yuvarlak eşik. O eşiğin altında geri çevrilen ya da yanıtsız kalan tek istek varsa öneri yoktur. Başka nedenle de (yetki, rol sınırı) sorulan istek önerinin dayanağı olmaz.
- İade, ödeme silme, ödeme düzeltme ve adisyonu yeniden açmada öneri yapılmaz.
- İşletme geneline bakılırken kendi kuralı ya da uzaktan onay kuralı olan şubenin istekleri sayıya girer, öneriye girmez.
