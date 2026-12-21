/**
 * Rehber turları, F bölümü: satış ekranı menüsündeki onay, kasa, işlem
 * günlüğü, paket (karşılaştırma, teslimat ayarları, kanal fiyatları) ve
 * personel puanı sayfaları.
 */
import { POS_PATHS } from '../posPanel';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

const PAKET = '/panel/satis-ekrani/paket/';
const PAKET_NAV = anchor('c-paket-bolumler');

export const PART_F_TOURS: TourDef[] = [
  {
    key: 'f-onay-talepleri', path: '/panel/satis-ekrani/onaylar', title: 'Onay talepleri', section: 'Salon',
    permission: 'POS_APPROVE',
    summary: 'Satış ekranından gelen uzaktan onay taleplerini onaylayın ya da reddedin.',
    steps: [
      { target: TITLE, title: 'Onay talepleri', text: 'Satış ekranında yönetici onayı isteyen işlemler buraya düşer. Liste kendiliğinden yenilenir; Yenile ile hemen güncelleyin.' },
      { target: anchor('f-onay-talep-olcum'), optional: true, title: 'Karar süresi', text: 'Medyan karar süresi ve süresi dolan taleplerin oranı burada. Bildirim tercihlerinizi de bu satırdan açarsınız.' },
      { target: TABS, title: 'Bekleyenler ve geçmiş', text: 'Karar bekleyen talepler ilk sekmede, onaylanan, reddedilen ve süresi dolanlar Geçmiş sekmesindedir.' },
      { target: anchor('f-onay-talep-suzgec'), optional: true, title: 'Süzün', text: 'Duruma, işleme, talep edene ve tarih sırasına göre daraltın. Şubeyi ve tarih aralığını üstten seçin.' },
      { target: anchor('f-onay-talep-onaycilar'), optional: true, title: 'Onaycılar ve kanallar', text: 'Şube seçiliyken bu düğmeyle şubede kimlerin onay verebileceğini, karar süresini, süre dolunca ne olacağını ve şube eşiklerini ayarlayın.' },
    ],
  },
  {
    key: 'f-kasa-gun-sonu', path: '/panel/satis-ekrani/kasa', title: 'Kasa ve gün sonu', section: 'Raporlar',
    permission: 'POS_REPORTS_VIEW',
    summary: 'Şubenin açık adisyonları, kasa açılışları, Z kayıtları ve tutar uyuşmazlıkları.',
    steps: [
      { target: TITLE, title: 'Kasa ve gün sonu', text: 'Şubenin vardiyaları, kapanış farkları ve satış raporu tek sayfada. Açık adisyonlar ve uyarılar üstteki kartta.' },
      { target: anchor('f-kasa-suzgec'), optional: true, title: 'Şube ve saat aralığı', text: 'Şubeyi, başlangıç ve bitiş saatini seçip Filtrele\'ye basın. Sayfayı yazdırabilir ya da PDF olarak kaydedebilirsiniz.' },
      { target: anchor('f-kasa-z-kayitlar'), optional: true, title: 'Kasa açılışları ve Z', text: 'Her kasa açılışı kimin açtığı, açılış tutarı ve durumuyla listelenir. Buradan gün sonu beyanına ve finans kapanışına geçebilirsiniz.' },
      { target: anchor('f-kasa-uyusmazlik'), optional: true, title: 'Tutar uyuşmazlıkları', text: 'Kalemi ya da ödemesi tutmayan fişler burada. Yetkiniz varsa not yazıp Uzlaştır\'a basın.' },
      { target: anchor('f-kasa-kurallar'), optional: true, title: 'Uyarı kuralları', text: 'Satışsız çekmece açılışı sınırını, ikram farkını ve dört haftadan sapma oranını belirleyip kaydedin.' },
    ],
  },
  {
    key: 'f-islem-gunlugu', path: POS_PATHS.opsLog, title: 'İşlem günlüğü', section: 'Raporlar',
    permission: 'POS_MANAGE',
    summary: 'İkram, iptal, zayi, indirim ve fiyat değişikliklerini kim, ne zaman yaptı.',
    steps: [
      { target: TITLE, title: 'İşlem günlüğü', text: 'Satış ekranında yapılan ikram, iptal, zayi, indirim ve fiyat değişiklikleri sebebi ve onaylayanıyla burada. Şüpheli görünenler kendiliğinden işaretlenir.' },
      { target: anchor('f-islem-gunlugu-suzgec'), optional: true, title: 'Süzgeçler', text: 'İşletmeyi, tarih aralığını, şubeyi ve işlem türünü seçin.' },
      { target: anchor('f-islem-gunlugu-supheli'), optional: true, title: 'Yalnız şüpheli', text: 'Açınca yalnız işaretli işlemler kalır. İşaretler işlemi engellemez, incelemeniz içindir.' },
      { target: anchor('f-islem-gunlugu-ozet'), optional: true, title: 'Özet', text: 'Toplam işlem, ikram, iptal ve zayi, indirim tutarları; altında personel başına özet. Şüpheli işlemi olanlar önce gelir.' },
      { target: anchor('f-islem-gunlugu-kayitlar'), optional: true, title: 'Kayıtlar', text: 'Her işlem en yeniden eskiye: zaman, adisyon, personel, onaylayan, tutar ve sebep.' },
    ],
  },
  {
    key: 'f-onay-gecmisi', path: POS_PATHS.approvals, title: 'Onay geçmişi', section: 'Raporlar',
    permission: 'POS_MANAGE',
    summary: 'Onaylanıp uygulanan işlemler ve hatalı PIN denemeleri.',
    steps: [
      { target: TITLE, title: 'Onay geçmişi', text: 'Yerinde PIN ile ya da uzaktan onaylanan işlemler ve hatalı PIN denemeleri burada. Bekleyen talepler Onay talepleri sayfasındadır.' },
      { target: anchor('f-onay-gecmis-suzgec'), optional: true, title: 'Süzgeçler', text: 'Tarih, şube, durum ve işlem türünü seçin; isteyen ya da onaylayan kişiye göre daraltın.' },
      { target: anchor('f-onay-gecmis-ozet'), optional: true, title: 'Özet', text: 'Toplam, onaylanan, hatalı PIN ve medyan karar süresi. Altında en çok onaylayanlar ve işlem türüne dağılım.' },
      { target: anchor('f-onay-gecmis-liste'), optional: true, title: 'Kayıtlar', text: 'Satırı açınca onay anındaki kalemleri ve isteyenin o günkü işlemlerini görürsünüz.' },
    ],
  },
  {
    key: 'f-paket-siparis-karsilastirma', path: `${PAKET}mutabakat`, title: 'Sipariş karşılaştırma', section: 'Raporlar',
    permission: 'POS_MANAGE',
    summary: 'Yemek platformunun raporunu kasadaki siparişlerle karşılaştırın.',
    steps: [
      { target: anchor('f-siparis-karsilastir'), title: 'Sipariş karşılaştırma', text: 'Platform raporundaki siparişleri kasadaki kayıtlarla karşılaştırır. Siparişleri, tahsilatları ya da iadeleri değiştirmez.' },
      { target: PAKET_NAV, title: 'Bölümler', text: 'Paket siparişler, teslimat ayarları ve kanal fiyatları gibi diğer bölümlere buradan geçin. Şubeyi sağ üstten seçin.' },
      { target: anchor('f-siparis-karsilastir-platform'), optional: true, title: 'Platform', text: 'Bağlantısı kurulmuş yemek platformunu seçin; platform şube kodu yanında yazar.' },
      { target: anchor('f-siparis-karsilastir-yontem'), optional: true, title: 'Yöntem', text: 'CSV ile karşılaştırmada platformun sipariş raporunu yapıştırın; Hakediş kontrolünde hakediş raporunu. Bağlantı türü uygunsa Günlük rapor ve İade kontrolü de çıkar.' },
    ],
  },
  {
    key: 'f-paket-teslimat-ayarlari', path: `${PAKET}ayarlar`, title: 'Teslimat ayarları', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Şubenin paket kuralları, sipariş platformu ve kurye bağlantıları.',
    steps: [
      { target: PAKET_NAV, title: 'Paket ve QR', text: 'Teslimat ayarları seçili şube içindir. Şubeyi sağ üstten değiştirin.' },
      { target: anchor('f-teslimat-sube-kurallari'), optional: true, title: 'Şube kuralları', text: 'Telefon siparişi, teslim saati seçimi, paket çıktısı ve kendi kuryeye atamayı açın; en az sepet ve uyarı süresini girip kaydedin.' },
      { target: anchor('f-teslimat-baglantilar'), optional: true, title: 'Bağlantılar', text: 'Her platformu ya da kurye servisini açıp şube kodunu ve erişim anahtarını kaydedin, ürün eşleştirmelerini yapın ve Bağlantıyı sına ile deneyin.' },
    ],
  },
  {
    key: 'f-paket-kanal-fiyatlari', path: `${PAKET}fiyatlar`, title: 'Kanal fiyatları', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Paket ve platform kanallarında ürün fiyatını ayrı belirleyin.',
    steps: [
      { target: PAKET_NAV, title: 'Kanal fiyatları', text: 'Paket ve platform kanallarında ürün fiyatı şube fiyatından farklı olabilir. Fiyatlar seçili şube içindir; şubeyi sağ üstten değiştirin.' },
      { target: anchor('f-kanal-fiyat-suzgec'), optional: true, title: 'Kanal ve arama', text: 'Satış kanalını seçin; ürün, seçenek ya da menü bölümünü adıyla arayın.' },
      { target: anchor('f-kanal-fiyat'), optional: true, title: 'Satırdan kaydedin', text: 'Fiyatı kuruş olarak yazıp satırdaki Kaydet\'e basın. Boş kaydederseniz şube fiyatı geçer. Fiyat versiyonu açıksa fiyat önce taslağa yazılır.' },
    ],
  },
  {
    key: 'f-personel-urun-puanlari', path: POS_PATHS.staffPoints, title: 'Personel ürün puanları', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Personelin puanla alabileceği ürünler ve puanları.',
    steps: [
      { target: TITLE, title: 'Personel ürün puanları', text: 'Personelin puanıyla ücretsiz alabileceği ürünleri ve kaç puan gerektiğini belirleyin. Kalan puanlar Personel indirimleri sayfasındadır.' },
      { target: TABS, optional: true, title: 'Ürünler ve geçmiş', text: 'Ürünler sekmesinde düzenleyin; Değişiklik geçmişi kimin neyi değiştirdiğini gösterir.' },
      { target: anchor('f-personel-puan-suzgec'), optional: true, title: 'Süzün', text: 'Kategoriye ya da ürün adına göre daraltın.' },
      { target: TABLE, optional: true, title: 'Satırda düzenleyin', text: 'Personel alabilir anahtarı hemen kaydedilir; puanı yazıp Enter\'a basın ya da alandan çıkın.' },
      { target: PRIMARY, optional: true, title: 'Kategoriye uygula', text: 'Bir kategorideki bütün ürünlere aynı izni ve puanı verin; önce önizleme gösterilir.' },
    ],
  },
  {
    key: 'f-personel-indirimleri', path: POS_PATHS.staffWallets, title: 'Personel indirimleri', section: 'POS ayarları',
    permission: 'POS_MANAGE',
    summary: 'Personelin günlük puanı, yüklenen puanı ve günlük ücretsiz ürün hakkı.',
    steps: [
      { target: TITLE, title: 'Personel indirimleri', text: 'Her gün yenilenen günlük puan ve yüklenen (biriken) puan burada. Önce günlük puan, sonra biriken puan harcanır.' },
      { target: anchor('f-personel-indirim-ozet'), optional: true, title: 'Özet', text: 'Personel sayısı ve yüklenen puanların kalanı.' },
      { target: TABLE, optional: true, title: 'Personel satırı', text: 'Günlük ücretsiz ürünü ve adedini seçin, günlük puanı yazın. Puan yükle ile puan ekleyin ya da eksi yazarak düşün; açıklama zorunludur.' },
    ],
  },
];
