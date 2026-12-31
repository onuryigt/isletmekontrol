import { TOOL_CATALOG } from './catalog';
import { choiceRequest, choosable, chosenReports } from './report-choice';

const all = choosable(TOOL_CATALOG);
const keys = (text: string, from = all) => chosenReports(text, from).map((c) => c.key);

describe('serbest soruda okunacak raporun seçimi', () => {
  it('kişi adı taşıyan ve arama metni isteyen araçlar modele hiç sunulmaz', () => {
    expect(all.length).toBeGreaterThan(10);
    expect(all.some((t) => t.personal || t.input)).toBe(false);
    const sent = JSON.stringify(choiceRequest(all, 'Ciro nasıl?'));
    for (const t of TOOL_CATALOG.filter((x) => x.personal || x.input)) expect(sent).not.toContain(`"${t.key}"`);
  });

  it('modelin yalnız sunulan anahtarları okunur, en çok üç ve tekrarsız', () => {
    expect(keys('{"raporlar":[{"ad":"revenue_period"},{"ad":"revenue_period"},{"ad":"silinen"},{"ad":"net_profit"},{"ad":"discounts"},{"ad":"cash_out"}]}')).toEqual(['revenue_period', 'net_profit', 'discounts']);
    const few = all.filter((t) => t.key === 'net_profit');
    expect(keys('{"raporlar":[{"ad":"revenue_period"},{"ad":"net_profit"}]}', few)).toEqual(['net_profit']);
    const personal = TOOL_CATALOG.find((t) => t.personal)!.key;
    expect(keys(`{"raporlar":[{"ad":"${personal}"}]}`)).toEqual([]);
  });

  it('dönem yalnız kısa düz metin olarak alınır', () => {
    expect(chosenReports('{"raporlar":[{"ad":"net_profit","donem":" geçen ay "}]}', all)).toEqual([{ key: 'net_profit', period: 'geçen ay' }]);
    expect(chosenReports('{"raporlar":[{"ad":"net_profit","donem":{"a":1}}]}', all)).toEqual([{ key: 'net_profit' }]);
    expect(chosenReports(`{"raporlar":[{"ad":"net_profit","donem":"${'x'.repeat(200)}"}]}`, all)).toEqual([{ key: 'net_profit' }]);
  });

  it('okunamayan yanıtta hiçbir rapor seçilmez', () => {
    for (const text of ['', 'Ciroya bakarım.', '{"raporlar":"net_profit"}', '{"raporlar":[1,null]}', '{bozuk}', '[]']) expect(keys(text)).toEqual([]);
    expect(keys('Seçimim:\n```json\n{"raporlar":[{"ad":"net_profit"}]}\n```')).toEqual(['net_profit']);
  });
});
