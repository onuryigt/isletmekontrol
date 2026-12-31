import { TOOL_CATALOG } from './catalog';
import { commentedReport } from './conversation-scope';
import { choiceRequest, choosable, chosenReports, REPORT_CHARS, reportContext } from './report-choice';

const all = choosable(TOOL_CATALOG);
const pick = (text: string, asked = '', from = all) => chosenReports(text, from, asked);
const keys = (text: string, from = all) => pick(text, '', from).map((c) => c.key);

describe('serbest soruda okunacak raporun seçimi', () => {
  it('kişi adı taşıyan ve arama metni isteyen araçlar modele hiç sunulmaz', () => {
    expect(all.length).toBeGreaterThan(10);
    expect(all.some((t) => t.personal || t.input)).toBe(false);
    const sent = JSON.stringify(choiceRequest(all, 'Ciro nasıl?'));
    for (const t of TOOL_CATALOG.filter((x) => x.personal || x.input)) expect(sent).not.toContain(`"${t.key}"`);
  });

  it('personelin adını, geç kalmasını ya da iznini taşıyan araçlar da sunulmaz', () => {
    const offered = new Set(all.map((t) => t.key));
    for (const key of ['late_today', 'working_now', 'leaves_week', 'week_hours', 'overtime_pending', 'tomorrow_shifts', 'pending_approvals', 'overdue_tasks']) {
      expect(TOOL_CATALOG.some((t) => t.key === key)).toBe(true);
      expect(offered.has(key)).toBe(false);
    }
  });

  it('modelin yalnız sunulan anahtarları okunur, en çok üç ve tekrarsız', () => {
    expect(keys('{"raporlar":[{"ad":"revenue_period"},{"ad":"revenue_period"},{"ad":"silinen"},{"ad":"net_profit"},{"ad":"discounts"},{"ad":"cash_out"}]}')).toEqual(['revenue_period', 'net_profit', 'discounts']);
    const few = all.filter((t) => t.key === 'net_profit');
    expect(keys('{"raporlar":[{"ad":"revenue_period"},{"ad":"net_profit"}]}', few)).toEqual(['net_profit']);
    const personal = TOOL_CATALOG.find((t) => t.personal)!.key;
    expect(keys(`{"raporlar":[{"ad":"${personal}"}]}`)).toEqual([]);
  });

  it('dönem yalnız kısa düz metin olarak alınır', () => {
    expect(pick('{"raporlar":[{"ad":"net_profit","donem":" geçen ay "}]}')).toEqual([{ key: 'net_profit', text: 'geçen ay' }]);
    expect(pick('{"raporlar":[{"ad":"net_profit","donem":{"a":1}}]}')).toEqual([{ key: 'net_profit', text: '' }]);
    expect(pick(`{"raporlar":[{"ad":"net_profit","donem":"${'x'.repeat(200)}"}]}`)).toEqual([]);
  });

  it('şube adı yalnız soruda geçiyorsa alınır; geçmiyorsa o rapor okunmaz', () => {
    const chosen = '{"raporlar":[{"ad":"net_profit","donem":"geçen ay","sube":"Kadıköy"}]}';
    expect(pick(chosen, 'KADIKÖY neden geride kaldı?')).toEqual([{ key: 'net_profit', text: 'geçen ay Kadıköy' }]);
    expect(pick(chosen, 'Moda neden geride kaldı?')).toEqual([]);
  });

  it('dönemi sabit olan ciro araçları sunulmaz: "geçen ay" sorusuna bugünün cirosu okunmasın', () => {
    expect(all.some((t) => ['revenue_today', 'revenue_yesterday', 'revenue_week'].includes(t.key))).toBe(false);
    expect(all.some((t) => t.key === 'revenue_period')).toBe(true);
  });

  it('okunamayan yanıtta hiçbir rapor seçilmez', () => {
    for (const text of ['', 'Ciroya bakarım.', '{"raporlar":"net_profit"}', '{"raporlar":[1,null]}', '{bozuk}', '[]']) expect(keys(text)).toEqual([]);
    expect(keys('Seçimim:\n```json\n{"raporlar":[{"ad":"net_profit"}]}\n```')).toEqual(['net_profit']);
  });

  it('raporlardan yazılan serbest yanıtın ardından "bunu yorumla" daha eski bir rapora dönmez', () => {
    const report = { role: 'ASSISTANT', intent: 'net_profit', data: { grounding: 'data', asOf: '2026-12-20T10:00:00Z' } };
    const free = (data: object) => ({ role: 'ASSISTANT', intent: 'free', data: { grounding: 'data', ...data } });
    expect(commentedReport([free({ read: ['discounts'] }), report])).toBeNull();
    expect(commentedReport([free({}), report])?.tool).toBe('net_profit');
  });

  it('uzun tablo satırdan kesilir ve kesildiği söylenir; ham çıktı gitmez', () => {
    const rows = Array.from({ length: 300 }, (_, i) => [`Ürün ${i}`, '12', '1.234,00 TL']);
    const out = reportContext({ tool: 'top_products', text: 'Özet', table: { columns: ['Ürün', 'Adet', 'Tutar'], rows }, data: { gizli: 1 } } as never);
    expect(JSON.stringify(out.table!.rows).length).toBeLessThanOrEqual(REPORT_CHARS);
    expect(out).toMatchObject({ kesildi: `300 satırın ilk ${out.table!.rows.length} satırı` });
    expect(JSON.stringify(out)).not.toContain('gizli');
  });
});
