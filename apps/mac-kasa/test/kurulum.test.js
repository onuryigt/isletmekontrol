import assert from 'node:assert/strict';
import { it } from 'node:test';

import { postalar, postaSayfasi } from '../sunucu/posta.mjs';
import { modelListesi, yapayZeka } from '../sunucu/yapay-zeka.mjs';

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

it('seçim listesi anahtarın eriştiği metin modellerinden gelir', async () => {
  const uzun = 'x'.repeat(30);
  const ver = (v, ok = true) => async () => ({ ok, json: async () => v });
  const openai = yapayZeka('sk-proj-' + uzun);
  const data = ['gpt-3.5-turbo', 'gpt-4', 'gpt-4-turbo', 'gpt-4.1', 'gpt-4o-audio-preview', 'gpt-5', 'gpt-5-2025-08-07', 'gpt-5-mini', 'gpt-5-pro', 'gpt-image-1.5', 'text-embedding-3-small', 'o4-mini', 'gpt-6.3-astra'].map((id, created) => ({ id, created }));
  const l = await modelListesi(openai, (m) => m === 'gpt-5', ver({ data }));
  assert.deepEqual(l.filter((m) => m.feature === 'extract').map((m) => [m.id, m.credits]), [['gpt-5', 1], ['gpt-6.3-astra', 1], ['o4-mini', 1], ['gpt-5-mini', 1], ['gpt-4.1', 1]]);
  assert.equal(l.filter((m) => m.feature === 'style').length, 3);
  assert.deepEqual(l.slice(0, 3).map((m) => m.label), ['GPT-5', 'GPT-6.3 Astra', 'o4 mini']);
  assert.equal(new Set(l.map((m) => m.feature + m.id)).size, l.length);
  const gemini = await modelListesi(yapayZeka('AIza' + uzun), undefined, ver({ models: ['gemini-3.1-pro', 'gemini-3.5-flash', 'gemini-3-flash-image'].map((n) => ({ name: 'models/' + n, displayName: n, supportedGenerationMethods: ['generateContent'] })) }));
  assert.deepEqual(gemini.filter((m) => m.feature === 'guide').map((m) => m.id), ['gemini-3.5-flash', 'gemini-3.1-pro']);
  // Reddedilen anahtar ya da kapalı internet: sabit liste.
  assert.equal(await modelListesi(openai, undefined, ver({}, false)), openai.modeller);
  assert.equal(await modelListesi(openai, undefined, async () => { throw Error('ağ'); }), openai.modeller);
});
