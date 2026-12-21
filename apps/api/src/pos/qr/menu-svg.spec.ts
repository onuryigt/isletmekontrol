import { readZip } from '../../pos-hub/zip';
import { menuSvg, menuSvgZip, svgFileNames } from './menu';

describe('masa karekodu SVG ve toplu zip (u-sadakat-qr 22)', () => {
  it('dosya adları temizlenir ve tekrarlar ayrılır', () => {
    expect(svgFileNames(['M1', 'M1', 'Bahçe/2', '..', 'a:b*c'])).toEqual(['M1.svg', 'M1 (2).svg', 'Bahçe 2.svg', 'masa.svg', 'a b c.svg']);
  });
  it('SVG masa adını kaçışla yazar, zip her masa için bir dosya taşır', async () => {
    const svg = await menuSvg({ name: 'Ön <bahçe> & 1', url: 'https://ornek.test/m#abc' });
    expect(svg).toMatch(/^<\?xml[^>]*>\s*<svg /);
    expect(svg).toContain('Ön &lt;bahçe&gt; &amp; 1');
    const zip = readZip(await menuSvgZip([{ name: 'M1', url: 'https://ornek.test/1' }, { name: 'M1', url: 'https://ornek.test/2' }]));
    expect(zip.map((e) => e.name)).toEqual(['masa-kodlari/M1.svg', 'masa-kodlari/M1 (2).svg']);
    expect(zip.every((e) => e.data.toString('utf8').includes('</svg>'))).toBe(true);
  });
});
