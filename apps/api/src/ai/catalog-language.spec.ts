import { PANEL_LANGUAGES } from '../accounts/languages';
import { runWithRequestLanguage } from '../i18n/language';
import { systemPrompt } from './ai.service';
import { greetingFor, matchTool, presetGroups, questionText, suggestedQuestions, TOOL_CATALOG } from './catalog';

const inLanguage = <T>(lang: string, fn: () => T) => runWithRequestLanguage({ headers: { 'accept-language': lang } } as never, undefined, fn);
const others = PANEL_LANGUAGES.filter((l) => l !== 'tr');

describe('asistan panelin dilinde', () => {
  it.each(others)('%s: her hazır soru çevrili ve elle yazılınca aynı rapora gider', (lang) => {
    for (const tool of TOOL_CATALOG) {
      const text = inLanguage(lang, () => questionText(tool));
      expect(text).not.toBe(tool.question);
      if (!tool.input) expect([text, matchTool(text)]).toEqual([text, tool.key]);
    }
  });

  it('karşılama, grup ve öneriler çevrilir; istek yoksa Türkçe kalır', () => {
    const at = new Date('2026-12-30T06:00:00Z');
    expect(greetingFor(at)).toBe('Günaydın');
    inLanguage('de', () => {
      expect(greetingFor(at)).toBe('Guten Morgen');
      expect(presetGroups(true).map((g) => g.label)).not.toContain('Şubeler');
      expect(suggestedQuestions('revenue_today', TOOL_CATALOG).every((s) => !TOOL_CATALOG.some((q) => q.question === s.question))).toBe(true);
    });
  });

  it('yönerge yanıtın dilini söyler; Türkçede değişmez', () => {
    expect(systemPrompt('tr')).not.toContain('sorunun dilinde');
    expect(systemPrompt('ar')).toContain('Arapça yaz');
    expect(systemPrompt('ar')).not.toContain('Türkçe asistan');
  });
});
