import assert from 'node:assert/strict';
import { it } from 'node:test';

import { postalar, postaSayfasi } from '../sunucu/posta.mjs';
import { yapayZeka } from '../sunucu/yapay-zeka.mjs';

const E = '\x1b[32m';
const gunluk = `${E}[isletme-api] 12  - \x1b[39m12/28/2026, 1:00:00 PM ${E}    LOG\x1b[39m [Mail] ${E}E-posta (yalnızca günlük) → a@example.invalid
Konu: Kod <b>

kodunuz: 111111\x1b[39m
${E}[isletme-api] 12  - \x1b[39m12/28/2026, 1:00:01 PM ${E}    LOG\x1b[39m [HTTP] GET /me 200
${E}[isletme-api] 12  - \x1b[39m12/28/2026, 1:00:02 PM ${E}    LOG\x1b[39m [Mail] E-posta (yalnızca günlük) → b@example.invalid
Konu: Davet

Bağlantı: http://127.0.0.1:34193/davet?a=1&b=2
Başka: http://127.0.0.1:9999/x <script>`;

it('gelen kutusu yalnız e-postaları, en yeni önce gösterir', () => {
  const p = postalar(gunluk);
  assert.deepEqual(p.map((x) => [x.kime, x.konu]), [['b@example.invalid', 'Davet'], ['a@example.invalid', 'Kod <b>']]);
  assert.equal(p[1].metin, 'kodunuz: 111111');
});

it('gelen kutusu metni kaçırır ve yalnız bu işletmenin adresini bağlantı yapar', () => {
  const s = postaSayfasi(postalar(gunluk), 'http://127.0.0.1:34193');
  assert.ok(!s.includes('<script>') && !s.includes('Kod <b>'));
  assert.match(s, /<a href="http:\/\/127\.0\.0\.1:34193\/davet\?a=1&#38;b=2"/);
  assert.ok(!s.includes('href="http://127.0.0.1:9999'));
});

it('anahtar biçiminden sağlayıcı bulunur; tanınmayan anahtar kullanılmaz', () => {
  const uzun = 'x'.repeat(30);
  assert.equal(yapayZeka('sk-ant-' + uzun).env.AI_DRIVER, 'claude');
  assert.equal(yapayZeka('sk-proj-' + uzun).env.AI_DRIVER, 'openai');
  assert.deepEqual(yapayZeka('sk-proj-' + uzun).modeller, []);
  assert.ok(yapayZeka('AIza' + uzun).modeller.every((m) => m.provider === 'gemini'));
  for (const k of ['', undefined, 'parola', 'sk-ant-kısa']) assert.equal(yapayZeka(k), null);
});
