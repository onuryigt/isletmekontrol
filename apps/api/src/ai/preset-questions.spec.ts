import { matchTool, normalizeTr, toolMeta } from './catalog';
import { peopleNamed } from './preset-answers';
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

describe('hazır soruların eşleşmesi: personel', () => {
  it('kişinin sattığı ürünler ve çalıştığı saat', () => {
    all('staff_products', ['Ali hangi ürünleri sattı', "Ayşe Demir'in sattığı ürünler", 'Geçen hafta Ali ne sattı?', 'Garson Ali bu ay ne sattı', 'Kim hangi ürünü sattı', 'Kadıköy Ali hangi ürünleri sattı'], NAMES);
    all('staff_hours', ['Geçen ay kim kaç saat çalıştı', 'Personelin çalışma saatleri', 'Ali bu hafta kaç saat çalıştı?', 'Dün kim ne kadar çalıştı'], NAMES);
  });

  it('kişi sormayan cümle ve komşu sorular kişi raporuna düşmez', () => {
    not('staff_products', ['Kadıköy bu ay ne sattı', 'ne sattık', 'hangi ürünler satıldı', 'Bugün en çok satan ürün', 'zararına satılan ürünler', 'Bostancı dün ne kadar sattı', 'lahmacundan ne kadar sattık', 'Kasım hangi ürünleri sattı', 'geçen aya göre hangi ürünler sattı', '3 numaralı garson ne sattı']);
    not('staff_hours', ['Bu hafta kaç saat çalışma planlandı?', 'Fazla mesai saatleri', 'şu an kim çalışıyor', 'Şube saat kaça kadar çalışıyor', 'çalışma saatlerini nasıl değiştiririm']);
  });

  it('kişi adı eki ve hitabıyla bulunur; iki kişiye uyan ad seçilmez', () => {
    const people = ['Ali Yılmaz', 'Ayşe Demir', 'Ayşe Kara', 'Alina Su', 'İnci'];
    expect(peopleNamed(['ali'], people)).toEqual(['Ali Yılmaz']);
    expect(peopleNamed(['alinin'], people)).toEqual(['Ali Yılmaz']);
    expect(peopleNamed(['ali', 'nin'], people)).toEqual(['Ali Yılmaz']);
    expect(peopleNamed(['ali', 'bey'], people)).toEqual(['Ali Yılmaz']);
    expect(peopleNamed(['ayse'], people)).toEqual(['Ayşe Demir', 'Ayşe Kara']);
    expect(peopleNamed(['ayse', 'kara'], people)).toEqual(['Ayşe Kara']);
    expect(peopleNamed(['in'], people)).toEqual([]);
    expect(peopleNamed(['veli'], people)).toEqual([]);
  });
});

describe('hazır soruların eşleşmesi: operasyon', () => {
  it('haftalık sapma sorusu yedi günü sorar; başka dönemle yanıtlanmaz', () => {
    all('weekly_deviations', ['Haftalık sapmalar', 'Geçen haftanın sapmaları', 'Son 7 günde olağan dışı satış var mı', 'Kadıköy bu hafta dikkat çeken sapmalar'], NAMES);
    not('weekly_deviations', ['Bugünkü sapmalar', 'Bu ay sapma var mı', 'Bütçe sapması ne kadar', 'Stok sapması', 'Personelin sapmaları', 'sapma nasıl hesaplanır']);
  });
});

describe('hazır soruların eşleşmesi: veri alanları', () => {
  it('seçenek, paket servis, masa ve müşteri soruları', () => {
    all('option_sales', ['En çok seçilen seçenekler', 'Geçen hafta hangi porsiyonlar satıldı', 'Son 3 ay ürün seçenekleri satışı'], NAMES);
    all('delivery_sales', ['Paket servis cirosu', 'Dün paket satışları', 'Geçen hafta paket siparişler', 'Kadıköy bu ay paket servis'], NAMES);
    all('table_history', ['Masa geçmişi', 'Dün masaların adisyonları', 'Geçen hafta ortalama oturma süresi masalarda'], NAMES);
    all('customer_transactions', ['Müşteri işlemleri', 'Bu hafta sadakat hareketleri', 'Dün müşterilerin kullandığı sadakat puanları'], NAMES);
  });

  it('komşu sorular bu araçlara düşmez', () => {
    not('delivery_sales', ['Paket siparişi nasıl alınır', 'Bekleyen paket siparişler', 'paket ücreti ne kadar', 'Paketleme malzemesi stoku', 'paket servis hariç ciro', 'paket iptalleri']);
    not('table_history', ['Açık masalar', 'Masa nasıl taşınır', '5 numaralı masanın geçmişi', 'boş masa var mı']);
    not('customer_transactions', ['Müşteri cari hareketleri', 'müşteri borçları', 'Ahmet Yılmaz müşteri işlemleri', 'müşteri nasıl eklenir']);
    not('option_sales', ['Seçenek nasıl eklenir', 'seçenek fiyatları', 'porsiyon maliyeti']);
  });
});

