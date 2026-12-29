import { describe, expect, it } from 'vitest';
import { keyOf, prepareDraft } from './setupDraft';

const row = (name: string, category: string, price: number | null = 100, description = '') => ({ name, category, price, description });

describe('Kurulum taslağı', () => {
  it('başka kategoride geçen aynı adı kategorisiyle ayırır', () => {
    const r = prepareDraft([row('Cheddar & Parmesan', 'Pizzalar'), row('cheddar  &  parmesan', 'French Fries', 200)]);
    expect(r.items.map(i => i.name)).toEqual(['Cheddar & Parmesan', 'cheddar  &  parmesan (French Fries)']);
    expect(r.renamed).toEqual(['cheddar  &  parmesan (French Fries)']);
  });
  it('birebir aynı satırı bir kez bırakır, boy farkına dokunmaz', () => {
    const r = prepareDraft([row('Kola', 'İçecekler', 50), row('KOLA', 'İÇECEKLER', 50), row('Kola', 'İçecekler', 80)]);
    expect(r.items.map(i => [i.name, i.price])).toEqual([['Kola', 50], ['Kola', 80]]);
    expect(r).toMatchObject({ renamed: [], repeated: 1 });
  });
  it('eklenen ad listedeki başka bir adla çakışmaz ve 120 harfi aşmaz', () => {
    const r = prepareDraft([row('A', 'X'), row('A', 'Y'), row('A (Y)', 'Z'), row('b'.repeat(100), 'X'), row('b'.repeat(100), 'c'.repeat(30))]);
    expect(r.renamed).toEqual([]);
    expect(r.items).toHaveLength(5);
  });
  it('sunucuyla aynı anahtarı kullanır', () => {
    expect(keyOf(' IŞIK   Çay ')).toBe('ışık çay');
  });
});
