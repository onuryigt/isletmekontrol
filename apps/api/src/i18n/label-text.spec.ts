import { labelText } from './label-text';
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
