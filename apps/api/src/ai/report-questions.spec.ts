import { matchTool, normalizeTr, TOOL_CATALOG, toolMeta } from './catalog';
import { analysisTool } from './conversation-scope';
import { REPORT_PERMISSION } from './report-answers';
import { REPORT_RULES, reportPeriodOf } from './report-questions';

const KEYS = Object.keys(REPORT_PERMISSION);

describe('rapor soruları', () => {
  it.each<[string, string[]]>([
    ['sales_by_category', ['Kategorilere göre ciro', 'Bu ay kategori bazında satış', 'Geçen hafta hangi kategori en çok sattı?', 'KATEGORİ CİROSU', 'Mart ayında kategori satışları nasıldı?', 'Son 30 günde kategorilerin cirosu']],
    ['busiest_hours', ['En yoğun saatler', 'Hangi saatlerde yoğunuz?', 'Geçen ay en kalabalık saat hangisiydi?', 'Bu hafta en hareketli saatler', 'Dün hangi saat yoğundu?', 'En çok sipariş hangi saatte geliyor?']],
    ['staff_sales', ['Personel satışları', 'En çok satan garson', 'En çok satan garson kim?', 'Geçen ay hangi garson ne kadar sattı?', 'Garson bazında ciro', 'Bu hafta kim ne kadar satış yaptı?', 'Kasiyerlerin satışları']],
    ['cancellations', ['Bu ay kaç fiş iptal edildi?', 'İptaller ne kadar?', 'Zayi ne kadar?', 'Geçen hafta silinen ürünler', 'Dün iptal var mı?', 'Son 7 gün zayi']],
    ['branch_change', ['Şubelerin cirosu geçen aya göre nasıl değişti?', 'Bu hafta şube ciroları geçen haftaya göre', 'Hangi şubenin satışları düştü?', 'Şube cirolarını önceki dönemle karşılaştır', 'Geçen ay şubelerin cirosu arttı mı?']],
    ['income_expense', ['Son 6 ayın gelir gideri', '6 aylık gelir ve gider', 'Son altı ayda ciro ve gider', 'Gelir gider durumu', 'Bu yıl gelir ve giderler', 'Geçen ayın giderleri ne kadar?']],
    ['net_profit', ['Net kâr ne kadar?', 'Bu ay kârımız ne kadar', 'Geçen ay kâr marjı kaçtı?', 'Kâr zarar durumu', 'Bu ay zararda mıyız?', 'Mart ayında net kar']],
    ['staff_breaks', ['Bu ay kim ne kadar mola yaptı?', 'Mola süreleri', 'Personelin mola süreleri', 'Geçen hafta kaç dakika mola kullanıldı?', 'Dün mola süreleri', 'En uzun mola yapan kim?']],
  ])('%s', (key, questions) => {
    for (const q of [toolMeta(key)!.question, ...questions]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('okunamayan dönem ve iki konulu soru başka rakam almaz', () => {
    for (const q of [
      '15 Mart garson satışları', 'Hafta sonu en yoğun saat', 'Geçen yıl kategori cirosu', 'Bu ay ve geçen ay iptaller', 'Son 3 ay net kâr', 'Pazartesi mola süreleri',
      'Kategori cirosu geçen aya göre nasıl', 'Bugün şube ciroları geçen haftaya göre', 'Şube ciroları düne göre', 'Evvelsi gün iptaller', 'Geçen yılın giderleri', 'Son 24 ayın gelir gideri',
      'Bu ay kategori cirosu ve net kâr', 'İptaller ve net kâr', 'Kategori cirosu nasıl değişti?',
    ]) expect([q, matchTool(q)]).toEqual([q, null]);
  });

  it('başka konular bu raporlara düşmez', () => {
    for (const q of [
      'Garson nasıl eklerim?', 'Fiş nasıl iptal edilir?', 'Kategori nasıl silinir?', 'Kâr marjımı nasıl artırırım?', 'Satışlar neden düştü?', 'Personel vardiyaları', 'Garsonun maaşı ne kadar?',
      'Aboneliği iptal etmek istiyorum', 'Mola kuralları neler?', 'Ürün kârlılığı', 'Karşılama metni yaz', 'Kargo takibi', 'Kategori bazında gider', 'Garson primleri', 'Şube adresi nedir?', 'Masa kaç saat dolu?', 'Kar yağıyor',
      'Personel maliyeti ne kadar?', 'Paket servis iptalleri', 'Net kâr nasıl hesaplanır?', 'Şubelerin kârı', 'Bu ay kaç kişi izin aldı?',
    ]) expect([q, KEYS.includes(matchTool(q) ?? '')]).toEqual([q, false]);
  });

  it('önceden yanıtlanan sorular aynı araca gider', () => {
    for (const t of TOOL_CATALOG) expect(matchTool(t.question)).toBe(t.key);
    for (const [q, key] of [
      ['Bu ayın giderleri', 'expenses_month'], ['Bugün ciro ne kadar?', 'revenue_today'], ['Şube cirolarını karşılaştır', 'revenue_today'], ['Kim molada?', 'working_now'], ['Bugün kim çalışıyor?', 'working_now'],
      ['En çok satan ürün hangisi?', 'top_products_today'], ['A-77 numaralı fiş iptal mi', 'find_sale'], ['Bugün izinli kim var?', 'leaves_week'],
    ]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  // Yanıtlanabilecek konudan bir sözcükle ayrılan sorular: rapor rakamı verilmez.
  it.each<[string, string[]]>([
    ['bir ürünün, kanalın ya da fişin kârı', [
      'lahmacunun kar marjı ne kadar', 'lahmacundan ne kadar kar ediyorum', 'latte kar marjı', 'içeceklerin kar marjı', 'müşteri başına kâr', 'fiş başına kâr', 'geçen ay lahmacun kar marjı', 'yemeksepetinden ne kadar kar ettik', "Getir'den ne kadar kar ettik",
    ]],
    ['dışarıda bırakma', ['Kadıköy hariç kategori cirosu', 'Kadıköy hariç tüm şubelerin net karı', 'Beşiktaş dışındaki şubelerin iptalleri', 'kira hariç net kar', 'bu ay hariç net kar', 'Kadıköy hariç tüm şubelerin kategori cirosu']],
    ['şubelerin cirosu dışındaki konular', ['şubelerin kirası geçen aya göre arttı mı', 'şubelerin elektriği geçen aya göre', 'şubelerin denetim puanı geçen aya göre', 'şubelerdeki şikayetler geçen aya göre', 'şubede satış fiyatlarını değiştir']],
    ['başka dönemle karşılaştırma', ['Şube cirosu geçen yılın aynı ayına göre', 'şube ciroları geçen yıl aynı aya göre', 'şubelerin cirosu geçen haftanın aynı gününe göre', 'geçen dönem şubelerin cirosu', 'önceki dönem şube ciroları']],
    ['istek ve nasıl yapılır', [
      'aboneliğimi iptal et', 'üyeliğimi iptal et', 'iznimi iptal et', 'kaydımı iptal et', 'siparişimi iptal et', 'toplantı iptal mi', 'kampanya iptali', 'sözleşme iptali', 'silinen dosyayı geri getir', 'silinen ürünü geri nasıl getiririm', 'zayi ekle', 'zayi nereden girilir',
    ]],
    ['en çok hangi şube', ['en çok iptal yapan şube', 'en çok zayi veren şube', 'en karlı şube', 'en kârlı şubemiz', 'en çok kâr eden şube', 'zarar eden şube var mı', 'en karlı ayımız', 'en kârlı şube hangisi', 'hangi şube karlı']],
    ['kişilerin başka ölçüsü', ['en çok kahve satan personel', 'en çok tatlı satan garson', 'en çok kola satan garson kim bu ay', 'satış yapmayan garson var mı', 'kim satışları görebilir', 'satışları kim yönetiyor', 'garson satış yapamıyor', 'satış elemanı arıyoruz', 'personel yemeği satışı']],
    ['mola kuralı', ['mola kaç dakika olmalı', 'yasal mola süresi kaç dakika', 'mola süresini nasıl ayarlarım', 'mola süresi ücretli mi']],
    ['tek gider kalemi', ['geçen ay elektrik gideri ne kadar', 'geçen ay kira gideri', 'reklam gideri geçen ay', 'geçen ay sabit giderler', 'müşteri başına harcama geçen ay', 'geçen ay misafir harcaması']],
    ['kâr olmayan kar', ['bugün kar var mı', 'kar tatili var mı', 'karlı havada satış', 'marjinal fayda nedir']],
    ['yoğun saatin başka ölçüsü', ['yoğun olmayan saatler', 'yoğun saat ücreti nedir']],
    ['ay adı taşıyan kişi', ['Kasım ne kadar mola yaptı', 'Eylül ne kadar mola yaptı', 'garson Kasım ne kadar sattı']],
    ['tanınmayan şube ya da işletme adı', ['Bostancı geçen ay net kar', 'Bostancıda en yoğun saat', 'kadkıoy net kar', 'Moda bu ay net kâr', 'Lezzet Dünyası net karı', 'Moda bu hafta kategori cirosu']],
  ])('rakam verilmez: %s', (_topic, questions) => {
    for (const q of questions) expect([q, matchTool(q)]).toEqual([q, null]);
  });

  it('eskiden başka araca giden sorular o araçta kalır', () => {
    for (const [q, key] of [
      ['şubelerin borcu geçen aya göre', 'overdue_invoices'], ['şubelerin geç kalma sayısı geçen aya göre', 'late_today'], ['geç kalan personelin satışları', 'late_today'], ['gecikme zararı', 'late_today'],
      ['Ahmet kaç dakikadır molada', 'working_now'], ['molada olanların süresi', 'working_now'], ['molada kaç kişi var ne kadar kaldı', 'working_now'], ['yoğun saatlerde kim çalışıyor', 'working_now'],
      ['şubeler arası karşılaştırma', 'revenue_today'], ['şubeler arası karşılaştır', 'revenue_today'], ['şubeler arası ciro karşılaştırması', 'revenue_today'],
      ['en yoğun saatte en çok ne satıyoruz', 'top_products_today'], ['kar lastiği gideri', 'expenses_month'],
    ]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('gündelik yazımlar yanıtlanmaya devam eder', () => {
    for (const [q, key] of [
      ['En yoğun saat aralığı hangisi', 'busiest_hours'], ['En yoğun 3 saat', 'busiest_hours'], ['Saat başına kaç fiş kesiliyor, en yoğun hangisi?', 'busiest_hours'],
      ['Bana geçen ayın kategori cirolarını listeler misin lütfen', 'sales_by_category'], ['Ürün kategorilerine göre ciro dağılımı', 'sales_by_category'], ['Kategori cirolarını getir', 'sales_by_category'],
      ['En yoğun saat kaçta', 'busiest_hours'], ['Bu hafta ne kadar zayi verdik', 'cancellations'], ['İptallerin toplam tutarı kaç TL', 'cancellations'], ['6 aylık gelir gider raporunu çıkar', 'income_expense'], ['Bu ayın net kârını hesapla', 'net_profit'],
      ['Garson başına satış tutarı', 'staff_sales'], ['Personelin Kasım satışları', 'staff_sales'], ['Kasım ayında garson satışları', 'staff_sales'],
      ['İşletmemizin bu ayki net kârı', 'net_profit'], ['Tüm şubelerin net kârı', 'net_profit'], ['Bu ay kâr mı ettik zarar mı?', 'net_profit'], ['Geçen ay ne kadar kazandık, net kâr?', 'net_profit'],
      ['Bu ay iptal edilen siparişler', 'cancellations'], ['Stok zayisi ne kadar?', 'cancellations'], ['Bütün şubelerde iptaller', 'cancellations'],
      ['Şubelerin performansı geçen aya göre nasıl', 'branch_change'], ['Şubeler geçen haftaya göre nasıl gidiyor?', 'branch_change'],
      ['Son altı ayda gelir ve gider farkı', 'income_expense'], ['Geçen ay personel molada ne kadar kaldı', 'staff_breaks'], ['Süresini aşan molalar kaç kez oldu', 'staff_breaks'],
    ]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('kişinin bildiği şube ve işletme adları konuyu bozmaz', () => {
    const names = ['Merkez', 'Kadıköy Şubesi', 'Moda Merkez', 'Lezzet Dünyası', 'Gar Şubesi', 'Bar', 'Ana Şube', 'Yeni Şube', 'Mart', '19 Mayıs Şubesi', 'Şube 2', 'Kadıköy 2', 'Şubesi', 'A'];
    for (const [q, key] of [
      ['Merkez bu ay net kâr', 'net_profit'], ['Moda Merkez geçen ay net kar', 'net_profit'], ["Kadıköy'ün bu ay net kârı", 'net_profit'], ["Kadıköy'de en yoğun saat", 'busiest_hours'], ['Kadıköy şubemizde net kâr', 'net_profit'],
      ['Lezzet Dünyası işletmesinin net karı', 'net_profit'], ['Lezzet Dünyası net karı', 'net_profit'], ['Kadıköy cirosu geçen aya göre', 'branch_change'], ['Gar garson satışları', 'staff_sales'], ['garson satışları', 'staff_sales'],
      ['19 Mayıs şubesinde kategori cirosu', 'sales_by_category'], ['Mart şubesinde kategori cirosu', 'sales_by_category'], ['Ana şubede kategori cirosu', 'sales_by_category'],
      ['Şube 2 net kâr', 'net_profit'], ['Kadıköy 2 geçen ay net kâr', 'net_profit'], ['A şubesinde net kâr', 'net_profit'],
    ]) expect([q, matchTool(q, names)]).toEqual([q, key]);
    // Listede olmayan ya da yarım yazılan ad: rakam yok. "Şube" ile yazılırsa araç "bulamadım" der.
    for (const q of ['Moda net kar', 'Bostancı net kar', 'Kadıköy hariç net kar', '19 Mayıs garson satışları']) expect([q, matchTool(q, names)]).toEqual([q, null]);
    for (const q of ['Bostancı şubemizde net kar', 'Bostancı şubemizin net karı', 'Bostancı şube net kar', 'Bostancı işletmesinin net kârı']) expect([q, matchTool(q, names)]).toEqual([q, 'net_profit']);
    expect(matchTool('Bostancı şubesinden iptaller', names)).toBe('cancellations');
  });

  it('araç yalnız gösterebildiği dönemi kabul eder, dönem yoksa varsayılanı kullanır', () => {
    const of = (key: string, text: string) => reportPeriodOf(key, normalizeTr(text));
    for (const { key } of REPORT_RULES) expect(of(key, '')).toEqual(key === 'income_expense' ? { kind: 'months', n: 6 } : { kind: 'month' });
    expect(of('net_profit', 'son 3 ay')).toBeNull();
    expect(of('income_expense', 'son 3 ay')).toEqual({ kind: 'months', n: 3 });
    expect(of('branch_change', 'bugün')).toBeNull();
    expect(of('staff_sales', 'geçen aya göre')).toBeNull();
    expect(of('staff_sales', 'yarın')).toBeNull();
  });

  it('kurallar, izinler ve katalog aynı araçları sayar; kişi bazlı sonuç yorumlatılmaz', () => {
    const catalog = TOOL_CATALOG.filter((t) => t.period);
    expect(REPORT_RULES.map((r) => r.key).sort()).toEqual([...KEYS].sort());
    expect(catalog.map((t) => t.key).sort()).toEqual([...KEYS].sort());
    expect(catalog.filter((t) => t.personal).map((t) => t.key).sort()).toEqual(['staff_breaks', 'staff_sales']);
    for (const t of catalog) expect([t.key, analysisTool('Bunu yorumla', t.key)]).toEqual([t.key, t.personal ? null : t.key]);
  });
});
