/**
 * Kapanış turu (k-egitim): eğitimler, oturumlar, ihtiyaçlar ve prim
 * paylaşımı sayfalarının elle yazılmış turları.
 */
import { BONUS_SHARE_PATH } from '../bonusShare';
import { TRAINING_PATH, TRAINING_READERS } from '../training';
import { NEEDS_PATH, SESSIONS_PATH } from '../trainingSessions';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';

export const PART_K_EGITIM_TOURS: TourDef[] = [
  {
    key: 'k-egitimler', path: TRAINING_PATH, title: 'Eğitimler', section: 'Personel',
    anyOf: TRAINING_READERS,
    summary: 'Kurs hazırlayın, ekibe atayın; tamamlamayı, süresi geçenleri ve sertifikaları izleyin.',
    steps: [
      { target: TITLE, title: 'Eğitimler', text: 'Hijyen, kasa, servis gibi konularda kısa kurslar hazırlayın. Personel kursu telefonundaki Eğitimlerim ekranından alır.' },
      { target: PRIMARY, optional: true, title: 'Yeni kurs', text: 'Kurs taslak olarak açılır. Metin, bağlantı ya da dosya dersleri ve isterseniz kısa bir sınav ekleyip hedef kitleyi seçerek yayınlarsınız.' },
      { target: TABS, title: 'Bölümler', text: 'Kurslar listesi, şube kırılımlı tamamlama raporu (CSV ve PDF) ve sertifika numarasıyla doğrulama ayrı sekmelerde.' },
      { target: TABLE, optional: true, title: 'Kurs satırı', text: 'Kaç kişinin tamamladığını, kaçının sürdüğünü ve kaçının süresinin geçtiğini görürsünüz. Satıra basınca kurs düzenleme ekranı açılır.' },
      { target: anchor('egitim-rapor-suzgec'), optional: true, title: 'Rapor süzgeci', text: 'Raporu kursa ve şubeye göre daraltın; 30 gün içinde süresi dolacak sertifikalar da burada sayılır.' },
      { target: anchor('egitim-dogrula'), optional: true, title: 'Sertifika doğrulama', text: 'Sertifikanın numarasını yazın; kişi, kurs, geçerlilik ve doğrulama kodu çıkar. Kod belgedekiyle aynı değilse belge değiştirilmiştir.' },
    ],
  },
  {
    key: 'k-prim-paylasimi', path: BONUS_SHARE_PATH, title: 'Prim paylaşımı', section: 'Personel',
    permission: 'BONUS_MANAGE',
    summary: 'Bahşiş ya da takım primini ekibe saate, role ya da yüzdeye göre dağıtıp personel ödemelerine aktarın.',
    steps: [
      { target: TITLE, title: 'Prim paylaşımı', text: 'Bir havuzu (bahşiş, takım primi, kampanya ödülü) şubede çalışanlara kurala göre paylaştırırsınız.' },
      { target: PRIMARY, optional: true, title: 'Yeni paylaşım', text: 'Dönemi, şubeyi ve havuz tutarını seçin. Havuzu bir prim planının dönem sonucundan da alabilirsiniz.' },
      { target: TABLE, optional: true, title: 'Paylaşımlar', text: 'Taslaklar ve aktarılmış paylaşımlar burada. Satıra basınca kişi kişi paylar açılır: kişiyi paydan çıkarabilir, elle yüzde verebilir, rol katsayısını değiştirebilirsiniz.' },
      { target: anchor('prim-paylasimi-paylar'), optional: true, title: 'Paylar', text: 'Çalışılan süre giriş-çıkış kayıtlarından (molalar düşülerek) ya da planlanan vardiyadan gelir. Aktar dediğinizde her pay personel ödemelerine hak ediş olarak yazılır; geri alınabilir.' },
    ],
  },
  {
    key: 'k-egitim-oturumlari', path: SESSIONS_PATH, title: 'Eğitim oturumları', section: 'Personel',
    anyOf: TRAINING_READERS,
    summary: 'Yüz yüze eğitim planlayın: davet, katılım yanıtı, bekleme listesi, kodla yoklama ve sertifika.',
    steps: [
      { target: TITLE, title: 'Yüz yüze oturum', text: 'Kursa bağlı ya da bağımsız bir oturum açarsınız: tarih, yer, eğitmen ve kontenjan. Kursa bağlıysa katılan kişi kursu da tamamlamış sayılır.' },
      { target: anchor('egitim-oturum-ekle'), optional: true, title: 'Yeni oturum', text: 'Davet edilecekleri seçin; kişilere bildirim gider ve telefonlarından katılıp katılmayacaklarını bildirirler. Kontenjan dolunca yanıt verenler bekleme listesine girer, yer açılınca sırayla alınır.' },
      { target: anchor('egitim-oturum-suzgec'), optional: true, title: 'Süzgeç', text: 'Planlanan, biten ve iptal edilen oturumları ayırın.' },
      { target: TABLE, optional: true, title: 'Oturumlar', text: 'Katılacak, bekleyen ve katılan sayıları burada. Satıra basınca davetliler, yoklama kodu ve değerlendirme açılır: panelden "Geldi" diyebilir ya da kodu ekrana yansıtıp kişilerin telefondan yoklamaya girmesini sağlayabilirsiniz. Oturumu bitirince yoklamadakiler sertifika alır ve kısa değerlendirme bırakabilir.' },
    ],
  },
  {
    key: 'k-egitim-ihtiyaclari', path: NEEDS_PATH, title: 'Eğitim ihtiyaçları', section: 'Personel',
    anyOf: TRAINING_READERS,
    summary: 'Personelin ya da yöneticinin açtığı eğitim ihtiyaçlarını kursa ya da oturuma bağlayın, şube şube izleyin.',
    steps: [
      { target: TITLE, title: 'Eğitim ihtiyacı', text: 'Personel Eğitimlerim ekranından ihtiyaç bildirir; siz de buradan ya da bir denetim veya şikâyet kaydındaki "Eğitim ihtiyacı aç" düğmesiyle açarsınız.' },
      { target: anchor('egitim-ihtiyac-suzgec'), optional: true, title: 'Süzgeç', text: 'Duruma ve şubeye göre daraltın.' },
      { target: anchor('egitim-ihtiyac-ozet'), optional: true, title: 'Şube özeti', text: 'Her şubede kaç açık, planlanmış ve karşılanmış ihtiyaç olduğu, yüksek öncelikliler ve en çok istenen konular.' },
      { target: TABLE, optional: true, title: 'İhtiyaçlar', text: 'Satıra basıp kursa ya da oturuma bağlayın; açık ihtiyaç planlanmış olur, bağlı oturum bitince karşılanır. Durum değişince ihtiyacı bildiren kişiye haber gider.' },
    ],
  },
];
