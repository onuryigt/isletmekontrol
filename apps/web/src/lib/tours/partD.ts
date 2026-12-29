/**
 * Kalan menü sayfalarının turları: durum akışı, gün sonu sayım, personelin
 * planlama ve ücret sayfaları, gider ve kasa ayarları, yardım ve destek.
 * Sayfalarda çapa yok; başlık, sekme, süzgeç ve liste gibi ortak öğeler
 * gösterilir, sayfada olmayan öğenin adımı atlanır.
 */
import { FRANCHISE_ONLY } from '../businessModel';
import { FINANCE_READERS } from '../finance';
import { PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]'; // i18n-ignore: CSS seçicisi (görünmez)
const RANGES = 'main [aria-label="Hazır aralıklar"]'; // i18n-ignore: CSS seçicisi (görünmez)

export const PART_D_TOURS: TourDef[] = [
  {
    key: 'd-durum-akisi', path: '/panel/akis', title: tx('Durum akışı'), section: tx('Anasayfa'),
    summary: tx('Hesapta kim, ne zaman, ne yaptı.'),
    steps: [
      { target: TITLE, title: tx('Durum akışı'), text: tx('Hesapta yapılan işlemler en yeniden eskiye sıralanır. Yalnızca yetkinizin yettiği kayıtlar görünür.') },
      { target: 'main [aria-label="Durum akışı"]', optional: true, title: tx('Kayıtlar'), text: tx('Her satırda işlemi yapan kişi, konu ve şube yazar. Türe göre süzün ya da yalnız kendi işlemlerinizi gösterin.') },
    ],
  },
  {
    key: 'd-gun-sonu-sayim', path: '/panel/sayim', title: tx('Gün sonu sayım'), section: tx('Raporlar'), permission: 'COUNT_MANAGE',
    summary: tx('Kör sayım sonuçları, farklar ve sayım şablonları.'),
    steps: [
      { target: TITLE, title: tx('Gün sonu sayım'), text: tx('Personel kör sayar: beklenen miktarı görmez. Beklenenle sayılan arasındaki farkı yalnızca bu ekranda görürsünüz.') },
      { target: TABS, optional: true, title: tx('Sayımlar ve şablonlar'), text: tx('Sayım şablonlarında hangi kalemlerin sayılacağını belirleyin; sayımlar sekmesinde sonuçları izleyin.') },
      { target: RANGES, optional: true, title: tx('Dönem'), text: tx('Hazır aralıklardan ya da başlangıç ve bitiş tarihinden dönemi seçin. "Yalnızca farklı olanlar" ile sorunlu sayımları süzün.') },
    ],
  },
  {
    key: 'd-vardiya-talepleri', path: '/panel/vardiya-talepleri', title: tx('Vardiya talepleri'), section: tx('Personel'), permission: 'SHIFT_MANAGE',
    summary: tx('Değişim, devir ve izin taleplerine karar.'),
    steps: [
      { target: TITLE, title: tx('Vardiya talepleri'), text: tx('Personelin vardiya değişim ve devir talepleri burada toplanır. Onay oranı ve ortalama karar süresi üstte görünür.') },
      { target: 'main [aria-label="Talep durumu"]', optional: true, title: tx('Duruma göre'), text: tx('Onayınızı bekleyenler, başka onayda olanlar ve sonuçlananlar arasında geçin.') },
      { target: 'main [aria-label="Talep türü"]', optional: true, title: tx('Türe göre'), text: tx('Talepleri türüne göre daraltın. Karar verdiğiniz talep kişiye bildirim olarak gider.') },
    ],
  },
  {
    key: 'd-acik-vardiyalar', path: '/panel/acik-vardiyalar', title: tx('Açık vardiyalar'), section: tx('Personel'), permission: 'SHIFT_MANAGE',
    summary: tx('Boş vardiyayı yayınlayın, başvuranlardan seçin.'),
    steps: [
      { target: TITLE, title: tx('Açık vardiyalar'), text: tx('Kimseye atanmamış vardiyaları ekibe açın. Doldurma oranı ve süresi üstte izlenir.') },
      { target: PRIMARY, optional: true, title: tx('Yayınlayın'), text: tx('Gün, saat ve şubeyi seçerek açık vardiya yayınlayın; uygun personel başvurur.') },
      { target: 'main [aria-label="Başvuranlar"]', optional: true, title: tx('Seçin'), text: tx('Başvuranlardan birini seçince vardiya o kişiye yazılır. Gerekirse ilanı yayından kaldırın.') },
    ],
  },
  {
    key: 'd-planlama-ayarlari', path: '/panel/planlama-ayarlari', title: tx('Planlama ayarları'), section: tx('Personel'), permission: 'SHIFT_MANAGE',
    summary: tx('İstasyonlar, hazır vardiyalar ve plan kuralları.'),
    steps: [
      { target: TITLE, title: tx('Planlama ayarları'), text: tx('Vardiya planında kullanılan tanımlar burada: istasyonlar, hazır vardiya saatleri ve kural ihlalinde ne olacağı.') },
      { target: 'main [aria-label="İstasyonlar"]', optional: true, title: tx('İstasyonlar'), text: tx('Kasa, mutfak, servis gibi istasyonları adı ve rengiyle tanımlayın; plan hücreleri bu renkle görünür.') },
      { target: 'main [aria-label="Hazır vardiyalar"]', optional: true, title: tx('Hazır vardiyalar'), text: tx('Sık kullanılan başlangıç ve bitiş saatlerini kaydedin; planda tek tıkla seçilir.') },
    ],
  },
  {
    key: 'd-mesai-kurallari', path: '/panel/mesai-kurallari', title: tx('Mola ve mesai kuralları'), section: tx('Personel'), permission: 'ATTENDANCE_MANAGE',
    summary: tx('Vardiya uzunluğuna göre mola hakkı ve giriş-çıkış onayları.'),
    steps: [
      { target: TITLE, title: tx('Mola ve mesai kuralları'), text: tx('Mola hakkı vardiyanın uzunluğuna göre belirlenir. Kişiye özel hak rolün, rolün hakkı da işletmenin önüne geçer.') },
      { target: 'main [aria-label="Mola hakkı kuralları"]', optional: true, title: tx('Mola hakkı'), text: tx('O günkü planlı vardiya hangi aralığa düşüyorsa o kuralın süresi ve mola adedi uygulanır. Alt sınır dahil, üst sınır hariçtir.') },
      { target: '[data-tour="d-calisma-bolumleri"]', optional: true, title: tx('Çalışma bölümleri'), text: tx('Bölüm eklerseniz personel girişten sonra bölümünü seçer; çalışma saatleri raporu bölümlere ayrılır.') },
    ],
  },
  {
    key: 'd-gec-kalanlar', path: '/panel/gec-kalanlar', title: tx('Bugün geç kalanlar'), section: tx('Personel'), permission: 'ATTENDANCE_MANAGE',
    summary: tx('Gelmeyen ve geç gelenleri anında görün.'),
    steps: [
      { target: TITLE, title: tx('Bugün geç kalanlar'), text: tx('Vardiyası başladığı halde giriş yapmayanlar, geç gelenler ve zamanında gelenler. Ekran dakikada bir kendiliğinden tazelenir.') },
      { target: TABLE, optional: true, title: tx('Ulaşın'), text: tx('Henüz gelmeyen kişiye satırdan ulaşın. Şube ve duruma göre süzebilir, başka bir günü seçebilirsiniz.') },
    ],
  },
  {
    key: 'd-personel-odemeleri', path: '/panel/personel-odemeleri', title: tx('Personel ödemeleri'), section: tx('Personel'), permission: 'PAYROLL_VIEW',
    summary: tx('Hak edişler, ödemeler ve kişi bakiyesi.'),
    steps: [
      { target: TITLE, title: tx('Personel ödemeleri'), text: tx('Maaş, prim, BES, fazla mesai ve yol gibi hak edişler ile yapılan ödemeler. Kalan tutar işletmenin kişiye borcudur.') },
      { target: 'main [aria-label="Görünüm"]', optional: true, title: tx('Görünüm|liste'), text: tx('Kişi bakiyeleri ile bütün kayıtlar arasında geçin.') },
      { target: 'main [aria-label="Kişi bakiyeleri"]', optional: true, title: tx('Bakiyeler'), text: tx('Her kişinin hak edişi, ödenen ve kalan tutarı. Ayrılanları da göstermek için kutuyu işaretleyin.') },
    ],
  },
  {
    key: 'd-tahmini-maas', path: '/panel/tahmini-maas', title: tx('Tahmini maaş'), section: tx('Personel'), permission: 'PAYROLL_VIEW',
    summary: tx('Ücret, puantaj ve fazla mesaiden aylık tahmin.'),
    steps: [
      { target: TITLE, title: tx('Tahmini maaş'), text: tx('Ücret kaydı, puantaj ve onaylı fazla mesaiden kişi bazında aylık tahmin üretilir.') },
      { target: FILTERS, optional: true, title: tx('Ay ve kişi'), text: tx('Önceki ve sonraki ay düğmeleriyle dönemi değiştirin, şube ya da kişiye göre süzün.') },
      { target: TABLE, optional: true, title: tx('Döküm'), text: tx('Satırı açınca gün gün döküm gelir; dökümü PDF olarak alabilirsiniz.') },
    ],
  },
  {
    key: 'd-hatirlatmalar', path: '/panel/hatirlatmalar', title: tx('Otomatik hatırlatmalar'), section: tx('Personel'), permission: 'BUSINESS_UPDATE',
    summary: tx('Vardiya, geç kalma, çıkış ve görev hatırlatmaları.'),
    steps: [
      { target: TITLE, title: tx('Otomatik hatırlatmalar'), text: tx('Hatırlatmalar kendiliğinden gider. Saatler işletmenin saatine göredir; telefon ve e-posta bildirimleri sessiz saatlere uyar.') },
      { title: tx('Hatırlatma türleri'), text: tx('Vardiya öncesi akşam hatırlatması, geç kalma, çıkışı unutma ve görev hatırlatmalarını ayrı ayrı açın ve saatlerini belirleyin.') },
    ],
  },
  {
    key: 'd-gider-kasa-ayarlari', path: '/panel/finans/ayarlar', title: tx('Gider ve kasa ayarları'), section: tx('Muhasebe'), anyOf: FINANCE_READERS,
    summary: tx('Gider ve kasa ekranlarının tanımları.'),
    steps: [
      { target: TITLE, title: tx('Gider ve kasa ayarları'), text: tx('Gider ve kasa kayıtlarında kullanılan tanımlar burada tutulur; değişiklikler yeni kayıtlarda geçerli olur.') },
      { target: TABS, optional: true, title: tx('Bölümler'), text: tx('Tanımlar sekmelere ayrılmıştır. Değiştirmek için yönetme yetkisi gerekir; yalnız görme yetkisinde ekran salt okunur açılır.') },
    ],
  },
  {
    key: 'd-modul-talepleri', path: '/panel/market/talepler', title: tx('Modül talepleri'), section: tx('Abonelik'), anyOf: ['ACCOUNT_MANAGE', 'POS_MANAGE'], models: FRANCHISE_ONLY,
    summary: tx('Şubelerin modül taleplerini onaylayın.'),
    steps: [
      { target: TITLE, title: tx('Modül talepleri'), text: tx('Şubelerin Market\'ten istediği modüller burada onaya düşer.') },
      { target: TABLE, optional: true, title: tx('Karar verin'), text: tx('Talebi onaylayınca modül o şubede açılır; reddederken gerekçe yazın.') },
    ],
  },
  {
    key: 'd-gizlilik', path: '/panel/gizlilik', title: tx('Verilerim ve gizlilik'), section: tx('Yönetim'),
    summary: tx('Verinizin kopyası, hesabı kapatma ve silme.'),
    steps: [
      { target: TITLE, title: tx('Verilerim ve gizlilik'), text: tx('Verilerinizin bir kopyasını alın, hesabınızı kapatın ya da silin.') },
      { target: 'main [aria-label="İşlem kayıtları"]', optional: true, title: tx('Talepleriniz'), text: tx('Dışa aktarma ve silme talepleriniz durumlarıyla burada listelenir; bekleyen talebi iptal edebilirsiniz.') },
    ],
  },
  {
    key: 'd-rehberler', path: '/panel/rehberler', title: tx('Rehberler'), section: tx('Başlangıç'),
    summary: tx('Bütün turlar, ilerlemeniz ve yarıda kalanlar.'),
    steps: [
      { target: TITLE, title: tx('Rehberler'), text: tx('Açabildiğiniz her sayfanın turu bölüm bölüm listelenir. Yarıda kalan turlar en üstte, kaldığınız adımla durur.') },
      { target: 'main table', optional: true, title: tx('Turlar|rehber'), text: tx('Her turun adım sayısı ve durumu yazar. Başlat, Devam et ya da Yeniden izle ile açın.') },
      { title: tx('Öneriler'), text: tx('Sayfalarda tur önerisini anahtarla kapatıp açabilir, ilerlemenizi sıfırlayabilirsiniz.') },
    ],
  },
  {
    key: 'd-yenilikler', path: '/panel/yenilikler', title: tx('Yenilikler'), section: tx('Başlangıç'),
    summary: tx('Eklenen özellikler ve API değişiklikleri.'),
    steps: [
      { target: TITLE, title: tx('Yenilikler'), text: tx('Panele eklenen özellikler en yeniden eskiye. Okunmamış notlar menüde sayıyla görünür.') },
      { target: 'main [aria-label="Tür"]', optional: true, title: tx('Süzün'), text: tx('Türe, modüle ve okunma durumuna göre daraltın. API yenilikleri yürürlük tarihleriyle ayrı listelenir.') },
    ],
  },
  {
    key: 'd-yardim', path: '/panel/yardim', title: tx('Yardım'), section: tx('Başlangıç'),
    summary: tx('Sık sorulanlar, turlar ve destek.'),
    steps: [
      { target: TITLE, title: tx('Yardım'), text: tx('Sık sorulanlar, ekran turları, yenilikler ve destek tek sayfada.') },
      { target: '[data-tour="help"]', title: tx('Her sayfadan'), text: tx('Üst çubuktaki yardım düğmesi bu sayfanın turunu açar ve destek talebine bulunduğunuz sayfayı ekler.') },
    ],
  },
  {
    key: 'd-indirme', path: '/panel/indirme', title: tx('İndirme merkezi'), section: tx('Başlangıç'),
    summary: tx('Kasa, telefon ve personel uygulamaları.'),
    steps: [
      { target: TITLE, title: tx('İndirme merkezi'), text: tx('Kasa, telefon ve personel uygulamalarınızın güncel sürümleri burada.') },
      { target: 'main [aria-label="Kurulum adımları"]', optional: true, title: tx('Kurulum'), text: tx('Her uygulamanın kurulum adımları kartında yazar. İndirdiğiniz dosyanın SHA-256 özetini karttakiyle karşılaştırın.') },
    ],
  },
];
