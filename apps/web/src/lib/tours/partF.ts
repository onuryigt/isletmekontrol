/**
 * Rehber turları, F bölümü: satış ekranı menüsündeki onay, kasa, işlem
 * günlüğü, paket (karşılaştırma, teslimat ayarları, kanal fiyatları) ve
 * personel puanı sayfaları.
 */
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

const PAKET = '/panel/satis-ekrani/paket/';
const PAKET_NAV = anchor('c-paket-bolumler');

export const PART_F_TOURS: TourDef[] = [
  {
    key: 'f-onay-talepleri', path: '/panel/satis-ekrani/onaylar', title: tx('Onay talepleri'), section: tx('Salon'),
    permission: 'POS_APPROVE',
    summary: tx('Satış ekranından gelen uzaktan onay taleplerini onaylayın ya da reddedin.'),
    steps: [
      { target: TITLE, title: tx('Onay talepleri'), text: tx('Satış ekranında yönetici onayı isteyen işlemler buraya düşer. Liste kendiliğinden yenilenir; Yenile ile hemen güncelleyin.') },
      { target: anchor('f-onay-talep-olcum'), optional: true, title: tx('Karar süresi'), text: tx('Medyan karar süresi ve süresi dolan taleplerin oranı burada. Bildirim tercihlerinizi de bu satırdan açarsınız.') },
      { target: TABS, title: tx('Bekleyenler ve geçmiş'), text: tx('Karar bekleyen talepler ilk sekmede, onaylanan, reddedilen ve süresi dolanlar Geçmiş sekmesindedir.') },
      { target: anchor('f-onay-talep-suzgec'), optional: true, title: tx('Süzün'), text: tx('Duruma, işleme, talep edene ve tarih sırasına göre daraltın. Şubeyi ve tarih aralığını üstten seçin.') },
      { target: anchor('f-onay-talep-onaycilar'), optional: true, title: tx('Onaycılar ve kanallar'), text: tx('Şube seçiliyken bu düğmeyle şubede kimlerin onay verebileceğini, karar süresini, süre dolunca ne olacağını ve şube eşiklerini ayarlayın.') },
    ],
  },
  {
    key: 'f-kasa-gun-sonu', path: '/panel/satis-ekrani/kasa', title: tx('Kasa ve gün sonu'), section: tx('Raporlar'),
    permission: 'POS_REPORTS_VIEW',
    summary: tx('Şubenin açık adisyonları, kasa açılışları, Z kayıtları ve tutar uyuşmazlıkları.'),
    steps: [
      { target: TITLE, title: tx('Kasa ve gün sonu'), text: tx('Şubenin vardiyaları, kapanış farkları ve satış raporu tek sayfada. Açık adisyonlar ve uyarılar üstteki kartta.') },
      { target: anchor('f-kasa-suzgec'), optional: true, title: tx('Şube ve saat aralığı'), text: tx('Şubeyi, başlangıç ve bitiş saatini seçip Filtrele\'ye basın. Sayfayı yazdırabilir ya da PDF olarak kaydedebilirsiniz.') },
      { target: anchor('f-kasa-kasalar'), optional: true, title: tx('Şubedeki kasalar'), text: tx('Şubede birden çok para çekmecesi varsa kasa ekleyin ve her cihazın hangi kasaya para yazacağını seçin.') },
      { target: anchor('f-kasa-z-kayitlar'), optional: true, title: tx('Kasa açılışları ve Z'), text: tx('Her kasa açılışı kimin açtığı, açılış tutarı ve durumuyla listelenir. Buradan gün sonu beyanına ve finans kapanışına geçebilirsiniz.') },
      { target: anchor('f-kasa-uyusmazlik'), optional: true, title: tx('Tutar uyuşmazlıkları'), text: tx('Kalemi ya da ödemesi tutmayan fişler burada. Yetkiniz varsa not yazıp Uzlaştır\'a basın.') },
      { target: anchor('f-kasa-kurallar'), optional: true, title: tx('Uyarı sınırları'), text: tx('Açık kalan kasa, satışsız çekmece açılışı, ikram ve satış sapması uyarılarının hangi sınırdan sonra çıkacağını buradan değiştirin.') },
    ],
  },
  {
    key: 'f-islem-gunlugu', path: POS_PATHS.opsLog, title: tx('İşlem günlüğü'), section: tx('Raporlar'),
    permission: 'POS_MANAGE',
    summary: tx('İkram, iptal, zayi, indirim ve fiyat değişikliklerini kim, ne zaman yaptı.'),
    steps: [
      { target: TITLE, title: tx('İşlem günlüğü'), text: tx('Satış ekranında yapılan ikram, iptal, zayi, indirim ve fiyat değişiklikleri sebebi ve onaylayanıyla burada. Şüpheli görünenler kendiliğinden işaretlenir.') },
      { target: anchor('f-islem-gunlugu-suzgec'), optional: true, title: tx('Süzgeçler'), text: tx('İşletmeyi, tarih aralığını, şubeyi ve işlem türünü seçin.') },
      { target: anchor('f-islem-gunlugu-supheli'), optional: true, title: tx('Yalnız şüpheli'), text: tx('Açınca yalnız işaretli işlemler kalır. İşaretler işlemi engellemez, incelemeniz içindir.') },
      { target: anchor('f-islem-gunlugu-ozet'), optional: true, title: tx('Özet'), text: tx('Toplam işlem, ikram, iptal ve zayi, indirim tutarları; altında personel başına özet. Şüpheli işlemi olanlar önce gelir.') },
      { target: anchor('f-islem-gunlugu-kayitlar'), optional: true, title: tx('Kayıtlar'), text: tx('Her işlem en yeniden eskiye: zaman, adisyon, personel, onaylayan, tutar ve sebep.') },
    ],
  },
  {
    key: 'f-onay-gecmisi', path: POS_PATHS.approvals, title: tx('Onay geçmişi'), section: tx('Raporlar'),
    permission: 'POS_MANAGE',
    summary: tx('Onaylanıp uygulanan işlemler ve hatalı PIN denemeleri.'),
    steps: [
      { target: TITLE, title: tx('Onay geçmişi'), text: tx('Yerinde PIN ile ya da uzaktan onaylanan işlemler ve hatalı PIN denemeleri burada. Bekleyen talepler Onay talepleri sayfasındadır.') },
      { target: anchor('f-onay-gecmis-suzgec'), optional: true, title: tx('Süzgeçler'), text: tx('Tarih, şube, durum ve işlem türünü seçin; isteyen ya da onaylayan kişiye göre daraltın.') },
      { target: anchor('f-onay-gecmis-ozet'), optional: true, title: tx('Özet'), text: tx('Toplam, onaylanan, hatalı PIN ve medyan karar süresi. Altında en çok onaylayanlar ve işlem türüne dağılım.') },
      { target: anchor('f-onay-gecmis-liste'), optional: true, title: tx('Kayıtlar'), text: tx('Satırı açınca onay anındaki kalemleri ve isteyenin o günkü işlemlerini görürsünüz.') },
    ],
  },
  {
    key: 'f-paket-siparis-karsilastirma', path: `${PAKET}mutabakat`, title: tx('Sipariş karşılaştırma'), section: tx('Raporlar'),
    permission: 'POS_MANAGE', needsModule: 'CHANNELS',
    summary: tx('Yemek platformunun raporunu kasadaki siparişlerle karşılaştırın.'),
    steps: [
      { target: anchor('f-siparis-karsilastir'), title: tx('Sipariş karşılaştırma'), text: tx('Platform raporundaki siparişleri kasadaki kayıtlarla karşılaştırır. Siparişleri, tahsilatları ya da iadeleri değiştirmez.') },
      { target: PAKET_NAV, title: tx('Bölümler'), text: tx('Paket siparişler, teslimat ayarları ve kanal fiyatları gibi diğer bölümlere buradan geçin. Şubeyi sağ üstten seçin.') },
      { target: anchor('f-siparis-karsilastir-platform'), optional: true, title: tx('Platform'), text: tx('Bağlantısı kurulmuş yemek platformunu seçin; platform şube kodu yanında yazar.') },
      { target: anchor('f-siparis-karsilastir-yontem'), optional: true, title: tx('Yöntem'), text: tx('CSV ile karşılaştırmada platformun sipariş raporunu yapıştırın; Hakediş kontrolünde hakediş raporunu. Bağlantı türü uygunsa Günlük rapor ve İade kontrolü de çıkar.') },
    ],
  },
  {
    key: 'f-paket-teslimat-ayarlari', path: `${PAKET}ayarlar`, title: tx('Teslimat ayarları'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Şubenin paket kuralları, sipariş platformu ve kurye bağlantıları.'),
    steps: [
      { target: PAKET_NAV, title: tx('Paket ve QR'), text: tx('Teslimat ayarları seçili şube içindir. Şubeyi sağ üstten değiştirin.') },
      { target: anchor('f-teslimat-sube-kurallari'), optional: true, title: tx('Şube kuralları'), text: tx('Telefon siparişi, teslim saati seçimi, paket çıktısı ve kendi kuryeye atamayı açın; en az sepet ve uyarı süresini girip kaydedin.') },
      { target: anchor('f-teslimat-baglantilar'), optional: true, title: tx('Bağlantılar'), text: tx('Her platformu ya da kurye servisini açıp şube kodunu ve erişim anahtarını kaydedin, ürün eşleştirmelerini yapın ve Bağlantıyı sına ile deneyin.') },
    ],
  },
  {
    key: 'f-paket-teslimat-bolgeleri', path: `${PAKET}bolgeler`, title: tx('Teslimat bölgeleri'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Mahalleye göre teslimat ücreti ve en az sepet.'),
    steps: [
      { target: PAKET_NAV, title: tx('Teslimat bölgeleri'), text: tx('Bölgeler seçili şube içindir. Şubeyi sağ üstten değiştirin.') },
      { target: anchor('f-teslimat-bolgeleri'), optional: true, title: tx('Bölge ekleyin'), text: tx('Bölgeye ad verin, bütün adresleri seçin ya da mahallelerini yazın; teslimat ücretini ve en az sepeti girin. Yalnız mahalleli bölgeler varsa listede olmayan mahalleye telefon siparişi alınmaz.') },
    ],
  },
  {
    key: 'f-paket-kurye-raporu', path: `${PAKET}kuryeler`, title: tx('Kurye raporu'), section: tx('Raporlar'),
    permission: 'POS_MANAGE',
    summary: tx('Kurye başına teslim edilen paket, nakit, kart ve ortalama süre.'),
    steps: [
      { target: PAKET_NAV, title: tx('Kurye raporu'), text: tx('Rapor seçili şube içindir. Şubeyi sağ üstten değiştirin.') },
      { target: anchor('f-kurye-raporu'), optional: true, title: tx('Kurye ve gün seçin'), text: tx('Tek kuryeyi ya da hepsini, en çok 92 günlük aralıkla görün. Altta teslim edilen paketler tek tek listelenir.') },
    ],
  },
  {
    key: 'f-paket-kanal-fiyatlari', path: `${PAKET}fiyatlar`, title: tx('Kanal fiyatları'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Paket ve platform kanallarında ürün fiyatını ayrı belirleyin.'),
    steps: [
      { target: PAKET_NAV, title: tx('Kanal fiyatları'), text: tx('Paket ve platform kanallarında ürün fiyatı şube fiyatından farklı olabilir. Fiyatlar seçili şube içindir; şubeyi sağ üstten değiştirin.') },
      { target: anchor('f-kanal-fiyat-suzgec'), optional: true, title: tx('Kanal ve arama'), text: tx('Satış kanalını seçin; ürün, seçenek ya da menü bölümünü adıyla arayın.') },
      { target: anchor('f-kanal-fiyat'), optional: true, title: tx('Satırdan kaydedin'), text: tx('Fiyatı kuruş olarak yazıp satırdaki Kaydet\'e basın. Boş kaydederseniz şube fiyatı geçer. Fiyat versiyonu açıksa fiyat önce taslağa yazılır.') },
    ],
  },
  {
    key: 'f-personel-urun-puanlari', path: POS_PATHS.staffPoints, title: tx('Personel ürün puanları'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Personelin puanla alabileceği ürünler ve puanları.'),
    steps: [
      { target: TITLE, title: tx('Personel ürün puanları'), text: tx('Personelin puanıyla ücretsiz alabileceği ürünleri ve kaç puan gerektiğini belirleyin. Kalan puanlar Personel indirimleri sayfasındadır.') },
      { target: TABS, optional: true, title: tx('Ürünler ve geçmiş'), text: tx('Ürünler sekmesinde düzenleyin; Değişiklik geçmişi kimin neyi değiştirdiğini gösterir.') },
      { target: anchor('f-personel-puan-suzgec'), optional: true, title: tx('Süzün'), text: tx('Kategoriye ya da ürün adına göre daraltın.') },
      { target: TABLE, optional: true, title: tx('Satırda düzenleyin'), text: tx('Personel alabilir anahtarı hemen kaydedilir; puanı yazıp Enter\'a basın ya da alandan çıkın.') },
      { target: PRIMARY, optional: true, title: tx('Kategoriye uygula'), text: tx('Bir kategorideki bütün ürünlere aynı izni ve puanı verin; önce önizleme gösterilir.') },
    ],
  },
  {
    key: 'f-personel-indirimleri', path: POS_PATHS.staffWallets, title: tx('Personel indirimleri'), section: tx('POS ayarları'),
    permission: 'POS_MANAGE',
    summary: tx('Personelin günlük puanı, yüklenen puanı ve günlük ücretsiz ürün hakkı.'),
    steps: [
      { target: TITLE, title: tx('Personel indirimleri'), text: tx('Her gün yenilenen günlük puan ve yüklenen (biriken) puan burada. Önce günlük puan, sonra biriken puan harcanır.') },
      { target: anchor('f-personel-indirim-ozet'), optional: true, title: tx('Özet'), text: tx('Personel sayısı ve yüklenen puanların kalanı.') },
      { target: TABLE, optional: true, title: tx('Personel satırı'), text: tx('Günlük ücretsiz ürünü ve adedini seçin, günlük puanı yazın. Puan yükle ile puan ekleyin ya da eksi yazarak düşün; açıklama zorunludur.') },
    ],
  },
];
