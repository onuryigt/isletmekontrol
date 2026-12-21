/**
 * Son turda menüye giren sayfaların turları: bildirimler, ödeme raporlarının
 * menüde ayrı satırı olan sekmeleri (`?sekme=`), şube gelir raporu (Ciro) ve
 * rapor dosyaları ile abonelikler. Sekme turları yalnız o sekmenin adresinde
 * eşleşir; sekmesiz adreste genel ödeme raporları turu (`c-odeme-raporlari`)
 * açılır.
 */
import { WITH_BRANCHES } from '../businessModel';
import { POS_PATHS } from '../posPanel';
import { anchor, TITLE, type TourDef } from './types';

const PR = POS_PATHS.paymentReports;
const PR_TABS = anchor('c-odeme-rapor-sekme');
const PR_FILTERS = anchor('c-odeme-rapor-suzgec');
const PR_RESULT = anchor('c-odeme-rapor-sonuc');

export const PART_E_TOURS: TourDef[] = [
  {
    key: 'e-bildirimler', path: '/panel/bildirimler', title: 'Bildirimler', section: 'Anasayfa',
    summary: 'Size gelen bildirimleri okuyun, toplu okundu sayın ya da silin.',
    steps: [
      { target: TITLE, title: 'Bildirimler', text: 'Size atanan işler, onayınızı bekleyenler ve sistem uyarıları burada toplanır. Üst çubuktaki zil en yenileri gösterir.' },
      { target: anchor('e-bildirim-suzgec'), title: 'Tümü ya da okunmamış', text: 'Yalnızca okumadıklarınızı görmek için Okunmamış sekmesine geçin; sayı sekmenin yanında yazar.' },
      { target: anchor('e-bildirim-toplu'), optional: true, title: 'Toplu işlem', text: 'Soldaki kutuyla görünenlerin tümünü seçin. Seçilenleri okundu sayın ya da silin; seçim yokken "Tümünü okundu say" ve "Okunmuşları sil" çıkar.' },
      { target: anchor('e-bildirim-liste'), optional: true, title: 'Bildirime gidin', text: 'Bildirime basınca ilgili kayıt açılır ve bildirim okundu sayılır. Satırdaki çöp kutusuyla tek tek silebilirsiniz.' },
      { target: anchor('e-bildirim-ayar'), title: 'Bildirim ayarları', text: 'Hangi bildirimin telefona, e-postaya ya da yalnız panele geleceğini ve sessiz saatleri buradan seçin.' },
    ],
  },
  {
    key: 'e-odeme-gunluk-hesap', path: `${PR}?sekme=gunluk-hesap`, title: 'Günlük hesap', section: 'Raporlar',
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: 'Gün gün ödeme yöntemi toplamları; Excel ve PDF.',
    steps: [
      { target: PR_TABS, title: 'Günlük hesap', text: 'Seçtiğiniz aralıktaki her gün tek satırdır; sütunlar ödeme yöntemleridir. Diğer ödeme raporları aynı sayfanın sekmelerindedir.' },
      { target: PR_FILTERS, title: 'Şube ve tarih', text: 'Şubeyi ve tarih aralığını seçin. Sağdaki düğmelerle tabloyu Excel ya da PDF olarak indirin; PDF gün sonu dosyası için uygundur.' },
      { target: PR_RESULT, optional: true, title: 'Gün toplamları', text: 'Her gün bir satır, her ödeme yöntemi bir sütun; dönemin toplamı en altta.' },
    ],
  },
  {
    key: 'e-odeme-satilan-urunler', path: `${PR}?sekme=satilan-urunler`, title: 'Satılan ürünler', section: 'Raporlar',
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: 'Adisyonlarda satılan ürün satırları.',
    steps: [
      { target: PR_TABS, title: 'Satılan ürünler', text: 'Satış ekranında adisyona yazılan her ürün satırı burada listelenir.' },
      { target: PR_FILTERS, title: 'Süzün ve arayın', text: 'Şube ve tarih aralığını seçin, ürünü adı ya da koduyla arayın. Kategoriye ve gruplamaya göre daraltın, sonucu dosya olarak indirin.' },
      { target: PR_RESULT, optional: true, title: 'Satırlar', text: 'Her satırda ürün, adet, tutar ve adisyon numarası yazar. Fiş numarasına basınca adisyon açılır.' },
    ],
  },
  {
    key: 'e-odeme-odemeler', path: `${PR}?sekme=odemeler`, title: 'Ödemeler', section: 'Raporlar',
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: 'Alınan bütün ödemeler ve kart eşleme durumu.',
    steps: [
      { target: PR_TABS, title: 'Ödemeler', text: 'Satış ekranında alınan her ödeme tek satırdır: yöntem, tutar, banka, kaynak ve kasiyer.' },
      { target: PR_FILTERS, title: 'Süzgeçler', text: 'Durum, ödeme yöntemi, banka, kaynak, çevrimdışı ve kart eşleme süzgeçlerini birlikte kullanın. Sonucu Excel olarak indirin.' },
      { target: PR_RESULT, optional: true, title: 'Kart ödemesini eşleyin', text: '"Sonra eşle" ile alınmış kart ödemesinin satırında Eşle düğmesi çıkar; POS cihazındaki işlemle buradan eşleyin.' },
    ],
  },
  {
    key: 'e-odeme-tutar-hatali', path: `${PR}?sekme=tutar-hatali`, title: 'Tutar hatalı adisyonlar', section: 'Raporlar',
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: 'Ödemesi toplamla tutmayan adisyonları bulun ve işaretleyin.',
    steps: [
      { target: PR_TABS, title: 'Tutar hatalı', text: 'Alınan ödemeler adisyon toplamını tutmuyorsa adisyon burada listelenir; fark tutarı satırda yazar.' },
      { target: PR_FILTERS, title: 'Süzgeçler', text: 'Şubeyi ve tarih aralığını seçin; fazla ya da eksik ödeme, tolerans ve inceleme durumuna göre daraltın.' },
      { target: PR_RESULT, optional: true, title: 'İnceleyin', text: 'Yetkiniz varsa satırdaki İşaretle ile adisyonu incelendi olarak kaydedin. Fiş numarası adisyonu açar.' },
    ],
  },
  {
    key: 'e-odeme-cari', path: `${PR}?sekme=cari`, title: 'Cari bakiyeleri', section: 'Raporlar',
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: 'Satış ekranında açılan müşteri hesaplarının (veresiye) bakiyeleri.',
    steps: [
      { target: PR_TABS, title: 'Cari bakiyeleri', text: 'Satış ekranında hesaba yazılan adisyonların müşteri başına bakiyesi. Tarih seçilmez; bugünkü bakiye gösterilir.' },
      { target: PR_FILTERS, title: 'Şube', text: 'Şube seçerek o şubedeki hesapları görün. Listeyi sağdaki düğmeyle dosya olarak indirin.' },
      { target: PR_RESULT, optional: true, title: 'Bakiyeler', text: 'Her satırda müşteri, limit, son hareket, vadesi geçen tutar ve bakiye. Müşteri adına basınca cari kartı açılır; limit orada tanımlanır.' },
    ],
  },
  {
    key: 'e-ciro', path: '/panel/satis-raporlari/branches', title: 'Ciro (şube gelir raporu)', section: 'Raporlar',
    permission: 'SALES_VIEW', models: WITH_BRANCHES,
    summary: 'Şubeler yan yana: ciro, fiş, kişi, servis ücreti, zayi ve değişim.',
    steps: [
      { target: TITLE, title: 'Ciro', text: 'Şubeler yan yana: ciro, fiş ve kişi sayısı, ortalama hesap, servis ücreti, zayi, ödeme tipleri ve önceki döneme göre değişim.' },
      { target: anchor('rapor-tazelik'), optional: true, title: 'Ne zaman hesaplandı', text: 'Yeşil rozet raporun hesaplandığı saati gösterir. Rozete basınca rapor yeniden hesaplanır.' },
      { target: anchor('rapor-donem'), title: 'Dönemi seçin', text: 'Hazır aralıklardan ya da iki tarihle dönemi seçin; değişim sütunu aynı uzunluktaki önceki dönemle karşılaştırır.' },
      { target: anchor('rapor-sonuc'), optional: true, title: 'Şubeleri karşılaştırın', text: 'Sütun başlığına basarak sıralayın. Üstteki düğmelerle Excel ya da PDF alın; büyük dönemi arka planda hazırlatın.' },
    ],
  },
  {
    key: 'e-rapor-dosyalari', path: '/panel/raporlar/dosyalar', title: 'Rapor dosyaları ve abonelikler', section: 'Raporlar',
    permission: 'SALES_VIEW',
    summary: 'Arka planda hazırlanan rapor dosyaları ve e-posta abonelikleri.',
    steps: [
      { target: TITLE, title: 'Rapor dosyaları', text: 'Satış raporlarında arka planda hazırlattığınız büyük raporlar burada dosya olur.' },
      { target: anchor('e-rapor-dosya-sekme'), title: 'Dosyalar ve abonelikler', text: 'Dosyalar sekmesinde hazırlanan raporlar, Abonelikler sekmesinde e-postayla düzenli gelen özetler var.' },
      { target: anchor('e-rapor-dosya-suzgec'), optional: true, title: 'Süzün', text: 'Rapor türüne, duruma ve biçime (Excel, CSV) göre daraltın.' },
      { target: anchor('e-rapor-dosya-liste'), optional: true, title: 'İndirin', text: 'Hazır dosyayı satırdaki düğmeyle indirin. İşi biten dosyayı silebilirsiniz.' },
      { target: anchor('e-rapor-abonelik-yeni'), optional: true, title: 'Abonelik kurun', text: 'Abonelikler sekmesinde "Yeni abonelik" ile özeti, alıcıları ve gönderim saatini seçin. Önizleyip deneme gönderebilirsiniz.' },
    ],
  },
];
