import { matchTool, normalizeTr, reportText, TOOL_CATALOG, toolMeta } from './catalog';
import { analysisTool } from './conversation-scope';
import { REPORT_PERMISSION } from './report-answers';
import { REPORT_RULES, reportPeriodOf, takeNames, unknownWords } from './report-questions';

const KEYS = Object.keys(REPORT_PERMISSION);

describe('rapor soruları', () => {
  it.each<[string, string[]]>([
    ['sales_by_category', ['Kategorilere göre ciro', 'Bu ay kategori bazında satış', 'Geçen hafta hangi kategori en çok sattı?', 'KATEGORİ CİROSU', 'Mart ayında kategori satışları nasıldı?', 'Son 30 günde kategorilerin cirosu']],
    ['busiest_hours', ['En yoğun saatler', 'Hangi saatlerde yoğunuz?', 'Geçen ay en kalabalık saat hangisiydi?', 'Bu hafta en hareketli saatler', 'Dün hangi saat yoğundu?', 'En çok sipariş hangi saatte geliyor?']],
    ['staff_sales', ['Personel satışları', 'En çok satan garson', 'En çok satan garson kim?', 'Geçen ay hangi garson ne kadar sattı?', 'Garson bazında ciro', 'Bu hafta kim ne kadar satış yaptı?', 'Kasiyerlerin satışları']],
    ['cancellations', ['Bu ay kaç fiş iptal edildi?', 'İptaller ne kadar?', 'Zayi ne kadar?', 'Geçen hafta silinen ürünler', 'Dün iptal var mı?', 'Son 7 gün zayi']],
    ['branch_change', ['Şubelerin cirosu geçen aya göre nasıl değişti?', 'Bu hafta şube ciroları geçen haftaya göre', 'Hangi şubenin satışları düştü?', 'Şube cirolarını önceki dönemle karşılaştır', 'Geçen ay şubelerin cirosu arttı mı?']],
    ['income_expense', ['Son 6 ayın gelir gideri', '6 aylık gelir ve gider', 'Son altı ayda ciro ve gider', 'Gelir gider durumu', 'Bu yıl gelir ve giderler', 'Geçen ayın giderleri ne kadar?']],
    ['net_profit', ['Net kâr ne kadar?', 'Bu ay kârımız ne kadar', 'Geçen ay kâr marjı kaçtı?', 'Kâr zarar durumu', 'Bu ay zararda mıyız?', 'Mart ayında net kar', 'Kâr marjını göster', 'Bu ay kâr marjımızı göster', 'Son 3 ay net kâr', 'Son 6 ayın kâr zararı']],
    ['staff_breaks', ['Bu ay kim ne kadar mola yaptı?', 'Mola süreleri', 'Personelin mola süreleri', 'Geçen hafta kaç dakika mola kullanıldı?', 'Dün mola süreleri', 'En uzun mola yapan kim?']],
  ])('%s', (key, questions) => {
    for (const q of [toolMeta(key)!.question, ...questions]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('okunamayan dönem ve iki konulu soru başka rakam almaz', () => {
    for (const q of [
      '15 Mart garson satışları', 'Hafta sonu en yoğun saat', 'Geçen yıl kategori cirosu', 'Bu ay ve geçen ay iptaller', 'Son 3 ay iptaller', 'Son 3 ay kategori cirosu', 'Pazartesi mola süreleri',
      'Kategori cirosu geçen aya göre nasıl', 'Bugün şube ciroları geçen haftaya göre', 'Şube ciroları düne göre', 'Evvelsi gün iptaller', 'Geçen yılın giderleri', 'Son 24 ayın gelir gideri',
      'Bu ay kategori cirosu ve net kâr', 'İptaller ve net kâr', 'Kategori cirosu nasıl değişti?',
    ]) expect([q, matchTool(q)]).toEqual([q, null]);
  });

  it('şubelerin kârı kendi raporundan yanıtlanır', () => {
    for (const q of [
      'en karlı şube', 'en kârlı şubemiz', 'en çok kâr eden şube', 'zarar eden şube var mı', 'en kârlı şube hangisi', 'hangi şube karlı', 'her şube ne kadar kar etti bu ay', 'her şubenin net karı', 'şube şube net kar', 'şube şube kar zarar', 'kaç şube kar etti', 'zararda olan şube var mı', 'zararda şube var mı', 'kârlı şubelerimiz', 'şubeye göre net kâr', 'Şubelerin kârı',
      'Bu ay hangi şube ne kadar kâr etti?', 'Hangi şube zarar ediyor?', 'geçen ay zarar eden şubeler', 'Son 7 günde şubelerin kârı', 'bu hafta en kârlı şube', 'hangi şubenin kârı düştü',
    ]) expect([q, matchTool(q)]).toEqual([q, 'branch_profit']);
    for (const q of ['tüm şubelerin net kârı', 'işletmelerin net karı', 'hangi şubenin kâr marjı yüksek', 'hangi şubenin kârı neden düştü', 'bugün hangi şube zararda', 'hangi şubede en kârlı ürün ne']) expect([q, matchTool(q) === 'branch_profit']).toEqual([q, false]);
  });

  it('başabaş ciro yalnız bu ay için ve kendi hesabından yanıtlanır', () => {
    for (const q of [
      'Bu ay masrafı çıkarmak için ne kadar ciro gerekiyor?', 'Masrafı çıkarmak için ne kadar satmam lazım?', 'masrafımızı çıkardık mı', 'bu ay masrafları karşılamak için günde ne kadar satış yapmalıyız', 'başabaş ciro', 'başabaş noktası nedir', 'başa baş noktamız kaç', 'ne zaman kâra geçeriz', 'bu ay kâra geçtik mi',
      'zarar etmemek için ne kadar satmalıyız', 'giderleri karşılamak için ne kadar ciro lazım', 'bu ay masraf hangi gün çıkar', 'masrafı kurtardık mı',
    ]) expect([q, matchTool(q)]).toEqual([q, 'break_even']);
    for (const q of ['gideri çıkar', 'bu masrafı listeden çıkar', 'gider nasıl çıkarılır', 'geçen ay masrafı çıkardık mı', 'hangi şube masrafını çıkardı', 'bugün ne kadar masraf çıktı', 'giderleri karşılaştır', 'neden masrafı çıkaramıyoruz', 'lahmacun masrafını çıkarıyor mu', 'net kâr', 'bu ay ne kadar kâr ettik', 'karşılama metni yaz']) expect([q, matchTool(q) === 'break_even']).toEqual([q, false]);
  });

  it('başka konular bu raporlara düşmez', () => {
    for (const q of [
      'Garson nasıl eklerim?', 'Fiş nasıl iptal edilir?', 'Kategori nasıl silinir?', 'Kâr marjımı nasıl artırırım?', 'Personel vardiyaları', 'Garsonun maaşı ne kadar?',
      'Aboneliği iptal etmek istiyorum', 'Mola kuralları neler?', 'Ürün kârlılığı', 'Karşılama metni yaz', 'Kargo takibi', 'Kategori bazında gider', 'Garson primleri', 'Şube adresi nedir?', 'Masa kaç saat dolu?', 'Kar yağıyor',
      'Personel maliyeti ne kadar?', 'Paket servis iptalleri', 'Net kâr nasıl hesaplanır?', 'Bu ay kaç kişi izin aldı?',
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
    ['en çok hangi şube', ['en çok iptal yapan şube', 'en çok zayi veren şube', 'en karlı ayımız']],
    ['kişilerin başka ölçüsü', ['en çok kahve satan personel', 'en çok tatlı satan garson', 'en çok kola satan garson kim bu ay', 'satış yapmayan garson var mı', 'kim satışları görebilir', 'satışları kim yönetiyor', 'garson satış yapamıyor', 'satış elemanı arıyoruz', 'personel yemeği satışı']],
    ['mola kuralı', ['mola kaç dakika olmalı', 'yasal mola süresi kaç dakika', 'mola süresini nasıl ayarlarım', 'mola süresi ücretli mi']],
    ['tek gider kalemi', ['geçen ay elektrik gideri ne kadar', 'geçen ay kira gideri', 'reklam gideri geçen ay', 'geçen ay sabit giderler', 'müşteri başına harcama geçen ay', 'geçen ay misafir harcaması']],
    ['kâr olmayan kar', ['bugün kar var mı', 'kar tatili var mı', 'karlı havada satış', 'marjinal fayda nedir']],
    ['yoğun saatin başka ölçüsü', ['yoğun olmayan saatler', 'yoğun saat ücreti nedir']],
    ['ay adı taşıyan kişi', ['Kasım ne kadar mola yaptı', 'Eylül ne kadar mola yaptı', 'garson Kasım ne kadar sattı']],
    ['şube şube döküm', [
      'işletmelerin net karı',
      'her şubede kaç iptal var', 'şube şube iptaller', 'iptali çok olan şube', 'hangi işletmede daha çok iptal var', 'şube şube en yoğun saatler', 'her şubenin en yoğun saati', 'her bir restoranın en yoğun saati', 'her şubenin kategori cirosu', 'şube bazlı kategori satışları',
      'her şubenin geçen ayki gideri', 'şube şube geçen ay giderler', 'her şubenin gelir gideri', 'her şubenin gideri', 'hangi dükkanın gideri daha yüksek', 'her şubenin mola süresi', 'hangi şubede daha çok mola yapıldı', 'şube şube garson satışları',
    ]],
    ['su bir üründür, bir gider kalemidir', [
      'su kar marjı ne kadar', 'en çok su satan garson', 'garsonlar bu ay ne kadar su sattı', 'su zayi ne kadar', 'iptal edilen su siparişleri', 'su gideri geçen ay', 'geçen ay su masrafı', 'bu yıl su giderleri', 'bu ay suya ne kadar harcadık', 'bu ay elektriğe ne kadar harcadık',
    ]],
    ['en iyi gün, ay, masa', ['en çok hangi gün satış yapıyoruz', 'en çok ne zaman satış yapıyoruz', 'en çok satan ay hangisi', 'en çok hangi masa satış yapıyor', 'en çok satan gün', 'ne zaman kar ettik']],
    ['tek kayıt ve iptal isteği', [
      'bu adisyonu iptal eder misin', 'siparişi iptal eder misiniz', 'bu fiş iptal edilmiş mi', 'şu fiş iptal edilmiş mi', 'siparişi iptal et', 'bu siparişi iptal edelim', 'fişi iptal', 'sipariş iptal olur mu', 'fiş iptal edebilir miyim', 'siparişi iptal ettik mi', 'iptal edilen fişi göster',
    ]],
    ['ay adı taşıyan kişi, iyelikle', ["Eylül'ün mola süresi", 'Eylülün satışları garson olarak', "Kasım'ın molaları", "garson Eylül'ün satışları", 'Eylül kaç mola yaptı']],
    ['şube sayısı', ['şube sayısı geçen aya göre', 'kaç şubemiz var geçen aya göre']],
    ['geçen aydan önceki dönem', ['geçen ay ve önceki ay iptaller', 'ondan önceki ay iptaller', 'ilk altı aylık net kar', 'yılbaşından sonra iptaller', 'kasımdan önce net kar', 'bu ay günlük iptaller', 'elli günlük iptaller']],
    ['yalnız rica içinde geçen sözcükler', ['satış elemanı lazım', 'garson lazım satış için', 'kim satışları görebilir', 'kim garson satışlarını görebilir']],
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

  it('şu an ne soruluyorsa o yanıtlanır: gider özeti, toplam ve şubelerin değişimi', () => {
    for (const [q, key] of [
      // Bu ayın gideri ücretsiz özetten gelir.
      ['aylık gider', 'expenses_month'], ['aylık giderler', 'expenses_month'], ['aylık giderimiz ne kadar', 'expenses_month'], ['aylık gider raporu', 'expenses_month'], ['aylık masraflarımız', 'expenses_month'], ['aylık harcama ne kadar', 'expenses_month'],
      ['en büyük 5 gider', 'expenses_month'], ['en yüksek 3 masraf', 'expenses_month'], ['son giderler', 'expenses_month'], ['son masraflar neler', 'expenses_month'], ['bu ay ne kadar harcadık', 'expenses_month'], ['bu ay ne kadar harcadım', 'expenses_month'], ['ne kadar harcadık', 'expenses_month'],
      ['aylık gelir gider', 'income_expense'], ['aylara göre gelir gider', 'income_expense'], ['ay ay gelir gider dökümü', 'income_expense'], ['bu yıl aylık gelir gider', 'income_expense'], ['bu gün giderler', 'income_expense'], ['geçen ay ne kadar harcadık', 'income_expense'], ['geçen ay ne kadar harcadım', 'income_expense'], ['yıllık gelir gider', 'income_expense'],
      ['tüm şubelerin net kârı', 'net_profit'], ['bütün işletmelerin net kârı', 'net_profit'], ['işletmemizin net kârı', 'net_profit'], ['Bu şubede iptaller', 'cancellations'],
      ['hangi şube büyüdü', 'branch_change'], ['hangi şube düşüşte', 'branch_change'], ['hangi şube geriledi', 'branch_change'], ['en çok düşen şube hangisi', 'branch_change'], ['şubelerin satış performansı', 'branch_change'], ['her şubenin cirosu geçen aya göre', 'branch_change'],
      ['kaç siparişi iptal ettik', 'cancellations'], ['hangi fişi iptal ettik', 'cancellations'], ['iptal edilmiş siparişler', 'cancellations'],
      ['şu garson satışları', 'staff_sales'], ['su garson satislari', 'staff_sales'], ['Kasım satışları garson bazında', 'staff_sales'], ["Kasım'ın kategori satışları", 'sales_by_category'], ['Kasım ayının garson satışları', 'staff_sales'],
      ['günün en çok satanı', 'top_products_today'], ['bu gün en çok satan', 'top_products_today'], ['bu saate kadar en çok satan', 'top_products_today'], ['gelir gider aylık bazda', 'income_expense'], ['en çok satan ayran mı', 'top_products_today'],
    ]) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('en iyi saat ve en iyi kişi soruları kendi raporundan yanıtlanır', () => {
    for (const q of [
      'en çok hangi saatte satış yapıyoruz', 'hangi saatte daha çok satış oluyor', 'en çok hangi saatlerde sipariş geliyor', 'en çok hangi saatlerde müşteri geliyor', 'hangi saatler yoğun geçiyor', 'en yoğun geçen saatler', 'en çok sipariş aldığımız saat', 'en yoğun saatte kaç fiş kesiyoruz', 'en yoğun saatler ne zaman',
    ]) expect([q, matchTool(q)]).toEqual([q, 'busiest_hours']);
    for (const q of ['en çok satış yapan kişi kim', 'kasada en çok satış yapan kişi', 'en çok satış yapan kişiler']) expect([q, matchTool(q)]).toEqual([q, 'staff_sales']);
    for (const q of ['bu ay molalar', 'personel molaları', 'kim çok mola yapıyor', 'en çok molaya çıkan kim', 'geçen ay mola süresi aşımları', 'molalar kaç dakika sürmüş bugün', 'geçen hafta molaya çıkanlar']) expect([q, matchTool(q)]).toEqual([q, 'staff_breaks']);
    for (const q of ['kim mola yapıyor', 'molaya çıkan var mı', 'şu an molalar', 'mola hakkı ne kadar']) expect([q, matchTool(q)]).not.toEqual([q, 'staff_breaks']);
  });

  it('birinci tekil kişi, para sözcükleri ve ricalar yanıtsız kalmaz', () => {
    for (const [key, questions] of Object.entries({
      net_profit: ['bugün ne kadar kar ettim', 'geçen ay kar ettim mi', 'kar mı ettim zarar mı', 'bu ay ne kadar kar yaptım', 'bu ay ne kadar kar elde ettik', 'ne kadar kar ettiğimizi söyle', 'kaç para kar ettik bu ay', 'net karımızı öğrenebilir miyim'],
      cancellations: ['geçen hafta kaç fiş iptal ettim', 'iptal ettiğimiz ürünler geçen hafta', 'kaç liralık zayi var', 'dünkü iptallere bakar mısın', 'bu ay içindeki iptaller'],
      staff_sales: ['garsonların ne kadar satış yaptığını göster', 'garsonların cirosu kaç para', 'garson satış raporu lazım', 'geçen ayın garson satışlarını çıkarır mısın', 'garson satışlarını görebilir miyim', 'ilk 3 garson satışları'],
      sales_by_category: ['kategori cirosuna bakmak istiyorum', 'en çok satan 5 kategori'],
    })) for (const q of questions) expect([q, matchTool(q)]).toEqual([q, key]);
  });

  it('"aylık", "bu gün", "geçtiğimiz ay" gibi yazımlar raporun dönemidir', () => {
    for (const [q, key, spec] of [
      ['aylık garson satışları', 'staff_sales', { kind: 'month' }], ['aylık kar zarar', 'net_profit', { kind: 'month' }], ['aylık net kar ne kadar', 'net_profit', { kind: 'month' }], ['aylık iptal raporu', 'cancellations', { kind: 'month' }],
      ['haftalık garson satışları', 'staff_sales', { kind: 'week' }], ['haftalık iptaller', 'cancellations', { kind: 'week' }], ['günlük iptal raporu', 'cancellations', { kind: 'today' }], ['yıllık kar zarar', 'net_profit', { kind: 'year' }],
      ['bu gün iptal var mı', 'cancellations', { kind: 'today' }], ['bu gün garson satışları', 'staff_sales', { kind: 'today' }], ['bu gün ne kadar kar ettik', 'net_profit', { kind: 'today' }], ['bu gün en yoğun saat', 'busiest_hours', { kind: 'today' }],
      ['geçtiğimiz ay net kar', 'net_profit', { kind: 'lastMonth' }], ['geçtiğimiz hafta iptaller', 'cancellations', { kind: 'lastWeek' }], ['önceki ay garson satışları', 'staff_sales', { kind: 'lastMonth' }],
      ['son 1 ay iptaller', 'cancellations', { kind: 'days', n: 30 }], ['son 1 ayda en çok satan garson', 'staff_sales', { kind: 'days', n: 30 }],
      ['aylık gelir gider', 'income_expense', { kind: 'months', n: 6 }], ['bu yıl aylık gelir gider', 'income_expense', { kind: 'year' }], ['6 aylık gelir gider', 'income_expense', { kind: 'months', n: 6 }], ['yıllık gelir gider', 'income_expense', { kind: 'year' }],
    ] as const) expect([q, matchTool(q), reportPeriodOf(key, normalizeTr(q))]).toEqual([q, key, spec]);
  });

  it('dönem sözcüğüyle başlayan ad, "şubesi" yazılmadan da addır', () => {
    for (const name of [
      'Nişantaşı', 'Yıldız', 'Yılmaz Lokantası', 'Kasımpaşa', 'Ocakbaşı', 'Ekimoğlu', 'Martı Kafe', 'Tarihi Köfteci', 'Akşam Sefası', 'Gece Kuşu', 'Sabah Kahvesi', 'Son Durak', 'Senem Cafe', 'Seneca', 'Dört Mevsim', 'Bayrampaşa', 'Nisan Kafe', 'Beş Çayı', 'Ay Kafe',
    ]) {
      for (const [q, key] of [[`${name} bu ay net kar`, 'net_profit'], [`${name}'nda en yoğun saat`, 'busiest_hours'], [`${name} garson satışları geçen ay`, 'staff_sales']]) expect([q, matchTool(q, [name, 'Merkez'])]).toEqual([q, key]);
      // Listede olmayan ad dönem ya da toplam sanılmaz.
      expect([name, matchTool(`${name} bu ay net kar`, ['Merkez'])]).toEqual([name, null]);
    }
    // Adın tamamı bir dönemse "şubesi" gerekir.
    for (const name of ['Mart', 'Cuma', 'Eylül']) expect(takeNames(normalizeTr(`${name} net kar`), [normalizeTr(name)]).found).toEqual([]);
  });

  it('kısa ad başka sözcüğün içinde, ek de ayrı bir sözcükte bulunmaz', () => {
    for (const [q, names] of [
      ['adana kar marjı ne kadar', ['Ada', 'Merkez']], ['adana kategori satışları', ['Ada', 'Merkez']], ['adanadan ne kadar kar ettik', ['Ada', 'Merkez']], ['Moda su kar marjı', ['Moda', 'Merkez']], ['Moda ye kar marjı', ['Moda', 'Merkez']],
    ] as const) expect([q, matchTool(q, [...names])]).toEqual([q, null]);
    for (const [q, key] of [
      ["Ada'nın net karı", 'net_profit'], ["Ada'da kategori satışları", 'sales_by_category'], ['Ada net kar', 'net_profit'], ['Adanın şubesinde net kar', 'net_profit'], ['Moda ne kadar mola verdi', 'staff_breaks'], ["Moda'daki iptaller", 'cancellations'], ['Merkezde iptaller', 'cancellations'],
    ]) expect([q, matchTool(q, ['Ada', 'Moda', 'Merkez'])]).toEqual([q, key]);
  });

  it('gündelik sözcük olan ad "şubesi" ile yazılınca ad sayılır', () => {
    const unknown = (text: string) => unknownWords('sales_by_category', reportText(text));
    expect(unknown('Genel şubesinde bu ay kategori cirosu')).toEqual(['genel']);
    expect(unknown('Büyük şubesinin kategori cirosu')).toEqual(['buyuk']);
    expect(unknown('Büyük şubemizde kategori cirosu')).toEqual(['buyuk']);
    expect(unknown('Toplam şubesi kategori cirosu')).toEqual(['toplam']);
    expect(matchTool('Genel şubesinde bu ay kategori cirosu', ['Merkez'])).toBe('sales_by_category');
    for (const q of ['bu şubede kategori cirosu', 'bizim şubemizde kategori cirosu', 'tüm şubelerde kategori cirosu', 'bu ay şubemizde kategori cirosu', 'şubenin toplam kategori cirosu']) expect([q, unknown(q)]).toEqual([q, []]);
    expect(matchTool('Genel Merkez şubesi net kar', ['Merkez'])).toBeNull();
    // Kişinin gördüğü "Genel" şubesi addır, tanınmayan sözcük kalmaz.
    expect(unknownWords('sales_by_category', takeNames(reportText('Genel şubesinde kategori cirosu'), ['genel']).rest)).toEqual([]);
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
    const other: Record<string, object> = { income_expense: { kind: 'months', n: 6 }, revenue_period: { kind: 'today' }, revenue_why: { kind: 'days', n: 7 }, branch_no_sales: { kind: 'today' }, menu_suggestions: { kind: 'days', n: 30 }, weekly_deviations: { kind: 'days', n: 7 }, staff_hours: { kind: 'week' }, staff_demographics: { kind: 'today' }, daily_sales: { kind: 'days', n: 7 }, top_products: { kind: 'lastWeek' } };
    for (const { key } of REPORT_RULES) expect([key, of(key, '')]).toEqual([key, other[key] ?? { kind: 'month' }]);
    expect(of('net_profit', 'son 3 ay')).toEqual({ kind: 'months', n: 3 });
    expect(of('cancellations', 'son 3 ay')).toBeNull();
    expect(of('income_expense', 'son 3 ay')).toEqual({ kind: 'months', n: 3 });
    expect(of('branch_change', 'bugün')).toBeNull();
    expect(of('staff_sales', 'geçen aya göre')).toBeNull();
    expect(of('staff_sales', 'yarın')).toBeNull();
  });

  it('kurallar, izinler ve katalog aynı araçları sayar; kişi bazlı sonuç yorumlatılmaz', () => {
    const catalog = TOOL_CATALOG.filter((t) => t.period);
    expect(REPORT_RULES.map((r) => r.key).sort()).toEqual([...KEYS].sort());
    expect(catalog.map((t) => t.key).sort()).toEqual([...KEYS].sort());
    expect(catalog.filter((t) => t.personal).map((t) => t.key).sort()).toEqual(['customer_transactions', 'staff_breaks', 'staff_demographics', 'staff_hours', 'staff_products', 'staff_purchases', 'staff_sales']);
    for (const t of catalog) expect([t.key, analysisTool('Bunu yorumla', t.key)]).toEqual([t.key, t.personal ? null : t.key]);
  });
});
