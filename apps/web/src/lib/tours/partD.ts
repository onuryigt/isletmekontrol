/**
 * Kalan menü sayfalarının turları: durum akışı, gün sonu sayım, personelin
 * planlama ve ücret sayfaları, gider ve kasa ayarları, yardım ve destek.
 * Sayfalarda çapa yok; başlık, sekme, süzgeç ve liste gibi ortak öğeler
 * gösterilir, sayfada olmayan öğenin adımı atlanır.
 */
import { FRANCHISE_ONLY } from '../businessModel';
import { FINANCE_READERS } from '../finance';
import { PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

const FILTERS = 'main [role="group"][aria-label="Süzgeçler"]';
const RANGES = 'main [aria-label="Hazır aralıklar"]';

export const PART_D_TOURS: TourDef[] = [
  {
    key: 'd-durum-akisi', path: '/panel/akis', title: 'Durum akışı', section: 'Anasayfa',
    summary: 'Hesapta kim, ne zaman, ne yaptı.',
    steps: [
      { target: TITLE, title: 'Durum akışı', text: 'Hesapta yapılan işlemler en yeniden eskiye sıralanır. Yalnızca yetkinizin yettiği kayıtlar görünür.' },
      { target: 'main [aria-label="Durum akışı"]', optional: true, title: 'Kayıtlar', text: 'Her satırda işlemi yapan kişi, konu ve şube yazar. Türe göre süzün ya da yalnız kendi işlemlerinizi gösterin.' },
    ],
  },
  {
    key: 'd-gun-sonu-sayim', path: '/panel/sayim', title: 'Gün sonu sayım', section: 'Raporlar', permission: 'COUNT_MANAGE',
    summary: 'Kör sayım sonuçları, farklar ve sayım şablonları.',
    steps: [
      { target: TITLE, title: 'Gün sonu sayım', text: 'Personel kör sayar: beklenen miktarı görmez. Beklenenle sayılan arasındaki farkı yalnızca bu ekranda görürsünüz.' },
      { target: TABS, optional: true, title: 'Sayımlar ve şablonlar', text: 'Sayım şablonlarında hangi kalemlerin sayılacağını belirleyin; sayımlar sekmesinde sonuçları izleyin.' },
      { target: RANGES, optional: true, title: 'Dönem', text: 'Hazır aralıklardan ya da başlangıç ve bitiş tarihinden dönemi seçin. "Yalnızca farklı olanlar" ile sorunlu sayımları süzün.' },
    ],
  },
  {
    key: 'd-vardiya-talepleri', path: '/panel/vardiya-talepleri', title: 'Vardiya talepleri', section: 'Personel', permission: 'SHIFT_MANAGE',
    summary: 'Değişim, devir ve izin taleplerine karar.',
    steps: [
      { target: TITLE, title: 'Vardiya talepleri', text: 'Personelin vardiya değişim ve devir talepleri burada toplanır. Onay oranı ve ortalama karar süresi üstte görünür.' },
      { target: 'main [aria-label="Talep durumu"]', optional: true, title: 'Duruma göre', text: 'Onayınızı bekleyenler, başka onayda olanlar ve sonuçlananlar arasında geçin.' },
      { target: 'main [aria-label="Talep türü"]', optional: true, title: 'Türe göre', text: 'Talepleri türüne göre daraltın. Karar verdiğiniz talep kişiye bildirim olarak gider.' },
    ],
  },
  {
    key: 'd-acik-vardiyalar', path: '/panel/acik-vardiyalar', title: 'Açık vardiyalar', section: 'Personel', permission: 'SHIFT_MANAGE',
    summary: 'Boş vardiyayı yayınlayın, başvuranlardan seçin.',
    steps: [
      { target: TITLE, title: 'Açık vardiyalar', text: 'Kimseye atanmamış vardiyaları ekibe açın. Doldurma oranı ve süresi üstte izlenir.' },
      { target: PRIMARY, optional: true, title: 'Yayınlayın', text: 'Gün, saat ve şubeyi seçerek açık vardiya yayınlayın; uygun personel başvurur.' },
      { target: 'main [aria-label="Başvuranlar"]', optional: true, title: 'Seçin', text: 'Başvuranlardan birini seçince vardiya o kişiye yazılır. Gerekirse ilanı yayından kaldırın.' },
    ],
  },
  {
    key: 'd-planlama-ayarlari', path: '/panel/planlama-ayarlari', title: 'Planlama ayarları', section: 'Personel', permission: 'SHIFT_MANAGE',
    summary: 'İstasyonlar, hazır vardiyalar ve plan kuralları.',
    steps: [
      { target: TITLE, title: 'Planlama ayarları', text: 'Vardiya planında kullanılan tanımlar burada: istasyonlar, hazır vardiya saatleri ve kural ihlalinde ne olacağı.' },
      { target: 'main [aria-label="İstasyonlar"]', optional: true, title: 'İstasyonlar', text: 'Kasa, mutfak, servis gibi istasyonları adı ve rengiyle tanımlayın; plan hücreleri bu renkle görünür.' },
      { target: 'main [aria-label="Hazır vardiyalar"]', optional: true, title: 'Hazır vardiyalar', text: 'Sık kullanılan başlangıç ve bitiş saatlerini kaydedin; planda tek tıkla seçilir.' },
    ],
  },
  {
    key: 'd-mesai-kurallari', path: '/panel/mesai-kurallari', title: 'Mola ve mesai kuralları', section: 'Personel', permission: 'ATTENDANCE_MANAGE',
    summary: 'Vardiya uzunluğuna göre mola hakkı ve giriş-çıkış onayları.',
    steps: [
      { target: TITLE, title: 'Mola ve mesai kuralları', text: 'Mola hakkı vardiyanın uzunluğuna göre belirlenir. Kişiye özel hak rolün, rolün hakkı da işletmenin önüne geçer.' },
      { target: 'main [aria-label="Mola hakkı kuralları"]', optional: true, title: 'Mola hakkı', text: 'O günkü planlı vardiya hangi aralığa düşüyorsa o kuralın süresi ve mola adedi uygulanır. Alt sınır dahil, üst sınır hariçtir.' },
    ],
  },
  {
    key: 'd-gec-kalanlar', path: '/panel/gec-kalanlar', title: 'Bugün geç kalanlar', section: 'Personel', permission: 'ATTENDANCE_MANAGE',
    summary: 'Gelmeyen ve geç gelenleri anında görün.',
    steps: [
      { target: TITLE, title: 'Bugün geç kalanlar', text: 'Vardiyası başladığı halde giriş yapmayanlar, geç gelenler ve zamanında gelenler. Ekran dakikada bir kendiliğinden tazelenir.' },
      { target: TABLE, optional: true, title: 'Ulaşın', text: 'Henüz gelmeyen kişiye satırdan ulaşın. Şube ve duruma göre süzebilir, başka bir günü seçebilirsiniz.' },
    ],
  },
  {
    key: 'd-personel-odemeleri', path: '/panel/personel-odemeleri', title: 'Personel ödemeleri', section: 'Personel', permission: 'PAYROLL_VIEW',
    summary: 'Hak edişler, ödemeler ve kişi bakiyesi.',
    steps: [
      { target: TITLE, title: 'Personel ödemeleri', text: 'Maaş, prim, BES, fazla mesai ve yol gibi hak edişler ile yapılan ödemeler. Kalan tutar işletmenin kişiye borcudur.' },
      { target: 'main [aria-label="Görünüm"]', optional: true, title: 'Görünüm', text: 'Kişi bakiyeleri ile bütün kayıtlar arasında geçin.' },
      { target: 'main [aria-label="Kişi bakiyeleri"]', optional: true, title: 'Bakiyeler', text: 'Her kişinin hak edişi, ödenen ve kalan tutarı. Ayrılanları da göstermek için kutuyu işaretleyin.' },
    ],
  },
  {
    key: 'd-tahmini-maas', path: '/panel/tahmini-maas', title: 'Tahmini maaş', section: 'Personel', permission: 'PAYROLL_VIEW',
    summary: 'Ücret, puantaj ve fazla mesaiden aylık tahmin.',
    steps: [
      { target: TITLE, title: 'Tahmini maaş', text: 'Ücret kaydı, puantaj ve onaylı fazla mesaiden kişi bazında aylık tahmin üretilir.' },
      { target: FILTERS, optional: true, title: 'Ay ve kişi', text: 'Önceki ve sonraki ay düğmeleriyle dönemi değiştirin, şube ya da kişiye göre süzün.' },
      { target: TABLE, optional: true, title: 'Döküm', text: 'Satırı açınca gün gün döküm gelir; dökümü PDF olarak alabilirsiniz.' },
    ],
  },
  {
    key: 'd-hatirlatmalar', path: '/panel/hatirlatmalar', title: 'Otomatik hatırlatmalar', section: 'Personel', permission: 'BUSINESS_UPDATE',
    summary: 'Vardiya, geç kalma, çıkış ve görev hatırlatmaları.',
    steps: [
      { target: TITLE, title: 'Otomatik hatırlatmalar', text: 'Hatırlatmalar kendiliğinden gider. Saatler işletmenin saatine göredir; telefon ve e-posta bildirimleri sessiz saatlere uyar.' },
      { title: 'Hatırlatma türleri', text: 'Vardiya öncesi akşam hatırlatması, geç kalma, çıkışı unutma ve görev hatırlatmalarını ayrı ayrı açın ve saatlerini belirleyin.' },
    ],
  },
  {
    key: 'd-gider-kasa-ayarlari', path: '/panel/finans/ayarlar', title: 'Gider ve kasa ayarları', section: 'Muhasebe', anyOf: FINANCE_READERS,
    summary: 'Gider ve kasa ekranlarının tanımları.',
    steps: [
      { target: TITLE, title: 'Gider ve kasa ayarları', text: 'Gider ve kasa kayıtlarında kullanılan tanımlar burada tutulur; değişiklikler yeni kayıtlarda geçerli olur.' },
      { target: TABS, optional: true, title: 'Bölümler', text: 'Tanımlar sekmelere ayrılmıştır. Değiştirmek için yönetme yetkisi gerekir; yalnız görme yetkisinde ekran salt okunur açılır.' },
    ],
  },
  {
    key: 'd-modul-talepleri', path: '/panel/market/talepler', title: 'Modül talepleri', section: 'Abonelik', anyOf: ['ACCOUNT_MANAGE', 'POS_MANAGE'], models: FRANCHISE_ONLY,
    summary: 'Şubelerin modül taleplerini onaylayın.',
    steps: [
      { target: TITLE, title: 'Modül talepleri', text: 'Şubelerin Market\'ten istediği modüller burada onaya düşer.' },
      { target: TABLE, optional: true, title: 'Karar verin', text: 'Talebi onaylayınca modül o şubede açılır; reddederken gerekçe yazın.' },
    ],
  },
  {
    key: 'd-gizlilik', path: '/panel/gizlilik', title: 'Verilerim ve gizlilik', section: 'Yönetim',
    summary: 'Verinizin kopyası, hesabı kapatma ve silme.',
    steps: [
      { target: TITLE, title: 'Verilerim ve gizlilik', text: 'Verilerinizin bir kopyasını alın, hesabınızı kapatın ya da silin.' },
      { target: 'main [aria-label="İşlem kayıtları"]', optional: true, title: 'Talepleriniz', text: 'Dışa aktarma ve silme talepleriniz durumlarıyla burada listelenir; bekleyen talebi iptal edebilirsiniz.' },
    ],
  },
  {
    key: 'd-rehberler', path: '/panel/rehberler', title: 'Rehberler', section: 'Başlangıç',
    summary: 'Bütün turlar, ilerlemeniz ve yarıda kalanlar.',
    steps: [
      { target: TITLE, title: 'Rehberler', text: 'Açabildiğiniz her sayfanın turu bölüm bölüm listelenir. Yarıda kalan turlar en üstte, kaldığınız adımla durur.' },
      { target: 'main table', optional: true, title: 'Turlar', text: 'Her turun adım sayısı ve durumu yazar. Başlat, Devam et ya da Yeniden izle ile açın.' },
      { title: 'Öneriler', text: 'Sayfalarda tur önerisini anahtarla kapatıp açabilir, ilerlemenizi sıfırlayabilirsiniz.' },
    ],
  },
  {
    key: 'd-yenilikler', path: '/panel/yenilikler', title: 'Yenilikler', section: 'Başlangıç',
    summary: 'Eklenen özellikler ve API değişiklikleri.',
    steps: [
      { target: TITLE, title: 'Yenilikler', text: 'Panele eklenen özellikler en yeniden eskiye. Okunmamış notlar menüde sayıyla görünür.' },
      { target: 'main [aria-label="Tür"]', optional: true, title: 'Süzün', text: 'Türe, modüle ve okunma durumuna göre daraltın. API yenilikleri yürürlük tarihleriyle ayrı listelenir.' },
    ],
  },
  {
    key: 'd-yardim', path: '/panel/yardim', title: 'Yardım', section: 'Başlangıç',
    summary: 'Sık sorulanlar, turlar ve destek.',
    steps: [
      { target: TITLE, title: 'Yardım', text: 'Sık sorulanlar, ekran turları, yenilikler ve destek tek sayfada.' },
      { target: '[data-tour="help"]', title: 'Her sayfadan', text: 'Üst çubuktaki yardım düğmesi bu sayfanın turunu açar ve destek talebine bulunduğunuz sayfayı ekler.' },
    ],
  },
  {
    key: 'd-indirme', path: '/panel/indirme', title: 'İndirme merkezi', section: 'Başlangıç',
    summary: 'Kasa, telefon ve personel uygulamaları.',
    steps: [
      { target: TITLE, title: 'İndirme merkezi', text: 'Kasa, telefon ve personel uygulamalarınızın güncel sürümleri burada.' },
      { target: 'main [aria-label="Kurulum adımları"]', optional: true, title: 'Kurulum', text: 'Her uygulamanın kurulum adımları kartında yazar. İndirdiğiniz dosyanın SHA-256 özetini karttakiyle karşılaştırın.' },
    ],
  },
];
