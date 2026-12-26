import { cleanRichText, plainText } from './rich-text';

describe('yazının zengin metni', () => {
  it.each([
    ['açık kalan etiket kapanır, sırasız kapanış dengelenir', '<ul><li>Bir<li><b>İki</ul>son</p>', '<ul><li>Bir<li><strong>İki</strong></li></li></ul>son'],
    ['betik, stil ve yorum içeriğiyle atılır', 'a<script>x</script><style>p{}</style><!-- gizli --><SCRIPT src=x>y</SCRIPT >b', 'ab'],
    ['kapanmayan betikten sonrası atılır', 'a<script>alert(1)', 'a'],
    ['nitelikler atılır', '<p onclick="a>b" style=\'x\'>x</p>', '<p>x</p>'],
    ['bilinmeyen etiketin metni kalır', '<section><marquee>x</marquee></section>', 'x'],
    ['yarım etiket metin olur', '1 < 2 & 3 <img src=x onerror=alert(1)', '1 &lt; 2 &amp; 3 &lt;img src=x onerror=alert(1)'],
    ['iç içe yazılmış etiket yeniden doğmaz', '<scr<script>ipt>alert(1)</script>', '&lt;scr'],
    ['varlık bozulmaz', 'A&nbsp;&amp;&#39;', 'A&nbsp;&amp;&#39;'],
  ])('%s', (_, raw, clean) => {
    expect(cleanRichText(raw)).toBe(clean);
    expect(cleanRichText(clean)).toBe(clean);
  });

  it.each(['javascript:alert(1)', ' JaVaScript:alert(1)', 'java&#115;cript:alert(1)', 'javascript&colon;alert(1)', 'data:text/html,x', '//kotu.example', '/\\kotu.example', 'http://ornek.example', 'https://a.example/ b'])('bağlantı reddedilir: %s', (url) => {
    expect(cleanRichText(`<a href="${url}">x</a>`)).toBe('x');
  });

  it('https ve uygulama içi bağlantı kalır, tırnak kaçışlanır', () => {
    expect(cleanRichText(`<a href='https://ornek.example/?a="b"&amp;c=1'>x</a><a href=/uye>y</a>`)).toBe('<a href="https://ornek.example/?a=&quot;b&quot;&amp;c=1" rel="noopener noreferrer">x</a><a href="/uye" rel="noopener noreferrer">y</a>');
  });

  it('bağlantıdaki yarım karakter atılır', () => {
    const out = cleanRichText('<a href="https://ornek.example/&#xD800;a&#57343;">x</a>');
    expect(out).toBe('<a href="https://ornek.example/a" rel="noopener noreferrer">x</a>');
  });

  it('düz metin ve kötü niyetli uzun girdi', () => {
    expect(plainText('<p>Kahve</p><p>&amp;&nbsp;çay</p>')).toBe('Kahve & çay');
    const start = Date.now();
    for (const part of ['<a "', '<!--', '<p>', '<p></b>', "<a '"]) cleanRichText(part.repeat(Math.floor(100_000 / part.length)));
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
