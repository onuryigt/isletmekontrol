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

describe('hazır soruların eşleşmesi: satış ve ürünler', () => {
  it('gün gün satış ve dönemin en çok satanı', () => {
    all('daily_sales', ['Son 7 gün gün gün satış', 'Bu ay gün gün ciro', 'Günlük satış trendi', 'Geçen haftanın günlük ciro dağılımı', 'Son 30 günün günlere göre satışı', 'Kadıköy son 7 gün gün gün satış'], NAMES);
    all('top_products', ['geçen hafta en çok satan', 'Geçen ay en çok satan ürünler', 'Ocak ayında en çok satan ürünler', 'Dün en çok ne satıldı?', 'Son 30 günde en çok satan 5 ürün', 'Kadıköy bu ay en çok satan'], NAMES);
  });

  it('bugün ve dönemsiz soru günün aracında, kişi, saat ve şube soruları kendi yerinde kalır', () => {
    for (const q of ['Bugün en çok ne sattık?', 'En çok satan ürün hangisi?', 'günün en çok satanı']) expect([q, matchTool(q, NAMES)]).toEqual([q, 'top_products_today']);
    not('top_products', ['Geçen hafta en çok satan garson', 'Geçen hafta en çok satan şube', 'Geçen hafta en çok kahve satan personel', 'geçen ay en çok satan kategori', 'geçen yıl en çok satan ürün', 'en çok satan ay hangisi', 'Kadıköy hariç geçen hafta en çok satan', 'geçen hafta en çok ne kadar sattık']);
    not('daily_sales', ['gün gün iptaller', 'bu ay günlük iptaller', 'günlük ciro', 'gün gün garson satışları', 'şube şube gün gün satış', 'geçen yıl gün gün satış']);
    for (const q of ['günlük ciro', 'günlük satışlar']) expect([q, matchTool(q)]).toEqual([q, 'revenue_today']);
  });

  it('"gün gün" dönem değildir', () => {
    const of = (q: string) => reportPeriodOf('daily_sales', normalizeTr(q));
    expect(of('Son 7 gün gün gün satış')).toEqual({ kind: 'days', n: 7 });
    expect(of('gün gün satış')).toEqual({ kind: 'days', n: 7 });
    expect(of('bu ay günlük satış trendi')).toEqual({ kind: 'month' });
  });
});

describe('hazır soruların eşleşmesi: gelir ve gider', () => {
  it('dönemin indirimleri ve kasadan çıkan para', () => {
    all('discounts', ['Geçen hafta ne kadar indirim yaptık', 'Bu ayki indirimler', 'İndirimlerin nedenlerine göre dağılımı', 'Kasım ayında indirim toplamı', 'Kadıköy geçen ay indirimler'], NAMES);
    all('cash_out', ['Bugün kasadan çıkan para', 'Geçen hafta kasadan ne kadar para çıktı', 'Dün kasadan para çıkışı', 'Bu ay kasadan ödenen giderler'], NAMES);
  });

  it('bugünün indirimi ödeme aracında, nasıl yapılır ve hedef soruları dışarıda kalır', () => {
    expect(matchTool('bugün indirim ne kadar')).toBe('payments_today');
    not('discounts', ['İndirim nasıl yapılır', 'indirim nasıl tanımlanır', 'neden indirim yapıldı', 'indirim yapsam ne olur', 'öğrenciye indirim ne kadar', 'garsonların indirimleri', 'indirim hariç ciro']);
    not('cash_out', ['Kasa nasıl kapatılır', 'Kasada ne kadar para var', 'kasa farkı ne kadar', 'kasadan para nasıl çıkarılır', 'bankadan çıkan para']);
  });
});
