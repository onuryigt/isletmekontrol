# Uygulama sepetinde kazanım

Üye gel-al ya da eve servis sepetinde bu siparişle ne kazanacağını görür.

- `POST /mobile-app/pickup/:branchId/quote` yanıtında `earn`: `{ type: 'POINTS' | 'STAMP', points, left?, missing? }`.
  - `points`: kazanılacak puan (kuruş) ya da damga. `left`: damgada, bu siparişten sonra ödüle kalan damga (0: ödül kazanılır).
  - `missing`: en az harcamaya kalan tutar; gelirse `points` 0'dır. Yalnız seçilen ürünler kazandırıyorsa verilmez: başka ürün eklemek kazandırmaz.
- Kural, satışın kazanımını yazan kuralla aynıdır: şubenin kendi programı, üyenin kademesi, kademenin tavanı, seçilen ürünler ve ürün puanı.
- Alan gelmez: program kapalıysa ya da yüzde indirimse, üye dondurulmuş ya da arşivlenmişse, sepette kazandıran ürün yoksa, menü fiyat göstermiyorsa.
- Tutar satışın yazacağı toplamdır; eve serviste teslimat ücreti de sayılır. Hesabı puanla öderse kazanım daha az olabilir.
- Kioskta üye girişi yapıldıysa `POST /pos/qr/kiosk/quote` yanıtında da gelir. Üye puanını kullanmayı seçince gelmez.
- Masadan siparişte gelmez: puan masanın kapanan hesabından yazılır.

## Kasada

`GET /pos/tickets/:id/loyalty` yanıtında `earn` aynı biçimdedir; söz verilemiyorsa `null` gelir. Kazandıran ürün seçimi adisyonun açıldığı andakidir. Adisyonda sadakat, personel puanı, Ödenmez ya da puan kazandırmayan kurumsal müşteriyle alınmış ödeme varsa `null` olur.

Satış ekranı bunu ödeme düğmelerinin üstündeki şeritte yazar: eksik tutar, adisyondaki kalan tutarı geçmiyorsa ("Damga için ₺50,00 eksik"); damga, hediyeye en çok iki tane kalınca ("Hediyeye 1 damga kalacak", "Bu alışverişle hediye kazanıyor").
