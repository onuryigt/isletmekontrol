// Örnek menü: 14 kategori, 140 ürün. Ürün: [ad, fiyat, seçenek anahtarı]
// Seçenek grubu: {ad, tek, zorunlu, s:[[ad, fark]]}. tek + zorunlu değilse ilki varsayılandır.
const SECENEK = {
  sut:   [{ad:'Süt',tek:1,s:[['Tam yağlı',0],['Laktozsuz',10],['Yulaf',20],['Badem',20]]},
          {ad:'Ekstra',s:[['Ekstra shot',25],['Vanilya',15],['Karamel',15],['Kafeinsiz',0]]}],
  sade:  [{ad:'Ekstra',s:[['Ekstra shot',25],['Kafeinsiz',0],['Sıcak süt',10],['Büyük',20]]}],
  turk:  [{ad:'Şeker',tek:1,zorunlu:1,s:[['Sade',0],['Az şekerli',0],['Orta',0],['Şekerli',0]]}],
  pisme: [{ad:'Pişirme',tek:1,zorunlu:1,s:[['Az',0],['Orta',0],['Orta iyi',0],['İyi',0]]},
          {ad:'Garnitür',s:[['Patates yerine salata',0],['Soğansız',0],['Tuzsuz',0],['Ek pilav',45]]}],
  izgara:[{ad:'Garnitür',s:[['Acısız',0],['Soğansız',0],['Lavaş ayrı',0],['Ek pilav',45]]}],
  burger:[{ad:'Pişirme',tek:1,s:[['Orta',0],['Orta iyi',0],['İyi',0],['Az',0]]},
          {ad:'Değişiklik',s:[['Soğansız',0],['Turşusuz',0],['Ek cheddar',30],['Ek köfte',110]]}],
  durum: [{ad:'Porsiyon',tek:1,s:[['1 porsiyon',0],['1,5 porsiyon',95],['2 porsiyon',180]]},
          {ad:'Değişiklik',s:[['Acısız',0],['Soğansız',0],['Domatessiz',0],['Ek lavaş',15]]}],
  pizza: [{ad:'Boy',tek:1,s:[['Orta boy',0],['Büyük boy',90],['İnce hamur',0]]},
          {ad:'Ekstra',s:[['Ek peynir',40],['Mantarsız',0],['Acı biber',0],['Zeytinsiz',0]]}],
  tost:  [{ad:'Değişiklik',s:[['Az pişmiş',0],['Çok pişmiş',0],['Domatesli',0],['Ek kaşar',25]]}],
  yumurta:[{ad:'Değişiklik',s:[['Soğansız',0],['Acılı',0],['Az pişmiş',0],['Ek peynir',25]]}],
  salata:[{ad:'Değişiklik',s:[['Sos ayrı',0],['Soğansız',0],['Nar ekşisiz',0],['Ek tavuk',70]]}],
  tatli: [{ad:'Ekstra',s:[['Dondurma',45],['Kaymak',40],['Sos ayrı',0],['Paket',0]]}]
};
const MENU = [
 ['Çorbalar','yemek',[['Mercimek Çorbası',110],['Ezogelin Çorbası',110],['Tavuk Suyu Çorba',120],['Domates Çorbası',115],['İşkembe Çorbası',165],['Kelle Paça Çorbası',185],['Yayla Çorbası',115],['Tarhana Çorbası',115],['Kremalı Mantar Çorbası',130],['Günün Çorbası',110]]],
 ['Salata ve Meze','yemek',[['Çoban Salata',145,'salata'],['Mevsim Salata',135,'salata'],['Sezar Salata',260,'salata'],['Gavurdağı Salata',195,'salata'],['Akdeniz Salata',210,'salata'],['Humus',120],['Haydari',110],['Acılı Ezme',105],['Yoğurtlu Patlıcan Mezesi',130],['Zeytinyağlı Yaprak Sarma',155]]],
 ['Ara Sıcaklar','yemek',[['Patates Kızartması',140],['Paçanga Böreği',175],['Sigara Böreği',150],['İçli Köfte (2 adet)',180],['Mücver',145],['Kalamar Tava',345],['Karides Güveç',395],['Fırında Kaşarlı Mantar',185],['Soğan Halkası',130],['Çıtır Tavuk',210]]],
 ['Izgaralar','yemek',[['Izgara Köfte',385,'izgara'],['Kaşarlı Köfte',415,'izgara'],['Adana Kebap',395,'izgara'],['Urfa Kebap',395,'izgara'],['Tavuk Şiş',320,'izgara'],['Kuzu Şiş',495,'izgara'],['Kuzu Pirzola',680,'pisme'],['Dana Bonfile',745,'pisme'],['Dana Antrikot',720,'pisme'],['Karışık Izgara (2 kişilik)',1450,'izgara']]],
 ['Burger ve Dürüm','yemek',[['Klasik Burger',310,'burger'],['Cheeseburger',335,'burger'],['Mantarlı Burger',345,'burger'],['Çıtır Tavuk Burger',295],['Et Döner Dürüm',290,'durum'],['Tavuk Döner Dürüm',210,'durum'],['İskender Kebap',420,'durum'],['Adana Dürüm',285,'durum'],['Köfte Ekmek',240,'tost'],['Sebzeli Falafel Dürüm',225]]],
 ['Makarna ve Pizza','yemek',[['Spagetti Bolonez',275],['Penne Arabiata',235],['Fettuccine Alfredo',290],['Dört Peynirli Ravioli',310],['Kayseri Mantısı',285],['Pizza Margarita',295,'pizza'],['Karışık Pizza',365,'pizza'],['Sucuklu Pizza',345,'pizza'],['Kıymalı Pide',260],['Kuşbaşılı Kaşarlı Pide',320]]],
 ['Kahvaltı','yemek',[['Serpme Kahvaltı (2 kişilik)',1250],['Kahvaltı Tabağı',340],['Köy Kahvaltısı',395],['Menemen',185,'yumurta'],['Kaşarlı Omlet',180,'yumurta'],['Sucuklu Yumurta',210,'yumurta'],['Sahanda Yumurta',145,'yumurta'],['Pastırmalı Yumurta',285,'yumurta'],['Bal Kaymak',165],['Pişi Tabağı',150]]],
 ['Tostlar','yemek',[['Kaşarlı Tost',130,'tost'],['Sucuklu Kaşarlı Tost',165,'tost'],['Karışık Tost',170,'tost'],['Ayvalık Tostu',195,'tost'],['Bazlama Hindi Füme Sandviç',215,'tost'],['Ton Balıklı Sandviç',225,'tost'],['Izgara Tavuklu Sandviç',220,'tost'],['Kruvasan Sandviç',210,'tost'],['Avokadolu Ekşi Maya Ekmeği',240,'tost'],['Beyaz Peynirli Gözleme',160]]],
 ['Tatlılar','tatli',[['Cheesecake',190,'tatli'],['San Sebastian Cheesecake',225,'tatli'],['Tiramisu',195],['Sütlaç',125,'tatli'],['Künefe',240,'tatli'],['Fıstıklı Baklava (4 dilim)',260,'tatli'],['Kazandibi',130,'tatli'],['Profiterol',170],['Çikolatalı Sufle',210,'tatli'],['Dondurma (3 top)',135]]],
 ['Pastane','tatli',[['Simit',25],['Sade Poğaça',35],['Peynirli Poğaça',40],['Su Böreği',145],['Kruvasan',95],['Çikolatalı Kruvasan',115],['Elmalı Kurabiye',60],['Havuçlu Kek',120],['Brownie',130,'tatli'],['Çikolatalı Pasta (dilim)',165]]],
 ['Kahveler','icecek',[['Espresso',75,'sade'],['Double Espresso',90,'sade'],['Americano',95,'sade'],['Latte',110,'sut'],['Cappuccino',110,'sut'],['Flat White',120,'sut'],['Mocha',130,'sut'],['Filtre Kahve',95,'sade'],['Türk Kahvesi',80,'turk'],['Damla Sakızlı Türk Kahvesi',95,'turk']]],
 ['Buzlu Kahveler','icecek',[['Buzlu Latte',125,'sut'],['Buzlu Americano',105,'sade'],['Buzlu Mocha',140,'sut'],['Cold Brew',125,'sade'],['Buzlu Karamel Macchiato',145,'sut'],['Frappe',130,'sut'],['Affogato',140],['Espresso Tonik',135,'sade'],['Buzlu Filtre Kahve',105,'sade'],['Dondurmalı Soğuk Kahve',150,'sut']]],
 ['Çaylar','icecek',[['Çay',30],['Fincan Çay',45],['Yeşil Çay',70],['Ihlamur',75],['Adaçayı',75],['Papatya Çayı',75],['Kış Çayı',85],['Elma Çayı',60],['Sahlep',110],['Sıcak Çikolata',115,'sut']]],
 ['Meşrubat','icecek',[['Su',15],['Maden Suyu',35],['Ayran',45],['Yayık Ayran (1 litre)',137.5],['Kola',70],['Şekersiz Kola',70],['Gazoz',65],['Ev Yapımı Limonata',95],['Taze Sıkılmış Portakal Suyu',120],['Şalgam Suyu',50]]]
];
const SIK = ['Çay','Türk Kahvesi','Latte','Filtre Kahve','Su','Ayran','Kola','Mercimek Çorbası','Patates Kızartması','Izgara Köfte','Adana Kebap','Tavuk Şiş','Künefe','Cheesecake','Sütlaç'];
const TUKENDI = ['Karides Güveç','Kazandibi'];
const URUNLER = {}; let _n=0;
MENU.forEach(([kat,tur,l],k)=>l.forEach(([ad,fiyat,sec])=>{const id='u'+(++_n);URUNLER[id]={id,ad,fiyat,sec:sec?SECENEK[sec]:null,tur,kat:k,yok:TUKENDI.includes(ad)}}));
const urunAd = ad => Object.values(URUNLER).find(u=>u.ad===ad);

