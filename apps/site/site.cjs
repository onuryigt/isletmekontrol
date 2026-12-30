'use strict';
// Site haritası. Üst menü, alt bölüm ve {{ilgili}} satırları buradan üretilir. Sıra buradaki sıradır.
// Eski adresler ve uygulamaya bırakılan yollar da burada durur.
const P = 'https://app.roofpos.com';
// Kendi fiyatlarımız sitede görünsün mü? false: hiçbir dosyada tutar yoktur, yerine "Bize yazın" yazar.
// true: fiyatlı sayfalar, hesaplayıcı ve sunucudaki güncel fiyat geri gelir. Başka bir şey değişmez.
const fiyatGoster = false;
// Telefon uygulamasının mağaza adresleri. İkisi de boşken sitede "yayımlanınca" yazar.
// Uygulama iki mağazada da yayımlanınca adresleri yazın: metinler değişir, indirme düğmeleri gelir. Yalnız biri yazılırsa site kurulmaz.
const magaza = {
  appStore: '',   // https://apps.apple.com/tr/app/...
  googlePlay: '', // https://play.google.com/store/apps/details?id=...
};
module.exports = {
  fiyatGoster, magaza, magazada: !!(magaza.appStore && magaza.googlePlay),
  dis: { kayit: P + '/kayit', giris: P + '/giris', kasa: 'https://pos.roofpos.com/satis', destek: P + '/panel/destek', yardim: P + '/panel/yardim',
    kosul: 'kullanim-kosullari.html', kvkk: 'kvkk.html' },
  urunler: [
    ['Satış', [
      ['satis-ekrani', 'Satış ekranı', 'Masalar, sipariş, not ve indirim'],
      ['garson-telefonu', 'Garson telefonu', 'Sipariş masada, telefondan girilir'],
      ['mutfak-ekrani', 'Mutfak ekranı', 'Sipariş, not ve bekleme süresi'],
      ['odeme-gun-sonu', 'Ödeme ve gün sonu', 'Hesap bölme, iade ve kasa sayımı'],
      ['internet-kesintisi', 'İnternet kesilince', 'Neler sürer, neler bekler'],
    ]],
    ['Sipariş ve müşteri', [
      ['paket-servis', 'Paket servis', 'Telefon siparişi, gel al ve kurye'],
      ['qr-menu', 'QR menü', 'Misafir menüyü telefonunda açar'],
      ['kiosk-ve-ekranlar', 'Kiosk ve salon ekranları', 'Kendi siparişini veren müşteri'],
      ['menu-ve-kampanya', 'Menü ve kampanya', 'Fiyat, seçenek, kupon ve etiket'],
      ['musteri-sadakat', 'Müşteri ve sadakat', 'Damga, para puan ve üye sayfası'],
    ]],
    ['Yönetim', [
      ['stok-recete', 'Stok ve reçete', 'Satılan ürünün malzemesi düşer'],
      ['satin-alma-fatura', 'Satın alma ve fatura', 'Talep, teslim alma ve fiyat farkı'],
      ['gider-cari', 'Gider ve cari hesap', 'Ödeme günleri, borç ve aylık kâr'],
      ['raporlar', 'Raporlar', 'Ciro, ürün, saat, garson ve iptal'],
      ['asistan', 'Asistan', 'Sorunuza kendi kayıtlarınızdan yanıt'],
    ]],
    ['Ekip ve şubeler', [
      ['vardiya-puantaj', 'Vardiya ve puantaj', 'Plan, giriş çıkış, izin ve mesai'],
      ['prim-gorev', 'Prim, görev ve duyuru', 'Satış hedefi ve açılış listesi'],
      ['yetki-onay', 'Yetki ve onay', 'Kişisel PIN, sınır ve uzaktan onay'],
      ['cok-sube', 'Çok şube', 'Karşılaştırma, merkez hesabı, denetim'],
    ]],
  ],
  isletme: [
    ['kafe', 'Kafe', 'Tezgâhta sıra, masada servis, damga kartı'],
    ['restoran', 'Restoran', 'Servis sırası, garson devri, hesap bölme'],
    ['fast-food', 'Fast food', 'Seçenekli ürün, sipariş numarası, kiosk'],
    ['pastane-firin', 'Pastane ve fırın', 'Barkod, tartılı ürün, üretim ve tarih'],
    ['paket-mutfagi', 'Paket servis mutfağı', 'Telefonla sipariş ve kendi kuryeniz'],
    ['bar', 'Bar', 'Açık hesaplar, indirim saati, bar ekranı'],
    ['cok-sube', 'Birden çok şube', 'Merkez depo, şube fiyatı ve denetim'],
  ],
  destek: [
    ['destek', 'Destek merkezi', 'Yardım yazıları ve talep açma'],
    ['kurulum', 'Kurulum', 'Hesap açmaktan ilk deneme satışına'],
    ['sorular', 'Sık sorulanlar', 'Deneme, cihaz, ödeme ve veriler'],
    ['gecis', 'Başka programdan geçiş', 'Menünüzü ve satışlarınızı taşıma'],
    ['yemek-maliyeti', 'Yemek maliyeti hesabı', 'Porsiyon maliyeti ve satış fiyatı'],
    ['paket-komisyonu', 'Paket komisyonu hesabı', 'Platform siparişinden size kalan'],
  ],
  duz: [
    ['baglantilar', 'Bağlantılar', 'Bugün kullanılabilenler ve hazırlananlar'],
    ['cihazlar', 'Cihazlar', 'Kasa, tablet, telefon ve yazıcı'],
    ['fiyatlar', 'Fiyatlar', fiyatGoster ? 'Şube başına aylık ücret' : 'Modüller ne işe yarar'],
    ['ozellikler', 'Bütün özellikler', 'Tam liste'],
    // yalnız alt bölümde, üst menüye konmaz
    ['gelistirici', 'Geliştiriciler', 'Yazılımcınız için veri API’si'],
  ],
  // Eski tanıtım sayfaları → yeni karşılıkları.
  eski: {
    '/urunler': '/ozellikler', '/entegrasyonlar': '/baglantilar', '/ornek-kasa': '/satis-ekrani', '/mobil-pos': '/garson-telefonu',
    '/yapay-zeka': '/asistan', '/ekranlar': '/kiosk-ve-ekranlar', '/kimler-icin': '/#tur', '/sss': '/sorular', '/ek-moduller': '/fiyatlar',
  },
  // Sitede bir süre duran örnek kasanın adresleri. Sayfaları kalktı, saklanmış bağlantılar o ekranı anlatan sayfaya gider.
  kasa: { '/kasa/mutfak.html': '/mutfak-ekrani', '/kasa/panel.html': '/raporlar', '/kasa/gun-sonu.html': '/odeme-gun-sonu', '/kasa': '/satis-ekrani', '/kasa/*': '/satis-ekrani' },
  // Adresi değişmeyen eski sayfalar. Uygulama büyük küçük harf ayırmıyordu: /Fiyatlar da /fiyatlar'a gider.
  kalan: ['/ozellikler', '/fiyatlar', '/kullanim-kosullari', '/kvkk'],
  // Ana adreste uygulamanın açtığı yollar (altlarıyla birlikte). apps/web rotalarıyla aynı olduğunu test denetler.
  uygulama: ['/giris', '/kayit', '/sifremi-unuttum', '/sifre-yenile', '/davet', '/mutabakat', '/itiraz', '/rezervasyon', '/eposta-dogrula', '/eposta-degistir', '/hesaplar', '/baglan',
    '/panel', '/yonetim', '/goruntule', '/m', '/siparis-takip', '/mutfak', '/numarator', '/satis', '/sadakat', '/uye', '/menu', '/kiosk', '/belge-onay-kaydi',
    '/vardiya-listesi', '/denetim-raporu'],
  // robots.txt: kural baştan eşleşir; "/m" yazılsa /mutfak-ekrani ve /menu-ve-kampanya da kapanırdı.
  taranmaz: ['/panel', '/m$', '/m/', '/hesaplar', '/davet', '/sifre-yenile', '/eposta-dogrula', '/rezervasyon/istek/', '/api/'],
};
