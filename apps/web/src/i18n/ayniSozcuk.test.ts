import { describe, expect, it } from 'vitest';
import { fullLocales, newClashes, PARTIAL, readLocale, sameWords } from '../../scripts/i18n-ayni.mjs';

/** "Değiştir" ile "Para üstü" gibi ayrı anlamlar yeni dilde aynı sözcüğe düşmesin; zararsızlar `scripts/i18n-ayni-izin.json`da. */
describe('yeni dillerde karışan sözcükler', () => {
  const full = fullLocales();

  it.each(PARTIAL)('%s: izin listesi dışında aynı yazılan ayrı metin yok', (lang) => {
    expect(newClashes(lang, full)).toEqual([]);
  });

  it('dört tam dilde de ayrı olan iki metin aynı çevrilirse yakalanır', () => {
    const d = (a: string, b: string) => new Map([['Değiştir', a], ['Para üstü', b]]);
    const four = [d('Change', 'Change due'), d('Ändern', 'Rückgeld'), d('Modifier', 'Monnaie'), d('Cambiar', 'Vuelto')];
    expect(sameWords(d('Wisselgeld', 'wisselgeld'), four)).toEqual([['wisselgeld', ['Değiştir', 'Para üstü']]]);
    expect(sameWords(d('Wijzigen', 'Wisselgeld'), four)).toEqual([]);
  });

  it('düğme adları kasadaki başka anlama kaymaz', () => {
    for (const lang of PARTIAL) {
      const dict = readLocale(lang);
      const at = (k: string) => dict.get(k)?.toLowerCase();
      for (const [a, b] of [['Değiştir', 'Para üstü'], ['Aç', 'Açık'], ['Sıra', 'Sipariş'], ['Tablo', 'Masa'], ['Ad|kişi', 'Soyad'], ['Geri al', 'Vazgeç']]) {
        expect(at(a), `${lang} ${a}`).toBeTruthy();
        expect(at(a), `${lang} ${a}/${b}`).not.toBe(at(b));
      }
    }
  });
});
