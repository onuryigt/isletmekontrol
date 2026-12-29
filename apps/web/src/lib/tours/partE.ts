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
import { tx } from '../../i18n';

const PR = POS_PATHS.paymentReports;
const PR_TABS = anchor('c-odeme-rapor-sekme');
const PR_FILTERS = anchor('c-odeme-rapor-suzgec');
const PR_RESULT = anchor('c-odeme-rapor-sonuc');

export const PART_E_TOURS: TourDef[] = [
  {
    key: 'e-bildirimler', path: '/panel/bildirimler', title: tx('Bildirimler'), section: tx('Anasayfa'),
    summary: tx('Size gelen bildirimleri okuyun, toplu okundu sayın ya da silin.'),
    steps: [
      { target: TITLE, title: tx('Bildirimler'), text: tx('Size atanan işler, onayınızı bekleyenler ve sistem uyarıları burada toplanır. Üst çubuktaki zil en yenileri gösterir.') },
      { target: anchor('e-bildirim-suzgec'), title: tx('Tümü ya da okunmamış'), text: tx('Yalnızca okumadıklarınızı görmek için Okunmamış sekmesine geçin; sayı sekmenin yanında yazar. Tür seçerek yalnız izin, vardiya ya da gider bildirimlerini de süzebilirsiniz.') },
      { target: anchor('e-bildirim-toplu'), optional: true, title: tx('Toplu işlem'), text: tx('Soldaki kutuyla görünenlerin tümünü seçin. Seçilenleri okundu sayın ya da silin; seçim yokken "Tümünü okundu say" ve "Okunmuşları sil" çıkar.') },
      { target: anchor('e-bildirim-liste'), optional: true, title: tx('Bildirime gidin'), text: tx('Bildirime basınca ilgili kayıt açılır ve bildirim okundu sayılır. Satırdaki çöp kutusuyla tek tek silebilirsiniz.') },
      { target: anchor('e-bildirim-ayar'), title: tx('Bildirim ayarları'), text: tx('Hangi bildirimin telefona, e-postaya ya da yalnız panele geleceğini ve sessiz saatleri buradan seçin.') },
    ],
  },
  {
    key: 'e-odeme-gunluk-hesap', path: `${PR}?sekme=gunluk-hesap`, title: tx('Günlük hesap'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: tx('Gün gün ödeme yöntemi toplamları; Excel ve PDF.'),
    steps: [
      { target: PR_TABS, title: tx('Günlük hesap'), text: tx('Seçtiğiniz aralıktaki her gün tek satırdır; sütunlar ödeme yöntemleridir. Diğer ödeme raporları aynı sayfanın sekmelerindedir.') },
      { target: PR_FILTERS, title: tx('Şube ve tarih'), text: tx('Şubeyi ve tarih aralığını seçin. Sağdaki düğmelerle tabloyu Excel ya da PDF olarak indirin; PDF gün sonu dosyası için uygundur.') },
      { target: PR_RESULT, optional: true, title: tx('Gün toplamları'), text: tx('Her gün bir satır, her ödeme yöntemi bir sütun; dönemin toplamı en altta.') },
    ],
  },
  {
    key: 'e-odeme-satilan-urunler', path: `${PR}?sekme=satilan-urunler`, title: tx('Satılan ürünler'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: tx('Adisyonlarda satılan ürün satırları.'),
    steps: [
      { target: PR_TABS, title: tx('Satılan ürünler'), text: tx('Satış ekranında adisyona yazılan her ürün satırı burada listelenir.') },
      { target: PR_FILTERS, title: tx('Süzün ve arayın'), text: tx('Şube ve tarih aralığını seçin, ürünü adı ya da koduyla arayın. Kategoriye ve gruplamaya göre daraltın, sonucu dosya olarak indirin.') },
      { target: PR_RESULT, optional: true, title: tx('Satırlar'), text: tx('Her satırda ürün, adet, tutar ve adisyon numarası yazar. Fiş numarasına basınca adisyon açılır.') },
    ],
  },
  {
    key: 'e-odeme-odemeler', path: `${PR}?sekme=odemeler`, title: tx('Ödemeler'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: tx('Alınan bütün ödemeler ve kart eşleme durumu.'),
    steps: [
      { target: PR_TABS, title: tx('Ödemeler'), text: tx('Satış ekranında alınan her ödeme tek satırdır: yöntem, tutar, banka, kaynak ve kasiyer.') },
      { target: PR_FILTERS, title: tx('Süzgeçler'), text: tx('Durum, ödeme yöntemi, banka, kaynak, çevrimdışı ve kart eşleme süzgeçlerini birlikte kullanın. Sonucu Excel olarak indirin.') },
      { target: PR_RESULT, optional: true, title: tx('Kart ödemesini eşleyin'), text: tx('"Sonra eşle" ile alınmış kart ödemesinin satırında Eşle düğmesi çıkar; POS cihazındaki işlemle buradan eşleyin.') },
    ],
  },
  {
    key: 'e-odeme-tutar-hatali', path: `${PR}?sekme=tutar-hatali`, title: tx('Tutar hatalı adisyonlar'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: tx('Ödemesi toplamla tutmayan adisyonları bulun ve işaretleyin.'),
    steps: [
      { target: PR_TABS, title: tx('Tutar hatalı'), text: tx('Alınan ödemeler adisyon toplamını tutmuyorsa adisyon burada listelenir; fark tutarı satırda yazar.') },
      { target: PR_FILTERS, title: tx('Süzgeçler'), text: tx('Şubeyi ve tarih aralığını seçin; fazla ya da eksik ödeme, tolerans ve inceleme durumuna göre daraltın.') },
      { target: PR_RESULT, optional: true, title: tx('İnceleyin'), text: tx('Yetkiniz varsa satırdaki İşaretle ile adisyonu incelendi olarak kaydedin. Fiş numarası adisyonu açar.') },
    ],
  },
  {
    key: 'e-odeme-cari', path: `${PR}?sekme=cari`, title: tx('Cari bakiyeleri'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', needsModule: 'POS',
    summary: tx('Satış ekranında açılan müşteri hesaplarının (veresiye) bakiyeleri.'),
    steps: [
      { target: PR_TABS, title: tx('Cari bakiyeleri'), text: tx('Satış ekranında hesaba yazılan adisyonların müşteri başına bakiyesi. Tarih seçilmez; bugünkü bakiye gösterilir.') },
      { target: PR_FILTERS, title: tx('Şube'), text: tx('Şube seçerek o şubedeki hesapları görün. Listeyi sağdaki düğmeyle dosya olarak indirin.') },
      { target: PR_RESULT, optional: true, title: tx('Bakiyeler'), text: tx('Her satırda müşteri, limit, son hareket, vadesi geçen tutar ve bakiye. Müşteri adına basınca cari kartı açılır; limit orada tanımlanır.') },
    ],
  },
  {
    key: 'e-ciro', path: '/panel/satis-raporlari/branches', title: tx('Ciro (şube gelir raporu)'), section: tx('Raporlar'),
    permission: 'SALES_VIEW', models: WITH_BRANCHES,
    summary: tx('Şubeler yan yana: ciro, fiş, kişi, servis ücreti, zayi ve değişim.'),
    steps: [
      { target: TITLE, title: tx('Ciro'), text: tx('Şubeler yan yana: ciro, fiş ve kişi sayısı, ortalama hesap, servis ücreti, zayi, ödeme tipleri ve önceki döneme göre değişim.') },
      { target: anchor('rapor-tazelik'), optional: true, title: tx('Ne zaman hesaplandı'), text: tx('Yeşil rozet raporun hesaplandığı saati gösterir. Rozete basınca rapor yeniden hesaplanır.') },
      { target: anchor('rapor-donem'), title: tx('Dönemi seçin'), text: tx('Hazır aralıklardan ya da iki tarihle dönemi seçin; değişim sütunu aynı uzunluktaki önceki dönemle karşılaştırır.') },
      { target: anchor('rapor-sonuc'), optional: true, title: tx('Şubeleri karşılaştırın'), text: tx('Sütun başlığına basarak sıralayın. Üstteki düğmelerle Excel ya da PDF alın; büyük dönemi arka planda hazırlatın.') },
    ],
  },
  {
    key: 'e-rapor-dosyalari', path: '/panel/raporlar/dosyalar', title: tx('Rapor dosyaları ve abonelikler'), section: tx('Raporlar'),
    permission: 'SALES_VIEW',
    summary: tx('Arka planda hazırlanan rapor dosyaları ve e-posta abonelikleri.'),
    steps: [
      { target: TITLE, title: tx('Rapor dosyaları'), text: tx('Satış raporlarında arka planda hazırlattığınız büyük raporlar burada dosya olur.') },
      { target: anchor('e-rapor-dosya-sekme'), title: tx('Dosyalar ve abonelikler'), text: tx('Dosyalar sekmesinde hazırlanan raporlar, Abonelikler sekmesinde e-postayla düzenli gelen özetler var.') },
      { target: anchor('e-rapor-dosya-suzgec'), optional: true, title: tx('Süzün'), text: tx('Rapor türüne, duruma ve biçime (Excel, CSV) göre daraltın.') },
      { target: anchor('e-rapor-dosya-liste'), optional: true, title: tx('İndirin'), text: tx('Hazır dosyayı satırdaki düğmeyle indirin. İşi biten dosyayı silebilirsiniz.') },
      { target: anchor('e-rapor-abonelik-yeni'), optional: true, title: tx('Abonelik kurun'), text: tx('Abonelikler sekmesinde "Yeni abonelik" ile özeti, alıcıları ve gönderim saatini seçin. Önizleyip deneme gönderebilirsiniz.') },
    ],
  },
  {
    key: 'e-rapor-gelen', path: '/panel/raporlar/gelen', title: tx('Bana gelen raporlar'), section: tx('Raporlar'),
    summary: tx('Size e-postayla gönderilen rapor dosyaları.'),
    steps: [
      { target: TITLE, title: tx('Bana gelen raporlar'), text: tx('Alıcı olduğunuz bir rapor aboneliği gönderildiğinde dosyaları burada durur. E-postayı bulamasanız da buradan indirirsiniz.') },
      { target: anchor('e-rapor-gelen-liste'), optional: true, title: tx('İndirin'), text: tx('Dosya adına basın. Görme izniniz kalkan dosyanın düğmesi kapalıdır.') },
    ],
  },
];
