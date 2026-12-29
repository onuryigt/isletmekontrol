import { expect, it } from 'vitest';

import { cleanHtml } from './richText';

it('izinli biçimi korur, betiği, niteliği ve güvensiz bağlantıyı atar', () => {
  expect(cleanHtml('<h2 onclick="x()">Baş</h2><p>Bu <b>kolay</b><br>satır</p><script>alert(1)</script><img src=x onerror=alert(1)>')).toBe('<h2>Baş</h2><p>Bu <strong>kolay</strong><br>satır</p>');
  expect(cleanHtml('<a href="javascript:alert(1)">a</a><a href="//kotu.com">b</a><a href="/\\kotu.com">c</a><a href="https://ornek.com/?a=1&amp;b=2" style="color:red">d</a>')).toBe('abc<a href="https://ornek.com/?a=1&amp;b=2" rel="noopener noreferrer">d</a>');
});
it('listenin çevresinde kalan boş paragrafı atar, bilinçli boş satırı bırakır', () => {
  expect(cleanHtml('<p><ul><li>Bir</li></ul></p><p><br></p>')).toBe('<ul><li>Bir</li></ul><p><br></p>');
});
