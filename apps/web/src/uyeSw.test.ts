/** Müşteri uygulamasının hizmet çalışanı: bildirim görseli. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

async function shown(data: object) {
  const handlers: Record<string, (e: object) => void> = {};
  const out: { title: string; options: Record<string, unknown> }[] = [];
  let done: unknown;
  const self = { location: new URL('https://ornek.com/uye-sw.js?api=/api'), addEventListener: (k: string, f: (e: object) => void) => { handlers[k] = f; }, registration: { showNotification: async (title: string, options: Record<string, unknown>) => { out.push({ title, options }); } } };
  runInNewContext(readFileSync(resolve(__dirname, '../public/uye-sw.js'), 'utf8'), { self, URL, fetch: () => undefined });
  handlers.push!({ data: { json: () => data }, waitUntil: (p: unknown) => { done = p; } });
  await done;
  return out[0]!.options;
}
const push = { kind: 'MOBILE_APP', title: 'Tatlı günü', body: 'Bugün', url: '/uye', open: 'x' };

it('bildirimin görseli gösterilir; adres değilse ya da şifresiz siteyse yok sayılır', async () => {
  expect((await shown({ ...push, image: '/api/mobile-app/files/a/b.webp' })).image).toBe('https://ornek.com/api/mobile-app/files/a/b.webp');
  expect((await shown({ ...push, image: 'https://cdn.example.com/a.webp' })).image).toBe('https://cdn.example.com/a.webp');
  for (const image of [undefined, 5, 'http://ornek.net/a.webp', 'javascript:alert(1)']) expect(await shown({ ...push, image })).not.toHaveProperty('image');
});
