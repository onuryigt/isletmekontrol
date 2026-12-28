/**
 * Rehber turları, H bölümü: Cari ve fatura menüsündeki satış ve alış fatura
 * görünümleri (`?tur=`), cari mutabakat, muhasebe kapanışı, banka, çek ve
 * senet, hazine, vergi takvimi, anlaşmalı şirketler ile belge onayları.
 * Yol ve yetkiler menüdeki öğeyle aynı sabitlerden gelir; çapalar ilgili
 * sayfalarda `data-tour="h-…"` niteliğiyle durur. Sorgulu yollar yalnız o
 * sorguda eşleşir. Görünmeyebilecek öğeler (`optional`) sessizce atlanır.
 */
import { FINANCE_READERS } from '../finance';
import { LEDGER_READERS } from '../ledger';
import { TREASURY_PATHS, TREASURY_READERS } from '../treasury';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

/** Finans ekranlarındaki ortak süzgeç satırı. */
const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]'; // i18n-ignore: CSS seçicisi (görünmez)

export const PART_H_TOURS: TourDef[] = [
  {
    key: 'h-satis-faturalari',
    title: tx('Satış faturaları'),
    path: '/panel/finans/faturalar?tur=satis',
    section: tx('Muhasebe'),
    summary: tx('Müşteri işletmelere ve şubelere kesilen gelir faturaları, vade ve onay durumu.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Satış faturaları'), text: tx('Müşteri işletmelere ve şubelere kestiğiniz gelir faturaları. Fatura onaylanınca müşterinin alacak bakiyesine yazılır.') },
      { target: anchor('h-fatura-islemler'), optional: true, title: tx('Fatura ekleyin'), text: tx('"Satış faturası ekle" yeni belgeyi açar. Taslak olarak kaydedilen belge onaylanana kadar bakiyeyi değiştirmez.') },
      { target: anchor('h-fatura-ozet'), optional: true, title: tx('Alacak ve vade'), text: tx('Müşterilerden alacağınız, vadesi geçenler ve onayınızı bekleyen belge sayısı.') },
      { target: TABS, title: tx('Duruma göre'), text: tx('Taslak, onay bekleyen, onaylı, reddedilen ve iptal belgeleri ayrı sekmelerde görün.') },
      { target: FILTERS, title: tx('Süzün'), text: tx('Şube, vade, tarih, cari ve etiketle daraltın; belge no ya da açıklamayla arayın.') },
      { target: anchor('h-fatura-toplam'), optional: true, title: tx('Toplam ve dışa aktarma'), text: tx('Süzgeçlere uyan belge sayısı ve tutarı burada; listeyi dosya olarak da indirebilirsiniz. Satırdaki Aç düğmesi faturayı açar.') },
    ],
  },
  {
    key: 'h-alis-faturalari',
    title: tx('Alış faturaları'),
    path: '/panel/finans/faturalar?tur=alis',
    section: tx('Muhasebe'),
    summary: tx('Tedarikçilerden gelen gider faturaları, borç, vade ve onay.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Alış faturaları'), text: tx('Tedarikçilerden gelen gider faturaları. Onaylanınca tedarikçiye borç ve stoğa giriş olarak yazılır.') },
      { target: anchor('h-fatura-islemler'), optional: true, title: tx('Fatura girin'), text: tx('"Alış faturası ekle" hızlı pencereyi, "Tam sayfa alış faturası" uzun faturalar için ayrı ekranı açar. Tedarikçiye ödemeyi "Ödeme ekle" ile girin.') },
      { target: anchor('h-fatura-ozet'), optional: true, title: tx('Borç ve vade'), text: tx('Tedarikçilere borcunuz, vadesi geçenler, yakında ödenecekler ve onayınızı bekleyen belgeler.') },
      { target: TABS, title: tx('Duruma göre'), text: tx('Taslak belge onaylanana kadar hiçbir bakiyeyi değiştirmez. Onay bekleyenler kendi sekmesinde toplanır.') },
      { target: anchor('h-fatura-toplam'), optional: true, title: tx('Toplam ve dışa aktarma'), text: tx('Süzgeçlere uyan belge sayısı ve tutarı burada; listeyi dosya olarak da indirebilirsiniz. Satırdaki Aç düğmesi faturayı açar.') },
    ],
  },
  {
    key: 'h-cari-mutabakat',
    title: tx('Cari mutabakat'),
    path: '/panel/finans/mutabakat',
    section: tx('Muhasebe'),
    summary: tx('Mutabakat mektupları ve cevapları, ödeme sözleri, itirazlı faturalar.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Cari mutabakat'), text: tx('Carilerinizle bakiye mutabakatı, vadesi geçen ödeme sözleri ve itirazlı faturalar tek ekranda.') },
      { target: TABS, title: tx('Üç bölüm'), text: tx('Mutabakat turları, ödeme sözleri ve itirazlı faturalar arasında geçin.') },
      { target: anchor('h-mutabakat-yeni'), optional: true, title: tx('Yeni tur başlatın'), text: tx('Tur, kesim tarihindeki bakiyeleri dondurur; her cari için PDF mektup ve e-posta metni hazırlanır. Mektubu sistemden e-postayla (isteğe bağlı PDF ekiyle) gönderebilir ya da kendiniz gönderip "Gönderildi" diye işaretleyebilirsiniz.') },
      { target: anchor('muh-mutabakat-pdf-eki'), optional: true, title: tx('PDF eki'), text: tx('Turun e-postalarına mektubun PDF\'i eklensin mi, buradan açıp kapatın. Cari her durumda e-postadaki bağlantıdan mektubu görüp cevap verebilir.') },
      { target: 'main table[aria-label="Mutabakat turları"]', optional: true, title: tx('Turları izleyin'), text: tx('Tur adına tıklayınca mektuplar açılır; gelen cevabı ve bildirilen farkı orada girersiniz.') },
    ],
  },
  {
    key: 'h-muhasebe-kapanisi',
    title: tx('Muhasebe kapanışı'),
    path: '/panel/finans/muhasebe-kapanisi',
    section: tx('Muhasebe'),
    summary: tx('Ay sonu maliyet kapanışı, dönem kilidi, hesap planı, muhasebe aktarımı ve demirbaşlar.'),
    anyOf: FINANCE_READERS,
    steps: [
      { target: TITLE, title: tx('Muhasebe kapanışı'), text: tx('Ay sonu maliyet kapanışı ve muhasebeciye giden dosyalar. Birden çok işletmeniz varsa sağ üstten işletmeyi seçin.') },
      { target: TABS, title: tx('Bölümler'), text: tx('Dönem kapanışı, hesap planı eşlemesi, muhasebe aktarımı (yevmiye dosyası) ve demirbaşlar.') },
      { target: 'main ul[aria-label="Aylar"]', optional: true, title: tx('Ayı seçin'), text: tx('Açık ayda tablo önizlenir ve kapatılır: stok değeri, satılan malın maliyeti ve zayi dondurulur, o aya geriye dönük kayıt girilemez. Kapalı ayda Excel dökümü ve gerekçeyle geri açma görünür.') },
    ],
  },
  {
    key: 'h-banka-hesaplari',
    title: tx('Banka hesapları'),
    path: TREASURY_PATHS.bank,
    section: tx('Muhasebe'),
    summary: tx('Banka hesapları, ekstre yükleme ve hareketleri cari, gider ya da çekle eşleme.'),
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: tx('Banka hesapları'), text: tx('Vadesiz hesaplarınız ve bakiyeleri. Ekstreyi yükleyince her hareket için eşleme önerisi gelir.') },
      { target: PRIMARY, optional: true, title: tx('Hesap ekleyin'), text: tx('Hesap adı, banka, şube, açılış bakiyesi ve tarihiyle hesabı tanımlayın.') },
      { target: anchor('h-banka-ekstre'), optional: true, title: tx('Ekstre içe aktarın'), text: tx('Bankadan indirdiğiniz ekstreyi seçili hesaba yükleyin.') },
      { target: 'main [role="list"][aria-label="Banka hesapları"]', optional: true, title: tx('Hesabı seçin'), text: tx('Karta tıklayınca o hesabın satırları açılır. Düzenle ve Arşivle düğmeleri kartın altındadır.') },
      { target: TABS, optional: true, title: tx('Satırları eşleyin'), text: tx('Ekstre satırlarında öneriyi tek tıkla onaylayın ya da elle eşleyin. İçe aktarmalar ve bilinen IBAN\'lar yan sekmelerde.') },
    ],
  },
  {
    key: 'h-cek-senet',
    title: tx('Çek ve senet'),
    path: TREASURY_PATHS.cheques,
    section: tx('Muhasebe'),
    summary: tx('Alınan ve verilen çek ve senetler, vade takvimi, ciro ve tahsil.'),
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: tx('Çek ve senet'), text: tx('Aldığınız ve verdiğiniz çek ve senetler. Ciro, tahsil, karşılıksız ve iade gibi her adım cari bakiyesine işlenir.') },
      { target: TABS, title: tx('Alınan ya da verilen'), text: tx('Müşteriden aldıklarınız ile tedarikçiye verdikleriniz ayrı sekmelerde.') },
      { target: PRIMARY, optional: true, title: tx('Kayıt ekleyin'), text: tx('Çek ya da senedi açık sekmenin yönüyle kaydedin.') },
      { target: anchor('h-cek-ozet'), optional: true, title: tx('Özet'), text: tx('Portföydeki, ciro edilen, ödenecek, vadesi geçen ve bu hafta vadeli çekler.') },
      { target: 'main [role="group"][aria-label="Görünüm"]', title: tx('Takvim ya da liste'), text: tx('Vade takvimi kayıtları vade dönemine göre gruplar. Karta tıklayınca ayrıntı ve işlemler açılır.') },
    ],
  },
  {
    key: 'h-hazine-nakit-akisi',
    title: tx('Hazine ve nakit akışı'),
    path: TREASURY_PATHS.treasury,
    section: tx('Muhasebe'),
    summary: tx('Kasa, banka ve çeklerin toplamı ile haftalık tahmini nakit akışı.'),
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: tx('Hazine ve nakit akışı'), text: tx('Kasa, banka ve çekler bir arada; vadesi gelen alacak, borç, sabit maliyet ve vergilerle tahmini bakiye.') },
      { target: FILTERS, title: tx('Kaç hafta?'), text: tx('Projeksiyonun kaç haftayı kapsayacağını seçin.') },
      { target: anchor('h-hazine-ozet'), optional: true, title: tx('Bugünkü durum'), text: tx('Kasa, banka, portföydeki ve ödenecek çek, açık alacak ve borç. Net pozisyon: kasa + banka + çek − ödenecek çek.') },
      { target: anchor('h-hazine-grafik'), optional: true, title: tx('Haftalık bakiye'), text: tx('Tahmini bakiye eksiye düşecekse ekranın üstünde uyarı çıkar; haftalık giriş ve çıkışlar altta tabloda.') },
      { target: 'main [aria-label="Yaklaşan kalemler"]', optional: true, title: tx('Yaklaşan kalemler'), text: tx('Vadesi gelen fatura, çek, sabit maliyet ve vergiler; bağlantıyla kaydın kendisine gidersiniz.') },
    ],
  },
  {
    key: 'h-vergi-takvimi',
    title: tx('Vergi takvimi'),
    path: TREASURY_PATHS.tax,
    section: tx('Muhasebe'),
    summary: tx('Beyanname ve ödeme son günleri, hatırlatma ve tamamlandı işareti.'),
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: tx('Vergi takvimi'), text: tx('Beyanname ve ödeme son günleri. Vadeye 3 gün ve 1 gün kala bildirim gelir; tahmini tutarlar nakit akışına yansır.') },
      { target: PRIMARY, optional: true, title: tx('Takvim üretin'), text: tx('KDV, muhtasar ve prim hizmet, SGK ve Ba-Bs gibi yükümlülükleri yılın bütün dönemleri için tek seferde ekleyin. Tek seferlik işler için "Özel kayıt" kullanın.') },
      { target: FILTERS, title: tx('Yıl ve süzgeç'), text: tx('Yılı seçin; tamamlananları gizleyerek yalnız açık işlere bakın.') },
      { target: anchor('h-vergi-ozet'), optional: true, title: tx('Özet'), text: tx('Geciken, 7 gün içinde yaklaşan, açık ve tamamlanan kayıt sayıları.') },
      { target: anchor('h-vergi-liste'), optional: true, title: tx('Aylara göre liste'), text: tx('Ödediğinizde "Tamamlandı" ile işaretleyin. Kayıtları düzenleyebilir, silebilir ya da yeniden açabilirsiniz; "Takvime ekle" ile kendi takviminize aktarın.') },
    ],
  },
  {
    key: 'h-anlasmali-sirketler',
    title: tx('Anlaşmalı şirketler'),
    path: '/panel/finans/anlasmali-sirketler',
    section: tx('Muhasebe'),
    summary: tx('Kurumsal yemek: şirket ve çalışan kartları, aylık limit, kullanım ve ekstre.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Anlaşmalı şirketler'), text: tx('Kurumsal yemek anlaşmaları. Çalışan harcaması satış ekranında cari ödemesiyle, çalışan koduyla yazılır.') },
      { target: PRIMARY, optional: true, title: tx('Şirket ekleyin'), text: tx('Şirketi aylık limiti ve sözleşme tarihleriyle tanımlayın.') },
      { target: anchor('h-anlasmali-suzgec'), title: tx('Ay ve süzgeç'), text: tx('Kullanımı görmek istediğiniz ayı seçin; ünvan, vergi no ya da ilgili kişiyle arayın, etkin ya da pasif olanları süzün.') },
      { target: TABLE, optional: true, title: tx('Limit ve kullanım'), text: tx('Her şirketin çalışan, öğün, limite göre kullanım ve cari bakiyesi. Ayrıntı düğmesi çalışanları ve ay sonu ekstresini açar.') },
      { target: anchor('h-anlasmali-kullanim'), optional: true, title: tx('Son altı ay'), text: tx('Şirketlerin aylık kullanımını yan yana karşılaştırın.') },
    ],
  },
  {
    key: 'h-hediye-kartlari',
    title: tx('Hediye kartları'),
    path: '/panel/finans/hediye-kartlari',
    section: tx('Muhasebe'),
    summary: tx('Hediye ve ön ödemeli kart grupları, kart üretme, bakiye ve hareketler.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Hediye kartları'), text: tx('Kartları burada hazırlarsınız. Müşterinin parası kasada karta yüklenir, kartla ödeme satış ekranında alınır.') },
      { target: PRIMARY, optional: true, title: tx('Kart grubu ekleyin'), text: tx('Grup kartların kuralını belirler: geçtiği şubeler, geçerlilik süresi ve her gün yenilenen bakiye.') },
      { target: anchor('h-hediye-gruplar'), optional: true, title: tx('Kartları üretin'), text: tx('Gruptan yeni numaralar üretin ya da basılmış kartları dosyadan ekleyin. Kartlarda duran para müşterinize borcunuzdur.') },
      { target: anchor('h-hediye-sekmeler'), optional: true, title: tx('Kartlar ve hareketler'), text: tx('Kartı numarası, sahibi ya da telefonuyla bulun; kayıp kartın bakiyesini yeni numaraya taşıyın. Hareketler sekmesi yükleme ve harcamaları gösterir.') },
    ],
  },
  {
    key: 'h-belge-onaylari',
    title: tx('Belge onayları'),
    path: '/panel/belge-onaylari',
    section: tx('Personel'),
    summary: tx('Sözleşme, yönetmelik ve talimatları personele okutup onay toplama.'),
    anyOf: ['DOC_ACK_MANAGE', 'DOC_ACK_VIEW'],
    steps: [
      { target: TITLE, title: tx('Belge onayları'), text: tx('Sözleşme, yönetmelik ve talimatları personele okutun; kimin, hangi sürümü, ne zaman onayladığı kayıtta kalır.') },
      { target: PRIMARY, optional: true, title: tx('Yeni belge'), text: tx('Belgeyi hazırlayın ve hedef kitlesini seçin. Personel telefonundan okuyup onaylar.') },
      { target: anchor('h-belge-onay-ozet'), optional: true, title: tx('Özet'), text: tx('Yayındaki belgeler, bekleyen ve süresi geçen onaylar, yanıt bekleyen sorular.') },
      { target: anchor('h-belge-onay-suzgec'), title: tx('Süzün'), text: tx('Yayında, taslak ya da arşivdeki belgeleri türüne göre süzün, başlıkta arayın.') },
      { target: TABLE, optional: true, title: tx('Onay ilerlemesi'), text: tx('Her belgede onaylayanların oranı ve bekleyenler görünür. Satıra tıklayınca belgenin ayrıntısı açılır.') },
    ],
  },
];
