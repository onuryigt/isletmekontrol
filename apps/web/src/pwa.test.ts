import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const pub = resolve(__dirname, '../public');

describe('ana ekrana eklenebilir uygulama (PWA)', () => {
  const manifest = JSON.parse(readFileSync(resolve(pub, 'manifest.webmanifest'), 'utf8'));

  it('manifest tam ekran açılır ve personel ekranından başlar', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toMatch(/^\/m/);
    expect(manifest.lang).toBe('tr');
  });

  it('192 ve 512 piksellik simgeler ve maskelenebilir simge var', () => {
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i: { purpose?: string }) => i.purpose?.includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) expect(existsSync(resolve(pub, icon.src.replace(/^\//, '')))).toBe(true);
  });

  it('hizmet çalışanı API isteklerini önbelleğe almaz', () => {
    const sw = readFileSync(resolve(pub, 'sw.js'), 'utf8');
    expect(sw).toContain("url.pathname.startsWith('/api/')) return;");
  });

  it('hizmet çalışanı sürümü yükseltildi ve /api yine önbelleğe alınmaz (çalıştırarak)', async () => {
    const sw = loadSw();
    expect(sw.source).toMatch(/const VERSION = 'v2'/);
    const res = await sw.fetchEvent('/api/pos/terminal', 'cors');
    expect(res).toBeNull();
    expect(sw.fetched).toEqual([]);
  });

  it('kesikken PIN simgesi yerel kopyadan gelir, işletme logosu ve başka görseller saklanmaz', async () => {
    const sw = loadSw();
    await sw.install();
    sw.offline = true;
    for (const [path, body] of [['/icons/icon.svg', 'svg'], ['/icons/icon-192.png', 'png']]) {
      const icon = await sw.fetchEvent(path, 'no-cors');
      expect(await icon?.text()).toBe(body);
    }
    for (const path of ['/api/pos/terminal/logo', '/api/pos/terminal/pin-cover', '/icons/other.svg', '/icons/icon.svg?v=1']) {
      expect(await sw.fetchEvent(path, 'no-cors')).toBeNull();
    }
  });

  it('X-17/08 · iki ana önbellek silinince yedek açılır, tümü silinirse açıklama çıkar', async () => {
    const sw = loadSw();
    await sw.install();
    sw.offline = true;
    sw.cache('shell-v2').clear();
    sw.cache('assets-v2').clear();
    expect(await (await sw.fetchEvent('/satis/paket', 'navigate'))!.text()).toContain('index-e1.js');
    expect(await (await sw.fetchEvent('/assets/PosScreenPage-abc123.js', 'no-cors'))!.text()).toContain('CatalogPane');
    expect(await (await sw.fetchEvent('/assets/PosScreenPage-x2.css', 'no-cors'))!.text()).toBe('.sale{}');
    expect(await (await sw.fetchEvent('/assets/shared-y2.css', 'no-cors'))!.text()).toBe('.shared{}');
    sw.cache('pos-reserve-v1').clear();
    expect(await (await sw.fetchEvent('/satis', 'navigate'))!.text()).toContain('Yeniden dene');
  });

  it('X-17/08 · eksik sürüm son çalışan kopyanın üzerine yazılmaz', async () => {
    const sw = loadSw();
    await sw.install();
    sw.files['/index.html'] = '<script src="/assets/missing.js"></script>';
    await sw.fetchEvent('/satis', 'navigate');
    sw.offline = true;
    expect(await (await sw.fetchEvent('/satis', 'navigate'))!.text()).toContain('index-e1.js');
  });

  it('kurulumda index.html varlıkları ve satış ekranı parçası (bağımlılıklarıyla) önbelleğe alınır; çevrimdışı /satis önbellekteki index.html ile açılır', async () => {
    const sw = loadSw();
    await sw.install();
    const assets = sw.cache('assets-v2');
    expect([...assets.keys()].sort()).toEqual(['/assets/CatalogPane-x1.js', '/assets/PosScreenPage-abc123.js', '/assets/PosScreenPage-x2.css', '/assets/index-a1.css', '/assets/index-e1.js', '/assets/pos-y2.js', '/assets/shared-y2.css', '/assets/vendor-v1.js']);
    // Satış dışındaki tembel sayfalar önceden indirilmez.
    expect(sw.fetched).not.toContain('/assets/PanelPage-zz.js');

    sw.offline = true;
    const page = await sw.fetchEvent('/satis', 'navigate');
    expect(await page!.text()).toContain('index-e1.js');
    const chunk = await sw.fetchEvent('/assets/PosScreenPage-abc123.js', 'no-cors');
    expect(await chunk!.text()).toContain('CatalogPane');
  });
});

/** sw.js'i sahte `self`, `caches` ve `fetch` ile çalıştırır. */
function loadSw() {
  const source = readFileSync(resolve(pub, 'sw.js'), 'utf8');
  const files: Record<string, string> = {
    '/': '<html></html>',
    '/index.html': '<script type="module" crossorigin src="/assets/index-e1.js"></script><link rel="modulepreload" href="/assets/vendor-v1.js"><link rel="stylesheet" href="/assets/index-a1.css">',
    '/manifest.webmanifest': '{}',
    '/icons/icon-192.png': 'png',
    '/icons/icon.svg': 'svg',
    '/assets/index-e1.js': 'import{a}from"./vendor-v1.js";const m=["assets/PanelPage-zz.js","assets/PosScreenPage-abc123.js","assets/PosScreenPage-x2.css","assets/shared-y2.css","assets/PanelPage-a.css"];()=>import("./PanelPage-zz.js");()=>import("./PosScreenPage-abc123.js");',
    '/assets/vendor-v1.js': 'export const a=1;',
    '/assets/PosScreenPage-x2.css': '.sale{}',
    '/assets/shared-y2.css': '.shared{}',
    '/assets/PanelPage-a.css': '.panel{}',
    '/assets/index-a1.css': 'body{}',
    '/assets/PosScreenPage-abc123.js': 'import{b}from"./CatalogPane-x1.js";import"./pos-y2.js";',
    '/assets/CatalogPane-x1.js': 'export const b=2;',
    '/assets/pos-y2.js': 'export const c=3;',
    '/assets/PanelPage-zz.js': 'export const d=4;',
  };
  const stores = new Map<string, Map<string, Response>>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      keys: async () => [...m.keys()].map(path => ({ url: 'https://app.test' + path })),
      delete: async (key: { url: string }) => m.delete(new URL(key.url).pathname),
      addAll: async (urls: string[]) => {
        for (const u of urls) m.set(u, new Response(files[u] ?? ''));
      },
      put: async (req: string | { url: string }, res: Response) => {
        m.set(typeof req === 'string' ? req : new URL(req.url).pathname, res);
      },
      match: async (req: string | { url: string }) => m.get(typeof req === 'string' ? req : new URL(req.url).pathname)?.clone(),
    };
  };
  const state = { offline: false, fetched: [] as string[] };
  const listeners: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { origin: 'https://app.test' },
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  const caches = {
    open: async (n: string) => open(n),
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
    match: async (req: string | { url: string }) => {
      const u = typeof req === 'string' ? req : new URL(req.url).pathname;
      for (const m of stores.values()) if (m.has(u)) return m.get(u)!.clone();
      return undefined;
    },
  };
  const fetchImpl = async (input: string | { url: string }) => {
    const path = typeof input === 'string' ? input : new URL(input.url).pathname;
    if (state.offline) throw new TypeError('Failed to fetch');
    state.fetched.push(path);
    const body = files[path === '/satis' ? '/index.html' : path];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body, { status: 200 });
  };
  runInNewContext(source, { self, caches, fetch: fetchImpl, URL, Response, Set, Promise, console });
  return {
    source, files,
    get fetched() {
      return state.fetched;
    },
    set offline(v: boolean) {
      state.offline = v;
    },
    cache: (name: string) => stores.get(name) ?? new Map(),
    async install() {
      let done: Promise<unknown> = Promise.resolve();
      listeners.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
      state.fetched = state.fetched.filter((u) => u.startsWith('/assets/'));
    },
    async fetchEvent(path: string, mode: string): Promise<Response | null> {
      let out: Promise<Response> | null = null;
      const waits: Promise<unknown>[] = [];
      listeners.fetch({ request: { method: 'GET', url: `https://app.test${path}`, mode }, respondWith: (p: Promise<Response>) => (out = p), waitUntil: (p: Promise<unknown>) => waits.push(p) });
      const res = out ? await out : null;
      await Promise.all(waits);
      return res;
    },
  };
}
