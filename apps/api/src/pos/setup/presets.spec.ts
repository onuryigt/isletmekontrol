import { lookup, TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { SAMPLE_SECTORS } from '../menu-samples';
import { STEP_HELP, stepHelp, suggestedAreas, suggestedHours } from './presets';
import { SETUP_STEPS } from './steps';

describe('kurulum önerileri', () => {
  it('her türün saati ve bölümleri sihirbazın kabul ettiği sınırda, adları tekildir; tür tanınmazsa öneri yoktur', () => {
    for (const s of SAMPLE_SECTORS) {
      const h = suggestedHours(s)!;
      expect(h.openHour).toBeLessThan(h.closeHour);
      expect(h.closeHour).toBeLessThanOrEqual(24);
      for (const lang of ['tr', ...TRANSLATED_LANGUAGES] as const) {
        const areas = suggestedAreas(s, lang)!;
        expect(areas.length).toBeGreaterThan(0);
        expect(new Set(areas.map((a) => a.name)).size).toBe(areas.length);
        for (const a of areas) expect(a.name.length > 0 && a.name.length <= 40 && a.count > 0 && a.count <= 200 && a.seats <= 40).toBe(true);
      }
    }
    expect(suggestedHours(null)).toBeNull();
    expect(suggestedAreas(null, 'tr')).toBeNull();
  });

  it('her adımın yardımı altı dilde vardır ve adım tamamlanınca değişir', () => {
    for (const step of SETUP_STEPS) {
      for (const lang of TRANSLATED_LANGUAGES) for (const text of STEP_HELP[step]) expect({ lang, text, found: lookup(lang, text) !== undefined }).toEqual({ lang, text, found: true });
      expect(stepHelp(step, true, 'tr')).not.toBe(stepHelp(step, false, 'tr'));
    }
  });
});
