import createCache, { type EmotionCache } from '@emotion/cache';

/*
 * MUI stilleri emotion'ın modül düzeyindeki önbelleğiyle <head>'e yazılır ve
 * cleanup() bunları silmez. Aynı dosyadaki testler ilerledikçe binlerce <style>
 * birikir; jsdom'da getComputedStyle (her getByRole çağrısı) hepsini gezdiği için
 * dosyanın sonundaki testler 5 kat yavaşlayıp 15 sn sınırını aşıyordu. Her
 * renderApp kendi önbelleğini alır, test bitince stilleri silinir: her test
 * tarayıcıda yeni açılmış bir sayfa gibi başlar.
 */
const caches: EmotionCache[] = [];

export function freshEmotionCache(): EmotionCache {
  const cache = createCache({ key: 'ik' });
  caches.push(cache);
  return cache;
}

export function flushEmotionCaches() {
  for (const cache of caches.splice(0)) cache.sheet.flush();
}