// Az kullanılan her işlev burada durur: tek yer, "Diğer". Tam eşleme: islev-haritasi.md
const DIGER = [
 ['Bu adisyon',['Müşteri ekle','Sadakat kullan','Kampanya veya kupon','Servis ücreti','Adisyona ad ver','Garson değiştir','Masa birleştir','Ürünleri başka masaya taşı','Kişilere böl','Çoklu fiyat değiştir','Uygulama hediyesi','Hesap isteğini geri al','Adisyonu devral','İşlem geçmişi','Adisyonu iptal et']],
 ['Seçili ürün',['Ürün indirimi','Fiyat değiştir','Set menü seçimi','Tartıdan oku','Tutardan kilo hesapla']],
 ['Mutfak ve yazıcı',['Seçili ürünleri gönder','Mutfağa yeniden bas','Servis edildi','Marş ver veya atla','Çağrı numarası','Mutfağa mesaj','Garson, su veya hesap iste','Yazıcı seç veya dene','Son fişi yeniden bas','Kesintide mutfak fişi']],
 ['Ödeme ve belge',['Ödenmez','Sadakat puanıyla öde','Personel puanıyla öde','Anlaşmalı şirket','Ödeme yöntemini düzelt','Sonucu belirsiz ödeme','Mali fiş','Fatura alıcısı','Belge iptali','Çekmece aç']],
 ['Satışlar',['Paket servis','Bekleyen adisyonlar','Son satışlar','Önceki adisyonlar','İade','Adisyonu yeniden aç','Barkod veya market karekodu','Kamerayla tara','Müşteri ekranını aç']],
 ['Masalar',['Açık adisyonlar ve toplamı','Masa ara','Masaları sırala','Yalnız benim masalarım','Yalnız boş masalar','Hesap isteyenler','Kroki görünümü','Masayı temizlendi yap','Masada ikinci adisyon','Masaları devret','Self servis']],
 ['Kasa',['Kasa açılışı','Para girişi veya çıkışı','Ara çekim','Vardiya devri','Kasa sayımı','Giderler','Bekleyen ödemeler','Cari hesaplar','Gün içi rapor (X)','Gün sonu (Z)']],
 ['Ürün ve personel',['Tükendi işaretle','Günlük satış sınırı','Sık satılanları düzenle','Onay bekleyenler','Görevler','Mesai','Karekodla mesai']],
 ['Ayarlar',['Adisyon solda','Koyu görünüm','Klavye kısayolları','Kilitle','Kullanıcı değiştir','Terminal ayarları','El terminali','Bağlantı durumu','Çakışmaları çöz','İşlem günlüğü','Mutfak ekranı','Dil','Yardım ve sürüm','Panele dön']]
];

