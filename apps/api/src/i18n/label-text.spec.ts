import { InvoiceEffects } from '../finance/invoice-effects';
import { durationText } from '../workforce/overtime.service';
import { labelText, replyText } from './label-text';
import { runWithRequestLanguage } from './language';

const inLanguage = <T>(lang: string, fn: () => T) => runWithRequestLanguage({ headers: { 'accept-language': lang } } as never, undefined, fn);

describe('durum ve tür adları', () => {
  it('isteğin dilinde yazılır; istek yoksa Türkçe kalır', () => {
    expect(labelText('Ödendi')).toBe('Ödendi');
    expect(inLanguage('en', () => labelText('Ödendi'))).toBe('Paid');
    expect(inLanguage('de', () => labelText('Geçici kapalı'))).toBe('Vorübergehend geschlossen');
  });
  it('tanınmayan kodda boş kalır, çağıranın yedeği çalışır', () => {
    const labels: Record<string, string> = {};
    expect(inLanguage('en', () => labelText(labels.X) ?? 'X')).toBe('X');
  });
});

describe('yanıttaki açıklama cümleleri', () => {
  it('addaki ve tutardaki değer korunarak istek diline çevrilir; Türkçede değişmez', () => {
    const text = 'Çınar Kahve hesabına borcumuz 1.250,00 TL artar.';
    expect(replyText(text)).toBe(text);
    expect(inLanguage('en', () => replyText(text))).toBe('What we owe Çınar Kahve increases by 1.250,00 TL.');
    expect(inLanguage('en', () => replyText(null))).toBeNull();
  });
  it('faturanın etkileri her dilde sözlükten okunur', () => {
    const fx = new InvoiceEffects(undefined as never, undefined as never);
    const base = { isReturn: false, partyType: 'SUPPLIER' as const, partyName: 'Çınar', grandTotal: 100_00, settlementDiscount: 10_00, withheldVat: 0, expenseCategoryId: 'k' };
    const texts = (['PURCHASE', 'SALE', 'PAYMENT', 'COLLECTION', 'DISPATCH'] as const).flatMap((kind) => [false, true].flatMap((isReturn) => fx.describe({ ...base, kind, isReturn })));
    expect(texts.length).toBeGreaterThan(8);
    for (const lang of ['en', 'de', 'es', 'fr', 'ru', 'ar']) for (const text of texts) expect(inLanguage(lang, () => replyText(text))).not.toBe(text);
  });
  it('süre istek dilinde yazılır', () => {
    expect(durationText(95)).toBe('1 sa 35 dk');
    expect(inLanguage('en', () => [durationText(40), durationText(120), durationText(95)])).toEqual(['40 min', '2 h', '1 h 35 min']);
  });
});
