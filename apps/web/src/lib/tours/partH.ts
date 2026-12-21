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

/** Finans ekranlarındaki ortak süzgeç satırı. */
const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]';

export const PART_H_TOURS: TourDef[] = [
  {
    key: 'h-satis-faturalari',
    title: 'Satış faturaları',
    path: '/panel/finans/faturalar?tur=satis',
    section: 'Muhasebe',
    summary: 'Müşteri işletmelere ve şubelere kesilen gelir faturaları, vade ve onay durumu.',
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: 'Satış faturaları', text: 'Müşteri işletmelere ve şubelere kestiğiniz gelir faturaları. Fatura onaylanınca müşterinin alacak bakiyesine yazılır.' },
      { target: anchor('h-fatura-islemler'), optional: true, title: 'Fatura ekleyin', text: '"Satış faturası ekle" yeni belgeyi açar. Taslak olarak kaydedilen belge onaylanana kadar bakiyeyi değiştirmez.' },
      { target: anchor('h-fatura-ozet'), optional: true, title: 'Alacak ve vade', text: 'Müşterilerden alacağınız, vadesi geçenler ve onayınızı bekleyen belge sayısı.' },
      { target: TABS, title: 'Duruma göre', text: 'Taslak, onay bekleyen, onaylı, reddedilen ve iptal belgeleri ayrı sekmelerde görün.' },
      { target: FILTERS, title: 'Süzün', text: 'Şube, vade, tarih, cari ve etiketle daraltın; belge no ya da açıklamayla arayın.' },
      { target: anchor('h-fatura-toplam'), optional: true, title: 'Toplam ve dışa aktarma', text: 'Süzgeçlere uyan belge sayısı ve tutarı burada; listeyi dosya olarak da indirebilirsiniz. Satırdaki Aç düğmesi faturayı açar.' },
    ],
  },
  {
    key: 'h-alis-faturalari',
    title: 'Alış faturaları',
    path: '/panel/finans/faturalar?tur=alis',
    section: 'Muhasebe',
    summary: 'Tedarikçilerden gelen gider faturaları, borç, vade ve onay.',
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: 'Alış faturaları', text: 'Tedarikçilerden gelen gider faturaları. Onaylanınca tedarikçiye borç ve stoğa giriş olarak yazılır.' },
      { target: anchor('h-fatura-islemler'), optional: true, title: 'Fatura girin', text: '"Alış faturası ekle" hızlı pencereyi, "Tam sayfa alış faturası" uzun faturalar için ayrı ekranı açar. Tedarikçiye ödemeyi "Ödeme ekle" ile girin.' },
      { target: anchor('h-fatura-ozet'), optional: true, title: 'Borç ve vade', text: 'Tedarikçilere borcunuz, vadesi geçenler, yakında ödenecekler ve onayınızı bekleyen belgeler.' },
      { target: TABS, title: 'Duruma göre', text: 'Taslak belge onaylanana kadar hiçbir bakiyeyi değiştirmez. Onay bekleyenler kendi sekmesinde toplanır.' },
      { target: anchor('h-fatura-toplam'), optional: true, title: 'Toplam ve dışa aktarma', text: 'Süzgeçlere uyan belge sayısı ve tutarı burada; listeyi dosya olarak da indirebilirsiniz. Satırdaki Aç düğmesi faturayı açar.' },
    ],
  },
  {
    key: 'h-cari-mutabakat',
    title: 'Cari mutabakat',
    path: '/panel/finans/mutabakat',
    section: 'Muhasebe',
    summary: 'Mutabakat mektupları ve cevapları, ödeme sözleri, itirazlı faturalar.',
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: 'Cari mutabakat', text: 'Carilerinizle bakiye mutabakatı, vadesi geçen ödeme sözleri ve itirazlı faturalar tek ekranda.' },
      { target: TABS, title: 'Üç bölüm', text: 'Mutabakat turları, ödeme sözleri ve itirazlı faturalar arasında geçin.' },
      { target: anchor('h-mutabakat-yeni'), optional: true, title: 'Yeni tur başlatın', text: 'Tur, kesim tarihindeki bakiyeleri dondurur; her cari için PDF mektup ve e-posta metni hazırlanır. Mektubu sistemden e-postayla (isteğe bağlı PDF ekiyle) gönderebilir ya da kendiniz gönderip "Gönderildi" diye işaretleyebilirsiniz.' },
      { target: anchor('muh-mutabakat-pdf-eki'), optional: true, title: 'PDF eki', text: 'Turun e-postalarına mektubun PDF\'i eklensin mi, buradan açıp kapatın. Cari her durumda e-postadaki bağlantıdan mektubu görüp cevap verebilir.' },
      { target: 'main table[aria-label="Mutabakat turları"]', optional: true, title: 'Turları izleyin', text: 'Tur adına tıklayınca mektuplar açılır; gelen cevabı ve bildirilen farkı orada girersiniz.' },
    ],
  },
  {
    key: 'h-muhasebe-kapanisi',
    title: 'Muhasebe kapanışı',
    path: '/panel/finans/muhasebe-kapanisi',
    section: 'Muhasebe',
    summary: 'Ay sonu maliyet kapanışı, dönem kilidi, hesap planı, muhasebe aktarımı ve demirbaşlar.',
    anyOf: FINANCE_READERS,
    steps: [
      { target: TITLE, title: 'Muhasebe kapanışı', text: 'Ay sonu maliyet kapanışı ve muhasebeciye giden dosyalar. Birden çok işletmeniz varsa sağ üstten işletmeyi seçin.' },
      { target: TABS, title: 'Bölümler', text: 'Dönem kapanışı, hesap planı eşlemesi, muhasebe aktarımı (yevmiye dosyası) ve demirbaşlar.' },
      { target: 'main ul[aria-label="Aylar"]', optional: true, title: 'Ayı seçin', text: 'Açık ayda tablo önizlenir ve kapatılır: stok değeri, satılan malın maliyeti ve zayi dondurulur, o aya geriye dönük kayıt girilemez. Kapalı ayda Excel dökümü ve gerekçeyle geri açma görünür.' },
    ],
  },
  {
    key: 'h-banka-hesaplari',
    title: 'Banka hesapları',
    path: TREASURY_PATHS.bank,
    section: 'Muhasebe',
    summary: 'Banka hesapları, ekstre yükleme ve hareketleri cari, gider ya da çekle eşleme.',
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: 'Banka hesapları', text: 'Vadesiz hesaplarınız ve bakiyeleri. Ekstreyi yükleyince her hareket için eşleme önerisi gelir.' },
      { target: PRIMARY, optional: true, title: 'Hesap ekleyin', text: 'Hesap adı, banka, şube, açılış bakiyesi ve tarihiyle hesabı tanımlayın.' },
      { target: anchor('h-banka-ekstre'), optional: true, title: 'Ekstre içe aktarın', text: 'Bankadan indirdiğiniz ekstreyi seçili hesaba yükleyin.' },
      { target: 'main [role="list"][aria-label="Banka hesapları"]', optional: true, title: 'Hesabı seçin', text: 'Karta tıklayınca o hesabın satırları açılır. Düzenle ve Arşivle düğmeleri kartın altındadır.' },
      { target: TABS, optional: true, title: 'Satırları eşleyin', text: 'Ekstre satırlarında öneriyi tek tıkla onaylayın ya da elle eşleyin. İçe aktarmalar ve bilinen IBAN\'lar yan sekmelerde.' },
    ],
  },
  {
    key: 'h-cek-senet',
    title: 'Çek ve senet',
    path: TREASURY_PATHS.cheques,
    section: 'Muhasebe',
    summary: 'Alınan ve verilen çek ve senetler, vade takvimi, ciro ve tahsil.',
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: 'Çek ve senet', text: 'Aldığınız ve verdiğiniz çek ve senetler. Ciro, tahsil, karşılıksız ve iade gibi her adım cari bakiyesine işlenir.' },
      { target: TABS, title: 'Alınan ya da verilen', text: 'Müşteriden aldıklarınız ile tedarikçiye verdikleriniz ayrı sekmelerde.' },
      { target: PRIMARY, optional: true, title: 'Kayıt ekleyin', text: 'Çek ya da senedi açık sekmenin yönüyle kaydedin.' },
      { target: anchor('h-cek-ozet'), optional: true, title: 'Özet', text: 'Portföydeki, ciro edilen, ödenecek, vadesi geçen ve bu hafta vadeli çekler.' },
      { target: 'main [role="group"][aria-label="Görünüm"]', title: 'Takvim ya da liste', text: 'Vade takvimi kayıtları vade dönemine göre gruplar. Karta tıklayınca ayrıntı ve işlemler açılır.' },
    ],
  },
  {
    key: 'h-hazine-nakit-akisi',
    title: 'Hazine ve nakit akışı',
    path: TREASURY_PATHS.treasury,
    section: 'Muhasebe',
    summary: 'Kasa, banka ve çeklerin toplamı ile haftalık tahmini nakit akışı.',
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: 'Hazine ve nakit akışı', text: 'Kasa, banka ve çekler bir arada; vadesi gelen alacak, borç, sabit maliyet ve vergilerle tahmini bakiye.' },
      { target: FILTERS, title: 'Kaç hafta?', text: 'Projeksiyonun kaç haftayı kapsayacağını seçin.' },
      { target: anchor('h-hazine-ozet'), optional: true, title: 'Bugünkü durum', text: 'Kasa, banka, portföydeki ve ödenecek çek, açık alacak ve borç. Net pozisyon: kasa + banka + çek − ödenecek çek.' },
      { target: anchor('h-hazine-grafik'), optional: true, title: 'Haftalık bakiye', text: 'Tahmini bakiye eksiye düşecekse ekranın üstünde uyarı çıkar; haftalık giriş ve çıkışlar altta tabloda.' },
      { target: 'main [aria-label="Yaklaşan kalemler"]', optional: true, title: 'Yaklaşan kalemler', text: 'Vadesi gelen fatura, çek, sabit maliyet ve vergiler; bağlantıyla kaydın kendisine gidersiniz.' },
    ],
  },
  {
    key: 'h-vergi-takvimi',
    title: 'Vergi takvimi',
    path: TREASURY_PATHS.tax,
    section: 'Muhasebe',
    summary: 'Beyanname ve ödeme son günleri, hatırlatma ve tamamlandı işareti.',
    anyOf: TREASURY_READERS,
    steps: [
      { target: TITLE, title: 'Vergi takvimi', text: 'Beyanname ve ödeme son günleri. Vadeye 3 gün ve 1 gün kala bildirim gelir; tahmini tutarlar nakit akışına yansır.' },
      { target: PRIMARY, optional: true, title: 'Takvim üretin', text: 'KDV, muhtasar ve prim hizmet, SGK ve Ba-Bs gibi yükümlülükleri yılın bütün dönemleri için tek seferde ekleyin. Tek seferlik işler için "Özel kayıt" kullanın.' },
      { target: FILTERS, title: 'Yıl ve süzgeç', text: 'Yılı seçin; tamamlananları gizleyerek yalnız açık işlere bakın.' },
      { target: anchor('h-vergi-ozet'), optional: true, title: 'Özet', text: 'Geciken, 7 gün içinde yaklaşan, açık ve tamamlanan kayıt sayıları.' },
      { target: anchor('h-vergi-liste'), optional: true, title: 'Aylara göre liste', text: 'Ödediğinizde "Tamamlandı" ile işaretleyin. Kayıtları düzenleyebilir, silebilir ya da yeniden açabilirsiniz; "Takvime ekle" ile kendi takviminize aktarın.' },
    ],
  },
  {
    key: 'h-anlasmali-sirketler',
    title: 'Anlaşmalı şirketler',
    path: '/panel/finans/anlasmali-sirketler',
    section: 'Muhasebe',
    summary: 'Kurumsal yemek: şirket ve çalışan kartları, aylık limit, kullanım ve ekstre.',
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: 'Anlaşmalı şirketler', text: 'Kurumsal yemek anlaşmaları. Çalışan harcaması satış ekranında cari ödemesiyle, çalışan koduyla yazılır.' },
      { target: PRIMARY, optional: true, title: 'Şirket ekleyin', text: 'Şirketi aylık limiti ve sözleşme tarihleriyle tanımlayın.' },
      { target: anchor('h-anlasmali-suzgec'), title: 'Ay ve süzgeç', text: 'Kullanımı görmek istediğiniz ayı seçin; ünvan, vergi no ya da ilgili kişiyle arayın, etkin ya da pasif olanları süzün.' },
      { target: TABLE, optional: true, title: 'Limit ve kullanım', text: 'Her şirketin çalışan, öğün, limite göre kullanım ve cari bakiyesi. Ayrıntı düğmesi çalışanları ve ay sonu ekstresini açar.' },
      { target: anchor('h-anlasmali-kullanim'), optional: true, title: 'Son altı ay', text: 'Şirketlerin aylık kullanımını yan yana karşılaştırın.' },
    ],
  },
  {
    key: 'h-belge-onaylari',
    title: 'Belge onayları',
    path: '/panel/belge-onaylari',
    section: 'Personel',
    summary: 'Sözleşme, yönetmelik ve talimatları personele okutup onay toplama.',
    anyOf: ['DOC_ACK_MANAGE', 'DOC_ACK_VIEW'],
    steps: [
      { target: TITLE, title: 'Belge onayları', text: 'Sözleşme, yönetmelik ve talimatları personele okutun; kimin, hangi sürümü, ne zaman onayladığı kayıtta kalır.' },
      { target: PRIMARY, optional: true, title: 'Yeni belge', text: 'Belgeyi hazırlayın ve hedef kitlesini seçin. Personel telefonundan okuyup onaylar.' },
      { target: anchor('h-belge-onay-ozet'), optional: true, title: 'Özet', text: 'Yayındaki belgeler, bekleyen ve süresi geçen onaylar, yanıt bekleyen sorular.' },
      { target: anchor('h-belge-onay-suzgec'), title: 'Süzün', text: 'Yayında, taslak ya da arşivdeki belgeleri türüne göre süzün, başlıkta arayın.' },
      { target: TABLE, optional: true, title: 'Onay ilerlemesi', text: 'Her belgede onaylayanların oranı ve bekleyenler görünür. Satıra tıklayınca belgenin ayrıntısı açılır.' },
    ],
  },
];