// Fotoğraf eşlemesi. Kaynak ve lisans: lisans/fotograflar-CC-BY.md
const FOTO = {"Mercimek Çorbası":"mercimek-corbasi.webp","Domates Çorbası":"domates-corbasi.webp","Çoban Salata":"coban-salata.webp","Mevsim Salata":"mevsim-salata.webp","Sezar Salata":"sezar-salata.webp","Akdeniz Salata":"akdeniz-salata.webp","Humus":"humus.webp","Zeytinyağlı Yaprak Sarma":"zeytinyagli-yaprak-sarma.webp","Patates Kızartması":"patates-kizartmasi.webp","Kalamar Tava":"kalamar-tava.webp","Soğan Halkası":"sogan-halkasi.webp","Çıtır Tavuk":"citir-tavuk.webp","Izgara Köfte":"izgara-kofte.webp","Adana Kebap":"adana-kebap.webp","Tavuk Şiş":"tavuk-sis.webp","Kuzu Şiş":"kuzu-sis.webp","Kuzu Pirzola":"kuzu-pirzola.webp","Dana Bonfile":"dana-bonfile.webp","Dana Antrikot":"dana-antrikot.webp","Karışık Izgara (2 kişilik)":"karisik-izgara.webp","Klasik Burger":"klasik-burger.webp","Cheeseburger":"cheeseburger.webp","Mantarlı Burger":"mantarli-burger.webp","Çıtır Tavuk Burger":"citir-tavuk-burger.webp","Sebzeli Falafel Dürüm":"sebzeli-falafel-durum.webp","Spagetti Bolonez":"spagetti-bolonez.webp","Penne Arabiata":"penne-arabiata.webp","Dört Peynirli Ravioli":"dort-peynirli-ravioli.webp","Kayseri Mantısı":"kayseri-mantisi.webp","Pizza Margarita":"pizza-margarita.webp","Karışık Pizza":"karisik-pizza.webp","Serpme Kahvaltı (2 kişilik)":"serpme-kahvalti.webp","Kahvaltı Tabağı":"kahvalti-tabagi.webp","Köy Kahvaltısı":"koy-kahvaltisi.webp","Menemen":"menemen.webp","Kaşarlı Omlet":"kasarli-omlet.webp","Sahanda Yumurta":"sahanda-yumurta.webp","Kaşarlı Tost":"kasarli-tost.webp","Kruvasan Sandviç":"kruvasan-sandvic.webp","Beyaz Peynirli Gözleme":"beyaz-peynirli-gozleme.webp","Cheesecake":"cheesecake.webp","Tiramisu":"tiramisu.webp","Sütlaç":"sutlac.webp","Künefe":"kunefe.webp","Fıstıklı Baklava (4 dilim)":"fistikli-baklava.webp","Profiterol":"profiterol.webp","Çikolatalı Sufle":"cikolatali-sufle.webp","Dondurma (3 top)":"dondurma.webp","Simit":"simit.webp","Su Böreği":"su-boregi.webp","Kruvasan":"kruvasan.webp","Çikolatalı Kruvasan":"cikolatali-kruvasan.webp","Havuçlu Kek":"havuclu-kek.webp","Brownie":"brownie.webp","Çikolatalı Pasta (dilim)":"cikolatali-pasta.webp","Espresso":"espresso.webp","Americano":"americano.webp","Latte":"latte.webp","Cappuccino":"cappuccino.webp","Flat White":"flat-white.webp","Filtre Kahve":"filtre-kahve.webp","Türk Kahvesi":"turk-kahvesi.webp","Buzlu Latte":"buzlu-latte.webp","Buzlu Americano":"buzlu-americano.webp","Cold Brew":"cold-brew.webp","Frappe":"frappe.webp","Affogato":"affogato.webp","Çay":"cay.webp","Fincan Çay":"fincan-cay.webp","Yeşil Çay":"yesil-cay.webp","Sıcak Çikolata":"sicak-cikolata.webp","Su":"su.webp","Ayran":"ayran.webp","Kola":"kola.webp","Ev Yapımı Limonata":"ev-yapimi-limonata.webp","Taze Sıkılmış Portakal Suyu":"taze-sikilmis-portakal-suyu.webp","Double Espresso":"espresso.webp","Şekersiz Kola":"kola.webp","Damla Sakızlı Türk Kahvesi":"turk-kahvesi.webp"};
Object.values(URUNLER).forEach(u => { if (FOTO[u.ad]) u.foto = 'foto/' + FOTO[u.ad]; });
