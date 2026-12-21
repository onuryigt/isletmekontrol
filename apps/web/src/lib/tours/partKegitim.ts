/**
 * Kapanış turu (k-egitim): eğitimler, oturumlar, ihtiyaçlar ve prim
 * paylaşımı sayfalarının elle yazılmış turları.
 */
import { BONUS_SHARE_PATH } from '../bonusShare';
import { TRAINING_PATH, TRAINING_READERS } from '../training';
import { NEEDS_PATH, SESSIONS_PATH } from '../trainingSessions';
import { anchor, PRIMARY, TABLE, TABS, TITLE, type TourDef } from './types';
import { tx } from '../../i18n';

export const PART_K_EGITIM_TOURS: TourDef[] = [
  {
    key: 'k-egitimler', path: TRAINING_PATH, title: tx('Eğitimler'), section: tx('Personel'),
    anyOf: TRAINING_READERS,
    summary: tx('Kurs hazırlayın, ekibe atayın; tamamlamayı, süresi geçenleri ve sertifikaları izleyin.'),
    steps: [
      { target: TITLE, title: tx('Eğitimler'), text: tx('Hijyen, kasa, servis gibi konularda kısa kurslar hazırlayın. Personel kursu telefonundaki Eğitimlerim ekranından alır.') },
      { target: PRIMARY, optional: true, title: tx('Yeni kurs'), text: tx('Kurs taslak olarak açılır. Metin, bağlantı ya da dosya dersleri ve isterseniz kısa bir sınav ekleyip hedef kitleyi seçerek yayınlarsınız.') },
      { target: TABS, title: tx('Bölümler'), text: tx('Kurslar listesi, şube kırılımlı tamamlama raporu (CSV ve PDF) ve sertifika numarasıyla doğrulama ayrı sekmelerde.') },
      { target: TABLE, optional: true, title: tx('Kurs satırı'), text: tx('Kaç kişinin tamamladığını, kaçının sürdüğünü ve kaçının süresinin geçtiğini görürsünüz. Satıra basınca kurs düzenleme ekranı açılır.') },
      { target: anchor('egitim-rapor-suzgec'), optional: true, title: tx('Rapor süzgeci'), text: tx('Raporu kursa ve şubeye göre daraltın; 30 gün içinde süresi dolacak sertifikalar da burada sayılır.') },
      { target: anchor('egitim-dogrula'), optional: true, title: tx('Sertifika doğrulama'), text: tx('Sertifikanın numarasını yazın; kişi, kurs, geçerlilik ve doğrulama kodu çıkar. Kod belgedekiyle aynı değilse belge değiştirilmiştir.') },
    ],
  },
  {
    key: 'k-prim-paylasimi', path: BONUS_SHARE_PATH, title: tx('Prim paylaşımı'), section: tx('Personel'),
    permission: 'BONUS_MANAGE',
    summary: tx('Bahşiş ya da takım primini ekibe saate, role ya da yüzdeye göre dağıtıp personel ödemelerine aktarın.'),
    steps: [
      { target: TITLE, title: tx('Prim paylaşımı'), text: tx('Bir havuzu (bahşiş, takım primi, kampanya ödülü) şubede çalışanlara kurala göre paylaştırırsınız.') },
      { target: PRIMARY, optional: true, title: tx('Yeni paylaşım'), text: tx('Dönemi, şubeyi ve havuz tutarını seçin. Havuzu bir prim planının dönem sonucundan da alabilirsiniz.') },
      { target: TABLE, optional: true, title: tx('Paylaşımlar'), text: tx('Taslaklar ve aktarılmış paylaşımlar burada. Satıra basınca kişi kişi paylar açılır: kişiyi paydan çıkarabilir, elle yüzde verebilir, rol katsayısını değiştirebilirsiniz.') },
      { target: anchor('prim-paylasimi-paylar'), optional: true, title: tx('Paylar'), text: tx('Çalışılan süre giriş-çıkış kayıtlarından (molalar düşülerek) ya da planlanan vardiyadan gelir. Aktar dediğinizde her pay personel ödemelerine hak ediş olarak yazılır; geri alınabilir.') },
    ],
  },
  {
    key: 'k-egitim-oturumlari', path: SESSIONS_PATH, title: tx('Eğitim oturumları'), section: tx('Personel'),
    anyOf: TRAINING_READERS,
    summary: tx('Yüz yüze eğitim planlayın: davet, katılım yanıtı, bekleme listesi, kodla yoklama ve sertifika.'),
    steps: [
      { target: TITLE, title: tx('Yüz yüze oturum'), text: tx('Kursa bağlı ya da bağımsız bir oturum açarsınız: tarih, yer, eğitmen ve kontenjan. Kursa bağlıysa katılan kişi kursu da tamamlamış sayılır.') },
      { target: anchor('egitim-oturum-ekle'), optional: true, title: tx('Yeni oturum'), text: tx('Davet edilecekleri seçin; kişilere bildirim gider ve telefonlarından katılıp katılmayacaklarını bildirirler. Kontenjan dolunca yanıt verenler bekleme listesine girer, yer açılınca sırayla alınır.') },
      { target: anchor('egitim-oturum-suzgec'), optional: true, title: tx('Süzgeç'), text: tx('Planlanan, biten ve iptal edilen oturumları ayırın.') },
      { target: TABLE, optional: true, title: tx('Oturumlar'), text: tx('Katılacak, bekleyen ve katılan sayıları burada. Satıra basınca davetliler, yoklama kodu ve değerlendirme açılır: panelden "Geldi" diyebilir ya da kodu ekrana yansıtıp kişilerin telefondan yoklamaya girmesini sağlayabilirsiniz. Oturumu bitirince yoklamadakiler sertifika alır ve kısa değerlendirme bırakabilir.') },
    ],
  },
  {
    key: 'k-egitim-ihtiyaclari', path: NEEDS_PATH, title: tx('Eğitim ihtiyaçları'), section: tx('Personel'),
    anyOf: TRAINING_READERS,
    summary: tx('Personelin ya da yöneticinin açtığı eğitim ihtiyaçlarını kursa ya da oturuma bağlayın, şube şube izleyin.'),
    steps: [
      { target: TITLE, title: tx('Eğitim ihtiyacı'), text: tx('Personel Eğitimlerim ekranından ihtiyaç bildirir; siz de buradan ya da bir denetim veya şikâyet kaydındaki "Eğitim ihtiyacı aç" düğmesiyle açarsınız.') },
      { target: anchor('egitim-ihtiyac-suzgec'), optional: true, title: tx('Süzgeç'), text: tx('Duruma ve şubeye göre daraltın.') },
      { target: anchor('egitim-ihtiyac-ozet'), optional: true, title: tx('Şube özeti'), text: tx('Her şubede kaç açık, planlanmış ve karşılanmış ihtiyaç olduğu, yüksek öncelikliler ve en çok istenen konular.') },
      { target: TABLE, optional: true, title: tx('İhtiyaçlar'), text: tx('Satıra basıp kursa ya da oturuma bağlayın; açık ihtiyaç planlanmış olur, bağlı oturum bitince karşılanır. Durum değişince ihtiyacı bildiren kişiye haber gider.') },
    ],
  },
];
