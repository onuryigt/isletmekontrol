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
