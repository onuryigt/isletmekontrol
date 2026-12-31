import { matchTool, reportText, toolMeta } from './catalog';
import { PeriodSpec } from './period';
import { asksWhy, reportPeriodOf } from './report-questions';

const NAMES = ['Merkez', 'Kadıköy', 'Lezzet Dünyası'];
/** Aracın sorudan okuduğu dönem; "bugün" yazılmasa da bugündür. */
const read = (q: string) => [matchTool(q), reportPeriodOf('revenue_period', reportText(q))];

const none = (questions: string[], names: string[] = []) => expect(questions.filter((q) => matchTool(q, names)).map((q) => [q, matchTool(q, names)])).toEqual([]);

describe('ciro soruları', () => {
  it.each<[string, string, PeriodSpec, string[]]>([
    ['bugün', 'revenue_today', { kind: 'today' }, [
      'Bugün ciro ne kadar?', 'bugun ciro', 'BUGÜN NE KADAR SATTIK', 'BUGUN CIRO NE KADAR', 'bugünkü hasılat', 'Bugün kaç para ciro yaptım?', 'Bugünkü ciromu söyler misiniz lütfen', 'bugün şu ana kadar ne kadar sattık', 'bu saate kadar bugünkü ciro', 'bu gün satışlar nasıl gidiyor',
      'bugün kaç fiş kestik', 'günlük ciro', 'günün cirosu', 'bugünki ciro', 'Bugün şubelerde ciro düştü mü',
    ]],
    ['dönem yazılmamış', 'revenue_today', { kind: 'today' }, ['Ciro ne kadar?', 'ciromuz', 'Ne kadar sattık?', 'şu an ciro ne kadar', 'şu anki ciro', 'Toplam satış ne kadar', 'cirom kaç lira', 'hasılatı öğrenebilir miyim', 'Şube cirolarını karşılaştır', 'Şube şube ciroları söyle', 'her şubenin cirosu', 'hangi şube ne kadar sattı']],
    ['dün', 'revenue_yesterday', { kind: 'yesterday' }, ['Dün ne kadar sattık?', 'dun ne kadar sattik', 'DÜN CİRO', 'Dünkü ciromuz kaçtı', 'dün ne kadar satış yapmışız', 'dün kaç fiş kesildi', 'dünün hasılatı', 'dünki satış', 'Dün hangi şube ne kadar sattı?', 'dün ne kadar sattım', 'dünkü ciro önceki güne göre nasıl', 'dünkü ciroyu yorumla']],
    ['bu hafta', 'revenue_week', { kind: 'week' }, ['Bu hafta ciro', 'bu haftaki satışlar', 'BU HAFTA NE KADAR SATTIK', 'haftalık ciro', 'Bu hafta ciro geçen haftaya göre nasıl', 'geçen haftaya göre satışlar nasıl', 'Bu haftayla geçen haftanın cirosunu karşılaştır', 'bu hafta şube şube ciro']],
    ['geçen hafta', 'revenue_period', { kind: 'lastWeek' }, ['Geçen hafta ciro', 'gecen hafta ciro', 'GEÇEN HAFTA CİRO', 'GECEN HAFTA CIRO NE KADAR', 'Geçen haftanın cirosu ne kadardı?', 'geçen hafta ne kadar sattık', 'geçen haftaki satışlar nasıldı', 'geçtiğimiz hafta ciro kaçtı', 'geçen hafta her şubenin cirosu', 'geçen hafta ciromuz neydi']],
    ['bu ay', 'revenue_period', { kind: 'month' }, [
      'Bu ay ciro', 'Bu ay ciro ne kadar?', 'bu ayki ciromuz', 'BU AY CİRO NE KADAR', 'BU AY CIRO', 'bu ayın hasılatı', 'aylık ciro', 'bu ay ne kadar satmışız', 'bu ay ne kadar ciro yaptım', 'Bu ay ciroyu geçen aya göre göster', 'bu ay şu ana kadar ciro', 'şimdiye kadar bu ay ne kadar sattık', 'Bu ayın cirosunu öğrenmek istiyorum', 'bu ayki ciroya bakar mısın',
      'her şubenin cirosu bu ay', 'bu ay hangi şube ne kadar sattı', 'şubelere göre bu ayın cirosu', 'subelerin bu ayki cirolari', 'bu ay en çok satan şube hangisi', 'bu ay en yüksek ciro hangi şubede', 'Bu ay ciro arttı mı', 'bu ay kaç fiş kestik', 'bu ay şubelerin cirolarını tek tek yaz', 'bu ay şubelerimin satışlarını ayrı ayrı görebilir miyim',
    ]],
    ['geçen ay', 'revenue_period', { kind: 'lastMonth' }, ['Geçen ay ciro ne kadar?', 'geçen ayın cirosunu göster', 'GECEN AY NE KADAR SATTIK', 'önceki ay ciro', 'geçen ay şubelerin cirosu', 'geçen ayki satışlarımız']],
    ['bu yıl', 'revenue_period', { kind: 'year' }, ['Bu yıl ciro', 'bu sene ne kadar sattık', 'yıllık ciro', 'bu yılki ciromuz', 'BU YIL CİRO GEÇEN YILA GÖRE']],
    ['ay adı', 'revenue_period', { kind: 'named', month: 3 }, ['Mart cirosu', 'mart ayı cirosu', 'MART CIROSU', 'martta ne kadar sattık', 'Mart ayında ciro ne kadardı?', "Mart'ın cirosu", 'mart ayının satışları', 'mart cirosu önceki aya göre']],
    ['yılıyla ay adı', 'revenue_period', { kind: 'named', month: 3, year: 2025 }, ['Mart 2025 cirosu', '2025 mart ayı cirosu', 'mart 2025 te ne kadar sattık']],
    ['eylül', 'revenue_period', { kind: 'named', month: 9 }, ["Eylül'ün cirosu", 'eylülün cirosu', 'Eylül ayında ciro', 'eylul cirosu']],
    ['son 7 gün', 'revenue_period', { kind: 'days', n: 7 }, ['Son 7 gün ciro', 'son yedi günün cirosu', 'son 7 günde ne kadar sattık', '7 günlük ciro', 'son 1 haftanın cirosu']],
    ['son 3 ay', 'revenue_period', { kind: 'months', n: 3 }, ['Son 3 ay ciro', 'son üç ayın cirosu', '3 aylık ciro', 'SON 3 AYDA NE KADAR SATTIK']],
  ])('%s', (_name, key, spec, questions) => {
    expect(questions.map((q) => [q, ...read(q)])).toEqual(questions.map((q) => [q, key, spec]));
  });

  it('okunamayan ya da birden çok dönem toplam almaz', () => {
    none([
      'Geçen yıl ciro', 'Pazartesi cirosu', 'hafta sonu ne kadar sattık', '15 Mart cirosu', 'evvelsi gün ciro', 'önceki gün ciro', 'bu ay ve geçen ay ciro', 'mart ve nisan cirosu', 'dün akşamki ciro', 'öğlene kadar ciro', 'yarınki ciro', 'ay ay ciro', 'bu ay günlük ciro',
      'şimdiye kadar ne kadar sattık', 'ramazanda ciro', 'son yıllarda ciro', 'marttan bu yana ciro', 'bugün ciro düne göre nasıl', 'bugün ciro geçen aya göre', '2025 cirosu', 'ayın ilk haftası ciro', 'geçen dönem ciro',
    ]);
  });

  it('gün gün istenen ciro tek toplam değil, gün dökümü alır', () => {
    expect(matchTool('gün gün ciro')).toBe('daily_sales');
  });

  it('bitmiş dönemin "bu saate kadar" cirosu, dönemin tamamıyla yanıtlanmaz', () => {
    none(['dün bu saate kadar ne kadar sattık', 'dün bu saate kadar ne kadar satmıştık', 'dün şu ana kadar ciro', 'geçen hafta bu saate kadar ciro', 'geçen ay şu ana kadar ne kadar sattık']);
  });

  it('gereken, kalan ve ileride olacak ciro sorusu bugüne kadarki ciroyu almaz', () => {
    none([
      'bu ay ne kadar ciro lazım', 'BU AY NE KADAR CİRO LAZIM', 'bu ay kaç lira ciro lazım', 'kaç lira ciro gerekli', 'ne kadar satış gerekiyor', 'bugün ne kadar satış lazım', 'bu ay ciro ne kadar lazım', 'ciro için ne lazım', 'bu ay daha çok ciro lazım', 'bugün daha fazla satış lazım', 'ciro artışı lazım', 'ciro lazım mı', 'ciroya gerek yok',
      'bu ay ciro ne kadar olur', 'bu ay ciro ne kadar olur?', 'bu yıl ciro ne kadar olur', 'bugün ciro kaç olur', 'bu hafta ne kadar satış olur', 'ciro artışı nasıl olur', 'bu ay ciro iyi olur mu', 'ciro ne kadar olacak', 'bu ay ne kadar ciro olmalı', 'bu ay ne kadar ciro ederiz', 'bu ay ne kadar ciro çıkar', 'bugün ciro ne kadar çıkar',
      'satışa ne kadar kaldı', 'bu ay ne kadar ciro kaldı', 'ciroya kaç lira kaldı',
    ]);
    none(['Kadıköy bu ay ne kadar ciro lazım', "Kadıköy'de bugün ciro ne kadar olur", 'Bostancı şubesinde bu ay ciro ne kadar olur', 'bu ay ne kadar olur şube cirosu'], NAMES);
  });

  it('raporu isteyen "lazım" ve rica olan "olur" yanıtlanır', () => {
    for (const [q, key] of [
      ['ciro lazım', 'revenue_today'], ['ciro raporu lazım', 'revenue_today'], ['bana bugünkü ciro lazım', 'revenue_today'], ['bugünün cirosu lazım söyler misin', 'revenue_today'], ['bu ayın cirosu lazım', 'revenue_period'], ['bu ay ne kadar sattık raporu lazım', 'revenue_period'], ['geçen ay ne kadar ciro yaptığımız lazım', 'revenue_period'],
      ['bu ay şu ana kadar ciro lazım', 'revenue_period'], ['şubelerin bu ayki ciroları gerekli', 'revenue_period'], ['bugünkü ciroyu söylesen olur mu', 'revenue_today'], ['dünkü ciroyu gösterirseniz iyi olur', 'revenue_yesterday'], ['bu ayın ciro raporunu çıkar', 'revenue_period'],
    ] as const) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('dışarıda bırakma, tek ürün, kategori, ödeme türü, kanal ve kişi toplam ciroyu almaz', () => {
    const totals = ['revenue_today', 'revenue_yesterday', 'revenue_week', 'revenue_period', 'branch_change'];
    const wrong: unknown[] = [];
    for (const period of ['', 'bugün ', 'dün ', 'bu hafta ', 'geçen hafta ', 'bu ay ', 'mart ayında ']) {
      for (const q of [
        'Kadıköy hariç ciro', 'KDV hariç ciro', 'içecek dışında ciro', 'kahve cirosu', 'kahve ne kadar sattı', 'lahmacundan ne kadar sattık', 'su satışı', 'içecek cirosu', 'kategori cirosu', 'nakit ciro', 'nakit satış', 'kredi kartı cirosu', 'kartla ne kadar sattık', 'yemek kartı satışları',
        'yemeksepeti cirosu', 'getir cirosu', 'trendyol satışları', 'online satış', 'paket servis cirosu', 'gel al cirosu', 'masa cirosu', 'garson cirosu', 'garson Ali ne kadar sattı', 'Ahmet ne kadar sattı', "Ayşe'nin cirosu", 'Ahmet Bey ne kadar satış yaptı', 'müşteri başına ciro', 'kişi başı ciro', 'ortalama ciro',
        'brüt ciro', 'ciro hedefi', 'satış iadeleri', 'satış indirimi', 'satış fiyatları', 'ne sattık', 'neler sattık', 'kaç adet sattık', 'en çok satan', 'en çok satan ürün', 'en yüksek ciro', 'ciro neden düştü', 'ciro tahmini', 'Bostancı cirosu', 'şubelerin kirası',
      ]) if (totals.includes(matchTool(period + q, ['Merkez']) ?? '')) wrong.push([period + q, matchTool(period + q, ['Merkez'])]);
    }
    expect(wrong).toEqual([]);
    none(['Kasım ne kadar sattı', "Kasım'ın satışları", "Eylül'ün satışları"]);
    // Ödeme türü sorusu, ödeme dağılımından yanıtlanır.
    expect(matchTool('bugün nakit satış ne kadar')).toBe('payments_today');
  });

  it('şube ve işletme adı tanınır; tanınmayan ad toplam almaz', () => {
    for (const [q, key] of [
      ['Kadıköy bugün ne kadar sattı', 'revenue_today'], ["Kadıköy'ün cirosu", 'revenue_today'], ["Kadıköy'de dün ciro", 'revenue_yesterday'], ['kadikoy bu hafta ciro', 'revenue_week'], ['Kadıköy şubesinin geçen haftaki cirosu', 'revenue_period'], ['KADIKÖY BU AY CİRO', 'revenue_period'],
      ['Lezzet Dünyası mart cirosu', 'revenue_period'], ['Lezzet Dünyası işletmesinin şubelerinin bu ayki cirosu', 'revenue_period'],
      // Ad "şube" ile yazılırsa araç bulamadığını söyler.
      ['Bostancı şubesinin bu ayki cirosu', 'revenue_period'],
    ] as const) expect([q, matchTool(q, NAMES)]).toEqual([q, key]);
    none(['Bostancı bu ay ciro', "Bostancı'da bugün ciro", 'Bostancı dün ne kadar sattı', 'Bostancı bu ay en çok satan', 'Kadıköy bu ay ne sattı'], NAMES);
    // Ciro değil, dönemin en çok satan ürünü soruluyor.
    expect(matchTool('Kadıköy bu ay en çok satan', NAMES)).toBe('top_products');
  });

  it('ciro farkının nedeni kendi aracından yanıtlanır', () => {
    for (const [q, spec] of [
      ['Ciro neden düştü?', { kind: 'days', n: 7 }], ['satışlar neden düştü', { kind: 'days', n: 7 }], ['Cirom niye azaldı', { kind: 'days', n: 7 }], ['ciro düşüşünün sebebi ne', { kind: 'days', n: 7 }], ['neden az sattık', { kind: 'days', n: 7 }],
      ['Bugün ciro neden düşük?', { kind: 'today' }], ['bugün satışlar geçen haftaya göre neden az', { kind: 'today' }], ['Dün ciro neden düştü', { kind: 'yesterday' }], ['bu hafta satışlar neden arttı', { kind: 'week' }],
      ['Bu ay ciro neden değişti?', { kind: 'month' }], ['Geçen ay satışlarımız neden azaldı', { kind: 'lastMonth' }], ['ciro geçen aya göre neden düştü', { kind: 'month' }], ['mart cirosu niçin düştü', { kind: 'named', month: 3 }], ['Kadıköy bu ay neden az sattı', { kind: 'month' }],
      ["Kadıköy'ün cirosu neden düştü", { kind: 'days', n: 7 }],
    ] as const) expect([q, matchTool(q, NAMES), matchTool(q, NAMES) && reportPeriodOf('revenue_why', reportText(q))]).toEqual([q, 'revenue_why', spec]);
    // Başka konu, tek ürün, kanal ve okunamayan karşılaştırma bu hesabı almaz.
    for (const q of [
      'kahve satışları neden düştü', 'garson satışları neden düştü', 'paket satışlar neden düştü', 'kâr neden düştü', 'giderler neden arttı', 'iptaller neden arttı', 'Bostancı cirosu neden düştü', 'Kadıköy hariç ciro neden düştü', 'bugün ciro düne göre neden düştü', 'geçen yıl ciro neden düştü', 'ciro neden önemli', 'hangi şubenin cirosu neden düştü',
    ]) expect([q, matchTool(q, NAMES) === 'revenue_why']).toEqual([q, false]);
  });

  it('kâr farkının nedeni kendi aracından yanıtlanır', () => {
    for (const [q, spec] of [
      ['Kâr neden düştü?', { kind: 'month' }], ['Bu ay kâr neden değişti?', { kind: 'month' }], ['karım niye azaldı', { kind: 'month' }], ['net kârımız neden düşük', { kind: 'month' }], ['kâr düşüşünün sebebi ne', { kind: 'month' }], ['cirom arttı ama kârım neden düştü', { kind: 'month' }],
      ['geçen ay kâr neden arttı', { kind: 'lastMonth' }], ['kâr geçen aya göre neden azaldı', { kind: 'month' }], ['bu hafta kârımız neden düştü', { kind: 'week' }], ['dün kâr neden azaldı', { kind: 'yesterday' }], ["Kadıköy'ün kârı neden düştü", { kind: 'month' }],
    ] as const) expect([q, matchTool(q, NAMES), matchTool(q, NAMES) && reportPeriodOf('profit_why', reportText(q))]).toEqual([q, 'profit_why', spec]);
    for (const q of [
      'kâr marjı neden düştü', 'lahmacunun kârı neden düştü', 'ürün kârı neden düştü', 'giderler artınca kâr neden düştü', 'bugün kâr neden düştü', 'Bostancı kârı neden düştü', 'Kadıköy hariç kâr neden düştü', 'hangi şubenin kârı neden düştü', 'kar yağışı neden arttı', 'bu ay net kâr', 'ciro neden düştü',
    ]) expect([q, matchTool(q, NAMES) === 'profit_why']).toEqual([q, false]);
  });

  it('personel maliyeti ve nedeni kendi aracından yanıtlanır', () => {
    for (const [q, spec] of [
      ['Bu ay personel maliyeti ne kadar?', { kind: 'month' }], ['Personel maliyeti ne kadar?', { kind: 'month' }], ['personel maliyeti neden arttı', { kind: 'month' }], ['Personel giderimiz niye yükseldi?', { kind: 'month' }], ['geçen ay işçilik maliyeti ne kadar', { kind: 'lastMonth' }], ['çalışan maliyeti geçen aya göre arttı mı', { kind: 'month' }],
      ['personel maliyetinin ciroya oranı', { kind: 'month' }], ['bu hafta personel maliyeti neden düştü', { kind: 'week' }], ["Kadıköy'ün personel maliyeti", { kind: 'month' }],
    ] as const) expect([q, matchTool(q, NAMES), matchTool(q, NAMES) && reportPeriodOf('labor_cost', reportText(q))]).toEqual([q, 'labor_cost', spec]);
    for (const q of [
      'bugün personel maliyeti neden arttı', 'hangi personelin maliyeti yüksek', 'Ali personel maliyeti', 'ürün maliyeti ne kadar', 'personel maaşları ödendi mi', 'şubelere göre personel maliyeti', 'personel maliyeti kârı neden düşürdü', 'personel maliyeti nasıl girilir', 'Bostancı personel maliyeti', 'bu ay kim kaç saat çalıştı', 'personel satışları',
    ]) expect([q, matchTool(q, NAMES) === 'labor_cost']).toEqual([q, false]);
  });

  it('stok değeri ve nedeni kendi aracından yanıtlanır', () => {
    for (const [q, spec] of [
      ['Stok değeri ne kadar?', { kind: 'month' }], ['Stok değeri neden değişti?', { kind: 'month' }], ['stoğumuzun değeri ne kadar', { kind: 'month' }], ['depodaki malın değeri ne kadar', { kind: 'month' }], ['geçen ay stok değeri neden arttı', { kind: 'lastMonth' }],
      ['bugün stok değeri ne kadar', { kind: 'today' }], ['bu hafta stok değerimiz niye düştü', { kind: 'week' }], ["Kadıköy'ün stok değeri", { kind: 'month' }], ['toplam stok tutarı ne kadar', { kind: 'month' }],
    ] as const) expect([q, matchTool(q, NAMES), matchTool(q, NAMES) && reportPeriodOf('stock_value', reportText(q))]).toEqual([q, 'stock_value', spec]);
    for (const q of [
      'kritik stoklar', 'stok nasıl girilir', 'sütün stok değeri ne kadar', 'hangi ürünün stok değeri yüksek', 'şubelere göre stok değeri', 'kategorilere göre stok değeri', 'Bostancı stok değeri', 'stok zayisi ne kadar', 'stok değerleme yöntemi nedir', 'besin değeri ne kadar', 'stok değerini sıfırla',
    ]) expect([q, matchTool(q, NAMES) === 'stock_value']).toEqual([q, false]);
  });

  it('daha ucuza alınabilecek ürün sorusu kendi aracından yanıtlanır', () => {
    for (const [q, spec] of [
      ['Bu ay hangi ürünü daha ucuza alabilirdim?', { kind: 'month' }], ['Hangi ürünleri pahalıya aldım?', { kind: 'month' }], ['daha ucuza alabilir miydik', { kind: 'month' }], ['geçen ay hangi malzemeleri pahalı aldık', { kind: 'lastMonth' }],
      ['son 90 günde başka tedarikçiden daha ucuza alabilir miydim', { kind: 'days', n: 90 }], ["Kadıköy'de hangi ürünü daha ucuza alabilirdik", { kind: 'month' }],
    ] as const) expect([q, matchTool(q, NAMES), matchTool(q, NAMES) && reportPeriodOf('purchase_savings', reportText(q))]).toEqual([q, 'purchase_savings', spec]);
    for (const q of [
      'sütü daha ucuza alabilir miydim', 'en ucuz ürün hangisi', 'müşteri ucuza aldı mı', 'hangi ürünü ucuza satıyorum', 'şubelere göre pahalı alınanlar', 'daha ucuza nasıl satarım', 'pahalı ürünler', 'En pahalı aldığımız ürün hangisi?', 'Hangi ürünü daha ucuza aldık?', 'hangi malzemeyi ucuza alıyoruz',
    ]) expect([q, matchTool(q, NAMES) === 'purchase_savings']).toEqual([q, false]);
  });

  it('kısa "neden" sorusu tanınır, başka konu soran tanınmaz', () => {
    for (const q of ['Neden?', 'neden düştü', 'Peki neden?', 'niye bu kadar az', 'bunun sebebi ne', 'neden böyle oldu', 'neden düşmüş']) expect([q, asksWhy(reportText(q))]).toEqual([q, true]);
    for (const q of ['kahve neden düştü', 'neden personel gelmedi', 'ne', 'neden düştü ne yapmalıyım', 'ciro']) expect([q, asksWhy(reportText(q))]).toEqual([q, false]);
  });

  it('değişim sorusu ve komşu raporlar kendi aracında kalır', () => {
    for (const [q, key] of [
      ['Hangi şube büyüdü', 'branch_change'], ['Geçen ay şubelerin cirosu arttı mı?', 'branch_change'], ['Bu ay şube ciroları geçen aya göre', 'branch_change'], ['bu ay ciro ve gider', 'income_expense'], ['Bu ay kategori cirosu', 'sales_by_category'], ['Bu ay garson cirosu', 'staff_sales'],
      ['Bugün en çok ne sattık?', 'top_products_today'], ['kişi başı ciro bugün', 'covers_today'],
    ] as const) expect([q, matchTool(q)]).toEqual([q, key]);
    expect(matchTool(toolMeta('revenue_period')!.question)).toBe('revenue_period');
  });
});

describe('eski hazır sorular yanlış komşuya düşmez', () => {
  it.each<[string, string[]]>([
    ['overdue_tasks', ['geciken görev var mı', 'gecikmiş görevler', 'GECİKEN GÖREVLER', 'Görevler gecikti mi', 'geciken işler neler', 'geciken görevlerimi göster']],
    ['late_today', ['bugün geciken var mı', 'kim gecikti', 'geciken personel', 'geç kalanlar', 'kimler gelmedi', 'gelmeyen personel var mı']],
    ['overdue_invoices', ['tedarikçilere borcum', 'tedarikçilere borcum ne kadar', 'TEDARİKÇİLERE BORCUM', 'tedarikcilere ne kadar borcumuz var', 'tedarikçilerime olan borçlarım', 'borcum var mı', 'müşterilerden alacağım', 'müşterilerden ne kadar alacağımız var', 'geciken faturalar', 'geciken ödemeler', 'vadesi geçen borçlarımız', 'carilere borcumuz ne kadar']],
    ['expenses_month', ['giderlerim', 'giderler nasıl', 'bu ayki masraflarım ne kadar', 'giderlerimiz nasıl gidiyor']],
    ['find_party', ['Hal Sebze carisi', 'Hal Sebze tedarikçisine borcum ne kadar', 'Hal Sebze carisine borcumuz']],
  ])('%s', (key, questions) => {
    expect(questions.map((q) => [q, matchTool(q)])).toEqual(questions.map((q) => [q, key]));
  });

  it('nasıl yapılır, kayıt isteği ve başka konu rakam almaz', () => {
    none([
      'gider nasıl eklerim', 'gider nasıl eklenir', 'Gideri nasıl ekleyebilirim?', 'nasıl gider girerim', 'GİDER NASIL EKLERİM', 'gider nereden eklenir', 'gider ekle', 'gider eklemek istiyorum', 'masraf nasıl girilir', 'fatura nasıl kesilir', 'fatura nasıl keserim', 'nasıl fatura kesebilirim', 'fatura kesmek istiyorum', 'fatura kes', 'faturayı nereden keserim', 'fatura nasıl iptal edilir',
      'tedarikçi nasıl eklenir', 'tedarikçi eklemek istiyorum', 'yeni tedarikçi ekle', 'izin nasıl istenir', 'görev nasıl oluşturulur', 'görev ekle', 'stok nasıl girilir', 'fazla mesaiyi nasıl onaylarım', 'vardiya nasıl eklerim', 'indirim nasıl yapılır bugün', 'ciro nasıl hesaplanır', 'ciroyu nasıl artırırım',
      'geciken sipariş var mı', 'geciken siparişler', 'siparişim gecikti', 'teslimat gecikti', 'gelmeyen siparişler', 'mal gelmedi', 'geciken maaşlar', 'dün kim geç kaldı', 'geçen hafta geç kalanlar', 'dün kim çalışıyordu',
      'elektrik faturası ne kadar', 'geçen ayın faturaları', "Hal Sebze'ye borcum ne kadar", 'kredi kartı borcum', 'personele borcum',
    ]);
  });

  it('yarının vardiyası şube adıyla da sorulur', () => {
    for (const q of ['Kadıköy yarın kim çalışıyor', "Kadıköy'de yarın kimler çalışıyor", 'Kadıköy şubesinde yarın kim çalışıyor', 'yarın Kadıköy şubesinde kim var', 'KADIKÖY YARIN KİM ÇALIŞIYOR', 'Lezzet Dünyası yarın vardiyalar', 'yarın kim çalışıyor']) expect([q, matchTool(q, NAMES)]).toEqual([q, 'tomorrow_shifts']);
    none(['Kadıköy yarın hava nasıl', 'Kadıköy yarınki ciro', 'Bostancı yarın kim çalışıyor'], NAMES);
  });

  it('adı yazılan şubeye bütün hesabın rakamı verilmez', () => {
    none(['Kadıköy bu ayın giderleri', "Kadıköy'de bugün en çok satan ürün", "Kadıköy'ün vadesi geçen faturaları", 'Kadıköy bugün nakit'], NAMES);
  });
});