describe('hazır soruların eşleşmesi: menü önerisi', () => {
  it('az satan ve düşük marjlı ürün soruları', () => {
    all('menu_suggestions', ['Menü önerileri', 'Marjı düşük ürünler', 'Geçen ay düşük satışlı ürünler', 'En az satan ürünler', 'Son 3 ayda en az satılan ürünler', 'Kadıköy menü önerisi'], NAMES);
  });

  it('şube, personel, menü düzenleme ve ekran soruları öneri sayılmaz', () => {
    not('menu_suggestions', ['En az satan şube', 'En az satan garson', 'Menüye ürün nasıl eklenir', 'Menüden ürün nasıl çıkarılır', 'QR menü', 'En çok satan ürün', 'stokta azalan ürünler']);
  });
});

describe('hazır soruların eşleşmesi: uygulama, kadro ve satın alma', () => {
  it('mobil uygulamanın kullanıcısı, ödemesi ve ürünleri', () => {
    all('app_usage', ['Bu ay mobil uygulamayı kaç kişi kullandı?', 'Uygulama kullanıcıları', 'Geçen hafta uygulamayı kaç müşteri kullandı', 'Bu ay uygulamayı kaç kişi kurdu'], NAMES);
    all('app_payments', ['Bu ay mobil uygulamadan ne kadar ödeme alındı?', 'Uygulama ödemeleri', 'Dün uygulamadan yapılan ödemeler', 'Bugün uygulama ödemeleri'], NAMES);
    all('app_products', ['Bu ay mobil uygulamada en çok hangi ürünler satıldı?', 'Uygulamadan satılan ürünler', 'Geçen hafta uygulamada en çok satan ürünler'], NAMES);
  });

  it('personelin dağılımı ve kimin ne kadar satın aldığı', () => {
    all('staff_demographics', ['Personelin yaş, cinsiyet ve kıdem dağılımı nasıl?', 'Personel demografisi', 'Çalışanların cinsiyet dağılımı', 'Kadıköy personelinin yaş dağılımı'], NAMES);
    all('staff_purchases', ['Bu ay kim ne kadar satın alma yaptı?', 'Geçen hafta hangi personel mal girişi yaptı', 'Personelin satın almaları'], NAMES);
  });

  it('komşu sorular bu araçlara düşmez', () => {
    not('app_usage', ['Uygulamayı nasıl kurarım', 'Uygulamayı kullanan garsonlar', 'İndirim uygulamasını kaç kişi kullandı', 'Uygulama bildirimleri nasıl gönderilir']);
    not('app_payments', ['Bugünkü ödemeler', 'Uygulamada ödeme nasıl alınır', 'Yemek uygulaması ödemeleri']);
    not('app_products', ['En çok satan ürünler', 'Uygulamaya ürün nasıl eklenir', 'Yemek uygulamalarında en çok satan ürünler']);
    not('staff_demographics', ['Müşterilerin yaş dağılımı', 'Geçen ay personelin yaş dağılımı', 'Personelin kıdem tazminatı', 'Personel yaş ortalaması', 'Garson satış dağılımı']);
    not('staff_purchases', ['Kimden satın alma yaptık', 'Satın alma nasıl yapılır', 'Tedarikçi borçları', 'Bu ay satın alma ne kadar', 'Personelin aldığı izinler']);
  });
});

describe('hazır sorular eski yanıtların önüne geçmez', () => {
  it('"çok sattık mı" en çok satan ürünü değil ciroyu sorar', () => {
    for (const q of ['Geçen hafta çok sattık mı', 'Geçen ay çok satış var mıydı']) expect([q, matchTool(q, NAMES)]).toEqual([q, 'revenue_period']);
    all('top_products', ['Geçen hafta çok satan ürünler', 'Geçen ay en iyi satan ürünler'], NAMES);
  });

  it('ürün adı kişi adı sanılmaz', () => {
    not('staff_products', ['Lahmacun ürünü bu ay ne kadar sattı', 'Yeni ürün ne kadar sattı', 'Kahve ürünleri sattı mı']);
    all('staff_products', ['Ali hangi ürünleri sattı', "Ali'nin bu ay sattığı ürünler", 'Ayşe Demir bu ay ne sattı'], NAMES);
  });
});
