import { AUDIT_ACTIONS } from '../audit/audit';
import { InvoiceEffects } from '../finance/invoice-effects';
import { ACTIVITY_CATEGORIES } from '../overview/activity';
import { buckets } from '../reports/buckets';
import { checkAvailability } from '../workforce/availability';
import { durationText } from '../workforce/overtime.service';
import { describeRule } from '../workforce/task-recurrence';
import { labelText, noteText, periodText, replyText } from './label-text';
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
    const fx = new InvoiceEffects();
    const base = { isReturn: false, partyType: 'SUPPLIER' as const, partyName: 'Çınar', grandTotal: 100_00, settlementDiscount: 10_00, withheldVat: 0, expenseCategoryId: 'k' };
    const texts = (['PURCHASE', 'SALES', 'PAYMENT', 'COLLECTION', 'DISPATCH'] as const).flatMap((kind) => [false, true].flatMap((isReturn) => fx.describe({ ...base, kind, isReturn })));
    expect(texts.length).toBeGreaterThan(8);
    for (const lang of ['en', 'de', 'es', 'fr', 'ru', 'ar']) for (const text of texts) expect(inLanguage(lang, () => replyText(text))).not.toBe(text);
  });
  it('süre istek dilinde yazılır', () => {
    expect(durationText(95)).toBe('1 sa 35 dk');
    expect(inLanguage('en', () => [durationText(40), durationText(120), durationText(95)])).toEqual(['40 min', '2 h', '1 h 35 min']);
  });
  it('dönem adları: ay sözcüğü ve hafta aralığı çevrilir, sayı ve yıl kalır', () => {
    expect(periodText('Kasım 2026')).toBe('Kasım 2026');
    expect(inLanguage('en', () => ['Kasım 2026', '27 Oca – 2 Şub', '2026 yılı', '2026 4. dönem'].map(periodText))).toEqual(['November 2026', '27 Jan – 2 Feb', 'Year 2026', '2026, period 4']);
    const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
    expect(inLanguage('en', () => buckets(day('2026-11-30'), day('2026-12-06'), 'week')[0].label)).not.toMatch(/Kasım|Aralık/);
  });
  it('görev tekrarı istek dilinde yazılır', () => {
    const rule = { weekdays: [] as number[], dueTime: null };
    expect(describeRule({ ...rule, frequency: 'WEEKLY', weekdays: [3], dueTime: '09:00' })).toBe('Her Çarşamba · 09:00');
    expect(inLanguage('en', () => [
      describeRule({ ...rule, frequency: 'WEEKLY', weekdays: [3], dueTime: '09:00' }),
      describeRule({ ...rule, frequency: 'MULTI_DAILY', times: ['08:00', '12:00'] }),
      describeRule({ ...rule, frequency: 'MONTHLY', monthDays: [1, 15] }),
      describeRule({ ...rule, frequency: 'WEEKDAYS', weekdays: [1, 6] }),
    ])).toEqual(['Every Wednesday · 09:00', 'Every day · 2 times a day (08:00, 12:00)', 'Day 1, 15 of every month', 'Mon, Sat']);
  });
  it('uygunluk cümlesinde iki sözcüklü ad güne karışmaz; kişinin kendi görünümü ayrı cümledir', () => {
    const slots = [{ kind: 'UNAVAILABLE', weekday: 6, date: null, startMinute: 0, endMinute: 1440, note: null }] as unknown as Parameters<typeof checkAvailability>[0];
    const [start, end] = [new Date('2027-01-02T09:00:00Z'), new Date('2027-01-02T12:00:00Z')];
    const say = (lang: string, ...who: [string?, boolean?]) => inLanguage(lang, () => checkAvailability(slots, start, end, 'UTC', ...who).message);
    expect(say('tr', undefined, true)).toMatch(/^Cmt .* tüm gün uygun olmadığınızı bildirdiniz\.$/);
    expect(say('en', undefined, true)).toMatch(/^You reported being unavailable all day on Sat /);
    expect(say('en', 'Ayşe Arslan')).toMatch(/^Ayşe Arslan [^A-Z]*.*Sat /);
  });
  it('sistemin yazdığı hareket notu çevrilir, kişinin notu olduğu gibi kalır', () => {
    expect(inLanguage('en', () => ['Fiş 5284', '180 gün hareketsiz kaldı', 'Adisyon #12'].map(noteText))).toEqual(['Receipt 5284', 'Inactive for 180 days', 'Check #12']);
    expect(inLanguage('en', () => ['Hafta sonu', 'Fiş kayboldu, elle yazıldı', null].map(noteText))).toEqual(['Hafta sonu', 'Fiş kayboldu, elle yazıldı', null]);
  });
  it('işlem akışındaki bölüm ve işlem adları her dilde okunur', () => {
    const names = [...new Set<string>(Object.values(AUDIT_ACTIONS))];
    for (const lang of ['en', 'de', 'es', 'fr', 'ru', 'ar']) {
      expect(inLanguage(lang, () => ACTIVITY_CATEGORIES.filter((c) => labelText(c.label) === c.label)).map((c) => c.label)).toEqual([]);
      // Yeni eklenen birkaç işlem çevirisi gelene kadar Türkçe görünebilir; liste büyürse burada durur.
      expect(inLanguage(lang, () => names.filter((n) => labelText(n) === n)).length).toBeLessThan(25);
    }
  });
});
