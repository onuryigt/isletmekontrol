import { matchTool, normalizeTr, toolMeta } from './catalog';
import { reportPeriodOf } from './report-questions';

const NAMES = ['Merkez', 'Kadıköy', 'Moda', 'Lezzet Dünyası'];
const all = (key: string, questions: string[], names: string[] = []) => {
  for (const q of [toolMeta(key)!.question, ...questions]) expect([q, matchTool(q, names)]).toEqual([q, key]);
};
const not = (key: string, questions: string[]) => {
  for (const q of questions) expect([q, matchTool(q, NAMES)]).not.toEqual([q, key]);
};

describe('hazır soruların eşleşmesi: şubeler', () => {
  it('dört şube sorusu ve gündelik yazımları kendi aracına gider', () => {
    all('branch_top_products', ['Şubelere göre en çok satan ürünler', 'Her şubede en çok ne satılıyor?', 'Geçen hafta şubelerin en çok satan ürünü', 'şube şube en çok satan ürünler', 'Kadıköy şubesinde en çok satan ürünler şubelere göre', 'Tüm şubelerin en çok satan ürünleri'], NAMES);
    all('branch_basket', ['Şubelerin ortalama hesabı', 'Geçen ay şubelerin ortalama sepeti ne kadar?', 'Şubelerin ortalama hesabı geçen aya göre arttı mı?', 'Kadıköy şubesinin ortalama hesabı'], NAMES);
    all('branch_no_sales', ['Dün satış yapmayan şube var mı?', 'Bugün hiç satış yapmayan şubeler', 'Geçen hafta satışı olmayan şubeler', 'Bugün ciro girmeyen şubeler hangileri']);
    all('branch_list', ['Şube listesi', 'Şubelerimi listele', 'Kaç şubem var?', 'Hangi şubelerim var?']);
  });

  it('başka bir şey soran şube cümlesi bu araçlara düşmez', () => {
    not('branch_top_products', ['En çok satan şube hangisi?', 'Hangi şube daha çok ürün sattı?', 'Kadıköy hariç şubelerin en çok satan ürünleri', 'Şubelerin en çok satan garsonu']);
    not('branch_basket', ['Şubelerin ortalama puanı', 'Bugün şubelerin ortalama hesabı', 'Şubelerin ortalama personel maliyeti']);
    not('branch_no_sales', ['Şubede satış yapmayan garson var mı', 'Şubelerin satışı']);
    not('branch_list', ['Şube cirolarını listele', 'Şubelerin gider listesi', 'Şube adresleri listesi', 'Kaç şubemiz var geçen aya göre', 'Şube nasıl eklenir']);
  });

  it('dönem sorudan okunur; süren gün önceki günle karşılaştırılmaz', () => {
    const of = (key: string, q: string) => reportPeriodOf(key, normalizeTr(q));
    expect(of('branch_top_products', 'geçen hafta şubelerin en çok satan ürünleri')).toEqual({ kind: 'lastWeek' });
    expect(of('branch_no_sales', 'şubeler')).toEqual({ kind: 'today' });
    expect(of('branch_basket', 'bugün şubelerin ortalama hesabı')).toBeNull();
  });
});
