import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

import { TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { runWithRequestLanguage } from '../i18n/language';
import { PROMO_NOTES, promoNotesView, translatePromoNote } from './promo-note-language';

const TURKISH = /[ğışĞİŞ]|\b(adisyon|kalem|geçerli|indirim|kupon|ürün)/i;

describe('kampanya notlarının dili', () => {
  it('motorun yazdığı her not listede', () => {
    // Yeni bir not eklenip çevirisi unutulursa burada yakalanır.
    const file = ts.createSourceFile('promotions.ts', readFileSync(join(__dirname, 'promotions.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
    const found: string[] = [];
    const literals = (n: ts.Node) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) found.push(n.text);
      else if (ts.isTemplateExpression(n)) {
        found.push(n.head.text, ...n.templateSpans.map((s) => s.literal.text));
        n.templateSpans.forEach((s) => literals(s.expression));
      } else ts.forEachChild(n, literals);
    };
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.getText() === 'note') literals(n.arguments[2]);
      else if (ts.isCallExpression(n) && n.expression.getText() === 'missing.push') literals(n.arguments[0]);
      else if (ts.isPropertyAssignment(n) && n.name.getText() === 'text') literals(n.initializer);
      ts.forEachChild(n, visit);
    };
    visit(file);
    const parts = found.map((x) => x.trim()).filter((x) => x.replace(/[^\p{L}]/gu, '').length >= 2);
    expect(parts.length).toBeGreaterThan(30);
    expect(parts.filter((x) => !PROMO_NOTES.some((k) => k.includes(x)))).toEqual([]);
  });

  const samples = [
    'Kullanım sınırı doldu (3/3).', 'Bu müşteri hakkını kullandı (1/1).', 'Bu müşteri son 7 günde hakkını kullandı (2/2).',
    'Sepet 1.300,00 ₺ ve üstünde geçerli (şu an 210,50 ₺).', 'Adisyona 25,00 ₺ indirim.', '2 kalemde 18,40 ₺ indirim.', '3 al 2 öde için en az 3 adet gerekir.',
    'Bu sipariş türünde geçerli değil (yalnız masa, gel-al, paket servis).', 'Uygulanacak tutar yok.', 'Uygulanacak tutar yok (kalemler indirimli ya da ikram).',
    '"Menu" için en az 2 birincil ve 1 ikincil ürün gerekir.', '"A; B" için en az 2 birincil ve 1 ikincil ürün gerekir; "C" için en az 1 birincil ve 1 ikincil ürün gerekir.',
  ];
  it.each(TRANSLATED_LANGUAGES.map((l) => [l]))('%s: bütün notlar çevrilir, sayı ve tutarlar aynen kalır', (lang) => {
    for (const text of [...PROMO_NOTES.filter((k) => !k.includes('{')), ...samples]) {
      const out = translatePromoNote(lang, text);
      expect([text, out]).not.toEqual([text, text]);
      expect([text, TURKISH.test(out)]).toEqual([text, false]);
      const amounts = (s: string) => (s.match(/\d[\d.,]*\d ₺/g) ?? []).sort();
      expect(amounts(out)).toEqual(amounts(text));
      expect(out).not.toMatch(/\{\w+\}/);
    }
  });

  it('örnekler', () => {
    expect(translatePromoNote('en', 'Bu müşteri son 7 günde hakkını kullandı (2/2).')).toBe('This customer has used their allowance for the last 7 days (2/2).');
    expect(translatePromoNote('en', samples[7])).toBe('Not valid for this order type (only table, takeaway, delivery).');
    expect(translatePromoNote('en', samples[11])).toBe('"A; B" needs at least 2 primary and 1 secondary items; "C" needs at least 1 primary and 1 secondary items.');
  });

  it('Türkçe ve tanınmayan not olduğu gibi döner; kayıtlı not değişmez', () => {
    expect(translatePromoNote('tr', samples[0])).toBe(samples[0]);
    for (const old of ['Eski sürümün notu', '', '"Yarım" için', 'YYYY.']) expect(translatePromoNote('de', old)).toBe(old);
    const saved = [{ text: samples[0], promotionId: 'x' }, { promotionId: 'y' } as never];
    const copy = JSON.stringify(saved);
    const view = runWithRequestLanguage({ headers: { 'accept-language': 'en' } }, undefined, () => promoNotesView(saved));
    expect(view[0]).toEqual({ text: 'Usage limit reached (3/3).', promotionId: 'x' });
    expect(JSON.stringify(saved)).toBe(copy);
    expect(promoNotesView(saved)).toBe(saved);
  });
});
